import type Anthropic from "@anthropic-ai/sdk";
import { createPool, migrate, type Db } from "../src/db.js";
import { getTenant, type Tenant } from "../src/tenant.js";

export const TEST_DB = process.env.TEST_DATABASE_URL ?? "postgres://opus:opus@localhost:5432/opus_agents_test";

export async function freshDb(): Promise<Db> {
  const db = createPool(TEST_DB);
  await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migrate(db);
  return db;
}

export async function seedTenant(db: Db, professionals = ["Rafa", "Diego"]): Promise<Tenant> {
  const hours = { "2": [["09:00", "12:00"]], "6": [["08:00", "12:00"]] }; // terca e sabado
  const t = await db.query(
    `INSERT INTO tenant (slug, name, knowledge_base, business_hours, wa_phone_number_id, wa_access_token, min_notice_min)
     VALUES ('teste', 'Barbearia Teste', 'Rua A, 1. Aceitamos Pix.', $1, 'PNID', 'TOKEN', 60) RETURNING tenant.id::int AS id`,
    [JSON.stringify(hours)],
  );
  const id = t.rows[0].id;
  await db.query(`INSERT INTO service (tenant_id, name, duration_min, price_cents) VALUES ($1, 'Corte', 30, 5000), ($1, 'Corte + barba', 60, 8000)`, [id]);
  for (const name of professionals) await db.query("INSERT INTO professional (tenant_id, name) VALUES ($1, $2)", [id, name]);
  return getTenant(db, id);
}

/** Modelo falso: devolve respostas roteirizadas, em ordem, e guarda o que recebeu. */
export function scriptedModel(steps: Array<Array<Partial<Anthropic.ContentBlock>> | Error>) {
  const calls: Anthropic.MessageCreateParamsNonStreaming[] = [];
  let i = 0;
  const create = async (params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message> => {
    calls.push(structuredClone(params));
    const step = steps[i++];
    if (!step) throw new Error("roteiro do modelo falso acabou");
    if (step instanceof Error) throw step;
    const content = step.map((b, k) => (b.type === "tool_use" ? { id: `toolu_${i}_${k}`, ...b } : b)) as Anthropic.ContentBlock[];
    return {
      id: `msg_${i}`, type: "message", role: "assistant", model: params.model, content,
      stop_reason: content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 1000, output_tokens: 50, cache_read_input_tokens: 3000, cache_creation_input_tokens: 0 },
    } as unknown as Anthropic.Message;
  };
  return { create, calls };
}

export function fakeChannel() {
  const sent: Array<{ to: string; body: string }> = [];
  return { sent, channel: { sendText: async (to: string, body: string) => (sent.push({ to, body }), `wamid.out.${sent.length}`) } };
}
