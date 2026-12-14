#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
umask 077
KUBO="${HCMV_KUBO_BIN:-$ROOT/.kubo/bin/ipfs}"
if [[ ! -x "$KUBO" ]]; then
  echo "Kubo is not installed; run bash scripts/install-kubo.sh during build." >&2; exit 1
fi
# Keep SQLite and IPFS together if using a mounted persistent data directory.
export HCMV_DATA_DIR="${HCMV_DATA_DIR:-$ROOT/backend/data}"
export HCMV_DB_PATH="${HCMV_DB_PATH:-$HCMV_DATA_DIR/deepfake.db}"
export IPFS_PATH="${HCMV_KUBO_PATH:-$HCMV_DATA_DIR/ipfs}"
RPC_PORT="${HCMV_KUBO_RPC_PORT:-5001}"
[[ "$RPC_PORT" =~ ^[0-9]{4,5}$ ]] && ((10#$RPC_PORT >= 1024 && 10#$RPC_PORT <= 65535)) || {
  echo "Invalid HCMV_KUBO_RPC_PORT" >&2; exit 1;
}
if [[ "${PORT:-4000}" == "$RPC_PORT" ]]; then
  echo "Web service and Kubo RPC ports must differ" >&2; exit 1
fi
export HCMV_IPFS_API_URL="http://127.0.0.1:$RPC_PORT"
export HCMV_IPFS_REQUIRED=1
mkdir -p "$IPFS_PATH" "$(dirname "$HCMV_DB_PATH")"
if [[ ! -f "$IPFS_PATH/config" ]]; then
  "$KUBO" init --profile=server
fi
# Always enforce private RPC and disable the HTTP gateway; no public swarm.
"$KUBO" config Addresses.API "/ip4/127.0.0.1/tcp/$RPC_PORT"
"$KUBO" config --json Addresses.Gateway '[]'
"$KUBO" config --json Addresses.Swarm '[]'
# No unpinned automatic GC: signed registrations need their original pinned blocks.
# Soft Go heap target and CPU limits are not a hard memory guarantee.
GOMEMLIMIT="${HCMV_KUBO_MEMORY_LIMIT:-96MiB}" GOMAXPROCS="${HCMV_KUBO_CPUS:-1}" \
  "$KUBO" daemon --offline &
KUBO_PID=$!
BACKEND_PID=""
cleanup() {
  trap - EXIT INT TERM
  if [[ -n "$BACKEND_PID" ]]; then kill -TERM "$BACKEND_PID" 2>/dev/null || true; fi
  kill -TERM "$KUBO_PID" 2>/dev/null || true
  if [[ -n "$BACKEND_PID" ]]; then wait "$BACKEND_PID" 2>/dev/null || true; fi
  wait "$KUBO_PID" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
# Never serve registrations before a real RPC version response from the daemon.
READY=0
for ((i=0; i<60; i++)); do
  kill -0 "$KUBO_PID" 2>/dev/null || { echo "Kubo terminated during startup" >&2; exit 1; }
  if node -e 'fetch(process.env.HCMV_IPFS_API_URL+"/api/v0/version",{method:"POST",signal:AbortSignal.timeout(1000)}).then(async r=>{if(!r.ok||typeof (await r.json()).Version!=="string")process.exit(1)}).catch(()=>process.exit(1))'; then
    READY=1; break
  fi
  sleep 1
done
[[ "$READY" == 1 ]] || { echo "Kubo readiness timed out" >&2; exit 1; }
echo "Private Kubo RPC ready; IPFS is required for registration."
node backend/server.js &
BACKEND_PID=$!
# Let the hosting platform restart the pair if either supervised process exits.
set +e
wait -n "$KUBO_PID" "$BACKEND_PID"
status=$?
set -e
echo "A managed service stopped (status $status)" >&2
# A clean but unexpected exit is still a service failure.
if [[ "$status" == 0 ]]; then exit 1; fi
exit "$status"
