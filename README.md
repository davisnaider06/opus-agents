# Opus Agents: secretária 24h no WhatsApp

Serviço multi-cliente que atende pelo WhatsApp (Cloud API oficial da Meta): responde dúvidas com a base de conhecimento do cliente, agenda/remarca/cancela horários, registra leads e transfere para humano. Modelo: Claude Haiku 5.5.

## Como uma mensagem anda

1. A Meta chama `POST /webhooks/whatsapp`. A assinatura é conferida, a mensagem é gravada (o `wamid` é único, então reenvio da Meta não duplica) e a conversa ganha `reply_due_at = agora + REPLY_DEBOUNCE_MS`.
2. O worker (mesmo processo) pega conversas vencidas com `FOR UPDATE SKIP LOCKED`. Mensagens picadas que chegaram na janela viram uma chamada só.
3. O agente roda o loop de ferramentas (máximo 6 passos). Cada chamada grava tokens e custo em `llm_call`.
4. A resposta sai pela Cloud API. Se o agente chamou `transferir_humano`, a conversa fica em `humano` e o bot para até o atendente devolver ou passar `handoff_timeout_min`.

## Rodar local

```bash
cp .env.example .env          # preencha DATABASE_URL e a chave da Anthropic
npm install
npm run seed                  # cria a barbearia de demonstração
npm run chat                  # conversa com a secretária pelo terminal, sem WhatsApp
npm test                      # precisa de um Postgres em TEST_DATABASE_URL
```

## Ligar no número de teste da Meta

1. Em developers.facebook.com crie um app do tipo Business e adicione o produto WhatsApp.
2. Em WhatsApp > API Setup, copie o Phone number ID e gere um token. Cadastre até 5 números que vão receber mensagens.
3. Rode o seed com `WA_PHONE_NUMBER_ID` e `WA_ACCESS_TOKEN` preenchidos para ligar o número à barbearia demo.
4. Em WhatsApp > Configuration, cadastre o webhook `https://<seu-servico>.onrender.com/webhooks/whatsapp` com o `WA_VERIFY_TOKEN` e assine o campo `messages`.
5. Coloque o App Secret (App settings > Basic) em `WA_APP_SECRET`.

O token do API Setup expira em 24 h. Para algo que dure, gere um token de System User no Business Manager.

## Admin (até existir o painel)

Todas com `Authorization: Bearer $ADMIN_TOKEN`:

| Rota | O que faz |
| --- | --- |
| `GET /admin/tenants/:id/report?from=&to=` | Leads, conversão, conversas fora do horário, tempo de primeira resposta, transferências, agendamentos, custo |
| `GET /admin/tenants/:id/conversations?status=humano` | Conversas, filtrando as que estão com humano |
| `GET /admin/conversations/:id/messages` | Histórico da conversa |
| `POST /admin/conversations/:id/reply` `{"text": "..."}` | Humano responde; o bot para nessa conversa |
| `POST /admin/conversations/:id/release` | Devolve a conversa ao bot |

## Limites conhecidos do MVP

- Um processo só. Com mais de uma instância, duas podem processar a mesma conversa ao mesmo tempo; antes de escalar, travar a conversa durante o processamento.
- Token de acesso do WhatsApp guardado em texto no banco. Criptografar antes do primeiro cliente real.
- Áudio e imagem não são lidos; o agente pede texto.
- Sem lembretes (exigem template aprovado pela Meta) e sem integração com a agenda do iBarber ainda.
