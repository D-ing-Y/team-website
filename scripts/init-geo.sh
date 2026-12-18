#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
if [[ ( -e geo-qa/.env || -L geo-qa/.env ) && ! -e apps/geo-server/.env ]]; then
  echo '检测到旧版 GEO 配置。请先按 docs/geo-repository.md 沿用原有密钥。' >&2
  exit 1
fi
bash scripts/init-env.sh
node scripts/provision-geo.mjs "$@"
