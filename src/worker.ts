import { DateTime } from "luxon";
import type { Db } from "./db.js";
import { runAgentTurn, type CreateMessage } from "./agent/run.js";
import { followupConfig, followupInstruction, nextFollowup } from "./followup.js";
import { getTenant, type Tenant } from "./tenant.js";
import type { Channel } from "./whatsapp/client.js";

export interface WorkerDeps {
  db: Db;
  create: CreateMessage;
  model: string;
  channelFor: (tenant: Tenant) => Channel;
  now?: () => DateTime;
  log?: (msg: string, extra?: unknown) => void;
  /** Aviso ao dono quando a conversa vai para humano. */
  notify?: { template?: string; panelUrl?: string };
}

/**
 * Avisa o dono (tenant.owner_whatsapp) que uma conversa precisa de humano.
 * Texto simples so chega se o dono falou com o numero da Stella nas ultimas 24 h. Por isso, com modelo aprovado
 * (tenant.handoff_template, ContentSid no Twilio; ou WA_HANDOFF_TEMPLATE na Meta) o aviso sai pelo modelo.
 * Se o modelo falhar, tenta o texto. Falha aqui nunca derruba o atendimento: so vai para o log.
 */
export async function notifyOwner(deps: WorkerDeps, tenant: Tenant, channel: Channel, conversationId: number, reason: string) {
  if (!tenant.owner_whatsapp) return;
  const lead = await deps.db.query(
    `SELECT COALESCE(lead.name, lead.profile_name, lead.wa_id) AS who, lead.wa_id FROM conversation
       JOIN lead ON lead.id = conversation.lead_id WHERE conversation.id = $1`,
    [conversationId],
  );
  const waId: string = lead.rows[0]?.wa_id ?? "";
  const who = `${lead.rows[0]?.who ?? "cliente"} (+${waId || "?"})`;
  const template = tenant.handoff_template || (tenant.channel === "meta" ? deps.notify?.template : undefined);
  if (template && channel.sendTemplate) {
    try {
      await channel.sendTemplate(tenant.owner_whatsapp, template, "pt_BR", [who, reason]);
      return;
    } catch (err) {
      deps.log?.(`falha no modelo de aviso ao dono do cliente ${tenant.slug}; tentando texto`, err);
    }
  }
  try {
    await channel.sendText(tenant.owner_whatsapp, handoffText(tenant, who, waId, reason, deps.notify?.panelUrl));
  } catch (err) {
    deps.log?.(`falha ao avisar o dono do cliente ${tenant.slug}`, err);
  }
}

/** Texto do aviso. Cliente do iBarber responde pela tela Atendimento IA ou direto pelo WhatsApp dele. */
export function handoffText(tenant: Tenant, who: string, waId: string, reason: string, panelUrl?: string): string {
  const lines = [`[${tenant.name}] ${who} precisa de atendimento humano.`, `Motivo: ${reason}`];
  if (waId && !waId.startsWith("sim")) lines.push(`Falar com o cliente: https://wa.me/${waId}`);
  if (tenant.ibarber_company_id && tenant.booking_url) {
    lines.push(`Ou responda pelo iBarber, em Atendimento IA: ${new URL(tenant.booking_url).origin}/empresa/atendimento-ia`);
  } else if (panelUrl) {
    lines.push(`Responda pelo painel: ${panelUrl}`);
  }
  return lines.join("\n");
}

const FALLBACK_REPLY =
  "Desculpe, tive um problema aqui para responder. Ja chamei alguem da equipe para continuar seu atendimento.";

/** Pega uma conversa com resposta vencida, travando-a para nenhum outro worker pegar a mesma. */
async function claimDueConversation(db: Db) {
  const r = await db.query(
    `UPDATE conversation SET reply_due_at = NULL
      WHERE conversation.id = (
        SELECT conversation.id FROM conversation
         WHERE conversation.reply_due_at <= now() AND conversation.status = 'bot'
         ORDER BY conversation.reply_due_at
         FOR UPDATE SKIP LOCKED
         LIMIT 1)
      RETURNING conversation.id::int AS id, conversation.tenant_id::int AS tenant_id, conversation.lead_id::int AS lead_id,
                conversation.started_at, conversation.first_response_ms`,
  );
  return r.rows[0] ?? null;
}

