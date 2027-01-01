# Fase 14 — Nota de oportunidade e avaliação das recomendações

## Como ler a nota

O Radar compara o preço total com a mediana dos menores preços diários para a mesma viagem, origem, destino, datas de ida e volta, número de adultos e classe. Mantém os [critérios da Fase 12](fase-12.md), incluindo o mínimo de três dias anteriores nos últimos 30 e pelo menos uma observação nos três dias anteriores. Sem esse histórico, a tarifa fica sem nota.

A fórmula é `50 + 150 × (1 − preço / mediana)`, arredondada ao inteiro mais próximo e limitada ao intervalo de 0 a 100.

| Preço com mediana de R$ 1.000 | Nota |
|---|---|
| R$ 800 | 80 |
| R$ 1.000 | 50 |
| R$ 1.200 | 20 |

A nota representa a diferença relativa para o histórico. Não estima probabilidade de queda nem disponibilidade de assentos. A meta pessoal continua tendo prioridade na decisão. Uma oferta cara em relação ao histórico pode atingir a meta e receber a sugestão de compra.

O Telegram inclui a nota nos alertas já elegíveis. No painel, **Maior oportunidade** ordena por nota decrescente e desempata pelo menor preço. As cotações sem nota ficam no fim. A nota exibida usa o histórico disponível no painel e pode mudar se o histórico for reduzido ou os filtros mudarem.

## Como avaliar as decisões

O monitor grava `decision` e `opportunityScore` junto à cotação sempre que há uma recomendação. A avaliação usa a decisão registrada, inclusive quando o Telegram não enviou uma mensagem. O histórico antigo pode compor a referência de preço, mas não recebe decisões retroativas.

1. O painel considera os registros comparáveis da seleção e os filtros vigentes. Para cada combinação de viagem e dia local, escolhe a menor tarifa com decisão registrada. Em empate, preserva a primeira observação. Se a decisão for **Acompanhar**, não há previsão direcional a avaliar.
2. A partir do horário dessa observação, calcula três janelas independentes. Elas começam em 24, 48 e 72 horas e terminam antes de 30, 54 e 78 horas, respectivamente. Uma janela só entra no resultado depois de fechar. Usa-se o menor preço comparável observado no intervalo.
3. A alta favorece **Considerar compra**. A queda favorece **Aguardar**. O percentual divide os resultados favoráveis pelos casos com variação em centavos. Empates, janelas pendentes e falta de cotações aparecem separadamente.

O painel mede a direção das variações observadas, não a economia efetiva de quem comprou. Dias sem consultas e viagens com intervalos mais longos podem reduzir a cobertura. Considere o tamanho da amostra antes de interpretar o percentual. O monitor não aumenta a frequência de busca para preencher lacunas.
