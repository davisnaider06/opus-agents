# Decisões e regras externas

Fatos verificados em dezembro de 2026. Conferir de novo antes de decisões caras.

## Negócio

- Modelo de venda pensado pelo Davi: setup de R$ 3.000 + mensalidade por cliente.
- Custo variável estimado por cliente: cerca de R$ 17/mês (pequeno, 150 conversas) a R$ 140/mês (médio, 500 conversas). Cerca de 85% disso é WhatsApp; o modelo é minoria. A margem depende de o bot mandar poucas mensagens por conversa.
- Restrição atual: gasto zero além do teste (único gasto: US$ 5 de crédito na Anthropic).
- Desenho completo do MVP: https://claude.ai/artifact/UaF5xomnRQjCmzae4DSmoW
- Guia de configuração por cliente (10 passos) e trilha de estudo: https://claude.ai/artifact/Bx7qYGps326ZarJXYgd3Ra

## WhatsApp (Meta)

- API oficial (Cloud API) direto, sem BSP. Não oficial (Evolution, Z-API, Baileys) viola os termos e pode banir o número do cliente.
- Preço Brasil desde 01/10/2026: mensagem de serviço (resposta dentro da janela de 24 h) R$ 0,035 após 1.000 grátis/mês por número; utility R$ 0,035; marketing R$ 0,3217.
- Desde 15/01/2026 a Meta proíbe IA como funcionalidade principal (assistente genérico). IA a serviço do negócio pode, com caminho claro para humano. Por isso o prompt recusa assunto fora do negócio e existe `transferir_humano`.
- Número recomendado: do cliente, via Embedded Signup v4, com a Opus como Tech Provider (exige verificação da empresa e App Review). Ainda não decidido pelo Davi.
- Coexistência (app WhatsApp Business + API no mesmo número) existe; mensagens enviadas pelo app chegam no webhook `smb_message_echoes`. Ainda não tratado no código.
- Graph API usada: v26.0. Typing indicator dura até a resposta ou 25 s.
- O site opusnex.com.br precisa de política de privacidade, CNPJ e e-mail real antes do App Review.

## Modelo

- Haiku 5.5: US$ 0,10 entrada / 0,50 saída por milhão de tokens (até 100K tokens de prompt). Leitura de cache 0,1x.
- Thinking adaptativo é padrão no Haiku 5.5 e não pode ser desligado com `budget_tokens`; controlar com `output_config.effort`.
- `tool_choice` forçado não é usado; o prompt orienta o uso das ferramentas.
- Desde 07/12/2026 a API da Anthropic não dá crédito grátis; compra mínima US$ 5.
