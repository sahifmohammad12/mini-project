# Security architecture

Publisher account holders sign in using expiring opaque sessions. Approval and key operations require operator access to the CLI. Apply identity checks before approval. Node scrypt uses unique salts and N=32768, r=8, p=3. Eligible legacy accounts are upgraded after successful login. The three known seeded accounts require an operator reset. Reset any reused historical values and review registrations associated with those accounts. [OWASP password storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)

Publisher signing keys are generated with Node crypto and encrypted in SQLite with AES-256-GCM. The encryption key must be persisted separately. Rotation preserves the trust of already signed registrations. Revocation marks registrations signed by the compromised key as failed. The server can sign on behalf of approved publishers, so it is part of the trust boundary.

The API validates input, applies per-IP limits, configures CORS and security headers, bounds upload time and size, uses parameterized queries, and authority-checks access to original bytes. Private temporary directories and generated paths keep uploaded filenames out of filesystem paths. The browser retains bearer sessions for the tab. Use HTTPS and configure trusted proxy hops to match the deployment. Revocation of active browser sessions on a password reset requires restarting the single server.

Proofs bind signed data to local blocks. Version 2 commits the timestamp, difficulty, nonce and Merkle root. Independent signatures and proof statuses distinguish failures. Access logs and reverse proxies should avoid retaining report capability URLs. Protect database and report backups as sensitive data.
