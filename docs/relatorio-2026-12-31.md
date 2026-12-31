# Radar de Passagens — Relatório de 31 de dezembro de 2026

**Projeto** `bot-passagens` · **Branch** `main` · **Último commit existente** `ef3dc2b`

**Situação ao fim da sessão** — As seis fases foram implementadas no ambiente local. Os 141 testes passaram no Windows e no Docker. A versão em produção não foi alterada. A integração com contas reais ainda precisa ser validada.

## 1. Balanço do dia

| Indicador | Resultado |
|---|---|
| Testes automatizados | De 112 para 141, acréscimo líquido de 29 |
| Última execução local | 141 aprovados, zero falhas, zero ignorados, 10,6 segundos |
| Validação em contêiner | 141 aprovados com Node.js 22, sem rede externa |
| Arquivos de trabalho antes deste relatório | 37 modificados e 18 novos, todos fora da área de preparação do Git |
| Provedores implementados | SerpAPI e SearchApi, com seleção manual |
| Consumo das contas de pesquisa durante os testes | Nenhuma consulta real de tarifas |
| Mensagens reais de Telegram | Nenhuma |
| Publicação | Sem novo commit, tag, push ou implantação |

A prioridade inicial foi aumentar a confiabilidade das ofertas. Depois, o trabalho se concentrou em aproveitar melhor os créditos gratuitos, explicar as variações de preço e permitir o uso de outro provedor.

## 2. Revisões e correções por fase

### Revisão inicial e primeiras correções

Mapeamos o fluxo de cadastro, calendário, confirmação de voo, histórico, envio de alertas e acompanhamento pelo painel. A suíte inicial passou, mas a revisão do código revelou situações ainda sem cobertura.

- A busca rápida podia coincidir com o monitor automático. A trava de ciclo passou a serializar as consultas e o processo relê o consumo e o estado dos alertas depois de obter a trava.
- O monitor passou a registrar o preço total da combinação confirmada de ida e volta. Retornos com data ou aeroportos incompatíveis são descartados.
- O rodízio passou a priorizar viagens ainda não atendidas e, depois, as atendidas há mais tempo. A ordem fica em `data/route-order.json`.
- O resumo diário passou a considerar as últimas 24 horas de cotações.

### Fase 1 — Confiabilidade

A segunda revisão identificou diferenças entre o painel, o Telegram e o resumo. Unificamos a seleção de ofertas atuais e preservamos o histórico para gráficos e comparações.

| Situação | Comportamento implementado |
|---|---|
| Uma tarifa sobe de R$ 650 para R$ 890 | A cotação mais recente representa o voo nas recomendações. O preço anterior continua no histórico. |
| O calendário oferece nove dias de estadia para uma viagem de sete | O planejador descarta a combinação. |
| A API responde HTTP 200 com erro declarado | O monitor registra a falha da consulta de retorno. |
| A ida e volta não tem retorno confirmado | A oferta fica fora das recomendações atuais. |
| Busca rápida começa com 203 de 240 tentativas usadas | O teste confirmou que ela para em 204, o teto de 85%. |

### Fase 2 — Aproveitamento da cota

- A busca de retorno pode examinar uma terceira opção de ida quando as duas primeiras não encontram volta compatível e há saldo livre.
- O planejador reserva pelo menos uma chamada para confirmar uma ida e duas para confirmar uma ida e volta. Uma tentativa adicional não deve consumir o saldo já reservado para outra viagem selecionada.
- O painel passou a calcular a autonomia pelo consumo médio de até sete ciclos gerais. No modo econômico, a interface destaca a frequência adaptativa porque o intervalo entre buscas varia.
- As tabelas exibem a idade da cotação, calculada na atualização do painel. Verde indica menos de uma hora, azul de uma a menos de doze e laranja de doze a 24 horas.

### Fase 3 — Organização e armazenamento

Separamos responsabilidades de processamento de voos, geração de links, mensagens, confirmação de retorno, Telegram e histórico. A regra de vínculo entre viagem e chat passou a ser compartilhada. A restauração do histórico escreve um arquivo temporário antes de substituir o anterior.

Mantivemos o JSONL. O limite atual é de 5.000 cotações válidas na leitura, com compactação do histórico em ciclos gerais e retenção de até 180 dias. A configuração e o histórico ainda são gravados separadamente.

