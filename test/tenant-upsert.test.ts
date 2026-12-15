import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/db.js";
import { tenantFileSchema, upsertTenant } from "../src/tenant-upsert.js";
import { freshDb } from "./helpers.js";

let db: Db;
beforeAll(async () => { db = await freshDb(); });
afterAll(() => db.end());

describe("upsertTenant", () => {
  const demo = tenantFileSchema.parse(JSON.parse(readFileSync("tenants/navalha-demo.json", "utf8")));

  it("cria e, rodando de novo, atualiza sem duplicar e desativa o que saiu", async () => {
    const id = await upsertTenant(db, demo, { phoneNumberId: "PN1", accessToken: "T1" });
    const again = await upsertTenant(db, { ...demo, services: demo.services.slice(0, 2), professionals: ["Rafa"] });
    expect(again).toBe(id);
    const svc = await db.query("SELECT service.name, service.active FROM service WHERE service.tenant_id = $1 ORDER BY service.id", [id]);
    expect(svc.rows.filter((r) => r.active).map((r) => r.name)).toEqual(["Corte", "Barba"]);
    expect(svc.rowCount).toBe(4);
    const t = await db.query("SELECT tenant.wa_phone_number_id FROM tenant WHERE tenant.id = $1", [id]);
    expect(t.rows[0].wa_phone_number_id).toBe("PN1"); // nao apaga o numero quando o seed roda sem ele
  });

  it("numero e dono vem da ficha; numero da ficha vence o da env", async () => {
    const id = await upsertTenant(db, { ...demo, slug: "outro", channel: "meta", twilio_from: undefined, whatsapp_phone_number_id: "999", owner_whatsapp: "5512999990000" }, { phoneNumberId: "PN-ENV" });
    const t = await db.query("SELECT tenant.wa_phone_number_id, tenant.owner_whatsapp, tenant.wa_access_token FROM tenant WHERE tenant.id = $1", [id]);
    expect(t.rows[0]).toEqual({ wa_phone_number_id: "999", owner_whatsapp: "5512999990000", wa_access_token: null });
  });

  it("ficha modelo valida no esquema", () => {
    expect(() => tenantFileSchema.parse(JSON.parse(readFileSync("tenants/_modelo.json", "utf8")))).not.toThrow();
  });
});

describe("ficha com Twilio", () => {
  it("channel twilio exige twilio_from", () => {
    const base = JSON.parse(readFileSync("tenants/_modelo.json", "utf8"));
    expect(() => tenantFileSchema.parse({ ...base, channel: "twilio" })).toThrow(/twilio_from/);
    expect(tenantFileSchema.parse({ ...base, channel: "twilio", twilio_from: "14155238886" }).twilio_from).toBe("14155238886");
  });
});
