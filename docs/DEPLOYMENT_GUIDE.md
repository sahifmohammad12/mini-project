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
