import { z } from "zod";
import { withTx, type Db } from "./db.js";

const hhmm = z.string().regex(/^\d{2}:\d{2}$/);

export const tenantFileSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().min(1),
  agent_name: z.string().default("Milo"),
  timezone: z.string().default("America/Sao_Paulo"),
  slot_step_min: z.number().int().positive().default(30),
  min_notice_min: z.number().int().min(0).default(60),
  booking_horizon_days: z.number().int().positive().default(30),
  handoff_timeout_min: z.number().int().positive().default(120),
  business_hours: z.record(z.enum(["1", "2", "3", "4", "5", "6", "7"]), z.array(z.tuple([hhmm, hhmm]))),
  knowledge_base: z.string().default(""),
  services: z.array(z.object({ name: z.string(), duration_min: z.number().int().positive(), price_cents: z.number().int().nullable().default(null) })).min(1),
  professionals: z.array(z.string()).min(1),
  // Phone Number ID do numero do cliente na Meta. Opcional: o primeiro de SEED_TENANTS pode usar WA_PHONE_NUMBER_ID.
  whatsapp_phone_number_id: z.string().regex(/^\d+$/).optional(),
  // WhatsApp de quem atende quando o bot transfere (so digitos, com 55 e DDD).
  owner_whatsapp: z.string().regex(/^\d{12,13}$/).optional(),
  // Provedor do WhatsApp. 'twilio' exige twilio_from (numero remetente no Twilio, so digitos com DDI).
  channel: z.enum(["meta", "twilio"]).default("meta"),
  twilio_from: z.string().regex(/^\d{10,15}$/).optional(),
}).refine((f) => f.channel !== "twilio" || !!f.twilio_from, { message: "channel twilio exige twilio_from", path: ["twilio_from"] });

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
                           channel, twilio_from)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       ON CONFLICT (slug) DO UPDATE SET
         name = EXCLUDED.name, agent_name = EXCLUDED.agent_name, timezone = EXCLUDED.timezone,
         slot_step_min = EXCLUDED.slot_step_min, min_notice_min = EXCLUDED.min_notice_min,
         booking_horizon_days = EXCLUDED.booking_horizon_days, handoff_timeout_min = EXCLUDED.handoff_timeout_min,
         business_hours = EXCLUDED.business_hours, knowledge_base = EXCLUDED.knowledge_base,
         wa_phone_number_id = COALESCE(EXCLUDED.wa_phone_number_id, tenant.wa_phone_number_id),
         wa_access_token = COALESCE(EXCLUDED.wa_access_token, tenant.wa_access_token),
         owner_whatsapp = EXCLUDED.owner_whatsapp,
         channel = EXCLUDED.channel, twilio_from = EXCLUDED.twilio_from
       RETURNING tenant.id::int AS id`,
      [
        file.slug, file.name, file.agent_name, file.timezone, file.slot_step_min, file.min_notice_min,
        file.booking_horizon_days, file.handoff_timeout_min, JSON.stringify(file.business_hours), file.knowledge_base,
        file.whatsapp_phone_number_id || whatsapp?.phoneNumberId || null, whatsapp?.accessToken || null,
        file.owner_whatsapp ?? null, file.channel, file.twilio_from ?? null,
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
