"use strict";

const { DatabaseSync } = require("node:sqlite");
const crypto = require("node:crypto");
const path = require("node:path");
const fs = require("node:fs");
const evidence = require("./crypto-evidence");
const wallet = require("./wallet");

const databasePath = process.env.HCMV_DB_PATH || path.join(__dirname, "data", "deepfake.db");
if (databasePath !== ":memory:") fs.mkdirSync(path.dirname(databasePath), { recursive: true });
const db = new DatabaseSync(databasePath);
db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");

function transaction(operation) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = operation();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function mine(block) {
  do {
    block.nonce++;
    block.block_hash = evidence.blockHash(block);
  } while (!block.block_hash.startsWith("0".repeat(block.difficulty)));
  return block;
}

const insertBlock = block => db.prepare(`
  INSERT INTO blockchain (block_index, previous_hash, timestamp, file_hash, file_name,
    file_size, company_id, block_hash, nonce, version, difficulty, merkle_root)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`).run(block.block_index, block.previous_hash, block.timestamp, block.file_hash, block.file_name,
  block.file_size, block.company_id, block.block_hash, block.nonce, block.version, block.difficulty, block.merkle_root);

transaction(() => {
  const version = db.prepare("PRAGMA user_version").get().user_version;
  if (version > 3) throw new Error("Database schema is newer than this application");
  if (version === 3) return;
  if (version === 2) {
    addWalletProofs();
    return;
  }
  if (version === 1) {
    addReportHistory();
    addWalletProofs();
    return;
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS companies (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
      password TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS blockchain (
      block_index INTEGER PRIMARY KEY AUTOINCREMENT, previous_hash TEXT NOT NULL,
      timestamp TEXT NOT NULL DEFAULT (datetime('now')), file_hash TEXT UNIQUE NOT NULL,
      file_name TEXT NOT NULL, file_size INTEGER NOT NULL, company_id TEXT NOT NULL,
      block_hash TEXT NOT NULL, nonce INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS uploads (
      id INTEGER PRIMARY KEY AUTOINCREMENT, file_hash TEXT NOT NULL, file_name TEXT NOT NULL,
      file_size INTEGER NOT NULL, uploader TEXT NOT NULL DEFAULT 'anonymous',
      uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS verifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT, upload_id INTEGER NOT NULL, file_hash TEXT NOT NULL,
      is_registered INTEGER NOT NULL, block_index INTEGER, registered_by TEXT, registered_at TEXT,
      verdict TEXT NOT NULL, verified_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    ALTER TABLE companies ADD COLUMN approved INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE blockchain ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE blockchain ADD COLUMN difficulty INTEGER NOT NULL DEFAULT 2;
    ALTER TABLE blockchain ADD COLUMN merkle_root TEXT;
    CREATE TABLE publisher_keys (
      key_id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(company_id),
      public_key TEXT NOT NULL, encrypted_key TEXT NOT NULL, created_at TEXT NOT NULL,
      retired_at TEXT, revoked_at TEXT
    );
    CREATE UNIQUE INDEX active_publisher_key ON publisher_keys(company_id)
      WHERE retired_at IS NULL AND revoked_at IS NULL;
    CREATE TABLE registrations (
      media_id TEXT PRIMARY KEY, block_index INTEGER UNIQUE NOT NULL REFERENCES blockchain(block_index),
      company_id TEXT NOT NULL REFERENCES companies(company_id), registered_at TEXT NOT NULL,
      phash TEXT, media_type TEXT NOT NULL, reference BLOB, features TEXT,
      manifest TEXT NOT NULL, signature TEXT NOT NULL
    );
    CREATE INDEX registration_date ON registrations(registered_at DESC);
    CREATE INDEX publisher_media ON registrations(company_id, registered_at DESC);
    CREATE TABLE hcmv_reports (
      verification_id TEXT PRIMARY KEY, created_at TEXT NOT NULL, report TEXT NOT NULL
    );
    CREATE TABLE publisher_audit (
      id INTEGER PRIMARY KEY, company_id TEXT NOT NULL, event TEXT NOT NULL, created_at TEXT NOT NULL
    );
  `);
  const oldScore = ["ai", "deepfake", "score"].join("_");
  if (db.prepare("PRAGMA table_info(verifications)").all().some(column => column.name === oldScore)) {
    db.exec(`ALTER TABLE verifications DROP COLUMN ${oldScore}`);
  }
  if (!db.prepare("SELECT 1 FROM blockchain LIMIT 1").get()) {
    const zeros = "0".repeat(64);
    insertBlock(mine({ block_index: 1, previous_hash: zeros, timestamp: now(), file_hash: zeros,
      file_name: "GENESIS", file_size: 0, company_id: "SYSTEM", nonce: 0, version: 2,
      difficulty: 2, merkle_root: null }));
  }
  addReportHistory();
  addWalletProofs();
});

function addWalletProofs() {
  db.exec(`
    ALTER TABLE registrations ADD COLUMN wallet_proof TEXT;
    CREATE UNIQUE INDEX registration_wallet_nonce ON registrations(json_extract(wallet_proof, '$.message.nonce'))
      WHERE wallet_proof IS NOT NULL;
    PRAGMA user_version = 3;
  `);
}

function addReportHistory() {
  db.exec(`
    ALTER TABLE hcmv_reports ADD COLUMN company_id TEXT REFERENCES companies(company_id);
    CREATE INDEX company_verification_history ON hcmv_reports(company_id, created_at DESC);
    PRAGMA user_version = 2;
  `);
}

function now() { return new Date().toISOString(); }
function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const derived = crypto.scryptSync(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
  return `scrypt1$${salt}$${derived.toString("hex")}`;
}
function equal(a, b) {
  return a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
function authenticateCompany(companyId, password) {
  const company = db.prepare("SELECT * FROM companies WHERE company_id = ?").get(companyId);
  if (!company) {
    hashPassword(password);
    return null;
  }
  const [, salt] = company.password.split("$");
  if (salt) return equal(hashPassword(password, salt), company.password) ? company : null;
  if (["CORP001", "CORP002", "CORP003"].includes(companyId)) {
    hashPassword(password);
    return null;
  }
  const legacy = evidence.sha256(password + "DEEPFAKE_SALT_2024");
  if (!equal(legacy, company.password)) return null;
  db.prepare("UPDATE companies SET password = ? WHERE company_id = ? AND password = ?")
    .run(hashPassword(password), companyId, company.password);
  return company;
}
function createCompany({ company_id, name, password }) {
  const result = db.prepare("INSERT OR IGNORE INTO companies (company_id, name, password) VALUES (?, ?, ?)")
    .run(company_id, name, hashPassword(password));
  return Boolean(result.changes);
}
function resetPassword(companyId, password) {
  return transaction(() => {
    const changed = db.prepare("UPDATE companies SET password = ? WHERE company_id = ?")
      .run(hashPassword(password), companyId).changes;
    if (!changed) throw new Error("Publisher does not exist");
    audit(companyId, "password_reset");
  });
}
const companyStatus = id => db.prepare("SELECT company_id, name, approved, created_at FROM companies WHERE company_id = ?").get(id);
const listCompanies = () => db.prepare("SELECT company_id, name, created_at, approved FROM companies ORDER BY company_id LIMIT 200").all();
const findBlock = hash => db.prepare("SELECT * FROM blockchain WHERE file_hash = ? AND block_index > 1").get(hash);
const lastBlock = () => db.prepare("SELECT * FROM blockchain ORDER BY block_index DESC LIMIT 1").get();
const getChain = (limit, offset) => db.prepare("SELECT * FROM blockchain ORDER BY block_index DESC LIMIT ? OFFSET ?").all(limit, offset);
const getChainLength = () => db.prepare("SELECT COUNT(*) AS count FROM blockchain").get().count;
const audit = (companyId, event) => db.prepare("INSERT INTO publisher_audit (company_id, event, created_at) VALUES (?, ?, ?)").run(companyId, event, now());

function masterKey() {
  const key = process.env.HCMV_KEY_ENCRYPTION_KEY;
  if (!evidence.isHash(key)) throw new Error("Configure HCMV_KEY_ENCRYPTION_KEY as 64 lowercase hexadecimal digits");
  return Buffer.from(key, "hex");
}
function encryptKey(privateKey, keyId, companyId) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", masterKey(), iv);
  cipher.setAAD(Buffer.from(JSON.stringify([keyId, companyId])));
  const payload = Buffer.concat([cipher.update(privateKey.export({ type: "pkcs8", format: "der" })), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), payload]).toString("base64");
}
function decryptKey(key) {
  const buffer = Buffer.from(key.encrypted_key, "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", masterKey(), buffer.subarray(0, 12));
  decipher.setAAD(Buffer.from(JSON.stringify([key.key_id, key.company_id])));
  decipher.setAuthTag(buffer.subarray(12, 28));
  return crypto.createPrivateKey({ key: Buffer.concat([decipher.update(buffer.subarray(28)), decipher.final()]),
    type: "pkcs8", format: "der" });
}
const activeKey = id => db.prepare("SELECT * FROM publisher_keys WHERE company_id = ? AND retired_at IS NULL AND revoked_at IS NULL").get(id);
function provisionKey(companyId, command) {
  return transaction(() => {
    const company = companyStatus(companyId);
    if (!company) throw new Error("Publisher does not exist");
    if (command === "rotate" && !company.approved) throw new Error("Publisher is awaiting approval");
    const current = activeKey(companyId);
    if (command === "approve" && current) return current.key_id;
    const pair = crypto.generateKeyPairSync("ed25519");
    const publicKey = pair.publicKey.export({ type: "spki", format: "pem" });
    const keyId = evidence.sha256(publicKey);
    const timestamp = now();
    if (current) db.prepare("UPDATE publisher_keys SET retired_at = ? WHERE key_id = ?").run(timestamp, current.key_id);
    db.prepare("INSERT INTO publisher_keys VALUES (?, ?, ?, ?, ?, NULL, NULL)")
      .run(keyId, companyId, publicKey, encryptKey(pair.privateKey, keyId, companyId), timestamp);
    db.prepare("UPDATE companies SET approved = 1 WHERE company_id = ?").run(companyId);
    audit(companyId, command);
    return keyId;
  });
}
// Operator views expose only public company metadata, never passwords or private keys.
function operatorPublishers(offset, limit = 25) {
  const companies = db.prepare(`SELECT c.company_id, c.name, c.approved, c.created_at,
    (SELECT event FROM publisher_audit a WHERE a.company_id = c.company_id
      AND a.event IN ('approve','reject') ORDER BY a.id DESC LIMIT 1) AS review,
    (SELECT key_id FROM publisher_keys k WHERE k.company_id = c.company_id
      AND k.retired_at IS NULL AND k.revoked_at IS NULL) AS active_key
    FROM companies c ORDER BY c.company_id LIMIT ? OFFSET ?`).all(limit, offset);
  return { companies, total: db.prepare("SELECT count(*) AS total FROM companies").get().total };
}

function rejectPublisher(companyId) {
  return transaction(() => {
    const company = companyStatus(companyId);
    if (!company) throw new Error("Publisher does not exist");
    if (company.approved) throw new Error("Approved publisher cannot be rejected");
    const last = db.prepare("SELECT event FROM publisher_audit WHERE company_id = ? AND event IN ('approve','reject') ORDER BY id DESC LIMIT 1").get(companyId);
    if (last?.event !== "reject") audit(companyId, "reject");
  });
}

function revokeKey(companyId, keyId) {
  return transaction(() => {
    const changed = db.prepare("UPDATE publisher_keys SET revoked_at = ? WHERE company_id = ? AND key_id = ? AND revoked_at IS NULL")
      .run(now(), companyId, keyId).changes;
    if (!changed) throw new Error("Key not found or already revoked");
    audit(companyId, "revoke " + keyId);
  });
}

const byBlock = index => db.prepare(`
  SELECT media_id, block_index, company_id, registered_at, phash, media_type, manifest, signature, wallet_proof
  FROM registrations WHERE block_index = ?
`).get(index);
const getMedia = mediaId => db.prepare(`
  SELECT media_id, block_index, company_id, registered_at, phash, media_type,
    json_extract(manifest, '$.cid') AS cid
  FROM registrations WHERE media_id = ?
`).get(mediaId);
const getReference = mediaId => db.prepare("SELECT reference, features FROM registrations WHERE media_id = ?").get(mediaId);

function validateChain() {
  const rows = db.prepare(`SELECT b.*, r.manifest, r.signature
    FROM blockchain b LEFT JOIN registrations r ON b.block_index = r.block_index ORDER BY b.block_index`);
  let previous;
  const zero = "0".repeat(64);
  for (const block of rows.iterate()) {
    const fail = reason => ({ valid: false, bad_index: block.block_index, reason });
    if (![1, 2].includes(block.version) || block.difficulty !== 2 ||
        !Number.isSafeInteger(block.nonce) || block.nonce < 1 ||
        !Number.isSafeInteger(block.file_size) || !evidence.isHash(block.file_hash) ||
        !evidence.isHash(block.block_hash)) return fail("invalid_schema");
    const stamp = Date.parse(block.version === 1 ? block.timestamp.replace(" ", "T") + "Z" : block.timestamp);
    if (!Number.isFinite(stamp) || stamp > Date.now() + 60_000 ||
        (block.version === 2 && new Date(stamp).toISOString() !== block.timestamp) ||
        (previous?.version === 2 && block.timestamp < previous.timestamp)) return fail("invalid_timestamp");
    if (block.block_index !== (previous?.block_index ?? 0) + 1 ||
        block.previous_hash !== (previous?.block_hash ?? zero) ||
        (previous?.version === 2 && block.version === 1)) return fail("broken_link");
    if (!previous && (block.file_hash !== zero || block.file_name !== "GENESIS" ||
        block.file_size !== 0 || block.company_id !== "SYSTEM" || block.merkle_root !== null)) return fail("invalid_genesis");
    if (previous && (block.file_size < 1 || block.file_hash === zero)) return fail("invalid_media_record");
    if (block.version === 1 && (block.manifest !== null || block.merkle_root !== null)) return fail("unexpected_legacy_manifest");
    if (block.version === 2 && previous) {
      try {
        const manifest = JSON.parse(block.manifest);
        if (![1, 2].includes(manifest.version) || manifest.sha256 !== block.file_hash ||
            manifest.publisherId !== block.company_id || manifest.registeredAt !== block.timestamp ||
            evidence.leafHash(manifest, block.signature) !== block.merkle_root) return fail("merkle_mismatch");
      } catch { return fail("missing_or_corrupt_manifest"); }
    }
    if (!block.block_hash.startsWith("00") || evidence.blockHash(block) !== block.block_hash) return fail("proof_of_work_or_hash");
    previous = block;
  }
  return previous ? { valid: true, length: previous.block_index } : { valid: false, reason: "missing_genesis" };
}
function cryptographicEvidence(block, chain, timings = {}) {
  if (!block) return { chain: null, signature: null, merkle: null, inclusion: null };
  chain ??= validateChain();
  if (block.version === 1) return { chain: chain.valid, signature: "missing_legacy", merkle: null, inclusion: null };
  try {
    const record = byBlock(block.block_index);
    const manifest = JSON.parse(record.manifest);
    const key = db.prepare("SELECT key_id, company_id, public_key, created_at, retired_at, revoked_at FROM publisher_keys WHERE key_id = ?").get(manifest.keyId);
    const beforeSignature = performance.now();
    let signature = "invalid";
    if (!key) signature = "missing_key";
    else if (key.revoked_at) signature = "revoked";
    else if (key.company_id === block.company_id && manifest.mediaId === record.media_id &&
      manifest.phash === record.phash && manifest.mediaType === record.media_type &&
      manifest.registeredAt === record.registered_at && manifest.publisherId === record.company_id &&
      manifest.registeredAt >= key.created_at && (!key.retired_at || manifest.registeredAt <= key.retired_at) &&
      evidence.sha256(key.public_key) === key.key_id && evidence.verifySignature(manifest, record.signature, key.public_key)) {
      signature = "valid";
    }
    timings.ed25519 = performance.now() - beforeSignature;
    let walletEvidence = null;
    if (manifest.version === 2 || record.wallet_proof) {
      let proof;
      let valid = false;
      try {
        proof = JSON.parse(record.wallet_proof);
        valid = manifest.version === 2 && wallet.verifyProof(proof, manifest.publisherId, manifest.sha256, manifest.registeredAt) &&
          wallet.proofDigest(proof) === manifest.walletProofDigest;
      } catch {}
      walletEvidence = { status: valid ? "valid" : "invalid",
        address: valid ? proof.message.wallet : null, chainId: valid ? proof.chainId : null };
      if (!valid && signature === "valid") signature = "wallet_proof_invalid";
    }
    const beforeProof = performance.now();
    const inclusion = evidence.merkle([evidence.leafHash(manifest, record.signature)], 0);
    const merkle = evidence.verifyProof(inclusion.leaf, block.merkle_root, inclusion.proof);
    timings.merkle = performance.now() - beforeProof;
    return { chain: chain.valid, signature, merkle, wallet: walletEvidence,
      inclusion: { ...inclusion, root: block.merkle_root, blockId: block.block_index }, keyId: manifest.keyId };
  } catch {
    return { chain: chain.valid, signature: "invalid", merkle: false, inclusion: null };
  }
}

function registerFile(data) {
  return transaction(() => {
    if (!companyStatus(data.companyId)?.approved || !activeKey(data.companyId)) return { error: "PUBLISHER_APPROVAL_OR_KEY_REQUIRED" };
    const existing = findBlock(data.sha256);
    if (existing) return { error: "FILE_ALREADY_REGISTERED", block: existing };
    if (!validateChain().valid) return { error: "BLOCKCHAIN_INTEGRITY_FAILED" };
    const key = activeKey(data.companyId);
    const manifest = {
      version: data.walletProof ? 2 : 1, sha256: data.sha256, phash: data.phash, publisherId: data.companyId,
      mediaId: crypto.randomUUID(), registeredAt: now(), mediaType: data.mediaType,
      keyId: key.key_id, registrationId: crypto.randomUUID(), cid: data.cid ?? null,
    };
    if (data.walletProof) {
      if (!wallet.verifyProof(data.walletProof, data.companyId, data.sha256, manifest.registeredAt) ||
          db.prepare("SELECT 1 FROM registrations WHERE wallet_proof IS NOT NULL AND json_extract(wallet_proof, '$.message.nonce') = ?")
            .get(data.walletProof.message.nonce)) return { error: "WALLET_PROOF_INVALID" };
      manifest.walletProofDigest = wallet.proofDigest(data.walletProof);
    }
    const signature = evidence.sign(manifest, decryptKey(key));
    const last = lastBlock();
    if ((last.version === 2 && manifest.registeredAt < last.timestamp) || manifest.registeredAt < key.created_at) {
      return { error: "CLOCK_BEHIND_LEDGER" };
    }
    const block = mine({ version: 2, difficulty: 2, block_index: last.block_index + 1,
      previous_hash: last.block_hash, timestamp: manifest.registeredAt, file_hash: data.sha256,
      file_name: data.fileName, file_size: data.size, company_id: data.companyId, nonce: 0,
      merkle_root: evidence.leafHash(manifest, signature) });
    insertBlock(block);
    db.prepare(`INSERT INTO registrations (media_id, block_index, company_id, registered_at,
      phash, media_type, reference, features, manifest, signature, wallet_proof)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      manifest.mediaId, block.block_index, data.companyId, manifest.registeredAt, manifest.phash,
      manifest.mediaType, data.reference, data.features ? JSON.stringify(data.features) : null, JSON.stringify(manifest), signature,
      data.walletProof ? JSON.stringify(data.walletProof) : null);
    audit(data.companyId, "register " + manifest.mediaId);
    return { block, mediaId: manifest.mediaId, signatureStatus: "valid", cid: manifest.cid,
      wallet: data.walletProof ? { address: data.walletProof.message.wallet, chainId: data.walletProof.chainId } : null };
  });
}
const candidateRows = limit => db.prepare(`
  SELECT media_id, blockchain.file_hash, phash FROM registrations
  JOIN blockchain USING(block_index) WHERE phash IS NOT NULL ORDER BY registered_at DESC, media_id LIMIT ?
`).all(limit);
const sourceForMedia = id => db.prepare("SELECT b.* FROM registrations r JOIN blockchain b USING(block_index) WHERE media_id = ?").get(id);
const saveReport = (report, companyId = null) => db.prepare(
  "INSERT INTO hcmv_reports (verification_id, created_at, report, company_id) VALUES (?, ?, ?, ?)"
).run(report.verificationId, report.verifiedAt, JSON.stringify(report), companyId);
const listReports = (companyId, limit, offset) => db.prepare(
  "SELECT verification_id, created_at, json_extract(report, '$.verdict') AS verdict FROM hcmv_reports " +
  "WHERE company_id = ? ORDER BY created_at DESC, verification_id LIMIT ? OFFSET ?"
).all(companyId, limit, offset);
const getReport = id => db.prepare("SELECT report FROM hcmv_reports WHERE verification_id = ?").get(id);
const publicSigningKey = id => db.prepare("SELECT key_id, company_id, public_key, created_at, retired_at, revoked_at FROM publisher_keys WHERE key_id = ?").get(id);
const publisherInfo = id => ({
  company: companyStatus(id),
  keys: db.prepare("SELECT key_id, public_key, created_at, retired_at, revoked_at FROM publisher_keys WHERE company_id = ? ORDER BY created_at DESC LIMIT 100").all(id),
  media: db.prepare("SELECT media_id, block_index, registered_at, phash FROM registrations WHERE company_id = ? ORDER BY registered_at DESC LIMIT 100").all(id),
  audit: db.prepare("SELECT event, created_at FROM publisher_audit WHERE company_id = ? ORDER BY id DESC LIMIT 100").all(id),
});

function ipfsRegistrations(offset, limit) {
  const total = db.prepare("SELECT count(*) AS count FROM registrations WHERE json_extract(manifest, '$.cid') IS NOT NULL").get().count;
  const records = db.prepare(`SELECT r.media_id, b.block_index, b.file_name, b.file_size, b.file_hash, r.registered_at,
    json_extract(r.manifest, '$.cid') AS cid FROM registrations r JOIN blockchain b USING(block_index)
    WHERE cid IS NOT NULL ORDER BY b.block_index DESC LIMIT ? OFFSET ?`).all(limit, offset);
  return { total, records };
}

module.exports = { hasActiveKey: id => Boolean(activeKey(id)), operatorPublishers, rejectPublisher, ipfsRegistrations, authenticateCompany, createCompany, resetPassword, companyStatus, listCompanies, findBlock,
  getChain, getChainLength, validateChain, registerFile, cryptographicEvidence, provisionKey, revokeKey,
  getMedia, getReference, candidateRows, sourceForMedia, byBlock, saveReport, getReport, listReports, publisherInfo, publicSigningKey,
  close: () => db.close() };
