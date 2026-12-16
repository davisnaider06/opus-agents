/** Canal de saida. O agente so conhece esta interface; WhatsApp oficial, simulador de terminal e testes a implementam. */
export interface Channel {
  sendText(to: string, body: string): Promise<string | null>; // retorna o wamid, quando houver
  markReadAndTyping?(wamid: string): Promise<void>;
  /** Modelo aprovado na Meta; e o unico jeito de escrever para alguem fora da janela de 24 h. */
  sendTemplate?(to: string, name: string, language: string, bodyParams: string[]): Promise<string | null>;
}

export class WhatsAppCloudChannel implements Channel {
  constructor(
    private readonly phoneNumberId: string,
    private readonly accessToken: string,
    private readonly graphVersion: string,
  ) {}

  private async post(body: unknown): Promise<any> {
    const res = await fetch(`https://graph.facebook.com/${this.graphVersion}/${this.phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`WhatsApp API ${res.status}: ${JSON.stringify(json)}`);
    return json;
  }

  async sendText(to: string, body: string): Promise<string | null> {
    const json = await this.post({ messaging_product: "whatsapp", to, type: "text", text: { body } });
    return json?.messages?.[0]?.id ?? null;
  }

  async sendTemplate(to: string, name: string, language: string, bodyParams: string[]): Promise<string | null> {
    const json = await this.post({
      messaging_product: "whatsapp",
      to,
      type: "template",
      template: {
        name,
        language: { code: language },
        components: [{ type: "body", parameters: bodyParams.map((text) => ({ type: "text", text })) }],
      },
    });
    return json?.messages?.[0]?.id ?? null;
  }

  async markReadAndTyping(wamid: string): Promise<void> {
    await this.post({
      messaging_product: "whatsapp",
      status: "read",
      message_id: wamid,
      typing_indicator: { type: "text" },
    });
  }
}

/**
 * Contatos do simulador (wa_id comecando com "sim") nunca saem para a Meta: as respostas ficam so no banco.
 * Permite testar o agente com o modelo real em producao sem depender do app da Meta estar publicado.
 */
export const SIM_PREFIX = "sim";

export function withSimulator(real: () => Channel): Channel {
  return {
    async sendText(to, body) {
      return to.startsWith(SIM_PREFIX) ? null : real().sendText(to, body);
    },
    async markReadAndTyping(wamid) {
      if (!wamid.startsWith(SIM_PREFIX)) await real().markReadAndTyping?.(wamid);
    },
    async sendTemplate(to, name, language, params) {
      if (to.startsWith(SIM_PREFIX)) return null;
      const ch = real();
      if (!ch.sendTemplate) throw new Error("canal sem suporte a modelo");
      return ch.sendTemplate(to, name, language, params);
    },
  };
}
