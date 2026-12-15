# Deployment guide

Follow the Windows or WSL/Linux setup in the [README](../README.md). For development, start `npm start` and `npm run dev` in separate terminals. For a local production build run `npm run build` and `npm start`, then check `/api/health` and `/api/health/forensics`. Startup performs the idempotent database migration. Run explicit migration on a backup first when upgrading an existing database.

```mermaid
flowchart LR
  U[Browser] -->|HTTPS in deployment| X[Reverse proxy]
  X --> N[Node server with built React assets]
  N --> P[Private Python process]
  N --> D[(Persistent SQLite volume)]
  O[Operator CLI] --> D
```

Docker Compose provides an optional local deployment with a named volume. Set the encryption key in the private root .env, then run `docker compose up --build`. Approve a publisher with `docker compose exec hcmv node backend/publisher.js approve COMPANY_ID`. Persist the database volume and encryption key across rebuilds. The example Render Docker blueprint requires persistent storage to retain registrations across instance replacements. The static Vercel and Netlify builds require a separately hosted backend and an explicit allowed frontend origin. Configure HTTPS and restrict CORS to deployed frontends. Set `HCMV_TRUST_PROXY=1` only for an accurately configured single trusted proxy.

Run `npm test`, `npm run test:browser` and `npm run benchmark` in the configured local environment. The benchmark and tests select isolated databases, independent of the application database.

## Web operator portal (single-origin deployments)

The operator portal at `/operator.html` permits approval without SSH, including on free Render. It is disabled unless both operator settings are present.

Generate a separate operator access key and its SHA-256 digest locally:
```sh
node -e "const c=require('node:crypto');const k=c.randomBytes(32).toString('hex');console.log('Operator login key:',k);console.log('HCMV_OPERATOR_KEY_HASH:',c.createHash('sha256').update(k).digest('hex'))"
```
- Store the login key privately in a password manager; do not put it in GitHub or Render.
- Set only its digest in Render as `HCMV_OPERATOR_KEY_HASH`.
- Set `HCMV_OPERATOR_ORIGIN` to the exact HTTPS Render web service origin, no trailing slash. In local non-production development, a loopback HTTP origin is also allowed.
- Keep the existing `HCMV_KEY_ENCRYPTION_KEY` persistent and separate.
- For wallet signing, set `HCMV_WALLET_ORIGINS` to the same deployed origin.
- Deploy, open the portal, enter the login key and confirm the identity of the pending company before approving. The approval creates its encrypted signing key using the existing database function.
- Rejection denies a pending request without deleting it; it may later be approved explicitly. Rotation preserves old signatures; revocation invalidates signatures made by that key and blocks new registrations if no active key remains.

This is a single-operator credential, with rate-limited login and independent 30-minute in-memory bearer sessions. Refreshing the operator webpage requires signing in again. A server restart invalidates sessions. Do not expose the key via Vite environment variables or browser configuration. Changing the operator digest and redeploying rotates the access credential. The CLI remains available. Free Render's ephemeral SQLite storage is unsuitable for preserving account approvals, signing keys or the ledger; use a persistent disk on paid Render or implement a persistent database migration before production. No IPFS requirement has been changed by this operator feature.

## Managed Kubo on the existing Render Node web service

No new service, public RPC port, or storage-provider API credential is required. The Linux build installer downloads Kubo v0.43.1 from its official release and verifies a pinned SHA-256 digest before extracting the binary. The managed runtime starts an offline, loopback-only Kubo daemon, disables the gateway and swarm addresses, waits for the RPC version response, makes IPFS mandatory for registration, and supervises both processes (failure of either stops the service).

**Existing native Node service**: replace the Build Command with:
```sh
npm ci && npm ci --prefix backend && python3 -m venv .venv && .venv/bin/python -m pip install -r forensic-service/requirements.txt && bash scripts/install-kubo.sh && npm run build
```
Start Command:
```sh
bash scripts/start-hosted.sh
```
Set `HCMV_PYTHON=/opt/render/project/src/.venv/bin/python` and `HCMV_FORENSIC_TIMEOUT_MS=45000`. Keep the existing encryption key, operator settings, wallet origins and other server settings. Remove any stale `HCMV_IPFS_API_URL` and `HCMV_IPFS_REQUIRED` settings (the launcher enforces its own loopback URL and required mode). Set the Render health check to `/api/health`. Deploy and check `/api/health/ipfs` separately; it should return status "ok" and a Kubo version. Use the IPFS Dashboard to confirm a newly registered file has a pinned CID, then retrieve it as the authenticated owner.

**Docker alternative**: the repository Dockerfile now builds the same checked Kubo binary and starts both services by default. Do not use the native build command or override the Docker start command. Run with a volume mounted at `/data`; the Docker default SQLite path is `/data/deepfake.db` and Kubo path is `/data/ipfs`. The data directory must be writable by UID 10001. For Docker on Render set `HCMV_PYTHON=/opt/hcmv-venv/bin/python` (or leave it unset to use the image default). Do not publish port 5001.

**Free plan warning**: data is not durable across service restarts or replacements and 512 MB RAM is not guaranteed sufficient for Kubo, Node and image forensics together. Go's soft memory target and single CPU worker limit reduce Kubo overhead but do not enforce a total memory limit. No public network or gateway is enabled; the local pin cannot be fetched from an unrelated public node. For persistent native hosting attach a paid disk and set both `HCMV_DATA_DIR=/var/data` and `HCMV_DB_PATH=/var/data/deepfake.db`, with `HCMV_KUBO_PATH=/var/data/ipfs`; use your actual mount path. For an existing database, plan a backup/migration before switching paths. Preserve the encryption key separately. The managed startup does not backfill CIDs for media registered previously without IPFS.

For local Linux/WSL deployment validation, install the binary, install project dependencies, and run `bash scripts/test-managed-kubo.sh`. This isolated test runs the actual daemon, wallet-signed registration, pin inspection, owner-only retrieval, 5 MiB multi-block byte verification, and restart retention.


### Render proxy and durable data checklist

- For a standard public Render web service, set `HCMV_TRUST_PROXY=1` in its Environment settings (or leave it unset to use the automatic Render default). A manually created service does not necessarily inherit the blueprint variables. Keep `0` for direct/local access; do not set unrestricted trust or use a one-hop configuration if clients can bypass that hop. Check the actual ingress topology before production.
- Keep the free blueprint for disposable demos only. A persistent deployment requires a paid instance and persistent disk mounted at `/data` for Docker. Back up existing data before changing the mount or redeploying; mounting a disk does not migrate prior ephemeral data. Confirm that the runtime user (UID 10001) can write to the mount.
- For Docker, set `HCMV_DATA_DIR=/data`, `HCMV_DB_PATH=/data/deepfake.db` and `HCMV_KUBO_PATH=/data/ipfs`. Keep the existing encryption key unchanged and private. Do not expose Kubo RPC or the gateway.
- Register a disposable sample, record its media ID, CID and SHA-256, and verify authenticated download. After a controlled service restart/redeploy, sign in again, confirm the ledger record and pin are retained, download the original and compare its hash. The local integration test proves reuse of the same directory, not Render disk provisioning.
