"use strict";

const express = require("express");
const crypto = require("node:crypto");
const { rateLimit } = require("express-rate-limit");
const { isHash } = require("./crypto-evidence");

// The operator credential is independent of publisher credentials.
function router(db) {
  const api = express.Router();
  const digest = process.env.HCMV_OPERATOR_KEY_HASH;
  const origin = process.env.HCMV_OPERATOR_ORIGIN;
  const enabled = Boolean(digest && origin);
  if (digest || origin) {
    if (!isHash(digest) || !origin || !validOrigin(origin)) {
      throw new Error("Configure HCMV_OPERATOR_KEY_HASH and HCMV_OPERATOR_ORIGIN together");
    }
  }
  const sessions = new Map();
  const ttl = 30 * 60 * 1000;
  const tokenHash = value => crypto.createHash("sha256").update(value).digest("hex");
  const tokenFrom = req => /^Bearer ([a-f0-9]{64})$/.exec(req.get("authorization") || "")?.[1];
  const limit = rateLimit({ windowMs: 15 * 60_000, limit: 5, standardHeaders: "draft-7",
    legacyHeaders: false, skipSuccessfulRequests: true, message: { error: "Too many operator login attempts. Try again later." } });
  function validOrigin(value) {
    try {
      const url = new URL(value);
      return url.origin === value && (url.protocol === "https:" ||
        (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
          && process.env.NODE_ENV !== "production"));
    } catch { return false; }
  }
  const prune = () => {
    for (const [key, expires] of sessions) if (expires <= Date.now()) sessions.delete(key);
  };
  api.use((req, res, next) => {
    if (!enabled) return res.status(503).json({ error: "Operator access is not configured" });
    // All browser mutations, including login, must come from the exact configured operator origin.
    if (req.method !== "GET" && req.get("origin") !== origin)
      return res.status(403).json({ error: "Operator origin is not allowed" });
    if (req.get("origin") && req.get("origin") !== origin)
      return res.status(403).json({ error: "Operator origin is not allowed" });
    next();
  });
  api.post("/login", limit, (req, res) => {
    const key = req.body?.key;
    if (!isHash(key) || !crypto.timingSafeEqual(Buffer.from(tokenHash(key), "hex"), Buffer.from(digest, "hex")))
      return res.status(401).json({ error: "Invalid operator credential" });
    prune();
    if (sessions.size >= 32) return res.status(503).json({ error: "Operator session capacity reached" });
    const token = crypto.randomBytes(32).toString("hex");
    sessions.set(tokenHash(token), Date.now() + ttl);
    res.json({ token, expiresIn: ttl / 1000 });
  });
  api.use((req, res, next) => {
    prune();
    const token = tokenFrom(req);
    if (!token || !sessions.has(tokenHash(token))) return res.status(401).json({ error: "Operator sign-in required" });
    req.operatorToken = tokenHash(token);
    next();
  });
  api.post("/logout", (req, res) => {
    sessions.delete(req.operatorToken);
    res.json({ success: true });
  });
  api.get("/publishers", (req, res) => {
    const offset = Number(req.query.offset ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0) return res.status(400).json({ error: "Invalid pagination" });
    res.json({ ...db.operatorPublishers(offset), offset, pageSize: 25 });
  });
  api.get("/publishers/:id", (req, res) => {
    if (!validId(req.params.id)) return res.status(400).json({ error: "Invalid company ID" });
    const info = db.publisherInfo(req.params.id);
    if (!info.company) return res.status(404).json({ error: "Publisher not found" });
    res.json({ company: info.company, keys: info.keys, audit: info.audit });
  });
  function validId(id) { return /^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(id); }
  api.post("/publishers/:id/:action", (req, res) => {
    const { id, action } = req.params;
    if (!validId(id) || !["approve", "reject", "rotate", "revoke"].includes(action))
      return res.status(400).json({ error: "Invalid publisher or action" });
    const company = db.companyStatus(id);
    if (!company) return res.status(404).json({ error: "Publisher not found" });
    if (["approve", "rotate"].includes(action) && !isHash(process.env.HCMV_KEY_ENCRYPTION_KEY))
      return res.status(503).json({ error: "Publisher signing-key encryption is not configured" });
    if (["approve", "reject"].includes(action) && company.approved)
      return res.status(409).json({ error: "Publisher is already approved. Use key management instead." });
    if (action === "rotate" && !company.approved)
      return res.status(409).json({ error: "Approve this publisher first" });
    if (action === "revoke") {
      const keyId = req.body?.keyId;
      if (!isHash(keyId)) return res.status(400).json({ error: "Invalid key ID" });
      const key = db.publisherInfo(id).keys.find(k => k.key_id === keyId && !k.revoked_at);
      if (!key) return res.status(409).json({ error: "Key not found or already revoked" });
      db.revokeKey(id, keyId);
    } else if (action === "reject") db.rejectPublisher(id);
    else db.provisionKey(id, action);
    const info = db.publisherInfo(id);
    res.json({ company: info.company, keys: info.keys, audit: info.audit });
  });
  return api;
}

module.exports = { router };
