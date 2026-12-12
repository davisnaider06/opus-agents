import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  AGENT_MODEL: z.string().default("claude-haiku-5-5"),
  WA_VERIFY_TOKEN: z.string().default(""),
  WA_APP_SECRET: z.string().default(""),
  WA_GRAPH_VERSION: z.string().default("v26.0"),
  ADMIN_TOKEN: z.string().default(""),
  REPLY_DEBOUNCE_MS: z.coerce.number().int().min(0).default(4000),
  PORT: z.coerce.number().int().default(3000),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return schema.parse(env);
}
