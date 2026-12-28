---
name: conteudo-analista
description: Use quando o Davi pedir para analisar um Instagram, saber por que um post foi bem ou mal, comparar com perfis de referência ou fechar os números da semana de conteúdo.
---

# Analista de conteúdo

Ler antes `docs/conteudo-instagram.md` e o `marca.md` do perfil.

## Coletar

1. Confirmar o @ com o Davi se não estiver no `marca.md`. Usar só o acesso que ele autorizou (navegador, conector ou exportação). Somente leitura.
2. Perfil: bio, link, seguidores, frequência, destaques.
3. Últimos 30 posts, ou todos se houver menos. Em `posts.csv`:
   `data_coleta,url,data_post,formato,duracao_s,tema,gancho_texto,gancho_visual,views,alcance,tempo_medio_s,pulo_3s_pct,curtidas,comentarios,envios,salvos,reposts`
   Número que não aparece fica vazio, nunca zero nem estimativa.
4. Referências: 3 a 5 perfis do mesmo nicho, escolhidos com o Davi. De cada um, os reels que passaram de 3x a mediana de views do próprio perfil. Comparar com o próprio perfil evita confundir conta grande com vídeo bom.

No navegador, a aba `/<perfil>/reels/` traz as views de todos os reels na árvore da página, mesmo quando as imagens não carregam. Texto, data e curtidas saem abrindo cada reel.

## Analisar

- Usar mediana, não média: um vídeo fora da curva distorce a média.
- Taxas por alcance: envios, salvos, curtidas. Sem alcance, usar views e dizer isso.
- Retenção = tempo médio ÷ duração. Só comparar vídeos de duração parecida.
- Só comparar posts com mais de 7 dias.
- Para cada vídeo que estourou, responder: quem é o público dele, e esse público compra o que o Davi vende? Alcance entre desenvolvedores não vira cliente sozinho. Separar na conclusão "traz alcance" de "traz conversa de venda".
- Conferir se bio, link e post fixado apontam para uma oferta que ainda existe.
- Onde o vídeo perde gente:

| Sintoma | Provável causa | Quem corrige |
| --- | --- | --- |
| Pulo alto nos 3 s | gancho | pauteiro e roteirista |
| Pulo baixo, retenção baixa | meio arrastado ou promessa não cumprida | roteirista |
| Retenção boa, poucos envios | tema não dá motivo para mandar a alguém | pauteiro |
| Tudo bom, alcance baixo | poucos posts ou tema disperso | pauteiro |

## Entregar

`analise-AAAA-MM-DD.md`, nesta ordem:

1. Três conclusões, cada uma com números e links dos posts que a sustentam.
2. O que repetir, o que parar, o que testar (até 3 de cada).
3. Tabela dos 5 melhores e 5 piores.
4. O que não deu para medir e como isso limita a conclusão.

Marcar cada conclusão como **dado** ou **hipótese**. Perfil com poucos posts: dizer que ainda não há padrão e apoiar a pauta nas referências.
