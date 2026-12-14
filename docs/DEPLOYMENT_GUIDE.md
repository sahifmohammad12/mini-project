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
