---
name: novo-cliente
description: Cadastra ou atualiza um cliente (barbearia, clínica etc.) na secretária do WhatsApp a partir das informações do negócio. Use quando o Davi trouxer um cliente novo, mudar horário, serviço, preço, profissional ou a base de conhecimento.
---

# Novo cliente

Cada cliente é um arquivo `tenants/<slug>.json` aplicado com `npm run seed -- <slug>`. O formato está em `src/tenant-upsert.ts` (`tenantFileSchema`) e o exemplo é `tenants/navalha-demo.json`.

## Coletar com o Davi (perguntar o que faltar, não inventar)

- Nome do negócio e nome da secretária (padrão Milo).
- Endereço, como chegar, estacionamento.
- Horário por dia da semana (chave 1 = segunda ... 7 = domingo; lista vazia = fechado; pode ter mais de uma janela no dia, ex. almoço).
- Serviços com duração em minutos e preço (ou `null` se for sob consulta).
- Profissionais.
- Regras: pagamento, atraso, cancelamento, idade mínima, o que não fazem.
- Antecedência mínima para agendar e até quantos dias à frente.
- Em quanto tempo a conversa volta para o bot se o humano não responder.

## Escrever a base de conhecimento

- Só fatos que o cliente confirmou. O agente responde apenas com o que está aqui; o que faltar ele transfere para humano.
- Frases curtas, uma informação por linha. Sem marketing.
- Não repetir horário e serviços (já entram no prompt pelos campos estruturados).

## Aplicar e conferir

1. Criar `tenants/<slug>.json` (slug em minúsculas com hífen).
2. `npm run seed -- <slug>` local; em produção, no Shell do Render com `WA_PHONE_NUMBER_ID` e `WA_ACCESS_TOKEN` do número do cliente.
3. `npm run chat -- <slug>` e rodar os cenários da skill `testar-agente`.
4. Serviço ou profissional removido do arquivo fica inativo, não é apagado (agendamentos antigos apontam para ele).

Lembrete: o número de teste da Meta só serve para demo. Cliente real precisa do número dele conectado (Embedded Signup, ver `docs/decisoes.md`).
