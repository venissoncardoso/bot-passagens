# Radar de Passagens ✈️

Monitor de tarifas aéreas em Node.js com alertas no Telegram, histórico local e controle do consumo de API.

O projeto resolve uma tarefa concreta: acompanhar preços em um intervalo de datas sem pesquisar manualmente todos os dias. Um calendário identifica as datas mais baratas; somente algumas passam por uma busca detalhada antes do envio do alerta.

## Funcionalidades

- Viagens de ida para um adulto, com preços em reais.
- Vários aeroportos de destino e intervalo configurável.
- Alertas de novas ofertas e quedas de preço pelo Telegram.
- Link para pesquisar a mesma rota e data no Google Flights.
- Histórico de calendários e cotações em JSON Lines.
- Orçamento persistente de chamadas, reservado antes de cada tentativa.
- Exclusão mútua por processo para evitar monitores simultâneos.
- Demonstração sem credenciais e diagnóstico sem consumo de API.

## Demonstração sem conta ou chave

Requer Node.js 22.9 ou superior. Não há pacotes externos para instalar.

```sh
npm run demo
npm test
```

Exemplo fictício da mensagem:

```text
Passagem só de ida: AJU → GRU
R$ 749.90 por adulto (total cotado)
Saída: 2026-12-01 10:00:00
Chegada: 2026-12-01 12:45:00
Companhia: EXEMPLO | Escalas: 0
Consultar voos no Google Flights (mesma rota e data):
https://www.google.com/travel/flights?...
```

## Executar com dados reais

1. Copie .env.example para .env, sem sobrescrever um arquivo já configurado.
2. Preencha SERPAPI_API_KEY, TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID.
3. Edite config.json com aeroportos, datas e preferências.
4. Execute o diagnóstico e uma busca antes de iniciar o monitor.

```sh
npm run doctor
npm start -- --once
npm start
```

No PowerShell, para criar o arquivo somente se ele não existir:

```powershell
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

Crie a chave em [SerpApi](https://serpapi.com/manage-api-key). Crie o bot pelo [BotFather](https://t.me/BotFather), envie /start ao seu bot e obtenha o ID numérico da conversa com [getUpdates](https://core.telegram.org/bots/api#getupdates).

O processo precisa permanecer aberto, com o computador ligado e conectado. Ctrl+C encerra o monitor. Reiniciar dispara um ciclo imediato.

## Configuração

| Campo | Finalidade |
| --- | --- |
| origin | Aeroporto de origem, código IATA |
| destinations | Aeroportos de destino |
| startDate / endDate | Intervalo inclusivo no formato YYYY-MM-DD |
| timezone | Fuso para descartar dias passados |
| adults | Nesta versão, deve ser 1 |
| maxPrice | null aceita qualquer preço; número positivo define o teto |
| intervalMinutes | Intervalo entre ciclos, padrão local de 720 minutos |
| maxDetailsPerCycle | Quantidade máxima de combinações confirmadas, padrão 3 |
| requestBudget | Limite total de tentativas locais, padrão 240 |

A configuração incluída acompanha AJU → GRU, CGH e VCP até 08/12/2026. Atualize as datas quando esse período terminar. Viracopos fica em Campinas: o transporte até São Paulo não está incluído.

## Como funciona

```mermaid
flowchart LR
  A[Configuração e datas] --> B[Calendário por aeroporto]
  B --> C[Menores preços elegíveis]
  C --> D[Busca detalhada limitada]
  D --> E[Validação e histórico]
  E --> F[Oferta nova ou redução]
  F --> G[Telegram com link]
  H[Orçamento persistente] --> B
  H --> D
