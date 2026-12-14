"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { Readable } = require("node:stream");
const { sha256, hashStream, sign, verifySignature, leafHash, merkle, verifyProof } = require("../crypto-evidence");
const { hamming, decide } = require("../decision");

const manifest = { version: 1, sha256: sha256("abc"), phash: null, publisherId: "TEST",
  mediaId: "id1", registeredAt: "2025-01-01T00:00:00.000Z", mediaType: "image/png",
  keyId: "key1", registrationId: "registration1", cid: null };
test("SHA-256 known vector and streaming equality", async () => {
  const expected = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
  assert.equal(sha256("abc"), expected);
  assert.equal(await hashStream(Readable.from(["a", "bc"])), expected);
});
test("Ed25519 canonical order and manifest binding", () => {
  const pair = crypto.generateKeyPairSync("ed25519");
  const pub = pair.publicKey.export({ format: "pem", type: "spki" });
  const sig = sign(manifest, pair.privateKey);
  assert.equal(verifySignature(Object.fromEntries(Object.entries(manifest).reverse()), sig, pub), true);
  assert.equal(verifySignature({ ...manifest, mediaId: "another" }, sig, pub), false);
  assert.equal(verifySignature(manifest, sig + "/", pub), false);
  assert.equal(leafHash(manifest, sig).length, 64);
});
test("Merkle proofs include odd and single leaves and reject a changed leaf", () => {
  const leaves = ["one", "two", "three"].map(sha256);
  for (let position = 0; position < leaves.length; position++) {
    const { leaf, root, proof } = merkle(leaves, position);
    assert.equal(verifyProof(leaf, root, proof), true);
    assert.equal(verifyProof(sha256("changed"), root, proof), false);
  }
  assert.deepEqual(merkle([leaves[0]], 0), { leaf: leaves[0], root: leaves[0], proof: [] });
});
test("Hamming distance covers all 64 bits", () => {
  assert.equal(hamming("0000000000000000", "ffffffffffffffff"), 64);
  assert.equal(hamming("8000000000000000", "0000000000000000"), 1);
  assert.throws(() => hamming("x", "f"));
});
test("Verdicts distinguish cryptographic failure, uncertainty, and measured differences", () => {
  const crypto = { chain: true, merkle: true, signature: "valid" };
  const alignment = { status: "aligned", uploadCoverage: 98, referenceCoverage: 97 };
  const verdict = input => decide(input).verdict;
  assert.equal(verdict({ exact: true, crypto }), "VERIFIED_ORIGINAL");
  assert.equal(verdict({ exact: true, crypto, unavailable: true }), "INCONCLUSIVE");
  assert.equal(verdict({ exact: true, crypto: { ...crypto, signature: "revoked" } }), "AUTHENTICATION_FAILED");
  assert.equal(verdict({ exact: true, crypto: { ...crypto, merkle: false } }), "BLOCKCHAIN_INTEGRITY_FAILED");
  assert.equal(verdict({ visual: {} }), "UNVERIFIED_MEDIA");
  assert.equal(verdict({ crypto, visual: { alignment, ssim: { score: 0.99, differencePercent: 0.2 } } }), "LIKELY_DERIVATIVE");
  assert.equal(verdict({ crypto, visual: { alignment: { ...alignment, referenceCoverage: 43 } } }), "PARTIAL_SOURCE_MATCH");
  assert.equal(verdict({ crypto, visual: { alignment, ssim: { differencePercent: 6 }, dwt: { detailDifference: 0.12 } } }), "POTENTIAL_TAMPERING");
});
