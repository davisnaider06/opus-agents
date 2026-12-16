---
name: novo-cliente
description: Cadastra ou atualiza um cliente (barbearia, clínica etc.) na secretária do WhatsApp a partir das informações do negócio. Use quando o Davi trouxer um cliente novo, mudar horário, serviço, preço, profissional ou a base de conhecimento.
---

# Novo cliente

Cada cliente é um arquivo `tenants/<slug>.json`. Partir de `tenants/_modelo.json` (ficha em branco). O formato está em `src/tenant-upsert.ts` (`tenantFileSchema`) e o exemplo preenchido é `tenants/navalha-demo.json`.

## Coletar com o Davi (perguntar o que faltar, não inventar)

- Nome do negócio e nome da secretária (sempre Stella, padrão da Opus).
- Endereço, como chegar, estacionamento.
- Horário por dia da semana (chave 1 = segunda ... 7 = domingo; lista vazia = fechado; pode ter mais de uma janela no dia, ex. almoço).
- Serviços com duração em minutos e preço (ou `null` se for sob consulta).
- Profissionais.
- Regras: pagamento, atraso, cancelamento, idade mínima, o que não fazem.
- Antecedência mínima para agendar e até quantos dias à frente.
- Em quanto tempo a conversa volta para o bot se o humano não responder.
- `owner_whatsapp`: WhatsApp de quem atende quando o bot transfere (55 + DDD + número, só dígitos). Recebe o aviso com o link do `/painel`.
- `whatsapp_phone_number_id`: Phone Number ID do número do cliente (WhatsApp Manager > Números de telefone, ou Etapa 1 do app opus-secretaria).

## Escrever a base de conhecimento

- Só fatos que o cliente confirmou. O agente responde apenas com o que está aqui; o que faltar ele transfere para humano.
- Frases curtas, uma informação por linha. Sem marketing.
- Não repetir horário e serviços (já entram no prompt pelos campos estruturados).

## Aplicar e conferir

1. Criar `tenants/<slug>.json` (slug em minúsculas com hífen).
2. Produção (Render free não tem Shell): commitar a ficha e acrescentar o slug em `SEED_TENANTS` (separado por vírgula). O start aplica todas as fichas da lista. O token é o `WA_ACCESS_TOKEN` da env, igual para todos.
3. `npm run chat -- <slug>` e rodar os cenários da skill `testar-agente`.
4. Serviço ou profissional removido do arquivo fica inativo, não é apagado (agendamentos antigos apontam para ele).

Caminho atual (sem Tech Provider): número novo só para o agente, cadastrado na conta WhatsApp da Opus e no app opus-secretaria. Embedded Signup com o número do próprio cliente fica para depois (ver `docs/decisoes.md`).
