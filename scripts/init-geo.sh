#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
bash scripts/init-env.sh
node scripts/provision-geo.mjs "$@"
