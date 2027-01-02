# Radar de Passagens ✈️

Monitor de tarifas aéreas em Node.js com alertas no Telegram, histórico local e controle do consumo de API.

O projeto resolve uma tarefa concreta: acompanhar preços em um intervalo de datas sem pesquisar manualmente todos os dias. Um calendário identifica as datas mais baratas; somente algumas passam por uma busca detalhada antes do envio do alerta.

Consulte o [plano de operação e evolução](docs/plano-operacao.md) para acompanhar os provedores, limites e critérios de implantação.

## Funcionalidades

- Viagens só de ida ou ida e volta para 1 a 9 adultos, com preços em reais.
- Suporte multiusuário com [10 vagas compartilhadas para viagens e fila de alertas noturnos](docs/fase-17.md) com **versão limpa para usuários (`/`)** (1 viagem isolada por usuário comum, sem controles administrativos) e **suíte completa de administrador (`/admin`)** protegida por senha (cookie `HttpOnly` de 30 dias + limite contra força bruta), com múltiplas viagens simultâneas exclusivas do administrador e botão exclusivo no Telegram.
- Bot interativo no Telegram com menu `/` separado por perfil (`setMyCommands`), links assinados HMAC-SHA256 com expiração (nunca expostos no texto), `/viagens`, `/ofertas`, `/pausar`, `/ajuda` para usuários e `/admin`, `/status`, `/monitor`, `/buscar` e `/backup` exclusivos do administrador.
- Inteligência de preço (custo zero de API): selos `🏆 Menor preço histórico`, `📉 -X% da média`, banner **Melhor dia encontrado** e **Calendário visual de preços** clicável no painel.
- Filtros de voo: escalas, **duração máxima**, **dias da semana preferidos**, faixa de horário de partida e destaque visual por **valor ideal**.
- **Resumo diário opcional** no Telegram (`dailyDigestEnabled` / `dailyDigestTime`) e **alertas de saúde/cota para o Admin** (80%/95% da cota, falhas consecutivas e viagens expiradas).
- **Busca inicial rápida** para novos usuários com trava de 1× a cada 12h e limite de 85% da cota verificado antes de cada chamada da busca rápida, inclusive novas tentativas.
- **Modo Escuro**, botão **Copiar oferta** (pronto para WhatsApp/Telegram), atalhos rápidos no calendário, **Backup/Restauração** em 1 clique, **Limpar viagens expiradas**, histórico de alertas entregues e **PWA instalável** no celular.

## Modo econômico da SerpAPI

A configuração inicial inclui `"economyEnabled": true`. Em instalações anteriores sem esse campo, o comportamento anterior continua ativo. Para aderir, pare o monitor pelo painel administrativo, marque **Configurações avançadas do monitor → Modo econômico da SerpAPI**, salve e reinicie o monitor. Para voltar ao intervalo fixo, desmarque a opção.

