import { THINKING_BETA } from "./agent/run.js";
import Anthropic from "@anthropic-ai/sdk";
import { loadConfig } from "./config.js";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createPool, migrate } from "./db.js";
import { tenantFileSchema, upsertTenant } from "./tenant-upsert.js";
import { buildServer } from "./server.js";
import type { Tenant } from "./tenant.js";
import { WhatsAppCloudChannel, withSimulator } from "./whatsapp/client.js";
import { TwilioChannel } from "./whatsapp/twilio.js";
import { startWorker } from "./worker.js";
import { ibarberApi } from "./saas/ibarber.js";

const config = loadConfig();
const db = createPool(config.DATABASE_URL);
const anthropic = new Anthropic({ defaultHeaders: { "anthropic-beta": THINKING_BETA } });

const channelFor = (tenant: Tenant) =>
  withSimulator(() => {
    if (tenant.channel === "twilio") {
      if (!tenant.twilio_from || !config.TWILIO_ACCOUNT_SID || !config.TWILIO_AUTH_TOKEN) {
        throw new Error(`cliente ${tenant.slug} no Twilio sem twilio_from ou sem TWILIO_ACCOUNT_SID/TWILIO_AUTH_TOKEN`);
      }
      const statusCallback = config.PUBLIC_URL ? `${config.PUBLIC_URL}/webhooks/twilio/status` : undefined;
      return new TwilioChannel(config.TWILIO_ACCOUNT_SID, config.TWILIO_AUTH_TOKEN, tenant.twilio_from, statusCallback);
    }
    const token = tenant.wa_access_token || config.WA_ACCESS_TOKEN;
    if (!tenant.wa_phone_number_id || !token) {
      throw new Error(`cliente ${tenant.slug} sem numero de WhatsApp ou sem token configurado`);
    }
    return new WhatsAppCloudChannel(tenant.wa_phone_number_id, token, config.WA_GRAPH_VERSION);
  });

await migrate(db);

// Plano free do Render nao tem Shell: os clientes listados em SEED_TENANTS sao aplicados a cada deploy.
// Cada ficha traz o whatsapp_phone_number_id do seu numero; WA_PHONE_NUMBER_ID so serve de reserva para o primeiro da lista.
// O token (WA_ACCESS_TOKEN) e lido da env a cada envio e vale para todos os numeros do app.
const seedSlugs = (process.env.SEED_TENANTS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
for (const [i, slug] of seedSlugs.entries()) {
  const file = tenantFileSchema.parse(JSON.parse(await readFile(path.resolve("tenants", `${slug}.json`), "utf8")));
  const id = await upsertTenant(db, file, i === 0 ? { phoneNumberId: process.env.WA_PHONE_NUMBER_ID } : undefined);
  console.log(`cliente ${slug} aplicado (id ${id})`);
}
const create = (params: Anthropic.MessageCreateParamsNonStreaming) => anthropic.messages.create(params);
const ibarber = config.IBARBER_API_URL && config.IBARBER_API_KEY ? ibarberApi(config.IBARBER_API_URL, config.IBARBER_API_KEY) : undefined;
const app = buildServer({ db, config, channelFor, agent: { create, model: config.AGENT_MODEL }, ibarber });
// Um processo so (API + worker). Antes de escalar para varias instancias, travar a conversa durante o processamento.
const stopWorker = startWorker({
  db,
  create,
  model: config.AGENT_MODEL,
  channelFor,
  notify: { template: config.WA_HANDOFF_TEMPLATE || undefined, panelUrl: config.PUBLIC_URL ? `${config.PUBLIC_URL}/painel` : undefined },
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
