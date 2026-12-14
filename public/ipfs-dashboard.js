const byId = id => document.getElementById(id);
const records = byId("records");
const feedback = byId("feedback");
const previous = byId("previous");
const next = byId("next");
const refresh = byId("refresh");
let offset = 0;
let pageSize = 12;

function resolveApi() {
  const configured = localStorage.getItem("deepfake_api_url")?.trim().replace(/\/+$/, "");
  const url = new URL(configured || "/api", location.origin);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      url.search || url.hash || (location.protocol === "https:" && url.protocol !== "https:")) {
    throw new Error("The configured API URL is invalid.");
  }
  if (!url.pathname.endsWith("/api")) url.pathname = url.pathname.replace(/\/+$/, "") + "/api";
  return url.href;
}

function cell(row, value) {
  const node = row.insertCell();
  node.textContent = value;
  return node;
}

async function load(target) {
  previous.disabled = next.disabled = refresh.disabled = true;
  feedback.textContent = "Checking registration and pin status…";
  try {
    const api = resolveApi();
    const response = await fetch(api + "/ipfs/dashboard?offset=" + target, { signal: AbortSignal.timeout(25000) });
    if (!response.ok) throw new Error("The IPFS dashboard API is unavailable.");
    const data = await response.json();
    offset = data.offset;
    pageSize = data.pageSize;
    byId("node").textContent = { ok: "Online locally", unavailable: "Unavailable", disabled: "Unconfigured" }[data.node.status] || "Unknown";
    byId("version").textContent = data.node.version || "—";
    byId("total").textContent = String(data.total);
    records.replaceChildren();
    for (const item of data.records) {
      const row = records.insertRow();
      cell(row, item.file_name + " · " + new Intl.NumberFormat().format(item.file_size) + " bytes");
      cell(row, item.cid);
      cell(row, item.pinStatus || "Unavailable");
      const proof = document.createElement("a");
      proof.href = api + "/blockchain/proof/" + encodeURIComponent(item.media_id);
      proof.textContent = "Block " + item.block_index;
      cell(row, "").append(proof);
      cell(row, item.file_hash);
    }
    feedback.textContent = data.total ? "Showing " + (offset + 1) + "–" + (offset + data.records.length) + " of " + data.total + " registrations."
      : "No CIDs yet. Register a file as an approved publisher to see its CID and pin status here.";
    previous.disabled = offset === 0;
    next.disabled = offset + pageSize >= data.total;
  } catch (error) {
    byId("node").textContent = "Unavailable";
    feedback.textContent = error.message;
  } finally {
    refresh.disabled = false;
  }
}

previous.addEventListener("click", () => load(Math.max(0, offset - pageSize)));
next.addEventListener("click", () => load(offset + pageSize));
refresh.addEventListener("click", () => load(offset));
load(0);
