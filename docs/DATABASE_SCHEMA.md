# Database schema and migration

Run `npm run db:migrate` before startup. SQLite schema version 3 is created or migrated in a transaction. Version 2 adds publisher-scoped report history. Version 3 adds optional wallet proofs and an index enforcing one registration per wallet nonce. Historical manifest bytes and block hashes are preserved. Existing companies, upload rows, verification rows and block payloads are retained. The simulated score column is removed. Previous blocks are labeled version 1 and retain their original hash algorithm. New genesis blocks and registrations use version 2. Historical verification verdict fields remain historical data. A legacy record can prove a hash exists in the ledger, with missing publisher and Merkle evidence shown explicitly.

```mermaid
erDiagram
  COMPANIES ||--o{ PUBLISHER_KEYS : owns
  COMPANIES ||--o{ REGISTRATIONS : registers
  COMPANIES ||--o{ PUBLISHER_AUDIT : generates
  BLOCKCHAIN ||--o| REGISTRATIONS : commits
  UPLOADS ||--o{ VERIFICATIONS : historical
  HCMV_REPORTS {
    text verification_id PK
    text created_at
    text report
  }
```

Block file hashes and media IDs are unique. Registration timestamp and publisher indexes support candidate lookup and history. Original bytes and bounded descriptor JSON share a registration transaction with the ledger and its audit row. Reports are keyed by random UUID. Uploaded verification bytes are temporary, while derived previews are retained in the report. Back up SQLite with a consistent snapshot and preserve the encryption key separately. Never run tamper exercises against the live database.
