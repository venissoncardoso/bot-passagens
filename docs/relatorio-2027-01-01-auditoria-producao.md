# Radar de Passagens — Fase 7

Auditoria inicial em 01/01/2027, por volta das 03h09 de Fortaleza (UTC−3). Inspeção somente de leitura na OCI, sem iniciar buscas, enviar alertas ou alterar configurações.

## Operação

- O repositório no servidor apontava para `eca8792`, correspondente à tag local `v2.0.0`.
- O contêiner estava saudável havia cerca de 11 horas, com zero reinícios. A busca por error, falha, exception e warn nos logs disponíveis não encontrou ocorrências.
- O endpoint local detalhado indicou monitor ativo em espera, sem último erro no arquivo de execução. O endpoint público HTTPS respondeu com sucesso a partir da VM.
- A configuração do backup anterior à implantação estava presente. A restauração não foi testada.

## Ciclo e agenda

O único ciclo registrado começou em 31/12 às 15h57 e durou 13,8 segundos. Foram seis consultas, três ofertas distribuídas entre as duas viagens ativas (duas e uma), um alerta registrado como enviado e nenhuma falha de consulta ou alerta. A terceira viagem estava pausada. Os arquivos não permitem atribuir o custo exato a cada rota.

O orçamento diário virou para 0 de 6 em 01/01. A próxima verificação estava prevista para 06h57. Pelas regras de [economia](../src/economy.js), as viagens de fevereiro e abril têm intervalos de 24 e 48 horas. Mantidas as condições, tornam-se elegíveis por volta das 15h57 de 01/01 e 02/01, respectivamente. A verificação da agenda pode ocorrer sem consumir consultas.

## Cota e dados

O contador local indicava 130 de 240 consultas usadas, com margem de 110. A última sincronização da SerpAPI ocorreu antes do ciclo e indicava 124 de 250 usadas. Descontando as seis consultas posteriores, o saldo estimado do provedor era 120, sujeito a uso externo. Renovação indicada para 21/01. O limite local da SearchApi era zero.

Os 555 registros de histórico, 76 de alertas enviados e 74 de calendário foram lidos como JSON válido, sem registros integralmente idênticos em cada arquivo. Isso não exclui buscas redundantes em horários diferentes.

## Acompanhamento

Após 02/01 às 15h57, conferir a execução das duas rotas, o consumo diário, o saldo sincronizado e os alertas por destinatário. Acompanhar por 3 a 7 dias antes de avaliar o rodízio. Um ciclo é insuficiente para medir desperdício ou confirmar a regularidade das entregas. Validar a SearchApi separadamente antes de automatizar a troca de provedor.
