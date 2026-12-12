import { DateTime } from "luxon";
import type { Db } from "./db.js";
import type { Tenant } from "./tenant.js";

// Preco Meta Brasil desde 01/10/2026: R$ 0,035 por mensagem de servico apos 1.000 gratis/mes por numero.
const WA_SERVICE_BRL = 0.035;
const WA_FREE_SERVICE_PER_MONTH = 1000;

export function isOutsideBusinessHours(tenant: Tenant, at: Date): boolean {
  const t = DateTime.fromJSDate(at).setZone(tenant.timezone);
  const hhmm = t.toFormat("HH:mm");
  const windows = tenant.business_hours[String(t.weekday)] ?? [];
  return !windows.some(([open, close]) => hhmm >= open && hhmm < close);
}

export async function tenantReport(db: Db, tenant: Tenant, from: Date, to: Date) {
  const q = async (sql: string) => (await db.query(sql, [tenant.id, from, to])).rows[0];

  const leads = await q(
    `SELECT count(*)::int AS novos FROM lead
      WHERE lead.tenant_id = $1 AND lead.first_message_at >= $2 AND lead.first_message_at < $3`,
  );
  const conv = await q(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE conversation.handoff_at IS NOT NULL)::int AS transferidas,
            round(avg(conversation.first_response_ms))::int AS primeira_resposta_media_ms,
            (percentile_cont(0.9) WITHIN GROUP (ORDER BY conversation.first_response_ms))::int AS primeira_resposta_p90_ms
       FROM conversation
      WHERE conversation.tenant_id = $1 AND conversation.started_at >= $2 AND conversation.started_at < $3`,
  );
  const msgs = await q(
    `SELECT count(*) FILTER (WHERE message.direction = 'in')::int AS recebidas,
            count(*) FILTER (WHERE message.sender = 'bot')::int AS enviadas_bot,
            count(*) FILTER (WHERE message.sender = 'humano')::int AS enviadas_humano
       FROM message
      WHERE message.tenant_id = $1 AND message.created_at >= $2 AND message.created_at < $3`,
  );
  const appts = await q(
    `SELECT count(*) FILTER (WHERE appointment.created_by = 'bot')::int AS criados_pelo_bot,
            count(*) FILTER (WHERE appointment.status = 'cancelado')::int AS cancelados,
            count(DISTINCT appointment.lead_id) FILTER (WHERE appointment.created_by = 'bot')::int AS leads_que_agendaram
       FROM appointment
      WHERE appointment.tenant_id = $1 AND appointment.created_at >= $2 AND appointment.created_at < $3`,
  );
  const llm = await q(
    `SELECT count(*)::int AS chamadas, COALESCE(sum(llm_call.cost_usd), 0)::float AS custo_usd,
            round(avg(llm_call.latency_ms))::int AS latencia_media_ms
       FROM llm_call
      WHERE llm_call.tenant_id = $1 AND llm_call.created_at >= $2 AND llm_call.created_at < $3`,
  );
  const starts = await db.query(
    `SELECT conversation.started_at FROM conversation
      WHERE conversation.tenant_id = $1 AND conversation.started_at >= $2 AND conversation.started_at < $3`,
    [tenant.id, from, to],
  );
  const foraDoHorario = starts.rows.filter((r) => isOutsideBusinessHours(tenant, r.started_at)).length;
  const outbound = msgs.enviadas_bot + msgs.enviadas_humano;

  return {
    periodo: { de: from.toISOString(), ate: to.toISOString() },
    leads: {
      novos: leads.novos,
      que_agendaram_pelo_bot: appts.leads_que_agendaram,
      conversao_pct: leads.novos ? Math.round((appts.leads_que_agendaram / leads.novos) * 1000) / 10 : null,
    },
    conversas: {
      total: conv.total,
      fora_do_horario: foraDoHorario,
      transferidas_para_humano: conv.transferidas,
      resolvidas_sem_humano: conv.total - conv.transferidas,
      primeira_resposta_media_s: conv.primeira_resposta_media_ms == null ? null : conv.primeira_resposta_media_ms / 1000,
      primeira_resposta_p90_s: conv.primeira_resposta_p90_ms == null ? null : conv.primeira_resposta_p90_ms / 1000,
    },
    mensagens: msgs,
    agendamentos: { criados_pelo_bot: appts.criados_pelo_bot, cancelados: appts.cancelados },
    custos: {
      llm_usd: Math.round(llm.custo_usd * 10000) / 10000,
      llm_chamadas: llm.chamadas,
      llm_latencia_media_ms: llm.latencia_media_ms,
      // Estimativa: assume periodo de ate um mes e um numero.
      whatsapp_brl_estimado: Math.round(Math.max(0, outbound - WA_FREE_SERVICE_PER_MONTH) * WA_SERVICE_BRL * 100) / 100,
    },
  };
}
