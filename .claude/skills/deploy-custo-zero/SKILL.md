---
name: deploy-custo-zero
description: Coloca o opus-agents no ar sem custo (Render free + Neon free + número de teste da Meta) ou diagnostica o deploy. Use quando o Davi pedir para subir, publicar, ligar no WhatsApp ou quando o bot não responder em produção.
---

# Deploy custo zero

O passo a passo completo para o Davi está em `docs/deploy-custo-zero.md`. Siga-o; aqui ficam as verificações e armadilhas.

## Regras

- Não criar nada pago. Se um passo pedir cartão ou plano pago, pare e avise o Davi.
- Nunca colar segredo (API key, token da Meta, App Secret, connection string) em arquivo versionado. Só em variáveis de ambiente do Render ou no `.env` local (que está no `.gitignore`).
- O Davi executa os passos nos painéis (Neon, Anthropic, Render, Meta). Você guia e confere.

## Ordem

1. Neon: projeto na região US East (perto do Render Virginia). Connection string com `sslmode=require`.
2. Anthropic: US$ 5 de crédito e limite de gasto mensal de US$ 5.
3. Render: New > Blueprint apontando para o repositório (`render.yaml`). Preencher `DATABASE_URL` e `ANTHROPIC_API_KEY`.
4. Meta: app Business com WhatsApp. Phone number ID, token, número do Davi como destinatário, App Secret em `WA_APP_SECRET`.
5. Env do Render: `SEED_TENANTS=navalha-demo`, `WA_PHONE_NUMBER_ID`, `WA_ACCESS_TOKEN` (free não tem Shell; o start aplica os clientes listados).
6. Webhook na Meta: `https://<servico>.onrender.com/webhooks/whatsapp`, verify token = `WA_VERIFY_TOKEN` do Render, assinar `messages`.
7. UptimeRobot (grátis) em `/health` a cada 10 min.

## Verificar

- `curl https://<servico>.onrender.com/health` responde `{"ok":true}`.
- Mandar "oi" do WhatsApp do Davi. Nos logs do Render deve aparecer `mensagem recebida` e depois a resposta.
- Relatório: `curl -H "Authorization: Bearer $ADMIN_TOKEN" https://<servico>.onrender.com/admin/tenants/1/report`.

## Quando não responde

| Sintoma no log | Causa provável |
| --- | --- |
| Nada chega | Webhook não assinado em `messages`, URL errada, ou serviço dormindo (primeira mensagem após 15 min leva ~1 min) |
| `assinatura do webhook invalida` | `WA_APP_SECRET` errado (é o App Secret, não o token) |
| `mensagem para numero sem cliente cadastrado` | `SEED_TENANTS` ou `WA_PHONE_NUMBER_ID` ausente/errado no Render |
| `WhatsApp API 401` | Token de 24 h expirou; gerar outro ou token de System User, atualizar `WA_ACCESS_TOKEN` no Render |
| `WhatsApp API 400` com 131030 | Número de destino não cadastrado na lista do número de teste |
| `erro ao processar conversa` com erro da Anthropic | Sem crédito ou chave errada |