```

O calendário reduz chamadas, mas não garante cobertura completa. A prioridade pelos menores preços pode deixar outras datas sem confirmação. O link abre uma pesquisa, não uma reserva nem uma garantia de obter aquela tarifa.

## Comandos

| Comando | Comportamento |
| --- | --- |
| npm run demo | Exemplo fictício, sem rede ou mensagens |
| npm run doctor | Verifica configuração e contador local sem revelar chaves |
| npm test | Testes locais, sem serviços externos |
| npm start -- --once | Um ciclo real; pode consumir API e enviar alertas |
| npm start | Monitor contínuo |
| npm run test:alert | Até uma mensagem real de qualquer preço; até quatro chamadas |

Pare o monitor antes de testar o alerta. O modo test:alert não altera o estado dos alertas normais. A aceitação pelo Telegram confirma o recebimento da requisição pelo serviço, não a leitura no celular.

## Persistência e recuperação

- data/calendar.jsonl: respostas de preços por data e destino.
- data/history.jsonl: ofertas detalhadas normalizadas.
- data/alerts.json: menor preço enviado para cada itinerário.
- data/usage.json: tentativas consumidas por este projeto.
- data/monitor.lock: PID e horário da execução ativa.

As gravações de estado usam arquivo temporário e renomeação. A trava é criada de forma exclusiva. Quando um PID anterior comprovadamente não existe, a trava pode ser recuperada automaticamente. Travas antigas vazias ou processos sem permissão de inspeção exigem verificação manual. Reutilização de PID pode exigir intervenção, de forma conservadora.

O contador local não reinicia mensalmente e não inclui consultas anteriores à sua implantação ou feitas por outros programas. Tentativas com erro também contam. Confira a cota real no painel do provedor e ajuste o orçamento disponível. Nunca remova a trava enquanto houver um monitor ativo.

## Qualidade e decisões técnicas

JavaScript com módulos ES e APIs nativas de Node.js: fetch, AbortSignal, filesystem e node:test. A aplicação separa regras de domínio, seleção de candidatos, comunicação externa, trava e orquestração da CLI.

O workflow GitHub Actions executa testes e demonstração em Linux e Windows com Node.js 22 e 24. Ele não usa credenciais nem chama os serviços externos. O workflow só será executado depois que o repositório for publicado no GitHub.

## Limitações conhecidas

- Apenas ida, um adulto e moeda BRL.
- Preços dependem da cobertura e disponibilidade do provedor; bagagens podem ter custo adicional.
- Há possibilidade de alerta duplicado se o processo cair entre envio e gravação.
- Histórico em arquivos locais, sem rotação, banco de dados ou painel web.
- Falhas são tentadas no próximo ciclo; não há fila durável de mensagens.
- O horário de partida é interpretado como UTC−03 para esta rota brasileira.
- O projeto não realiza compras ou reservas.

## Credenciais

.env, data e configurações do editor ficam fora do Git. Não publique tokens, números pessoais, respostas reais das APIs ou capturas de telas com credenciais. Utilize somente .env.example, com valores vazios, para documentar a configuração.

## Referências

- [Google Flights via SerpApi](https://serpapi.com/google-flights-api)
- [Calendário de preços](https://serpapi.com/google-flights-calendar-api)
- [Telegram Bot API](https://core.telegram.org/bots/api)

## Painel local

Execute `npm run dashboard` e abra http://127.0.0.1:3210. O painel mostra histórico, menor preço diário, filtros por destino/data/preço, contador de API e presença do processo. Para apresentar sem dados pessoais, use `npm run dashboard:demo` (mesma porta; encerre o outro painel antes). Dados fictícios são identificados. O painel é somente leitura, não exige .env, não consome API e pode rodar junto do monitor. Clique em Atualizar dados para reler os arquivos. A tabela mostra até 100 registros; o gráfico considera as últimas 5.000 cotações válidas. Processo presente não garante que a última consulta foi bem-sucedida. O servidor aceita somente conexões em 127.0.0.1 e não oferece acesso remoto ou autenticação.

## Resultado dos ciclos e falhas de alerta

O monitor grava `data/runtime.json` com fase atual, resultado do ?ltimo ciclo, consultas com erro, falhas de envio ou persist?ncia de alertas, alertas conclu?dos e pr?xima execu??o prevista. O painel mostra esses dados depois de Atualizar dados. Sem processo confirmado, n?o exibe uma pr?xima execu??o antiga. Vers?es anteriores ? grava??o de status aparecem sem resultado registrado at? a primeira execu??o da nova vers?o.

`--once` retorna c?digo 1 se consultas ou alertas falharem. O estado de deduplica??o em mem?ria s? avan?a depois da grava??o bem sucedida. Se o Telegram aceitar a mensagem e o disco falhar, a oferta poder? gerar uma repeti??o quando reaparecer. O contador de alertas conclu?dos exige envio aceito e grava??o; n?o comprova leitura nem entrega no celular. Falhas fatais ao salvar o pr?prio status podem deixar o painel com dados antigos.

## Opera??o local pelo painel

A se??o Configurar busca local permite editar origem, at? dez destinos separados por v?rgula, datas, teto de pre?o opcional, intervalo, confirma??es e or?amento. Pare o monitor cont?nuo com Ctrl+C antes de salvar ou executar a busca manual. O monitor l? a configura??o ao iniciar; reinicie-o ap?s salvar. Buscar agora executa um ciclo com a configura??o salva, consome cota e pode enviar alertas; Atualizar dados s? rel? o hist?rico. O painel exibe a estimativa m?xima de consultas e solicita confirma??o antes da busca real. A execu??o manual continua no processo filho se a p?gina for fechada; n?o encerre o servidor durante a busca. A p?gina consulta o resultado a cada dois segundos enquanto aguarda.

A API de escrita exige origem local, JSON e token ef?mero do painel. O modo demo n?o permite altera??es ou consultas reais. As credenciais continuam exclusivamente no .env e n?o s?o expostas pela API. A vers?o local deve permanecer em 127.0.0.1; uma implanta??o na AWS ainda precisa de autentica??o, HTTPS, persist?ncia e gerenciamento dos processos. Nenhum recurso AWS foi criado.

## Sele??o de cidades e aeroportos

No formul?rio, digite cidade, nome do aeroporto ou sigla IATA. As sugest?es mostram cidade, aeroporto, c?digo e pa?s. A origem aceita um aeroporto; os destinos s?o adicionados individualmente e podem ser removidos pelas etiquetas. Cidades amb?guas exigem escolher o aeroporto. A configura??o salva continua usando c?digos IATA, preservando compatibilidade com o bot. A busca ? local, ignora acentos e n?o consome API. O cat?logo inclui 4.571 aeroportos m?dios e grandes; a presen?a no cat?logo n?o garante oferta de voos. Fonte e condi??es est?o em web/AIRPORTS-SOURCE.md.

## Grupos de aeroportos no destino

O destino oferece grupos expl?citos: SAO (GRU, CGH, VCP) e RIO (GIG, SDU). Selecionar um grupo substitui os aeroportos individuais j? selecionados que ele cont?m, sem duplicar consultas. A etiqueta mostra os membros; VCP ? identificado como Campinas. A sele??o visual fica em destinationSelection; destinations armazena os aeroportos reais usados pela API. O or?amento considera a lista expandida. N?o agrupamos automaticamente por dist?ncia, pois proximidade n?o garante equival?ncia de acesso. Nesta vers?o a origem continua sendo um aeroporto individual.
