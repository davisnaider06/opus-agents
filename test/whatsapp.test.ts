import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import type { Db } from "../src/db.js";
import { buildServer } from "../src/server.js";
import { parseStatuses, parseWebhook, verifySignature } from "../src/whatsapp/webhook.js";
import { withSimulator } from "../src/whatsapp/client.js";
import { fakeChannel, freshDb, seedTenant, TEST_DB } from "./helpers.js";

const payload = (id: string, body: string, type = "text") => ({
  object: "whatsapp_business_account",
  entry: [{
    id: "WABA",
    changes: [{
      field: "messages",
      value: {
        messaging_product: "whatsapp",
        metadata: { display_phone_number: "5511999999999", phone_number_id: "PNID" },
        contacts: [{ profile: { name: "Joao" }, wa_id: "5511988887777" }],
        messages: [type === "text"
          ? { from: "5511988887777", id, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body } }
          : { from: "5511988887777", id, timestamp: String(Math.floor(Date.now() / 1000)), type: "audio", audio: { id: "a1" } }],
      },
    }],
  }],
});

describe("parseWebhook", () => {
  it("extrai texto e descreve audio", () => {
    expect(parseWebhook(payload("w1", "oi"))[0]).toMatchObject({ waId: "5511988887777", profileName: "Joao", text: "oi", phoneNumberId: "PNID" });
    expect(parseWebhook(payload("w2", "", "audio"))[0].text).toContain("audio");
  });
  it("ignora eventos de status", () => {
    expect(parseWebhook({ entry: [{ changes: [{ field: "messages", value: { statuses: [{}] } }] }] })).toEqual([]);
  });
});

describe("parseStatuses", () => {
  it("extrai status de entrega e o erro de uma falha", () => {
    const failed = {
      entry: [{ changes: [{ field: "messages", value: { statuses: [{
        id: "wamid.X", status: "failed", recipient_id: "5511988887777",
        errors: [{ code: 131026, title: "Message undeliverable", error_data: { details: "x" } }],
      }] } }] }],
    };
    expect(parseStatuses(failed)).toEqual([
      { wamid: "wamid.X", status: "failed", recipient: "5511988887777", errors: [{ code: 131026, title: "Message undeliverable", message: undefined, details: "x" }] },
    ]);
    expect(parseStatuses(payload("w1", "oi"))).toEqual([]);
  });
});

describe("verifySignature", () => {
  const body = Buffer.from('{"a":1}');
  const sig = "sha256=" + createHmac("sha256", "segredo").update(body).digest("hex");
  it("aceita assinatura certa e recusa errada", () => {
    expect(verifySignature(body, sig, "segredo")).toBe(true);
    expect(verifySignature(body, sig, "outro")).toBe(false);
    expect(verifySignature(body, undefined, "segredo")).toBe(false);
  });
});

