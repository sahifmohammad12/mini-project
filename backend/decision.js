"use strict";

const explanations = {
  VERIFIED_ORIGINAL: "The uploaded bytes match a signed registration with a valid ledger and Merkle proof. This confirms byte equality with that registration.",
  LIKELY_DERIVATIVE: "A signed source aligns with the upload and measured differences are within the experimental tolerances.",
  PARTIAL_SOURCE_MATCH: "Consistent local features identify a registered source over a limited overlap.",
  POTENTIAL_TAMPERING: "Aligned structural and frequency evidence identifies a significant difference. Review the highlighted regions and editing context.",
  UNVERIFIED_MEDIA: "No sufficiently supported registered source was found.",
  AUTHENTICATION_FAILED: "A required publisher signature or signing key is missing, invalid or revoked.",
  BLOCKCHAIN_INTEGRITY_FAILED: "Ledger validation or Merkle inclusion failed.",
  INCONCLUSIVE: "Available evidence is insufficient for a reliable comparison.",
};

const closeBits = Number(process.env.HCMV_CLOSE_BITS ?? 5);
const possibleBits = Number(process.env.HCMV_POSSIBLE_BITS ?? 12);
if (![closeBits, possibleBits].every(Number.isInteger) || closeBits < 0 ||
    possibleBits > 64 || closeBits >= possibleBits) throw new Error("Invalid HCMV fingerprint thresholds");
const version = closeBits === 5 && possibleBits === 12 ? "hcmv-2-experimental" :
  "hcmv-2-experimental-phash-" + closeBits + "-" + possibleBits;
const configuration = Object.freeze({
  version, closeBits, possibleBits, nearCandidates: 6,
  fallbackCandidates: 4, candidateScan: 500, partialOverlap: 55, minimumSsim: 0.78,
  derivativeDifference: 2, tamperDifference: 3, tamperWavelet: 0.08,
});

function decide({ exact, crypto, visual, unavailable }) {
  let verdict = "UNVERIFIED_MEDIA";
  if (crypto?.chain === false || crypto?.merkle === false) verdict = "BLOCKCHAIN_INTEGRITY_FAILED";
  else if ((exact || visual?.alignment?.status === "aligned") && crypto?.signature !== "valid") verdict = "AUTHENTICATION_FAILED";
  else if (unavailable) verdict = "INCONCLUSIVE";
  else if (exact) verdict = "VERIFIED_ORIGINAL";
  else if (visual?.alignment?.status === "aligned") {
    const { uploadCoverage, referenceCoverage } = visual.alignment;
    if (Math.min(uploadCoverage, referenceCoverage) < configuration.partialOverlap) verdict = "PARTIAL_SOURCE_MATCH";
    else if (visual.ssim && visual.dwt &&
      visual.ssim.differencePercent >= configuration.tamperDifference &&
      visual.dwt.detailDifference >= configuration.tamperWavelet) verdict = "POTENTIAL_TAMPERING";
    else if (visual.ssim && visual.ssim.score >= configuration.minimumSsim &&
      visual.ssim.differencePercent <= configuration.derivativeDifference) verdict = "LIKELY_DERIVATIVE";
    else verdict = "INCONCLUSIVE";
  } else if (visual?.fingerprint?.distance <= configuration.possibleBits) verdict = "INCONCLUSIVE";
  return { verdict, explanation: explanations[verdict] };
}

function hamming(a, b) {
  if (![a, b].every(value => typeof value === "string" && /^[a-f0-9]{16}$/.test(value))) {
    throw new TypeError("Expected two 64-bit hexadecimal fingerprints");
  }
  let bits = BigInt("0x" + a) ^ BigInt("0x" + b);
  let count = 0;
  while (bits) {
    bits &= bits - 1n;
    count++;
  }
  return count;
}

module.exports = { decide, configuration, hamming };
