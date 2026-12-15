import { DateTime, Interval } from "luxon";
import type { Db } from "./db.js";
import { listProfessionals, listServices, type BusinessHours, type Professional, type Tenant } from "./tenant.js";

export interface BusyBlock {
  professional_id: number;
  starts_at: Date;
  ends_at: Date;
}

export interface Slot {
  start: DateTime; // no fuso do cliente
  professionals: Professional[];
}

export interface SlotRules {
  timezone: string;
  businessHours: BusinessHours;
  stepMin: number;
  minNoticeMin: number;
  horizonDays: number;
}

export function rulesOf(tenant: Tenant): SlotRules {
  return {
    timezone: tenant.timezone,
    businessHours: tenant.business_hours,
    stepMin: tenant.slot_step_min,
    minNoticeMin: tenant.min_notice_min,
    horizonDays: tenant.booking_horizon_days,
  };
}

/** Funcao pura: horarios livres num dia, dado o expediente e os bloqueios existentes. */
export function computeSlots(params: {
  rules: SlotRules;
  date: string; // YYYY-MM-DD no fuso do cliente
  durationMin: number;
  professionals: Professional[];
  busy: BusyBlock[];
  now: DateTime;
}): Slot[] {
  const { rules, date, durationMin, professionals, busy, now } = params;
  const day = DateTime.fromISO(date, { zone: rules.timezone });
  if (!day.isValid) return [];
  const earliest = now.plus({ minutes: rules.minNoticeMin });
  const latest = now.setZone(rules.timezone).startOf("day").plus({ days: rules.horizonDays + 1 });
  const windows = rules.businessHours[String(day.weekday)] ?? [];
  const busyByPro = new Map<number, Interval[]>();
  for (const b of busy) {
    const list = busyByPro.get(b.professional_id) ?? [];
    list.push(Interval.fromDateTimes(DateTime.fromJSDate(b.starts_at), DateTime.fromJSDate(b.ends_at)));
    busyByPro.set(b.professional_id, list);
  }

  const slots: Slot[] = [];
  for (const [open, close] of windows) {
    const windowStart = DateTime.fromISO(`${date}T${open}`, { zone: rules.timezone });
    const windowEnd = DateTime.fromISO(`${date}T${close}`, { zone: rules.timezone });
    for (let start = windowStart; start.plus({ minutes: durationMin }) <= windowEnd; start = start.plus({ minutes: rules.stepMin })) {
      if (start < earliest || start >= latest) continue;
      const candidate = Interval.fromDateTimes(start, start.plus({ minutes: durationMin }));
      const free = professionals.filter(
        (p) => !(busyByPro.get(p.id) ?? []).some((i) => i.overlaps(candidate)),
      );
      if (free.length) slots.push({ start, professionals: free });
    }
  }
  return slots;
}

export class BookingError extends Error {}

async function busyBetween(db: Db, tenantId: number, from: DateTime, to: DateTime): Promise<BusyBlock[]> {
  const r = await db.query(
    `SELECT appointment.professional_id::int AS professional_id, appointment.starts_at, appointment.ends_at
       FROM appointment
      WHERE appointment.tenant_id = $1 AND appointment.status = 'confirmado'
        AND appointment.starts_at < $3 AND appointment.ends_at > $2`,
    [tenantId, from.toJSDate(), to.toJSDate()],
  );
  return r.rows;
}

export async function findSlots(
  db: Db,
  tenant: Tenant,
  input: { serviceId: number; date: string; professionalId?: number },
  now: DateTime = DateTime.now(),
): Promise<{ service: string; slots: Slot[] }> {
  const service = (await listServices(db, tenant.id)).find((s) => s.id === input.serviceId);
  if (!service) throw new BookingError("Servico nao encontrado.");
  let pros = await listProfessionals(db, tenant.id);
  if (input.professionalId) pros = pros.filter((p) => p.id === input.professionalId);
  if (!pros.length) throw new BookingError("Profissional nao encontrado.");
  const day = DateTime.fromISO(input.date, { zone: tenant.timezone });
  if (!day.isValid) throw new BookingError("Data invalida, use YYYY-MM-DD.");
  const busy = await busyBetween(db, tenant.id, day.startOf("day"), day.endOf("day"));
  return {
    service: service.name,
    slots: computeSlots({ rules: rulesOf(tenant), date: input.date, durationMin: service.duration_min, professionals: pros, busy, now }),
  };
}

