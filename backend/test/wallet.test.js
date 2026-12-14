"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const { Wallet } = require("ethers");
const { sha256 } = require("../crypto-evidence");

process.env.HCMV_DB_PATH = ":memory:";
process.env.HCMV_KEY_ENCRYPTION_KEY = randomBytes(32).toString("hex");
if (process.env.HCMV_TEST_IPFS_API_URL) process.env.HCMV_IPFS_API_URL = process.env.HCMV_TEST_IPFS_API_URL;
else delete process.env.HCMV_IPFS_API_URL;
process.env.HCMV_IPFS_REQUIRED = process.env.HCMV_TEST_IPFS_API_URL ? "1" : "0";
const db = require("../db");
const wallet = require("../wallet");
const ipfs = require("../ipfs");
const { app } = require("../server");

const address = Wallet.createRandom();
const origin = "http://127.0.0.1:4000";
const password = "isolated-wallet-test-passphrase";
const original = Buffer.from("%PDF-1.4\nWallet and IPFS test fixture\n%%EOF\n");
const different = Buffer.from("%PDF-1.4\nDifferent bytes\n%%EOF\n");
function signTyped(challenge) {
  const { EIP712Domain, ...types } = challenge.typedData.types;
  return address.signTypedData(challenge.typedData.domain, types, challenge.typedData.message);
}
test("wallet challenge binds the domain, session, publisher and bytes and is consumed once", async () => {
  const input = { origin, publisherId: "WALLET", hash: sha256(original),
    address: address.address, chainId: 1, session: "test-session" };
  const challenge = wallet.makeChallenge(input);
  const signature = await signTyped(challenge);
  const request = { ...input, nonce: challenge.nonce, signature };
  assert.equal(wallet.consumeChallenge({ ...request, origin: "https://other.invalid" }), null);
  assert.equal(wallet.consumeChallenge({ ...request, session: "some-other-session" }), null);
  assert.equal(wallet.consumeChallenge({ ...request, publisherId: "OTHER" }), null);
  assert.equal(wallet.consumeChallenge({ ...request, hash: sha256(different) }), null);
  const proof = wallet.consumeChallenge(request);
  assert.equal(proof.message.wallet, address.address);
  assert.equal(wallet.consumeChallenge(request), null);
  assert.equal(wallet.verifyProof(proof, input.publisherId, input.hash, proof.message.expiresAt), true);
  assert.equal(wallet.verifyProof(proof, input.publisherId, input.hash, new Date(Date.parse(proof.message.expiresAt) + 1).toISOString()), false);
});

