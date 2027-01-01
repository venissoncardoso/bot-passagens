#!/usr/bin/env bash
# Executar como operador do checkout, com o dashboard da OCI em execução.
set -euo pipefail
[[ $(id -u) != 0 && $(git rev-parse --show-toplevel) == "$PWD" ]]
[[ -f config.json && -d data && -f .env ]]
for path in config.json data .env; do
  [[ ! -L "$path" ]]
done
[[ $(stat -c %h config.json) == 1 && $(stat -c %h .env) == 1 && -O .env ]]
service_uid=$(docker compose exec -T dashboard id -u </dev/null)
[[ "$service_uid" =~ ^[1-9][0-9]*$ ]]
for path in config.json data; do
  [[ $(stat -c %u "$path") == "$service_uid" ]]
done
group=$(id -g)
[[ $(id -gn) == "$(id -un)" ]]
sudo -n chgrp "$group" config.json data
sudo -n chmod 640 config.json
sudo -n chmod 750 data
chmod 600 .env
sudo -n find data -maxdepth 1 -type f -uid "$service_uid" -links 1 \
  \( -name '*.json' -o -name '*.jsonl' \) -perm /077 -exec chmod go-rwx -- {} +
test -r config.json
docker compose exec -T dashboard sh -ec '
  test -r config.json && test -w config.json
  test -w data && test -x data
  for path in data/*.json data/*.jsonl; do
    if test -f "$path"; then test -r "$path"; test -w "$path"; fi
  done
' </dev/null
stat -c '%n %a' config.json data .env
