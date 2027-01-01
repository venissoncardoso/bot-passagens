# Fase 14B — Oportunidades e datas de partida

## Destaques do painel pessoal

Abra a seção de oportunidades acima das ofertas. O título mostra a melhor nota quando houver uma tarifa elegível. A seleção de viagem e o dia escolhido no calendário filtram as oportunidades e os aeroportos alternativos.

- O ranking mostra até três oportunidades com [nota de pelo menos 65](fase-14.md). Considera a menor cotação atual por viagem, aeroportos, datas, passageiros e classe. Em caso de empate na nota, prioriza a maior diferença em reais para a mediana e depois a partida mais próxima.
- O painel compara aeroportos já monitorados na mesma viagem. Mantém uma ponta do trajeto fixa, as mesmas datas, a classe e o número de passageiros. Compara a menor tarifa com a alternativa mais barata cotada em até uma hora de diferença. Exibe até três diferenças positivas em ordem decrescente.
- As duas listas excluem cotações com 12 horas ou mais no momento da atualização. Os links abrem a pesquisa do voo. Os preços podem envolver horários e escalas diferentes. A diferença não inclui deslocamentos terrestres nem custos extras de bagagem.

## Tarifa excepcional

O destaque aparece no painel e em mensagens já elegíveis do Telegram quando as quatro condições são atendidas.

1. Há pelo menos sete dias anteriores de observação na janela de 30 dias, incluindo uma coleta nos últimos três dias.
2. O preço está pelo menos 25% abaixo da mediana das mínimas diárias para as mesmas datas.
3. O preço é inferior a todas as mínimas anteriores dessa janela.
4. A diferença para a mediana é pelo menos duas vezes o desvio absoluto mediano dos preços. Essa condição reduz destaques em séries com forte oscilação.

Por exemplo, com mediana de R$ 1.000, mínima anterior de R$ 800 e desvio absoluto mediano de R$ 90, uma tarifa de R$ 750 atende aos critérios de preço. A indicação respeita a recomendação e a meta configurada. Não dispara mensagens adicionais.

## Dias da semana e meses

Em **Histórico de preços**, o Radar separa viagem, aeroportos, tipo de trecho, passageiros, classe e duração da estadia. Essa análise usa todas as datas da viagem selecionada, mesmo quando o calendário está filtrado em um dia.

Para cada partida, calcula a mediana dos menores valores de cada dia de consulta. Depois calcula a mediana desses valores por dia da semana da partida e por mês e ano. Cada data de partida tem o mesmo peso. O painel ordena os períodos do menor para o maior valor e informa o tamanho da amostra.

Cada período exige três datas distintas. A comparação semanal precisa de dois dias da semana elegíveis e a mensal de três meses elegíveis. Uma viagem com data fixa pode ter dezenas de consultas e ainda assim não permitir essa análise. A cobertura depende dos filtros e da retenção do histórico. O resultado descreve diferenças observadas e não comprova que um padrão sazonal vai se repetir em outro ano.
