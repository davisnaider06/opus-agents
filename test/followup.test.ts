import { DateTime } from "luxon";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../src/db.js";
import { followupConfig, nextFollowup } from "../src/followup.js";
import { ingestInbound } from "../src/inbound.js";
import { getTenant, type Tenant } from "../src/tenant.js";
import { processFollowup, processNext } from "../src/worker.js";
import { freshDb, scriptedModel, seedTenant } from "./helpers.js";

const TZ = "America/Sao_Paulo";
const at = (iso: string) => DateTime.fromISO(iso, { zone: TZ }).toJSDate();
const local = (d: Date | undefined) => (d ? DateTime.fromJSDate(d).setZone(TZ).toFormat("dd HH:mm") : null);

describe("nextFollowup (cadencia)", () => {
  const cfg = followupConfig({});

  it("padrao: 10 min, 1 h, 4 h dentro da janela", () => {
    const base = at("2026-12-16T09:00"), inbound = at("2026-12-16T08:58");
    expect(local(nextFollowup(cfg, 0, base, inbound, TZ)?.dueAt)).toBe("16 09:10");
    expect(local(nextFollowup(cfg, 1, base, inbound, TZ)?.dueAt)).toBe("16 10:00");
    expect(local(nextFollowup(cfg, 2, base, inbound, TZ)?.dueAt)).toBe("16 13:00");
  });

  it("passo que cai no silencio (21h-8h) vai para as 8h, e o que passa da janela encaixa no fim dela", () => {
    const base = at("2026-12-16T09:00"), inbound = at("2026-12-16T08:58");
    // 22 h depois = 07:00 do dia 17, silencio -> 08:00, ainda dentro da janela (fecha 08:43)
    const n = nextFollowup(cfg, 3, base, inbound, TZ, at("2026-12-16T13:00"));
    expect(local(n?.dueAt)).toBe("17 08:00");
    // Conversa a noite: 1 h depois das 20:30 cai no silencio
    const late = nextFollowup(cfg, 1, at("2026-12-16T20:30"), at("2026-12-16T20:29"), TZ);
    expect(local(late?.dueAt)).toBe("17 08:00");
  });

  it("sem modelos, acabou a janela acabou o follow-up; com modelos segue fora dela", () => {
    const base = at("2026-12-16T09:00"), inbound = at("2026-12-16T08:58");
    expect(nextFollowup(cfg, 4, base, inbound, TZ)).toBeNull();
    const withT = followupConfig({ templates: [{ after_hours: 48, template: "HX1", preview: "Oi {{1}}" }] });
    const t = nextFollowup(withT, 4, base, inbound, TZ);
    expect(t?.step).toBe(4);
    expect(t?.template?.template).toBe("HX1");
    expect(local(t?.dueAt)).toBe("18 09:00");
  });

  it("desligado nao agenda nada", () => {
    expect(nextFollowup(followupConfig({ enabled: false }), 0, new Date(), new Date(), TZ)).toBeNull();
  });
});

