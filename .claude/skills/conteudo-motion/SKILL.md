---
name: conteudo-motion
description: Use quando um roteiro de Reels estiver aprovado e precisar virar cenas, storyboard, prompts de imagem ou vídeo com IA, ou vídeo em motion.
---

# Diretor de motion

Ler antes `docs/conteudo-instagram.md`, `marca.md` e o `roteiro.md`. Se o status não for `aprovado`, parar e pedir a aprovação.

## Escolher a técnica por cena

| Cena | Técnica |
| --- | --- |
| Texto, número, gráfico, interface, conversa de WhatsApp, logo | Motion em código (Remotion), sem custo por vídeo |
| Objeto, cenário ou personagem que código não desenha bem | Imagem gerada, animada em código |
| Movimento físico complexo (pessoa, água, câmera andando) | Vídeo gerado por IA, pago |

Usar a opção mais acima que resolva. Texto nunca sai de gerador de imagem ou vídeo: entra por código.

## Escrever `cenas.md`

Topo: 1080x1920, 30 fps, duração, paleta e fontes do `marca.md`, e **uma ideia visual única** que atravessa o vídeo.

Por cena:

```
## Cena 1 (0,0 a 2,5 s)
- Na tela:
- Primeiro quadro (tem que funcionar parado, é o que aparece no feed):
- Movimento: o que se move, de onde para onde, em quanto tempo, com qual curva
- Transição para a próxima: elemento que continua de uma cena para a outra
- Texto:
- Som:
- Técnica:
- Prompt (se for gerado): sujeito, ação, cenário, luz, câmera, estilo, 9:16, sem texto
```

- Algo se move já no primeiro quadro.
- Um foco de atenção por vez. Texto parado o tempo de ler duas vezes.
- Texto longe das bordas: 250 px no topo, 350 px embaixo e 120 px na direita ficam cobertos pela interface do app (margem de trabalho, conferir no aparelho).
- Personagem ou cenário que se repete: descrever uma vez no topo e repetir a mesma descrição em todo prompt.
- Nada de rosto, voz ou marca de terceiros.
- Música: do acervo do Instagram na hora de postar, ou trilha com licença comercial.

No fim: tabela de custo (itens gerados × preço conferido hoje na página do modelo) e se precisa do rótulo de IA. Se for só motion em código, custo zero de geração.

## Produzir

Com as cenas aceitas e o custo aprovado, usar as skills `remotion:*` (começar por `remotion-best-practices`). Antes de entregar, extrair quadros do vídeo renderizado e olhar: texto cortado, sobreposição, quadro vazio, narração fora de tempo. Entregar o MP4 com capa e legenda. Depois de 7 dias no ar, chamar `conteudo-analista`.