test("wallet-signed registration and optional real Kubo storage round trip", { timeout: 45000 }, async () => {
  const server = app.listen(0, "127.0.0.1");
  if (!server.listening) await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  const json = (path, data, token, requestOrigin = origin) => fetch(url + path, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: requestOrigin,
      ...(token ? { Authorization: "Bearer " + token } : {}) }, body: JSON.stringify(data),
  });
  const upload = (path, data, token, challenge, signature, signedData = data, filename = "example.pdf") => {
    const form = new FormData();
    form.append("file", new Blob([data], { type: "application/pdf" }), filename);
    return fetch(url + path, { method: "POST", body: form, headers: { Origin: origin,
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(challenge ? { "X-HCMV-Media-Hash": sha256(signedData), "X-HCMV-Wallet-Nonce": challenge.nonce,
        "X-HCMV-Wallet-Signature": signature } : {}) } });
  };
  try {
    db.createCompany({ company_id: "WALLET", name: "Wallet test", password });
    const login = await json("/api/company/login", { company_id: "WALLET", password });
    const { token } = await login.json();
    const message = { hash: sha256(original), address: address.address, chainId: 1 };
    assert.equal((await json("/api/wallet/challenge", message, token)).status, 403);
    db.provisionKey("WALLET", "approve");
    assert.equal((await json("/api/wallet/challenge", message, token, "https://other.invalid")).status, 403);
    const issued = await json("/api/wallet/challenge", message, token);
    assert.equal(issued.status, 200);
    const challenge = await issued.json();
    const signature = await signTyped(challenge);
    assert.equal((await upload("/api/register", original, token)).status, 401);
    assert.equal((await upload("/api/register", different, token, challenge, signature)).status, 401);
    assert.equal((await upload("/api/upload", original, token, challenge, signature)).status, 401);
    const registered = await upload("/api/register", original, token, challenge, signature);
    assert.equal(registered.status, 201, registered.ok ? undefined : await registered.text());
    const { mediaId, cid, wallet: signer } = await registered.json();
    assert.equal(signer.address, address.address);
    assert.equal((await upload("/api/upload", original)).status, 401);
    const verificationChallenge = await (await json("/api/wallet/challenge", { ...message, purpose: "verify" })).json();
    const verificationSignature = await signTyped(verificationChallenge);
    const verification = await (await upload("/api/upload", original, null, verificationChallenge, verificationSignature)).json();
    assert.equal((await upload("/api/upload", original, null, verificationChallenge, verificationSignature)).status, 401);
    assert.equal(verification.verdict, "VERIFIED_ORIGINAL");
    assert.equal(verification.cryptography.wallet.status, "valid");
    assert.equal(verification.source.cid, cid);
    const proof = await (await fetch(url + "/api/blockchain/proof/" + mediaId)).json();
    assert.equal(proof.verified, true);
    assert.equal(proof.signedRecord.walletProof.signature, signature);
    assert.equal(proof.signedRecord.manifest.cid, cid);
    if (ipfs.enabled) {
      assert.match(cid, /^b[a-z2-7]+$/);
      const storage = await (await fetch(url + "/api/health/ipfs")).json();
      assert.equal(storage.status, "ok");
      const dashboard = await (await fetch(url + "/api/ipfs/dashboard")).json();
      assert.equal(dashboard.records[0].cid, cid);
      assert.equal(dashboard.records[0].pinStatus, "Pinned");
      const retrieval = url + "/api/media/" + mediaId + "/ipfs";
      assert.equal((await fetch(retrieval)).status, 401);
      const downloaded = await fetch(retrieval, { headers: { Authorization: "Bearer " + token } });
      assert.equal(downloaded.status, 200);
      assert.equal(downloaded.headers.get("content-type"), "application/octet-stream");
      assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), original);
      await assert.rejects(ipfs.read(cid, sha256(different), original.length), { code: "IPFS_UNAVAILABLE" });

      // Keep unrecognized formats opaque, including extensionless or active-content names.
      const unknown = Buffer.from("<script>untrusted bytes</script>");
      const fields = { ...message, hash: sha256(unknown) };
      const opaqueChallenge = await (await json("/api/wallet/challenge", fields, token)).json();
      const opaqueRegistration = await upload("/api/register", unknown, token, opaqueChallenge,
        await signTyped(opaqueChallenge), unknown, "untrusted.html");
      assert.equal(opaqueRegistration.status, 201);
      const opaque = await opaqueRegistration.json();
      assert.equal(opaque.mediaType, "application/octet-stream");
      assert.equal(opaque.verificationMode, "exact_only");
      const verifyOpaque = await (await json("/api/wallet/challenge", { ...fields, purpose: "verify" })).json();
      const opaqueReport = await (await upload("/api/upload", unknown, null, verifyOpaque,
        await signTyped(verifyOpaque), unknown, "no-extension")).json();
      assert.equal(opaqueReport.verdict, "VERIFIED_ORIGINAL");
      assert.equal(opaqueReport.verificationMode, "exact_only");
      const attachment = await fetch(url + "/api/media/" + opaque.mediaId + "/ipfs",
        { headers: { Authorization: "Bearer " + token } });
      assert.equal(attachment.status, 200);
      assert.equal(attachment.headers.get("content-type"), "application/octet-stream");
      assert.match(attachment.headers.get("content-disposition"), /^attachment;/);
      assert.deepEqual(Buffer.from(await attachment.arrayBuffer()), unknown);
    } else {
      assert.equal(cid, null);
      assert.equal((await ipfs.health()).status, "disabled");
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
  }
});
