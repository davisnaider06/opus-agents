import { createHmac } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import type { Db } from "../src/db.js";
import { buildServer } from "../src/server.js";
import { parseTwilioInbound, TwilioChannel, twilioDigits, verifyTwilioSignature } from "../src/whatsapp/twilio.js";
import { fakeChannel, freshDb, seedTenant, TEST_DB } from "./helpers.js";

const sign = (url: string, params: Record<string, string>, token: string) =>
  createHmac("sha1", token).update(url + Object.keys(params).sort().map((k) => k + params[k]).join("")).digest("base64");

describe("twilio: parse e assinatura", () => {
  it("normaliza numeros e converte texto e audio", () => {
    expect(twilioDigits("whatsapp:+5512991015266")).toBe("5512991015266");
    expect(parseTwilioInbound({ MessageSid: "SM1", From: "whatsapp:+5511988887777", To: "whatsapp:+14155238886", Body: "oi", ProfileName: "Joao", NumMedia: "0" }))
      .toMatchObject({ waId: "5511988887777", phoneNumberId: "14155238886", wamid: "SM1", type: "text", text: "oi", profileName: "Joao" });
    expect(parseTwilioInbound({ MessageSid: "SM2", From: "whatsapp:+5511988887777", To: "whatsapp:+14155238886", Body: "", NumMedia: "1", MediaContentType0: "audio/ogg" }))
      .toMatchObject({ type: "audio", text: "[o cliente enviou um audio]" });
    expect(parseTwilioInbound({})).toBeNull();
  });

  it("confere a assinatura com URL + parametros ordenados", () => {
    const params = { To: "whatsapp:+1", From: "whatsapp:+2", Body: "oi" };
    const sig = sign("https://x.com/webhooks/twilio", params, "tok");
    expect(verifyTwilioSignature("https://x.com/webhooks/twilio", params, sig, "tok")).toBe(true);
    expect(verifyTwilioSignature("https://x.com/webhooks/twilio", { ...params, Body: "tchau" }, sig, "tok")).toBe(false);
    expect(verifyTwilioSignature("https://x.com/webhooks/twilio", params, undefined, "tok")).toBe(false);
  });
});

describe("twilio: envio", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("posta formulario com whatsapp:+ e status callback", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ sid: "SMout" }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const ch = new TwilioChannel("AC1", "tok", "14155238886", "https://x.com/webhooks/twilio/status");
    expect(await ch.sendText("5512991015266", "ola")).toBe("SMout");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.twilio.com/2010-04-01/Accounts/AC1/Messages.json");
    const form = new URLSearchParams(init.body as URLSearchParams);
    expect(form.get("From")).toBe("whatsapp:+14155238886");
    expect(form.get("To")).toBe("whatsapp:+5512991015266");
    expect(form.get("StatusCallback")).toBe("https://x.com/webhooks/twilio/status");
  });

  it("erro do Twilio vira excecao com o corpo", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ code: 63015 }), { status: 400 }));
    await expect(new TwilioChannel("AC1", "tok", "1").sendText("2", "x")).rejects.toThrow(/63015/);
  });
});

describe("twilio: webhook", () => {
  let db: Db;
  const config = loadConfig({ DATABASE_URL: TEST_DB, TWILIO_AUTH_TOKEN: "tok", PUBLIC_URL: "https://bot.test", REPLY_DEBOUNCE_MS: "4000" });
  beforeAll(async () => {
    db = await freshDb();
    const t = await seedTenant(db);
    await db.query("UPDATE tenant SET channel = 'twilio', twilio_from = '14155238886' WHERE tenant.id = $1", [t.id]);
  });
  afterAll(() => db.end());

  const post = (app: ReturnType<typeof buildServer>, url: string, params: Record<string, string>, token = "tok") =>
    app.inject({
      method: "POST", url, payload: new URLSearchParams(params).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": sign("https://bot.test" + url, params, token) },
    });

  it("grava a mensagem do cliente certo uma vez so e recusa assinatura errada", async () => {
    const app = buildServer({ db, config, channelFor: () => fakeChannel().channel });
    const params = { MessageSid: "SM10", From: "whatsapp:+5511988887777", To: "whatsapp:+14155238886", Body: "oi", NumMedia: "0" };
    expect((await post(app, "/webhooks/twilio", params, "errado")).statusCode).toBe(403);
    const ok = await post(app, "/webhooks/twilio", params);
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toBe("<Response></Response>");
    await post(app, "/webhooks/twilio", params); // reenvio
    const r = await db.query("SELECT count(*)::int AS n FROM message WHERE message.wamid = 'SM10'");
    expect(r.rows[0].n).toBe(1);
    const lead = await db.query("SELECT lead.wa_id FROM lead");
    expect(lead.rows[0].wa_id).toBe("5511988887777");
  });

  it("ignora numero sem cliente e aceita status", async () => {
    const app = buildServer({ db, config, channelFor: () => fakeChannel().channel });
    const params = { MessageSid: "SM11", From: "whatsapp:+5511988887777", To: "whatsapp:+19999999999", Body: "oi" };
    expect((await post(app, "/webhooks/twilio", params)).statusCode).toBe(200);
    const r = await db.query("SELECT count(*)::int AS n FROM message WHERE message.wamid = 'SM11'");
    expect(r.rows[0].n).toBe(0);
    expect((await post(app, "/webhooks/twilio/status", { MessageSid: "SMout", MessageStatus: "undelivered", ErrorCode: "63016" })).statusCode).toBe(204);
  });
});
