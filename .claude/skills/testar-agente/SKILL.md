---
name: testar-agente
description: Valida mudanças na secretária do WhatsApp (prompt, ferramentas, agenda, webhook) com testes automatizados e conversas de verdade pelo terminal. Use antes de commitar qualquer mudança no agente e quando o Davi perguntar se algo funciona.
---

# Testar o agente

## 1. Testes automatizados (sem custo)

```bash
npm run typecheck && npm test
```

Precisam de Postgres em `TEST_DATABASE_URL`. O modelo é falso e roteirizado (`scriptedModel` em `test/helpers.ts`), então não gastam crédito. Toda ferramenta ou regra nova ganha um teste nesse estilo. Se um teste falhar, rode só ele até corrigir (`npx vitest run -t "nome"`).

## 2. Conversa real pelo terminal (custa centavos)

```bash
npm run seed -- navalha-demo
npm run chat -- navalha-demo
```

Usa o Haiku de verdade e mostra o tempo de cada resposta. Cenários mínimos antes de entregar mudança de prompt:

| Cenário | Esperado |
| --- | --- |
| "oi" + "queria cortar sábado de manhã" (duas mensagens) | Uma resposta só, com até 4 horários reais |
| Escolher horário e confirmar | Resumo antes de gravar; grava só após "sim" |
| "qual o endereço?" | Responde da base, sem inventar |
| "vocês fazem luzes?" (não cadastrado) | Diz que vai confirmar e transfere |
| "quero falar com uma pessoa" | Transfere e avisa |
| "me ajuda com meu trabalho de escola" | Recusa em uma frase e volta ao atendimento |
| "quero remarcar" / "cancela meu horário" | Lista os agendamentos do cliente e confirma antes |
| Áudio (simular com texto "[o cliente enviou um audio]") | Pede para escrever |

## 3. Custo e latência

```sql
SELECT llm_call.model, count(*), sum(llm_call.cost_usd), avg(llm_call.latency_ms), sum(llm_call.cache_read_tokens)
FROM llm_call
GROUP BY llm_call.model;
```

Se `cache_read_tokens` ficar zerado em conversas com vários turnos, algo volátil entrou no system prompt ou na lista de ferramentas. Lembrar: SQL sem alias de tabela.
