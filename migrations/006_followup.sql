-- Follow-up quando o cliente para de responder.
-- tenant.followup: configuracao da cadencia (ver docs/ficha.md). '{}' = padrao do codigo.
ALTER TABLE tenant ADD COLUMN followup jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Estado da cadencia por conversa: proximo passo e quando sai. Base = ultima mensagem nossa sem resposta.
ALTER TABLE conversation ADD COLUMN followup_step int NOT NULL DEFAULT 0;
ALTER TABLE conversation ADD COLUMN followup_base_at timestamptz;
ALTER TABLE conversation ADD COLUMN followup_due_at timestamptz;
CREATE INDEX conversation_followup_due_idx ON conversation (followup_due_at) WHERE followup_due_at IS NOT NULL;

-- Marca as mensagens de follow-up (relatorio) e as de modelo que o agente ainda nao viu.
ALTER TABLE message ADD COLUMN followup_step int;
