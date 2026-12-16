#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
if [[ -e .env || -L .env ]]; then
  echo '已有 .env，保留现有配置。'
  exit 0
fi
seed=false
case "${1:-}" in
  --demo) seed=true ;;
  '') ;;
  *) echo '用法：bash scripts/init-env.sh [--demo]' >&2; exit 1 ;;
esac
admin_password=$(openssl rand -hex 24)
reader_password=$(openssl rand -hex 24)
writer_password=$(openssl rand -hex 24)
geo_token=$(openssl rand -hex 32)
set -C
while IFS= read -r line; do
  case "$line" in
    POSTGRES_PASSWORD=*) echo "POSTGRES_PASSWORD=$admin_password" ;;
    APP_DB_PASSWORD=*) echo "APP_DB_PASSWORD=$reader_password" ;;
    GEO_DB_PASSWORD=*) echo "GEO_DB_PASSWORD=$writer_password" ;;
    GEO_TOKEN=*) echo "GEO_TOKEN=$geo_token" ;;
    SEED_DEMO=*) echo "SEED_DEMO=$seed" ;;
    *) echo "$line" ;;
  esac
done < .env.example > .env
echo "已生成 .env，SEED_DEMO=$seed"
