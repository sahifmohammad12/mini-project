"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const { Wallet } = require("ethers");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const { sha256, blockHash } = require("../crypto-evidence");

const workspace = path.resolve(__dirname, "../..");
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "hcmv-tests-"));
const database = path.join(directory, "test.db");
process.env.HCMV_DB_PATH = database;
process.env.HCMV_FORENSIC_TIMEOUT_MS ||= "45000";
delete process.env.HCMV_IPFS_API_URL;
process.env.HCMV_IPFS_REQUIRED = "0";
process.env.HCMV_WALLET_ORIGINS = "http://127.0.0.1:4000";
process.env.HCMV_KEY_ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");
const python = process.env.HCMV_PYTHON || (process.platform === "win32" ? "python.exe" : "python3");
const fixture = name => path.join(directory, name);
const current = new DatabaseSync(database);
const zero = "0".repeat(64);
const genesis = { version: 1, block_index: 1, previous_hash: zero, file_hash: zero,
  file_name: "GENESIS", file_size: 0, company_id: "SYSTEM", nonce: 0 };
do { genesis.nonce++; genesis.block_hash = blockHash(genesis); } while (!genesis.block_hash.startsWith("00"));
current.exec(`
  CREATE TABLE blockchain (block_index INTEGER PRIMARY KEY AUTOINCREMENT, previous_hash TEXT NOT NULL,
    timestamp TEXT NOT NULL DEFAULT (datetime('now')), file_hash TEXT UNIQUE NOT NULL, file_name TEXT NOT NULL,
    file_size INTEGER NOT NULL, company_id TEXT NOT NULL, block_hash TEXT NOT NULL, nonce INTEGER NOT NULL);
  CREATE TABLE companies (id INTEGER PRIMARY KEY AUTOINCREMENT, company_id TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
    password TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
  CREATE TABLE verifications (id INTEGER PRIMARY KEY AUTOINCREMENT, upload_id INTEGER NOT NULL, file_hash TEXT NOT NULL,
    is_registered INTEGER NOT NULL, block_index INTEGER, registered_by TEXT, registered_at TEXT,
    ai_deepfake_score REAL, verdict TEXT NOT NULL, verified_at TEXT NOT NULL DEFAULT (datetime('now')));
`);
const password = "isolated-test-passphrase";
current.prepare("INSERT INTO companies (company_id, name, password) VALUES (?, ?, ?)")
  .run("LEGACY", "Legacy", sha256(password + "DEEPFAKE_SALT_2024"));
