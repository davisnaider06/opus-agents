import { readFileSync } from "node:fs";
import { DateTime } from "luxon";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSystemPrompt } from "../src/agent/prompt.js";
import { executeTool, toolDefinitions, toolsFor } from "../src/agent/tools.js";
import { loadConfig } from "../src/config.js";
import type { Db } from "../src/db.js";
import { buildServer } from "../src/server.js";
import { getTenant, type Tenant } from "../src/tenant.js";
import { tenantFileSchema } from "../src/tenant-upsert.js";
import { fakeChannel, freshDb, seedTenant, TEST_DB } from "./helpers.js";

const tz = "America/Sao_Paulo";
const svc = [{ id: 1, name: "Consulta", duration_min: 30, price_cents: 20000 }];
const pro = [{ id: 1, name: "Dra. Ana" }];

describe("prompt por nicho", () => {
  let db: Db;
  let base: Tenant;
  beforeAll(async () => {
    db = await freshDb();
    base = await seedTenant(db);
  });
  afterAll(() => db.end());

  it("ficha sem campos novos gera o prompt de sempre (agenda, tom padrao, sem regra de saude)", () => {
    const p = buildSystemPrompt(base, svc, pro);
    expect(p).toContain("Agenda, remarca e cancela");
    expect(p).toContain("No maximo um emoji por mensagem");
    expect(p).not.toContain("Area da saude");
    expect(p).not.toContain("Regras especificas");
  });

  it("tom, dados para agendar, assuntos para humano, regras extras e saude entram no prompt", () => {
    const t: Tenant = {
      ...base, tone: "formal, trata por senhor ou senhora, sem emoji", booking_fields: ["convenio", "data de nascimento"],
      handoff_topics: ["resultado de exame"], extra_rules: "Nao atendemos menores de 12 anos.", health_data: true,
    };
    const p = buildSystemPrompt(t, svc, pro);
    expect(p).toContain("Tom de voz deste negocio: formal, trata por senhor ou senhora, sem emoji");
    expect(p).not.toContain("No maximo um emoji");
    expect(p).toContain("convenio, data de nascimento");
    expect(p).toContain("  - resultado de exame");
    expect(p).toContain("Nao atendemos menores de 12 anos.");
    expect(p).toContain("192 (SAMU)");
  });

  it("jeito de conversar: curto, sem se anunciar virtual, sem oferecer agenda no oi, nao nega ser automatico", () => {
    const p = buildSystemPrompt(base, svc, pro);
    expect(p).not.toContain("secretaria virtual de");
    expect(p).not.toContain("24 horas por dia");
    expect(p).toContain("no maximo 2 frases curtas");
    expect(p).toContain("so cumprimentou");
    expect(p).toContain("SPIN");
    expect(p).toContain("nao negue");
    expect(p).toContain(`Sou a ${base.agent_name}, assistente da ${base.name}`);
    expect(p).toContain("perguntar especificamente o que voce e");
    expect(p).not.toContain("Pergunte tudo numa mensagem so");
  });

  it("servico com preco zero aparece como gratuito", () => {
    const p = buildSystemPrompt(base, [{ id: 1, name: "Diagnostico", duration_min: 45, price_cents: 0 }], pro);
    expect(p).toContain("Diagnostico, 45 min, gratuito");
  });

  it("sem agenda: some a secao de profissionais e as ferramentas de agenda", async () => {
    const t: Tenant = { ...base, scheduling_enabled: false };
    const p = buildSystemPrompt(t, svc, pro);
    expect(p).toContain("nao agenda pelo WhatsApp");
    expect(p).not.toContain("## Profissionais");
    expect(p).not.toContain("buscar_horarios");
    expect(toolsFor(t).map((x) => x.name)).toEqual(["atualizar_lead", "transferir_humano"]);
    expect(toolsFor(base)).toBe(toolDefinitions);
    const r = await executeTool("buscar_horarios", { servico_id: 1, data: "2026-12-15" }, { db, tenant: t, leadId: 1, conversationId: 1, now: DateTime.now() });
    expect(r.isError).toBe(true);
  });

  it("agendar grava os dados pedidos junto do agendamento", async () => {
    await db.query("INSERT INTO lead (tenant_id, wa_id) VALUES ($1, '5511900000000')", [base.id]);
    const lead = await db.query("SELECT lead.id::int AS id FROM lead WHERE lead.tenant_id = $1", [base.id]);
    const now = DateTime.fromISO("2026-12-12T07:00", { zone: tz });
    const r = await executeTool(
      "agendar",
      { servico_id: 1, inicio: "2026-12-15T10:00", dados: [{ campo: "convenio", valor: "Unimed" }] },
      { db, tenant: await getTenant(db, base.id), leadId: lead.rows[0].id, conversationId: 1, now },
    );
    expect(r.isError).toBeFalsy();
    const a = await db.query("SELECT appointment.details FROM appointment WHERE appointment.tenant_id = $1", [base.id]);
    expect(a.rows[0].details).toEqual({ convenio: "Unimed" });
  });
});

