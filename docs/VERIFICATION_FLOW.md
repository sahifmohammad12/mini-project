# Registration and verification flows

```mermaid
flowchart TD
  A[Company account] --> B[Operator approval and Ed25519 key]
  B --> M[Connect MetaMask and sign the selected file hash]
  M --> C[Accept upload and compare exact SHA-256]
  C --> D[Cache image features and pin original to Kubo]
  D --> E[Validate returned CID and sign canonical manifest]
  E --> F[Build Merkle root and mine block]
  F --> G[Commit block, reference and audit together]
```

```mermaid
flowchart TD
  A[Connect MetaMask and sign the selected file hash] --> B[Accept upload and check size and format]
  B --> C[Index lookup of SHA-256]
  C -->|Found| D[Validate image and cryptographic evidence]
  C -->|Miss on image| E[Compute perceptual fingerprint]
  E --> F[Shortlist and bounded fallback]
  F --> G[ORB and RANSAC]
  G --> H[SSIM and DWT on aligned overlap]
  G --> I[ELA for JPEG]
  H --> J[Check source registration]
  I --> K[Decision and stored report]
  J --> K
  D --> K
```

```mermaid
flowchart TD
  A[Evidence] --> B{Ledger or required proof fails?}
  B -->|Yes| C[Blockchain integrity failed]
  B -->|No| D{Required signature fails or is missing?}
  D -->|Yes| E[Authentication failed]
  D -->|No| F{Upload could be validated?}
  F -->|No| I[Inconclusive]
  F -->|Yes| G{Exact bytes?}
  G -->|Yes| H[Verified original]
  G -->|No| J{Geometric alignment?}
  J -->|No| K[Unverified or inconclusive]
  J -->|Yes| L[Assess overlap and structural and frequency differences]
  L --> M[Partial match, potential tampering, likely derivative or inconclusive]
```

HCMV v2 treats overlap under 55% of either frame as partial when geometry is accepted. A broad match with at least 3% flagged area and detail difference of at least 0.08 yields potential tampering. A broad match with SSIM of at least 0.78 and at most 2% flagged area yields likely derivative. The gap allows for uncertain cases. Compression residuals are reported independently. The limits and thresholds are experimental and versioned in the code.

```mermaid
flowchart LR
  M[Canonical manifest] --> K[Resolve Ed25519 public key by ID]
  K --> V[Validate publisher, key dates and revocation]
  V --> S[Verify signature over canonical bytes]
  S --> T[Return independent signature status]
```

```mermaid
flowchart LR
  M[Manifest and signature] --> L[Domain-separated leaf hash]
  L --> R[Merkle root]
  R --> B[Canonical proof-of-work block]
  P[Previous block hash] --> B
  B --> K[Next block]
```
