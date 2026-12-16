import { DateTime } from "luxon";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../src/db.js";
import { ingestInbound } from "../src/inbound.js";
import type { Tenant } from "../src/tenant.js";
import { processNext, releaseStaleHandoffs, splitBubbles } from "../src/worker.js";
import { fakeChannel, freshDb, scriptedModel, seedTenant } from "./helpers.js";

const now = DateTime.fromISO("2026-12-12T09:00", { zone: "America/Sao_Paulo" });
let db: Db;
let tenant: Tenant;
let seq = 0;

const receive = (text: string, waId = "5511988887777") =>
  ingestInbound(db, tenant, { phoneNumberId: "PNID", waId, profileName: "Joao", wamid: `w${seq++}`, timestamp: new Date(), type: "text", text }, 0);

beforeEach(async () => {
  db?.end();
  db = await freshDb();
  tenant = await seedTenant(db);
});
afterAll(() => db?.end());

describe("fluxo de atendimento", () => {
  it("mensagens picadas viram uma chamada so ao modelo", async () => {
    await receive("oi");
    await receive("queria saber o endereco");
    const model = scriptedModel([[{ type: "text", text: "Oi! Fica na Rua A, 1.", citations: null }]]);
    const { sent, channel } = fakeChannel();
    await processNext({ db, create: model.create, model: "claude-haiku-5-5", channelFor: () => channel, now: () => now });
    expect(model.calls).toHaveLength(1);
    const lastUser = model.calls[0].messages.at(-1)!.content as Array<{ text: string }>;
    expect(lastUser[0].text).toContain("oi\nqueria saber o endereco");
    expect(lastUser[0].text).toContain("[agora: sábado, 12/12/2026 09:00]");
    expect(sent).toEqual([{ to: "5511988887777", body: "Oi! Fica na Rua A, 1." }]);
    // blocos de thinking de prompt antigo sao descartados, nao derrubam a conversa
    expect((model.calls[0] as { thinking?: unknown }).thinking).toEqual({ type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } });
    // prompt fixo com cache e custo registrado
    expect((model.calls[0].system as Array<{ cache_control?: unknown }>)[0].cache_control).toEqual({ type: "ephemeral" });
    const cost = await db.query("SELECT llm_call.cost_usd::float AS c FROM llm_call");
    expect(cost.rows[0].c).toBeCloseTo((1000 * 0.1 + 3000 * 0.01 + 50 * 0.5) / 1e6, 9);
    const conv = await db.query("SELECT conversation.first_response_ms FROM conversation");
    expect(conv.rows[0].first_response_ms).not.toBeNull();
    // nada mais pendente
    expect(await processNext({ db, create: model.create, model: "m", channelFor: () => channel })).toBe(false);
  });

  it("linha em branco na resposta vira mensagens separadas no WhatsApp", async () => {
    await receive("oi");
    const model = scriptedModel([[{ type: "text", text: "Boa tarde!\n\nTudo bem? Como posso ajudar?", citations: null }]]);
    const { sent, channel } = fakeChannel();
    await processNext({ db, create: model.create, model: "m", channelFor: () => channel, now: () => now });
    expect(sent.map((s) => s.body)).toEqual(["Boa tarde!", "Tudo bem? Como posso ajudar?"]);
    const out = await db.query("SELECT message.body FROM message WHERE message.direction = 'out' ORDER BY message.id");
    expect(out.rows.map((r) => r.body)).toEqual(["Boa tarde!", "Tudo bem? Como posso ajudar?"]);
  });

  it("splitBubbles junta o excedente no ultimo balao", () => {
    expect(splitBubbles("a\n\nb\n \nc\n\nd")).toEqual(["a", "b", "c\n\nd"]);
    expect(splitBubbles("linha 1\nlinha 2")).toEqual(["linha 1\nlinha 2"]);
  });

  it("agenda em dois turnos usando as ferramentas e lembra do historico", async () => {
    const { sent, channel } = fakeChannel();
    const model = scriptedModel([
      [{ type: "tool_use", name: "buscar_horarios", input: { servico_id: 1, data: "2026-12-15" } }],
      [{ type: "text", text: "Tenho 10:00 com o Rafa. Confirma corte terca 10:00?", citations: null }],
      [{ type: "tool_use", name: "agendar", input: { servico_id: 1, inicio: "2026-12-15T10:00" } },
       { type: "tool_use", name: "atualizar_lead", input: { nome: "Joao Silva" } }],
      [{ type: "text", text: "Pronto, Joao! Corte terca 15/12 as 10:00.", citations: null }],
    ]);
    const deps = { db, create: model.create, model: "claude-haiku-5-5", channelFor: () => channel, now: () => now };

    await receive("quero cortar terca as 10");
    await processNext(deps);
    const toolResult = (model.calls[1].messages.at(-1)!.content as Array<{ type: string; content: string }>)[0];
    expect(toolResult.type).toBe("tool_result");
    expect(toolResult.content).toContain("2026-12-15T10:00");

    await receive("sim");
    await processNext(deps);
    // o segundo turno recebe o historico inteiro do primeiro
    expect(model.calls[2].messages.length).toBe(5);
    const appt = await db.query("SELECT appointment.status, appointment.created_by FROM appointment");
    expect(appt.rows).toEqual([{ status: "confirmado", created_by: "bot" }]);
    const lead = await db.query("SELECT lead.name, lead.status FROM lead");
    expect(lead.rows[0]).toEqual({ name: "Joao Silva", status: "agendado" });
    expect(sent.map((s) => s.body)).toEqual([
      "Tenho 10:00 com o Rafa. Confirma corte terca 10:00?",
      "Pronto, Joao! Corte terca 15/12 as 10:00.",
    ]);
  });

  it("transferencia para humano: bot para e volta depois do tempo limite", async () => {
    const { sent, channel } = fakeChannel();
    const model = scriptedModel([
      [{ type: "tool_use", name: "transferir_humano", input: { motivo: "reclamacao" } }],
      [{ type: "text", text: "Entendo. Ja chamei alguem da equipe.", citations: null }],
    ]);
    const deps = { db, create: model.create, model: "m", channelFor: () => channel, now: () => now };
    await receive("o corte ficou horrivel");
    await processNext(deps);
    const conv = await db.query("SELECT conversation.status, conversation.handoff_reason FROM conversation");
    expect(conv.rows[0]).toEqual({ status: "humano", handoff_reason: "reclamacao" });

    await receive("alo?");
    expect(await processNext(deps)).toBe(false); // bot nao responde com humano na conversa
    expect(sent).toHaveLength(1);

    await db.query("UPDATE conversation SET handoff_at = now() - interval '3 hours'");
    expect(await releaseStaleHandoffs(db)).toBe(1);
  });

  it("transferencia avisa o dono: texto com link do painel, ou modelo quando configurado", async () => {
    await db.query("UPDATE tenant SET owner_whatsapp = '5512999990000'");
    const handoffScript = () => scriptedModel([
      [{ type: "tool_use", name: "transferir_humano", input: { motivo: "quer desconto" } }],
      [{ type: "text", text: "Vou chamar alguem da equipe.", citations: null }],
    ]);
    const { sent, channel } = fakeChannel();
    await receive("me da um desconto?");
    const m1 = handoffScript();
    await processNext({ db, create: m1.create, model: "m", channelFor: () => channel, now: () => now, notify: { panelUrl: "https://x/painel" } });
    const aviso = sent.find((s) => s.to === "5512999990000")!;
    expect(aviso.body).toContain("Joao (+5511988887777)");
    expect(aviso.body).toContain("quer desconto");
    expect(aviso.body).toContain("https://x/painel");

    const templates: unknown[] = [];
    const withTemplate = { ...channel, sendTemplate: async (...a: unknown[]) => (templates.push(a), "w") };
    await receive("outra pessoa", "5511977776666");
    const m2 = handoffScript();
    await processNext({ db, create: m2.create, model: "m", channelFor: () => withTemplate, now: () => now, notify: { template: "aviso_humano" } });
    expect(templates).toEqual([["5512999990000", "aviso_humano", "pt_BR", ["Joao (+5511977776666)", "quer desconto"]]]);
  });

  it("Twilio: aviso ao dono usa o modelo da ficha (ContentSid); cliente do iBarber recebe wa.me e a tela do iBarber", async () => {
    await db.query(
      `UPDATE tenant SET owner_whatsapp = '5512999990000', channel = 'twilio', twilio_from = '14155238886',
              handoff_template = 'HX123', booking_url = 'https://app.ibarber.com.br/agendar/navalha', ibarber_company_id = 'emp-1'`,
    );
    const handoffScript = () => scriptedModel([
      [{ type: "tool_use", name: "transferir_humano", input: { motivo: "reclamacao" } }],
      [{ type: "text", text: "Vou chamar alguem da equipe.", citations: null }],
    ]);
    const { sent, channel } = fakeChannel();
    const templates: unknown[] = [];
    const withTemplate = { ...channel, sendTemplate: async (...a: unknown[]) => (templates.push(a), "w") };
    await receive("quero reclamar");
    await processNext({ db, create: handoffScript().create, model: "m", channelFor: () => withTemplate, now: () => now, notify: { template: "modelo_da_meta" } });
    expect(templates).toEqual([["5512999990000", "HX123", "pt_BR", ["Joao (+5511988887777)", "reclamacao"]]]);

    // Sem modelo na ficha: no Twilio nao usa o modelo da Meta (env); manda texto.
    await db.query("UPDATE tenant SET handoff_template = NULL");
    await receive("outra", "5511977776666");
    await processNext({ db, create: handoffScript().create, model: "m", channelFor: () => withTemplate, now: () => now, notify: { template: "modelo_da_meta" } });
    expect(templates).toHaveLength(1);
    const aviso = sent.find((x) => x.to === "5512999990000")!;
    expect(aviso.body).toContain("https://wa.me/5511977776666");
    expect(aviso.body).toContain("https://app.ibarber.com.br/empresa/atendimento-ia");
    await db.query(
      "UPDATE tenant SET channel = 'meta', twilio_from = NULL, booking_url = NULL, ibarber_company_id = NULL, handoff_template = NULL",
    );
  });

  it("falha ao avisar o dono nao derruba o atendimento", async () => {
    await db.query("UPDATE tenant SET owner_whatsapp = '5512999990000'");
    const { sent, channel } = fakeChannel();
    const flaky = { sendText: async (to: string, body: string) => { if (to === "5512999990000") throw new Error("fora da janela"); return channel.sendText(to, body); } };
    const model = scriptedModel([
      [{ type: "tool_use", name: "transferir_humano", input: { motivo: "x" } }],
      [{ type: "text", text: "Ja chamei a equipe.", citations: null }],
    ]);
    const logs: string[] = [];
    await receive("oi");
    await processNext({ db, create: model.create, model: "m", channelFor: () => flaky, now: () => now, log: (m) => logs.push(m) });
    expect(sent).toEqual([{ to: "5511988887777", body: "Ja chamei a equipe." }]);
    expect(logs.some((l) => l.includes("avisar o dono"))).toBe(true);
  });

  it("erro no modelo: cliente recebe aviso e conversa vai para humano", async () => {
    const { sent, channel } = fakeChannel();
    const model = scriptedModel([new Error("API fora")]);
    await receive("oi");
    await processNext({ db, create: model.create, model: "m", channelFor: () => channel, now: () => now });
    expect(sent[0].body).toContain("problema");
    const conv = await db.query("SELECT conversation.status FROM conversation");
    expect(conv.rows[0].status).toBe("humano");
    const hist = await db.query("SELECT count(*)::int AS n FROM llm_message");
    expect(hist.rows[0].n).toBe(0); // historico nao fica pela metade
  });
});
