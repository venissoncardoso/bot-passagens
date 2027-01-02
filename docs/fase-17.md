# Fase 17 — Inteligência de varreduras e alertas

## Alertas noturnos

O monitor registra as ofertas do período de silêncio em `data/deferred-alerts.json`, incluído no backup diário de recuperação. A fila mantém referências ao histórico e deduplica pelo identificador do alerta. Os registros têm validade inferior a 24 horas. A gravação é feita por substituição atômica sob a trava do ciclo.

Enquanto o monitor está em espera, ele verifica a fila a cada virada de minuto. Com silêncio das 23h às 7h em Fortaleza, o envio começa a partir das 7h. Se houver uma busca em andamento, uma trava ou uma interrupção do serviço, o processamento pode ocorrer depois. Um monitor reiniciado confere a fila antes de voltar a consultar preços. Uma busca avulsa pode alimentar a fila, mas o processamento automático depende do monitor ativo.

Antes de enviar, o Radar verifica o destinatário, a configuração, a viagem ativa, a partida futura, os filtros, a cotação mais recente e os alertas já enviados. Rejeita ofertas vencidas, sem histórico correspondente ou com aumento de preço. Se o valor caiu, usa o menor valor atualizado. A mensagem informa o horário da observação. A conferência usa o histórico local e preserva os créditos das APIs. O preço e a disponibilidade precisam ser confirmados na compra.

O limite de alertas por destinatário continua valendo. Excedentes ficam no painel. Em caso de falha de envio, a fila tenta novamente após cinco minutos e, se necessário, após mais quinze minutos. A deduplicação usa o registro persistido de envios. Se o Telegram aceitar uma mensagem e o processo cair antes de registrar o sucesso, ainda há risco de repetição. As ofertas anteriores à implantação não serão enfileiradas retroativamente.

## Dez vagas compartilhadas

Cada viagem cadastrada ocupa uma vaga, inclusive quando pausada. Um usuário comum pode cadastrar uma viagem. O administrador pode cadastrar várias, até completar as dez vagas do Radar. Com oito usuários comuns, por exemplo, sobram duas vagas administrativas. Remover uma viagem libera a vaga. O painel administrativo informa a ocupação.

Antes de atualizar uma instalação antiga, confira se ela possui no máximo dez viagens. A validação rejeita uma configuração acima do limite sem excluir registros. A leitura na OCI em 02/01/2027 mostrou três viagens cadastradas, uma administrativa e duas de usuários distintos.

O limite de vagas é independente da franquia. Com seis chamadas disponíveis e duas chamadas por confirmação de ida e volta, cabem no máximo três confirmações independentes nesse cenário, antes de custos de calendário ou tentativas adicionais. Viagens compatíveis compartilham consultas. O rodízio prioriza viagens ainda não atendidas ou menos recentes quando há disputa por saldo. No desempate entre opções de calendário, considera a relação entre preço e meta. Em buscas diretas da mesma viagem, combinações de aeroportos sem cotação ou com registro mais antigo ganham preferência.

## Painel e operação

O painel administrativo detalha até sete ciclos com consumo registrado. Exibe provedor, data, duração, consultas, ofertas, falhas, envios no ciclo e, nos novos registros, viagens consultadas e tamanho da fila. Os envios noturnos são informados separadamente. A prioridade dos alertas considera a meta, quedas relevantes e distância proporcional ao preço desejado. Uma queda de pelo menos 10% em relação à observação anterior do mesmo itinerário pode ser destacada mesmo acima da meta, respeitando a deduplicação.

Execute `node --test` para verificar o projeto. Os testes de integração usam serviços simulados, incluindo o reinício com orçamento esgotado e o compartilhamento de consultas entre dez contas.
