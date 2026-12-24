# Radar de Passagens · Auditoria e plano da versão 2.0

24/12/2026 · [Código analisado](https://github.com/venissoncardoso/bot-passagens/tree/ef3dc2be490a72ffc1d32da512befe443d350bcf) · Node.js 24.24.0 em Linux

**Prioridade de engenharia** — garantir que uma instalação nova recupere as viagens sem reativar rotas pausadas ou perder o controle das consultas pagas. O próximo passo é tornar a entrega de alertas rastreável. A migração de banco pode esperar até medirmos a carga.

## O que já funciona

| Verificação local | Resultado |
| --- | --- |
| Suíte de testes | 112 passaram, nenhuma falha ou teste ignorado |
| Cobertura instrumentada | 87,13% das linhas, 73,85% das ramificações e 88,20% das funções nos módulos de src carregados pelo teste |
| Demonstração da CLI | Concluída com código de saída 0 |
| Servidor local de demonstração | HTTP 200 em `/`, `/health` e `/api/dashboard`. Saúde positiva e modo demo confirmado |

A cobertura exclui a interface web e não representa todos os processos filhos. Os testes usaram dados locais e simulados. Não houve envio real ao Telegram, consulta paga, teste de carga em produção nem execução do Docker neste ambiente. A [CI](.github/workflows/ci.yml) já define uma matriz Linux/Windows com Node 22/24, build e teste de fumaça do contêiner. Esta auditoria não certifica a execução remota dessa matriz.

## Arquitetura atual

O [painel HTTP](src/dashboard.js) serve a interface web e a API. O [controle local](src/local-control.js) coordena configurações, buscas e o processo de monitoramento. O [monitor](src/cli.js) consulta calendários, seleciona datas e confirma ofertas. O [planejador](src/planner.js) reserva a cota antes de cada tentativa. O [bot](src/telegram-bot.js) recebe comandos e envia notificações. A persistência usa arquivos locais JSON e JSONL.

Preservar os filtros e a validação de viagens em [core.js](src/core.js), a reserva conservadora de consultas, a separação de usuários, os [mínimos diários e o calendário](src/price-insights.js), os gráficos e o modo de demonstração. Eles já cobrem boa parte do produto proposto para a versão 2.0.

## Achados e critérios de aceite

### 1. Recuperação de viagens · prioridade alta

**Reproduzido.** Salvei uma viagem com a única rota pausada por meio de saveUserRoutes, exportei o backup e tentei restaurá-lo. A restauração recusou o arquivo com a mensagem “Mantenha pelo menos uma rota ativa”. O salvamento permite todas as rotas pausadas, enquanto restoreBackup chama cleanConfig com o padrão mais restritivo. Ver [controle local](src/local-control.js#L555-L597).

**Correção proposta.** Separar a validação estrutural do backup das condições para iniciar uma busca. Restaurar o estado pausado sem disparar o monitor. Tratar rotas vencidas separadamente, sem mudar datas. Validar a versão do arquivo e preparar todas as gravações antes de substituir dados existentes.

**Aceite.** Exportar e restaurar duas contas com todas as viagens pausadas. Preservar proprietários, datas e identificadores, com zero consultas. Simular falha de escrita no histórico e comprovar que a versão anterior continua recuperável.

### 2. Cota de consultas · prioridade alta

**Reproduzido.** O backup continha 37 consultas. Com o contador de destino em zero, a restauração terminou com sucesso e o contador continuou em zero. A exportação inclui usage, mas a restauração grava apenas configuração e histórico. Em uma máquina nova isso pode liberar consultas além do limite local. O contador simulado não representa cobrança real.

**Correção proposta.** Identificar provedor, conta por referência interna e ciclo da cota. Se o ciclo e a conta coincidirem, preservar o maior consumo conhecido e reconciliar com o provedor quando possível. Em backups antigos sem ciclo identificável, exigir confirmação do saldo antes da primeira busca. Não importar credenciais.

**Aceite.** Cobrir destino vazio, contador local superior ao exportado, ciclo diferente e duas restaurações consecutivas. Uma restauração nunca deve apagar consumo já confirmado no ciclo vigente.

### 3. Alertas após falha de gravação · prioridade média

**Reproduzido com envio simulado.** [deliverAlert](src/alerts.js#L3-L9) envia antes de persistir. Uma falha de gravação depois do primeiro envio, seguida de nova tentativa com o estado anterior, produziu dois envios da mesma oferta. O monitor já registra esse risco.

**Correção proposta.** Registrar a intenção de envio, sua chave de negócio, tentativas e estados pendente, confirmado e incerto. Reservar a chave antes do envio. Tratar resultados incertos separadamente das falhas explícitas. Não prometer entrega única quando o fornecedor não confirma a operação.

**Aceite.** Simular indisponibilidade antes do envio, queda após aceite e reinício. Não repetir automaticamente um alerta incerto. Permitir nova notificação quando a queda de preço atingir o mínimo configurado.

### 4. Histórico compartilhado · prioridade média

**Reproduzido.** Com uma observação recente da rota A seguida por 5.000 da rota B, o [leitor do painel](src/dashboard.js#L43-L57) retornou zero registros de A. A [compactação](src/log-rotation.js) removeu essa única observação. O limite é global e a seleção das viagens do usuário ocorre depois. Isso reduz a janela de comparação de rotas menos consultadas.

**Proposta.** Definir retenção por viagem e por dia, preservando mínimos diários e um limite global de armazenamento. Exibir o período efetivamente analisado. Comparar o tempo de resposta e a memória com 1, 10 e 100 rotas sintéticas fora do ambiente real. O [validador atual](src/core.js#L217) limita a configuração a dez rotas no total.

**Aceite.** No cenário A/B, a tela e o cálculo de preços ainda devem encontrar o mínimo diário da rota A. Confirmar que cada conta continua vendo apenas suas viagens.

### 5. Operação do monitor · revisão de código

O [Compose](docker-compose.yml) permite dois serviços com diretório de dados compartilhado. A [trava](src/lock.js) verifica o PID local, que não identifica de forma confiável um processo de outro contêiner. O [monitor](src/cli.js#L433) também não registra o resultado de erro que a rotação retorna. Estes pontos não foram reproduzidos em Docker.

**Aceite.** Documentar uma única instância responsável pelas buscas. Testar início concorrente e reinício forçado em ambiente isolado. Registrar erros de compactação sem incluir identificadores de usuários e diferenciar saúde da interface de sucesso do último ciclo.

## Sequência de entregas

1. **2.0.1 · Recuperação.** Criar testes de ida e volta, restaurar viagens pausadas e proteger a cota. Ensaiar restauração em diretório temporário. Manter a leitura dos backups atuais.
2. **2.0.2 · Entrega e histórico.** Isolar acesso a viagens, consumo, ofertas e alertas em módulos de persistência. Registrar falhas de entrega e de compactação. Medir duração do ciclo, consultas por viagem e alertas incertos.
3. **2.1 · Persistência sob demanda.** Se houver mais de um escritor ou necessidade de transações entre registros, avaliar PostgreSQL com tabelas de viagens, ofertas, consumo por ciclo e fila de alertas. Importar uma cópia, comparar contagens e mínimos por rota e testar reversão antes da troca. Manter o formato de resposta da API e os arquivos originais até concluir a validação.
4. **2.2 · Escala e inteligência de preços.** Adotar workers e Redis somente se a espera medida justificar outra infraestrutura. Antes de prever preços, comparar uma hipótese simples com os mínimos diários em períodos posteriores aos de treino, separando cabine, passageiros e tipo de viagem. Exibir amostra insuficiente quando faltar histórico.

## Reproduzir a linha de base

Em uma cópia limpa, sem credenciais ou dados de produção, use Node.js 24 na raiz do projeto.

~~~sh
npm test
node --test --experimental-test-coverage --test-coverage-include='src/*.js'
npm run demo
npm run dashboard:demo
~~~

Com o painel de demonstração ativo, consulte em outro terminal os três caminhos abaixo. Encerre o painel com Ctrl+C.

~~~sh
curl -fsS http://127.0.0.1:3210/health
curl -fsS http://127.0.0.1:3210/api/dashboard
curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3210/
~~~
