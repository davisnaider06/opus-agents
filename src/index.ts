import Anthropic from "@anthropic-ai/sdk";
import { loadConfig } from "./config.js";
import { createPool, migrate } from "./db.js";
import { buildServer } from "./server.js";
import type { Tenant } from "./tenant.js";
import { WhatsAppCloudChannel } from "./whatsapp/client.js";
import { startWorker } from "./worker.js";

const config = loadConfig();
const db = createPool(config.DATABASE_URL);
const anthropic = new Anthropic();

const channelFor = (tenant: Tenant) => {
  if (!tenant.wa_phone_number_id || !tenant.wa_access_token) {
    throw new Error(`cliente ${tenant.slug} sem numero de WhatsApp configurado`);
  }
  return new WhatsAppCloudChannel(tenant.wa_phone_number_id, tenant.wa_access_token, config.WA_GRAPH_VERSION);
};

await migrate(db);
const app = buildServer({ db, config, channelFor });
// Um processo so (API + worker). Antes de escalar para varias instancias, travar a conversa durante o processamento.
const stopWorker = startWorker({
  db,
  create: (params) => anthropic.messages.create(params),
  model: config.AGENT_MODEL,
  channelFor,
  log: (msg, extra) => app.log.info({ extra }, msg),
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
