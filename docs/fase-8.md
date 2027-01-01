# Fase 8 — Integração manual de três provedores

Validação local em 01/01/2027, sem atualização da OCI. A SerpAPI permanece como padrão. A seleção da FlightPowers e da SearchApi é explícita no painel administrativo.

## Comparação real

AJU–GRU, um adulto em econômica, ida em 26/02/2027 e volta em 04/03/2027. As tarifas representam o momento da busca.

| Provedor | Resultado de ida e volta | Tentativas desta validação | Saldo informado |
|---|---|---|---|
| SerpAPI | R$ 1.171 | 2, ida e confirmação de volta | 120 |
| FlightPowers | R$ 1.171 | 3, incluindo um HTTP 502 e um teste separado de ida simples | 47 |
| SearchApi | R$ 1.171 | 3, calendário, ida e confirmação de volta | 97 |

Os três confirmaram saída às 03h40 e retorno às 21h50, com chegada às 00h25 de 05/03. O calendário da SearchApi também indicou R$ 1.171. Na FlightPowers, a ida simples custava R$ 734. Das dez opções de cada modalidade, quatro de ida simples e seis de ida e volta eram diretas. As consultas de conta são separadas das buscas de voos. Os saldos não são aditivos para determinar a capacidade mensal. Os créditos da SearchApi não têm renovação presumida.

## Validação e operação

- Foram aprovados 155 testes locais. Um teste executa o monitor duas vezes em ambiente temporário, com rede e Telegram simulados, e verifica duas gravações de histórico, duas consultas e um alerta. Nenhuma mensagem real foi enviada pelo teste.
- A FlightPowers usa uma única consulta para os dois trechos. Aceita data fixa, um adulto e classe econômica. A identificação combina rota, horários, companhias e paradas porque a resposta de ida e volta não forneceu números de voo. Mudanças de provedor ainda podem provocar alertas repetidos.
- O saldo local de 39 tentativas da FlightPowers corresponde a 45 menos seis tentativas acumuladas. O contador inclui falhas. O menor entre a margem local e o saldo remoto conhecido menos cinco limita a execução. O contador local não acompanha automaticamente a renovação. Consulte o [procedimento operacional](plano-operacao.md).
- Para voltar à SerpAPI, pare o monitor, selecione SerpAPI, salve e reinicie. A troca automática, a conciliação de identidades entre provedores e a publicação em produção ficam para etapas posteriores.
