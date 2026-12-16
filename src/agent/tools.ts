import type Anthropic from "@anthropic-ai/sdk";
import { DateTime } from "luxon";
import { z } from "zod";
import type { Db } from "../db.js";
import { book, BookingError, cancel, findSlots, upcomingForLead } from "../scheduling.js";
import type { Tenant } from "../tenant.js";

export interface ToolContext {
  db: Db;
  tenant: Tenant;
  leadId: number;
  conversationId: number;
  now: DateTime;
}

export interface ToolOutcome {
  content: string;
  isError?: boolean;
  handoff?: { reason: string };
}

const fmt = (d: DateTime) => d.setLocale("pt-BR").toFormat("cccc dd/MM 'as' HH:mm");

const inputs = {
  buscar_horarios: z.object({ servico_id: z.number().int(), data: z.string(), profissional_id: z.number().int().optional() }),
  agendar: z.object({
    servico_id: z.number().int(),
    inicio: z.string(),
    profissional_id: z.number().int().optional(),
    dados: z.array(z.object({ campo: z.string(), valor: z.string() })).optional(),
  }),
  meus_agendamentos: z.object({}),
  cancelar_agendamento: z.object({ agendamento_id: z.number().int() }),
  remarcar_agendamento: z.object({
    agendamento_id: z.number().int(),
    servico_id: z.number().int(),
    inicio: z.string(),
    profissional_id: z.number().int().optional(),
  }),
  atualizar_lead: z.object({ nome: z.string().optional(), interesse: z.string().optional(), sem_interesse: z.boolean().optional() }),
  transferir_humano: z.object({ motivo: z.string() }),
};

type ToolName = keyof typeof inputs;

