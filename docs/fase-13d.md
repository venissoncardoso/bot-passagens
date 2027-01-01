# Fase 13D — Continuidade e recuperação do Radar

## Ativar a cópia externa

O supervisor verifica os dados de hora em hora e conserva as sete últimas cópias diárias locais em `data/backups`. Uma vez por dia UTC, restaura em diretório temporário, compara todos os arquivos com a cópia verificada e remove o diretório de teste. A pasta criada no teste não inicia o monitor.

O WebDAV começa desligado. Para ativá-lo, prepare uma pasta HTTPS exclusiva, fora da VM, com uma conta própria para o Radar. Ela precisa aceitar autenticação Basic sobre TLS, PUT condicional e GET sem redirecionamentos. Use retenção e versionamento no destino. O Radar não apaga cópias externas. Verifique o espaço disponível e a capacidade de recuperar arquivos sem acesso à VM.

1. Gere 32 bytes aleatórios, por exemplo com `openssl rand -hex 32` em terminal privado. Guarde a chave de 64 caracteres hexadecimais em um cofre independente da VM. Mantenha as chaves anteriores enquanto existirem cópias que dependam delas.
2. No `.env` privado da OCI, preencha `BACKUP_WEBDAV_URL` com a URL final da pasta, sem usuário, senha ou parâmetros. Preencha `BACKUP_WEBDAV_USER`, `BACKUP_WEBDAV_PASSWORD` e `BACKUP_KEY_HEX`. Só então defina `BACKUP_WEBDAV_ENABLED=true`. Não envie os valores pelo chat ou pelo Git.
3. Recrie o serviço na implantação. Confirme a indicação **WebDAV verificado** no painel. A primeira execução diária pode levar até uma hora. Se o destino mudar, confira uma nova cópia no dia seguinte.

O pacote `radar-AAAA-MM-DD.radar` usa AES-256-GCM com nonce aleatório por gravação. O envio usa [If-None-Match](https://www.rfc-editor.org/rfc/rfc9110.html#name-if-none-match) para evitar substituir uma cópia diária. Após um PUT bem-sucedido ou resposta 412, o Radar baixa, autentica, descriptografa e compara o pacote com a origem antes de testar a extração. Uma divergência demanda investigação. Preserve as duas versões. A cópia local compactada permanece sem criptografia e deve ficar restrita no host.

## Monitoramento

Em GitHub Actions, configure a variável de repositório `RADAR_PUBLIC_URL` com a origem HTTPS do Funnel. Execute **Disponibilidade do Radar** manualmente e confirme a próxima execução agendada. Verifique as preferências de notificação de falhas do GitHub. O workflow tenta os dois endpoints a cada 15 minutos, sujeito aos atrasos do agendador. A ausência da variável gera falha explícita.

Uma falha do teste diário afeta `/ready`, preserva a resposta de `/health` e registra o incidente no supervisor. O supervisor tenta avisar o administrador pelo Telegram e repete o teste após 15 minutos. O estado volta ao normal quando o teste passa. Um servidor desligado depende do monitor externo para detecção.

## Recuperar em outro host

1. Isole a instalação anterior e confirme que só uma instância poderá enviar alertas. Baixe uma cópia para um host confiável com a versão compatível do projeto e Node. Obtenha a chave correspondente no cofre e carregue apenas `BACKUP_KEY_HEX` no ambiente do processo.
2. Execute `npm run backup:verify -- radar-AAAA-MM-DD.radar`. Depois extraia com `npm run backup:verify -- radar-AAAA-MM-DD.radar ./recuperacao-nova`. O destino deve estar ausente. Para cópias locais, use o arquivo `.json.gz`. Em caso de falha, tente um dia anterior sem sobrescrever arquivos.
3. Confira a configuração, os arquivos JSONL, os contadores de uso e os alertas enviados. A cópia diária pode ter até um dia de defasagem ou mais se houver falhas. Reconcile o consumo posterior, especialmente os créditos finitos da SearchApi. Não zere contadores para liberar buscas.
4. Com o serviço parado, preserve os dados anteriores separadamente. Instale o conteúdo recuperado em uma pasta limpa, restitua o `.env` pelo cofre e confira a propriedade dos volumes para o usuário Node. O pacote não inclui credenciais de ambiente, travas ou processos. Revise `data/monitor-state.json` e mantenha `autoStart` falso até concluir a validação.
5. Inicie o painel, confira a autenticação, as rotas, a agenda e os saldos. Valide `/health` e `/ready` localmente e pelo Funnel. Retome um único monitor. Confira o próximo ciclo, as notificações e o backup seguinte. Registre a duração da recuperação e a defasagem observada.

## Implantação e reversão na OCI

Use [release.sh](../deploy/oracle/release.sh) apenas em instalação existente com um dashboard saudável, mesmo projeto Compose, volumes compatíveis, imagem `bot-passagens:local` e Funnel para `127.0.0.1:3210`. Requer Bash, flock, curl, Git e Docker Compose com suporte a `--wait`. O script força loopback na implantação e na reversão. Grave também `DASHBOARD_BIND=127.0.0.1` no `.env` para que futuros comandos Compose independentes mantenham esse endereço. Confira as regras de entrada da OCI e limite o SSH às origens administrativas. A porta 3211 deve continuar local.

Mantenha o `.env` em 600. Confira o UID do usuário Node antes de restringir arquivos existentes. A nova máscara 077 limita as permissões de arquivos novos no Linux. Não corrige permissões anteriores. Guarde uma cópia recente dos volumes e do ambiente antes da troca. A inspeção do script valida a cópia diária e não a substitui por uma captura do momento.

Com o checkout na tag publicada, execute `bash deploy/oracle/release.sh "$TAG"`. O script verifica a tag e a versão, constrói usando a árvore Git, guarda a imagem anterior e testa a saúde e a prontidão locais. Retorno 0 indica sucesso, 1 indica falha de preparação ou reversão confirmada após falha da nova imagem, e 2 indica que a reversão não confirmou a saúde. Confira sempre o log e o endpoint externo. A reversão restaura a imagem, preserva os volumes e não altera a referência Git. Em caso de falha, alinhe o checkout à imagem em uso antes da próxima implantação. Migrações de dados incompatíveis exigem plano próprio.
