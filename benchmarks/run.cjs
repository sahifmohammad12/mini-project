"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");

process.env.HCMV_DB_PATH = ":memory:";
process.env.HCMV_KEY_ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");
const db = require("../backend/db");
const { sha256 } = require("../backend/crypto-evidence");
const { run } = require("../backend/forensics");
const { verify } = require("../backend/verification");
const { configuration } = require("../backend/decision");

const directory = path.join(__dirname, "dataset");
const results = process.env.HCMV_BENCHMARK_OUTPUT || path.join(__dirname, "results");
const python = process.env.HCMV_PYTHON || (process.platform === "win32" ? "python.exe" : "python3");
const input = filename => fs.readFileSync(path.join(directory, filename));
const mime = filename => filename.endsWith(".jpg") ? "image/jpeg" : filename.endsWith(".webp") ? "image/webp" : "image/png";

function predictions(item) {
  const { report } = item;
  const exact = report.exactHashMatch ? report.source?.sha256 : null;
  const perceptual = report.nearestFingerprint?.distance <= configuration.possibleBits ? report.fingerprintSourceHash : null;
  const geometry = report.alignment?.status === "aligned" ? report.source?.sha256 : null;
  const difference = report.ssim?.differencePercent;
  const aligned = report.alignment;
  const broad = geometry && Math.min(aligned.referenceCoverage, aligned.uploadCoverage) >= configuration.partialOverlap;
  const derivative = broad && report.ssim?.score >= configuration.minimumSsim && difference <= configuration.derivativeDifference;
  const ssimFlag = broad && difference >= configuration.tamperDifference;
  const waveletFlag = ssimFlag && report.dwt?.detailDifference >= configuration.tamperWavelet;
  return [
    { source: exact, tamper: false },
    { source: exact || perceptual, tamper: false },
    { source: exact || geometry, tamper: false },
    { source: exact || geometry, tamper: Boolean(ssimFlag), derivative: Boolean(derivative) },
    { source: exact || geometry, tamper: Boolean(waveletFlag), derivative: Boolean(derivative) },
    { source: report.source?.sha256, tamper: report.verdict === "POTENTIAL_TAMPERING",
      derivative: ["LIKELY_DERIVATIVE", "PARTIAL_SOURCE_MATCH"].includes(report.verdict),
      inconclusive: report.verdict === "INCONCLUSIVE" },
  ];
}

const percentile = (values, fraction) => [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * fraction) - 1)];
const divide = (numerator, denominator) => denominator ? numerator / denominator : null;
const stages = ["SHA-256 only", "SHA-256 + pHash", "SHA-256 + pHash + ORB/RANSAC",
  "Previous + SSIM", "Previous + DWT", "Complete HCMV"];
function evaluate(rows) {
  const valid = rows.filter(row => row.category !== "invalid");
  const positives = valid.filter(row => row.source);
  const derivatives = valid.filter(row => row.category === "derivative");
  return stages.map((stage, index) => {
    let tp = 0, fp = 0, tn = 0, fn = 0, derivativeHits = 0, sourceHits = 0, correct = 0, inconclusive = 0;
    for (const row of valid) {
      const prediction = predictions(row)[index];
      if (prediction.tamper) row.category === "modified" ? tp++ : fp++;
      else row.category === "modified" ? fn++ : tn++;
      if (row.category === "derivative" && prediction.derivative && prediction.source === row.expectedHash) derivativeHits++;
      if (row.expectedHash && prediction.source === row.expectedHash) sourceHits++;
      if ((prediction.source ?? null) === row.expectedHash) correct++;
      if (prediction.inconclusive) inconclusive++;
    }
    return { stage, sourceIdentificationAccuracy: divide(correct, valid.length),
      registeredSourceRecall: divide(sourceHits, positives.length), derivativeRecall: divide(derivativeHits, derivatives.length),
      tamperPrecision: divide(tp, tp + fp), tamperRecall: divide(tp, tp + fn), tamperF1: divide(2 * tp, 2 * tp + fp + fn),
      falsePositiveRate: divide(fp, fp + tn), falseNegativeRate: divide(fn, fn + tp),
      inconclusiveRate: index === 5 ? divide(inconclusive, valid.length) : null, tp, fp, tn, fn };
  });
}