**Comparação local de armazenamento** — Foram usadas 5.000 cotações sintéticas distribuídas por 50 rotas. A tabela mostra a mediana de 11 leituras após aquecimento em uma execução no Windows com Node.js 26.15.1.

| Leitura | JSONL | SQLite com índice por rota |
|---|---:|---:|
| Histórico completo | 8,03 ms | 6,49 ms |
| Uma rota com 100 cotações | 7,77 ms | 0,34 ms |

O SQLite foi cerca de 23 vezes mais rápido no recorte de uma rota. A diferença absoluta na leitura completa foi de 1,54 ms. Antes de migrar, vale medir acessos simultâneos, escrita e latência do painel em produção. O [script de comparação](../scripts/benchmark-history.js) usa dados temporários.

### Fase 4 — Painel e alertas

- O resumo permite selecionar viagem, datas e aeroportos. A comparação separa classe, quantidade de adultos e data de retorno. Horários, escalas e custos de transporte terrestre ainda precisam ser considerados pelo viajante.
- O gráfico mostra até 14 dias anteriores com observações e a tarifa atual. O controle permite explorar cada ponto por toque ou teclado.
- O indicador de boa oportunidade exige no mínimo três dias anteriores e preço pelo menos 10% abaixo da média dos mínimos diários. Ele descreve o histórico e não prevê a próxima tarifa.
- O Telegram informa a economia em reais e a queda percentual quando o preço cai pelo menos 10% desde o último alerta da mesma chave. A queda mínima configurada, o horário de silêncio e o limite de mensagens continuam valendo.
- O administrador acompanha até sete ciclos gerais concluídos com consumo, incluindo consultas, ofertas, alertas, falhas, duração média e ciclos sem erros.
- Ajustamos os controles para telas pequenas e conferimos a demonstração no Edge com largura de 390 px. A simulação exibiu AJU–GRU por R$ 888, AJU–CGH por R$ 1.018 e AJU–VCP por R$ 1.148. São preços fictícios.

### Estabilização das quatro primeiras fases

Corrigimos o primeiro cadastro com configuração vazia, a preservação de filtros avançados ao editar o nome da viagem, a estimativa de consultas de retorno e a exclusão de registros incompatíveis das estatísticas. O painel pessoal passou a filtrar as viagens antes de montar a resposta. O diagnóstico agora explica quando falta cadastrar uma viagem.

| Operação com 5.000 registros sintéticos | Antes | Depois | Redução aproximada |
|---|---:|---:|---:|
| Seleção de ofertas atuais | 343 ms | 20 ms | 94% |
| Cálculo de estatísticas | 307 ms | 8 ms | 97% |

A melhoria veio principalmente da reutilização dos cálculos de horário e dos formatadores de data. São medições locais dessas operações específicas. Elas não representam o tempo total de resposta do servidor.

### Fase 5 — Modo econômico da SerpAPI

O modelo de configuração local está com `economyEnabled: true`, orçamento de 240 tentativas, três confirmações detalhadas por ciclo e intervalo configurado de 720 minutos. Instalações antigas sem o campo continuam no modo anterior até a ativação.

