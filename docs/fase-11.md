# Fase 11 — Supervisão e recuperação

## Saúde e incidentes

O painel principal supervisiona o monitor que ele próprio iniciou. Em **Configurações avançadas → Saúde operacional**, o administrador pode consultar a última verificação, a cópia diária e os 50 eventos mais recentes. O histórico fica em `data/operations.json`. O modo de demonstração e o servidor secundário não iniciam uma segunda supervisão.

- `GET /health` confirma que o painel HTTP responde. Continua sendo a verificação básica do Docker.
- `GET /ready` responde 200 ou 503 com apenas um indicador booleano. Uma pausa manual ou encerramento normal não é uma pane. Um processo externo não é supervisionado. A resposta também indica indisponibilidade se o supervisor não atualizar o estado por três minutos ou se a verificação de integridade falhar.
- O monitor envia sinal de vida a cada 20 segundos. A supervisão verifica o estado a cada 30 segundos. Detecta ausência de sinal por dois minutos, atraso superior a cinco minutos na agenda ou 15 minutos sem progresso durante uma busca. Uma espera programada de várias horas é normal.
- Em caso de queda inesperada ou travamento, o painel tenta retomar o monitor com `--resume`. Há um intervalo mínimo de dois minutos entre tentativas e um teto de três reinícios em uma hora. Os limites ficam gravados em disco. A recuperação não encerra processos externos e respeita a parada manual.
- O canal administrativo do Telegram recebe avisos de falha e recuperação se as credenciais estiverem configuradas. A indisponibilidade da própria VM, da internet ou do Telegram pode impedir esse aviso. O supervisor não reinicia a VM nem o Docker.

## Backups locais

A cada hora, o painel verifica a legibilidade dos arquivos JSON e JSONL conhecidos, a configuração e os contadores de consultas. A inspeção aguarda a liberação da trava de ciclo. Uma trava ocupada por mais de 30 minutos gera incidente. Falhas de integridade geram nova tentativa em cinco minutos.

A primeira verificação bem-sucedida de cada dia UTC cria uma cópia compactada em `data/backups/radar-AAAA-MM-DD.json.gz`. São mantidas sete cópias diárias. Antes de remover as mais antigas, o painel descompacta a cópia, verifica o SHA-256 e valida o conteúdo. Os limites são 16 MiB para o conjunto de arquivos de entrada e 32 MiB para o pacote descompactado.

A cópia inclui configuração, históricos, agenda, alertas, contadores e preferências de inicialização. Não inclui `.env`, travas, estado transitório de execução e o próprio diretório de backups. Os arquivos contêm informações pessoais das viagens e não são criptografados. Guarde uma cópia protegida fora da VM e preserve as credenciais separadamente. A verificação detecta corrupção acidental e não autentica a origem.

### Exercício de restauração

Use apenas pacotes de origem confiável. Substitua a data no exemplo. O primeiro comando verifica o arquivo e o segundo extrai uma cópia em uma pasta nova fora do repositório.

```sh
npm run backup:verify -- data/backups/radar-2027-01-01.json.gz
npm run backup:verify -- data/backups/radar-2027-01-01.json.gz ../radar-recuperacao
```

A ferramenta recusa um destino existente. Não substitui arquivos em produção. Antes de recuperar uma instalação, pare o monitor, salve o estado atual, verifique os saldos reais, revise o estado de início automático e as permissões, e confirme que não haverá dois monitores com a mesma conta. O pacote diário é separado do backup JSON exportado pelo painel.

## Verificação externa opcional

O fluxo `.github/workflows/uptime.yml` fica desativado enquanto a variável de repositório `RADAR_PUBLIC_URL` estiver vazia. Após implantar a versão com `/ready`, configure a origem HTTPS pública sem credenciais, confira a franquia do GitHub Actions e execute o fluxo manualmente para validar. A agenda prevê uma execução a cada 15 minutos, sujeita a atrasos. O fluxo tenta cada endpoint até três vezes. Falhas aparecem no Actions e os avisos dependem das preferências da conta no GitHub. Não há chaves de Telegram nesse fluxo.

## Implantação

Antes da atualização, preserve a imagem anterior e faça backup integral do ambiente. Depois, confira o estado do contêiner, `/health`, `/ready`, o histórico administrativo e a primeira cópia diária. Teste a extração em diretório separado. Evite simular quedas no monitor de produção.
