# Deploy 24/7 na AWS (EC2 + Tailscale)

Este guia coloca o **Radar de Passagens** rodando **24/7 na AWS** usando **Docker + Tailscale**, sem abrir nenhuma porta web para a internet e sem precisar comprar domínio.

Você acessará o painel pelo **PC e pelo celular (4G/5G ou Wi-Fi)** através da VPN privada gratuita do Tailscale + senha (`Basic Auth`).

---

## Arquitetura e segurança

- **Instância:** Amazon EC2 (`t4g.micro` ARM ou `t3.micro` x86_64 — ambas compatíveis com `node:22-alpine` e elegíveis ao Free Tier / baixo custo).
- **Portas públicas abertas na AWS:** apenas **SSH (22)** restrito ao **seu IP** (nenhuma porta `3210`, `80` ou `443` aberta para a internet).
- **Bind exclusivo no Tailscale:** o Docker vincula `DASHBOARD_BIND=<IP_TAILSCALE>:3210`, então o painel só existe dentro da sua rede privada Tailscale.
- **Autenticação:** usuário e senha via `DASHBOARD_USER` e `DASHBOARD_PASSWORD` no `.env`.

---

## Passo 1 — Criar a instância EC2 no Console da AWS

1. Acesse o [Console EC2](https://console.aws.amazon.com/ec2/) e escolha a região desejada (ex.: `sa-east-1` São Paulo ou `us-east-1` Norte da Virgínia, que costuma ser mais barata).
2. Clique em **Executar instância (Launch instance)**:
   - **Nome:** `radar-passagens`
   - **AMI (Sistema Operacional):** **Ubuntu Server 24.04 LTS**
   - **Arquitetura e tipo de instância:**
     - `64 bits (Arm)` + **`t4g.micro`** *(mais barata e econômica)* **ou**
     - `64 bits (x86)` + **`t3.micro`** *(Free Tier padrão)*
   - **Par de chaves (Key pair):** crie uma chave `.pem` (ex.: `radar-passagens.pem`) e salve em local seguro no seu PC.
   - **Configurações de rede (Security Group):**
     - Marque **Permitir tráfego SSH de → Meu IP** (*My IP*).
     - **Não** marque HTTP nem HTTPS — o acesso ao painel será exclusivamente pelo Tailscale.
   - **Armazenamento:** `15 GB` ou `20 GB` (`gp3`) é mais do que suficiente.
3. Clique em **Executar instância** e aguarde o status ficar **Em execução (Running)**.
4. Copie o **Endereço IPv4 público** da instância.

---

## Passo 2 — Conectar via SSH e instalar Docker + Tailscale + Bot

No PowerShell do seu PC (ajuste o caminho da chave `.pem` e o IP público da EC2):

```powershell
ssh -i "$HOME\Downloads\radar-passagens.pem" ubuntu@<IP_PUBLICO_EC2>
```

Já dentro da EC2, baixe e execute o script de instalação:

```bash
curl -fsSL https://raw.githubusercontent.com/venissoncardoso/bot-passagens/main/deploy/aws/setup-ec2.sh -o setup-ec2.sh
bash setup-ec2.sh
```

> O script instala Docker Engine, Docker Compose, Tailscale, clona o repositório em `~/bot-passagens` e cria o `.env` com permissão restrita (`chmod 600`).

---

## Passo 3 — Conectar o Tailscale (EC2 + celular + PC)

1. Na EC2, rode:
   ```bash
   sudo tailscale up
   ```
   Abra o link exibido no terminal e entre com sua conta gratuita do [Tailscale](https://tailscale.com/) (Google, GitHub ou Microsoft).
2. Pegue o IP privado do Tailscale da sua EC2 (formato `100.x.y.z`):
   ```bash
   tailscale ip -4
   ```
3. Instale o app **Tailscale** no seu **celular** (Android/iOS) e no seu **PC** usando a **mesma conta**, e ative a chave do Tailscale.

---

## Passo 4 — Configurar o `.env` na EC2

Ainda na EC2, abra o arquivo `.env`:

```bash
nano ~/bot-passagens/.env
```

Preencha suas credenciais e o IP do Tailscale obtido no passo 3:

```env
SERPAPI_API_KEY=sua_chave_serpapi
TELEGRAM_BOT_TOKEN=seu_token_telegram
TELEGRAM_CHAT_ID=seu_chat_id

DASHBOARD_BIND=100.x.y.z
DASHBOARD_ALLOW_TAILSCALE_NOAUTH=true
```

> Se quiser exigir também usuário e senha além do Tailscale, basta definir `DASHBOARD_USER=admin` e `DASHBOARD_PASSWORD=sua-senha-forte` no `.env`.

Salve no `nano`: `Ctrl+O` → `Enter` → `Ctrl+X`.

---

## Passo 5 — Subir o painel e iniciar o monitor 24/7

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

Agora, com o **Tailscale ativado no celular ou no PC**, abra no navegador:

```text
http://<IP_TAILSCALE_DA_EC2>:3210
```

Entre com `DASHBOARD_USER` e `DASHBOARD_PASSWORD`, teste o botão **Testar Telegram** nas *Configurações avançadas*, configure sua viagem e toque em **Iniciar monitor**!

> **Importante:** antes de ligar o monitor na AWS, **pare o monitor do seu PC local** (`docker compose down` no PC ou botão *Parar monitor* no painel local) para não executar dois monitores simultâneos consumindo o dobro da sua cota da SerpApi.

---

## Opcional: copiar sua viagem e histórico atuais do PC para a EC2

Se quiser levar o `config.json` e o histórico (`data/`) já coletados no seu PC para a EC2, pare o container na EC2 (`docker compose down`), copie pelo PowerShell do PC e suba novamente:

```powershell
scp -i "$HOME\Downloads\radar-passagens.pem" config.json ubuntu@<IP_PUBLICO_EC2>:~/bot-passagens/config.json
scp -i "$HOME\Downloads\radar-passagens.pem" -r data ubuntu@<IP_PUBLICO_EC2>:~/bot-passagens/
```

---

## Opcional: link público HTTPS somente leitura (Tailscale Funnel)

Se quiser compartilhar um link HTTPS público (`https://<maquina>.<tailnet>.ts.net`) para qualquer pessoa ver as ofertas, filtros e gráficos **sem login e sem poder alterar configurações nem gastar sua cota**:

1. Ative **HTTPS Certificates** e **Funnel** em `https://login.tailscale.com/admin/dns`.
2. Adicione `PUBLIC_READONLY_PORT=3211` ao `.env` na EC2 e recrie o container (`docker compose up -d`).
3. Ative o Funnel apontando exclusivamente para a porta somente leitura `3211`:
   ```bash
   sudo tailscale funnel --bg 3211
   ```
   - Visitantes abrem `https://<maquina>.<tailnet>.ts.net` (somente leitura, sem botões de admin).
   - Você continua administrando tudo em `http://<IP_TAILSCALE>:3210` (acessível só nos seus dispositivos Tailscale).

## Manutenção e atualizações futuras

Para atualizar a versão na EC2 sempre que houver novidades no GitHub:

```bash
cd ~/bot-passagens
git pull --ff-only
docker compose up -d --build
```

Para ver os logs em tempo real:

```bash
docker compose logs -f
```
