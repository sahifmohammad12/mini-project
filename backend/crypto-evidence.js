"use strict";
const crypto = require("node:crypto");

const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
async function hashStream(stream) {
  const hash = crypto.createHash("sha256");
  for await (const chunk of stream) hash.update(chunk);
  return hash.digest("hex");
}
const isHash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

// The version fixes the field order and types. No caller-controlled field order.
const manifestFields = ["version", "sha256", "phash", "publisherId", "mediaId",
  "registeredAt", "mediaType", "keyId", "registrationId", "cid"];
function canonicalManifest(manifest) {
  if (![1, 2].includes(manifest.version)) throw new TypeError("Unsupported manifest version");
  const fields = manifest.version === 1 ? manifestFields : [...manifestFields, "walletProofDigest"];
  return Buffer.from(JSON.stringify(fields.map(field => {
    if (!Object.hasOwn(manifest, field)) throw new TypeError("Missing manifest field");
    return manifest[field];
  })), "utf8");
}
const sign = (manifest, key) => crypto.sign(null, canonicalManifest(manifest), key).toString("base64");
function verifySignature(manifest, signature, publicKey) {
  try {
    const key = crypto.createPublicKey(publicKey);
    const bytes = Buffer.from(signature, "base64");
    return key.asymmetricKeyType === "ed25519" && bytes.length === 64 &&
      bytes.toString("base64") === signature && crypto.verify(null, canonicalManifest(manifest), key, bytes);
  } catch {
    return false;
  }
}

function leafHash(manifest, signature) {
  return sha256(Buffer.concat([Buffer.from([0]), canonicalManifest(manifest), Buffer.from(signature, "base64")]));
}
function parent(left, right) {
  return sha256(Buffer.concat([Buffer.from([1]), Buffer.from(left, "hex"), Buffer.from(right, "hex")]));
}
// Each odd level duplicates its final leaf/node. A single-leaf proof is empty.
function merkle(leaves, index) {
  if (!leaves.length || !leaves.every(isHash) || !Number.isInteger(index) || index < 0 || index >= leaves.length) {
    throw new RangeError("Invalid Merkle leaves or index");
  }
  const proof = [];
  let level = leaves;
  let position = index;
  while (level.length > 1) {
    proof.push({ side: position % 2 ? "left" : "right", hash: level[position ^ 1] ?? level[position] });
    const next = [];
    for (let i = 0; i < level.length; i += 2) next.push(parent(level[i], level[i + 1] ?? level[i]));
    level = next;
    position = Math.floor(position / 2);
  }
  return { leaf: leaves[index], root: level[0], proof };
}
function verifyProof(leaf, root, proof) {
  if (!isHash(leaf) || !isHash(root) || !Array.isArray(proof) || proof.length > 64) return false;
  let current = leaf;
  for (const step of proof) {
    if (!step || !isHash(step.hash)) return false;
    if (step.side === "left") current = parent(step.hash, current);
    else if (step.side === "right") current = parent(current, step.hash);
    else return false;
  }
  return current === root;
}

const legacyHash = block => sha256(`${block.block_index}${block.previous_hash}${block.file_hash}${block.file_name}${block.file_size}${block.company_id}${block.nonce}`);
const blockHash = block => block.version === 1 ? legacyHash(block) : sha256(JSON.stringify([
  block.version, block.block_index, block.previous_hash, block.timestamp, block.file_hash,
  block.file_name, block.file_size, block.company_id, block.difficulty, block.merkle_root, block.nonce,
]));

module.exports = { sha256, hashStream, isHash, sign, verifySignature, leafHash, merkle, verifyProof, blockHash };
