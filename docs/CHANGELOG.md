# Changelog

## HCMV development branch

- Replaced the simulated advisory scoring pipeline and its database field with cryptographic and image evidence.
- Kept the existing frontend framework, layout and branding while displaying the new verdicts and details.
- Added private image workers, bounded candidate matching, structured comparisons and PDF reports.
- Added publisher approval, encrypted Ed25519 keys, key rotation, revocation and a versioned Merkle-backed ledger.
- Added legacy database migration, stricter upload and session controls, reproducible benchmarks and automated tests.

- Added optional MetaMask and local IPFS registration evidence while retaining the company-only workflow.
