# Fase 13A — Proteção de créditos e agendamento

Estas regras substituem as orientações anteriores de troca automática e redefinição de contadores.

## SearchApi

Os créditos são finitos. O teto local inclui o consumo já gravado em `data/usage-searchapi.json`. Por exemplo, três tentativas usadas com teto de 90 deixam até 87 tentativas locais. O painel bloqueia a redefinição. O saldo do provedor pode ser menor por uso externo. Mantenha o arquivo ao migrar ou recuperar o serviço.

O modo automático usa a SearchApi somente se todas as condições forem atendidas.

- A sincronização da SerpAPI funcionou e o orçamento mensal restante é insuficiente para confirmar o itinerário.
- A FlightPowers tem chave configurada, é compatível com o lote, está sem margem utilizável e sem bloqueio temporário ou renovação inconclusiva.
- Há uma data única de partida entre hoje e o terceiro dia seguinte no fuso da viagem. A mais próxima tem prioridade.
- Há chave e margem local para uma tentativa de ida ou duas de ida e volta. O teto zero desativa a reserva.
- Passaram pelo menos 24 horas desde a última tentativa automática da SearchApi no servidor. A marca é persistida antes do envio, inclusive se a chamada falhar.

O Radar seleciona um único par de aeroportos. Falha temporária, busca rápida, teste de alerta, cota diária insuficiente e ausência de ofertas não autorizam o uso da reserva. O limite é compartilhado entre as viagens.

A seleção explícita de SearchApi pelo administrador permite apenas um ciclo manual avulso. Esse ciclo pode consultar várias viagens e consumir até o teto cumulativo, independentemente da janela automática. Para operação contínua, mantenha Automático.

## FlightPowers

A reserva é de cinco créditos e o teto local é 45 por período. Depois da data de renovação informada em resposta anterior, uma única consulta real pode verificar o novo período. A reserva da tentativa e a marca de verificação são gravadas sob bloqueio antes do envio. A virada exige resposta de sucesso, limite igual ao anterior, saldo válido e próximo prazo a mais de 24 horas. O contador passa a refletir o consumo remoto, com mínimo de uma tentativa, e conserva o total do período anterior.

Se houver falha de rede ou dados insuficientes nessa verificação, o estado fica pendente e as novas consultas são bloqueadas. Conferir o plano, período e saldo na RapidAPI antes de reconciliar o arquivo com o monitor parado e backup verificado. Sem prazo remoto confiável, não há virada automática.

Um HTTP 429 comum impõe espera de pelo menos uma hora, respeitando Retry-After quando maior. A retomada depende de saldo e das regras de agenda. Uma verificação de renovação inconclusiva continua bloqueada mesmo após essa espera.

## Agenda

O monitor econômico limita a pausa pelo próximo vencimento futuro de uma rota. Mantém a espera periódica quando todas já venceram para evitar repetição imediata sem saldo. O cálculo também se aplica depois de um ciclo com consultas.
