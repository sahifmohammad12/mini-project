# System architecture

HCMV addresses a gap between byte equality and source attribution. SHA-256 supports precise registered byte matching. Classical image comparison extends coverage to derivatives. The project contribution is the integration and evidence-driven decision process using established algorithms.

```mermaid
flowchart LR
  B[React upload and chain explorer] -->|Multipart or JSON| N[Express API]
  N --> H[Streaming SHA-256]
  N --> S[(SQLite accounts, references and ledger)]
  N --> P[Private Python worker pool]
  P --> A[OpenCV, Pillow, SciPy, scikit-image and PyWavelets]
  N --> R[Decision engine and PDF reports]
  O[Operator CLI] --> S
  K[Operator secret] --> N
  K --> O
```

Node handles roles, storage and trust decisions. Python communicates over private standard input and output. This avoids dedicating a local network service and internal authentication token to a worker on the same host. Workers retain imported libraries between requests. An external service could isolate operating-system privileges and allow independent scaling if the deployment model changes.