export async function handoffConversation(db: Db, conversationId: number, reason: string) {
  await db.query(
    `UPDATE conversation SET status = 'humano', handoff_reason = $2, handoff_at = now(), reply_due_at = NULL, followup_due_at = NULL
      WHERE conversation.id = $1`,
    [conversationId, reason],
  );
}

/**
 * Quebra a resposta em mensagens separadas nas linhas em branco, como uma pessoa manda no WhatsApp.
 * No maximo 3 baloes: o excedente vai junto no ultimo, para nao inundar o cliente.
 */
export function splitBubbles(text: string, max = 3): string[] {
  const parts = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  if (parts.length <= max) return parts;
  return [...parts.slice(0, max - 1), parts.slice(max - 1).join("\n\n")];
}

export async function sendOutbound(
  db: Db, channel: Channel, tenantId: number, conversationId: number, to: string, body: string, sender: "bot" | "humano",
  followupStep: number | null = null,
) {
  const wamid = await channel.sendText(to, body);
  await db.query(
    `INSERT INTO message (tenant_id, conversation_id, direction, sender, wamid, body, handled, followup_step)
     VALUES ($1, $2, 'out', $3, $4, $5, true, $6)`,
    [tenantId, conversationId, sender, wamid, body, followupStep],
  );
}

/** Comeca a cadencia de follow-up a partir de agora (nossa ultima mensagem ficou sem resposta). */
async function armFollowup(db: Db, tenant: Tenant, conversationId: number, now: Date) {
  const c = await db.query("SELECT conversation.last_inbound_at FROM conversation WHERE conversation.id = $1", [conversationId]);
  const next = nextFollowup(followupConfig(tenant.followup), 0, now, c.rows[0].last_inbound_at, tenant.timezone);
  await db.query(
    `UPDATE conversation SET followup_step = $2, followup_base_at = $3, followup_due_at = $4
      WHERE conversation.id = $1 AND conversation.status = 'bot'`,
    [conversationId, next?.step ?? 0, now, next?.dueAt ?? null],
  );
}

