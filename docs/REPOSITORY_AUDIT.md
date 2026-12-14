# Initial repository audit

The baseline checkout was clean on main at 1245f6d. React and Vite provide the public verifier, publisher form, chain explorer, and an educational Three.js hash demonstration. Express accepts multipart uploads, hashes uploaded bytes independently of the browser and stores account, upload, verification and block rows in SQLite. Registered files have a unique hash index. There was no reference file storage, publisher approval, public-key signing, Merkle proof, IPFS, MetaMask, or automated test suite. Vite proxies the development API. Render configuration runs Node, while Netlify and Vercel serve the frontend.

The original verdict incorporated a hash-seeded pseudo-random advisory score. Block validation skipped genesis and did not validate difficulty or timestamps. Legacy serialization concatenated fields and excluded timestamps. The ledger is single-node.

Security findings include known seeded demo passwords, globally salted fast password hashes, self-approved publishers, broad CORS, unbounded session retention, unthrottled endpoints, and in-memory multipart processing without content validation. Historical demo credentials must be treated as public. Disable legacy demo login, reset any reused passwords and review registrations made under those identities. History has not been rewritten. No live database or environment file was used in this audit.

Reuse the current frontend, upload routes, account flow, SHA-256 utilities, SQLite tables and Proof of Work. Add versioned signed registrations and a local image-processing worker, preserve historical blocks and replace simulated scores with measured evidence. Keep existing layout and styling.
