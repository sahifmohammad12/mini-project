"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { createRequire } = require("node:module");
const backendRequire = createRequire(path.join(__dirname, "../backend/package.json"));
const PDFDocument = backendRequire("pdfkit");
const outfile = path.join(__dirname, "../public/HCMV_Verification_Algorithms.pdf");
const doc = new PDFDocument({ autoFirstPage: false, size: "A4", margin: 48,
  info: { Title: "HCMV Verification Algorithms", Subject: "Faculty review guide" } });
doc.pipe(fs.createWriteStream(outfile));

function page(number, title, intro) {
  doc.addPage();
  doc.rect(0, 0, doc.page.width, 12).fill("#215761");
  doc.fillColor("#215761").font("Helvetica-Bold").fontSize(10).text("HCMV  /  FACULTY REVIEW");
  doc.moveDown(0.65).fillColor("#171d24").fontSize(25).text(title);
  doc.moveDown(0.45).fillColor("#454e59").font("Helvetica").fontSize(11).text(intro, { lineGap: 3 });
  doc.y += 16;
  const bodyY = doc.y;
  doc.fontSize(9).fillColor("#454e59").text("Hybrid Cryptographic Media Verification", 48, 760, { lineBreak: false });
  doc.text(String(number), 510, 760, { lineBreak: false });
  doc.x = 48;
  doc.y = bodyY;
}
function item(title, summary) {
  doc.fillColor("#215761").font("Helvetica-Bold").fontSize(13).text(title);
  doc.moveDown(0.25).fillColor("#171d24").font("Helvetica").fontSize(11).text(summary, { lineGap: 3 });
  doc.moveDown(0.8);
}

page(1, "Verification algorithms", "How HCMV compares an uploaded file with a registered original and checks its publisher and ledger evidence.");
item("SHA-256 | Exact file integrity", "Hashes the original bytes into a 256-bit digest. Matching digests establish byte equality with the registered file. An exact match still needs a trusted registration.");
item("Perceptual hash (pHash) | Candidate retrieval", "Corrects EXIF orientation, converts to grayscale and resizes to 32 x 32. A discrete cosine transform produces low-frequency coefficients. A median comparison produces the 64-bit fingerprint.");
item("Hamming distance | Fingerprint comparison", "Counts differing bits in two perceptual hashes. Similarity equals 100 x (1 - differing bits / 64). The defaults are 0-5 bits for close and 6-12 for possible candidates. This measures fingerprints.");
item("ORB | Local feature matching", "Oriented FAST detects keypoints. Rotated BRIEF encodes binary descriptors. Hamming matching, a two-neighbor ratio and mutual agreement filter ambiguous correspondences.");
item("RANSAC | Geometric alignment", "Estimates a homography from ORB matches. Counts inliers, rejects weak or implausible transforms, and aligns the upload with its reference. The overlap limits later comparisons.");

page(2, "Image forensic comparisons", "Image comparisons apply to JPEG, PNG and WebP. The available measurements depend on file format and reference quality.");
item("SSIM | Structural similarity", "Compares local luminance, contrast and structure in the aligned overlap. The verified report includes an aggregate score, a difference heatmap, and regions above the configured threshold. Compression and ordinary editing can affect the map.");
item("Error Level Analysis (ELA) | JPEG residuals", "Recompresses the working JPEG at quality 90 and compares pixel residuals. Descriptive statistics and a residual visualization help a reviewer inspect compression irregularities. ELA is a supporting indicator.");
item("Haar Discrete Wavelet Transform (DWT)", "Splits the image into LL approximation, LH and HL detail, and HH diagonal detail. HCMV measures sub-band energy and compares normalized detail residuals over aligned regions. With no reference it reports descriptive energy.");
item("How the engine interprets the evidence", "Geometrically supported matches can become likely derivatives, partial matches or potential tampering. Important discrepancies and weak evidence can lead to an inconclusive result. A source can also remain unverified.");

page(3, "Publisher and storage evidence", "An upload requires a connected MetaMask account and an operation-specific signature. Registering an original also requires an approved publisher account.");
item("Ed25519 | Publisher provenance", "The server signs a canonical registration manifest using the approved publisher's Ed25519 key. Verification checks the public key, key validity and signature. The manifest binds the file hash, publisher, timestamp, CID and registration identifiers.");
item("MetaMask / EIP-712 | Upload authorization", "The wallet signs a short-lived challenge containing the file hash, wallet, operation, origin and nonce. The server checks the signature and allows one use. The registration manifest commits the wallet proof.");
item("Merkle tree and Proof of Work | Ledger integrity", "Domain-separated SHA-256 hashes bind signed registrations to a Merkle root. The ledger validates the root, inclusion proof, previous-block links and PoW. This application uses a single-node ledger.");
item("IPFS / Kubo | Content-addressed storage", "When an original is registered, Kubo pins its bytes and returns a CID. HCMV reads the bytes back and verifies the length and SHA-256 before signing the CID into the manifest. The IPFS Dashboard shows the node, CID and pin status.");
item("Interpretation", "Verified original means the bytes match a trusted registration. Visual evidence helps identify a source and prioritize review. It cannot establish that the depicted event occurred.");
doc.end();
