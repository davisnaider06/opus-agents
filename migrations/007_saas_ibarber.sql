-- Ligacao com os SaaS da Opus (primeiro: iBarber).
-- Link de agendamento do proprio SaaS: com a agenda da Stella desligada, ela envia este link para o cliente marcar.
ALTER TABLE tenant ADD COLUMN booking_url text;
-- Empresa no iBarber (companies.id). O iBarber consulta /v1/ibarber/empresas/:id e a Stella le os dados de la no chat do dono.
ALTER TABLE tenant ADD COLUMN ibarber_company_id text UNIQUE;
-- ContentSid (Twilio) ou nome do modelo (Meta) aprovado para avisar o dono fora da janela de 24 h. Vazio = WA_HANDOFF_TEMPLATE.
ALTER TABLE tenant ADD COLUMN handoff_template text;

-- Chat do dono com a Stella dentro do SaaS: uma conversa continua por cliente, separada das conversas do WhatsApp.
-- Transcricao exata enviada ao modelo (tool_use, tool_result, thinking), so acrescentada, como llm_message.
CREATE TABLE owner_chat_message (
  id          bigserial PRIMARY KEY,
  tenant_id   bigint NOT NULL REFERENCES tenant(id),
  role        text NOT NULL CHECK (role IN ('user','assistant')),
  content     jsonb NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX owner_chat_message_tenant_idx ON owner_chat_message (tenant_id, id);
