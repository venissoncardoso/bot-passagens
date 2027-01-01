# Plano de operação e evolução

## Estado da Fase 8

| Provedor | Uso atual | Controle |
|---|---|---|
| SerpAPI | Principal do monitor | Limite configurável, sincronização em modo econômico |
| FlightPowers | Monitor para data fixa e piloto por linha de comando | 45 tentativas locais e reserva de 5 quando o saldo remoto está disponível |
| SearchApi | Alternativa manual, inicialmente desativada | Limite próprio, sem renovação presumida |

O piloto AJU–GRU de 26/02 a 04/03/2027 obteve dez tarifas em reais. As duas tentativas com HTTP 403 e uma com HTTP 200 consumiram três tentativas locais. A RapidAPI informou 49 consultas restantes na resposta bem-sucedida. A integração agora grava o saldo informado em cada resposta com cabeçalhos válidos. As instalações local e OCI têm contadores independentes.

## Operação

1. Execute `npm run doctor` para verificar a configuração local e as cotas sem buscar tarifas. Um ambiente sem viagens ativas pode retornar código 1.
2. Execute `npm test` antes de publicar. As respostas dos provedores nos testes são simuladas.
3. Ao validar um provedor, use uma única consulta controlada. Confira rota, preço total em reais, datas locais e campos de cada trecho. Evite executar dois monitores com a mesma chave.
4. Se houver HTTP 429, o piloto bloqueia novas tentativas. Confira a conta e o período de renovação. Com o monitor e o piloto parados, faça uma cópia de segurança de `data/usage-flightpowers.json`. Remova apenas o campo `blocked` após confirmar a liberação. Preserve o contador durante o mesmo período. O limite local cumulativo exige revisão manual a cada renovação.
5. Sem cabeçalhos válidos, o piloto usa a última estimativa ainda vigente ou apenas o limite local. Uso externo posterior pode reduzir o saldo disponível. O painel não consulta a conta em tempo real.

## Critérios para avançar

- **Fase 8** concluída localmente para o [escopo validado](fase-8.md). A seleção permanece manual e a versão em produção continua inalterada.
- **Fase 9** — Implementar seleção por prioridade com ativação explícita. Manter ida e volta no mesmo provedor. Não trocar por ausência de ofertas. Testar esgotamento, indisponibilidade, renovação, limite diário e prevenção de alertas duplicados.
- **Operação** — Antes da implantação, comparar configuração, histórico e contadores com o [relatório de auditoria](relatorio-2027-01-01-auditoria-producao.md). Fazer backup, verificar saúde e conferir o primeiro ciclo. Usar o [registro da implantação anterior](relatorio-2026-12-31-deploy-producao.md) como referência.