function summarize(rows) {
  const valid = rows.filter(row => row.category !== "invalid");
  const sourceCases = valid.filter(row => row.source && row.category !== "exact");
  const cases = valid.filter(row => row.category === "exact");
  const latency = field => {
    const values = valid.map(row => row[field]);
    return { mean: values.reduce((a, b) => a + b, 0) / values.length,
      median: percentile(values, 0.5), p95: percentile(values, 0.95) };
  };
  return {
    counts: Object.fromEntries([...new Set(rows.map(row => row.category))].map(category => [category, rows.filter(row => row.category === category).length])),
    exactAccuracy: divide(valid.filter(row => row.report.exactHashMatch === (row.category === "exact")).length, valid.length),
    trustedExactRecall: divide(cases.filter(row => row.report.verdict === "VERIFIED_ORIGINAL").length, cases.length),
    candidateRecall: divide(sourceCases.filter(row => row.report.examined.some(candidate => candidate.mediaId === row.expectedId)).length, sourceCases.length),
    phashCandidateRecall: divide(sourceCases.filter(row => row.report.perceptualShortlist.includes(row.expectedId)).length, sourceCases.length),
    algorithmTimingMs: Object.fromEntries([...new Set(valid.flatMap(row => Object.keys(row.report.timesMs)))]
      .filter(name => !name.startsWith("geometry:")).map(name => {
        const values = valid.map(row => row.report.timesMs[name]).filter(value => value != null);
        return [name, { n: values.length, median: percentile(values, 0.5), p95: percentile(values, 0.95) }];
      })),
    rejectedInvalid: rows.filter(row => row.category === "invalid" && row.report.verdict === "REJECTED_INVALID").length,
    baselineLatencyMs: latency("baselineMs"), hcmvLatencyMs: latency("latencyMs"), ablation: evaluate(rows),
  };
}

function chart(summary) {
  const font = 'font-family="sans-serif" font-size="13"';
  const labels = summary.ablation.map(({ stage, registeredSourceRecall }, i) => {
    const y = 56 + i * 34;
    return `<text x="12" y="${y + 14}">${stage.replace("&", "&amp;")}</text><rect x="260" y="${y}" width="${220 * registeredSourceRecall}" height="18" fill="#276d78"/><text x="495" y="${y + 14}">${(100 * registeredSourceRecall).toFixed(1)}%</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="570" height="285" viewBox="0 0 570 285"><rect width="100%" height="100%" fill="white"/><g ${font}><text x="12" y="30" font-size="18">Registered source recall on evaluation illustrations</text>${labels.join("")}</g></svg>\n`;
}

async function main() {
  execFileSync(python, [path.join(__dirname, "generate_dataset.py"), "--fresh-evaluation"], { stdio: "inherit" });
  const manifest = JSON.parse(input("manifest.json"));
  db.createCompany({ company_id: "BENCH", name: "Benchmark publisher", password: crypto.randomUUID() });
  db.provisionKey("BENCH", "approve");
  const ids = new Map();
  for (const item of manifest.filter(row => row.category === "exact")) {
    const file = path.join(directory, item.file);
    const bytes = input(item.file);
    const measured = await run("fingerprint", { upload: file, cacheFeatures: true });
    const registered = db.registerFile({ companyId: "BENCH", sha256: sha256(bytes), size: bytes.length,
      fileName: item.file, mediaType: measured.mediaType, phash: measured.phash, reference: bytes, features: measured.features });
    if (!registered.mediaId) throw new Error("Benchmark registration failed");
    ids.set(item.file, registered.mediaId);
  }
  const namesById = new Map([...ids.entries()].map(([name, id]) => [id, name]));
  const rows = [];
  const cpuStart = process.cpuUsage();
  for (const item of manifest) {
    const bytes = input(item.file);
    const begin = performance.now();
    db.findBlock(sha256(bytes));
    const baselineMs = performance.now() - begin;
    const started = performance.now();
    let report;
    try {
      const hash = sha256(bytes);
      const times = { sha256: performance.now() - started };
      const actual = await verify({ hash, times, filename: item.file, size: bytes.length,
        mediaType: mime(item.file), upload: path.join(directory, item.file), started });
      const { visualizations, ...rest } = actual;
      report = { ...rest, examined: rest.examined.map(s => ({
        mediaId: s.mediaId, alignment: { status: s.alignment.status, inliers: s.alignment.inliers },
      })) };
      const fingerprintFilename = namesById.get(report.nearestFingerprint?.candidateId);
      report.fingerprintSourceHash = fingerprintFilename ? sha256(input(fingerprintFilename)) : null;
    } catch (error) {
      if (error.code !== "INVALID_IMAGE") throw error;
      report = { verdict: "REJECTED_INVALID" };
    }
    rows.push({ ...item, expectedId: ids.get(item.source) ?? null,
      expectedHash: item.source ? sha256(input(item.source)) : null,
      baselineMs, latencyMs: performance.now() - started, report });
  }
  const calibration = summarize(rows.filter(row => row.split === "calibration"));
  const evaluation = summarize(rows.filter(row => row.split === "evaluation"));
  fs.mkdirSync(results, { recursive: true });
  fs.writeFileSync(path.join(results, "evaluation-source-recall.svg"), chart(evaluation));
  fs.writeFileSync(path.join(results, "summary.json"), JSON.stringify({
    configuration, runtime: { node: process.version, platform: process.platform, arch: process.arch,
      cpu: require("node:os").cpus()[0]?.model, nodeCpuMicroseconds: process.cpuUsage(cpuStart),
      nodeMaxRssKiB: process.resourceUsage().maxRSS }, calibration, evaluation,
  }, null, 2) + "\n");
  fs.writeFileSync(path.join(results, "cases.json"), JSON.stringify(rows, null, 2) + "\n");
  console.log(JSON.stringify(evaluation, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
