import Anthropic from "@anthropic-ai/sdk";
import { loadConfig } from "./config.js";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createPool, migrate } from "./db.js";
import { tenantFileSchema, upsertTenant } from "./tenant-upsert.js";
import { buildServer } from "./server.js";
import type { Tenant } from "./tenant.js";
import { WhatsAppCloudChannel, withSimulator } from "./whatsapp/client.js";
import { startWorker } from "./worker.js";

const config = loadConfig();
const db = createPool(config.DATABASE_URL);
const anthropic = new Anthropic();

const channelFor = (tenant: Tenant) =>
  withSimulator(() => {
    if (!tenant.wa_phone_number_id || !tenant.wa_access_token) {
      throw new Error(`cliente ${tenant.slug} sem numero de WhatsApp configurado`);
    }
    return new WhatsAppCloudChannel(tenant.wa_phone_number_id, tenant.wa_access_token, config.WA_GRAPH_VERSION);
  });

await migrate(db);

// Plano free do Render nao tem Shell: os clientes listados em SEED_TENANTS sao aplicados a cada deploy.
// WA_PHONE_NUMBER_ID / WA_ACCESS_TOKEN ligam o numero de teste ao primeiro da lista (trocar o token = mudar a env e redeployar).
const seedSlugs = (process.env.SEED_TENANTS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
for (const [i, slug] of seedSlugs.entries()) {
  const file = tenantFileSchema.parse(JSON.parse(await readFile(path.resolve("tenants", `${slug}.json`), "utf8")));
  const id = await upsertTenant(db, file, i === 0 ? { phoneNumberId: process.env.WA_PHONE_NUMBER_ID, accessToken: process.env.WA_ACCESS_TOKEN } : undefined);
  console.log(`cliente ${slug} aplicado (id ${id})`);
}
const app = buildServer({ db, config, channelFor });
// Um processo so (API + worker). Antes de escalar para varias instancias, travar a conversa durante o processamento.
const stopWorker = startWorker({
  db,
  create: (params) => anthropic.messages.create(params),
  model: config.AGENT_MODEL,
  channelFor,
  // Error nao vira JSON sozinho: sem isto a causa (ex.: erro da Graph API) some do log.
  log: (msg, extra) => (extra instanceof Error ? app.log.error({ err: extra }, msg) : app.log.info({ extra }, msg)),
});

await app.listen({ port: config.PORT, host: "0.0.0.0" });

const shutdown = async () => {
  stopWorker();
  await app.close();
  await db.end();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
