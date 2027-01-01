# Radar de Passagens — Relatório da Entrega v2.7.2 (1 de janeiro de 2027)

**Projeto** `bot-passagens` · **Branch** `main` · **Versão** `v2.7.2` (`4b58a09`) · **Referência anterior** [auditoria-v2.7.0.md](./auditoria-v2.7.0.md)

**Situação ao fim da sessão** — As correções de código, testes e hardening levantadas na auditoria da `v2.7.0` foram integradas sobre a `v2.7.1` (`7309a93`, PRs #1 e #2), validadas por 242 testes automatizados e pelo CI do GitHub, implantadas em produção na Oracle Cloud via `deploy/oracle/release.sh` e endurecidas com `deploy/oracle/protect-files.sh`. O serviço permanece `healthy`, com o monitor contínuo ativo (`waiting`) e validado externamente pelo workflow **Disponibilidade do Radar**.

## 1. Controle de versões e histórico consolidado

| Versão / Commit | Referência | Escopo |
|---|---|---|
| `v2.7.0` | `3d18d62` | Favoritos, comparação e avisos locais nos painéis (Fase 15) |
| `v2.7.1` | `7309a93` | PR #1 (confiabilidade, persistência, supervisor) e PR #2 (usabilidade do painel) |
| Auditoria v2.7.0 | `fa9a673` | Registro da auditoria de produção e ciclo automático observado |
| Correções da auditoria | `32071ee` | 11 arquivos (`+265` / `-36`): concorrência entre abas, favoritos vencidos, consumo parcial, `--drill` e hardening |
| Consolidação `v2.7.2` | `4b58a09` | Atualização de `package.json` para `2.7.2` e tag anotada `v2.7.2` |

## 2. Entregas técnicas da v2.7.2

1. **Preferências concorrentes entre abas e retenção de avisos (`web/offer-tools.js`, `web/user.js`, `test/offer-tools.test.js`):**
   - Persistência coordenada por `navigator.locks` (com mesclagem segura sobre leitura atualizada como fallback) e sincronização entre abas via evento `storage` com debounce de 300 ms.
   - Retenção de 30 dias (`readAt`) para avisos lidos, superando a limitação fixa de 500 entradas sem quebrar o formato anterior salvo no navegador.
2. **Visibilidade de favoritos com cotação vencida (`web/offer-tools.js`, `web/user.js`):**
   - Favoritos cujas tarifas deixam de ser atuais (>24 h) passam a aparecer separados como **Cotação vencida**, exibindo a última observação registrada (data e preço) e aviso de disponibilidade não confirmada, sem disparar consultas adicionais.
3. **Conciliação de dias parciais no consumo (`src/consumption.js`, `src/quotas.js`, `web/consumption.js`, `test/consumption.test.js`):**
   - Integração do contador diário da SerpAPI (`todayCounter`) ao relatório analítico (`todayRecorded`), exibindo aviso explícito quando há diferença por início parcial da série sem inventar rateio por viagem.
4. **Verificação independente de backup e hardening (`src/verify-backup.js`, `src/webdav-backup.js`, `scripts/verify-windows-backup.ps1`, `deploy/oracle/protect-files.sh`):**
   - Adicionado modo `--drill` em `src/verify-backup.js` via `verifyRestoration` (extração em diretório temporário, comparação byte a byte e limpeza).
   - Criado `scripts/verify-windows-backup.ps1` para validação no Windows com chave protegida via DPAPI (sem expor `BACKUP_KEY_HEX` na linha de comando).
   - Criado `deploy/oracle/protect-files.sh` para restringir permissões no host OCI validando leitura e escrita do usuário `node` dentro do contêiner.

## 3. Verificações automatizadas e produção

| Verificação | Resultado |
|---|---|
| Suíte local combinada (`node --test`, Node.js 26.15.1) | 242 aprovados, 0 falhas, 0 ignorados (~11,9 s) |
| GitHub Actions — `Tests` (`main` e tag `v2.7.2`) | `success` (runs `53202283311` e `53202283242`: Ubuntu/Windows, Node 22/24, `test/release.sh` e smoke test Docker) |
| Implantação na OCI (`bash deploy/oracle/release.sh v2.7.2`) | Backup prévio executado, imagem anterior preservada como `bot-passagens:rollback`, `v2.7.2 saudável em loopback.` |
| Hardening na OCI (`bash deploy/oracle/protect-files.sh`) | `config.json` `640`, `data/` `750`, `.env` `600`, `data/*.json(l)` com `go-rwx`; leitura/escrita confirmadas no contêiner |
| Saúde interna (`docker compose ps`, `/health?details=1`, `/ready`) | `bot-passagens-dashboard-1` `healthy` em loopback (`127.0.0.1:3210-3211`), `monitorActive: true`, `phase: "waiting"`, `/ready` `{"ok":true}` |
| Monitoramento externo (`Disponibilidade do Radar`) | Run `53203250094` (`workflow_dispatch`) — `success`, validando `/health` e `/ready` via HTTPS |

## 4. Achados operacionais e pendências privadas

1. **Agendador `schedule` do GitHub Actions:** embora `RADAR_PUBLIC_URL` esteja configurada e as execuções manuais (`workflow_dispatch`) passem consistentemente, não houve disparo automático por `schedule` na janela de 5h30 observada em 01/01/2027 (após um `skipped` anterior à criação da variável). O comportamento reflete atrasos/descartes conhecidos de crons frequentes em repositórios gratuitos; recomenda-se manter um monitor dedicado externo (ex.: UptimeRobot ou Better Stack) apontando para `/health` e `/ready` como camada primária de alerta de indisponibilidade.
2. **Rotação da credencial `FLIGHTPOWERS_API_KEY` (RapidAPI):** permanece como ação privada do operador (gerar nova chave no painel RapidAPI, revogar a anterior, atualizar no `.env` da OCI e recriar o serviço com `docker compose up -d --no-build`).
3. **Execução do drill de backup no Windows (`scripts/verify-windows-backup.ps1`):** o script atual requer PowerShell 7 (`pwsh`, devido ao uso de `$IsWindows`); caso seja executado em hosts apenas com Windows PowerShell 5.1, avaliar adaptação de compatibilidade ou instalação do `pwsh`.
4. **Retenção de 7 dias dos backups diários:** continuar acompanhando a rotação local em `data/backups` e as cópias criptografadas no WebDAV ao longo da primeira semana completa.
