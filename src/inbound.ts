import { withTx, type Db } from "./db.js";
import type { Tenant } from "./tenant.js";
import type { InboundMessage } from "./whatsapp/webhook.js";

/** Depois de 24h sem mensagem do cliente, a proxima abre uma conversa nova (coincide com a janela do WhatsApp). */
const CONVERSATION_GAP_HOURS = 24;

export interface IngestResult {
  duplicate: boolean;
  conversationId?: number;
  leadId?: number;
}

/**
 * Registra a mensagem recebida e agenda a resposta para daqui a debounceMs.
 * Mensagens seguidas empurram o prazo, entao "oi" + "queria marcar" viram uma resposta so.
 * Idempotente pelo wamid: a Meta reenvia webhooks e o reenvio nao gera resposta dupla.
 */
export async function ingestInbound(db: Db, tenant: Tenant, msg: InboundMessage, debounceMs: number): Promise<IngestResult> {
  return withTx(db, async (tx) => {
    const lead = await tx.query(
      `INSERT INTO lead (tenant_id, wa_id, profile_name, first_message_at, last_message_at)
       VALUES ($1, $2, $3, $4, $4)
       ON CONFLICT (tenant_id, wa_id) DO UPDATE
         SET last_message_at = GREATEST(lead.last_message_at, EXCLUDED.last_message_at),
             profile_name = COALESCE(EXCLUDED.profile_name, lead.profile_name)
       RETURNING lead.id::int AS id`,
      [tenant.id, msg.waId, msg.profileName, msg.timestamp],
    );
    const leadId: number = lead.rows[0].id; // a linha do lead fica travada ate o fim da transacao

    const dup = await tx.query("SELECT 1 FROM message WHERE message.wamid = $1", [msg.wamid]);
    if (dup.rowCount) return { duplicate: true };

    let conv = await tx.query(
      `SELECT conversation.id::int AS id, conversation.status, conversation.last_inbound_at
         FROM conversation WHERE conversation.lead_id = $1 AND conversation.status <> 'encerrada'`,
      [leadId],
    );
    if (conv.rowCount && Date.now() - conv.rows[0].last_inbound_at.getTime() > CONVERSATION_GAP_HOURS * 3600_000) {
      await tx.query("UPDATE conversation SET status = 'encerrada', reply_due_at = NULL WHERE conversation.id = $1", [
        conv.rows[0].id,
      ]);
      conv = { ...conv, rowCount: 0, rows: [] };
    }
    if (!conv.rowCount) {
      conv = await tx.query(
        `INSERT INTO conversation (tenant_id, lead_id, started_at, last_inbound_at)
         VALUES ($1, $2, $3, $3) RETURNING conversation.id::int AS id, conversation.status`,
        [tenant.id, leadId, msg.timestamp],
      );
    }
    const conversationId: number = conv.rows[0].id;
    const withHuman = conv.rows[0].status === "humano";

    await tx.query(
      `INSERT INTO message (tenant_id, conversation_id, direction, sender, wamid, type, body, handled, created_at)
       VALUES ($1, $2, 'in', 'lead', $3, $4, $5, $6, $7)`,
      [tenant.id, conversationId, msg.wamid, msg.type, msg.text, withHuman, msg.timestamp],
    );
    await tx.query(
      `UPDATE conversation
          SET last_inbound_at = GREATEST(conversation.last_inbound_at, $2),
              followup_due_at = NULL,
              reply_due_at = CASE WHEN conversation.status = 'bot'
                                  THEN now() + make_interval(secs => $3::double precision / 1000)
                                  ELSE NULL END
        WHERE conversation.id = $1`,
      [conversationId, msg.timestamp, debounceMs],
    );
    return { duplicate: false, conversationId, leadId };
  });
}
