# Verification and testing report

The initial repository contained no automated test suite. Its Vite production build was verified after dependency installation and after allowing the compiler to resolve its Windows workspace path.

| Suite | Command | Cases |
|---|---|---:|
| Node algorithm and API suite | `npm test` | 20 |
| Python image algorithms | `python -m unittest discover -s forensic-service -v` | 8 |
| Chrome UI and PDF | `npm run test:browser` | 1 |

The final runs passed 29 cases with zero failures and zero skips. An earlier browser rerun encountered a cold worker startup timeout while checks ran concurrently. The final browser suite checks worker readiness before launching Chrome.

The Node suite ran on a temporary SQLite database populated with historical rows, and the browser suite used an isolated in-memory database. Cases exercise legacy migration, password upgrades, publisher approval, blocked unauthenticated registration, duplicate handling, reference access control, report history, exact and derivative uploads, corrupt data rejection, signed-record and genesis tampering, changed proof rejection, key revocation and a worker timeout. PDF tests check delivery, PDF format and browser download. The Python suite covers ORB bounds, RANSAC, supported formats, pHash, SSIM, ELA and DWT.

The updated production build succeeds and reports a size warning for the existing lazy-loaded Three.js chunk. Node 22 emits an experimental warning for its SQLite module. Docker, Linux and WSL runtime verification require those environments. No production database, service or deployment was changed.
