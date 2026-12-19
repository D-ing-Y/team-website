#!/usr/bin/env bash
# Isolated cross-system regression. No live keys, paid calls, DB volumes or host ports.
set -euo pipefail
cd "$(dirname "$0")/.."
project="geo-check-$(openssl rand -hex 6)"
for name in CHECK_DB_PASSWORD CHECK_READER CHECK_WRITER CHECK_COLLECTOR CHECK_APP CHECK_KEY CHECK_ADMIN CHECK_SECOND CHECK_EDITOR CHECK_RELAY; do
  export "$name=$(openssl rand -hex 32)"
done
digest() { node -p "require('node:crypto').createHash('sha256').update(process.env[process.argv[1]]).digest('hex')" "$1"; }
export CHECK_CUSTOMER="$(node -p 'crypto.randomUUID()')"
export CHECK_DIGEST="$(digest CHECK_KEY)"
export SITE_ADMIN_PASSWORD="$CHECK_ADMIN"
CHECK_ADMIN_VERIFIER="$(node --input-type=module -e "import { makeVerifier } from './scripts/test-admin.mjs'; process.stdout.write(makeVerifier(process.env.CHECK_ADMIN))")"
export CHECK_ADMIN_VERIFIER
# Deliberately different, so fallback to the old digest cannot satisfy login.
export CHECK_ADMIN_DIGEST="$(digest CHECK_SECOND)"
check_compose() {
  docker compose --env-file /dev/null --project-directory "$PWD" -f scripts/geo-check.compose.yaml -p "$project" "$@"
}
check_compose config --quiet
trap 'check_compose down' EXIT
check_compose build
check_compose up -d --wait --no-build storage website
# Simulate a deployed 006 site in the isolated, memory-backed test database.
check_compose run --rm --no-deps site-migrate sh -ec '
  mkdir -p /tmp/previous/migrations
  cp database/migrations/00[1-6]_*.sql /tmp/previous/migrations/
  cp -R database/seeds /tmp/previous/
  DATABASE_DIR=/tmp/previous node scripts/migrate.mjs'
check_compose exec -T website psql -X -v ON_ERROR_STOP=1 -U postgres -d geo_test_check <<'OLD'
INSERT INTO geo.brand_settings(owner,competitors,version) VALUES('customer:upgrade',ARRAY['虚构旧馆'],7);
OLD
for pass in 1 2; do
  check_compose run --rm --no-deps migrate
  check_compose run --rm --no-deps site-migrate
done
check_compose exec -T website psql -X -U postgres -d geo_test_check -Atc \
  "SELECT count(*) FROM geo.brand_settings WHERE owner='customer:upgrade' AND competitors=ARRAY['虚构旧馆'] AND version=7 AND profiles IS NULL" | grep -qx 1
# An outdated bootstrap file must not replace an existing customer's name or key.
# Subsequent workbench tests authenticate with the original credential.
CHECK_DIGEST="$(digest CHECK_RELAY)" check_compose run --rm --no-deps -e GEO_CUSTOMER_NAME=禁止覆盖 migrate
check_compose exec -T storage psql -U postgres -d geo_test_check -Atc \
  "SELECT count(*) FROM customers WHERE name='云帆科技馆' AND kind='production'" | grep -qx 1
CHECK_CUSTOMER="$(node -p 'crypto.randomUUID()')" CHECK_DIGEST="$(digest CHECK_SECOND)" check_compose run --rm --no-deps migrate
check_compose run --rm --no-deps collector node --test test/geo.test.mjs test/mentions.test.mjs \
  test/sentiment.test.mjs test/facts.test.mjs test/citations.test.mjs test/brand-profiles.test.mjs test/writer.test.mjs
check_compose run --rm --no-deps collector node test/replay.mjs
check_compose up -d --no-build --wait detector backend collector frontend gateway
# Publish only through the editor, then prove the data survives a restart without runtime seeds.
site_check() {
  check_compose exec -T backend node --input-type=module - http://gateway "$@" --demo-site-only < scripts/check-site-content.mjs
}
site_check --snapshot /tmp/initial.json --allow-empty-init
check_compose exec -T -e SITE_ADMIN_PASSWORD backend node --input-type=module < scripts/check-site-demo.mjs
site_check --verify /tmp/initial.json
site_check --snapshot /tmp/published.json
# Docker may swap the two addresses. Refresh the gateway DNS cache in the same cutover.
check_compose restart backend frontend
check_compose restart gateway
check_compose up -d --wait --no-build --no-recreate backend frontend gateway
site_check --verify /tmp/published.json
check_compose exec -T -e SITE_ADMIN_PASSWORD detector node --input-type=module < scripts/check-geo-workbench.mjs
check_compose exec -T -e SITE_ADMIN_PASSWORD detector node --input-type=module < scripts/check-geo-flow.mjs
check_compose exec -T -e SITE_ADMIN_PASSWORD backend node --input-type=module - http://gateway --connected < scripts/verify-geo.mjs
check_compose exec -T -e SITE_ADMIN_PASSWORD backend node --input-type=module <<'ROTATE'
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { configureAdministrator, invite, setPassword, verify } from './dist/accounts.js';
assert.equal(process.env.PGDATABASE, 'geo_test_check');
const next = randomBytes(24).toString('hex');
const peer = '127.0.0.1';
assert.throws(() => configureAdministrator('invalid'));
await setPassword('admin', next, invite('admin', true));
configureAdministrator();
assert.ok(await verify('admin', next, peer));
assert.ok(!await verify('admin', process.env.SITE_ADMIN_PASSWORD, peer));
console.log('工作台重置后重启不会还原旧管理员口令');
ROTATE
check_compose stop collector detector
unset CHECK_ADMIN_VERIFIER
export CHECK_ADMIN_DIGEST="$(digest CHECK_ADMIN)"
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