// A ordem e fixa: mudar a lista de ferramentas invalida o cache do prompt.
export const toolDefinitions: Anthropic.Tool[] = [
  {
    name: "buscar_horarios",
    description: "Lista os horarios livres de um servico numa data. Use antes de oferecer horarios ao cliente.",
    input_schema: {
      type: "object",
      properties: {
        servico_id: { type: "integer", description: "id do servico" },
        data: { type: "string", description: "Data no formato YYYY-MM-DD" },
        profissional_id: { type: "integer", description: "Opcional. So quando o cliente pediu um profissional." },
      },
      required: ["servico_id", "data"],
      additionalProperties: false,
    },
  },
  {
    name: "agendar",
    description: "Grava um agendamento. So chame depois que o cliente confirmou o resumo.",
    input_schema: {
      type: "object",
      properties: {
        servico_id: { type: "integer" },
        inicio: { type: "string", description: "Inicio no formato YYYY-MM-DDTHH:mm, horario local do estabelecimento" },
        profissional_id: { type: "integer", description: "Opcional" },
        // Lista de pares, e nao objeto livre: a API so aceita additionalProperties: false em objetos de ferramenta.
        dados: {
          type: "array",
          description: "Respostas do cliente aos dados pedidos antes de agendar (quando o negocio pede algum).",
          items: {
            type: "object",
            properties: { campo: { type: "string" }, valor: { type: "string" } },
            required: ["campo", "valor"],
            additionalProperties: false,
          },
        },
      },
      required: ["servico_id", "inicio"],
      additionalProperties: false,
    },
  },
  {
    name: "meus_agendamentos",
    description: "Lista os proximos agendamentos confirmados deste cliente, com os ids.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "cancelar_agendamento",
    description: "Cancela um agendamento deste cliente. Confirme com o cliente antes.",
    input_schema: {
      type: "object",
      properties: { agendamento_id: { type: "integer" } },
      required: ["agendamento_id"],
      additionalProperties: false,
    },
  },
  {
    name: "remarcar_agendamento",
    description: "Troca um agendamento por outro horario. So chame depois que o cliente confirmou o novo horario.",
    input_schema: {
      type: "object",
      properties: {
        agendamento_id: { type: "integer" },
        servico_id: { type: "integer" },
        inicio: { type: "string", description: "Novo inicio, YYYY-MM-DDTHH:mm" },
        profissional_id: { type: "integer", description: "Opcional" },
      },
      required: ["agendamento_id", "servico_id", "inicio"],
      additionalProperties: false,
    },
  },
  {
    name: "atualizar_lead",
    description: "Registra o nome do cliente e/ou o que ele procura, para os relatorios.",
    input_schema: {
      type: "object",
      properties: {
        nome: { type: "string" },
        interesse: { type: "string", description: "Resumo curto do que o cliente quer" },
        sem_interesse: {
          type: "boolean",
          description: "true quando o cliente disse que nao tem interesse ou pediu para nao receber mais mensagens. Para o follow-up.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "transferir_humano",
    description: "Passa a conversa para um atendente humano. Depois disso avise o cliente que alguem da equipe vai responder.",
    input_schema: {
      type: "object",
      properties: { motivo: { type: "string", description: "Por que esta transferindo, em poucas palavras" } },
      required: ["motivo"],
      additionalProperties: false,
    },
  },
].map((t) => ({ ...t, strict: true })) as Anthropic.Tool[];

const SCHEDULING_TOOLS = new Set(["buscar_horarios", "agendar", "meus_agendamentos", "cancelar_agendamento", "remarcar_agendamento"]);

/** Ferramentas do cliente. Fixas por cliente (cache intacto); sem agenda, o agente so atende, qualifica e transfere. */
export function toolsFor(tenant: Tenant): Anthropic.Tool[] {
  return tenant.scheduling_enabled ? toolDefinitions : toolDefinitions.filter((t) => !SCHEDULING_TOOLS.has(t.name));
}

export async function executeTool(name: string, rawInput: unknown, ctx: ToolContext): Promise<ToolOutcome> {
  const schema = inputs[name as ToolName];
  if (!schema) return { content: `Ferramenta desconhecida: ${name}`, isError: true };
  const parsed = schema.safeParse(rawInput);
  if (!parsed.success) return { content: `Entrada invalida: ${parsed.error.message}`, isError: true };
  const input = parsed.data as any;
  const { db, tenant, leadId, now } = ctx;
  if (!tenant.scheduling_enabled && SCHEDULING_TOOLS.has(name)) {
    return { content: "Este negocio nao agenda pelo WhatsApp. Transfira para a equipe.", isError: true };
  }

  try {
    switch (name as ToolName) {
      case "buscar_horarios": {
        const { service, slots } = await findSlots(
          db, tenant, { serviceId: input.servico_id, date: input.data, professionalId: input.profissional_id }, now,
        );
        if (!slots.length) return { content: `Sem horarios livres para ${service} em ${input.data}.` };
        const lines = slots.map((s) => `${s.start.toFormat("yyyy-MM-dd'T'HH:mm")} (${s.professionals.map((p) => p.name).join(", ")})`);
        return { content: `Horarios livres para ${service} em ${input.data}:\n${lines.join("\n")}` };
      }
      case "agendar": {
        const b = await book(db, tenant, leadId, { serviceId: input.servico_id, start: input.inicio, professionalId: input.profissional_id, details: input.dados ? Object.fromEntries(input.dados.map((d: { campo: string; valor: string }) => [d.campo, d.valor])) : undefined }, now);
        return { content: `Agendado. id ${b.id}: ${b.service} ${fmt(b.start)} com ${b.professional}.` };
      }
      case "meus_agendamentos": {
        const list = await upcomingForLead(db, tenant, leadId, now);
        if (!list.length) return { content: "Nenhum agendamento futuro." };
        return { content: list.map((a) => `id ${a.id}: ${a.service} ${fmt(a.start)} com ${a.professional}`).join("\n") };
      }
      case "cancelar_agendamento": {
        const ok = await cancel(db, tenant, leadId, input.agendamento_id);
        return ok ? { content: "Agendamento cancelado." } : { content: "Agendamento nao encontrado para este cliente.", isError: true };
      }
      case "remarcar_agendamento": {
        const own = await upcomingForLead(db, tenant, leadId, now);
        if (!own.some((a) => a.id === input.agendamento_id))
          return { content: "Agendamento nao encontrado para este cliente.", isError: true };
        // Grava o novo antes de cancelar o antigo: se o novo falhar, o cliente nao perde o horario que tinha.
        const b = await book(db, tenant, leadId, { serviceId: input.servico_id, start: input.inicio, professionalId: input.profissional_id }, now);
        await cancel(db, tenant, leadId, input.agendamento_id);
        return { content: `Remarcado. Novo id ${b.id}: ${b.service} ${fmt(b.start)} com ${b.professional}. O anterior foi cancelado.` };
      }
      case "atualizar_lead": {
        await db.query(
          `UPDATE lead SET name = COALESCE($3, lead.name), interest = COALESCE($4, lead.interest),
                  status = CASE WHEN $5 THEN 'perdido' ELSE lead.status END
            WHERE lead.id = $1 AND lead.tenant_id = $2`,
          [leadId, tenant.id, input.nome ?? null, input.interesse ?? null, input.sem_interesse === true],
        );
        return { content: input.sem_interesse ? "Registrado. Nao havera mais follow-up para este cliente." : "Registrado." };
      }
      case "transferir_humano":
        return { content: "Conversa transferida. Avise o cliente que alguem da equipe vai responder.", handoff: { reason: input.motivo } };
    }
  } catch (err) {
    if (err instanceof BookingError) return { content: err.message, isError: true };
    throw err;
  }
}
