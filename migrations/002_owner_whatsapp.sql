-- WhatsApp do dono/atendente: recebe aviso quando o bot passa a conversa para humano.
ALTER TABLE tenant ADD COLUMN owner_whatsapp text;

-- Ate aqui o token gravado no cliente era so copia da env WA_ACCESS_TOKEN (e expira em 24 h).
-- Agora a env vale para todos e a coluna fica para quem tiver token proprio (Embedded Signup).
UPDATE tenant SET wa_access_token = NULL;