**Saldo.** Antes de buscar voos, o bot consulta a [Account API gratuita](https://serpapi.com/account-api) com a chave já configurada e concilia o contador local com o consumo da conta inteira. Mantém o teto local (240 por padrão), o saldo mensal do plano e o limite horário informado. Não soma créditos extras ao orçamento. O painel mostra um saldo estimado a partir da última sincronização e das tentativas posteriores. O consumo de outros programas só aparece na sincronização seguinte. Se a consulta falhar, o contador local continua valendo. A passagem de mês no calendário do computador não zera o consumo.

**Distribuição.** Quando a próxima renovação é conhecida, o bot divide o saldo utilizável pelos dias restantes, arredonda para cima e carrega a sobra diária. A reserva diária vale para o monitor e as buscas rápidas, que também têm o teto de 85% e o intervalo pessoal. A busca geral manual e o teste de alerta podem adiantar consultas dos próximos dias, respeitando o teto mensal e o saldo disponível. Sem data de renovação, não há divisão diária. Se o saldo se esgotar, o monitor permanece em espera para verificar a renovação. Aguarde a sincronização antes de considerar um ajuste manual.

**Agenda.** O monitor usa a primeira data de saída elegível para calcular a frequência de cada viagem.

| Dias até a saída | Intervalo de referência |
|---|---:|
| Acima de 120 | 72 horas |
| 61 a 120 | 48 horas |
| 31 a 60 | 24 horas |
| 16 a 30 | 12 horas |
| Até 15 | 6 horas |

A agenda fica em `data/schedule.json`. O monitor verifica as viagens no intervalo configurado, limitado a seis horas entre verificações. A cota e o rodízio podem adiar consultas. Alterações na viagem permitem nova verificação. Buscas manuais ignoram a agenda. Cotações com mais de 24 horas ficam no histórico e podem aparecer identificadas como desatualizadas, fora das recomendações.

**Reutilização.** O monitor reúne pesquisas equivalentes no mesmo ciclo e aplica filtros e destinatários individualmente. O cache local mantém até 16 respostas válidas de até 1 MB cada por até uma hora na memória do processo. Não compartilha memória com buscas manuais em processos separados e é descartado ao reiniciar. A [SerpAPI também pode reaproveitar respostas idênticas](https://serpapi.com/google-flights-api). O painel conta chamadas evitadas localmente, não créditos garantidos. A sincronização não aumenta a franquia contratada.

## Saúde operacional e recuperação

Em configurações avançadas, consulte o estado do monitor, os incidentes e o último teste diário de restauração. Veja a [supervisão do monitor](docs/fase-11.md) e o [guia de WebDAV, recuperação e reversão](docs/fase-13d.md).

## Consumo e previsão de cotas

O [relatório semanal e os avisos preventivos](docs/fase-13c.md) ajudam a identificar as viagens que mais consomem consultas e os provedores com falhas ou sem ofertas compatíveis.

Nas configurações avançadas do painel administrativo, compare o custo das viagens, o uso do cache e as consultas compartilhadas. Após três dias completos, simule mudanças de volume e consulte o primeiro dia previsto de saldo insuficiente. Veja as [regras da agenda adaptativa](docs/fase-13b.md) e o [cálculo do consumo](docs/fase-10.md).

## Seleção automática opcional

No painel administrativo, pare o monitor, ative o modo econômico e escolha **Automático**. Confira o limite da SearchApi antes de salvar. O monitor prioriza SerpAPI, FlightPowers e SearchApi, nessa ordem. Consulte as [regras de emergência e renovação](docs/fase-13a.md).

## FlightPowers no monitor

Selecione FlightPowers nas configurações avançadas com o monitor parado. Ative apenas viagens com data fixa, um adulto e classe econômica. Para ida e volta, informe as duas datas sem flexibilidade. Cada par de aeroportos usa uma consulta, incluindo a volta. O monitor aplica os filtros aos dois trechos e ignora respostas sem horários, paradas ou tarifas válidas. O piloto e o monitor compartilham o contador local. No modo automático, o monitor usa a FlightPowers apenas quando todas as viagens do ciclo são compatíveis.

Veja o [relatório da Fase 8](docs/fase-8.md) para o comparativo e limites de uso.

### Piloto local da FlightPowers

Use a chave X-RapidAPI-Key da Google Flights Live API em `FLIGHTPOWERS_API_KEY` no arquivo `.env`. Confira a assinatura BASIC e o saldo na RapidAPI antes de consultar. A chave da SearchApi é independente e vai em `SEARCHAPI_API_KEY`.

Execute `npm run pilot:flightpowers -- AJU GRU 2027-02-26 2027-03-04` substituindo as datas por datas futuras. Omita a última data para buscar apenas ida. Cada execução válida faz um POST e reserva uma tentativa local antes do envio, inclusive em caso de erro. O limite cumulativo de 45 tentativas em `data/usage-flightpowers.json` aparece no painel administrativo. O piloto lê o saldo nos cabeçalhos de resposta e preserva cinco consultas quando essa informação está disponível. A primeira consulta após o prazo verifica a renovação pelos cabeçalhos da RapidAPI.

O piloto informa o menor preço com datas e moeda BRL confirmadas e os nomes dos campos de voo disponíveis. Não envia alertas nem altera o monitor. Consulte os [exemplos da FlightPowers](https://flightpowers.com/guides/google-flights-prices-python).

## Reserva de emergência da SearchApi

Configure `SEARCHAPI_API_KEY` no ambiente do serviço e um teto cumulativo em `searchApiBudget`. Zero desativa a reserva. O saldo de cadastro é finito e não se renova. Preserve `data/usage-searchapi.json` e confira o saldo externo antes de alterar o teto.

Use o modo **Automático**. Se as cotas da SerpAPI e da FlightPowers forem insuficientes, o Radar pode consultar uma viagem com partida em até três dias. O limite automático é um itinerário a cada 24 horas. Consulte os [critérios e exceções da Fase 13A](docs/fase-13a.md).

## Comparação de tarifas e desempenho

No resumo de preços, escolha a viagem e as datas e toque em um par de aeroportos. A lista mostra o menor preço atual por par e a diferença em reais em relação ao mais barato. Só entram na comparação cotações da mesma viagem, datas de ida e volta, classe e quantidade de adultos. Os horários e escalas podem variar. Transporte terrestre e outras despesas ficam fora do cálculo.

O gráfico interativo mostra os menores preços dos últimos 14 dias com observações anteriores à cotação selecionada e termina com o preço atual. Deslize o controle ou use as setas do teclado para consultar os valores. Os dias são agrupados pelo horário de São Paulo. Com pelo menos três dias anteriores, o painel indica **Boa oportunidade** quando o preço fica 10% ou mais abaixo da média desses mínimos. O indicador descreve o histórico e não prevê preços futuros.

Quando uma oferta elegível cai pelo menos 10% em relação ao último alerta enviado para a mesma chave de voo, o Telegram destaca a diferença percentual e a economia em reais. Em viagens de ida e volta, a chave considera o voo de ida e a data de volta, mas o horário do retorno pode mudar. O destaque mantém o limite de mensagens, a queda mínima configurada e o horário de silêncio.

O painel administrativo resume até sete ciclos gerais concluídos com consumo desde a atualização. Mostra ciclos sem erros, consultas, ofertas encontradas, alertas enviados, falhas de consulta e envio, e duração média. Buscas rápidas, testes e ciclos interrompidos ficam fora do resumo. A demonstração usa indicadores fictícios.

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
2. Preencha TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID e a chave do provedor ativo (SERPAPI_API_KEY por padrão ou SEARCHAPI_API_KEY).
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
| origin / origins | Aeroporto(s) de origem (código IATA único em `origin` ou até 10 códigos em `origins`) |
| destinations | Aeroportos de destino |
| tripType | Opcional: `one_way` (padrão, só de ida) ou `round_trip` (ida e volta) |
| startDate / endDate | Em `one_way`, intervalo inclusivo de partida (`YYYY-MM-DD`); em `round_trip`, data de ida (`startDate`) e data de volta (`endDate`, até 330 dias após a ida) |
| roundTripDays | Opcional avançado em `round_trip`: quando omitido/null, a duração é calculada automaticamente entre `startDate` e `endDate` |
| timezone | Fuso para descartar dias passados |
| adults | Quantidade de adultos (1 a 9); o valor ideal `maxPrice` e as cotações referem-se ao valor total |
| maxPrice | Opcional: valor ideal para dar destaque às passagens até esse preço no painel e no Telegram, sem ocultar nem bloquear ofertas mais caras |
| maxStops | Opcional: null aceita qualquer quantidade; 0 exige voo direto; inteiro positivo define o limite de escalas |
| maxDurationHours | Opcional: duração máxima do voo em horas (`1` a `48`), descartando conexões longas |
| departureWeekdays | Opcional: lista de dias da semana preferidos (`0`=Dom … `6`=Sáb) aplicados no calendário e nas ofertas |
| dailyDigestEnabled / dailyDigestTime | Opcional por viagem: envia 1 resumo diário no Telegram no horário escolhido (padrão `19:00`) com o menor preço acompanhado |
| departureTimeStart / departureTimeEnd | Opcional: faixa de horário local de partida no formato HH:MM (aceita janelas noturnas, ex.: 22:00 até 06:00) |
| telegramChatId | Opcional por viagem: Chat ID do Telegram que receberá os alertas daquela viagem específica (quando vazio, usa o `TELEGRAM_CHAT_ID` padrão do `.env`; também é preenchido automaticamente quando o usuário abre o link enviado pelo bot no `/start` com `DASHBOARD_PUBLIC_URL` configurada) |
| economyEnabled | Ativa sincronização, cache e agenda adaptativa. O modelo inicial usa `true` |
| intervalMinutes | Intervalo entre ciclos, padrão local de 720 minutos. No modo econômico a agenda é verificada no máximo a cada seis horas |
| maxDetailsPerCycle | Quantidade máxima de combinações confirmadas, padrão 3 |
| requestBudget | Limite total de tentativas locais compartilhado entre todas as rotas, padrão 240 |
| maxAlertsPerCycle | Opcional: máximo de mensagens enviadas no Telegram por ciclo (`1` a `50`, padrão `5`), priorizando ofertas até o valor ideal e os menores preços; as demais seguem salvas no histórico |
| minPriceDrop | Opcional: queda mínima em reais (ex.: `20`) para disparar novo alerta de redução no Telegram, evitando spam por variações pequenas; o primeiro alerta da oferta sempre é enviado |
| quietHoursEnabled / quietHoursStart / quietHoursEnd | Opcional: ativa ou desativa o horário de silêncio no Telegram no formato `HH:MM` (ex.: `23:00` até `07:00`, no fuso de `timezone`); guarda alertas na fila e verifica o histórico no fim do silêncio, mesmo sem saldo para novas buscas |
| routes | Opcional: lista de 1 a 10 perfis de rota independentes (`id`, `name`, `enabled`, `origin`, `destinations`, datas, tipo, adultos, teto e filtros); quando omitida, usa os campos da raiz |

O arquivo `config.json` começa sem aeroportos ou datas pré-selecionados. Configure sua(s) rota(s) pelo painel local (`npm run dashboard` ou Docker) ou editando `config.json` diretamente. Viracopos (VCP) fica em Campinas: o transporte até São Paulo não está incluído.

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

O calendário reduz chamadas em intervalos com vários dias, mas não garante cobertura completa. Quando todas as viagens ativas têm data única (por exemplo, ida e volta com datas fixas ou só de ida de 1 dia) e o total de pares `origens × destinos` não ultrapassa `maxDetailsPerCycle`, o monitor pula o calendário e faz a busca detalhada diretamente para economizar cota. Quando há mais viagens que vagas para confirmação, o monitor prioriza as viagens ainda não atendidas e depois as que esperam há mais tempo. A ordem fica em `data/route-order.json`. Dentro de cada viagem, os menores preços têm prioridade. O link abre uma pesquisa, não uma reserva nem uma garantia de obter aquela tarifa.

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
- data/monitor-state.json: registra se o monitor iniciado pelo painel estava ativo para retomá-lo automaticamente após reinício do container ou servidor.
- data/sent-alerts.jsonl: registro auditável dos alertas e resumos diários entregues no Telegram (com destinatário mascarado).
- data/admin-alerts.json, data/digest-state.json e data/user-search-limits.json: controle de deduplicação de alertas de saúde do admin, resumos diários e trava de 12h da busca rápida de usuários.
- data/telegram-update-offset.json: posição confirmada do polling para retomar atualizações pendentes após reinício.

As gravações de estado usam arquivo temporário e renomeação. A trava é criada de forma exclusiva. Quando um PID anterior comprovadamente não existe, a trava pode ser recuperada automaticamente. Travas antigas vazias ou processos sem permissão de inspeção exigem verificação manual. Reutilização de PID pode exigir intervenção, de forma conservadora.

Com o modo econômico desligado, o contador local não reinicia mensalmente e não inclui consultas anteriores à sua implantação ou feitas por outros programas. Tentativas com erro também contam até uma eventual sincronização. Confira a cota real no painel do provedor e ajuste o orçamento disponível. Nunca remova a trava enquanto houver um monitor ativo.

## Qualidade e decisões técnicas

JavaScript com módulos ES e APIs nativas de Node.js: fetch, AbortSignal, filesystem e node:test. A aplicação separa regras de domínio, seleção de candidatos, comunicação externa, trava e orquestração da CLI.

O workflow GitHub Actions executa testes e demonstração em Linux e Windows com Node.js 22 e 24, além do build e smoke test do container Docker. Ele não usa credenciais nem chama serviços externos.

## Limitações conhecidas

- Em buscas normais de ida e volta, o monitor tenta confirmar o retorno das duas opções de ida mais baratas que atendem aos filtros e têm identificadores distintos. Se nenhuma oferecer volta válida, tenta uma terceira opção quando houver saldo. Só registra e alerta combinações com volta confirmada que atende aos filtros. O valor em reais é o total da combinação selecionada. O modo de teste de alerta não grava histórico.
- Quando a cota fica baixa, o monitor reserva uma consulta por confirmação de ida e duas por confirmação de ida e volta. Consultas extras e repetições por resposta vazia só usam o saldo livre.
- O painel administrativo estima quantos ciclos completos cabem no saldo local pela média dos últimos sete ciclos gerais com consumo, incluindo buscas gerais manuais. A estimativa em dias usa o intervalo configurado. Buscas rápidas e testes descontam do saldo sem entrar na média. O cálculo não prevê uso externo nem renovação da cota. Confira o saldo real na SerpAPI.
- A idade ao lado do preço é calculada ao atualizar o painel. O ponto verde indica menos de uma hora, o azul indica de uma a menos de doze horas e o laranja indica de doze a 24 horas.
- O painel, o comando `/ofertas` e o resumo diário usam a cotação mais recente de cada voo nas últimas 24 horas. Exigem partida futura, filtros compatíveis e volta confirmada em viagens de ida e volta. Os gráficos históricos preservam os preços anteriores. Sem cotações válidas, o bot não envia o resumo.
- Buscas rápidas e ciclos automáticos usam a mesma trava em `data/cycle.lock`. Se houver sobreposição, a segunda consulta aguarda a primeira e relê o consumo da cota.
- Preços dependem da cobertura e disponibilidade do provedor; bagagens podem ter custo adicional.
- Há possibilidade de alerta duplicado se o processo cair entre envio e gravação.
- Histórico em arquivos locais, sem rotação ou banco de dados.
- Falhas são tentadas no próximo ciclo; não há fila durável de mensagens.
- O horário de partida é interpretado no fuso horário configurado em `timezone` (`config.json`).
- O projeto não realiza compras ou reservas.

## Credenciais

.env, data e configurações do editor ficam fora do Git. Não publique tokens, números pessoais, respostas reais das APIs ou capturas de telas com credenciais. Utilize somente .env.example, com valores vazios, para documentar a configuração.

## Referências

- [Google Flights via SerpApi](https://serpapi.com/google-flights-api)
- [Calendário de preços](https://serpapi.com/google-flights-calendar-api)
- [Telegram Bot API](https://core.telegram.org/bots/api)

## Painel local

Execute `npm run dashboard` e abra http://127.0.0.1:3210. O painel reúne o **Histórico de cotações** em uma seção única com abas (**Ofertas (tabela)** com ordenação por mais recentes, menor preço ou data da viagem, e **Evolução de preços (gráfico)** com alternância entre dia da consulta e data da viagem), painel recolhível de filtros por viagem/origem/destino/data/escalas/horário, destaque visual por valor ideal (sem ocultar ofertas acima do valor), exportação em CSV das cotações filtradas, contador de API e presença do processo. Para apresentar sem dados pessoais, use `npm run dashboard:demo` (mesma porta; encerre o outro painel antes). Dados fictícios são identificados. A visualização não exige `.env` e não consome API até você acionar uma busca ou iniciar o monitor. Clique em Atualizar dados para reler os arquivos. A tabela mostra até 100 registros; o gráfico e o CSV consideram todas as cotações filtradas (até 5.000 válidas carregadas). Processo presente não garante que a última consulta foi bem-sucedida. O servidor aceita somente conexões em 127.0.0.1 e não oferece acesso remoto ou autenticação.

## Resultado dos ciclos e falhas de alerta

O monitor grava `data/runtime.json` com fase atual, resultado do último ciclo, último erro fatal (`lastError`, quando houver), consultas com erro, falhas de envio ou persistência de alertas, alertas concluídos e próxima execução prevista. O painel exibe esses dados (incluindo o último erro, se ocorrer) no cartão de status e valida previamente se as credenciais do `.env` estão preenchidas antes de iniciar buscas reais ou o monitor. Sem processo confirmado, não exibe uma próxima execução antiga. Versões anteriores à gravação de status aparecem sem resultado registrado até a primeira execução da nova versão.

`--once` retorna código 1 se consultas ou alertas falharem. O estado de deduplicação em memória só avança depois da gravação bem-sucedida. Se o Telegram aceitar a mensagem e o disco falhar, a oferta poderá gerar uma repetição quando reaparecer. O contador de alertas concluídos exige envio aceito e gravação; não comprova leitura nem entrega no celular. Falhas fatais ao salvar o próprio status podem deixar o painel com dados antigos.

## Operação local pelo painel

A seção Configurar busca local permite acompanhar uma ou várias viagens independentes (clique em `+ Monitorar outra viagem` quando quiser adicionar outra; cada viagem é identificada automaticamente pelos aeroportos e aceita um apelido opcional, pausa individual ou remoção) e editar origens, destinos (até dez de cada lado, com grupos `SAO` e `RIO`), tipo de viagem (só de ida ou ida e volta usando data de ida e data de volta), datas, adultos (1–9), valor ideal opcional para destaque, filtros de voo (máximo de escalas e faixa de horário de partida), intervalo, confirmações e orçamento compartilhado. Também é possível **Iniciar monitor** e **Parar monitor** diretamente no cartão de status do painel (mantendo o terminal do painel aberto) e, nas configurações avançadas, definir o **máximo de alertas por ciclo no Telegram**, configurar **queda mínima para reenviar alertas**, ativar/desativar o **horário de silêncio no Telegram**, enviar uma mensagem rápida com **Testar Telegram** (sem consumir cota da SerpApi), **Limpar histórico** salvo ou **Zerar contador local** após conferir sua cota real no provedor. Se o monitor tiver sido iniciado fora do painel, encerre-o no terminal com Ctrl+C antes de salvar, zerar o contador ou executar uma busca manual. Buscar agora executa um ciclo com a configuração salva, consome cota e pode enviar alertas; Atualizar dados só relê o histórico. O painel exibe a estimativa máxima de consultas e solicita confirmação antes de buscas reais, do início do monitor e do reset do contador. A execução manual continua no processo filho se a página for fechada; não encerre o servidor durante a busca ou enquanto o monitor gerenciado estiver ativo. A página consulta o resultado a cada dois segundos enquanto aguarda.

A API de escrita exige origem local, JSON e token efêmero do painel. O modo demo não permite alterações ou consultas reais. As credenciais continuam exclusivamente no .env e não são expostas pela API. A versão local deve permanecer em 127.0.0.1; para implantação 24/7 na nuvem com HTTPS, autenticação, persistência e Docker, siga o guia da Oracle Cloud abaixo.

## Seleção de cidades e aeroportos

No formulário, digite cidade, nome do aeroporto, sigla IATA ou grupo (`SAO`, `RIO`). As sugestões mostram cidade, aeroporto, código e país. Tanto a origem quanto o destino aceitam vários aeroportos (até 10 de cada lado) e grupos metropolitanos, adicionados individualmente e removíveis pelas etiquetas. Cidades ambíguas exigem escolher o aeroporto ou o grupo. A configuração salva continua usando códigos IATA concretos, preservando compatibilidade com o bot. A busca é local, ignora acentos e não consome API. O catálogo inclui 4.571 aeroportos médios e grandes; a presença no catálogo não garante oferta de voos. Fonte e condições estão em web/AIRPORTS-SOURCE.md.

## Grupos de aeroportos na origem e no destino

Tanto a origem quanto o destino oferecem grupos explícitos: SAO (GRU, CGH, VCP) e RIO (GIG, SDU). Selecionar um grupo substitui os aeroportos individuais já selecionados que ele contém, sem duplicar consultas. A etiqueta mostra os membros; VCP é identificado como Campinas. A seleção visual fica em `originSelection` e `destinationSelection`; `origins` e `destinations` armazenam os aeroportos reais usados pela API. O orçamento considera o cruzamento expandido (`origens × destinos`). Não agrupamos automaticamente por distância, pois proximidade não garante equivalência de acesso.

## Executar com Docker

O projeto inclui `Dockerfile`, `.dockerignore` e `docker-compose.yml` baseados em `node:22-alpine` com hardening de container (`USER node`, filesystem raiz `read_only`, `cap_drop: ALL`, `no-new-privileges`, `init: true`, limite de memória/PIDs, rotação de logs e `HEALTHCHECK` em `/health`) e persistência local via volumes (`./config.json` e `./data`).

1. Garanta que `.env` (com a chave do provedor ativo, `TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID`) e `config.json` existam na raiz do projeto.
2. Suba o painel local (porta vinculada apenas em `127.0.0.1:3210` no host):

```sh
npm run docker:up
# ou: docker compose up -d --build
```

Abra http://127.0.0.1:3210 para editar a configuração, executar buscas manuais ou iniciar/parar o monitor contínuo pela própria interface.

Atalhos e perfis disponíveis:

| Comando | Finalidade |
| --- | --- |
| `npm run docker:up` | Constrói e sobe o painel em segundo plano (`127.0.0.1:3210`) |
| `npm run docker:demo` | Sobe o painel em modo demonstração sem `.env` nem volumes |
| `npm run docker:doctor` | Executa o diagnóstico local dentro do container |
| `npm run docker:logs` | Acompanha os logs dos containers |
| `npm run docker:down` | Encerra e remove os containers (mantém `./data` e `./config.json`) |
| `docker compose --profile monitor up -d --build monitor` | Roda apenas o monitor contínuo headless em segundo plano |

Não execute o monitor dedicado (`--profile monitor`) e o monitor iniciado pelo painel ao mesmo tempo — ambos compartilham a trava em `./data/monitor.lock`. O workflow GitHub Actions também valida o `docker-compose.yml`, constrói a imagem e executa um smoke test em container endurecido (`--read-only --cap-drop ALL`).

## Acesso pelo celular na mesma rede Wi-Fi (opcional)

Por padrão, o painel aceita apenas conexões locais (`127.0.0.1`). Para acessá-lo pelo celular na mesma rede Wi-Fi de casa com autenticação por senha (HTTP Basic Auth), adicione ao `.env`:

```env
DASHBOARD_BIND=0.0.0.0
DASHBOARD_ALLOW_LAN=true
DASHBOARD_USER=admin
DASHBOARD_PASSWORD=sua-senha-forte
```

Recrie o container (`npm run docker:up`), libere a porta `3210` na rede privada do firewall e abra `http://<IP-DO-PC>:3210` no celular. O modo LAN recusa conexões externas se `DASHBOARD_PASSWORD` não estiver definida e aceita somente IPs privados (RFC 1918 / Tailscale / `.local` / `.ts.net`).

## Modo dividido (`/` usuário e `/admin` administrador) + Bot interativo

Quando `DASHBOARD_ADMIN_PASSWORD` e `DASHBOARD_PUBLIC_URL` estão configurados no `.env` (opcionalmente com `TELEGRAM_BOT_USERNAME`):

- **`/` (versão limpa para usuários comuns):** exibe a tela de boas-vindas com acesso ao bot, permite vincular o Telegram automaticamente via `/start` (sessão salva em cookie `HttpOnly` de 30 dias), acompanhar 1 viagem própria (até 10 viagens no total, incluindo as pausadas, e apenas o administrador configura várias viagens), rodar busca inicial rápida (1×/12h), consultar ofertas em tabela, gráfico ou **Calendário de preços** e instalar o painel como **PWA** no celular.
- **`/admin` (suíte completa de administrador):** exige senha de administrador ou toque no botão exclusivo **🛠️ Abrir Painel Admin** no `/start` do seu chat (`TELEGRAM_CHAT_ID`). Todas as rotas administrativas (`/api/control`, `/api/dashboard`, `/api/config`, `/api/search`, `/api/monitor/*`, `/api/admin/backup`, `/api/admin/restore`, `/api/admin/prune-expired`) retornam `401` sem autenticação.
- **Comandos no Telegram:** todos os usuários têm `/start`, `/viagens`, `/ofertas`, `/pausar` e `/ajuda`; somente o `TELEGRAM_CHAT_ID` do administrador recebe também `/admin`, `/status`, `/monitor`, `/buscar` e `/backup` (arquivo JSON enviado direto no chat).

## Deploy 24/7 na Oracle Cloud (OCI + Tailscale Funnel)

Para rodar o monitor e o painel 24 horas por dia no plano Always Free da Oracle Cloud (Ubuntu 24.04 LTS ARM, Docker, HTTPS via Tailscale Funnel e modo dividido `/` e `/admin`), siga o guia passo a passo e o script de instalação automática em [deploy/oracle/README.md](deploy/oracle/README.md) (com [deploy/oracle/setup-oci.sh](deploy/oracle/setup-oci.sh)).

## Arquitetura e armazenamento

O monitor (`src/cli.js`), o servidor (`src/dashboard.js`) e o bot (`src/telegram-bot.js`) coordenam os fluxos de trabalho. As regras compartilhadas ficam nos seguintes módulos.

| Módulo em `src/` | Responsabilidade |
|---|---|
| `core.js` | Configuração, datas, filtros, seleção das cotações atuais e identificação das viagens de cada chat. Mantém as exportações anteriores. |
| `flight-data.js`, `flight-links.js`, `offer-message.js` | Normalização de voos e bagagem, links de pesquisa e texto do alerta. |
| `economy.js` | Saldo, agenda adaptativa, agrupamento de viagens e orçamento diário. |
| `planner.js`, `return-search.js` | Priorização, orçamento e escolha de voos de retorno. |
| `history.js` | Leitura, validação, gravação e restauração de cotações em JSONL. |
| `dashboard-history.js` | Seleção dos campos públicos e indicadores de atualização. |
| `telegram-api.js`, `telegram-data.js`, `telegram-messages.js` | Chamadas ao Telegram, acesso aos dados e formatação das respostas. |

O histórico usa `data/history.jsonl`. O painel, o monitor, o Telegram e o backup leem até 5.000 cotações válidas mais recentes na ordem de gravação. Linhas truncadas ou inválidas são ignoradas. A compactação após ciclos gerais também limita a retenção a 180 dias. Backups v2 incluem os contadores dos três provedores; backups v1 continuam compatíveis e restauram apenas o contador que contêm, preservando os demais. A restauração prepara a configuração, o histórico e os contadores antes de aplicá-los e tenta reverter os arquivos já substituídos se uma gravação falhar; uma falha de reversão é reportada explicitamente. O polling do Telegram retoma a partir de `data/telegram-update-offset.json` e só confirma a posição após processar cada atualização. Se o processo cair entre um envio ao Telegram e a persistência da posição, a resposta pode ser reenviada; ações de pausar/reativar e redução do valor ideal guardam o identificador da atualização junto à rota para não repetir a mutação. Rascunhos de ativação ficam em `data/pending-trips.json`, com segredos de resgate armazenados como hash e expiração de 30 minutos.

### Avaliação de SQLite

Para repetir a comparação local, execute `node scripts/benchmark-history.js` com Node 26. O script usa um diretório temporário, sem consultar a SerpAPI ou abrir os dados do monitor. Gera 5.000 cotações fictícias em 50 rotas, verifica se as duas leituras retornam os mesmos registros e mede a mediana de 11 leituras após aquecimento.

| Consulta | JSONL | SQLite com índice por rota |
|---|---:|---:|
| Histórico completo | 8,03 ms | 6,49 ms |
| Uma rota com 100 registros | 7,77 ms | 0,34 ms |

Resultados de uma execução local no Windows com Node 26.15.1. O teste mede leitura, conversão do JSON e validação. Não mede concorrência, escrita, tempo de resposta do painel nem impacto das consultas síncronas sobre o servidor.

**Decisão atual** — manter JSONL e o formato JSON versionado de backup. O índice trouxe ganho expressivo ao consultar uma única rota, mas a leitura completa foi rápida no volume testado. Reavaliar a migração se aumentarem a retenção ou a frequência das consultas por usuário. Antes da troca, medir a latência com acessos simultâneos, testar a importação e a restauração de um backup e verificar o isolamento das rotas entre chats.
**Decisão atual** — manter JSONL e o formato de backup existente. O índice trouxe ganho expressivo ao consultar uma única rota, mas a leitura completa foi rápida no volume testado. Reavaliar a migração se aumentarem a retenção ou a frequência das consultas por usuário. Antes da troca, medir a latência com acessos simultâneos, testar a importação e a restauração de um backup e verificar o isolamento das rotas entre chats.

Veja como o Radar [recomenda comprar, aguardar ou acompanhar cada tarifa](docs/fase-12.md).

No painel pessoal, escolha **Maior oportunidade** e abra **Como interpretar a nota e conferir as recomendações**. Consulte os [critérios da nota e da avaliação em 24, 48 e 72 horas](docs/fase-14.md).

Confira também os [destaques, aeroportos alternativos e padrões por data de partida](docs/fase-14b.md). O Radar usa as cotações já registradas para essas comparações.

Veja como usar os [favoritos, o comparador e os avisos da fase 15](docs/fase-15.md).
