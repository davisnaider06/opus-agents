import type Anthropic from "@anthropic-ai/sdk";
import type { DateTime } from "luxon";
import type { Db } from "../db.js";
import { listProfessionals, listServices, type Tenant } from "../tenant.js";
import { costUsd } from "./pricing.js";
import { buildSystemPrompt } from "./prompt.js";
import { executeTool, toolsFor } from "./tools.js";

/** So o necessario do SDK, para os testes poderem trocar por um modelo falso. */
export type CreateMessage = (params: Anthropic.MessageCreateParamsNonStreaming) => Promise<Anthropic.Message>;

export interface AgentTurnResult {
  reply: string | null;
  handoff: { reason: string } | null;
}

const MAX_STEPS = 6;

/** Beta exigido pelo thinking.block_binding acima. Vai no cliente Anthropic (index.ts e chat.ts). */
export const THINKING_BETA = "thinking-binding-controls-2026-08-01";

export async function runAgentTurn(params: {
  db: Db;
  create: CreateMessage;
  model: string;
  tenant: Tenant;
  leadId: number;
  conversationId: number;
  userText: string;
  now: DateTime;
}): Promise<AgentTurnResult> {
  const { db, create, model, tenant, leadId, conversationId, now } = params;
  const [services, professionals, history] = await Promise.all([
    listServices(db, tenant.id),
    listProfessionals(db, tenant.id),
    db.query(
      "SELECT llm_message.role, llm_message.content FROM llm_message WHERE llm_message.conversation_id = $1 ORDER BY llm_message.id",
      [conversationId],
    ),
  ]);

  const system: Anthropic.TextBlockParam[] = [
    { type: "text", text: buildSystemPrompt(tenant, services, professionals), cache_control: { type: "ephemeral" } },
  ];
  const messages: Anthropic.MessageParam[] = history.rows.map((r) => ({ role: r.role, content: r.content }));

  // A transcricao do turno so e gravada se o turno terminar. Se cair no meio, o historico
  // nao fica com um tool_use sem tool_result, o que quebraria as proximas chamadas.
  const pending: Anthropic.MessageParam[] = [];
  const append = (msg: Anthropic.MessageParam) => {
    messages.push(msg);
    pending.push(msg);
  };
  const finish = async (result: AgentTurnResult): Promise<AgentTurnResult> => {
    for (const msg of pending) {
      await db.query("INSERT INTO llm_message (conversation_id, role, content) VALUES ($1, $2, $3)", [
        conversationId,
        msg.role,
        JSON.stringify(msg.content),
      ]);
    }
    return result;
  };

  const stamp = now.setZone(tenant.timezone).setLocale("pt-BR").toFormat("cccc, dd/MM/yyyy HH:mm");
  append({ role: "user", content: [{ type: "text", text: `[agora: ${stamp}]\n${params.userText}` }] });

  let handoff: { reason: string } | null = null;
  for (let step = 0; step < MAX_STEPS; step++) {
    const started = Date.now();
    const response = await create({
      model,
      max_tokens: 4096,
      system,
      tools: toolsFor(tenant),
      messages,
      cache_control: { type: "ephemeral" }, // cacheia tambem o historico da conversa
      // Mudanca de prompt (deploy ou ficha editada) invalida os blocos de thinking antigos da conversa.
      // Com drop_block a API descarta esses blocos em vez de recusar a chamada com 400.
      thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } },
      output_config: { effort: "low" }, // atendimento simples: menos espera, menos tokens
    } as Anthropic.MessageCreateParamsNonStreaming);

    await db.query(
      `INSERT INTO llm_call (tenant_id, conversation_id, model, input_tokens, output_tokens,
         cache_read_tokens, cache_write_tokens, cost_usd, latency_ms, stop_reason)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        tenant.id, conversationId, model, response.usage.input_tokens, response.usage.output_tokens,
        response.usage.cache_read_input_tokens ?? 0, response.usage.cache_creation_input_tokens ?? 0,
        costUsd(model, response.usage), Date.now() - started, response.stop_reason,
      ],
    );

    // Guarda o content inteiro (inclusive blocos de thinking), sem editar: o modelo exige o historico intacto.
    append({ role: "assistant", content: response.content });

    if (response.stop_reason === "refusal") {
      return finish({ reply: null, handoff: { reason: "modelo recusou responder" } });
    }

    const toolUses = response.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    if (response.stop_reason !== "tool_use" || !toolUses.length) {
      const text = response.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text.trim())
        .filter(Boolean)
        .join("\n\n");
      return finish({ reply: text || null, handoff });
    }

    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const use of toolUses) {
      const out = await executeTool(use.name, use.input, { db, tenant, leadId, conversationId, now });
      if (out.handoff) handoff = out.handoff;
      results.push({ type: "tool_result", tool_use_id: use.id, content: out.content, is_error: out.isError });
    }
    append({ role: "user", content: results });
  }

  return finish({ reply: null, handoff: handoff ?? { reason: "agente excedeu o limite de passos" } });
}
