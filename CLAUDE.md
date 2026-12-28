# Opus Agents

Secretária 24h no WhatsApp, multi-cliente, da Opus (opusnex.com.br). Primeiro agente de uma plataforma que vai atender os SaaS da Opus (RevOps, iBarber, Atlas Hub). Dono: Davi.

## Como trabalhar com o Davi

- Responder em português do Brasil, direto e técnico. Explicar o porquê das decisões de arquitetura e os trade-offs; ele quer entender, não só receber código.
- Discordar quando a ideia for ruim, com o motivo e uma alternativa. Sem elogio automático, sem tom de coach.
- Antes de mudar algo existente: entender, propor, depois implementar. Sem abstração prematura, sem biblioteca nova sem justificar.
- Debug: reproduzir, isolar a camada, hipótese, testar, corrigir a causa raiz, teste de regressão.
- **Restrição de custo:** só gastar com mensagens de teste. Nada de plano pago, serviço novo pago ou modelo caro sem ele pedir. O único gasto aceito hoje é o crédito mínimo da Anthropic (US$ 5).
- Se a tarefa encostar no ERP INTERACTI, perguntar antes; este repo não tem relação com ele até agora.

## Stack e por quê

| Peça | Escolha | Motivo |
| --- | --- | --- |
| Runtime | Node 22 + TypeScript (ESM) | Mesma linguagem dos SaaS da Opus |
| HTTP | Fastify | Leve; corpo cru fácil para conferir assinatura da Meta |
| Banco | Postgres via `pg`, SQL escrito à mão em `migrations/` | SQL explícito e revisável; constraint de exclusão impede agendamento duplicado |
| Fila | Nenhuma: coluna `conversation.reply_due_at` + `FOR UPDATE SKIP LOCKED` | Zero dependência, sobrevive a restart; trocar por fila só se escalar |
| Datas | luxon | Fuso por cliente (`tenant.timezone`) |
| Modelo | Claude Haiku 5.5 (`claude-haiku-5-5`), `effort: low`, SDK `@anthropic-ai/sdk` com loop manual | Barato (US$ 0,10 / 0,50 por MTok) e rápido; loop manual para gravar custo e controlar handoff |
| WhatsApp | Twilio (BSP oficial) agora; Cloud API direto da Meta como segundo adaptador | 2026-12-15: número de teste da Meta travou (131031) e o prazo é 25/12; Twilio cobra US$ 0,005/msg além da Meta. Não oficial arrisca banimento |
| Deploy | Render free + Neon free | Custo zero (ver `docs/deploy-custo-zero.md`) |

## Mapa do código

- `src/index.ts` sobe API + worker no mesmo processo.
- `src/server.ts` rotas: webhook (`GET` verificação, `POST` mensagens com HMAC) e `/admin/*` (Bearer `ADMIN_TOKEN`).
- `src/whatsapp/webhook.ts` parse do payload e assinatura; `src/whatsapp/client.ts` interface `Channel` e `WhatsAppCloudChannel`.
- `src/whatsapp/twilio.ts` canal Twilio (envio, parse do formulario, assinatura X-Twilio-Signature). Provedor escolhido por cliente em `tenant.channel` ('meta' | 'twilio'); webhook em `/webhooks/twilio` e `/webhooks/twilio/status`.
- `src/inbound.ts` grava a mensagem (idempotente pelo `wamid`), abre/reusa conversa (nova após 24 h) e agenda resposta com debounce.
- `src/worker.ts` pega conversa vencida, roda o agente, envia, faz handoff, devolve ao bot após `handoff_timeout_min`.
- `src/followup.ts` cadência de follow-up (função pura `nextFollowup`, janela de 24 h, horário de silêncio, modelos fora da janela); o worker manda com `processFollowup`. `POST /admin/conversations/:id/followup-now` antecipa o próximo passo para teste.
- `src/agent/run.ts` loop do agente (máx. 6 passos), grava `llm_call` (custo) e `llm_message` (transcrição exata, só se o turno terminar).
- `src/agent/prompt.ts` system prompt por cliente. **Nada volátil aqui** (data/hora vai na mensagem do usuário) para não quebrar o cache.
- `src/agent/tools.ts` ferramentas: buscar_horarios, agendar, meus_agendamentos, cancelar, remarcar, atualizar_lead, transferir_humano. Lista em ordem fixa (cache).
- `src/scheduling.ts` cálculo de horários livres (função pura `computeSlots`) e gravação.
- `src/agent/owner-chat.ts` chat do dono com a Stella (tela do SaaS): ferramentas só de leitura (relatório, conversas, agenda/faturamento/serviços do iBarber), transcrição em `owner_chat_message`.
- `src/saas/ibarber.ts` cliente da API de integração do iBarber; rotas `/v1/ibarber/*` em `src/server.ts` (Bearer `IBARBER_V1_KEY`, sempre escopo de uma empresa).
- `src/report.ts` relatório por cliente (leads, conversão, fora do horário, primeira resposta, handoffs, custo).
- `tenants/<slug>.json` cadastro de cada cliente (expediente, serviços, profissionais, base de conhecimento, tom, nicho, agenda on/off, saúde); `src/tenant-upsert.ts` aplica no banco. Contrato dos campos e API (`/admin/ficha/schema`, `GET|PUT /admin/fichas/:slug`) em `docs/ficha.md`.
- `src/scripts/` migrate, seed (`npm run seed -- <slug>`), chat (conversa pelo terminal sem WhatsApp).
- `.claude/skills/` passos repetíveis: `deploy-custo-zero`, `novo-cliente`, `testar-agente`.
- Time de conteúdo para Instagram: skills `conteudo-analista`, `conteudo-pauteiro`, `conteudo-roteirista`, `conteudo-motion`; regras e passagem de arquivos em `docs/conteudo-instagram.md`. Não faz parte do runtime.

## Convenções

- **SQL sem alias de tabela.** Sempre `SELECT lead.name FROM lead`, nunca `FROM lead l`. Regra fixa do Davi.
- Toda consulta filtra por `tenant_id`. Nenhum dado de um cliente pode vazar para outro.
- Mudança de esquema = novo arquivo `migrations/NNN_nome.sql`; nunca editar migração já aplicada.
- O histórico do modelo (`llm_message.content`) é gravado sem edição, inclusive blocos de thinking. Não reescrever nem filtrar.
- Testes com Postgres real (`TEST_DATABASE_URL`) e modelo falso roteirizado (`test/helpers.ts`). Toda ferramenta nova ganha teste.
- Commits em português, mensagem curta dizendo o porquê.

## Comandos

```bash
npm test          # vitest; precisa de Postgres em TEST_DATABASE_URL (default postgres://opus:opus@localhost:5432/opus_agents_test)
npm run typecheck
npm run seed -- navalha-demo   # cria/atualiza um cliente a partir de tenants/<slug>.json
npm run chat      # conversa pelo terminal com o modelo real (precisa ANTHROPIC_API_KEY)
npm run dev
```

## Estado e próximos passos

Ver `docs/estado-e-roadmap.md`. Decisões de negócio e regras da Meta em `docs/decisoes.md`.
