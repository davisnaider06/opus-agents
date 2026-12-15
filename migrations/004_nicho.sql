-- Personalizacao por nicho. Tudo opcional: cliente antigo continua igual (barbearia de horario marcado).
ALTER TABLE tenant ADD COLUMN niche text NOT NULL DEFAULT 'outro';             -- rotulo livre: barbearia, clinica, estetica...
ALTER TABLE tenant ADD COLUMN tone text NOT NULL DEFAULT '';                    -- como o agente fala com o publico do cliente
ALTER TABLE tenant ADD COLUMN booking_fields jsonb NOT NULL DEFAULT '[]'::jsonb; -- dados a pedir antes de agendar
ALTER TABLE tenant ADD COLUMN handoff_topics jsonb NOT NULL DEFAULT '[]'::jsonb; -- assuntos que vao direto para humano
ALTER TABLE tenant ADD COLUMN extra_rules text NOT NULL DEFAULT '';             -- excecoes pontuais do negocio
ALTER TABLE tenant ADD COLUMN scheduling_enabled boolean NOT NULL DEFAULT true; -- false = so atende, qualifica e transfere
ALTER TABLE tenant ADD COLUMN health_data boolean NOT NULL DEFAULT false;       -- area da saude: liga a regra fixa de dado sensivel

-- Respostas aos booking_fields gravadas junto do agendamento (ex.: {"convenio": "Unimed"}).
ALTER TABLE appointment ADD COLUMN details jsonb NOT NULL DEFAULT '{}'::jsonb;
