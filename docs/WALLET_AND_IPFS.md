# MetaMask and local IPFS

## Register a file

1. Connect MetaMask, sign in with an approved publisher account, and select the original file.
2. Select **Sign with MetaMask & Register**. Review the publisher, media SHA-256, portal origin and registration operation in the wallet prompt.
3. The result shows the signer and the IPFS CID after a successful registration. In later verification reports, wallet evidence is checked against the registration manifest.

Both upload forms require MetaMask and a signature for that file. Registration also requires the publisher session. The server issues a five-minute EIP-712 challenge tied to the active publisher session, portal origin, chain ID, wallet address, media hash, operation and nonce. It checks the signature against the original uploaded bytes and consumes a successful challenge. The signed manifest commits the evidence digest, and new records with wallet proofs use manifest version 2. This is a cryptographic signature without a blockchain transaction or a gas charge. The app only supports standard injected accounts that can sign typed data.

By default the local portal and configured CORS origins can request wallet challenges. For HTTPS deployments set HCMV_WALLET_ORIGINS to the comma-separated, exact frontend origins. [MetaMask typed-data signing](https://docs.metamask.com/metamask-connect/evm/guides/sign-data/)

## Set up IPFS for registration

Install Kubo from the official releases. Initialize your repository if needed, then run the daemon offline. The default RPC port is 5001. Set `HCMV_IPFS_API_URL=http://127.0.0.1:5001` in the private .env file to use that default, or use the port configured for your offline daemon. Restart the app and check `GET /api/health/ipfs`.

Configured registration adds the original bytes to the Kubo node, pins them locally, validates the returned CIDv1 and reads the bytes back to check their length and SHA-256. The publisher's signed manifest commits the CID. The authenticated owner can retrieve the independently verified bytes through `GET /api/media/:id/ipfs`. Verification reports display the CID committed by the registration. CID equality and a media SHA-256 hash have different encodings and roles.

The application accepts only a loopback RPC endpoint. Keep Kubo offline for private local media. Enabling an online IPFS node can make content retrievable by its CID. A successful pin can remain on the local node if a subsequent ledger commit fails. SQLite still stores private reference images for the forensic comparator. [Kubo RPC reference](https://docs.ipfs.tech/reference/kubo/rpc/)

Open /ipfs-dashboard.html for the faculty dashboard. Download HCMV_Verification_Algorithms.pdf from its top navigation.

## Managed Render / Docker deployment

For same-service hosted storage, use the managed startup in the deployment guide. Kubo runs offline with RPC bound only to loopback; the gateway and swarm listeners are disabled. The backend pins and reads back media, verifies size and SHA-256, and records the CID in its signed manifest. A hosted CID is not a promise of public IPFS availability: the stored bytes remain local to the node. Persist both SQLite and Kubo's data directory to retain registrations and pins.
