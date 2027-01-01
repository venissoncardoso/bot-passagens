# Auditoria técnica de produção — Radar v2.7.0

01/01/2027 · 15h37–15h58 de Fortaleza (UTC−3) · OCI · revisão `3d18d6235fbe93c4bcdf010375def0bc0ad11d2b`

**Parecer — manter a v2.7.0 em operação.** Nenhuma falha crítica observada na janela. Antes da fase 16, priorizar a persistência dos favoritos e a indicação de cobertura parcial do consumo. A auditoria não mudou a configuração, não reiniciou o serviço e não acionou consultas ou mensagens extras.

## Integridade e operação

- A imagem ativa coincide com a imagem da tag v2.7.0. Conferência de SHA-256 de 66 arquivos de src, web e package.json sem divergência. A configuração operacional da VM difere do padrão versionado, como previsto. A imagem de reversão coincide com a v2.6.0.
- Contêiner iniciado às 15h36, Node 22.24.0, supervisor saudável e processo do monitor presente. As duas execuções de Tests por push no GitHub passaram. Os 219 testes foram repetidos localmente e em contêiner descartável na OCI com a tag publicada, rede desativada e sem volumes de produção. Todos passaram nos dois ambientes.
- Em espera, duas amostras de 0,03% e 0,05% de CPU, 32,19 e 34,8 MiB de 256 MiB. A VM tinha 603 MiB de memória disponível, 116 MiB de swap ocupada e 39 GiB livres em disco. Estas amostras não medem capacidade sob carga.
- Seis leituras internas de /ready retornaram 200 em 1,23–1,54 ms. Pelo Funnel, duas leituras de /health e duas de /ready retornaram 200 em 0,94–1,14 s, incluindo o caminho de rede do cliente. Página inicial, acesso administrativo e três módulos JavaScript retornaram 200. A amostra não estabelece disponibilidade mensal.

## Acesso e proteção dos dados

- Sem sessão, /api/user/state, /api/dashboard e /api/control retornaram 401. A página administrativa exibiu a entrada de autenticação. A página pública enviou CSP, X-Content-Type-Options e Cache-Control. As portas 3210 e 3211 estão vinculadas a loopback. Processo como node, raiz somente leitura, capacidades removidas e elevação de privilégios bloqueada.
- O .env tem modo 600. A pasta pessoal 750 limita o acesso de outros usuários. Dentro dela, config.json tem modo 664 e parte dos históricos tem modo 644. Revisar proprietários e grupos antes de restringir a leitura e escrita, preservando os acessos necessários ao contêiner e à implantação. A auditoria não alterou permissões.
- A chave da RapidAPI compartilhada anteriormente em captura de tela merece rotação. Não foi possível confirmar se já foi substituída. Nenhum segredo foi incluído neste relatório.

## Recuperação

O pacote diário de 01/01 foi criado às 04h21 e estava em modo 600. A auditoria baixou a cópia criptografada do Koofr por GET, sem executar PUT. A rotina do Radar autenticou e descriptografou o pacote, comparou seus bytes com a cópia local e restaurou 14 arquivos em diretório temporário. Todos coincidiram com o conteúdo esperado e o diretório foi removido. A cópia pré-implantação das 15h35 também passou na verificação gzip.

Havia apenas uma data no diretório diário local. A retenção de sete dias ainda precisa ser observada. O pacote diário exclui o .env. O teste usou a chave configurada na VM e não comprova acesso à chave caso a VM seja perdida. Manter cópia independente da chave e da configuração privada. Não houve restauração sobre produção nem início de outro monitor.

## Cotas na primeira coleta, às 15h38

| Provedor | Contagem local | Saldo operacional | Interpretação |
|---|---:|---:|---|
| SerpAPI | 132 de 240 | 108 | A leitura anterior da conta indicava 120 de 250 disponíveis, com duas tentativas locais posteriores. Renovação indicada para 21/01. |
| FlightPowers | 6 de 45 | 39 | Último cabeçalho indicava 47 de 50. O limite local preserva cinco consultas. Próxima virada estimada em 01/02, pendente de confirmação pelo provedor. |
| SearchApi | 3 de 90 | 87 | Limite interno acumulado, sem renovação prevista. Não representa saldo verificado diretamente no fornecedor. |

