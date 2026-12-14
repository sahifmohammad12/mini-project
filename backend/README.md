# HCMV backend

Express coordinates disk-backed streaming SHA-256 uploads, SQLite, encrypted publisher signing keys, a single-node proof-of-work ledger and private image workers. Run the installation and migration commands in the [project README](../README.md) from the repository root. See the [API reference](../docs/API_DOCUMENTATION.md) for existing and new routes.

Use the operator command `npm run publisher -- approve COMPANY_ID` after confirming the publisher's identity. Use `rotate` to retire a signing key and issue a replacement. Use `revoke COMPANY_ID KEY_ID` after a signing key compromise. Public responses contain public key IDs and evidence only.
