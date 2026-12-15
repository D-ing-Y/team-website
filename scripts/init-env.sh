#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
if [[ "${1:-}" == --enable-admin ]]; then
  [[ -f .env && ! -L .env ]] || { echo '请先初始化普通 .env 文件' >&2; exit 1; }
  for key in EDITOR_DB_PASSWORD ADMIN_KEY; do
    if ! grep -q "^$key=" .env; then
      printf '\n%s=%s\n' "$key" "$(openssl rand -hex 24)" >> .env
    elif grep -q "^$key=$" .env; then
      sed -i "s/^$key=$/$key=$(openssl rand -hex 24)/" .env
    fi
  done
  echo '已补齐编辑配置，重建服务后生效。'
  exit 0
fi
if [[ -e .env || -L .env ]]; then
  echo '已有 .env，保留现有配置。'
  exit 0
fi
seed=false
case "${1:-}" in
  --demo) seed=true ;;
  '') ;;
  *) echo '用法：bash scripts/init-env.sh [--demo | --enable-admin]' >&2; exit 1 ;;
esac
admin_password=$(openssl rand -hex 24)
reader_password=$(openssl rand -hex 24)
set -C
while IFS= read -r line; do
  case "$line" in
    POSTGRES_PASSWORD=*) echo "POSTGRES_PASSWORD=$admin_password" ;;
    APP_DB_PASSWORD=*) echo "APP_DB_PASSWORD=$reader_password" ;;
    EDITOR_DB_PASSWORD=*) echo "EDITOR_DB_PASSWORD=$(openssl rand -hex 24)" ;;
    ADMIN_KEY=*) echo "ADMIN_KEY=$(openssl rand -hex 24)" ;;
    SEED_DEMO=*) echo "SEED_DEMO=$seed" ;;
    *) echo "$line" ;;
  esac
done < .env.example > .env
echo "已生成 .env，SEED_DEMO=$seed"
