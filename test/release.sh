#!/usr/bin/env bash
# Simulação fechada. Não usa Docker, rede, repositório nem dados do host.
set -eu
home=$(mktemp -d)
trap 'rm -f "$home/.radar-deploy.lock" "$home/image"; rmdir "$home"' EXIT
export HOME="$home"
flock() { return 0; }
sleep() { return 0; }
git() {
  case "$1" in
    rev-parse) echo commit ;;
    diff|archive) return 0 ;;
    *) return 99 ;;
  esac
}
docker() {
  case "$1 $2" in
    'compose ps') echo dashboard ;;
    'compose up') [[ $DASHBOARD_BIND == 127.0.0.1 ]] ;;
    'inspect -f') cat "$HOME/image" ;;
    'image inspect') echo candidate ;;
    'tag '*) if [[ $3 == bot-passagens:local ]]; then echo "$2" > "$HOME/image"; fi ;;
    'exec '*) [[ $5 == -e && $6 == 'import '* && $# == 6 && $scenario != backup_failure ]] ;;
    'run --rm') [[ $8 == -e && $9 == 'if ('* && $# == 10 ]] ;;
    'build -q') return 0 ;;
    *) return 99 ;;
  esac
}
curl() {
  if [[ ${!#} == */ready && ( $scenario == both_fail || ( $scenario == failed && $(cat "$HOME/image") == candidate ) ) ]]; then
    return 22
  fi
  echo '{"ok":true}'
}
export -f docker git curl sleep flock
for scenario in success failed both_fail backup_failure; do
  export scenario
  echo previous > "$home/image"
  rc=0
  bash deploy/oracle/release.sh v2.5.0 || rc=$?
  case "$scenario" in
    success) [[ $rc == 0 && $(cat "$home/image") == candidate ]] ;;
    failed|backup_failure) [[ $rc == 1 && $(cat "$home/image") == previous ]] ;;
    both_fail) [[ $rc == 2 && $(cat "$home/image") == previous ]] ;;
  esac
done
