# Radar de Passagens — Relatório de Consolidação e Implantação em Produção (31 de dezembro de 2026)

**Projeto** `bot-passagens` · **Branch** `main` · **Versão** `v2.0.0` · **Continuação de** [relatorio-2026-12-31.md](./relatorio-2026-12-31.md)

**Situação ao fim da sessão** — As seis fases descritas no relatório anterior foram consolidadas no Git, validadas com credenciais reais em piloto controlado e implantadas em produção na Oracle Cloud (OCI) com backup prévio. Uma correção visual identificada no painel administrativo já foi publicada e aplicada no servidor. O monitor está ativo 24/7 em modo econômico, saudável (`healthy`) e sem falhas.

## 1. Resumo de controle de versões

| Marco | Referência Git | Escopo |
|---|---|---|
| Base em produção antes desta sessão | `ef3dc2b` | Versão anterior rodando há 10 dias na OCI |
| Consolidação das Fases 1 a 6 | `59e6db0` | 56 arquivos (`+2.922` / `-1.120`), 141 testes, documentação e benchmark |
| Correção de interface pós-deploy | `f6b510d` | Alinhamento do checkbox **Modo econômico** em `web/index.html` |
| Tag de versão estável | `v2.0.0` | Marca a entrega consolidada, validada e em operação na OCI |

O ambiente local foi restaurado ao modelo limpo de `config.json`, mantendo `.env` e `data/` fora do versionamento.

## 2. Verificações locais e piloto controlado

Antes da implantação em produção, validamos o código e o comportamento real das integrações:

| Verificação | Resultado |
|---|---|
| Integridade do diff (`git diff --check`) e varredura de segredos | Aprovado, sem credenciais, caminhos locais ou marcadores de depuração |
| Suíte automatizada (`node --test`, Node.js 26.15.1) | 141 aprovados, 0 falhas, 0 ignorados (~10,8 s) |
| Diagnóstico local (`src/doctor.js`) | Provedor `SerpAPI` e chaves do `.env` reconhecidos |
| Validação online de custo zero | Account API da SerpAPI (`Free Plan`, `Active`, renovação `2027-01-21`) e Telegram (`getMe` + `getChat`) aprovados |
| Piloto real via painel local (`127.0.0.1:3210`) | 1 ciclo `AJU ⇄ GRU` ida e volta concluído em 10,2 s (`success`, 0 falhas, 3 consultas, 2 ofertas confirmadas e 2 alertas entregues no Telegram) |

Após o piloto, o painel local foi encerrado para impedir execução duplicada de monitor com a mesma chave de API, e `config.json` local voltou ao estado limpo do repositório.

## 3. Implantação segura na Oracle Cloud (OCI)

A atualização na instância OCI (`radar-passagens`, região São Paulo) seguiu procedimento sem perda de dados:

1. **Inspeção prévia:** confirmamos o commit `ef3dc2b`, o container `bot-passagens-dashboard-1` rodando em modo dividido (`/` e `/admin`), 3 viagens configuradas (2 ativas e 1 pausada), `data/history.jsonl` com 552 registros (~375 KB) e `data/usage.json` travado no contador antigo (`240/240`, monitor parado).
2. **Atenção a permissões:** identificamos que `config.json` e `data/` pertencem ao UID `1000` (`opc:opc`, correspondente ao usuário `node` dentro do container), enquanto o acesso SSH usa `ubuntu` (UID `1001`).
3. **Backup completo pré-deploy:** com o container parado (`docker compose down`), salvamos cópia integral com permissões preservadas (`cp -a`) de `.env`, `config.json` e `data/` em `~/backups/bot-passagens-2026-12-31-pre59e6db0`.
4. **Atualização e restauração de `config.json`:** executamos `git checkout -- config.json`, `git pull --ff-only` até `59e6db0` e restauramos o `config.json` de produção byte a byte (`cmp -s`), preservando dono (`opc:opc`) e modo (`664`).
5. **Reconstrução e diagnóstico:** reconstruímos a imagem `bot-passagens:local` (`node:22-alpine`) via `docker compose up -d --build` e validamos `docker compose run --rm dashboard npm run doctor` e `GET /health?details=1`.