- O bot consulta a [Account API da SerpAPI](https://serpapi.com/account-api) antes de buscas elegíveis e reconcilia o contador com a conta. Reconhece o novo período informado pelo provedor. Se a sincronização falhar, preserva o contador local.
- Quando há uma data de renovação válida, distribui o saldo pelos dias restantes e acumula a sobra diária. A busca geral manual e o teste de alerta podem antecipar consumo de dias futuros.
- O monitor agrupa pesquisas equivalentes antes de aplicar filtros e destinatários. O cache local mantém até 16 respostas de até 1 MB por até uma hora em memória. Processos separados não compartilham esse cache.
- A agenda persiste em `data/schedule.json`. O monitor a verifica no máximo a cada seis horas. A frequência por viagem depende da primeira saída elegível e do orçamento disponível.
- O painel administrativo mostra saldo estimado, renovação, orçamento diário e chamadas evitadas. Cotações antigas podem aparecer identificadas como desatualizadas, fora das recomendações.

| Tempo até a viagem | Frequência de referência |
|---|---:|
| Mais de 120 dias | 72 h |
| 61 a 120 dias | 48 h |
| 31 a 60 dias | 24 h |
| 16 a 30 dias | 12 h |
| Até 15 dias | 6 h |

**Resultado do teste de compartilhamento** — Três viagens equivalentes exigiram uma chamada de pesquisa. Duas receberam alertas simulados. A terceira foi excluída por seu filtro de horário. A redução de 66,7% se aplica a esse cenário. A economia mensal depende da coincidência das buscas e das regras de cobrança do provedor.

### Fase 6 — Segundo provedor

Integramos a SearchApi ao calendário, às buscas detalhadas e à confirmação da volta. O adaptador converte datas, horários, classes e preços em BRL. A escolha é manual, global para as viagens do servidor e exclusiva por execução.

| Item | SerpAPI | SearchApi |
|---|---|---|
| Seleção inicial | Padrão | Opcional |
| Credencial | `SERPAPI_API_KEY` | `SEARCHAPI_API_KEY` |
| Limite local | `requestBudget` | `searchApiBudget`, positivo para ativar |
| Contador | `data/usage.json` | `data/usage-searchapi.json` |
| Sincronização de saldo e renovação | No modo econômico, quando disponíveis | Controle local manual |
| Cache, agrupamento e agenda | Sim | Sim |

O teste de ida e volta reservou três consultas da SearchApi, confirmou o preço total de R$ 970, impediu nova chamada após atingir o teto e preservou as 111 tentativas simuladas da SerpAPI. O reset também foi testado separadamente.

Na consulta aos planos durante a sessão, a [SerpAPI](https://serpapi.com/pricing) oferecia 250 pesquisas gratuitas mensais e a [SearchApi](https://www.searchapi.io/pricing) anunciava 100 pesquisas iniciais. Não confirmamos renovação mensal dessas 100. A soma de 350 é um potencial inicial condicionado às contas e à disponibilidade dos créditos. Nenhum crédito adicional foi adquirido ou ativado durante o trabalho.

## 3. Evolução dos testes

| Marco | Testes aprovados | Variação |
|---|---:|---:|
| Revisão inicial | 112 | — |
| Primeiras correções | 114 | +2 |
| Fase 1 | 117 | +3 |
| Fase 2 | 120 | +3 |
| Fase 3 | 123 | +3 |
| Fase 4 | 128 | +5 |
| Estabilização | 132 | +4 |
| Fase 5 | 138 | +6 |
| Fase 6 | 141 | +3 |

A mesma suíte final passou no Windows com Node.js 26 e no Docker com Node.js 22. O contêiner de testes rodou com 256 MB, sistema de arquivos somente leitura, área temporária e sem acesso à rede externa. A configuração do Compose foi validada e o painel foi iniciado em modo normal e demonstração durante a estabilização. A imagem local da Fase 6 recebeu a etiqueta `bot-passagens:provedores-01a2cd1e`.

## 4. Limites e próximos passos

1. **Consolidar a versão.** Revisar os arquivos novos e modificados antes do commit. Incluir os novos módulos, testes, documentação e o script de medição. Manter credenciais e dados locais fora do Git.
2. **Preparar a implantação.** Salvar cópias da configuração e da pasta de dados do servidor. Conferir qual configuração está em produção antes de aplicar o novo modelo.
3. **Validar o ambiente.** O workspace local está sem `.env` e sem viagem cadastrada. O último diagnóstico também indicou ausência das credenciais da SerpAPI e do Telegram. Não foram inspecionadas as credenciais do servidor.
4. **Realizar um piloto controlado.** Configurar a chave do provedor escolhido, o Telegram e uma viagem. Executar o diagnóstico, comparar o saldo com o provedor e validar um ciclo real com destinatário autorizado. Isso pode consumir créditos e enviar mensagens.
5. **Acompanhar os primeiros ciclos.** Conferir saldo, reaproveitamento, horário, distribuição entre usuários e preços de volta. Avaliar a troca automática de provedores somente depois de validar os dois serviços e definir um teto autorizado para cada um.

## 5. Referências do projeto

- [Manual e configuração](../README.md)
- [Modelo de variáveis de ambiente](../.env.example)
- [Configuração atual do repositório](../config.json)
- [Lógica do modo econômico](../src/economy.js)
- [Seleção do provedor](../src/provider-settings.js)
- [Adaptador da SearchApi](../src/searchapi.js)
- [Testes de economia](../test/economy.test.js)
- [Testes de integração da SearchApi](../test/searchapi.test.js)
- [Instruções para Oracle Cloud](../deploy/oracle/README.md)
