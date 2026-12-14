# Threat model

| Threat | Control | Residual risk |
|---|---|---|
| Unauthorized minting | Credentials, operator approval and a server-managed signing key. | Operator approval quality and server compromise. |
| Reuse of signatures | Manifest binds the digest, identifiers, publisher, media type and timestamp. Unique digest and transaction handle duplicate submissions. | An approved publisher can register misleading media it owns. |
| Modified record or proof | Recompute digests, check links and PoW, verify Merkle proofs and signatures independently. | The single-node administrator can rewrite the ledger and, with keys, replace signatures. |
| Credential guessing | Scrypt, unique salts, request rate limits and expiring opaque sessions. | Single-node rate limits reset on restart. Identity federation and MFA are outside scope. |
| Resource exhaustion | Bounded multipart uploads, pixel caps, candidate limits, worker timeouts and concurrency caps. | Storage quotas, retention and network volume controls require deployment policy. |
| Reference or report disclosure | Publisher-only reference download and high-entropy capability URLs. Reference previews default to private. | Authorized links can be forwarded. Derived evidence still discloses information about the submission. |
| False visual match or missed edit | Independent crypto gate, RANSAC plausibility, overlap and conservative verdicts. | Repetitive scenes, minimal texture, occlusion, compression and intentional transformations can affect results. |
| Replay of an authenticated HTTP request | Expiring sessions, unique registration identifiers and digest uniqueness. | A stolen active session can act as its publisher until revoked or expired. |
