import type { Db, Tx } from "./db.js";

export type BusinessHours = Record<string, [string, string][]>;

export interface Tenant {
  id: number;
  slug: string;
  name: string;
  agent_name: string;
  timezone: string;
  knowledge_base: string;
  business_hours: BusinessHours;
  slot_step_min: number;
  min_notice_min: number;
  booking_horizon_days: number;
  handoff_timeout_min: number;
  wa_phone_number_id: string | null;
  wa_access_token: string | null;
  owner_whatsapp: string | null;
  channel: "meta" | "twilio";
  twilio_from: string | null;
  niche: string;
  tone: string;
  booking_fields: string[];
  handoff_topics: string[];
  extra_rules: string;
  scheduling_enabled: boolean;
  health_data: boolean;
  followup: unknown; // cru do banco; ler com followupConfig()
  booking_url: string | null;
  ibarber_company_id: string | null;
  handoff_template: string | null;
}

export interface Service {
  id: number;
  name: string;
  duration_min: number;
  price_cents: number | null;
}

export interface Professional {
  id: number;
  name: string;
}

const tenantColumns = `tenant.id::int AS id, tenant.slug, tenant.name, tenant.agent_name, tenant.timezone,
  tenant.knowledge_base, tenant.business_hours, tenant.slot_step_min, tenant.min_notice_min,
  tenant.booking_horizon_days, tenant.handoff_timeout_min, tenant.wa_phone_number_id, tenant.wa_access_token, tenant.owner_whatsapp,
  tenant.channel, tenant.twilio_from, tenant.niche, tenant.tone, tenant.booking_fields, tenant.handoff_topics,
  tenant.extra_rules, tenant.scheduling_enabled, tenant.health_data, tenant.followup,
  tenant.booking_url, tenant.ibarber_company_id, tenant.handoff_template`;

export async function getTenant(db: Db | Tx, id: number): Promise<Tenant> {
  const r = await db.query(`SELECT ${tenantColumns} FROM tenant WHERE tenant.id = $1`, [id]);
  if (!r.rowCount) throw new Error(`tenant ${id} nao encontrado`);
  return r.rows[0];
}

export async function getTenantByPhoneNumberId(db: Db | Tx, phoneNumberId: string): Promise<Tenant | null> {
  const r = await db.query(
    `SELECT ${tenantColumns} FROM tenant WHERE tenant.wa_phone_number_id = $1 AND tenant.active`,
    [phoneNumberId],
  );
  return r.rows[0] ?? null;
}

export async function getTenantByTwilioFrom(db: Db | Tx, fromDigits: string): Promise<Tenant | null> {
  const r = await db.query(
    `SELECT ${tenantColumns} FROM tenant WHERE tenant.twilio_from = $1 AND tenant.channel = 'twilio' AND tenant.active`,
    [fromDigits],
  );
  return r.rows[0] ?? null;
}

export async function getTenantByIbarberCompany(db: Db | Tx, companyId: string): Promise<Tenant | null> {
  const r = await db.query(
    `SELECT ${tenantColumns} FROM tenant WHERE tenant.ibarber_company_id = $1 AND tenant.active`,
    [companyId],
  );
  return r.rows[0] ?? null;
}

export async function listServices(db: Db | Tx, tenantId: number): Promise<Service[]> {
  const r = await db.query(
    `SELECT service.id::int AS id, service.name, service.duration_min, service.price_cents
       FROM service WHERE service.tenant_id = $1 AND service.active ORDER BY service.name`,
    [tenantId],
  );
  return r.rows;
}

export async function listProfessionals(db: Db | Tx, tenantId: number): Promise<Professional[]> {
  const r = await db.query(
    `SELECT professional.id::int AS id, professional.name
       FROM professional WHERE professional.tenant_id = $1 AND professional.active ORDER BY professional.id`,
    [tenantId],
  );
  return r.rows;
}
