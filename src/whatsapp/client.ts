/** Canal de saida. O agente so conhece esta interface; WhatsApp oficial, simulador de terminal e testes a implementam. */
export interface Channel {
  sendText(to: string, body: string): Promise<string | null>; // retorna o wamid, quando houver
  markReadAndTyping?(wamid: string): Promise<void>;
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

  async markReadAndTyping(wamid: string): Promise<void> {
    await this.post({
      messaging_product: "whatsapp",
      status: "read",
      message_id: wamid,
      typing_indicator: { type: "text" },
    });
  }
}
