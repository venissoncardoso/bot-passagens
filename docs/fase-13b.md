# Fase 13B — Agenda adaptativa e previsão de cotas

O monitor econômico avalia a cota do provedor principal no começo de cada ciclo programado. Em modo automático, a referência é a SerpAPI. Com FlightPowers selecionada diretamente, vale o saldo operacional após a reserva. A SearchApi permanece fora da projeção e segue as [regras de emergência](fase-13a.md).

## Quando uma viagem pode esperar

O Radar usa a média de três a sete dias completos, incluindo dias sem registros como zero. Descarta o primeiro dia parcial e o dia atual. Desconta o que já gastou hoje da demanda prevista para hoje. O cálculo vai até a véspera da renovação, no fuso configurado.

| Demanda prevista em relação ao saldo operacional | Aumento do intervalo para partidas a mais de 30 dias |
|---|---|
| Até 100% | Nenhum |
| Acima de 100% e até 125% | 25% |
| Acima de 125% | 50% |

O intervalo máximo é de 96 horas. Uma viagem com intervalo normal de 24 horas passa para 30 ou 36 horas conforme o risco. A primeira consulta de uma rota continua elegível imediatamente. Partidas em até 30 dias mantêm o intervalo normal. O ajuste não aumenta a frequência acima da agenda original nem modifica os limites diários.

Sem dados suficientes, com saldo indisponível ou zerado, com bloqueio, sem renovação futura ou com leitura de cota de 48 horas ou mais, o monitor mantém os intervalos originais e os controles de orçamento. Consultas manuais não usam esse ajuste.

## Como interpretar o painel

- O primeiro dia de insuficiência é aquele em que a demanda estimada ultrapassa o saldo. É uma projeção de ritmo constante. O uso de outras aplicações, interrupções e mudanças no conjunto de viagens podem alterar o resultado.
- A simulação altera apenas a previsão exibida. O aviso de intervalo mostra o ajuste calculado com o ritmo observado. A economia real depende da quantidade de viagens distantes e precisa ser medida após a implantação.
- A taxa de economia divide as chamadas evitadas pela soma das tentativas e chamadas evitadas. O painel distingue respostas reutilizadas do cache e consultas compartilhadas entre viagens, inclusive confirmações de volta. Registros antigos mantêm o total sem atribuição retroativa.
- Para verificar a operação, comparar os indicadores após sete dias completos com a semana anterior, conferindo também a quantidade de viagens ativas e as falhas. A ausência de registros pode representar uma interrupção da coleta.