export interface Booked {
  id: number;
  start: DateTime;
  service: string;
  professional: string;
}

/**
 * Grava o agendamento. Revalida o horario na hora de gravar; a constraint de exclusao
 * no banco e a ultima barreira contra dois clientes pegando o mesmo horario.
 */
export async function book(
  db: Db,
  tenant: Tenant,
  leadId: number,
  input: { serviceId: number; start: string; professionalId?: number; details?: Record<string, string> },
  now: DateTime = DateTime.now(),
): Promise<Booked> {
  const start = DateTime.fromISO(input.start, { zone: tenant.timezone });
  if (!start.isValid) throw new BookingError("Horario invalido, use YYYY-MM-DDTHH:mm.");
  const { service, slots } = await findSlots(
    db,
    tenant,
    { serviceId: input.serviceId, date: start.toISODate()!, professionalId: input.professionalId },
    now,
  );
  const slot = slots.find((s) => s.start.toMillis() === start.toMillis());
  if (!slot) throw new BookingError("Esse horario nao esta disponivel. Consulte os horarios livres de novo.");
  const svc = (await listServices(db, tenant.id)).find((s) => s.id === input.serviceId)!;

  for (const pro of slot.professionals) {
    try {
      const r = await db.query(
        `INSERT INTO appointment (tenant_id, lead_id, service_id, professional_id, starts_at, ends_at, details)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING appointment.id::int AS id`,
        [tenant.id, leadId, svc.id, pro.id, start.toJSDate(), start.plus({ minutes: svc.duration_min }).toJSDate(), JSON.stringify(input.details ?? {})],
      );
      await db.query(
        `UPDATE lead SET status = 'agendado' WHERE lead.id = $1 AND lead.status IN ('novo','em_atendimento','perdido')`,
        [leadId],
      );
      return { id: r.rows[0].id, start, service, professional: pro.name };
    } catch (err) {
      if ((err as { code?: string }).code === "23P01") continue; // outro cliente pegou esse profissional
      throw err;
    }
  }
  throw new BookingError("Esse horario acabou de ser ocupado. Consulte os horarios livres de novo.");
}

export async function upcomingForLead(db: Db, tenant: Tenant, leadId: number, now: DateTime = DateTime.now()) {
  const r = await db.query(
    `SELECT appointment.id::int AS id, appointment.starts_at, service.name AS service, professional.name AS professional
       FROM appointment
       JOIN service ON service.id = appointment.service_id
       JOIN professional ON professional.id = appointment.professional_id
      WHERE appointment.tenant_id = $1 AND appointment.lead_id = $2
        AND appointment.status = 'confirmado' AND appointment.starts_at > $3
      ORDER BY appointment.starts_at`,
    [tenant.id, leadId, now.toJSDate()],
  );
  return r.rows.map((row) => ({
    id: row.id as number,
    start: DateTime.fromJSDate(row.starts_at).setZone(tenant.timezone),
    service: row.service as string,
    professional: row.professional as string,
  }));
}

export async function cancel(db: Db, tenant: Tenant, leadId: number, appointmentId: number): Promise<boolean> {
  const r = await db.query(
    `UPDATE appointment SET status = 'cancelado'
      WHERE appointment.id = $1 AND appointment.tenant_id = $2 AND appointment.lead_id = $3
        AND appointment.status = 'confirmado'`,
    [appointmentId, tenant.id, leadId],
  );
  return (r.rowCount ?? 0) > 0;
}
