# Estado atual e próximos passos

## Pronto (dez/2026)

- Webhook da Cloud API com verificação, assinatura HMAC e idempotência por `wamid`.
- Agrupamento de mensagens picadas (`REPLY_DEBOUNCE_MS`, padrão 4 s).
- Agente com Haiku 5.5: FAQ pela base do cliente, horários, agendar, remarcar, cancelar, registrar lead, transferir para humano.
- Agenda própria no Postgres com profissionais, serviços, expediente, antecedência mínima e trava contra horário duplicado.
- Handoff: bot para; humano responde por `POST /admin/conversations/:id/reply`; volta ao bot após o tempo configurado.
- Ledger de custo por chamada e relatório por cliente em `GET /admin/tenants/:id/report`.
- Falha do modelo: cliente recebe aviso e a conversa vai para humano.
- Simulador em `/simulador` (pede o ADMIN_TOKEN): conversa com o modelo real em produção sem passar pela Meta. Contatos `sim-*` nunca são enviados ao WhatsApp, mas contam no relatório como leads.
- Painel de atendimento em `/painel` (ADMIN_TOKEN): conversas que precisam de humano, histórico, responder como atendente, devolver ao bot.
- Aviso ao dono (`owner_whatsapp` na ficha) quando o bot transfere: texto com link do painel, ou modelo aprovado via `WA_HANDOFF_TEMPLATE`.
- Vários clientes no mesmo app: cada ficha traz `whatsapp_phone_number_id`; token único `WA_ACCESS_TOKEN` (usuário do sistema). Ficha em branco: `tenants/_modelo.json`.
- 24 testes (agenda, webhook, simulador, painel, aviso ao dono, fluxo completo com modelo falso).

## Fase 0: no ar de graça (próximo passo)

No ar em https://opus-agents.onrender.com desde 12/12/2026 (Render free). Webhook verificado na Meta, mas o app `opus-agents` não publica sem verificação da empresa por causa dos casos de uso de anúncios, que a Meta não deixa remover. Caminho: app novo só com WhatsApp. Até lá, testar pelo `/simulador`.

Seguir `docs/deploy-custo-zero.md` (skill `deploy-custo-zero`). Critério de pronto: mandar "quero cortar sábado" do WhatsApp do Davi para o número de teste e receber oferta de horário em menos de 10 s.

## Fase 1: vendável para um piloto

Em ordem de prioridade:

1. **Conjunto de conversas de teste (eval)**: 30 a 50 conversas reais de barbearia com o resultado esperado, rodando contra o modelo de verdade antes de cada mudança de prompt.
2. **Painel mínimo**: inbox das conversas com humano (responder/devolver) e a tela do relatório. Pode começar como páginas servidas pelo próprio Fastify; o Opus Control em Next.js vem depois.
3. **Cadastro de cliente sem SQL**: rota admin para criar cliente, serviços, profissionais, expediente e base de conhecimento (skill `novo-cliente` faz isso hoje via seed).
4. **Segurança**: criptografar `tenant.wa_access_token`; token de System User em vez do token de 24 h.
5. **Lembrete 24 h antes** via template utility aprovado (custa R$ 0,035 cada fora da janela).
6. **Áudio**: transcrever áudio recebido (brasileiro manda muito áudio). Escolher serviço e medir custo antes.

## Fase 2: plataforma

- Embedded Signup v4 + Opus como Tech Provider (número do cliente).
- Integração com a agenda do iBarber em vez da agenda interna.
- Coexistência com o app WhatsApp Business (`smb_message_echoes`).
- Mais de uma instância: travar a conversa durante o processamento (advisory lock) antes de escalar.
- Módulo do cliente dentro de RevOps / iBarber / Atlas Hub com custos e resultados.
