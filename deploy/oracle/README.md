# Deploy 24/7 na Oracle Cloud (OCI + Tailscale Funnel)

Este guia coloca o **Radar de Passagens** rodando **24/7 na Oracle Cloud (OCI)** no plano **Always Free** usando **Ubuntu 24.04 LTS (ARM) + Docker + Tailscale Funnel**, com **HTTPS automático** e **modo dividido** (`/` limpo para usuários comuns e `/admin` protegido por senha para o administrador), sem precisar abrir portas web na VCN nem comprar domínio.

---

## Arquitetura e segurança

- **Instância:** Oracle Cloud Always Free **`VM.Standard.A1.Flex`** (Ampere ARM64 — ex.: `1 OCPU`, `2 GB` a `6 GB` RAM, `50 GB` de disco). A imagem `node:22-alpine` é multiarquitetura (`linux/arm64` e `linux/amd64`) e roda nativamente em ARM.
- **Portas públicas abertas na OCI (Security List / VCN):** apenas **SSH (22)** restrito ao **seu IP** (`<SEU_IP>/32`). **Nenhuma** porta `80`, `443` ou `3210` precisa ser aberta no firewall da Oracle nem no `iptables` do Ubuntu.
- **Bind local + Tailscale Funnel:** o container expõe a porta apenas em `127.0.0.1:3210`, e o **Tailscale Funnel** entrega HTTPS válido (`https://<maquina>.<tailnet>.ts.net`) apontando para `127.0.0.1:3210`.
- **Modo dividido (`/` e `/admin`):**
  - **`/`:** versão pública limpa para usuários configurarem sua viagem e vincularem o Telegram em 1 toque (até 10 usuários simultâneos com 1 viagem por usuário comum; múltiplas viagens simultâneas apenas para o administrador).
  - **`/admin`:** suíte completa de administrador protegida por `DASHBOARD_ADMIN_PASSWORD` (cookie `HttpOnly` + `Secure` de 30 dias, proteção contra força bruta) e botão exclusivo **🛠️ Abrir Painel Admin** no `/start` do seu Telegram (`TELEGRAM_CHAT_ID`).
- **Retomada automática e backups:** o container reinicia automaticamente (`restart: unless-stopped`), o monitor retoma respeitando o tempo restante do intervalo (`data/monitor-state.json`), e o bot envia **backup semanal automático** no chat do administrador (além do comando `/backup` sob demanda).

---

## Passo 1 — Criar a instância na Oracle Cloud (OCI)

