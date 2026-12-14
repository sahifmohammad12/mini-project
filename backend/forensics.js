"use strict";
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { configuration } = require("./decision");
const { sha256 } = require("./crypto-evidence");

const worker = path.join(__dirname, "../forensic-service/worker.py");
const python = process.env.HCMV_PYTHON || (process.platform === "win32" ? "python.exe" : "python3");
const timeout = Number(process.env.HCMV_FORENSIC_TIMEOUT_MS || 18000);
if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 60000) throw new Error("Invalid HCMV forensic timeout");
const pool = new Set();
const errorFor = code => Object.assign(new Error("Forensic worker failed"), { code });

function startWorker() {
  const child = spawn(python, [worker], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"],
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR,
      TEMP: process.env.TEMP, TMP: process.env.TMP, PYTHONDONTWRITEBYTECODE: "1",
      OPENBLAS_NUM_THREADS: "1", OMP_NUM_THREADS: "1" } });
  const slot = { child, pending: null, output: "", idle: null, completed: 0, stopped: false };
  pool.add(slot);
  const streams = [child, child.stdin, child.stdout];
  slot.stop = code => {
    slot.stopped = true;
    slot.reason = code;
    clearTimeout(slot.idle);
    child.kill();
  };
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", chunk => {
    if (slot.stopped) return;
    if (!slot.pending || slot.output.length + chunk.length > 4_000_000) {
      slot.stop("FORENSICS_OUTPUT_LIMIT");
      return;
    }
    slot.output += chunk;
    if (!slot.output.endsWith("\n")) return;
    let outcome;
    try { outcome = JSON.parse(slot.output); }
    catch { slot.stop("FORENSICS_UNAVAILABLE"); return; }

    const { resolve, timer } = slot.pending;
    clearTimeout(timer);
    slot.pending = null;
    slot.output = "";
    slot.completed++;
    if (slot.completed >= 100) slot.stop();
    else {
      for (const stream of streams) stream.unref?.();
      slot.idle = setTimeout(() => slot.stop(), 15_000).unref();
    }
    resolve(outcome);
  });
  child.stdin.on("error", () => slot.stop("FORENSICS_UNAVAILABLE"));
  child.on("error", () => slot.stop("FORENSICS_UNAVAILABLE"));
  child.on("close", () => {
    pool.delete(slot);
    clearTimeout(slot.idle);
    if (slot.pending) {
      clearTimeout(slot.pending.timer);
      slot.pending.reject(errorFor(slot.reason || "FORENSICS_UNAVAILABLE"));
    }
  });
  slot.activate = () => {
    clearTimeout(slot.idle);
    for (const stream of streams) stream.ref?.();
  };
  return slot;
}

async function run(operation, input = {}) {
  let slot = [...pool].find(item => !item.pending && !item.stopped);
  if (!slot) {
    if (pool.size >= 2) throw errorFor("FORENSICS_BUSY");
    slot = startWorker();
  }
  slot.activate();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => slot.stop("FORENSICS_TIMEOUT"), timeout);
    slot.pending = { resolve, reject, timer };
    slot.child.stdin.write(JSON.stringify({ operation, ...input }) + "\n");
  });
}

async function compare(upload, candidates, database) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "hcmv-ref-"));
  try {
    const references = [];
    for (const candidate of candidates.slice(0, configuration.nearCandidates + configuration.fallbackCandidates)) {
      const record = database.getReference(candidate.media_id);
      if (!record?.reference) continue;
      // Verify the exact stored reference bytes before doing any visual comparison.
      if (sha256(record.reference) !== candidate.file_hash) continue;
      const file = path.join(directory, String(references.length));
      await fs.writeFile(file, record.reference, { mode: 0o600 });
      references.push({ mediaId: candidate.media_id, path: file, features: JSON.parse(record.features) });
    }
    return await run("compare", { upload, candidates: references });
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

module.exports = { run, compare };
