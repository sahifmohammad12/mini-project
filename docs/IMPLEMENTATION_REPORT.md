# HCMV implementation report

## A. Existing repository

The starting project used a React/Vite frontend, an Express API, SQLite and a local proof-of-work ledger. It already hashed uploaded bytes and had company forms, a public verifier and a chain explorer. It lacked media references, publisher key verification and Merkle proofs. The hash-derived advisory score, demo credentials, self-approval, static password salt and partial chain validation were the main issues. See the [initial audit](REPOSITORY_AUDIT.md).

## B. Changes

The application now produces deterministic evidence and verdicts. The existing UI layout and styling are retained. The verification panel displays measurements and PDF export, and the existing chain cards display proof-of-work and Merkle metadata. Publisher approval and key management are operator commands. SQLite migrations preserve account data and historical blocks, remove the advisory score field, and add transactional signed registrations and scoped report history. The local worker pool uses CPU-only numerical and image libraries.

## C. Algorithms and measured status

All ten algorithms are integrated and have automated coverage. Timing below uses holdout medians. See the [mathematical methods and limitations](ALGORITHM_EXPLANATION.md) and [measured report](BENCHMARK_REPORT.md).

| Algorithm | Implementation | Median |
|---|---|---:|
| SHA-256 | [crypto-evidence.js](../backend/crypto-evidence.js) | 0.069 ms |
| pHash | [algorithms.py](../forensic-service/algorithms.py) | 0.719 ms |
| Hamming distance | [decision.js](../backend/decision.js) | 0.382 ms with lookup |
| ORB | [algorithms.py](../forensic-service/algorithms.py) | 27.686 ms extraction, 311.462 ms matching |
| RANSAC | [algorithms.py](../forensic-service/algorithms.py) | 1.395 ms |
| SSIM | [algorithms.py](../forensic-service/algorithms.py) | 361.027 ms |
| ELA | [algorithms.py](../forensic-service/algorithms.py) | 60.148 ms on JPEG |
| Haar DWT | [algorithms.py](../forensic-service/algorithms.py) | 52.701 ms |
| Ed25519 | [crypto-evidence.js](../backend/crypto-evidence.js) | 0.675 ms |
| Merkle tree and proofs | [crypto-evidence.js](../backend/crypto-evidence.js) | 0.054 ms for inclusion |

## D. Tests

20 Node, 8 Python and 1 Chrome test passed. The production Vite build succeeded. The early Chrome rerun encountered a worker startup timeout under concurrent testing. The suite subsequently added a health check to warm the worker before Chrome launches. Root and backend npm advisory checks reported no known advisories at the time of the run. See [test coverage and environment notes](TESTING_REPORT.md).

## E. Benchmarks

On the final procedural holdout, registered-source recall increased from 6.3% to 95.8%. Exact-match accuracy was 100% on this set. The full visual tampering flags had 92.3% precision, 66.7% recall and 77.4% F1. The complete median was 1,331 ms versus 0.221 ms for byte hashing and index lookup. This test uses a small synthetic gallery. The complete [benchmark report](BENCHMARK_REPORT.md) includes actual data, ablations, latency and a chart.

## F. Local execution

Use the [README commands](../README.md) to install the pinned Python packages, create the encryption secret and initialize SQLite. Use `npm run build` and `npm start` for the production UI locally. Use `npm run dev` to start Vite if developing the UI.

## G. Git changes

Development branch is `feature/hybrid-media-verification`. Changes are local and uncommitted.

- Modified existing app and infrastructure files include `src/App.jsx`, `backend/db.js`, `backend/server.js`, both package manifests and lockfiles, `.gitignore`, `render.yaml`, `start.sh` and both README files.
- Added backend modules include `crypto-evidence.js`, `decision.js`, `forensics.js`, `verification.js`, `publisher.js`, and `report.js`, plus API, browser and cryptographic tests.
- Added UI result rendering in `src/VerificationEvidence.jsx` and algorithms, environment requirements and tests under `forensic-service/`.
- Added dataset generation, benchmark runner, measured summary, case evidence and a chart under `benchmarks/`.
- Added technical documentation under `docs/` and deployment templates `.env.example`, `.dockerignore`, `Dockerfile` and `compose.yaml`.
- No tracked files were deleted. The simulated score, hardcoded demo login, and obsolete development and upload dependencies were removed from their existing files.

Suggested commit message is `Implement HCMV media verification and signed provenance`.

## H. Remaining limitations

The ledger is single node. Production administration, report retention, larger galleries, independent key custody and broader natural-image testing remain deployment or research work. Selected non-image formats have exact-byte support. Publisher approval, rotation and revocation are exposed through the CLI to preserve the UI. The backend exposes signed-in publisher history and audit data through its API. Public reference visuals require explicitly enabling preview sharing. Docker and Linux/WSL execution were documented but not runtime-tested in this Windows workspace.

## I. Faculty demonstration

Use the [faculty demonstration sequence](USER_GUIDE.md). It covers exact original, compressed, cropped, rotated and structurally modified examples, signature and proof evidence, a deliberately damaged proof and isolated ledger tamper tests, and PDF export.
