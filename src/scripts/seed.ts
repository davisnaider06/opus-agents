// Cria ou atualiza um cliente a partir de tenants/<slug>.json.
// Uso: npm run seed -- [slug]   (padrao: navalha-demo)
// Com WA_PHONE_NUMBER_ID e WA_ACCESS_TOKEN no ambiente, liga o numero de WhatsApp ao cliente.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { loadConfig } from "../config.js";
import { createPool, migrate } from "../db.js";
import { tenantFileSchema, upsertTenant } from "../tenant-upsert.js";

const slug = process.argv[2] ?? "navalha-demo";
const file = tenantFileSchema.parse(JSON.parse(await readFile(path.resolve("tenants", `${slug}.json`), "utf8")));
const db = createPool(loadConfig().DATABASE_URL);
await migrate(db);
const id = await upsertTenant(db, file, {
  phoneNumberId: process.env.WA_PHONE_NUMBER_ID,
  accessToken: process.env.WA_ACCESS_TOKEN,
});
console.log(`cliente ${slug} pronto: id ${id}`);
await db.end();