/** Processa uma conversa vencida. Retorna false quando nao havia nada para fazer. */
export async function processNext(deps: WorkerDeps): Promise<boolean> {
  const { db } = deps;
  const conv = await claimDueConversation(db);
  if (!conv) return false;

  const tenant = await getTenant(db, conv.tenant_id);
  const channel = deps.channelFor(tenant);
  const pendingMsgs = await db.query(
    `SELECT message.id::int AS id, message.wamid, message.body FROM message
      WHERE message.conversation_id = $1 AND message.direction = 'in' AND NOT message.handled
      ORDER BY message.created_at, message.id`,
    [conv.id],
  );
  if (!pendingMsgs.rowCount) return true;
  const ids = pendingMsgs.rows.map((m) => m.id);
  const lastWamid = pendingMsgs.rows[pendingMsgs.rows.length - 1].wamid;
  const lead = await db.query("SELECT lead.wa_id FROM lead WHERE lead.id = $1", [conv.lead_id]);
  const to: string = lead.rows[0].wa_id;

  await channel.markReadAndTyping?.(lastWamid).catch((e) => deps.log?.("falha ao marcar como lida", e));

  // Follow-ups por modelo (fora da janela) nao passam pelo modelo: conta para a Stella o que ela "disse".
  const unseen = await db.query(
    `SELECT message.id::int AS id, message.body FROM message
       JOIN conversation ON conversation.id = message.conversation_id
      WHERE conversation.lead_id = $1 AND message.direction = 'out' AND message.followup_step IS NOT NULL AND NOT message.handled
      ORDER BY message.id`,
    [conv.lead_id],
  );
  const note = unseen.rows.map((m) => `[Enquanto o cliente nao respondia, voce enviou: "${m.body}"]\n`).join("");

  try {
    const result = await runAgentTurn({
      db, create: deps.create, model: deps.model, tenant, leadId: conv.lead_id, conversationId: conv.id,
      userText: note + pendingMsgs.rows.map((m) => m.body ?? "").join("\n"),
      now: deps.now?.() ?? DateTime.now(),
    });
    await db.query("UPDATE message SET handled = true WHERE message.id = ANY($1::bigint[])", [[...ids, ...unseen.rows.map((m) => m.id)]]);

    if (result.reply) {
      for (const bubble of splitBubbles(result.reply)) await sendOutbound(db, channel, tenant.id, conv.id, to, bubble, "bot");
    }
    if (result.handoff) {
      await handoffConversation(db, conv.id, result.handoff.reason);
      await notifyOwner(deps, tenant, channel, conv.id, result.handoff.reason);
      if (!result.reply) await sendOutbound(db, channel, tenant.id, conv.id, to, "Vou chamar alguem da equipe para continuar seu atendimento.", "bot");
      deps.log?.(`conversa ${conv.id} transferida para humano: ${result.handoff.reason}`);
    } else if (result.reply) {
      await armFollowup(db, tenant, conv.id, (deps.now?.() ?? DateTime.now()).toJSDate());
    }
    if (result.reply || result.handoff) {
      await db.query(
        `UPDATE conversation
            SET first_response_ms = COALESCE(conversation.first_response_ms,
                  (EXTRACT(EPOCH FROM (now() - conversation.started_at)) * 1000)::int)
          WHERE conversation.id = $1`,
        [conv.id],
      );
      await db.query("UPDATE lead SET status = 'em_atendimento' WHERE lead.id = $1 AND lead.status = 'novo'", [conv.lead_id]);
    }
  } catch (err) {
    deps.log?.(`erro ao processar conversa ${conv.id}`, err);
    await db.query("UPDATE message SET handled = true WHERE message.id = ANY($1::bigint[])", [ids]);
    await handoffConversation(db, conv.id, "erro interno do agente");
    await sendOutbound(db, channel, tenant.id, conv.id, to, FALLBACK_REPLY, "bot").catch((e) => deps.log?.("falha no fallback", e));
    await notifyOwner(deps, tenant, channel, conv.id, "erro interno do agente");
  }
  return true;
}

/**
 * Manda o follow-up vencido de uma conversa (cliente sem responder) e agenda o proximo passo.
 * Para quando o cliente responde (inbound zera followup_due_at), agenda, vira cliente, diz que nao tem interesse
 * (lead perdido) ou a conversa vai para humano. Erro aqui so vai para o log: follow-up nunca derruba atendimento.
 */
