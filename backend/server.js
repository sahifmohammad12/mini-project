"use strict";

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const crypto = require("node:crypto");
const multer = require("multer");
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const fsp = require("node:fs/promises");

const db = require("./db");
const forensic = require("./forensics");
const { detectMediaType, supportsImageForensics } = require("./media-types");
const ipfs = require("./ipfs");
const wallet = require("./wallet");
const operator = require("./operator");
const { isHash, hashStream, verifyProof } = require("./crypto-evidence");
const { verify } = require("./verification");
const { writeReport } = require("./report");

const app = express();
const PORT = Number(process.env.PORT || 4000);
const MAX_BYTES = 20 * 1024 * 1024;
const companyPattern = /^[A-Z0-9][A-Z0-9_-]{2,31}$/;
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const origins = new Set((process.env.HCMV_CORS_ORIGINS || "http://localhost:5173,http://127.0.0.1:5173").split(",").filter(Boolean));
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535 ||
    [...origins].some(origin => { try { return new URL(origin).origin !== origin || !/^https?:/.test(origin); } catch { return true; } })) {
  throw new Error("Invalid HCMV server configuration");
}
if (process.env.HCMV_KEY_ENCRYPTION_KEY && !isHash(process.env.HCMV_KEY_ENCRYPTION_KEY)) {
  throw new Error("Invalid HCMV_KEY_ENCRYPTION_KEY");
}

const walletOrigins = new Set((process.env.HCMV_WALLET_ORIGINS ||
  [...origins, "http://localhost:" + PORT, "http://127.0.0.1:" + PORT].join(",")).split(",").filter(Boolean));

