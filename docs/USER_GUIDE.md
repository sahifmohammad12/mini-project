# User and demonstration guide

1. Start the application and generate the example files with `python benchmarks/generate_dataset.py` using the configured Python environment.
2. Connect MetaMask, then create a publisher account in the existing company portal. Approve it with `npm run publisher -- approve FACULTY` after confirming the operator is working against the demonstration database.
3. Select `evaluation-37-original.png` in the registration column and sign the MetaMask prompt. Note the block number and open the IPFS Dashboard to show its CID and pin status.
4. Upload that file in the public column. Open verification evidence and show the exact hash, valid Ed25519 signature and verified Merkle proof.
5. Upload `evaluation-37-jpeg90.jpg`, then `evaluation-37-crop.png` or `evaluation-37-rotation.png`. Compare the match counts, inlier ratio, overlap, SSIM and verdict.
6. Upload `evaluation-37-replacement.png`. Show the structural residual map and explain why a potential-tampering verdict calls for review.
7. Open the chain explorer and inspect the previous hash, nonce, difficulty and Merkle root. Fetch `GET /api/blockchain/proof/:mediaId` using the media ID in the verification response. Submit its inclusion object to the proof verifier and repeat with one changed leaf digit.
8. Run `npm test` to show detection of a modified genesis nonce and corrupted signed record in an isolated database.
9. Download the PDF from the verification result. Explain how a registration links bytes to a publisher and how visual evidence narrows a source.

Use public-reference preview mode only on a dedicated gallery containing material intended for public viewing. It enables side-by-side previews, ORB match images and the comparison slider.

Use the dashboard link to open the faculty handout HCMV_Verification_Algorithms.pdf. Each subsequent upload requires a fresh MetaMask signature for its bytes.
