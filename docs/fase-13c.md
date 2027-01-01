# Fase 13C — Eficiência e avisos de cota

## Painel administrativo

Em **Consumo e previsão de cotas**, o ranking mostra as tentativas dos últimos 30 dias por viagem, em ordem decrescente, e a participação no total de tentativas. Uma chamada compartilhada tem o custo dividido entre as viagens atendidas. Os valores podem ser fracionários. Uma posição alta indica consumo elevado e, sozinha, não comprova desperdício.

O resumo compara os sete dias completos anteriores a hoje com os sete que os antecedem, no fuso do monitor. Exclui o dia atual e o primeiro dia parcial de coleta. Exibe tentativas, chamadas evitadas, ofertas e falhas. Cada provedor tem sua própria janela de disponibilidade. Sem consumo no período anterior, o painel mostra os valores absolutos e evita calcular um crescimento percentual sem base.

Os dias sem registro contam como zero. Uma interrupção da coleta pode parecer economia. Antes de mudar a agenda, confira a saúde do monitor e se a quantidade de viagens ativas mudou.

## Sinais para revisão

O painel avalia cada provedor com pelo menos cinco tentativas nos últimos sete dias completos.

- Com duas ou mais falhas e pelo menos uma falha a cada cinco tentativas, confira a disponibilidade do provedor e os registros de consulta.
- Com zero ofertas e zero falhas, confira as datas, os horários e os limites de escalas. Uma tarifa pode simplesmente não estar disponível.

São critérios iniciais de triagem. Nenhum deles desativa viagens ou aumenta o orçamento.

## Telegram

O monitor programado envia avisos preventivos ao administrador pelo canal já configurado. Usa a previsão do painel no ritmo observado, sem aplicar os multiplicadores do simulador. A estimativa exige histórico suficiente, saldo operacional positivo, dados recentes e renovação futura conhecida. A SearchApi fica fora dessa previsão porque os créditos são finitos.

O primeiro aviso informa o dia estimado de insuficiência, o saldo e quantas tentativas faltariam até a renovação. Se o primeiro aviso foi enviado com maior antecedência, outro aviso pode ser enviado quando faltarem dois dias ou menos para a insuficiência. A chave de controle fica no arquivo de alertas administrativos de cada provedor e muda com a data de renovação.

O envio respeita o horário de silêncio e não ocorre em buscas rápidas, testes ou execuções avulsas. A previsão é reavaliada no próximo ciclo elegível. Se o envio falhar, o nível permanece pendente. Se o Telegram aceitar a mensagem e a gravação local falhar, o aviso pode se repetir. Os avisos anteriores de 80% e 95% de consumo continuam independentes.

## Verificação após implantação

Conferir as duas janelas quando houver 14 dias completos de coleta. No primeiro risco real, comparar a previsão do painel com o aviso administrativo e verificar se o mesmo nível permanece silencioso no ciclo seguinte. Não é preciso consumir créditos adicionais para alimentar o relatório.
