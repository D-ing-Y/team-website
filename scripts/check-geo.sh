#!/usr/bin/env bash
# Isolated cross-system regression. No live keys, paid calls, DB volumes or host ports.
set -euo pipefail
cd "$(dirname "$0")/.."
project="geo-check-$(openssl rand -hex 6)"
for name in CHECK_DB_PASSWORD CHECK_READER CHECK_WRITER CHECK_COLLECTOR CHECK_APP CHECK_KEY CHECK_ADMIN CHECK_SECOND; do
  export "$name=$(openssl rand -hex 32)"
done
digest() { node -p "require('node:crypto').createHash('sha256').update(process.env[process.argv[1]]).digest('hex')" "$1"; }
export CHECK_CUSTOMER="$(node -p 'crypto.randomUUID()')"
export CHECK_DIGEST="$(digest CHECK_KEY)"
export CHECK_ADMIN_DIGEST="$(digest CHECK_ADMIN)"
check_compose() {
  docker compose --env-file /dev/null --project-directory "$PWD" -f scripts/geo-check.compose.yaml -p "$project" "$@"
}
check_compose config --quiet
trap 'check_compose down' EXIT
check_compose build
check_compose up -d --wait --no-build storage website
for pass in 1 2; do
  check_compose run --rm --no-deps migrate
  check_compose run --rm --no-deps site-migrate
done
CHECK_CUSTOMER="$(node -p 'crypto.randomUUID()')" CHECK_DIGEST="$(digest CHECK_SECOND)" check_compose run --rm --no-deps migrate
check_compose run --rm --no-deps collector node --test test/geo.test.mjs
check_compose run --rm --no-deps collector node test/replay.mjs
check_compose up -d --no-build --wait detector backend collector gateway
check_compose exec -T detector node --input-type=module < scripts/check-geo-workbench.mjs
check_compose exec -T detector node --input-type=module < scripts/check-geo-flow.mjs
check_compose exec -T backend node --input-type=module - http://gateway --connected < scripts/verify-geo.mjs
check_compose stop collector detector
check_compose run --rm --no-deps detector bash -ec 'Xvfb "$DISPLAY" -screen 0 1440x1000x24 -nolisten tcp -noreset & npm run typecheck && node --import tsx --test test/managed.test.ts && node --import tsx test/managed-replay.ts'
check_compose run --rm --no-deps detector bash -ec 'Xvfb "$DISPLAY" -screen 0 1440x1000x24 -nolisten tcp -noreset & Xvfb :98 -screen 0 900x680x24 -nolisten tcp -noreset & TEST_LIVE_DESKTOP=1 node --import tsx --test test/live-desktop.test.ts test/recovery.test.ts && node --import tsx test/managed-live.ts'
