# Blockchain-Based Media Authentication and Tampering Detection

HCMV (Hybrid Cryptographic Media Verification) combines publisher-signed media registrations, a single-node proof-of-work ledger and classical image forensics. The existing React interface retains its layout, upload forms and chain explorer. Files of any extension, including files with no extension, support exact SHA-256 verification up to the 20 MiB upload limit. Supported still JPEG, PNG and WebP images also support reference comparisons.

## Run locally

Use Node.js 22.13 or later and Python 3.12. Install from the project directory.

```sh
npm ci
npm ci --prefix backend
python -m venv .venv
```

On Windows PowerShell, install the worker dependencies and configure its executable.

```powershell
.venv/Scripts/python.exe -m pip install -r forensic-service/requirements.txt
$env:HCMV_PYTHON = (Resolve-Path .venv/Scripts/python.exe).Path
Copy-Item .env.example .env
```

On Linux or WSL, use these commands.

```sh
.venv/bin/python -m pip install -r forensic-service/requirements.txt
export HCMV_PYTHON="$PWD/.venv/bin/python"
cp .env.example .env
```

Generate a key with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Set `HCMV_KEY_ENCRYPTION_KEY` in the private local `.env` and keep it stable across restarts. Then run:

```sh
npm run db:migrate
npm run build
npm start
```

Open [the application](http://localhost:4000). For frontend development run `npm run dev` in a separate terminal. Create a company account in the existing portal and approve it locally with `npm run publisher -- approve COMPANY_ID`. The initial account remains pending until this command succeeds.

## Validate

```sh
npm test
npm run test:browser
npm run benchmark
```

Run Python tests with the configured Python executable and `-m unittest discover -s forensic-service -v`. Chrome must be installed for the browser suite, or set `HCMV_BROWSER` to a compatible Chromium executable. The benchmark generates an original synthetic dataset and an isolated in-memory ledger.

See the [user guide](docs/USER_GUIDE.md), [deployment guide](docs/DEPLOYMENT_GUIDE.md), [algorithm explanation](docs/ALGORITHM_EXPLANATION.md), [API reference](docs/API_DOCUMENTATION.md), [benchmark report](docs/BENCHMARK_REPORT.md) and [limitations](docs/LIMITATIONS.md).

## MetaMask, IPFS and the faculty demo

Connect MetaMask before choosing a file in either upload form. Sign the request for each upload. Original registration also requires an approved publisher and a local running Kubo node. No network transaction is sent.

Open the **IPFS Dashboard** to show the local daemon, registered CIDs, pin status and corresponding block proofs. The faculty handout is **HCMV_Verification_Algorithms.pdf**, available from the dashboard and at /HCMV_Verification_Algorithms.pdf.

Start [Kubo](https://github.com/ipfs/kubo/releases) offline and set HCMV_IPFS_API_URL to its loopback RPC address in the private .env file. See the [wallet and storage setup](docs/WALLET_AND_IPFS.md).

### Hosted Kubo

For Render or Docker, use the [managed Kubo deployment instructions](docs/DEPLOYMENT_GUIDE.md#managed-kubo-on-the-existing-render-node-web-service). The managed build installs Kubo and startup runs a private offline node with mandatory IPFS registration.
