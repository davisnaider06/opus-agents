import { DateTime } from "luxon";
import { z } from "zod";

const hhmm = z.string().regex(/^\d{2}:\d{2}$/);

/**
 * Cadencia de follow-up quando o cliente para de responder.
 * Dentro da janela de 24 h do WhatsApp (contada da ultima mensagem DO CLIENTE) a Stella escreve
 * com o contexto da conversa. Fora dela a Meta so aceita modelo aprovado (categoria marketing, pago,
 * no maximo 2 por pessoa a cada 24 h somando todas as empresas), entao cada passo de la e um modelo fixo.
 */
export const followupSchema = z.object({
  enabled: z.boolean().default(true),
  // Minutos depois da nossa ultima mensagem sem resposta. Padrao agressivo: 4 toques no mesmo dia.
  in_window_min: z.array(z.number().int().positive()).default([10, 60, 240, 1320]),
  // Nada sai nesse intervalo (horario local do cliente); o passo vai para o fim do silencio.
  quiet_hours: z.tuple([hhmm, hhmm]).default(["21:00", "08:00"]),
  // Fora da janela. template = ContentSid (HX...) no Twilio ou nome do modelo na Meta.
  // preview = texto do modelo, para o painel e para a Stella saber o que foi enviado.
  templates: z
    .array(z.object({ after_hours: z.number().int().positive(), template: z.string().min(1), preview: z.string().min(1) }))
    .default([]),
});

export type FollowupConfig = z.infer<typeof followupSchema>;

export function followupConfig(raw: unknown): FollowupConfig {
  return followupSchema.parse(raw ?? {});
}

/** Margem antes do fim da janela: mensagem livre que chega depois de 24 h e recusada. */
const WINDOW_MARGIN_MIN = 15;

export interface NextFollowup {
  step: number;
  dueAt: Date;
  template?: { template: string; preview: string };
}

function outOfQuiet(at: DateTime, [start, end]: [string, string]): DateTime {
  const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
  const s = toMin(start), e = toMin(end), m = at.hour * 60 + at.minute;
  const quiet = s > e ? m >= s || m < e : m >= s && m < e;
  if (!quiet) return at;
  let out = at.set({ hour: Math.floor(e / 60), minute: e % 60, second: 0, millisecond: 0 });
  if (out <= at) out = out.plus({ days: 1 });
  return out;
}

/**
 * Proximo passo viavel a partir de fromStep. Passos livres que cairiam fora da janela sao pulados.
 * Passos 0..n-1 = in_window_min; n.. = templates. Funcao pura para ser testavel.
 */
export function nextFollowup(
  cfg: FollowupConfig, fromStep: number, baseAt: Date, lastInboundAt: Date, timezone: string,
  lastSentAt: Date = baseAt, // ultimo follow-up enviado; o encaixe no fim da janela fica 30 min depois dele
): NextFollowup | null {
  if (!cfg.enabled) return null;
  const base = DateTime.fromJSDate(baseAt).setZone(timezone);
  const windowEnd = DateTime.fromJSDate(lastInboundAt).setZone(timezone).plus({ hours: 24, minutes: -WINDOW_MARGIN_MIN });
  const n = cfg.in_window_min.length;
  for (let step = fromStep; step < n + cfg.templates.length; step++) {
    if (step < n) {
      const due = outOfQuiet(base.plus({ minutes: cfg.in_window_min[step] }), cfg.quiet_hours);
      if (due <= windowEnd) return { step, dueAt: due.toJSDate() };
      // Nao cabe: tenta sair no fim da janela, se ali nao for silencio e ficar depois do passo anterior.
      const prev = DateTime.fromJSDate(lastSentAt).plus({ minutes: 30 });
      if (windowEnd > prev && +outOfQuiet(windowEnd, cfg.quiet_hours) === +windowEnd) return { step, dueAt: windowEnd.toJSDate() };
      continue;
    }
    const t = cfg.templates[step - n];
    const due = outOfQuiet(base.plus({ hours: t.after_hours }), cfg.quiet_hours);
    return { step, dueAt: due.toJSDate(), template: { template: t.template, preview: t.preview } };
  }
  return null;
}

const STRATEGY = [
  "retome a ultima pergunta de um jeito leve e direto, como quem continua o papo",
  "traga um motivo concreto para continuar: um beneficio ou resultado que esteja nas informacoes do negocio e que tenha a ver com o que o cliente contou, e termine com uma pergunta simples",
  "faca uma pergunta direta de sim ou nao sobre o proximo passo, reconhecendo que ele pode estar ocupado",
  "ultima tentativa de hoje: diga que vai deixar o atendimento em aberto e pergunte se ele prefere seguir agora ou em outro momento",
];

/** Instrucao do turno de follow-up livre. Vai como mensagem do sistema no lugar da fala do cliente. */
export function followupInstruction(step: number, silentMin: number): string {
  const since = silentMin < 90 ? `${silentMin} minutos` : `${Math.round(silentMin / 60)} horas`;
  return [
    `[FOLLOW-UP AUTOMATICO ${step + 1}. Esta mensagem e do sistema: o cliente NAO escreveu nada e esta sem responder ha ${since}.`,
    `Escreva UMA mensagem curta (1 ou 2 frases) para retomar a conversa, sem repetir o que voce ja disse.`,
    `Estrategia deste passo: ${STRATEGY[Math.min(step, STRATEGY.length - 1)]}.`,
    `Nao diga que e mensagem automatica, nao peca desculpa por insistir, nao invente promocao, vaga ou prazo. Nao chame ferramentas.]`,
  ].join("\n");
}
