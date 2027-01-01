# Fase 9 — Seleção automática de provedores

Implementação local de 01/01/2027. O modo manual continua sendo o padrão. A configuração existente e o servidor de produção foram preservados.

## Ativação

1. Confira as chaves no ambiente que executa o monitor. A SerpAPI é obrigatória e as duas reservas são opcionais. Execute `npm run doctor` para o diagnóstico local.
2. Pare o monitor no painel administrativo. Em **Configurações avançadas**, marque **Modo econômico** e selecione **Automático** em **Provedor de voos**.
3. Confira o teto da SerpAPI. O valor zero para a SearchApi desativa a terceira opção. Um teto positivo inclui as tentativas já registradas nessa instalação. Verifique os créditos reais da conta antes de definir o valor.
4. Salve e inicie o monitor. Confira o provedor selecionado, os saldos e o primeiro ciclo no painel. Para voltar à seleção manual, pare o monitor, escolha o provedor desejado, salve e reinicie.

Em arquivo, use `"flightProvider": "auto"` e `"economyEnabled": true`. Nunca publique o arquivo de credenciais.

## Regras de seleção

| Condição | Comportamento |
|---|---|
| Saldo mensal suficiente na SerpAPI | Prioridade para a SerpAPI. A sincronização no próximo ciclo elegível permite voltar após a renovação. |
| Limite diário, horário ou margem de busca rápida | Aguarda quando a cota mensal principal ainda permite a busca. A busca manual geral mantém a exceção ao limite diário já existente. |
| Saldo mensal insuficiente ou serviço em pausa por erro | Tenta FlightPowers se todas as viagens do ciclo forem compatíveis com data fixa, um adulto e econômica. |
| FlightPowers incompatível, indisponível ou sem saldo operacional | Considera SearchApi com chave e limite positivo. |
| Nenhuma alternativa elegível | O monitor contínuo espera e reavalia. Uma execução avulsa termina sem busca e com código de falha. |
| Resposta válida sem ofertas | Encerra a consulta sem tentar outro serviço. |

O monitor escolhe um provedor por tentativa de ciclo. Uma viagem flexível pode impedir o uso da FlightPowers para todo o grupo. O calendário, a ida e a volta sempre pertencem ao mesmo provedor. Uma resposta parcial já processada impede repetir o lote inteiro imediatamente. O comando de teste de Telegram usa a SerpAPI no modo automático.

## Falhas, alertas e limites

- Erros de rede, timeout, HTTP 408 e 5xx suspendem o provedor por 15 minutos. HTTP 401, 403 e 429 suspendem por uma hora. O bloqueio próprio da FlightPowers após HTTP 429 continua exigindo revisão manual. O prazo é mínimo e a nova verificação segue a agenda.
- Há até duas trocas imediatas por execução quando nenhuma viagem foi concluída. O estado de pausa fica em `data/provider-routing.json`. O histórico recente grava o provedor em cada ciclo. Os contadores de tentativas são separados.
- Mudanças e entrada em espera por falta de provedor elegível geram alertas administrativos. Buscas rápidas individuais não anunciam trocas ao administrador.
- O modo automático compara rota, destinatário, passageiros, classe, aeroportos, horários, companhias e paradas. Uma queda de preço ainda pode gerar alerta. Diferenças de nomes ou horários entre provedores podem impedir a identificação de uma tarifa repetida. O modo manual mantém as chaves antigas.
- A cota local da FlightPowers é cumulativa. A SearchApi não tem renovação presumida. Os contadores locais não são compartilhados entre instalações. O painel bloqueia o reset genérico no modo automático.

## Verificação

168 testes locais aprovados, incluindo 13 da Fase 9. Os cenários de ponta a ponta executaram o monitor com rede e Telegram simulados, incluindo retorno ao principal, falha dos dois primeiros serviços, reserva indisponível e ausência de ofertas. Nenhuma chamada real de voo ou envio ao Telegram foi usado para validar esta fase. A validação real dos serviços individuais consta na [Fase 8](fase-8.md).
