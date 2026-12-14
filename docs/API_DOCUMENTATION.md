# API reference

Use multipart field `file` on media uploads and JSON for application data. The upload cap is 20 MiB. File extensions and client MIME labels do not restrict exact-byte verification. Recognized headers select supported image forensic processing. Responses use HTTP status codes and JSON errors. Company routes use an opaque four-hour bearer session. Report URLs are capability URLs and should be shared only with intended readers.

| Method and path | Behavior |
|---|---|
| POST /api/company/register | Create a pending publisher with company_id, name and password. |
| POST /api/company/login | Sign in with company_id and password. |
| POST /api/company/logout | Revoke the active session. |
| GET /api/company/list | List public company metadata. |
| GET /api/company/me | Signed-in publisher status, public keys, registrations and audit entries. |
| POST /api/wallet/challenge | Issue a session-bound EIP-712 challenge to an approved publisher. Requires an allowed portal Origin. Public verification challenges need no publisher account. |
| POST /api/register or /api/media/register | Approved publisher registration. Requires a publisher bearer session, a one-time MetaMask upload signature and configured Kubo. Duplicate content returns 409. |
| POST /api/upload or /api/media/verify | Requires a one-time MetaMask upload signature. Verifies the submitted bytes and stores the report. |
| GET /api/verify/:hash | Inspect an indexed registration. No uploaded bytes were verified. |
| GET /api/media/:id | Public registration metadata. |
| GET /api/media/:id/reference | Download the registered image bytes as its publisher. |
| GET /api/media/:id/ipfs | Retrieve the signed CID and verify the bytes before downloading as its publisher. |
| GET /api/ipfs/dashboard | List CID-bearing registrations and check their pin status against Kubo. |
| GET /api/health/ipfs | Local Kubo RPC readiness or disabled status. |
| GET /api/verification | List reports submitted under the active publisher session. |
| GET /api/verification/:id | Retrieve report JSON with its capability ID. |
| GET /api/verification/:id/report | Download a report PDF. |
| GET /api/chain or /api/blockchain | Paginated blocks with limit and offset. |
| GET /api/chain/length | Block count. |
| GET /api/chain/validate or /api/blockchain/validate | Validate the ledger and list publisher signature issues separately. |
| GET /api/blockchain/proof/:mediaId | Committed root, leaf, inclusion path and verification status. |
| POST /api/blockchain/proof/verify | Verify leaf, root and proof. Anchor the root separately by fetching the ledger proof. |
| GET /api/health and /api/health/forensics | API liveness and image worker health. |

Verification includes the verdict, explanation, exact-match flag, source, independent crypto evidence, fingerprints, match and alignment statistics, SSIM, ELA, DWT, visualization images, processing times, configuration version and warnings. Unavailable measurements are null or explicitly labeled. Publisher approval, key rotation and revocation are operator CLI commands.

For file uploads, request a challenge with purpose register or verify. Sign its EIP-712 data, then send X-HCMV-Media-Hash, X-HCMV-Wallet-Nonce and X-HCMV-Wallet-Signature with the multipart request. The server checks them before accepting the file and compares the signed digest with the uploaded bytes.

## Operator API (same-origin, separately authenticated)

The operator API is disabled by default; configure both operator environment variables as documented in the deployment guide. Mutations require the configured Origin and operator bearer sessions are independent of company sessions.
- POST /api/operator/login: JSON `{key}`, returns an operator session (30 minutes).
- POST /api/operator/logout: invalidate that operator session.
- GET /api/operator/publishers?offset=0: paginated publisher, review and active-key metadata.
- GET /api/operator/publishers/:id: publisher metadata, public key details, audit history.
- POST /api/operator/publishers/:id/approve or /reject: approve or reject a pending publisher.
- POST /api/operator/publishers/:id/rotate: rotate an approved publisher's key.
- POST /api/operator/publishers/:id/revoke: revoke using JSON `{keyId}`.
