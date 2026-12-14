"use strict";

const { randomBytes } = require("node:crypto");
const { getAddress, verifyTypedData, TypedDataEncoder } = require("ethers");
const { isHash, sha256 } = require("./crypto-evidence");

const types = { MediaRegistration: [
  { name: "operation", type: "string" },
  { name: "origin", type: "string" },
  { name: "publisherId", type: "string" },
  { name: "mediaHash", type: "bytes32" },
  { name: "wallet", type: "address" },
  { name: "nonce", type: "bytes32" },
  { name: "expiresAt", type: "string" },
] };
const REGISTER = "Register original media";
const VERIFY = "Verify uploaded media";
const sessionDigest = session => session ? sha256(session) : null;
const lifetime = 5 * 60_000;
const pending = new Map();

function domainFor(origin, chainId) {
  return { name: "HCMV Media Registration", version: "1", chainId, salt: "0x" + sha256(origin) };
}

function makeChallenge({ origin, publisherId, hash, address, chainId, session, operation = REGISTER }) {
  if (![REGISTER, VERIFY].includes(operation) || !isHash(hash) || !Number.isSafeInteger(chainId) || chainId < 1 ||
      typeof address !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(address)) return null;
  let wallet;
  try { wallet = getAddress(address); } catch { return null; }
  const now = Date.now();
  for (const [nonce, item] of pending) if (item.expires <= now) pending.delete(nonce);
  if (pending.size >= 1000) throw Object.assign(new Error("Wallet challenge capacity reached"), { status: 503 });
  const nonce = "0x" + randomBytes(32).toString("hex");
  const expires = now + lifetime;
  const message = { operation, origin, publisherId, mediaHash: "0x" + hash, wallet,
    nonce, expiresAt: new Date(expires).toISOString() };
  pending.set(nonce, { chainId, message, expires, session: sessionDigest(session) });
  return { nonce, address: wallet, typedData: TypedDataEncoder.getPayload(domainFor(origin, chainId), types, message) };
}

function consumeChallenge({ nonce, signature, origin, publisherId, hash, session, operation = REGISTER }) {
  const item = pending.get(nonce);
  if (!item || typeof signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(signature) ||
      item.session !== sessionDigest(session) || item.expires <= Date.now() || item.message.operation !== operation ||
      item.message.origin !== origin || item.message.publisherId !== publisherId ||
      item.message.mediaHash !== "0x" + hash) return null;
  const proof = { chainId: item.chainId, message: item.message, signature: signature.toLowerCase() };
  if (!verifyProof(proof, publisherId, hash, new Date().toISOString(), operation)) return null;
  pending.delete(nonce);
  return proof;
}

function verifyProof(proof, publisherId, hash, registeredAt, operation = REGISTER) {
  try {
    const { message, chainId, signature } = proof;
    const expires = Date.parse(message.expiresAt);
    const registered = Date.parse(registeredAt);
    if (message.operation !== operation || message.publisherId !== publisherId ||
        message.mediaHash !== "0x" + hash || !Number.isSafeInteger(chainId) || chainId < 1 ||
        registered > expires || registered < expires - lifetime ||
        !/^0x[0-9a-f]{64}$/.test(message.nonce) || !Number.isFinite(expires) || !Number.isFinite(registered)) return false;
    return verifyTypedData(domainFor(message.origin, chainId), types, message, signature) === getAddress(message.wallet);
  } catch {
    return false;
  }
}

function proofDigest(proof) {
  const { message, chainId, signature } = proof;
  return sha256(JSON.stringify([chainId, ...types.MediaRegistration.map(field => message[field.name]), signature]));
}

module.exports = { makeChallenge, consumeChallenge, verifyProof, proofDigest, REGISTER, VERIFY };
