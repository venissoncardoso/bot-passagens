# Auditoria técnica do Radar de Passagens v2.4.0

**01/01/2027, 14h22–14h25 de Fortaleza (UTC−3)** · OCI · revisão `17f4178`

## Parecer

Manter a versão em operação. Priorizar a renovação de cotas e a medição de custo antes de aumentar a frequência de buscas. O serviço respondeu normalmente nos primeiros minutos após a implantação. A janela curta impede concluir disponibilidade contínua ou confirmar o primeiro alerta da v2.4.0.

Inspeção de leitura, sem buscas de tarifas, envio de mensagens, reinícios ou mudanças de configuração. A restauração e a análise histórica usaram contêineres descartáveis sem rede, com dados montados somente para leitura. As evidências abaixo são agregadas para preservar os usuários.

## Operação e disponibilidade

| Verificação | Evidência |
|---|---|
| Versão | HEAD da OCI e tag v2.4.0 em `17f4178`. Somente config.json personalizado. Hashes de package.json, src/*.js e web/*.* coincidiram entre disco e contêiner. Configuração e .env coincidiram com os hashes anteriores à troca. |
| Execução | Node 22.24.0, contêiner saudável desde a troca às 14h21, zero reinícios, sem encerramento por falta de memória. Supervisor saudável e integridade sem erro informado. |
| Recursos | Amostra de CPU de 0,03% e 40,85 MiB de 256 MiB no contêiner. VM com 608 MiB disponíveis de 952 MiB, 116 MiB de swap em uso e 39 GiB livres em disco. Medição em espera, sem teste de carga. |
| HTTPS externo | Uma requisição por caminho com validação TLS. Página inicial 200 em 1,08 s, /health 200 em 1,46 s e /ready 200 em 0,98 s. /api/control e /api/dashboard retornaram 401 sem sessão. |
| Testes | 188 de 188 passaram localmente nesta auditoria. A validação da implantação também registrou 188 de 188 no Docker da OCI. |
| Observabilidade | A consulta ao GitHub não retornou execuções para o commit. CI e monitoramento externo ficam sem confirmação. O [workflow](../.github/workflows/uptime.yml) depende de RADAR_PUBLIC_URL. Verificar uma execução agendada bem-sucedida e o destino das notificações. |

O único ciclo preservado terminou em 31/12 às 15h57, com seis consultas, três ofertas, um alerta enviado e zero falhas registradas. É anterior à implantação. Na coleta, havia duas viagens ativas, uma pausada e nenhuma vencida segundo a função de agenda. A próxima inspeção estava prevista para 01/01 às 20h21.

Pela [agenda econômica](../src/economy.js), a viagem de fevereiro ficaria elegível às 15h57 de 01/01 e a de abril às 15h57 de 02/01, se mantidas as condições. A primeira pode esperar cerca de 4h24 até a inspeção. O [monitor](../src/cli.js) dorme até seis horas quando não há viagens elegíveis. Recomenda-se acordar no menor prazo entre a próxima elegibilidade e a verificação periódica, sem gerar consultas prematuras.

## Cotas e eficiência

Modo automático e economia ativos. Saldos derivados dos contadores em disco, sem consultar as contas externas. Os limites locais não comprovam gratuidade ou disponibilidade remota.

| Provedor | Uso local / teto | Margem local | Evidência de renovação |
|---|---:|---:|---|
| SerpAPI | 132 / 240 | 108 | Em 01/01 às 04h00, a conta registrava 130 de 250 usadas e renovação em 21/01. Restariam 118 remotas se só as duas chamadas locais posteriores fossem descontadas. |
| FlightPowers | 6 / 45 | 39 | Última resposta armazenada indicava 47 de 50 restantes e reset em 01/02. Reserva de cinco. A diferença entre contadores requer reconciliação. |
| SearchApi | 3 / 90 | 87 | Sem confirmação de saldo ou renovação. Tratar como créditos finitos até comprovação. |

Na SerpAPI, o orçamento diário indicava duas de seis consumidas. Com seis por dia, a margem de 108 cobre 18 dias completos, enquanto a renovação estava a 20 dias de calendário. É um cenário de consumo constante. A distribuição diária pode variar. A amostra de um ciclo é insuficiente para prever esgotamento.

**Achado prioritário reproduzido.** Em [flightpowers-quota.js](../src/flightpowers-quota.js), simular 45 consultas locais, cinco restantes de 50, reset em 01/02 e avaliação em 02/02 devolveu disponibilidade zero. A data expira o retrato remoto, mas o contador local continua em 45. Um bloqueio por 429 também persiste no arquivo. O [controle local](../src/local-control.js) impede a redefinição em modo automático e para FlightPowers. Se o teto for atingido, o provedor pode ficar indisponível mesmo após uma renovação real. Hoje ainda há margem.

Implementar reconciliação por período com evidência confiável do novo ciclo, preservando a reserva, o histórico e o bloqueio em caso de dúvida. Testar virada, reinício, 429, concorrência e repetição da mesma confirmação. Nunca presumir renovação pela simples passagem do mês.

**Economia já existente.** O agrupamento separa parâmetros de consulta dos filtros e destinatários. A simulação das duas viagens ativas produziu quatro grupos de um membro cada. Ambas eram compatíveis com FlightPowers. O agrupamento não eliminaria chamadas entre essas viagens hoje. SerpAPI e SearchApi já têm cache em memória. Sem contagem histórica detalhada por provedor e rota, não há base para prometer economia percentual. Registrar chamadas efetivas, acertos de cache, consultas compartilhadas, falhas e custos por ciclo sem gravar tokens ou identificadores pessoais.

## Histórico e recomendações

Foram lidas 555 cotações em dez dias distintos, todas aceitas pelo validador, sem repetição do par checkedAt e key. O calendário contém 74 linhas, com última observação em 25/12. Há 76 registros de alertas. A ausência de calendário recente é compatível com as pesquisas atuais de data fixa.

Aplicando os filtros atuais, a viagem de fevereiro tem 39 registros comparáveis em três grupos com seis, oito e três dias. A de abril tem 33 em um grupo com dez dias. Isso representa 72 registros comparáveis para as viagens ativas. Os demais podem pertencer a outras datas, filtros ou viagens.

Para cada grupo, a simulação avaliou a mínima de cada dia usando somente dias anteriores e comparou com a próxima mínima disponível. Usou as metas atuais e o fuso configurado. A próxima observação pode ocorrer vários dias depois. A mínima diária só é conhecida ao fim do dia. Este exercício não reproduz a ordem real de alertas.

| Sugestão | Casos com observação seguinte | Caiu | Igual | Subiu |
|---|---:|---:|---:|---:|
| Considerar compra | 4 | 1 | 1 | 2 |
| Acompanhar | 8 | 3 | 3 | 2 |
| Aguardar | 0 | — | — | — |

A amostra não permite validar a precisão. A confiança descreve quantidade e dispersão dos dados. A [regra de compra](../src/price-insights.js) prioriza atingir a meta, inclusive quando a tarifa é alta no histórico. Mostrar o motivo da sugestão. Medir separadamente os resultados após 24, 48 e 72 horas, registrando também os casos sem nova cotação. O painel e o Telegram ainda precisam de confirmação com uma oferta nova elegível.

## Segurança e recuperação

- O processo roda como node, com sistema de arquivos raiz somente leitura. A porta 3211 está restrita ao loopback. A 3210 escuta em todas as interfaces IPv4, embora o Funnel use loopback. A cadeia DOCKER-USER observada não tinha regras próprias. A exposição direta à internet depende também da rede OCI, que não foi verificada. Conferir regras de entrada e dependências de acesso antes de restringir o bind. A porta 22 também aceita conexões no host.
- O arquivo .env tem modo 600. Não há .env nem data rastreados no checkout. A busca literal pelos valores atuais de chaves, token e senha com mais de oito caracteres não encontrou correspondências nos arquivos versionados do checkout, JSON/JSONL de primeiro nível ou logs do contêiner atual. A verificação não abrange histórico Git, imagens antigas ou credenciais antigas. Uma chave RapidAPI apareceu anteriormente em captura de tela. A rotação permanece recomendada e não foi executada.
- Configuração em 664, diretório data em 775 e históricos em 644. O diretório pai está em 750. Revisar acesso de grupo e reduzir permissões após testar compatibilidade entre o usuário do host e o UID do contêiner.
- Um backup diário de 01/01 em modo 600 foi validado e extraído em memória com [verify-backup.js](../src/verify-backup.js), totalizando 14 arquivos. A restauração não iniciou o bot nem testou a entrega de alertas. O pacote diário não inclui .env. O arquivo pré-implantação em modo 600 inclui credenciais e teve 21 entradas legíveis. A imagem local de reversão v2.3.0 está presente.
- Não foi comprovada uma cópia externa recente. O último envio gravado em backup-state é de 27/12. Confirmar cópia externa criptografada, recuperação independente das credenciais e ensaio de retomada sem alertas duplicados. Medir tempo de recuperação e perda máxima de dados.

## Ordem de execução proposta

1. Confirmar o próximo ciclo elegível, a execução externa de disponibilidade e a recuperação fora da VM. Revisar a chave exposta e o acesso à porta 3210.
2. Corrigir a reconciliação da FlightPowers e testar a virada de cota sem consumir créditos reais.
3. Instrumentar consumo, atrasos e cache. Ajustar o despertar do monitor e observar pelo menos uma semana antes de mudar frequências.
4. Validar as sugestões com novas observações, incluindo casos de espera. Só ampliar o uso das APIs se os dados demonstrarem benefício dentro das cotas.