1. Acesse o [Oracle Cloud Console](https://cloud.oracle.com/) → **Compute** → **Instances** → **Create instance**.
2. Configure os campos principais:
   - **Name:** `radar-passagens`
   - **Placement:** escolha o *Availability Domain* disponível na sua região (ex.: `sa-saopaulo-1` ou `sa-vinhedo-1`).
   - **Image and shape:**
     - **Image:** clique em *Change image* → **Canonical Ubuntu** → **24.04** (Minimal ou padrão).
     - **Shape:** clique em *Change shape* → **Ampere** → **`VM.Standard.A1.Flex`** (*Always Free-eligible*).
       - `1 OCPU` e `2 GB` (ou `6 GB`) de RAM já sobram para o projeto.
       - *Dica:* se aparecer erro `Out of host capacity` ao criar em ARM, tente outro *Availability Domain* ou utilize a opção x86 Always Free (`VM.Standard.E2.1.Micro`).
   - **Networking:** mantenha uma VCN/Subnet pública com **Assign a public IPv4 address** habilitado.
   - **Add SSH keys:** gere um par de chaves no console e clique em **Save private key** (ex.: `radar-passagens.key`) em local seguro no seu PC.
   - **Boot volume:** o padrão Always Free (`47–50 GB`) é mais do que suficiente.
3. Clique em **Create** e aguarde o status ficar **Running**.
4. Copie o **Public IP address** da instância.
5. *(Recomendado)* Restrinja o acesso SSH na VCN:
   - Na página da instância, abra a **Subnet** → **Default Security List** → **Ingress Rules**.
   - Edite a regra da porta `22` (SSH) alterando *Source CIDR* de `0.0.0.0/0` para `<SEU_IP>/32`.
   - **Não** adicione regras de entrada para `80`, `443` ou `3210` — o Tailscale Funnel funciona via túnel de saída.

---

## Passo 2 — Conectar via SSH e instalar Docker + Tailscale + Bot

No PowerShell do seu PC (ajuste o caminho da chave privada `.key` e o IP público da instância OCI):

```powershell
ssh -i "$HOME\Downloads\radar-passagens.key" ubuntu@<IP_PUBLICO_OCI>
```

> **Windows:** se o SSH reclamar de permissões abertas na chave (`UNPROTECTED PRIVATE KEY FILE`), ajuste as permissões do arquivo nas propriedades do Windows deixando acesso apenas ao seu usuário.

Já dentro da instância Oracle, baixe e execute o script de instalação:

```bash
curl -fsSL https://raw.githubusercontent.com/venissoncardoso/bot-passagens/main/deploy/oracle/setup-oci.sh -o setup-oci.sh
bash setup-oci.sh
```

> O script instala Docker Engine, Docker Compose, Tailscale, clona o repositório em `~/bot-passagens`, cria a pasta `data/` e prepara o `.env` com permissão restrita (`chmod 600`).

---

## Passo 3 — Conectar o Tailscale e ativar o Tailscale Funnel (HTTPS)

1. Na instância Oracle, autentique o Tailscale:
   ```bash
   sudo tailscale up
   ```
   Abra o link exibido no terminal e entre com sua conta gratuita do [Tailscale](https://tailscale.com/).
2. No painel do Tailscale, em [DNS Settings](https://login.tailscale.com/admin/dns):
   - Ative **MagicDNS** e **HTTPS Certificates**;
   - Habilite o recurso **Funnel** para sua tailnet (se ainda não estiver ativo nas ACLs).
3. Na instância Oracle, publique a porta local `3210` via Tailscale Funnel em segundo plano:
   ```bash
   sudo tailscale funnel --bg 3210
   ```
   O comando exibirá a URL HTTPS pública da sua instância, no formato:
   ```text
   https://<maquina>.<tailnet>.ts.net
   ```
   Você pode conferir a qualquer momento com:
   ```bash
   tailscale funnel status
   ```

> **Sem alterações de firewall:** como o Tailscale Funnel faz proxy local para `127.0.0.1:3210`, não é necessário alterar `iptables` nem regras da VCN na Oracle Cloud.

---

## Passo 4 — Configurar o `.env` na instância Oracle

Abra o arquivo `.env`:

```bash
nano ~/bot-passagens/.env
```

Preencha suas credenciais, a URL pública gerada no passo 3 e uma senha forte para `/admin`:

```env
SERPAPI_API_KEY=sua_chave_serpapi
TELEGRAM_BOT_TOKEN=seu_token_telegram
TELEGRAM_CHAT_ID=seu_chat_id

# Bind estrito em loopback (o Tailscale Funnel faz proxy HTTPS para 127.0.0.1:3210)
DASHBOARD_BIND=127.0.0.1
DASHBOARD_ALLOW_TAILSCALE_NOAUTH=true

# URL pública HTTPS do Tailscale Funnel e @username do bot (sem o @)
DASHBOARD_PUBLIC_URL=https://<maquina>.<tailnet>.ts.net
TELEGRAM_BOT_USERNAME=seu_bot

# Modo dividido: ativa versão limpa em / e protege /admin com senha forte
DASHBOARD_ADMIN_PASSWORD=sua-senha-forte-de-admin
```

> **Importante:** deixe `DASHBOARD_PASSWORD` (Basic Auth global) **comentada/vazia** quando usar o modo dividido com `DASHBOARD_ADMIN_PASSWORD`, para que os usuários acessem `/` normalmente enquanto `/admin` e todas as rotas administrativas permanecem bloqueadas por autenticação.

Salve no `nano`: `Ctrl+O` → `Enter` → `Ctrl+X`.

---

## Passo 5 — Subir o container e iniciar o monitor 24/7

Ative o grupo `docker` na sessão atual e suba o container:

```bash
newgrp docker
cd ~/bot-passagens
docker compose up -d --build
```

Verifique se o container está saudável (`healthy`):

```bash
docker compose ps
```

Agora teste os acessos no navegador:
- **Página pública de usuários:** `https://<maquina>.<tailnet>.ts.net/`
- **Painel administrativo:** `https://<maquina>.<tailnet>.ts.net/admin` (ou toque em **🛠️ Abrir Painel Admin** enviando `/start` ao seu bot no Telegram)

No `/admin`, teste o botão **Testar Telegram** nas *Configurações avançadas*, configure/revise suas rotas e clique em **Iniciar monitor**.

> **Evite consumo duplicado de cota:** antes de iniciar o monitor na Oracle Cloud, confirme que o monitor foi **parado no PC local** (e em qualquer instância antiga, como a AWS) para não executar dois monitores simultâneos na mesma chave da SerpApi.

---

## Opcional: migrar dados (`config.json` e `data/`) de outro ambiente

Você tem duas formas simples de trazer suas rotas e histórico existentes:

1. **Pelo próprio painel (`/admin`) — mais rápido:**
   - Exporte o backup JSON no painel antigo (ou pelo comando `/backup` no Telegram) e importe em **Restaurar backup** no `/admin` da Oracle Cloud.
2. **Via `scp` (copiando os arquivos direto do PC):**
   Pare o container na Oracle (`docker compose down`), copie pelo PowerShell do PC e suba novamente (`docker compose up -d`):
   ```powershell
   scp -i "$HOME\Downloads\radar-passagens.key" config.json ubuntu@<IP_PUBLICO_OCI>:~/bot-passagens/config.json
   scp -i "$HOME\Downloads\radar-passagens.key" -r data ubuntu@<IP_PUBLICO_OCI>:~/bot-passagens/
   ```

---

## Modo alternativo (opcional): acesso 100% privado via VPN Tailscale (sem link público)

Se preferir **não** expor nenhum endereço público via Funnel e acessar o painel apenas nos seus próprios dispositivos com Tailscale ligado:

1. Desative o Funnel (se estiver ativo):
   ```bash
   sudo tailscale funnel --https=443 off
   ```
2. Descubra o IP privado Tailscale da instância (`tailscale ip -4`, formato `100.x.y.z`).
3. No `.env`, defina `DASHBOARD_BIND=100.x.y.z`, `DASHBOARD_ALLOW_TAILSCALE_NOAUTH=true` e remova `DASHBOARD_PUBLIC_URL` e `DASHBOARD_ADMIN_PASSWORD` (opcionalmente defina `DASHBOARD_USER` e `DASHBOARD_PASSWORD` para Basic Auth).
4. Recrie o container (`docker compose up -d`) e acesse `http://100.x.y.z:3210` com o Tailscale ativado no PC ou celular.

---

## Manutenção e atualizações futuras

Para atualizar o bot na Oracle Cloud com o Funnel apontando para loopback, confira primeiro o [procedimento de reversão e os pré-requisitos](../../docs/fase-13d.md). Use uma tag publicada e confira se o checkout coincide com ela.

```bash
cd ~/bot-passagens
git fetch origin --tags
git merge --ff-only "${TAG:?Defina TAG com a versão publicada}"
bash deploy/oracle/release.sh "$TAG"
```

Comandos úteis de diagnóstico na instância:

```bash
# Status e saúde do container
docker compose ps

# Logs em tempo real
docker compose logs -f

# Status do HTTPS público do Tailscale Funnel
tailscale funnel status
```

---

## Opcional: domínio próprio gratuito com Cloudflare Tunnel (`cloudflared`)

Quando quiser substituir a URL `.ts.net` por um domínio próprio (ex.: `radarpassagens.com.br`) mantendo HTTPS automático e sem abrir portas na VCN:

1. No painel da **Cloudflare Zero Trust** (`Networks → Tunnels → Create a tunnel`), crie um túnel (ex.: `radar-passagens`) e aponte o *Public Hostname* do seu domínio para `http://127.0.0.1:3210`.
2. Na instância Oracle, instale o `cloudflared` como serviço usando o token fornecido pela Cloudflare:
   ```bash
   curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg | sudo tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null
   echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' | sudo tee /etc/apt/sources.list.d/cloudflared.list
   sudo apt-get update && sudo apt-get install -y cloudflared
   sudo cloudflared service install <SEU_TOKEN_DO_TUNEL>
   ```
3. Atualize `DASHBOARD_PUBLIC_URL=https://seu-dominio.com.br` no `~/bot-passagens/.env` e recrie o container (`docker compose up -d`). O servidor libera automaticamente o host configurado em `DASHBOARD_PUBLIC_URL` no modo dividido.

---

## Monitoramento externo de disponibilidade (Uptime)

O servidor expõe dois endpoints leves sem credenciais para monitorar se a VM ou o túnel ficaram fora do ar (ex.: **UptimeRobot**, **Better Stack** ou **Healthchecks**):

- `GET` / `HEAD` `https://<seu-endereco>/health` → retorna `200 OK` com `{"ok":true}`.
- `GET` `https://<seu-endereco>/health?details=1` → retorna `200 OK` com `{"ok":true,"uptimeSeconds":...,"monitorActive":true,"phase":"waiting"}`.

Configure uma checagem gratuita a cada 5 minutos apontando para `/health` com alerta por e-mail ou Telegram. Além disso, o próprio bot executa **rotação automática** de `data/history.jsonl` (até 5.000 cotações / 180 dias), `data/sent-alerts.jsonl` (500 / 180 dias) e `data/calendar.jsonl` (1.000 / 90 dias) ao final de cada ciclo para manter o disco sempre enxuto.
