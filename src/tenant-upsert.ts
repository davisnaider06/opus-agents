import { z } from "zod";
import { withTx, type Db } from "./db.js";
import { followupConfig, followupSchema } from "./followup.js";

const hhmm = z.string().regex(/^\d{2}:\d{2}$/);

export const tenantFileSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().min(1),
  agent_name: z.string().default("Stella"), // padrao da Opus para todos os clientes (16/12/2026)
  timezone: z.string().default("America/Sao_Paulo"),
  slot_step_min: z.number().int().positive().default(30),
  min_notice_min: z.number().int().min(0).default(60),
  booking_horizon_days: z.number().int().positive().default(30),
  handoff_timeout_min: z.number().int().positive().default(120),
  business_hours: z.record(z.enum(["1", "2", "3", "4", "5", "6", "7"]), z.array(z.tuple([hhmm, hhmm]))),
  knowledge_base: z.string().default(""),
  services: z.array(z.object({ name: z.string(), duration_min: z.number().int().positive(), price_cents: z.number().int().nullable().default(null) })).default([]),
  professionals: z.array(z.string()).default([]),
  // Phone Number ID do numero do cliente na Meta. Opcional: o primeiro de SEED_TENANTS pode usar WA_PHONE_NUMBER_ID.
  whatsapp_phone_number_id: z.string().regex(/^\d+$/).optional(),
  // WhatsApp de quem atende quando o bot transfere (so digitos, com 55 e DDD).
  owner_whatsapp: z.string().regex(/^\d{12,13}$/).optional(),
  // Provedor do WhatsApp. 'twilio' exige twilio_from (numero remetente no Twilio, so digitos com DDI).
  channel: z.enum(["meta", "twilio"]).default("meta"),
  twilio_from: z.string().regex(/^\d{10,15}$/).optional(),
  // ---- Personalizacao por nicho (tudo opcional) ----
  niche: z.string().default("outro"),
  // Como falar: "formal, trata por senhor/senhora, sem emoji" ou "descontraido, pode usar girias leves".
  tone: z.string().default(""),
  // O que perguntar antes de confirmar um agendamento, ex.: ["convenio", "data de nascimento"].
  booking_fields: z.array(z.string().min(1)).default([]),
  // Assuntos que vao direto para humano, alem das regras fixas, ex.: ["orcamento de pacote"].
  handoff_topics: z.array(z.string().min(1)).default([]),
  // Excecoes do negocio que nao sao fato da base de conhecimento, ex.: "nao fazemos orcamento por foto".
  extra_rules: z.string().default(""),
  // false = negocio sem agenda: o agente tira duvidas, qualifica e transfere.
  scheduling: z.boolean().default(true),
  // true para area da saude: liga a regra fixa de dado sensivel (LGPD) e de urgencia.
  health: z.boolean().default(false),
  // Follow-up quando o cliente para de responder. Sem o campo, vale a cadencia padrao (src/followup.ts).
  followup: followupSchema.default(followupSchema.parse({})),
  // ---- Ligacao com os SaaS da Opus ----
  // Link onde o cliente final marca horario (ex.: pagina /agendar/<slug> do iBarber). Com scheduling false, a Stella envia este link.
  booking_url: z.string().url().regex(/^https:\/\//, "use https").optional(),
  // companies.id da empresa no iBarber. Liga a tela "Atendimento IA" do iBarber a este cliente.
  ibarber_company_id: z.string().min(1).optional(),
  // Modelo aprovado para avisar o dono fora da janela de 24 h: ContentSid HX... no Twilio, nome do modelo na Meta.
  // Variaveis: {{1}} = cliente (nome e numero), {{2}} = motivo.
  handoff_template: z.string().min(1).optional(),
})
  .refine((f) => f.channel !== "twilio" || !!f.twilio_from, { message: "channel twilio exige twilio_from", path: ["twilio_from"] })
  .refine((f) => !f.scheduling || (f.services.length > 0 && f.professionals.length > 0), {
    message: "com agendamento ligado, cadastre ao menos um servico e um profissional",
    path: ["services"],
  })
  // A agenda de quem usa o iBarber e a do iBarber: a Stella nao pode ter uma segunda agenda em paralelo.
  .refine((f) => !f.ibarber_company_id || !f.scheduling, {
    message: "cliente ligado ao iBarber usa scheduling false e booking_url (link de agendamento do iBarber)",
    path: ["scheduling"],
  });

