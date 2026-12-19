#!/usr/bin/env bash
# Isolated cross-system regression. No live keys, paid calls, DB volumes or host ports.
set -euo pipefail
cd "$(dirname "$0")/.."
project="geo-check-$(openssl rand -hex 6)"
for name in CHECK_DB_PASSWORD CHECK_READER CHECK_WRITER CHECK_COLLECTOR CHECK_APP CHECK_KEY CHECK_ADMIN CHECK_SECOND CHECK_EDITOR CHECK_RELAY SITE_ADMIN_PASSWORD; do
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
# An outdated bootstrap file must not replace an existing customer's name or key.
# Subsequent workbench tests authenticate with the original credential.
CHECK_DIGEST="$(digest CHECK_RELAY)" check_compose run --rm --no-deps -e GEO_CUSTOMER_NAME=禁止覆盖 migrate
check_compose exec -T storage psql -U postgres -d geo_test_check -Atc \
  "SELECT count(*) FROM customers WHERE name='云帆科技馆' AND kind='production'" | grep -qx 1
CHECK_CUSTOMER="$(node -p 'crypto.randomUUID()')" CHECK_DIGEST="$(digest CHECK_SECOND)" check_compose run --rm --no-deps migrate
check_compose run --rm --no-deps collector node --test test/geo.test.mjs test/mentions.test.mjs
check_compose run --rm --no-deps collector node test/replay.mjs
check_compose up -d --no-build --wait detector backend collector gateway
# Initialize only the disposable site's primary account. Do not print the invite, password or cookie.
check_compose exec -T -e SITE_ADMIN_PASSWORD backend node --input-type=module <<'INIT'
import assert from 'node:assert/strict';
import {invite, setPassword} from './dist/accounts.js';
assert.equal(process.env.PGDATABASE, 'geo_test_check');
await setPassword('admin', process.env.SITE_ADMIN_PASSWORD, invite('admin', false));
INIT
check_compose exec -T -e SITE_ADMIN_PASSWORD detector node --input-type=module < scripts/check-geo-workbench.mjs
check_compose exec -T -e SITE_ADMIN_PASSWORD detector node --input-type=module < scripts/check-geo-flow.mjs
check_compose exec -T -e SITE_ADMIN_PASSWORD backend node --input-type=module - http://gateway --connected < scripts/verify-geo.mjs
check_compose stop collector detector
check_compose run --rm --no-deps detector bash -ec 'Xvfb "$DISPLAY" -screen 0 1440x1000x24 -nolisten tcp -noreset & npm run typecheck && node --import tsx --test test/managed.test.ts && node --import tsx test/managed-replay.ts'
check_compose run --rm --no-deps detector bash -ec 'Xvfb "$DISPLAY" -screen 0 1440x1000x24 -nolisten tcp -noreset & Xvfb :98 -screen 0 900x680x24 -nolisten tcp -noreset & TEST_LIVE_DESKTOP=1 node --import tsx --test test/live-desktop.test.ts test/recovery.test.ts && node --import tsx test/managed-live.ts'
# Exercise the Windows protocol separately, with two simulated devices and no public ports.
export DEVICE="$(openssl rand -hex 32)"
check_compose run -T --rm --no-deps -e DEVICE -e GEO_DEVICE_DIGEST="$(digest DEVICE)" detector bash -ec '
  export SITE_ORIGIN=http://127.0.0.1:3000 GEO_MANAGED=true QWEN_TRANSPORT=quark DOUBAO_TRANSPORT=native YUANBAO_TRANSPORT=native
  export SERVICE="$GEO_API_KEY" ADMIN="$GEO_ADMIN_PASSWORD" TEST_FLEET_UI=1
  export VAULT_DIR="$(mktemp -d)" VAULT_SECRET="$(node -p "crypto.randomBytes(32).toString(\"hex\")")"
  Xvfb "$DISPLAY" -screen 0 1440x1000x24 -nolisten tcp -noreset &
  node --import tsx backend/main.ts &
  node --input-type=module' < scripts/check-geo-fleet.mjs
