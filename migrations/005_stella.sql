-- Decisao do Davi (16/12/2026): a secretaria se chama Stella em todos os clientes.
ALTER TABLE tenant ALTER COLUMN agent_name SET DEFAULT 'Stella';
UPDATE tenant SET agent_name = 'Stella';
