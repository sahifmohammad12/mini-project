#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
TEMP="$(mktemp -d)"
SERVICE_PID=""
cleanup() {
  if [[ -n "$SERVICE_PID" ]]; then
    kill -TERM "$SERVICE_PID" 2>/dev/null || true
    wait "$SERVICE_PID" 2>/dev/null || true
  fi
  rm -rf "$TEMP"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
free_port() { node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
export PORT="$(free_port)"
export HCMV_KUBO_RPC_PORT="$(free_port)"
[[ "$PORT" != "$HCMV_KUBO_RPC_PORT" ]] || { echo "Port collision, rerun test"; exit 1; }
export HCMV_DATA_DIR="$TEMP/data"
export HCMV_DB_PATH="$TEMP/data/test.db"
export HCMV_KUBO_PATH="$TEMP/data/ipfs"
export HCMV_KEY_ENCRYPTION_KEY="$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')"
unset HCMV_OPERATOR_KEY_HASH HCMV_OPERATOR_ORIGIN
export HCMV_WALLET_ORIGINS="http://127.0.0.1:4000"
export HCMV_TEST_IPFS_API_URL="http://127.0.0.1:$HCMV_KUBO_RPC_PORT"
export HCMV_IPFS_API_URL="$HCMV_TEST_IPFS_API_URL"
export HCMV_TEST_DIRECTORY="$TEMP"
start() {
  bash scripts/start-hosted.sh >"$TEMP/service.log" 2>&1 &
  SERVICE_PID=$!
  for ((i=0; i<80; i++)); do
    kill -0 "$SERVICE_PID" 2>/dev/null || { cat "$TEMP/service.log"; exit 1; }
    if node -e 'fetch("http://127.0.0.1:"+process.env.PORT+"/api/health/ipfs").then(async r=>{if(!r.ok || (await r.json()).status!=="ok")process.exit(1)}).catch(()=>process.exit(1))'; then return; fi
    sleep 1
  done
  cat "$TEMP/service.log"; echo "Managed Kubo service unavailable"; exit 1
}
stop() {
  kill -TERM "$SERVICE_PID"
  wait "$SERVICE_PID" || [[ "$?" == 143 ]]
  SERVICE_PID=""
}
start
# Verify the running daemon's private network config and create a durable test account.
node --input-type=commonjs <<'JS'
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const config = JSON.parse(fs.readFileSync(path.join(process.env.HCMV_KUBO_PATH, "config")));
assert.equal(config.Addresses.API, "/ip4/127.0.0.1/tcp/" + process.env.HCMV_KUBO_RPC_PORT);
assert.deepEqual(config.Addresses.Gateway, []);
assert.deepEqual(config.Addresses.Swarm, []);
(async () => {
  const response = await fetch("http://127.0.0.1:" + process.env.PORT + "/api/company/register", {
    method: "POST", headers: {"Content-Type": "application/json"},
    body: JSON.stringify({company_id: "PERSIST_TEST", name: "Restart fixture", password: "isolated-test-passphrase"})
  });
  assert.equal(response.status, 201);
  await response.json();
  console.log("Private network configuration and test account confirmed");
})().catch(e => { console.error(e); process.exitCode = 1; });
JS
node --test backend/test/wallet.test.js
# Verify multi-block UnixFS (approximately the user's 4.7MB image size), actual byte integrity and pin status.
node --input-type=commonjs <<'JS'
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const ipfs = require("./backend/ipfs");
(async () => {
  const bytes = crypto.randomBytes(5 * 1024 * 1024);
  const file = path.join(process.env.HCMV_TEST_DIRECTORY, "large.bin");
  fs.writeFileSync(file, bytes);
  const hash = crypto.createHash("sha256").update(bytes).digest("hex");
  const cid = await ipfs.add(file, hash, bytes.length);
  assert.match(cid, /^b[a-z2-7]+$/);
  assert.equal(await ipfs.pinStatus(cid), "Pinned");
  assert.deepEqual(await ipfs.read(cid, hash, bytes.length), bytes);
  fs.writeFileSync(path.join(process.env.HCMV_TEST_DIRECTORY,"sample.json"), JSON.stringify({cid,hash,size:bytes.length}));
  console.log("5 MiB multi-block content pinned, retrieved and hash-verified:",cid);
})().catch(e=>{console.error(e);process.exitCode=1});
JS
stop
start
node --input-type=commonjs <<'JS'
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const ipfs=require("./backend/ipfs");
(async()=>{
  const {cid,hash,size}=JSON.parse(fs.readFileSync(path.join(process.env.HCMV_TEST_DIRECTORY,"sample.json")));
  assert.equal(await ipfs.pinStatus(cid),"Pinned");
  assert.deepEqual(await ipfs.read(cid,hash,size),fs.readFileSync(path.join(process.env.HCMV_TEST_DIRECTORY,"large.bin")));
  const { Version } = await (await fetch(process.env.HCMV_IPFS_API_URL+"/api/v0/version",{method:"POST"})).json();
  const login=await fetch("http://127.0.0.1:"+process.env.PORT+"/api/company/login",{
    method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify({company_id:"PERSIST_TEST",password:"isolated-test-passphrase"})
  });
  assert.equal(login.status,200);
  await login.json();
  console.log("Restart preserved pinned content and SQLite account; Kubo",Version);
})().catch(e=>{console.error(e);process.exitCode=1});
JS
stop
echo "Managed Kubo integration passed"
