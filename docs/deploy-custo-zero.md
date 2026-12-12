# Secretária no WhatsApp: passo a passo para testar gastando o mínimo

O código está pronto e testado (16 testes passando). Para colocar no ar você precisa de 5 contas. Só uma tem custo obrigatório.

## O que custa

| Item | Plano | Custo |
| --- | --- | --- |
| Servidor (Render) | Free | R$ 0. Dorme após 15 min parado e leva cerca de 1 min para acordar |
| Banco | Render Postgres free agora (expira em 11/01/2027); migrar para Neon free (não expira) antes disso | R$ 0 |
| Monitor que mantém o servidor acordado (UptimeRobot ou cron-job.org) | Free | R$ 0 |
| WhatsApp (número de teste da Meta) | Teste | R$ 0 na prática: as 1.000 primeiras respostas por mês são grátis |
| Modelo (API da Anthropic) | Pré-pago | **Mínimo de US$ 5 (cerca de R$ 28).** Desde 07/12/2026 contas novas não ganham crédito grátis. Com o Haiku 5.5, US$ 5 cobre algo perto de mil conversas de teste |

## Passos

1. **GitHub**: criar o repositório privado `opus-agents` em github.com/new (vazio) e liberar o acesso do Claude. Eu subo o código.
2. **Neon** (neon.tech): criar projeto, região US East. Copiar a connection string (termina com `sslmode=require`).
3. **Anthropic** (platform.claude.com): criar conta, comprar US$ 5 de crédito, gerar uma API key. Em Limits, definir limite de gasto mensal de US$ 5 para não ter surpresa.
4. **Render** (render.com): New > Blueprint, apontar para o repositório. Preencher `DATABASE_URL` (Neon), `ANTHROPIC_API_KEY`. Deixar `WA_APP_SECRET` para o passo 5.
5. **Meta for Developers** (developers.facebook.com): criar app tipo Business, adicionar WhatsApp. Em API Setup: copiar o Phone number ID, gerar token, cadastrar seu número como destinatário. Copiar o App Secret (App settings > Basic) para `WA_APP_SECRET` no Render.
6. **Ligar o número à barbearia demo**: o plano free do Render não tem Shell. Coloque no Render `SEED_TENANTS=navalha-demo`, `WA_PHONE_NUMBER_ID` e `WA_ACCESS_TOKEN`; a cada deploy o cliente é aplicado e o número ligado a ele.
7. **Webhook**: em WhatsApp > Configuration, URL `https://opus-agents.onrender.com/webhooks/whatsapp`, token = valor de `WA_VERIFY_TOKEN` no Render. Assinar o campo `messages`.
8. **Manter acordado**: no UptimeRobot, monitor HTTP em `https://opus-agents.onrender.com/health` a cada 10 min. Um serviço ligado o mês todo usa cerca de 744 das 750 horas grátis do Render.
9. **Testar**: mandar "oi, quero cortar o cabelo sábado" do seu WhatsApp para o número de teste.

## Limites deste setup

- O token gerado no API Setup expira em 24 h. Para durar, gerar token de System User no Business Manager (grátis).
- O número de teste só conversa com até 5 números cadastrados. Serve para demo, não para cliente real.
- Para cliente real: verificação da empresa na Meta e número do cliente (Embedded Signup), plano pago do Render (US$ 7/mês) para não dormir.