O modo automático está ativo. As duas viagens habilitadas atendem aos critérios da FlightPowers. A terceira está pausada. A lógica em src/provider-routing.js restringe a SearchApi a emergências com partida em até três dias, uma data, saldo insuficiente na principal, esgotamento confirmado da FlightPowers e intervalo de 24 horas entre emergências. O limite diário da principal, sozinho, não libera a reserva. A auditoria não forçou troca de provedor.

## Painéis e qualidade dos dados

Na primeira coleta, havia 555 linhas de histórico e 508 registros no recorte das rotas configuradas, sem descarte por erro nem truncamento. O processamento agregado dos módulos sobre os dados reais levou cerca de 258 ms na VM. O teste em memória encontrou três ofertas vigentes em duas datas, comparou as três e recuperou um favorito. Todas tinham mais de 12 horas e ficaram corretamente fora dos avisos. Esse teste de lógica não mede o tempo de renderização no celular nem utiliza uma sessão pessoal.

### Achados reproduzidos com dados sintéticos

1. **Perda de preferências entre abas.** Duas instâncias abertas na mesma conta partiram de uma lista vazia. Após favoritar voos diferentes em cada aba, apenas o último permaneceu. O módulo web/offer-tools.js lê o armazenamento na inicialização e regrava favoritos e avisos juntos. Sincronizar alterações entre abas e testar também a combinação de marcar avisos e editar favoritos.
2. **Avisos antigos reaparecem acima de 500 leituras.** Com 501 avisos marcados como lidos, um reapareceu após recarga. O limite de 500 é documentado. Definir expiração ou um marcador de leitura por período antes de ampliar o volume. Não houve evidência desse volume em produção.

## Ciclo automático observado

Das 15h57min33s às 15h57min54s, o monitor completou o ciclo em 20,101 s. Registrou quatro consultas SerpAPI, duas ofertas, um alerta enviado e zero falhas de consulta ou envio. O histórico passou de 555 para 557 linhas e o registro de alertas de 76 para 77. A entrega ao aparelho do destinatário não foi verificada. O monitor voltou à espera até 21h57min54s. Os dois endpoints públicos de saúde continuaram respondendo positivamente. Houve zero reinícios e nenhum encerramento por falta de memória.

| Contador | Antes | Depois |
|---|---:|---:|
| SerpAPI acumulada | 132 | 136 |
| Orçamento operacional restante da SerpAPI | 108 | 104 |
| Consumo diário de seis consultas | 2 | 6 |
| Consultas no relatório de consumo | 0 | 4 |
| FlightPowers acumulada | 6 | 6 |
| SearchApi acumulada | 3 | 3 |

O arquivo consumption.json não existia na primeira leitura. O ciclo criou a série com as quatro consultas observadas. A diferença de duas já existia antes dele e não cresceu. Não há evidência de cobrança duplicada. Usar o contador de cota para decidir se há orçamento. Identificar o primeiro dia como parcial e conciliar os dois contadores diariamente sem atribuir as consultas anteriores a uma rota por suposição. A projeção de consumo ainda não tem três dias completos de dados.

O novo processamento sobre 510 registros das rotas configuradas identificou duas ofertas atuais em uma data, duas opções no comparador, um favorito recuperado em memória e um aviso local. As duas recomendações registradas ainda aguardam as janelas de 24, 48 e 72 horas. Não há base para estimar a precisão do aconselhamento.

## Prioridades antes da fase 16

1. Corrigir a gravação concorrente das preferências e sinalizar dias parciais no consumo. Testar duas abas em paralelo e a virada do dia.
2. Confirmar o monitoramento externo. A consulta ao GitHub por evento schedule não retornou execuções para este commit até 15h58. Isso não prova falha do serviço. Verificar a próxima execução de Disponibilidade do Radar, a variável RADAR_PUBLIC_URL e a entrega de notificações de falha.
3. Verificar a guarda independente da chave de recuperação e a rotação da credencial da RapidAPI. Reavaliar permissões dos dados e a retenção após sete dias.
4. Melhorar a visibilidade dos favoritos. As ofertas deixam de ser atuais após 24 horas. Nos intervalos econômicos de 24 a 96 horas, um favorito pode sumir da lista mesmo preservado no navegador. Mostrar a última observação separada das tarifas vigentes, com data e aviso de vencimento, sem aumentar consultas.
