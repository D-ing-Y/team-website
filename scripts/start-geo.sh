#!/usr/bin/env bash
# 手动运行，启动前请确认当前项目、数据库备份和联问登录卷。
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
bash scripts/init-geo.sh "$@"

qa() {
  (cd apps/geo-server && docker compose -p "${GEO_QA_PROJECT:-yqt-lianwen}" -f compose.yaml -f compose.integration.yaml "$@")
}
site() {
  (cd apps/website && docker compose -f compose.yaml -f compose.geo.yaml "$@")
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

build_images qa --build-arg "CHROMIUM_BASE=${CHROMIUM_BASE:-browser-install}" --build-arg "GEO_DEBIAN_MIRROR=${GEO_DEBIAN_MIRROR:-0}" \
  --build-arg "GEO_PLAYWRIGHT_MIRROR=${GEO_PLAYWRIGHT_MIRROR:-${GEO_NPM_MIRROR:-0}}"
build_images site
qa up -d --no-build --wait
qa exec -T api node --input-type=module < apps/geo-server/deploy/check.mjs
site up -d --no-build --wait
site exec -T backend node --input-type=module - http://gateway --connected < scripts/verify-geo.mjs
echo 'GEO 已启动。工作台 /admin/geo，维护站默认 http://127.0.0.1:3001/。'
