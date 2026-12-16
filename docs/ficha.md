# Ficha do cliente (contrato)

A ficha é o único lugar onde um cliente da secretária é configurado. O formato está em `src/tenant-upsert.ts` (`tenantFileSchema`); este arquivo explica cada campo para quem preenche e para quem monta formulário.

Dois jeitos de gravar a mesma ficha:
- **Arquivo** `tenants/<slug>.json` + slug em `SEED_TENANTS` (aplicado a cada deploy). Bom para a demo.
- **API** (o formulário do /interno usa):
  - `GET /admin/ficha/schema` devolve o JSON Schema da ficha (para montar e validar o formulário).
  - `GET /admin/fichas/:slug` devolve a ficha atual (para editar). O que sai do GET volta igual no PUT.
  - `PUT /admin/fichas/:slug` cria ou atualiza. `400` traz `issues: [{campo, erro}]`; `409` = número de WhatsApp já usado.
  - Todas com `Authorization: Bearer <ADMIN_TOKEN>`. Chamar do servidor (rota de API do Next), nunca do navegador.
  - **Cliente gravado pela API não pode estar em `SEED_TENANTS`**, senão o próximo deploy sobrescreve com o arquivo.

## Campos

| Campo | Obrigatório | O que é |
| --- | --- | --- |
| `slug` | sim | Identificador: minúsculas, números e hífen. Não muda depois. |
| `name` | sim | Nome do negócio como o cliente final conhece. |
| `agent_name` | não (`Stella`) | Nome da secretária. Padrão da Opus: Stella em todos os clientes; não mudar sem decisão do Davi. |
| `timezone` | não (`America/Sao_Paulo`) | Fuso do negócio. |
| `business_hours` | sim | `{"1": [["09:00","12:00"],["13:00","18:00"]], ...}`. 1 = segunda ... 7 = domingo. Lista vazia = fechado. |
| `services` | sim se `scheduling` | `[{name, duration_min, price_cents}]`. `price_cents: null` = "sob consulta". Sem agenda, vira só tabela de preço. |
| `professionals` | sim se `scheduling` | Nomes. Agenda é por profissional. |
| `slot_step_min` / `min_notice_min` / `booking_horizon_days` | não (30 / 60 / 30) | Grade dos horários, antecedência mínima, até quantos dias à frente. |
| `handoff_timeout_min` | não (120) | Depois de quanto tempo sem humano a conversa volta para o bot. |
| `knowledge_base` | não | Fatos do negócio em frases curtas: endereço, pagamento, políticas, FAQ. O bot só afirma o que está aqui. |
| `owner_whatsapp` | não | WhatsApp de quem atende quando o bot transfere (só dígitos, com 55 e DDD). |
| `channel` | não (`meta`) | `twilio` ou `meta`. |
| `twilio_from` | se `channel = twilio` | Número remetente no Twilio, só dígitos com DDI. |
| `whatsapp_phone_number_id` | se `channel = meta` | Phone Number ID da Cloud API. |
| `niche` | não (`outro`) | Rótulo livre (barbearia, clinica, estetica...). Relatórios e formulário; não muda comportamento sozinho. |
| `tone` | não | Como falar: "formal, trata por senhor/senhora, sem emoji". Vazio = cordial e direto, até 1 emoji. |
| `booking_fields` | não | O que perguntar antes de agendar: `["convenio", "data de nascimento"]`. Vai gravado em `appointment.details`. |
| `handoff_topics` | não | Assuntos que vão direto para humano, além dos fixos (pedido, reclamação, pagamento, negociação, desconhecido). |
| `extra_rules` | não | Exceções do negócio ("não fazemos orçamento por foto"). Não é lugar de FAQ. |
| `scheduling` | não (`true`) | `false` = negócio sem agenda: tira dúvidas, qualifica e transfere. |
| `health` | não (`false`) | `true` na área da saúde: liga regra fixa de não tratar sintoma/diagnóstico e de urgência (SAMU 192). |
| `followup` | não (cadência padrão) | Follow-up quando o cliente para de responder. `enabled` (padrão `true`); `in_window_min` (padrão `[10, 60, 240, 1320]`, minutos depois da nossa última mensagem; a Stella escreve com o contexto da conversa, só dentro da janela de 24 h); `quiet_hours` (padrão `["21:00","08:00"]`, nada sai nesse intervalo); `templates` (padrão `[]`): passos fora da janela, cada um `{after_hours, template, preview}`, onde `template` é o ContentSid `HX...` no Twilio (ou o nome do modelo na Meta), aprovado como marketing, com `{{1}}` = primeiro nome, e `preview` é o texto do modelo. Para quando o cliente responde, agenda, vira cliente, diz que não tem interesse ou vai para humano. |
| `booking_url` | não | Link onde o cliente final marca horário sozinho (https). Com `scheduling: false`, a Stella envia este link quando o cliente quer marcar, e nunca diz que reservou. Cliente do iBarber: `https://<front do iBarber>/agendar/<slug da empresa>`. |
| `ibarber_company_id` | não | `companies.id` da empresa no iBarber. Liga a tela **Atendimento IA** do iBarber a este cliente (relatório, conversas, resposta do dono e chat do dono com a Stella). Exige `scheduling: false` (a agenda é a do iBarber). |
| `handoff_template` | não | Modelo aprovado para avisar o dono (`owner_whatsapp`) fora da janela de 24 h: ContentSid `HX...` no Twilio, nome do modelo na Meta. `{{1}}` = cliente (nome e número), `{{2}}` = motivo. Sem ele: na Meta vale `WA_HANDOFF_TEMPLATE`; no Twilio vai texto simples, que só chega se o dono falou com o número da Stella nas últimas 24 h. |

## Validar antes de entregar

`/simulador` > **Roteiro de validação**: cole as perguntas reais do cliente (uma por linha, linha em branco separa conversas) e algumas pegadinhas (preço inexistente, horário fechado, assunto fora do negócio, pedido de humano). Erro de resposta se corrige na ficha, não no código.

## iBarber

- `POST /admin/fichas/:slug/importar-ibarber` (Bearer `ADMIN_TOKEN`) copia serviços (preço, duração) e equipe do iBarber para a ficha. Rodar depois de cadastrar e sempre que a barbearia mudar preço. A conversa com o cliente usa a ficha, então não depende do iBarber estar no ar.
- `/v1/ibarber/empresas/:empresa/...` (Bearer `IBARBER_V1_KEY`) é o que o backend do iBarber chama: `GET` (resumo), `GET relatorio?de&ate`, `GET conversas?status`, `GET conversas/:id/mensagens`, `POST conversas/:id/responder {texto}`, `POST conversas/:id/devolver`, `GET chat`, `POST chat {texto}`. Tudo filtrado pela empresa.
- Envs: `IBARBER_V1_KEY` (o iBarber chamando a Stella), `IBARBER_API_URL` + `IBARBER_API_KEY` (a Stella lendo agenda, faturamento e serviços do iBarber no chat do dono).
