#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
bash scripts/init-env.sh
[[ -f .env && ! -L .env ]] || exit 1
# 只填空项，保留既有密码、账号归属和演示开关。
ensure_geo_value() {
  local name="$1" prefix="$2" value
  if grep -q "^${name}=." .env; then return; fi
  value="${prefix}$(openssl rand -hex 32)"
  if grep -q "^${name}=$" .env; then
    local temp
    temp=$(mktemp .env.geo.XXXXXX)
    while IFS= read -r line || [[ -n "$line" ]]; do
      if [[ "$line" == "$name=" ]]; then printf '%s=%s\n' "$name" "$value"; else printf '%s\n' "$line"; fi
    done < .env > "$temp"
    mv "$temp" .env
  else
    printf '\n%s=%s\n' "$name" "$value" >> .env
  fi
}
ensure_geo_value GEO_DB_PASSWORD ''
ensure_geo_value GEO_USERS 'site/admin:'
ensure_geo_value GEO_WORKSPACE_SECRET ''
echo '已检查工作区配置。请在本机保管 GEO_USERS 中的个人令牌。'