## 4. Ajuste visual detectado e corrigido em produção

Durante a ativação pelo `/admin`, a revisão visual mostrou que o checkbox de **Modo econômico** em `web/index.html` estava sem as classes `quiet-section` e `quiet-toggle`, fazendo o CSS global de `#search-config input` renderizá-lo em linha separada acima do rótulo.

- **Correção (`f6b510d`):** ajustamos o bloco em [web/index.html](../web/index.html) para o mesmo padrão de *Horário de silêncio no Telegram*, validamos os 8 testes de interface (`test/web.test.js` e `test/admin-user.test.js`), publicamos em `origin/main` e atualizamos o container na OCI sem alterar `config.json` ou `data/`.

## 5. Validação do primeiro ciclo econômico em produção

Com o modo econômico ativado e salvo pelo `/admin` (confirmando também a escrita correta em `config.json` dentro do container), o monitor iniciou e executou o primeiro ciclo real em produção:

| Indicador em produção | Resultado observado |
|---|---|
| Status do container (`docker compose ps`) | `bot-passagens-dashboard-1` — `healthy` |
| Endpoint `/health?details=1` | `ok: true`, `monitorActive: true`, `phase: "waiting"` |
| Acesso HTTPS (Tailscale Funnel) | Ativo (`Funnel on` → `http://127.0.0.1:3210`) |
| Sincronização Account API (`data/usage.json`) | `syncFailed: false` — reconciliou o contador antigo (`240/240`) para `124` usadas antes do ciclo e `130/240` ao final |
| Renovação do plano SerpAPI | `2027-01-21` (saldo restante na conta sincronizado automaticamente) |
| Orçamento diário (`2026-12-31`) | `6 / 6` consultas utilizadas no ciclo |
| Resultado do ciclo (`data/runtime.json`) | `success` em 13,8 s · `0` falhas de consulta · `0` falhas de alerta · `3` ofertas confirmadas · `1` alerta entregue no Telegram |
| Histórico acumulado (`data/history.jsonl`) | De 552 para 555 registros |
| Agenda e rodízio | `data/schedule.json` e `data/route-order.json` criados com as 2 viagens ativas registradas; próxima verificação da agenda em 6 h (`2027-01-01T00:57:33Z`) |

## 6. Próximos passos e controle contínuo

1. **Acompanhamento dos primeiros ciclos (próximos 3 a 7 dias):** observar no `/admin` a aderência entre saldo estimado e conta SerpAPI, o ritmo da agenda adaptativa (24 h e 48 h conforme a antecedência das viagens ativas), a distribuição de alertas por destinatário e a virada do período em `2027-01-21`.
2. **Validação opcional da SearchApi:** quando houver interesse em ativar o segundo provedor como alternativa manual, configurar `SEARCHAPI_API_KEY` no `.env` da OCI, recriar o container (`docker compose up -d`), definir `Limite local da SearchApi` no `/admin` e executar um ciclo controlado.
3. **Evoluções condicionadas a evidência futura:**
   - **Troca automática de provedores:** avaliar somente após validar SerpAPI e SearchApi em produção com tetos definidos.
   - **Migração JSONL → SQLite:** reavaliar apenas se o volume ultrapassar a faixa atual (5.000 registros / 180 dias) ou aumentar a concorrência de leitura/escrita.
   - **Monitoramento externo de uptime:** opcionalmente cadastrar o endpoint `/health` em serviço externo (ex.: UptimeRobot ou Better Stack).
4. **Rollback rápido (se necessário):** o backup completo anterior à atualização permanece salvo no servidor em `~/backups/bot-passagens-2026-12-31-pre59e6db0`.