export type TenantFile = z.infer<typeof tenantFileSchema>;

/**
 * Cria ou atualiza um cliente a partir do arquivo tenants/<slug>.json.
 * Servicos e profissionais sao casados pelo nome: os que sairam do arquivo ficam inativos
 * (nao apagamos, porque agendamentos antigos apontam para eles).
 */
export async function upsertTenant(
  db: Db,
  file: TenantFile,
  whatsapp?: { phoneNumberId?: string; accessToken?: string },
): Promise<number> {
  return withTx(db, async (tx) => {
    const t = await tx.query(
      `INSERT INTO tenant (slug, name, agent_name, timezone, slot_step_min, min_notice_min, booking_horizon_days,
                           handoff_timeout_min, business_hours, knowledge_base, wa_phone_number_id, wa_access_token, owner_whatsapp,
                           channel, twilio_from, niche, tone, booking_fields, handoff_topics, extra_rules,
                           scheduling_enabled, health_data, followup, booking_url, ibarber_company_id, handoff_template)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26)
       ON CONFLICT (slug) DO UPDATE SET
         name = EXCLUDED.name, agent_name = EXCLUDED.agent_name, timezone = EXCLUDED.timezone,
         slot_step_min = EXCLUDED.slot_step_min, min_notice_min = EXCLUDED.min_notice_min,
         booking_horizon_days = EXCLUDED.booking_horizon_days, handoff_timeout_min = EXCLUDED.handoff_timeout_min,
         business_hours = EXCLUDED.business_hours, knowledge_base = EXCLUDED.knowledge_base,
         wa_phone_number_id = COALESCE(EXCLUDED.wa_phone_number_id, tenant.wa_phone_number_id),
         wa_access_token = COALESCE(EXCLUDED.wa_access_token, tenant.wa_access_token),
         owner_whatsapp = EXCLUDED.owner_whatsapp,
         channel = EXCLUDED.channel, twilio_from = EXCLUDED.twilio_from,
         niche = EXCLUDED.niche, tone = EXCLUDED.tone, booking_fields = EXCLUDED.booking_fields,
         handoff_topics = EXCLUDED.handoff_topics, extra_rules = EXCLUDED.extra_rules,
         scheduling_enabled = EXCLUDED.scheduling_enabled, health_data = EXCLUDED.health_data,
         followup = EXCLUDED.followup, booking_url = EXCLUDED.booking_url,
         ibarber_company_id = EXCLUDED.ibarber_company_id, handoff_template = EXCLUDED.handoff_template
       RETURNING tenant.id::int AS id`,
      [
        file.slug, file.name, file.agent_name, file.timezone, file.slot_step_min, file.min_notice_min,
        file.booking_horizon_days, file.handoff_timeout_min, JSON.stringify(file.business_hours), file.knowledge_base,
        file.whatsapp_phone_number_id || whatsapp?.phoneNumberId || null, whatsapp?.accessToken || null,
        file.owner_whatsapp ?? null, file.channel, file.twilio_from ?? null,
        file.niche, file.tone, JSON.stringify(file.booking_fields), JSON.stringify(file.handoff_topics), file.extra_rules,
        file.scheduling, file.health, JSON.stringify(file.followup),
        file.booking_url ?? null, file.ibarber_company_id ?? null, file.handoff_template ?? null,
      ],
    );
    const tenantId: number = t.rows[0].id;

    await tx.query("UPDATE service SET active = false WHERE service.tenant_id = $1 AND NOT (service.name = ANY($2::text[]))", [
      tenantId, file.services.map((s) => s.name),
    ]);
    for (const s of file.services) {
      const upd = await tx.query(
        `UPDATE service SET duration_min = $3, price_cents = $4, active = true
          WHERE service.tenant_id = $1 AND service.name = $2`,
        [tenantId, s.name, s.duration_min, s.price_cents],
      );
      if (!upd.rowCount) {
        await tx.query("INSERT INTO service (tenant_id, name, duration_min, price_cents) VALUES ($1, $2, $3, $4)", [
          tenantId, s.name, s.duration_min, s.price_cents,
        ]);
      }
    }

    await tx.query(
      "UPDATE professional SET active = false WHERE professional.tenant_id = $1 AND NOT (professional.name = ANY($2::text[]))",
      [tenantId, file.professionals],
    );
    for (const name of file.professionals) {
      const upd = await tx.query(
        "UPDATE professional SET active = true WHERE professional.tenant_id = $1 AND professional.name = $2",
        [tenantId, name],
      );
      if (!upd.rowCount) await tx.query("INSERT INTO professional (tenant_id, name) VALUES ($1, $2)", [tenantId, name]);
    }
    return tenantId;
  });
}

