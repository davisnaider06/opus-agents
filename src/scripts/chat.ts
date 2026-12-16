// Conversa com a secretaria pelo terminal, sem WhatsApp. Usa o modelo de verdade e o banco local.
// Uso: npm run chat -- [slug-do-cliente]
import { THINKING_BETA } from "../agent/run.js";
import Anthropic from "@anthropic-ai/sdk";
import { createInterface } from "node:readline/promises";
import { loadConfig } from "../config.js";
import { createPool } from "../db.js";
import { ingestInbound } from "../inbound.js";
import { getTenant } from "../tenant.js";
import { processNext } from "../worker.js";

const config = loadConfig();
const db = createPool(config.DATABASE_URL);
const slug = process.argv[2] ?? "navalha-demo";
const t = await db.query("SELECT tenant.id::int AS id FROM tenant WHERE tenant.slug = $1", [slug]);
if (!t.rowCount) throw new Error(`cliente ${slug} nao existe; rode npm run seed`);
const tenant = await getTenant(db, t.rows[0].id);
const anthropic = new Anthropic({ defaultHeaders: { "anthropic-beta": THINKING_BETA } });
const waId = `terminal-${Date.now()}`;
const rl = createInterface({ input: process.stdin, output: process.stdout });
console.log(`Conversando com ${tenant.agent_name} (${tenant.name}). Ctrl+C para sair.\n`);

let n = 0;
for (;;) {
  const text = await rl.question("voce> ");
  if (!text.trim()) continue;
  await ingestInbound(db, tenant, {
    phoneNumberId: tenant.wa_phone_number_id ?? "", waId, profileName: "Teste Terminal",
    wamid: `${waId}-${n++}`, timestamp: new Date(), type: "text", text,
  }, 0);
  const started = Date.now();
  await processNext({
    db, model: config.AGENT_MODEL,
    create: (params) => anthropic.messages.create(params),
    channelFor: () => ({ sendText: async (_to, body) => (console.log(`\n${tenant.agent_name}> ${body}\n`), null) }),
    log: (m, e) => console.error(m, e ?? ""),
  });
  console.log(`(${((Date.now() - started) / 1000).toFixed(1)} s)`);
}