describe("follow-up no worker", () => {
  let db: Db;
  let tenant: Tenant;
  let seq = 0;
  const realNow = () => DateTime.now();
  const later = (min: number) => () => DateTime.now().plus({ minutes: min });
  const receive = (text: string) =>
    ingestInbound(db, tenant, { phoneNumberId: "PNID", waId: "5511988887777", profileName: "Joao Silva", wamid: `f${seq++}`, timestamp: new Date(), type: "text", text }, 0);

  function channel() {
    const sent: Array<{ to: string; body: string }> = [];
    const templates: Array<{ to: string; name: string; params: string[] }> = [];
    return {
      sent, templates,
      channel: {
        sendText: async (to: string, body: string) => (sent.push({ to, body }), `out.${sent.length}`),
        sendTemplate: async (to: string, name: string, _l: string, params: string[]) => (templates.push({ to, name, params }), "tpl.1"),
      },
    };
  }
  const due = async () =>
    (await db.query("SELECT conversation.followup_step AS step, conversation.followup_due_at AS due FROM conversation")).rows[0];

  beforeEach(async () => {
    db?.end();
    db = await freshDb();
    const t = await seedTenant(db);
    // Sem horario de silencio, para o teste nao depender da hora em que roda
    await db.query("UPDATE tenant SET followup = $2 WHERE tenant.id = $1", [t.id, JSON.stringify({ quiet_hours: ["00:00", "00:00"] })]);
    tenant = await getTenant(db, t.id);
  });
  afterAll(() => db?.end());

  it("cliente some: Stella retoma com o contexto, cadencia anda e resposta do cliente zera", async () => {
    await receive("quanto custa o corte?");
    const model = scriptedModel([
      [{ type: "text", text: "R$ 50. Quer marcar?", citations: null }],
      [{ type: "text", text: "Joao, ainda quer garantir seu horario?", citations: null }],
    ]);
    const ch = channel();
    await processNext({ db, create: model.create, model: "m", channelFor: () => ch.channel, now: realNow });
    const armed = await due();
    expect(armed.step).toBe(0);
    expect(armed.due.getTime() - Date.now()).toBeGreaterThan(9 * 60_000);

    // ainda nao venceu
    expect(await processFollowup({ db, create: model.create, model: "m", channelFor: () => ch.channel, now: later(5) })).toBe(false);
    expect(await processFollowup({ db, create: model.create, model: "m", channelFor: () => ch.channel, now: later(11) })).toBe(true);
    const instr = model.calls[1].messages.at(-1)!.content as Array<{ text: string }>;
    expect(instr[0].text).toContain("FOLLOW-UP AUTOMATICO 1");
    expect(ch.sent.at(-1)!.body).toBe("Joao, ainda quer garantir seu horario?");
    const fu = await db.query("SELECT message.followup_step AS s FROM message WHERE message.direction = 'out' ORDER BY message.id");
    expect(fu.rows.map((r) => r.s)).toEqual([null, 0]);
    const after = await due();
    expect(after.step).toBe(1);
    expect(after.due).not.toBeNull();

    // cliente respondeu: cadencia para ate a Stella responder de novo
    await receive("opa, quero sim");
    expect((await due()).due).toBeNull();
  });

  it("cliente sem interesse (lead perdido) ou com agendamento nao recebe follow-up", async () => {
    await receive("oi");
    const model = scriptedModel([[{ type: "text", text: "Oi! Como posso ajudar?", citations: null }]]);
    const ch = channel();
    await processNext({ db, create: model.create, model: "m", channelFor: () => ch.channel, now: realNow });
    await db.query("UPDATE lead SET status = 'perdido'");
    expect(await processFollowup({ db, create: model.create, model: "m", channelFor: () => ch.channel, now: later(11) })).toBe(true);
    expect(model.calls).toHaveLength(1);
    expect(ch.sent).toHaveLength(1);
  });

  it("fora da janela vai o modelo aprovado com o primeiro nome, e a Stella fica sabendo na proxima resposta", async () => {
    await db.query("UPDATE tenant SET followup = $2 WHERE tenant.id = $1", [
      tenant.id,
      JSON.stringify({ quiet_hours: ["00:00", "00:00"], in_window_min: [10], templates: [{ after_hours: 48, template: "HXabc", preview: "Oi {{1}}, ainda tem interesse?" }] }),
    ]);
    tenant = await getTenant(db, tenant.id);
    await receive("oi");
    const model = scriptedModel([
      [{ type: "text", text: "Oi! Como posso ajudar?", citations: null }],
      [{ type: "text", text: "Ainda por aqui?", citations: null }],
      [{ type: "text", text: "Que bom que voltou!", citations: null }],
    ]);
    const ch = channel();
    const deps = (now: () => DateTime) => ({ db, create: model.create, model: "m", channelFor: () => ch.channel, now });
    await processNext(deps(realNow));
    await processFollowup(deps(later(11)));
    expect((await due()).step).toBe(1);
    await processFollowup(deps(later(48 * 60 + 5)));
    expect(ch.templates).toEqual([{ to: "5511988887777", name: "HXabc", params: ["Joao"] }]);
    expect((await due()).due).toBeNull(); // acabou a cadencia

    // cliente volta depois de 2 dias: conversa nova, e a Stella sabe o que foi enviado
    await db.query("UPDATE conversation SET last_inbound_at = now() - interval '49 hours'");
    await receive("oi, voltei");
    await processNext(deps(realNow));
    const last = model.calls.at(-1)!.messages.at(-1)!.content as Array<{ text: string }>;
    expect(last[0].text).toContain('voce enviou: "Oi Joao, ainda tem interesse?"');
  });
});