/** Ficha atual de um cliente, no mesmo formato do tenants/<slug>.json (para o formulario de edicao). */
export async function readTenantFile(db: Db, slug: string): Promise<TenantFile | null> {
  const t = await db.query(
    `SELECT tenant.id::int AS id, tenant.slug, tenant.name, tenant.agent_name, tenant.timezone, tenant.slot_step_min,
            tenant.min_notice_min, tenant.booking_horizon_days, tenant.handoff_timeout_min, tenant.business_hours,
            tenant.knowledge_base, tenant.wa_phone_number_id, tenant.owner_whatsapp, tenant.channel, tenant.twilio_from,
            tenant.niche, tenant.tone, tenant.booking_fields, tenant.handoff_topics, tenant.extra_rules,
            tenant.scheduling_enabled, tenant.health_data, tenant.followup,
            tenant.booking_url, tenant.ibarber_company_id, tenant.handoff_template
       FROM tenant WHERE tenant.slug = $1`,
    [slug],
  );
  if (!t.rowCount) return null;
  const r = t.rows[0];
  const [svc, pro] = await Promise.all([
    db.query(
      `SELECT service.name, service.duration_min, service.price_cents FROM service
        WHERE service.tenant_id = $1 AND service.active ORDER BY service.id`,
      [r.id],
    ),
    db.query("SELECT professional.name FROM professional WHERE professional.tenant_id = $1 AND professional.active ORDER BY professional.id", [r.id]),
  ]);
  return {
    slug: r.slug, name: r.name, agent_name: r.agent_name, timezone: r.timezone, slot_step_min: r.slot_step_min,
    min_notice_min: r.min_notice_min, booking_horizon_days: r.booking_horizon_days, handoff_timeout_min: r.handoff_timeout_min,
    business_hours: r.business_hours, knowledge_base: r.knowledge_base,
    services: svc.rows, professionals: pro.rows.map((p) => p.name),
    whatsapp_phone_number_id: r.wa_phone_number_id ?? undefined, owner_whatsapp: r.owner_whatsapp ?? undefined,
    channel: r.channel, twilio_from: r.twilio_from ?? undefined,
    niche: r.niche, tone: r.tone, booking_fields: r.booking_fields, handoff_topics: r.handoff_topics, extra_rules: r.extra_rules,
    scheduling: r.scheduling_enabled, health: r.health_data, followup: followupConfig(r.followup),
    booking_url: r.booking_url ?? undefined, ibarber_company_id: r.ibarber_company_id ?? undefined,
    handoff_template: r.handoff_template ?? undefined,
  };
}
