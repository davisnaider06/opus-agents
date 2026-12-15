import { createHmac, timingSafeEqual } from "node:crypto";

/** Confere o X-Hub-Signature-256 que a Meta manda em cada webhook (HMAC-SHA256 do corpo cru com o App Secret). */
export function verifySignature(rawBody: Buffer, header: string | undefined, appSecret: string): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest();
  const received = Buffer.from(header.slice("sha256=".length), "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export interface InboundMessage {
  phoneNumberId: string;
  waId: string;
  profileName: string | null;
  wamid: string;
  timestamp: Date;
  type: string;
  text: string | null; // texto, legenda ou descricao do que chegou
}

const describe: Record<string, string> = {
  audio: "[o cliente enviou um audio]",
  image: "[o cliente enviou uma imagem]",
  video: "[o cliente enviou um video]",
  document: "[o cliente enviou um documento]",
  sticker: "[o cliente enviou uma figurinha]",
  location: "[o cliente enviou uma localizacao]",
  contacts: "[o cliente enviou um contato]",
};

/** Extrai as mensagens recebidas do payload do webhook. Status de entrega e outros eventos sao ignorados. */
export function parseWebhook(payload: any): InboundMessage[] {
  const out: InboundMessage[] = [];
  for (const entry of payload?.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      const value = change?.value;
      if (change?.field !== "messages" || !value?.messages) continue;
      const phoneNumberId = value.metadata?.phone_number_id;
      const names = new Map<string, string>(
        (value.contacts ?? []).map((c: any) => [c.wa_id, c.profile?.name]),
      );
      for (const m of value.messages) {
        let text: string | null = null;
        if (m.type === "text") text = m.text?.body ?? null;
        else if (m.type === "button") text = m.button?.text ?? null;
        else if (m.type === "interactive")
          text = m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? null;
        else {
          const caption = m[m.type]?.caption;
          text = [describe[m.type] ?? `[mensagem do tipo ${m.type}]`, caption].filter(Boolean).join(" ");
        }
        out.push({
          phoneNumberId,
          waId: m.from,
          profileName: names.get(m.from) ?? null,
          wamid: m.id,
          timestamp: new Date(Number(m.timestamp) * 1000),
          type: m.type,
          text,
        });
      }
    }
  }
  return out;
}

export interface DeliveryStatus {
  wamid: string;
  status: string; // sent, delivered, read, failed
  recipient: string;
  errors: { code?: number; title?: string; message?: string; details?: string }[];
}

/** Extrai os status de entrega (sent/delivered/read/failed). Uma falha de entrega so aparece aqui: o POST de envio ja tinha voltado 200. */
export function parseStatuses(payload: any): DeliveryStatus[] {
  const out: DeliveryStatus[] = [];
  for (const entry of payload?.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      if (change?.field !== "messages") continue;
      for (const s of change?.value?.statuses ?? []) {
        out.push({
          wamid: s.id,
          status: s.status,
          recipient: s.recipient_id,
          errors: (s.errors ?? []).map((e: any) => ({
            code: e.code,
            title: e.title,
            message: e.message,
            details: e.error_data?.details,
          })),
        });
      }
    }
  }
  return out;
}
