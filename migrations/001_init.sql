-- Opus Agents: esquema inicial da secretaria no WhatsApp.
-- Tudo e separado por tenant (cliente da Opus). Nenhuma consulta deve ler dados sem filtrar tenant_id.

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE tenant (
  id                    bigserial PRIMARY KEY,
  slug                  text NOT NULL UNIQUE,
  name                  text NOT NULL,
  agent_name            text NOT NULL DEFAULT 'Milo',
  timezone              text NOT NULL DEFAULT 'America/Sao_Paulo',
  knowledge_base        text NOT NULL DEFAULT '',
  -- {"1":[["09:00","19:00"]], ...} chave = dia da semana ISO (1 = segunda, 7 = domingo)
  business_hours        jsonb NOT NULL DEFAULT '{}'::jsonb,
  slot_step_min         int  NOT NULL DEFAULT 30,
  min_notice_min        int  NOT NULL DEFAULT 60,
  booking_horizon_days  int  NOT NULL DEFAULT 30,
  handoff_timeout_min   int  NOT NULL DEFAULT 120,
  wa_phone_number_id    text UNIQUE,
  wa_access_token       text,
  active                boolean NOT NULL DEFAULT true,
  created_at            timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE professional (
  id         bigserial PRIMARY KEY,
  tenant_id  bigint NOT NULL REFERENCES tenant(id),
  name       text NOT NULL,
  active     boolean NOT NULL DEFAULT true
);

CREATE TABLE service (
  id            bigserial PRIMARY KEY,
  tenant_id     bigint NOT NULL REFERENCES tenant(id),
  name          text NOT NULL,
  duration_min  int NOT NULL CHECK (duration_min > 0),
  price_cents   int,
  active        boolean NOT NULL DEFAULT true
);

CREATE TABLE lead (
  id                bigserial PRIMARY KEY,
  tenant_id         bigint NOT NULL REFERENCES tenant(id),
  wa_id             text NOT NULL,
  profile_name      text,
  name              text,
  interest          text,
  status            text NOT NULL DEFAULT 'novo'
                    CHECK (status IN ('novo','em_atendimento','agendado','cliente','perdido')),
  source            text NOT NULL DEFAULT 'whatsapp',
  first_message_at  timestamptz NOT NULL DEFAULT now(),
  last_message_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, wa_id)
);

CREATE TABLE conversation (
  id                 bigserial PRIMARY KEY,
  tenant_id          bigint NOT NULL REFERENCES tenant(id),
  lead_id            bigint NOT NULL REFERENCES lead(id),
  status             text NOT NULL DEFAULT 'bot' CHECK (status IN ('bot','humano','encerrada')),
  reply_due_at       timestamptz,
  handoff_reason     text,
  handoff_at         timestamptz,
  started_at         timestamptz NOT NULL DEFAULT now(),
  last_inbound_at    timestamptz NOT NULL DEFAULT now(),
  first_response_ms  int
);
CREATE INDEX conversation_reply_due_idx ON conversation (reply_due_at) WHERE reply_due_at IS NOT NULL;
CREATE UNIQUE INDEX conversation_one_open_per_lead ON conversation (lead_id) WHERE status <> 'encerrada';

CREATE TABLE message (
  id               bigserial PRIMARY KEY,
  tenant_id        bigint NOT NULL REFERENCES tenant(id),
  conversation_id  bigint NOT NULL REFERENCES conversation(id),
  direction        text NOT NULL CHECK (direction IN ('in','out')),
  sender           text NOT NULL CHECK (sender IN ('lead','bot','humano')),
  wamid            text UNIQUE,
  type             text NOT NULL DEFAULT 'text',
  body             text,
  handled          boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX message_conversation_idx ON message (conversation_id, id);

-- Transcricao exata enviada ao modelo (inclui tool_use / tool_result / thinking), so acrescentada.
CREATE TABLE llm_message (
  id               bigserial PRIMARY KEY,
  conversation_id  bigint NOT NULL REFERENCES conversation(id),
  role             text NOT NULL CHECK (role IN ('user','assistant')),
  content          jsonb NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX llm_message_conversation_idx ON llm_message (conversation_id, id);

CREATE TABLE appointment (
  id               bigserial PRIMARY KEY,
  tenant_id        bigint NOT NULL REFERENCES tenant(id),
  lead_id          bigint NOT NULL REFERENCES lead(id),
  service_id       bigint NOT NULL REFERENCES service(id),
  professional_id  bigint NOT NULL REFERENCES professional(id),
  starts_at        timestamptz NOT NULL,
  ends_at          timestamptz NOT NULL,
  status           text NOT NULL DEFAULT 'confirmado' CHECK (status IN ('confirmado','cancelado','concluido','faltou')),
  created_by       text NOT NULL DEFAULT 'bot' CHECK (created_by IN ('bot','humano')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  -- Impede dois agendamentos confirmados sobrepostos para o mesmo profissional, mesmo com corrida.
  EXCLUDE USING gist (professional_id WITH =, tstzrange(starts_at, ends_at) WITH &&) WHERE (status = 'confirmado')
);
CREATE INDEX appointment_tenant_start_idx ON appointment (tenant_id, starts_at);

-- Ledger de custo: uma linha por chamada ao modelo.
CREATE TABLE llm_call (
  id                  bigserial PRIMARY KEY,
  tenant_id           bigint NOT NULL REFERENCES tenant(id),
  conversation_id     bigint REFERENCES conversation(id),
  model               text NOT NULL,
  input_tokens        int NOT NULL,
  output_tokens       int NOT NULL,
  cache_read_tokens   int NOT NULL DEFAULT 0,
  cache_write_tokens  int NOT NULL DEFAULT 0,
  cost_usd            numeric(12,6) NOT NULL,
  latency_ms          int NOT NULL,
  stop_reason         text,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX llm_call_tenant_created_idx ON llm_call (tenant_id, created_at);

