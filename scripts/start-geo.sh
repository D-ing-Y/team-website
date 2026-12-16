#!/usr/bin/env bash
# 手动运行，启动前请确认当前项目、数据库备份和联问登录卷。
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
bash scripts/init-geo.sh
if [[ ! -e geo-qa/.env && ! -L geo-qa/.env ]]; then
  if command -v node >/dev/null 2>&1; then
    node geo-qa/deploy/init-env.mjs
  else
    # 保持与联问 init-env.mjs 相同的格式，兼容仅安装 Docker 的主机。
    (set -C; for key in API_TOKEN WORKER_TOKEN VAULT_SECRET; do
      printf '%s=%s\n' "$key" "$(openssl rand -hex 32)"
    done > geo-qa/.env)
  fi
fi

qa() {
  (cd geo-qa && docker compose -p "${GEO_QA_PROJECT:-yqt-lianwen}" -f compose.yaml -f compose.integration.yaml "$@")
}
site() {
  docker compose -f compose.yaml -f compose.geo.yaml "$@"
}

qa config --quiet
site config --quiet
build_images() {
  local project="$1"
  shift
  if [[ "${GEO_NPM_MIRROR:-0}" == 1 ]]; then
    "$project" build "$@" --build-arg NPM_CONFIG_REGISTRY=https://registry.npmmirror.com
  else
    "$project" build "$@"
  fi
}

build_images qa --build-arg "GEO_DEBIAN_MIRROR=${GEO_DEBIAN_MIRROR:-0}" \
  --build-arg "GEO_PLAYWRIGHT_MIRROR=${GEO_PLAYWRIGHT_MIRROR:-${GEO_NPM_MIRROR:-0}}"
build_images site
qa up -d --no-build --wait
qa exec -T api node --input-type=module < geo-qa/deploy/check.mjs
site up -d --no-build --wait
site exec -T backend node --input-type=module - http://gateway --connected < scripts/verify-geo.mjs
echo '联问已启动。请在 /admin/dashboard 进入个人工作区。'
