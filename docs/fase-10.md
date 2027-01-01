# Fase 10 — Consumo e previsão de cotas

Abra **Configurações avançadas do monitor → Consumo e previsão de cotas** no painel administrativo. O relatório é calculado localmente em `/api/control` e não dispara consultas a provedores. A simulação não altera o monitor, a agenda ou os limites.

## Como interpretar o painel

- **Saldo operacional** considera o limite local e, quando conhecido, o saldo do provedor descontado do uso posterior à sincronização. A FlightPowers mantém a reserva de cinco consultas. O saldo da SearchApi é local. Uso da mesma conta em outros ambientes pode alterar o saldo real.
- **Tentativas por viagem** divide cada chamada entre as viagens atendidas. Uma ida compartilhada entre duas viagens atribui 0,5 a cada uma. Se só uma delas pesquisar a volta, ela recebe a tentativa adicional inteira.
- **Consultas evitadas** somam reutilizações de cache, agrupamento e confirmação compartilhada de volta. O percentual usa como denominador as tentativas mais as reutilizações. É uma estimativa do trabalho evitado e não um extrato de cobrança.
- **Ofertas por tentativa** divide as ofertas que passam pelos filtros, deduplicadas por ciclo, pelo número de tentativas. Consultas ao calendário, repetições de rede e buscas sem resultados também entram no denominador. Compare provedores com rotas, filtros e quantidades de amostras semelhantes. A métrica pode superar um.
- **Falhas** são os erros de consulta reportados pelo ciclo. Elas não representam falhas de entrega de mensagens.

## Projeção e simulação

O painel calcula a média por provedor com até sete dias completos no fuso configurado. Exclui o primeiro dia de coleta, que pode ser parcial, e o dia atual. Exige três dias completos e algum consumo no intervalo. Dias sem registros entram como zero, inclusive em caso de monitor desligado. Pausas longas e uso esporádico de reservas podem superestimar a cobertura.

A cobertura divide o saldo operacional pela média diária simulada e arredonda para baixo. Para prever a necessidade até a renovação, o cálculo desconta as tentativas já feitas hoje da demanda de hoje e soma os dias restantes antes da nova janela. O consumo total projetado é arredondado para cima. Por exemplo, com 21 tentativas disponíveis, média de quatro por dia, duas já feitas hoje e cinco dias até a renovação, a demanda é de 18. A projeção deixa três tentativas livres. Com aumento de 50%, faltariam sete.

Os cenários de −25%, ritmo atual, +25%, +50% e dobro pressupõem variação proporcional do volume. A agenda adaptativa, a proximidade da viagem e os limites de cada conta podem mudar essa relação. A sugestão de aumento compara somente esses cenários. Uma sincronização com falha, um saldo remoto com 48 horas ou mais ou um prazo vencido impedem a projeção correspondente. Sem data de renovação conhecida, o painel estima apenas cobertura. O limite local da FlightPowers continua manual.

## Dados e privacidade

O arquivo `data/consumption.json` armazena agregados diários por provedor e identificadores de viagem transformados em hashes. Não armazena nomes, chaves, destinatários ou respostas de API. Os nomes exibidos vêm da configuração administrativa atual. A janela de 30 dias é aplicada na leitura do relatório e na gravação atômica sob a trava de ciclo.

A coleta começa após a implantação. Não há reconstrução de dados anteriores. Inclui o monitor, buscas avulsas e rápidas que passam pela CLI. Exclui testes de alerta, piloto independente, consulta de conta e uso externo. Se um ciclo for interrompido antes da consolidação ou se o arquivo estiver ilegível, as cotas permanecem protegidas por seus próprios contadores. Nesse caso, confira os registros de execução antes de interpretar as tendências.