describe("definicao das ferramentas", () => {
  // Regressao: a API recusa (400) objeto com additionalProperties diferente de false, e a recusa derruba todo atendimento.
  it("todo objeto do schema tem additionalProperties: false", () => {
    const walk = (node: any, path: string): string[] => {
      if (!node || typeof node !== "object") return [];
      const bad = node.type === "object" && node.additionalProperties !== false ? [path] : [];
      return bad.concat(...Object.entries(node).map(([k, v]) => walk(v, `${path}.${k}`)));
    };
    expect(toolDefinitions.flatMap((t) => walk(t.input_schema, t.name))).toEqual([]);
  });
});

describe("ficha", () => {
  const modelo = JSON.parse(readFileSync("tenants/_modelo.json", "utf8"));
  it("agenda ligada exige servico e profissional; desligada nao", () => {
    expect(() => tenantFileSchema.parse({ ...modelo, services: [], professionals: [] })).toThrow(/servico e um profissional/);
    const f = tenantFileSchema.parse({ ...modelo, scheduling: false, services: [], professionals: [] });
    expect(f.scheduling).toBe(false);
  });
});

describe("API da ficha", () => {
  let db: Db;
  const config = loadConfig({ DATABASE_URL: TEST_DB, ADMIN_TOKEN: "adm" });
  const auth = { authorization: "Bearer adm" };
  beforeAll(async () => {
    db = await freshDb();
  });
  afterAll(() => db.end());
  const ficha = () => ({ ...JSON.parse(readFileSync("tenants/_modelo.json", "utf8")), slug: "clinica-x", name: "Clinica X", niche: "clinica", health: true, booking_fields: ["convenio"] });

  it("schema, criar, ler e atualizar", async () => {
    const app = buildServer({ db, config, channelFor: () => fakeChannel().channel });
    const schema = await app.inject({ url: "/admin/ficha/schema", headers: auth });
    expect(schema.json().properties.booking_fields.type).toBe("array");

    expect((await app.inject({ method: "PUT", url: "/admin/fichas/clinica-x", payload: ficha() })).statusCode).toBe(401);
    const put = await app.inject({ method: "PUT", url: "/admin/fichas/clinica-x", headers: auth, payload: ficha() });
    expect(put.json()).toMatchObject({ ok: true });

    const got = await app.inject({ url: "/admin/fichas/clinica-x", headers: auth });
    expect(got.json()).toMatchObject({ slug: "clinica-x", niche: "clinica", health: true, booking_fields: ["convenio"], scheduling: true });
    expect(tenantFileSchema.safeParse(got.json()).success).toBe(true); // o que sai do GET volta no PUT

    await app.inject({ method: "PUT", url: "/admin/fichas/clinica-x", headers: auth, payload: { ...ficha(), tone: "formal" } });
    expect((await app.inject({ url: "/admin/fichas/clinica-x", headers: auth })).json().tone).toBe("formal");
  });

  it("erros: ficha invalida diz o campo, slug diferente, cliente inexistente", async () => {
    const app = buildServer({ db, config, channelFor: () => fakeChannel().channel });
    const bad = await app.inject({ method: "PUT", url: "/admin/fichas/clinica-x", headers: auth, payload: { ...ficha(), owner_whatsapp: "123" } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().issues[0].campo).toBe("owner_whatsapp");
    expect((await app.inject({ method: "PUT", url: "/admin/fichas/outra", headers: auth, payload: ficha() })).statusCode).toBe(400);
    expect((await app.inject({ url: "/admin/fichas/nao-existe", headers: auth })).statusCode).toBe(404);
  });
});
