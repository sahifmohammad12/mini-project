#!/usr/bin/env bash
set -eu

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"
if [ -z "${HCMV_PYTHON:-}" ] && [ -x "$ROOT/.venv/bin/python" ]; then
  export HCMV_PYTHON="$ROOT/.venv/bin/python"
fi

node --env-file-if-exists=.env backend/server.js &
BACKEND_PID=$!
npm run dev &
FRONTEND_PID=$!

cleanup() {
  kill "$BACKEND_PID" "$FRONTEND_PID" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
wait -n "$BACKEND_PID" "$FRONTEND_PID"
