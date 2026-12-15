-- Provedor do WhatsApp por cliente: 'meta' (Cloud API direto) ou 'twilio'.
-- Um numero fica ligado a um provedor por vez; a troca e por cliente, nao automatica.
ALTER TABLE tenant ADD COLUMN channel text NOT NULL DEFAULT 'meta' CHECK (channel IN ('meta', 'twilio'));

-- Remetente no Twilio, so digitos com DDI (ex.: 14155238886 no Sandbox). Casa o "To" do webhook com o cliente.
ALTER TABLE tenant ADD COLUMN twilio_from text UNIQUE;