export async function processFollowup(deps: WorkerDeps): Promise<boolean> {
  const { db } = deps;
  const nowDt = deps.now?.() ?? DateTime.now();
  const now = nowDt.toJSDate();
  const claimed = await db.query(
    `UPDATE conversation SET followup_due_at = NULL
      WHERE conversation.id = (
        SELECT conversation.id FROM conversation
         WHERE conversation.followup_due_at <= $1 AND conversation.status = 'bot' AND conversation.reply_due_at IS NULL
         ORDER BY conversation.followup_due_at
         FOR UPDATE SKIP LOCKED
         LIMIT 1)
      RETURNING conversation.id::int AS id, conversation.tenant_id::int AS tenant_id, conversation.lead_id::int AS lead_id,
                conversation.followup_step AS step, conversation.followup_base_at AS base_at, conversation.last_inbound_at`,
    [now],
  );
  const conv = claimed.rows[0];
  if (!conv) return false;

  const tenant = await getTenant(db, conv.tenant_id);
  const cfg = followupConfig(tenant.followup);
  const lead = (
    await db.query(
      `SELECT lead.wa_id, lead.status, COALESCE(lead.name, lead.profile_name) AS name,
              EXISTS (SELECT 1 FROM appointment WHERE appointment.lead_id = lead.id AND appointment.status = 'confirmado'
                         AND appointment.starts_at > $2) AS has_appointment
         FROM lead WHERE lead.id = $1`,
      [conv.lead_id, now],
    )
  ).rows[0];
  if (!cfg.enabled || ["agendado", "cliente", "perdido"].includes(lead.status) || lead.has_appointment) return true;

  const step: number = conv.step;
  const channel = deps.channelFor(tenant);
  try {
    if (step < cfg.in_window_min.length) {
      const silentMin = Math.max(1, Math.round((now.getTime() - conv.base_at.getTime()) / 60_000));
      const result = await runAgentTurn({
        db, create: deps.create, model: deps.model, tenant, leadId: conv.lead_id, conversationId: conv.id,
        userText: followupInstruction(step, silentMin), now: nowDt,
      });
      if (result.reply) {
        for (const bubble of splitBubbles(result.reply)) await sendOutbound(db, channel, tenant.id, conv.id, lead.wa_id, bubble, "bot", step);
      }
      if (result.handoff) {
        await handoffConversation(db, conv.id, result.handoff.reason);
        await notifyOwner(deps, tenant, channel, conv.id, result.handoff.reason);
        return true;
      }
    } else {
      const t = cfg.templates[step - cfg.in_window_min.length];
      if (!channel.sendTemplate) throw new Error("canal sem suporte a modelo");
      const firstName = String(lead.name ?? "").trim().split(/\s+/)[0] || "";
      const wamid = await channel.sendTemplate(lead.wa_id, t.template, "pt_BR", [firstName]);
      await db.query(
        `INSERT INTO message (tenant_id, conversation_id, direction, sender, wamid, body, handled, followup_step)
         VALUES ($1, $2, 'out', 'bot', $3, $4, false, $5)`,
        [tenant.id, conv.id, wamid, t.preview.replaceAll("{{1}}", firstName), step],
      );
    }
    deps.log?.(`follow-up ${step + 1} enviado na conversa ${conv.id}`);
  } catch (err) {
    deps.log?.(`erro no follow-up ${step + 1} da conversa ${conv.id}`, err);
  }

  const next = nextFollowup(cfg, step + 1, conv.base_at, conv.last_inbound_at, tenant.timezone, now);
  // So reagenda se o cliente nao escreveu nesse meio tempo (a resposta dele zera e reinicia a cadencia).
  await db.query(
    `UPDATE conversation SET followup_step = $2, followup_due_at = $3
      WHERE conversation.id = $1 AND conversation.last_inbound_at = $4 AND conversation.status = 'bot'
        AND conversation.reply_due_at IS NULL`,
    [conv.id, next?.step ?? step + 1, next?.dueAt ?? null, conv.last_inbound_at],
  );
  return true;
}

/** Devolve ao bot as conversas em que o humano ficou sem responder alem do tempo configurado do cliente. */
export async function releaseStaleHandoffs(db: Db): Promise<number> {
  const r = await db.query(
    `UPDATE conversation SET status = 'bot'
      WHERE conversation.status = 'humano'
        AND conversation.handoff_at < now() - make_interval(mins => (
              SELECT tenant.handoff_timeout_min FROM tenant WHERE tenant.id = conversation.tenant_id))`,
  );
  return r.rowCount ?? 0;
}

export function startWorker(deps: WorkerDeps, intervalMs = 500): () => void {
  let stopped = false;
  let lastRelease = 0;
  const loop = async () => {
    while (!stopped) {
      try {
        if (Date.now() - lastRelease > 60_000) {
          lastRelease = Date.now();
          await releaseStaleHandoffs(deps.db);
        }
        const didWork = (await processNext(deps)) || (await processFollowup(deps));
        if (!didWork) await new Promise((r) => setTimeout(r, intervalMs));
      } catch (err) {
        deps.log?.("erro no loop do worker", err);
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
  };
  void loop();
  return () => {
    stopped = true;
  };
}
