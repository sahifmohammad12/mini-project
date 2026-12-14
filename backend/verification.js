"use strict";
const { randomUUID } = require("node:crypto");
const db = require("./db");
const forensic = require("./forensics");
const { supportsImageForensics } = require("./media-types");
const { decide, configuration, hamming } = require("./decision");

const warning = "Measurements describe media bytes or resemblance to a registered source. They cannot establish whether a depicted event occurred.";
function rank(rows, uploadFingerprint) {
  return rows.map(row => ({ ...row, distance: hamming(row.phash, uploadFingerprint) }))
    .sort((a, b) => a.distance - b.distance || a.media_id.localeCompare(b.media_id));
}
function fingerprint(row, uploaded) {
  return row ? { original: row.phash, uploaded, distance: row.distance,
    similarity: (1 - row.distance / 64) * 100, candidateId: row.media_id,
    band: row.distance <= configuration.closeBits ? "close" :
      row.distance <= configuration.possibleBits ? "possible" : "weak" } : { uploaded };
}

async function verify({ hash, filename, size, mediaType, upload, started = performance.now(), times = {} }) {
  const lookupStarted = performance.now();
  const exact = db.findBlock(hash);
  times.sha256Lookup = performance.now() - lookupStarted;
  let block = exact;
  let unavailable = false;
  let verificationMode = upload ? "exact_only" : "hash_lookup";
  const warnings = [warning];
  let visual = { fingerprint: null, nearestFingerprint: null, perceptualShortlist: [], alignment: null,
    ssim: null, ela: null, dwt: null, examined: [] };
  let visualizations = {};
  if (upload && !supportsImageForensics(mediaType)) {
    warnings.push("This file uses exact-byte verification. Image forensic measurements are available for supported still JPEG, PNG, and WebP images.");
  }
  if (upload && supportsImageForensics(mediaType)) {
    try {
      const measured = await forensic.run(exact ? "validate" : "fingerprint", { upload });
      if (measured.analysisUnavailable) {
        warnings.push("This image is outside the forensic processing limits. Only exact-byte verification was applied.");
      } else if (measured.error || measured.mediaType !== mediaType) {
        throw Object.assign(new Error("Invalid image file"), { code: "INVALID_IMAGE" });
      }
      Object.assign(times, measured.timesMs);
      if (!exact && !measured.analysisUnavailable) {
        verificationMode = "image_forensics";
        warnings.push("Visual thresholds are experimental and depend on reference coverage and image content.");
        const candidateStart = performance.now();
        const ranked = rank(db.candidateRows(configuration.candidateScan), measured.phash);
        times.candidateLookupAndHamming = performance.now() - candidateStart;
        const near = ranked.filter(row => row.distance <= configuration.possibleBits).slice(0, configuration.nearCandidates);
        const ids = new Set(near.map(row => row.media_id));
        const fallback = ranked.filter(row => !ids.has(row.media_id)).slice(0, configuration.fallbackCandidates);
        visual.fingerprint = fingerprint(ranked[0], measured.phash);
        visual.nearestFingerprint = visual.fingerprint;
        visual.perceptualShortlist = near.map(candidate => candidate.media_id);
        const compared = await forensic.compare(upload, [...near, ...fallback], db);
        if (compared.error) throw Object.assign(new Error("Reference comparison unavailable"), { code: "FORENSICS_UNAVAILABLE" });
        const { visualizations: images, timesMs, alignment, examined, ssim, ela, dwt } = compared;
        Object.assign(times, timesMs);
        const selected = compared.mediaId && ranked.find(row => row.media_id === compared.mediaId);
        block = selected ? db.sourceForMedia(selected.media_id) : null;
        if (selected && !block) unavailable = true;
        visual = { ...visual, fingerprint: fingerprint(selected || ranked[0], measured.phash), alignment: alignment || null,
          examined, ssim: ssim || null, ela, dwt };
        visualizations = images;
        if (process.env.HCMV_PUBLIC_REFERENCE_PREVIEWS !== "1") {
          delete visualizations.original;
          delete visualizations.matches;
          delete visualizations.regions;
        }
      }
    } catch (error) {
      if (error.code === "INVALID_IMAGE") throw error;
      unavailable = true;
      warnings.push("Image processing unavailable (" + (error.code?.startsWith("FORENSICS_") ? error.code : "FORENSICS_ERROR") + ").");
    }
  }
  const cryptoStarted = performance.now();
  const chain = block ? db.validateChain() : null;
  if (block) times.ledgerValidation = performance.now() - cryptoStarted;
  const info = db.cryptographicEvidence(block, chain, times);
  times.cryptographicEvidence = performance.now() - cryptoStarted;
  if (block?.version === 1) warnings.push("The legacy record has no signature or Merkle commitment.");
  const media = block ? db.byBlock(block.block_index) : null;
  const outcome = decide({ exact: Boolean(exact), crypto: info, visual, unavailable });
  const report = {
    verificationId: randomUUID(), verifiedAt: new Date().toISOString(), ...outcome,
    file_hash: hash, file_name: filename, file_size: size, mediaType, verificationMode, is_registered: Boolean(exact),
    exactHashMatch: Boolean(exact), block: block || null,
    source: block ? { publisher: db.companyStatus(block.company_id)?.name ?? block.company_id,
      registeredAt: block.timestamp, mediaId: media?.media_id ?? null, sha256: block.file_hash,
      cid: media ? db.getMedia(media.media_id)?.cid ?? null : null } : null,
    cryptography: info, ...visual, visualizations, timesMs: times,
    totalTimeMs: performance.now() - started, configurationVersion: configuration.version, warnings,
  };
  if (!upload) report.warnings.push("Hash lookup only. The server did not receive file bytes.");
  return report;
}

module.exports = { verify, rank };
