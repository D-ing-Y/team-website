#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../apps/website"
umask 077
seed=false
case "${1:-}" in
  --demo) seed=true ;;
  --enable-admin|--enable-geo)
    [[ -f .env && ! -L .env ]] || { echo '请先初始化普通 .env 文件' >&2; exit 1; }
    # 旧站只补缺失或空白的独立密码。保留原卷对应的角色密码，不能重新生成。
    keys=(EDITOR_DB_PASSWORD)
    if [[ "$1" == --enable-geo ]]; then keys+=(GEO_DB_PASSWORD GEO_RELAY_KEY); fi
    tmp=$(mktemp .env.upgrade.XXXXXXXX)
    trap 'rm -f "$tmp"' EXIT
    awk -v keys="${keys[*]}" '
      function fill(key,    cmd, value) {
        cmd = "openssl rand -hex " (key == "GEO_RELAY_KEY" ? 32 : 24)
        if ((cmd | getline value) != 1 || close(cmd) != 0) exit 1
        print key "=" value
      }
      BEGIN { n=split(keys, names); for (i=1; i<=n; i++) wanted[names[i]]=1 }
      {
        key=$0
        sub(/^[[:space:]]*(export[[:space:]]+)?/, "", key)
        sub(/[[:space:]]*=.*/, "", key)
        if (key in wanted) {
          if (seen[key]++) { print "配置重复 " key > "/dev/stderr"; exit 1 }
          value=$0
          sub(/^[^=]*=[[:space:]]*/, "", value)
          if (value == "") { fill(key); next }
        }
        print
      }
      END { for (i=1; i<=n; i++) if (!(names[i] in seen)) fill(names[i]) }
    ' .env > "$tmp"
    mv "$tmp" .env
    echo '已检查并补齐配置，重建服务后生效。'
    exit 0 ;;
  '') ;;
  *) echo '用法 bash scripts/init-env.sh [--demo | --enable-admin | --enable-geo]' >&2; exit 1 ;;
esac
if [[ -e .env || -L .env ]]; then
  echo '已有 .env，保留现有配置。'
  exit 0
fi
if [[ -e ../../.env || -L ../../.env ]]; then
  echo '检测到旧版 .env。请按 docs/geo-repository.md 沿用原配置和 Compose 项目名。' >&2
  exit 1
fi
set -C
while IFS= read -r line; do
  case "$line" in
    POSTGRES_PASSWORD=*|APP_DB_PASSWORD=*|EDITOR_DB_PASSWORD=*|GEO_DB_PASSWORD=*)
      secret=$(openssl rand -hex 24)
      printf '%s=%s\n' "${line%%=*}" "$secret" ;;
    GEO_RELAY_KEY=*)
      relay=$(openssl rand -hex 32)
      printf 'GEO_RELAY_KEY=%s\n' "$relay" ;;
    SEED_DEMO=*) echo "SEED_DEMO=$seed" ;;
    *) printf '%s\n' "$line" ;;
  esac
done < .env.example > .env
echo "已生成 .env，SEED_DEMO=$seed"
