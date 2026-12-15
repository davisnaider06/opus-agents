import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  AGENT_MODEL: z.string().default("claude-haiku-5-5"),
  WA_VERIFY_TOKEN: z.string().default(""),
  WA_APP_SECRET: z.string().default(""),
  WA_GRAPH_VERSION: z.string().default("v26.0"),
  ADMIN_TOKEN: z.string().default(""),
  // Token da Meta usado por todos os clientes que nao tem token proprio (o do usuario do sistema).
  WA_ACCESS_TOKEN: z.string().default(""),
  // Modelo (template) aprovado para avisar o dono fora da janela de 24 h. Vazio = manda texto simples.
  WA_HANDOFF_TEMPLATE: z.string().default(""),
  // URL publica do servico, usada no link do painel dentro do aviso.
  PUBLIC_URL: z.string().default(""),
  // Twilio (clientes com channel = 'twilio'). Auth Token tambem confere a assinatura do webhook.
  TWILIO_ACCOUNT_SID: z.string().default(""),
  TWILIO_AUTH_TOKEN: z.string().default(""),
  REPLY_DEBOUNCE_MS: z.coerce.number().int().min(0).default(4000),
  PORT: z.coerce.number().int().default(3000),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return schema.parse(env);
}
