#!/bin/bash
set -euo pipefail
umask 077

# Only the Node worker needs the internal token.
token=${WORKER_TOKEN:?WORKER_TOKEN is required}
unset WORKER_TOKEN
if [[ ! -w ${PROFILE_DIR:?} ]]; then
  echo 'Chromium profile volume is not writable by the worker user' >&2
  exit 1
fi

worker_pid=
x_pid=
cleanup() {
  trap - EXIT INT TERM
  # Keep the display alive until Playwright has flushed and closed the profile.
  for pid in "$worker_pid" "$x_pid"; do
    if [[ -n $pid ]]; then
      kill -TERM "$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
    fi
  done
}
trap cleanup EXIT
trap 'exit 0' TERM INT

Xvfb "${DISPLAY:?}" -screen 0 1440x1000x24 -nolisten tcp -noreset &
x_pid=$!
for ((i=0; i<100; i++)); do
  if xdpyinfo -display "$DISPLAY" >/dev/null 2>&1; then break; fi
  kill -0 "$x_pid"
  sleep 0.1
done
xdpyinfo -display "$DISPLAY" >/dev/null

WORKER_TOKEN="$token" node apps/geo-server/backend/worker.js &
worker_pid=$!
unset token
# Restart as one unit when either Xvfb or the worker exits.
wait -n
