#!/usr/bin/env bash
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/venissoncardoso/bot-passagens.git}"
APP_DIR="${APP_DIR:-$HOME/bot-passagens}"

echo "==> Atualizando pacotes do sistema..."
sudo apt-get update -y
sudo apt-get install -y ca-certificates curl gnupg git

if ! command -v docker >/dev/null 2>&1; then
  echo "==> Instalando Docker Engine + Docker Compose plugin..."
  sudo install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  sudo chmod a+r /etc/apt/keyrings/docker.gpg
  echo \
    "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
    $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
    sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
  sudo apt-get update -y
  sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  sudo usermod -aG docker "$USER"
fi

if ! command -v tailscale >/dev/null 2>&1; then
  echo "==> Instalando Tailscale..."
  curl -fsSL https://tailscale.com/install.sh | sh
fi

if [ ! -d "$APP_DIR/.git" ]; then
  echo "==> Clonando repositório em $APP_DIR..."
  git clone "$REPO_URL" "$APP_DIR"
else
  echo "==> Atualizando repositório em $APP_DIR..."
  git -C "$APP_DIR" pull --ff-only
fi

cd "$APP_DIR"
mkdir -p data

if [ ! -f .env ]; then
  cp .env.example .env
  chmod 600 .env
  cat <<'EOF' >> .env

# Configuração AWS + Tailscale (preencha o IP do Tailscale e sua senha)
DASHBOARD_BIND=127.0.0.1
DASHBOARD_ALLOW_LAN=true
DASHBOARD_USER=admin
DASHBOARD_PASSWORD=
EOF
fi

echo ""
echo "================================================================"
echo "Instalação base concluída em: $APP_DIR"
echo "Próximos passos:"
echo "  1. Conecte esta EC2 ao Tailscale:"
echo "       sudo tailscale up"
echo "  2. Descubra o IP privado do Tailscale desta instância:"
echo "       tailscale ip -4"
echo "  3. Edite $APP_DIR/.env (use o IP do Tailscale em DASHBOARD_BIND e defina DASHBOARD_PASSWORD):"
echo "       nano $APP_DIR/.env"
echo "  4. Reabra a sessão (ou rode 'newgrp docker') e suba o container:"
echo "       cd $APP_DIR && docker compose up -d --build"
echo "================================================================"