app.disable("x-powered-by");
// Render injects RENDER=true even for manually created Docker services.
const proxyMode = process.env.HCMV_TRUST_PROXY ?? (process.env.RENDER === "true" ? "1" : "0");
if (!["0", "1"].includes(proxyMode)) throw new Error("HCMV_TRUST_PROXY must be 0 or 1");
// Only trust the nearest proxy; never trust arbitrary forwarded addresses.
app.set("trust proxy", proxyMode === "1" ? 1 : false);
app.use(helmet({
  contentSecurityPolicy: { directives: {
    defaultSrc: ["'self'"], connectSrc: ["'self'", ...origins, "https:"],
    imgSrc: ["'self'", "data:", "blob:"], fontSrc: ["'self'", "https://fonts.gstatic.com"],
    styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
    upgradeInsecureRequests: process.env.NODE_ENV === "production" ? [] : null,
  } },
  crossOriginResourcePolicy: { policy: "same-site" },
  strictTransportSecurity: process.env.NODE_ENV === "production" ? undefined : false,
}));
app.use("/api", (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
app.use(cors({ origin: (origin, callback) => callback(null, !origin || origins.has(origin)) }));
app.use(express.json({ limit: "16kb" }));
const limiter = (limit, minutes = 1) => rateLimit({ windowMs: minutes * 60_000, limit, standardHeaders: "draft-7",
  legacyHeaders: false, message: { error: "Too many requests. Try again shortly." } });
app.use("/api", limiter(150));
const authLimit = limiter(12, 5);
const uploadLimit = limiter(24);
const proofLimit = limiter(30);
const walletLimit = limiter(24);
const requireIpfs = process.env.HCMV_IPFS_REQUIRED !== "0";

const sessions = new Map();
const MAX_SESSIONS = 3000;
const expireSessions = () => {
  for (const [token, session] of sessions) if (session.expires <= Date.now()) sessions.delete(token);
};
setInterval(expireSessions, 60_000).unref();
const tokenOf = req => /^Bearer ([0-9a-f]{64})$/.exec(req.get("authorization") || "")?.[1];
function sessionOf(req) {
  const token = tokenOf(req);
  const session = sessions.get(token);
  if (!session || session.expires <= Date.now()) {
    sessions.delete(token);
    return null;
  }
  return session;
}
function respondWithSession(res, id, status) {
  expireSessions();
  if (sessions.size >= MAX_SESSIONS) return res.status(503).json({ error: "Session capacity reached" });
  const company = db.companyStatus(id);
  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, { company_id: id, expires: Date.now() + 4 * 60 * 60 * 1000 });
  return res.status(status).json({ ...company, token });
}
function requireCompany(req, res, next) {
  req.company = sessionOf(req);
  if (!req.company) return res.status(401).json({ error: "Valid company session required" });
  next();
}
function credentials(body = {}) {
  if (typeof body.company_id !== "string" || typeof body.password !== "string" ||
      Buffer.byteLength(body.password) > 256 || !body.password.length) return null;
  const company_id = body.company_id.trim().toUpperCase();
  return companyPattern.test(company_id) ? { company_id, password: body.password } : null;
}

const asyncRoute = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
let activeUploads = 0;
const multipart = multer({ storage: multer.diskStorage({
  destination: (req, file, done) => done(null, req.uploadDirectory),
  filename: (req, file, done) => done(null, "upload"),
}), limits: { files: 1, fields: 4, parts: 6, fileSize: MAX_BYTES, fieldSize: 512 } }).single("file");

function withUpload(handler) {
  return asyncRoute(async (req, res) => {
    if (activeUploads >= 3) return res.status(503).json({ error: "Upload capacity reached" });
    activeUploads++;
    let timer;
    try {
      req.uploadDirectory = await fsp.mkdtemp(path.join(os.tmpdir(), "hcmv-upload-"));
      timer = setTimeout(() => req.destroy(), 25_000);
      await new Promise((resolve, reject) => {
        const aborted = () => reject(Object.assign(new Error("Upload aborted"), { status: 400 }));
        req.once("aborted", aborted);
        multipart(req, res, error => {
          req.off("aborted", aborted);
          if (error) reject(error);
          else resolve();
        });
      });
      clearTimeout(timer);
      if (!req.file?.size) return res.status(400).json({ error: "A nonempty file is required" });
      await handler(req, res);
    } finally {
      clearTimeout(timer);
      activeUploads--;
      if (req.uploadDirectory) await fsp.rm(req.uploadDirectory, { recursive: true, force: true, maxRetries: 3 });
    }
  });
}

async function inspectUpload(file) {
  const started = performance.now();
  const handle = await fsp.open(file.path, "r");
  const header = Buffer.alloc(96);
  let bytesRead;
  try { ({ bytesRead } = await handle.read(header)); } finally { await handle.close(); }
  const mediaType = detectMediaType(header.subarray(0, bytesRead));
  const filename = file.originalname.split(/[\\/]/).pop().replace(/[\x00-\x1f\x7f]/g, "").slice(0, 150) || "upload";
  const hash = await hashStream(fs.createReadStream(file.path));
  return { hash, filename, mediaType, timeMs: performance.now() - started };
}

app.get("/api/health", (req, res) => res.json({ status: "ok", time: new Date().toISOString() }));
app.get("/api/health/forensics", limiter(10), asyncRoute(async (req, res) => {
  res.json(await forensic.run("health"));
}));
app.get("/api/health/ipfs", limiter(10), asyncRoute(async (req, res) => res.json(await ipfs.health())));
app.get("/api/ipfs/dashboard", proofLimit, asyncRoute(async (req, res) => {
  const offset = Number(req.query.offset ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0) return res.status(400).json({ error: "Invalid pagination" });
  const { total, records } = db.ipfsRegistrations(offset, 12);
  const node = await ipfs.health().catch(() => ({ status: "unavailable" }));
  if (node.status === "ok") {
    for (let start = 0; start < records.length; start += 4) {
      await Promise.all(records.slice(start, start + 4).map(async record => {
        record.pinStatus = await ipfs.pinStatus(record.cid);
      }));
    }
  }
  res.json({ node, total, offset, pageSize: 12, records });
}));
app.use("/api/operator", operator.router(db));
app.get("/api/company/list", (req, res) => res.json(db.listCompanies()));
app.post("/api/company/login", authLimit, (req, res) => {
  const input = credentials(req.body);
  const account = input && db.authenticateCompany(input.company_id, input.password);
  if (!account) return res.status(401).json({ error: "Invalid company ID or password" });
  respondWithSession(res, input.company_id, 200);
});
app.post("/api/company/register", authLimit, (req, res) => {
  const input = credentials(req.body);
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  if (!input || input.password.length < 12 || name.length > 100) {
    return res.status(400).json({ error: "Enter a valid company ID and a password with at least 12 characters" });
  }
  if (!db.createCompany({ ...input, name: name || input.company_id })) {
    return res.status(409).json({ error: "Company ID already exists" });
  }
  respondWithSession(res, input.company_id, 201);
});
app.post("/api/company/logout", requireCompany, (req, res) => {
  sessions.delete(tokenOf(req));
  res.json({ success: true });
});
app.get("/api/company/me", requireCompany, (req, res) => res.json(db.publisherInfo(req.company.company_id)));

function walletContext(req, operation) {
  const session = sessionOf(req);
  return { origin: req.get("origin"), publisherId: session?.company_id || "PUBLIC",
    session: session ? tokenOf(req) : null, operation };
}

function walletRequired(res) {
  return res.status(401).json({ error: "Connect MetaMask and sign this upload. The signature may be missing, expired, or already used.",
    code: "WALLET_PROOF_REQUIRED" });
}

function requireUploadWallet(operation) {
  return (req, res, next) => {
    const context = walletContext(req, operation);
    if (operation === wallet.REGISTER) {
      if (!context.session) return res.status(401).json({ error: "Company authentication required" });
      if (!db.companyStatus(context.publisherId)?.approved) return res.status(403).json({ error: "Publisher is awaiting operator approval" });
      if (!db.hasActiveKey(context.publisherId)) return res.status(403).json({ error: "Publisher has no active signing key" });
      if (requireIpfs && !ipfs.enabled) return res.status(503).json({ error: "Start Kubo and configure local IPFS before registering media", code: "IPFS_REQUIRED" });
    }
    const hash = req.get("x-hcmv-media-hash");
    const nonce = req.get("x-hcmv-wallet-nonce");
    const signature = req.get("x-hcmv-wallet-signature");
    if (!isHash(hash)) return walletRequired(res);
    const proof = wallet.consumeChallenge({ ...context, hash, nonce, signature });
    if (!proof) return walletRequired(res);
    req.walletAuthorization = { hash, proof, publisherId: context.publisherId };
    next();
  };
}

app.post("/api/wallet/challenge", walletLimit, (req, res) => {
  const { hash, address, chainId, purpose = "register" } = req.body || {};
  if (purpose !== "register" && purpose !== "verify") return res.status(400).json({ error: "Invalid wallet purpose" });
  const session = sessionOf(req);
  if (purpose === "register" && !session) return res.status(401).json({ error: "Sign in as a publisher before registering media" });
  if (purpose === "register" && !db.companyStatus(session.company_id)?.approved) {
    return res.status(403).json({ error: "Publisher is awaiting operator approval" });
  }
  if (purpose === "register" && !db.hasActiveKey(session.company_id)) return res.status(403).json({ error: "Publisher has no active signing key" });
  const context = walletContext(req, purpose === "register" ? wallet.REGISTER : wallet.VERIFY);
  if (!walletOrigins.has(context.origin)) return res.status(403).json({ error: "This portal origin is not enabled for wallet signing" });
  const result = wallet.makeChallenge({ ...context, hash, address, chainId });
  if (!result) return res.status(400).json({ error: "Provide a valid media hash, wallet address and network ID" });
  res.json(result);
});

app.post(["/api/register", "/api/media/register"], authLimit, requireUploadWallet(wallet.REGISTER), withUpload(async (req, res) => {
  const { publisherId, proof: walletProof } = req.walletAuthorization;
  const file = await inspectUpload(req.file);
  if (file.hash !== req.walletAuthorization.hash) return walletRequired(res);
  const existing = db.findBlock(file.hash);
  if (existing) return res.status(409).json({ error: "File already registered", code: "FILE_ALREADY_REGISTERED", block: existing });
  let phash = null;
  let reference = null;
  let features = null;
  if (supportsImageForensics(file.mediaType)) {
    const measured = await forensic.run("fingerprint", { upload: req.file.path, cacheFeatures: true });
    if (!measured.analysisUnavailable) {
      if (measured.error || measured.mediaType !== file.mediaType) return res.status(415).json({ error: "Invalid image file" });
      phash = measured.phash;
      features = measured.features;
      reference = await fsp.readFile(req.file.path);
    }
  }
  const cid = await ipfs.add(req.file.path, file.hash, req.file.size);
  const result = db.registerFile({ sha256: file.hash, fileName: file.filename, size: req.file.size,
    companyId: publisherId, mediaType: file.mediaType, phash, reference, features, cid, walletProof });
  if (result.error) {
    if (result.error === "WALLET_PROOF_INVALID") return res.status(401).json({ error: "Wallet proof expired or was already used", code: result.error });
    const status = result.error === "PUBLISHER_APPROVAL_OR_KEY_REQUIRED" ? 403 : 409;
    const message = result.error === "FILE_ALREADY_REGISTERED" ? "File already registered" :
      result.error === "BLOCKCHAIN_INTEGRITY_FAILED" ? "Ledger integrity check failed" :
      result.error === "CLOCK_BEHIND_LEDGER" ? "Server clock is behind records in the ledger" :
        "Publisher approval and an active key are required";
    return res.status(status).json({ error: message, code: result.error, block: result.block });
  }
  res.status(201).json({ success: true, file_hash: file.hash, registered_by: publisherId,
    mediaType: file.mediaType, verificationMode: phash ? "image_forensics" : "exact_only", ...result });
}));

app.post(["/api/upload", "/api/media/verify"], uploadLimit, requireUploadWallet(wallet.VERIFY), withUpload(async (req, res) => {
  const started = performance.now();
  const file = await inspectUpload(req.file);
  if (file.hash !== req.walletAuthorization.hash) return walletRequired(res);
  const result = await verify({ ...file, size: req.file.size, upload: req.file.path, started, times: { sha256AndHeader: file.timeMs } });
  db.saveReport(result, sessionOf(req)?.company_id);
  res.json(result);
}));

app.get("/api/verify/:hash", uploadLimit, asyncRoute(async (req, res) => {
  const hash = req.params.hash.toLowerCase();
  if (!isHash(hash)) return res.status(400).json({ error: "Invalid SHA-256 hash" });
  const result = await verify({ hash, filename: null, size: null, mediaType: null });
  if (result.verdict === "VERIFIED_ORIGINAL") {
    result.verdict = "INCONCLUSIVE";
    result.explanation = "A valid signed registration exists for this hash. Upload the file to verify its bytes.";
  }
  res.json(result);
}));

app.get("/api/media/:id", (req, res) => {
  const media = idPattern.test(req.params.id) && db.getMedia(req.params.id);
  if (!media) return res.status(404).json({ error: "Media not found" });
  res.json(media);
});
app.get("/api/media/:id/reference", requireCompany, (req, res) => {
  const media = idPattern.test(req.params.id) && db.getMedia(req.params.id);
  if (!media || media.company_id !== req.company.company_id) return res.status(404).json({ error: "Reference unavailable" });
  const record = db.getReference(media.media_id);
  if (!record?.reference) return res.status(404).json({ error: "Reference unavailable" });
  res.attachment("registered-reference").type("application/octet-stream").send(Buffer.from(record.reference));
});

app.get("/api/media/:id/ipfs", proofLimit, requireCompany, asyncRoute(async (req, res) => {
  const media = idPattern.test(req.params.id) && db.getMedia(req.params.id);
  if (!media || media.company_id !== req.company.company_id || !media.cid) return res.status(404).json({ error: "IPFS reference unavailable" });
  const block = db.sourceForMedia(media.media_id);
  const proof = db.cryptographicEvidence(block);
  if (!proof.chain || !proof.merkle || proof.signature !== "valid") {
    return res.status(409).json({ error: "Registration evidence failed validation" });
  }
  const bytes = await ipfs.read(media.cid, block.file_hash, block.file_size);
  res.attachment(block.file_name).type("application/octet-stream").send(bytes);
}));

function fetchReport(req, res, next) {
  const record = idPattern.test(req.params.id) && db.getReport(req.params.id);
  if (!record) return res.status(404).json({ error: "Report unavailable" });
  res.set("Referrer-Policy", "no-referrer");
  req.report = JSON.parse(record.report);
  next();
}
app.get("/api/verification", requireCompany, (req, res) => {
  const offset = Number(req.query.offset ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0) return res.status(400).json({ error: "Invalid pagination" });
  res.json({ offset, reports: db.listReports(req.company.company_id, 25, offset) });
});
app.get("/api/verification/:id", fetchReport, (req, res) => res.json(req.report));
app.get("/api/verification/:id/report", proofLimit, fetchReport, (req, res) => writeReport(req.report, res));

app.get(["/api/chain", "/api/blockchain"], (req, res) => {
  const limit = Number(req.query.limit ?? 20);
  const offset = Number(req.query.offset ?? 0);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
      !Number.isSafeInteger(offset) || offset < 0) return res.status(400).json({ error: "Invalid pagination" });
  res.json({ total: db.getChainLength(), limit, offset, blocks: db.getChain(limit, offset) });
});
app.get("/api/chain/length", (req, res) => res.json({ length: db.getChainLength() }));
app.get(["/api/chain/validate", "/api/blockchain/validate"], proofLimit, (req, res) => {
  const chain = db.validateChain();
  const signatureIssues = [];
  if (chain.valid) {
    for (let offset = 0; offset < chain.length; offset += 100) {
      for (const block of db.getChain(100, offset)) {
        if (block.block_index === 1 || block.version === 1) continue;
        const item = db.cryptographicEvidence(block, chain);
        if (item.signature !== "valid") signatureIssues.push({ block: block.block_index, status: item.signature });
      }
    }
  }
  res.json({ ...chain, signatureIssues });
});
app.get("/api/blockchain/proof/:mediaId", proofLimit, (req, res) => {
  const block = idPattern.test(req.params.mediaId) && db.sourceForMedia(req.params.mediaId);
  if (!block) return res.status(404).json({ error: "Registration not found" });
  const proof = db.cryptographicEvidence(block);
  const registration = db.byBlock(block.block_index);
  let signedRecord = null;
  if (proof.keyId && registration) {
    signedRecord = { manifest: JSON.parse(registration.manifest), signature: registration.signature,
      publicKey: db.publicSigningKey(proof.keyId), walletProof: proof.wallet?.status === 'valid' ? JSON.parse(registration.wallet_proof) : null };
  }
  res.json({ ...proof, verified: proof.chain && proof.merkle, blockHash: block.block_hash, signedRecord });
});
app.post("/api/blockchain/proof/verify", proofLimit, (req, res) => {
  const { leaf, root, proof } = req.body || {};
  res.json({ valid: verifyProof(leaf, root, proof) });
});

app.use("/api", (req, res) => res.status(404).json({ error: "API route not found" }));
const dist = path.join(__dirname, "../dist");
if (fs.existsSync(path.join(dist, "index.html"))) {
  app.use(express.static(dist));
  app.get("*", (req, res) => res.sendFile(path.join(dist, "index.html")));
}
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.code === "IPFS_UNAVAILABLE") return res.status(503).json({ error: error.message, code: error.code });
  if (error instanceof multer.MulterError) return res.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({ error: "Upload limits exceeded" });
  if (error.code === "INVALID_IMAGE") return res.status(415).json({ error: "Invalid or unsupported image" });
  if (error.code?.startsWith("FORENSICS_")) return res.status(error.code === "FORENSICS_TIMEOUT" ? 504 : 503).json({ error: "Image processing is unavailable", code: error.code });
  if (error.status) return res.status(error.status).json({ error: error.status === 415 ? error.message : "Invalid request" });
  console.error("API request failed", error.code || error.name);
  res.status(500).json({ error: "Internal server error" });
});

if (require.main === module) {
  const server = app.listen(PORT, () => console.log(`HCMV listening on port ${PORT}`));
  server.requestTimeout = 35_000;
  server.headersTimeout = 10_000;
}
module.exports = { app };
