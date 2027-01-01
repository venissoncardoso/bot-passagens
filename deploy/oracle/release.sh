#!/usr/bin/env bash
# Executar na raiz do checkout da versão desejada, no host OCI com Funnel local.
set -euo pipefail
umask 077
exec 9>"$HOME/.radar-deploy.lock"
flock -n 9 || { echo "Outra implantação em andamento." >&2; exit 1; }
tag=${1:?Informe a tag vX.Y.Z}
[[ $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]
[[ $(git rev-parse "refs/tags/$tag^{commit}") == "$(git rev-parse HEAD)" ]]
git diff --quiet HEAD -- . ':(exclude)config.json'
export DASHBOARD_BIND=127.0.0.1
current=$(docker compose ps -q dashboard)
[[ -n $current ]]
old=$(docker inspect -f '{{.Image}}' "$current")
[[ -n $old ]]
docker tag "$old" bot-passagens:rollback
git archive HEAD | docker build -q -t "bot-passagens:$tag" -
candidate=$(docker image inspect -f '{{.Id}}' "bot-passagens:$tag")
[[ -n $candidate ]]
docker run --rm --network none --read-only "bot-passagens:$tag" node -e +  'if ("v"+require("./package.json").version !== process.argv[1]) process.exit(1)' "$tag"
# Verificação prévia com a versão em execução, sem iniciar outro monitor.
docker exec "$current" node --input-type=module -e +  'import {inspectAndBackup} from "./src/recovery-backup.js"; await inspectAndBackup(new URL("file:///app/"))'
deploy() {
  docker tag "$1" bot-passagens:local || return 1
  docker compose up -d --no-build --force-recreate --wait --wait-timeout 100 dashboard || return 1
  local id
  id=$(docker compose ps -q dashboard) || return 1
  [[ -n $id && $(docker inspect -f '{{.Image}}' "$id") == "$1" ]] || return 1
  for attempt in {1..12}; do
    if curl --max-time 4 -fsS http://127.0.0.1:3210/health | grep -qx '{"ok":true}' &&
       curl --max-time 4 -fsS http://127.0.0.1:3210/ready | grep -qx '{"ok":true}'; then
      return 0
    fi
    sleep 5
  done
  return 1
}
if deploy "$candidate"; then
  echo "$tag saudável em loopback."
else
  echo "Falha na implantação. Restaurando imagem anterior." >&2
  if deploy "$old"; then
    echo "Imagem anterior saudável. Dados preservados." >&2
    exit 1
  fi
  echo "Reversão sem confirmação de saúde. Intervenção necessária." >&2
  exit 2
fi
