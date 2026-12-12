import { DateTime } from "luxon";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../src/db.js";
import { book, BookingError, computeSlots, findSlots } from "../src/scheduling.js";
import type { Tenant } from "../src/tenant.js";
import { freshDb, seedTenant } from "./helpers.js";

const tz = "America/Sao_Paulo";
const rules = { timezone: tz, businessHours: { "2": [["09:00", "11:00"]] as [string, string][] }, stepMin: 30, minNoticeMin: 60, horizonDays: 30 };
const pros = [{ id: 1, name: "Rafa" }, { id: 2, name: "Diego" }];

describe("computeSlots", () => {
  const now = DateTime.fromISO("2026-12-12T09:00", { zone: tz }); // sabado

  it("gera horarios dentro do expediente que comportam o servico", () => {
    const slots = computeSlots({ rules, date: "2026-12-15", durationMin: 60, professionals: pros, busy: [], now });
    expect(slots.map((s) => s.start.toFormat("HH:mm"))).toEqual(["09:00", "09:30", "10:00"]);
  });

  it("tira o profissional ocupado e mantem o livre", () => {
    const busy = [{ professional_id: 1, starts_at: new Date("2026-12-15T12:00:00Z"), ends_at: new Date("2026-12-15T12:30:00Z") }]; // 09:00 local
    const slots = computeSlots({ rules, date: "2026-12-15", durationMin: 30, professionals: pros, busy, now });
    expect(slots[0].start.toFormat("HH:mm")).toBe("09:00");
    expect(slots[0].professionals.map((p) => p.name)).toEqual(["Diego"]);
  });

  it("respeita antecedencia minima e dia fechado", () => {
    const close = DateTime.fromISO("2026-12-15T09:10", { zone: tz });
    const slots = computeSlots({ rules, date: "2026-12-15", durationMin: 30, professionals: pros, busy: [], now: close });
    expect(slots[0].start.toFormat("HH:mm")).toBe("10:30"); // 09:10 + 60 min
    expect(computeSlots({ rules, date: "2026-12-14", durationMin: 30, professionals: pros, busy: [], now })).toEqual([]);
  });
});

describe("book", () => {
  let db: Db;
  let tenant: Tenant;
  const now = DateTime.fromISO("2026-12-12T07:00", { zone: tz });

  beforeEach(async () => {
    db?.end();
    db = await freshDb();
    tenant = await seedTenant(db, ["Rafa"]);
    await db.query("INSERT INTO lead (tenant_id, wa_id) VALUES ($1, '551'), ($1, '552')", [tenant.id]);
  });
  afterAll(() => db?.end());

  it("grava, marca o lead como agendado e some com o horario", async () => {
    const b = await book(db, tenant, 1, { serviceId: 1, start: "2026-12-15T10:00" }, now);
    expect(b.professional).toBe("Rafa");
    const lead = await db.query("SELECT lead.status FROM lead WHERE lead.id = 1");
    expect(lead.rows[0].status).toBe("agendado");
    const { slots } = await findSlots(db, tenant, { serviceId: 1, date: "2026-12-15" }, now);
    expect(slots.map((s) => s.start.toFormat("HH:mm"))).not.toContain("10:00");
  });

  it("dois clientes no mesmo horario ao mesmo tempo: so um consegue", async () => {
    const results = await Promise.allSettled([
      book(db, tenant, 1, { serviceId: 1, start: "2026-12-15T10:00" }, now),
      book(db, tenant, 2, { serviceId: 1, start: "2026-12-15T10:00" }, now),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(BookingError);
    const count = await db.query("SELECT count(*)::int AS n FROM appointment WHERE appointment.status = 'confirmado'");
    expect(count.rows[0].n).toBe(1);
  });

  it("recusa horario fora do expediente", async () => {
    await expect(book(db, tenant, 1, { serviceId: 1, start: "2026-12-15T15:00" }, now)).rejects.toBeInstanceOf(BookingError);
  });
});