const insertLegacy = current.prepare(`INSERT INTO blockchain (block_index, previous_hash, file_hash, file_name,
  file_size, company_id, block_hash, nonce) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
insertLegacy.run(1, zero, zero, "GENESIS", 0, "SYSTEM", genesis.block_hash, genesis.nonce);
const historical = { version: 1, block_index: 2, previous_hash: genesis.block_hash, file_hash: sha256("original"),
  file_name: "historical.png", file_size: 8, company_id: "LEGACY", nonce: 0 };
do { historical.nonce++; historical.block_hash = blockHash(historical); } while (!historical.block_hash.startsWith("00"));
insertLegacy.run(2, genesis.block_hash, historical.file_hash, historical.file_name, 8, "LEGACY", historical.block_hash, historical.nonce);
current.prepare("INSERT INTO verifications (upload_id, file_hash, is_registered, verdict, ai_deepfake_score) VALUES (1, ?, 1, 'historical', .3)").run(historical.file_hash);

const db = require("../db");
const { app } = require("../server");
const server = app.listen(0, "127.0.0.1");

test("API integration against an isolated migrated database", { timeout: 180_000 }, async t => {
  if (!server.listening) await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  const json = (endpoint, body, token) => fetch(url + endpoint, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: process.env.HCMV_WALLET_ORIGINS, ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: JSON.stringify(body),
  });
  const signer = Wallet.createRandom();
  const upload = async (endpoint, name, type = "image/png", token) => {
    const form = new FormData();
    const bytes = fs.readFileSync(fixture(name));
    form.append("file", new Blob([bytes], { type }), name);
    const hash = sha256(bytes);
    const headers = { Origin: process.env.HCMV_WALLET_ORIGINS, ...(token ? { Authorization: "Bearer " + token } : {}) };
    const purpose = endpoint === "/api/register" ? "register" : "verify";
    if (token || purpose === "verify") {
      const response = await json("/api/wallet/challenge", { hash, address: signer.address, chainId: 1, purpose }, token);
      if (response.ok) {
        const challenge = await response.json();
        const { EIP712Domain, ...types } = challenge.typedData.types;
        headers["X-HCMV-Media-Hash"] = hash;
        headers["X-HCMV-Wallet-Nonce"] = challenge.nonce;
        headers["X-HCMV-Wallet-Signature"] = await signer.signTypedData(challenge.typedData.domain, types, challenge.typedData.message);
      }
    }
    return fetch(url + endpoint, { method: "POST", headers, body: form });
  };
  const get = (endpoint, token) => fetch(url + endpoint, { headers: token ? { Authorization: "Bearer " + token } : {} });
  const data = spawnSync(python, [path.join(workspace, "benchmarks/generate_dataset.py"), "--output", directory]);
  assert.equal(data.status, 0, data.stderr?.toString() || data.error?.message);
  const ready = await get("/api/health/forensics");
  assert.equal(ready.status, 200, ready.ok ? undefined : await ready.text());
  let token, mediaId, reportId, keyId;
  const original = "evaluation-37-original.png";
  await t.test("migration, legacy hash lookup, and password upgrade", async () => {
    assert.equal(db.validateChain().valid, true);
    assert.equal(current.prepare("SELECT count(*) AS count FROM verifications").get().count, 1);
    assert.equal(current.prepare("PRAGMA table_info(verifications)").all().some(row => row.name.endsWith("_score")), false);
    const legacy = await json("/api/company/login", { company_id: "LEGACY", password });
    assert.equal(legacy.status, 200);
    assert.match(current.prepare("SELECT password FROM companies WHERE company_id='LEGACY'").get().password, /^scrypt1/);
    const report = await (await get("/api/verify/" + historical.file_hash)).json();
    assert.equal(report.verdict, "AUTHENTICATION_FAILED");
    assert.equal(report.cryptography.signature, "missing_legacy");
  });
  await t.test("reject unauthorized registration and provision approval", async () => {
    assert.equal((await upload("/api/register", original)).status, 401);
    const created = await json("/api/company/register", { company_id: "PUBLISH", name: "Test publisher", password });
    assert.equal(created.status, 201);
    token = (await created.json()).token;
    assert.equal((await upload("/api/register", original, "image/png", token)).status, 403);
    keyId = db.provisionKey("PUBLISH", "approve");
    const publisher = await (await get("/api/company/me", token)).json();
    assert.equal(publisher.keys[0].key_id, keyId);
    assert.equal(publisher.keys[0].encrypted_key, undefined);
  });
  await t.test("write signed registration, reject duplicates, and restrict original bytes", async () => {
    const response = await upload("/api/register", original, "image/png", token);
    assert.equal(response.status, 201, response.status === 201 ? "" : await response.text());
    ({ mediaId } = await response.json());
    assert.equal((await upload("/api/register", original, "image/png", token)).status, 409);
    assert.equal((await upload("/api/register", "calibration-11-original.png", "image/png", token)).status, 201);
    assert.equal((await get("/api/media/" + mediaId + "/reference")).status, 401);
    assert.equal((await get("/api/media/" + mediaId + "/reference", token)).status, 200);
  });
  await t.test("verify exact bytes, hash-only trust, and download PDF", async () => {
    const response = await upload("/api/upload", original, "image/png", token);
    assert.equal(response.status, 200);
    const report = await response.json();
    assert.equal(report.verdict, "VERIFIED_ORIGINAL");
    assert.equal(report.cryptography.signature, "valid");
    assert.equal(report.cryptography.merkle, true);
    reportId = report.verificationId;
    assert.equal((await get("/api/verification")).status, 401);
    const history = await (await get("/api/verification", token)).json();
    assert.equal(history.reports[0].verification_id, reportId);
    const hashLookup = await (await get("/api/verify/" + report.file_hash)).json();
    assert.equal(hashLookup.verdict, "INCONCLUSIVE");
    const pdf = await get("/api/verification/" + reportId + "/report");
    assert.equal(pdf.headers.get("content-type"), "application/pdf");
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");
  });
  for (const [name, mime, expectedSource, expectedVerdict] of [
    ["evaluation-37-jpeg65.jpg", "image/jpeg", true, null],
    ["evaluation-37-resized.png", "image/png", true, null],
    ["evaluation-37-crop.png", "image/png", true, null],
    ["evaluation-37-rotation.png", "image/png", true, null],
    ["evaluation-37-replacement.png", "image/png", true, "POTENTIAL_TAMPERING"],
    ["evaluation-unrelated-0.png", "image/png", false, "UNVERIFIED_MEDIA"],
  ]) {
    await t.test(name, async () => {
      const response = await upload("/api/upload", name, mime);
      assert.equal(response.status, 200);
      const report = await response.json();
      assert.equal(Boolean(mediaId && report.source?.mediaId === mediaId), expectedSource, JSON.stringify({ verdict: report.verdict, warnings: report.warnings }));
      if (expectedVerdict) assert.equal(report.verdict, expectedVerdict);
      if (expectedSource) {
        assert.equal(report.alignment.status, "aligned");
        assert.ok(report.visualizations.difference);
        assert.equal(report.visualizations.original, undefined);
      }
    });
  }
  await t.test("uses image content even with a different extension or client MIME", async () => {
    assert.equal((await upload("/api/upload", "evaluation-corrupted.png")).status, 415);
    fs.copyFileSync(fixture(original), fixture("renamed.unrecognized"));
    const response = await upload("/api/upload", "renamed.unrecognized", "application/pdf");
    assert.equal(response.status, 200);
    const report = await response.json();
    assert.equal(report.mediaType, "image/png");
    assert.equal(report.verdict, "VERIFIED_ORIGINAL");
  });
  await t.test("saves GIFs and small PNGs for exact-byte verification", async () => {
    const gif = Buffer.from("R0lGODlhAQABAAAAACwAAAAAAQABAAA=", "base64");
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1sAAAAASUVORK5CYII=", "base64");
    for (const [name, bytes, mime] of [["pixel.gif", gif, "image/gif"], ["pixel.png", png, "image/png"]]) {
      fs.writeFileSync(fixture(name), bytes);
      const registered = await upload("/api/register", name, mime, token);
      assert.equal(registered.status, 201, registered.ok ? "" : await registered.text());
      assert.equal((await registered.json()).verificationMode, "exact_only");
      const verified = await upload("/api/upload", name, mime);
      assert.equal(verified.status, 200);
      const report = await verified.json();
      assert.equal(report.verdict, "VERIFIED_ORIGINAL");
      assert.equal(report.verificationMode, "exact_only");
      assert.equal(report.fingerprint, null);
    }
  });
  await t.test("proof validation, signed-record tampering, key rotation and revocation", async () => {
    const record = await (await get("/api/blockchain/proof/" + mediaId)).json();
    assert.equal(record.verified, true);
    const valid = await (await json("/api/blockchain/proof/verify", record.inclusion)).json();
    assert.equal(valid.valid, true);
    const invalid = await (await json("/api/blockchain/proof/verify", { ...record.inclusion, leaf: zero })).json();
    assert.equal(invalid.valid, false);
    const row = current.prepare("SELECT signature FROM registrations WHERE media_id = ?").get(mediaId);
    current.prepare("UPDATE registrations SET signature = ? WHERE media_id = ?").run("broken", mediaId);
    const tampered = await (await upload("/api/upload", original)).json();
    assert.equal(tampered.verdict, "BLOCKCHAIN_INTEGRITY_FAILED");
    current.prepare("UPDATE registrations SET signature = ? WHERE media_id = ?").run(row.signature, mediaId);
    assert.notEqual(db.provisionKey("PUBLISH", "rotate"), keyId);
    assert.equal((await (await upload("/api/upload", original)).json()).verdict, "VERIFIED_ORIGINAL");
    db.revokeKey("PUBLISH", keyId);
    assert.equal((await (await upload("/api/upload", original)).json()).verdict, "AUTHENTICATION_FAILED");
  });
  await t.test("detect legacy genesis tampering", async () => {
    current.prepare("UPDATE blockchain SET nonce = nonce + 1 WHERE block_index = 1").run();
    assert.equal((await (await get("/api/chain/validate")).json()).valid, false);
  });
});

test("worker timeout and unavailable errors are bounded", async () => {
  const script = "require('./backend/forensics').run('health').then(()=>process.exit(1),e=>console.log(e.code))";
  const failed = spawn(process.execPath, ["-e", script], { cwd: workspace,
    env: { ...process.env, HCMV_PYTHON: path.join(directory, "missing-python") } });
  const chunks = [];
  failed.stdout.on("data", chunk => chunks.push(chunk));
  await once(failed, "close");
  assert.match(Buffer.concat(chunks).toString(), /FORENSICS_UNAVAILABLE/);
  const slowWorker = "const cp = require('node:child_process'); const start = cp.spawn; " +
    "cp.spawn = (bin, args, opts) => start(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], opts); ";
  const timer = spawn(process.execPath, ["-e", slowWorker + script], { cwd: workspace,
    env: { ...process.env, HCMV_FORENSIC_TIMEOUT_MS: "1000" } });
  const timeoutOutput = [];
  timer.stdout.on("data", chunk => timeoutOutput.push(chunk));
  const [code] = await once(timer, "close");
  assert.equal(code, 0);
  assert.match(Buffer.concat(timeoutOutput).toString(), /FORENSICS_TIMEOUT/);
});

test.after(async () => {
  await new Promise(resolve => server.close(resolve));
  current.close();
  db.close();
  fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3 });
});