describe("rotas do webhook", () => {
  let db: Db;
  const config = loadConfig({ DATABASE_URL: TEST_DB, WA_VERIFY_TOKEN: "vt", WA_APP_SECRET: "segredo", ADMIN_TOKEN: "adm", REPLY_DEBOUNCE_MS: "4000" });
  beforeAll(async () => {
    db = await freshDb();
    await seedTenant(db);
  });
  afterAll(() => db.end());

  const post = (app: ReturnType<typeof buildServer>, body: object, secret = "segredo") => {
    const raw = JSON.stringify(body);
    return app.inject({
      method: "POST", url: "/webhooks/whatsapp", payload: raw,
      headers: { "content-type": "application/json", "x-hub-signature-256": "sha256=" + createHmac("sha256", secret).update(raw).digest("hex") },
    });
  };

  it("verificacao da Meta devolve o challenge so com o token certo", async () => {
    const app = buildServer({ db, config, channelFor: () => fakeChannel().channel });
    const ok = await app.inject({ url: "/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=vt&hub.challenge=123" });
    expect(ok.body).toBe("123");
    const bad = await app.inject({ url: "/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=x&hub.challenge=123" });
    expect(bad.statusCode).toBe(403);
  });

  it("recusa assinatura invalida e grava mensagem valida uma vez so", async () => {
    const app = buildServer({ db, config, channelFor: () => fakeChannel().channel });
    expect((await post(app, payload("w10", "oi"), "errado")).statusCode).toBe(401);
    expect((await post(app, payload("w10", "oi"))).statusCode).toBe(200);
    expect((await post(app, payload("w10", "oi"))).statusCode).toBe(200); // reenvio da Meta
    const r = await db.query("SELECT count(*)::int AS n FROM message WHERE message.wamid = 'w10'");
    expect(r.rows[0].n).toBe(1);
    const conv = await db.query("SELECT conversation.reply_due_at FROM conversation");
    expect(conv.rows[0].reply_due_at).not.toBeNull();
  });

  it("admin exige token", async () => {
    const app = buildServer({ db, config, channelFor: () => fakeChannel().channel });
    expect((await app.inject({ url: "/admin/tenants/1/report" })).statusCode).toBe(401);
    const ok = await app.inject({ url: "/admin/tenants/1/report", headers: { authorization: "Bearer adm" } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().leads.novos).toBe(1);
  });
});

describe("simulador", () => {
  let db: Db;
  const config = loadConfig({ DATABASE_URL: TEST_DB, ADMIN_TOKEN: "adm" });
  beforeAll(async () => {
    db = await freshDb();
    await seedTenant(db);
  });
  afterAll(() => db.end());

  it("grava a mensagem como contato sim- e agenda resposta imediata", async () => {
    const app = buildServer({ db, config, channelFor: () => fakeChannel().channel });
    expect((await app.inject({ url: "/simulador" })).statusCode).toBe(200);
    expect((await app.inject({ url: "/painel" })).statusCode).toBe(200);
    const ts = await app.inject({ url: "/admin/tenants", headers: { authorization: "Bearer adm" } });
    expect(ts.json()).toEqual([{ id: 1, slug: "teste", name: "Barbearia Teste" }]);
    const noAuth = await app.inject({ method: "POST", url: "/admin/tenants/1/simulate", payload: { text: "oi" } });
    expect(noAuth.statusCode).toBe(401);
    const r = await app.inject({
      method: "POST", url: "/admin/tenants/1/simulate", headers: { authorization: "Bearer adm" },
      payload: { from: "teste", text: "oi", wait: false },
    });
    expect(r.statusCode).toBe(200);
    const lead = await db.query("SELECT lead.wa_id FROM lead");
    expect(lead.rows[0].wa_id).toBe("sim-teste");
    const conv = await db.query("SELECT conversation.reply_due_at <= now() AS due FROM conversation");
    expect(conv.rows[0].due).toBe(true);
  });

  it("canal nunca envia para contato do simulador", async () => {
    const real = fakeChannel();
    const ch = withSimulator(() => real.channel);
    expect(await ch.sendText("sim-x", "oi")).toBeNull();
    await ch.sendText("5511988887777", "oi");
    expect(real.sent).toEqual([{ to: "5511988887777", body: "oi" }]);
  });
});

describe("release-all", () => {
  it("devolve ao bot as conversas com humano do cliente", async () => {
    const db = await freshDb();
    await seedTenant(db);
    const config = loadConfig({ DATABASE_URL: TEST_DB, ADMIN_TOKEN: "adm" });
    const app = buildServer({ db, config, channelFor: () => fakeChannel().channel });
    await app.inject({ method: "POST", url: "/admin/tenants/1/simulate", headers: { authorization: "Bearer adm" }, payload: { text: "oi", wait: false } });
    await db.query("UPDATE conversation SET status = 'humano'");
    const r = await app.inject({ method: "POST", url: "/admin/tenants/1/release-all", headers: { authorization: "Bearer adm" } });
    expect(r.json().released).toBe(1);
    expect((await db.query("SELECT conversation.status FROM conversation")).rows[0].status).toBe("bot");
    await db.end();
  });
});
