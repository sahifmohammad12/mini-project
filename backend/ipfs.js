"use strict";

const { openAsBlob } = require("node:fs");
const { createHash } = require("node:crypto");

const maxBytes = 20 * 1024 * 1024;
const configured = process.env.HCMV_IPFS_API_URL;
const base = configured ? new URL(configured) : null;
if (base && (!["127.0.0.1", "[::1]", "localhost"].includes(base.hostname) ||
    !["http:", "https:"].includes(base.protocol) ||
    base.username || base.password || base.search || base.hash || !["/", "/api/v0", "/api/v0/"].includes(base.pathname))) {
  throw new Error("HCMV_IPFS_API_URL must point to a local Kubo RPC endpoint");
}

function storageError() {
  return Object.assign(new Error("Local IPFS is unavailable or returned invalid content"), { code: "IPFS_UNAVAILABLE" });
}

async function rpc(command, params, body) {
  try {
    const url = new URL("/api/v0/" + command, base);
    url.search = new URLSearchParams(params);
    const response = await fetch(url, { method: "POST", body, redirect: "error", signal: AbortSignal.timeout(12_000) });
    if (response.ok && response.body) return response;
    await response.body?.cancel();
  } catch {
    throw storageError();
  }
  throw storageError();
}

async function readLimited(response, limit, hash = null) {
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > limit) throw storageError();
    hash?.update(chunk);
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks, size);
}

async function canonicalCid(value) {
  const { CID } = await import("multiformats/cid");
  const cid = CID.parse(value);
  if (cid.version !== 1 || cid.multihash.code !== 0x12 || ![0x55, 0x70].includes(cid.code)) throw storageError();
  return cid.toString();
}

async function read(cid, expectedHash, expectedSize) {
  try {
    if (expectedSize < 1 || expectedSize > maxBytes) throw storageError();
    const id = await canonicalCid(cid);
    const hash = createHash("sha256");
    const data = await readLimited(await rpc("cat", { arg: id, length: String(expectedSize + 1) }), expectedSize, hash);
    if (data.length !== expectedSize || hash.digest("hex") !== expectedHash) throw storageError();
    return data;
  } catch {
    throw storageError();
  }
}

async function add(file, expectedHash, expectedSize) {
  if (!base) return null;
  try {
    const form = new FormData();
    form.append("file", await openAsBlob(file), "media");
    const response = await rpc("add", {
      pin: "true", "cid-version": "1", "raw-leaves": "true", progress: "false",
    }, form);
    const result = JSON.parse((await readLimited(response, 8192)).toString("utf8"));
    const cid = await canonicalCid(result.Hash);
    await read(cid, expectedHash, expectedSize);
    return cid;
  } catch {
    throw storageError();
  }
}

async function health() {
  if (!base) return { status: "disabled" };
  try {
    const result = JSON.parse((await readLimited(await rpc("version", {}), 8192)).toString("utf8"));
    return { status: "ok", version: result.Version };
  } catch {
    throw storageError();
  }
}

async function pinStatus(value) {
  try {
    const cid = await canonicalCid(value);
    const response = await rpc("pin/ls", { arg: cid, type: "recursive" });
    const data = JSON.parse((await readLimited(response, 8192)).toString("utf8"));
    return data.Keys?.[cid]?.Type === "recursive" ? "Pinned" : "Unconfirmed";
  } catch {
    return "Unconfirmed";
  }
}

module.exports = { add, read, health, pinStatus, enabled: Boolean(base) };
