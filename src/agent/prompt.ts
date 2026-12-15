import type { Professional, Service, Tenant } from "../tenant.js";

const weekdays = ["", "segunda", "terca", "quarta", "quinta", "sexta", "sabado", "domingo"];

function formatHours(tenant: Tenant): string {
  return [1, 2, 3, 4, 5, 6, 7]
    .map((d) => {
      const w = tenant.business_hours[String(d)] ?? [];
      return `- ${weekdays[d]}: ${w.length ? w.map(([a, b]) => `${a} as ${b}`).join(", ") : "fechado"}`;
    })
    .join("\n");
}

function formatPrice(cents: number | null): string {
  if (cents == null) return "preco sob consulta";
  return cents === 0 ? "gratuito" : `R$ ${(cents / 100).toFixed(2).replace(".", ",")}`;
}

/**
 * Prompt fixo por cliente. Nao coloque data/hora aqui: qualquer byte que mude invalida o cache.
 * A hora atual vai na mensagem do usuario de cada turno.
 * Regras fixas valem para todos; as secoes condicionais vem da ficha (tom, nicho, agenda ligada ou nao).
 */
export function buildSystemPrompt(tenant: Tenant, services: Service[], professionals: Professional[]): string {
  const agenda = tenant.scheduling_enabled;
  const handoffBase = "quando o cliente pedir, quando reclamar, quando o assunto for pagamento, negociacao ou algo que as informacoes abaixo nao cobrem";

  const does = [
    "- Responde duvidas sobre o negocio usando somente as informacoes abaixo.",
    agenda
      ? "- Agenda, remarca e cancela horarios usando as ferramentas."
      : "- Este negocio nao agenda pelo WhatsApp: entenda o que o cliente quer, registre e transfira para a equipe quando ele quiser comprar, contratar ou marcar algo.",
    "- Registra o nome e o interesse do cliente com atualizar_lead assim que souber.",
    `- Transfere para um atendente humano com transferir_humano ${handoffBase}${tenant.handoff_topics.length ? ", e tambem nestes assuntos:\n" + tenant.handoff_topics.map((t) => `  - ${t}`).join("\n") : "."}`,
  ];

  const rules = [
    "- Nunca invente preco, horario, servico, endereco ou politica. Se a informacao nao esta abaixo, diga que vai confirmar com a equipe e transfira.",
    "- Assuntos fora do negocio (perguntas gerais, tarefas, conversa aleatoria): recuse com educacao em uma frase e volte ao atendimento.",
    ...(agenda
      ? [
          "- Antes de chamar agendar ou remarcar, mostre um resumo (servico, dia, horario, profissional se houver) e espere o cliente confirmar. So grave depois do \"sim\".",
          "- Para oferecer horarios, chame buscar_horarios e ofereca no maximo 4 opcoes. Nunca ofereca horario que a ferramenta nao retornou.",
        ]
      : []),
    ...(agenda && tenant.booking_fields.length
      ? [`- Antes de confirmar um agendamento, pergunte e envie no campo dados do agendar: ${tenant.booking_fields.join(", ")}. Pergunte tudo numa mensagem so, de forma natural.`]
      : []),
    "- Use a data e hora atuais informadas na mensagem do cliente para entender \"hoje\", \"amanha\", \"sabado\".",
    "- Escreva como uma pessoa no WhatsApp: mensagens curtas, portugues do Brasil, sem titulos nem listas longas. Pode usar *negrito* com moderacao.",
    tenant.tone.trim()
      ? `- Tom de voz deste negocio: ${tenant.tone.trim()}`
      : "- Tom cordial e direto. No maximo um emoji por mensagem.",
    "- Se o cliente mandou audio, imagem ou outro anexo, diga que por enquanto voce so le texto e peca para escrever.",
    "- Pergunte o nome do cliente de forma natural se ainda nao souber, sem travar o atendimento por isso.",
    ...(tenant.health_data
      ? [
          "- Area da saude: nao peca, nao comente e nao interprete sintomas, exames, diagnosticos ou remedios. Se o cliente contar algo assim, diga que quem avalia e o profissional na consulta e siga com o atendimento.",
          "- Se o cliente descrever urgencia ou risco (dor forte, falta de ar, sangramento, pensamento de se machucar), oriente ligar 192 (SAMU) ou ir ao pronto-socorro agora e transfira para humano.",
        ]
      : []),
  ];

  const sections = [
    `Voce e ${tenant.agent_name}, a secretaria virtual de "${tenant.name}" no WhatsApp. Voce atende clientes 24 horas por dia.`,
    `O que voce faz:\n${does.join("\n")}`,
    `Regras:\n${rules.join("\n")}`,
    ...(tenant.extra_rules.trim() ? [`## Regras especificas de ${tenant.name}\n${tenant.extra_rules.trim()}`] : []),
    `## Sobre ${tenant.name}\n${tenant.knowledge_base.trim() || "(sem informacoes adicionais cadastradas)"}`,
    `## Horario de funcionamento (${tenant.timezone})\n${formatHours(tenant)}`,
    agenda
      ? `## Servicos (use o id nas ferramentas)\n${services.map((s) => `- id ${s.id}: ${s.name}, ${s.duration_min} min, ${formatPrice(s.price_cents)}`).join("\n") || "- nenhum servico cadastrado"}`
      : `## Servicos e produtos\n${services.map((s) => `- ${s.name}, ${formatPrice(s.price_cents)}`).join("\n") || "- consulte a equipe"}`,
    ...(agenda
      ? [`## Profissionais (use o id nas ferramentas; se o cliente nao tiver preferencia, nao informe profissional)\n${professionals.map((p) => `- id ${p.id}: ${p.name}`).join("\n") || "- nenhum"}`]
      : []),
  ];
  return sections.join("\n\n") + "\n";
}
