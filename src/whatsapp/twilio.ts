import { createHmac, timingSafeEqual } from "node:crypto";
import type { Channel } from "./client.js";
import type { InboundMessage } from "./webhook.js";

/** Twilio escreve numeros como "whatsapp:+5512999990000"; no banco guardamos so os digitos, igual ao wa_id da Meta. */
export const twilioDigits = (addr: string | undefined): string => (addr ?? "").replace(/^whatsapp:/, "").replace(/\D/g, "");
const twilioAddr = (digits: string) => `whatsapp:+${digits}`;

/**
 * Confere o X-Twilio-Signature: HMAC-SHA1 (Auth Token) da URL publica completa seguida de cada
 * parametro do POST em ordem alfabetica (nome + valor), em base64.
 */
export function verifyTwilioSignature(url: string, params: Record<string, string>, header: string | undefined, authToken: string): boolean {
  if (!header) return false;
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  const expected = createHmac("sha1", authToken).update(data).digest();
  const received = Buffer.from(header, "base64");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

const mediaLabel: Record<string, string> = {
  audio: "[o cliente enviou um audio]",
  image: "[o cliente enviou uma imagem]",
  video: "[o cliente enviou um video]",
  application: "[o cliente enviou um documento]",
};

/** Converte o POST de mensagem recebida do Twilio no mesmo formato do webhook da Meta. */
export function parseTwilioInbound(p: Record<string, string>): InboundMessage | null {
  if (!p.MessageSid || !p.From) return null;
  const numMedia = Number(p.NumMedia ?? 0);
  let type = "text";
  let text: string | null = p.Body || null;
  if (numMedia > 0) {
    const kind = (p.MediaContentType0 ?? "").split("/")[0];
    type = kind === "application" ? "document" : kind || "media";
    text = [mediaLabel[kind] ?? "[o cliente enviou um arquivo]", p.Body].filter(Boolean).join(" ");
  } else if (p.Latitude && p.Longitude) {
    type = "location";
    text = "[o cliente enviou uma localizacao]";
  }
  return {
    phoneNumberId: twilioDigits(p.To),
    waId: twilioDigits(p.WaId || p.From),
    profileName: p.ProfileName || null,
    wamid: p.MessageSid,
    timestamp: new Date(),
    type,
    text,
  };
}

export class TwilioChannel implements Channel {
  constructor(
    private readonly accountSid: string,
    private readonly authToken: string,
    private readonly fromDigits: string,
    private readonly statusCallback?: string,
  ) {}

  async sendText(to: string, body: string): Promise<string | null> {
    return this.send(to, { Body: body });
  }

  /** Modelo aprovado: no Twilio o "nome" e o ContentSid (HX...). Variaveis viram {"1": ..., "2": ...}. */
  async sendTemplate(to: string, contentSid: string, _language: string, bodyParams: string[]): Promise<string | null> {
    const vars = Object.fromEntries(bodyParams.map((v, i) => [String(i + 1), v]));
    return this.send(to, { ContentSid: contentSid, ContentVariables: JSON.stringify(vars) });
  }

  private async send(to: string, fields: Record<string, string>): Promise<string | null> {
    const form = new URLSearchParams({ From: twilioAddr(this.fromDigits), To: twilioAddr(to), ...fields });
    if (this.statusCallback) form.set("StatusCallback", this.statusCallback);
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${this.accountSid}/Messages.json`, {
      method: "POST",
      headers: {
        Authorization: "Basic " + Buffer.from(`${this.accountSid}:${this.authToken}`).toString("base64"),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form,
    });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Twilio API ${res.status}: ${JSON.stringify(json)}`);
    return json?.sid ?? null;
  }
}
