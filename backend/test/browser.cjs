"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { once } = require("node:events");
const http = require("node:http");
const { execFileSync } = require("node:child_process");
const { chromium } = require("playwright-core");
const { Wallet } = require("ethers");

const root = path.resolve(__dirname, "../..");
const makeFixtures = [
  "from pathlib import Path",
  "import sys",
  "sys.path.insert(0, sys.argv[1])",
  "from generate_dataset import illustration",
  "directory = Path(sys.argv[2])",
  "image = illustration(37)",
  "image.save(directory / 'evaluation-37-original.png')",
  "image.save(directory / 'evaluation-37-jpeg90.jpg', quality=90)",
  "image.paste(illustration(138).crop((90, 50, 310, 240)), (210, 120))",
  "image.save(directory / 'evaluation-37-replacement.png')",
].join("\n");
process.env.HCMV_DB_PATH = ":memory:";
process.env.HCMV_FORENSIC_TIMEOUT_MS ||= "45000";
if (process.env.HCMV_TEST_IPFS_API_URL) process.env.HCMV_IPFS_API_URL = process.env.HCMV_TEST_IPFS_API_URL;
else delete process.env.HCMV_IPFS_API_URL;
process.env.HCMV_IPFS_REQUIRED = process.env.HCMV_TEST_IPFS_API_URL ? "1" : "0";
process.env.HCMV_KEY_ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");
const python = process.env.HCMV_PYTHON || (process.platform === "win32" ? "python.exe" : "python3");

test("browser registers media and renders real verification evidence and PDF", { timeout: 220_000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "hcmv-browser-"));
  const server = http.createServer().listen(0, "127.0.0.1");
  let browser;
  let phase = "generate fixtures";
  const stage = name => {
    phase = name;
    if (process.env.HCMV_BROWSER_TRACE === "1") console.log("Browser test stage", phase);
  };
  try {
    execFileSync(python, ["-c", makeFixtures, path.join(root, "benchmarks"), directory], { timeout: 20_000 });
    if (!server.listening) await once(server, "listening");
    const origin = "http://127.0.0.1:" + server.address().port;
    process.env.HCMV_WALLET_ORIGINS = origin;
    server.on("request", require("../server").app);
    stage("warm forensic service");
    const health = await fetch(origin + "/api/health/forensics", { signal: AbortSignal.timeout(50_000) });
    assert.equal(health.status, 200, health.ok ? undefined : await health.text());
    stage("launch Chrome");
    browser = await chromium.launch({
      timeout: 30_000,
      ...(process.env.HCMV_BROWSER ? { executablePath: process.env.HCMV_BROWSER } : { channel: "chrome" }),
      headless: true,
      args: ["--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"],
    });
    stage("open browser page");
    const page = await browser.newPage({ acceptDownloads: true, reducedMotion: "reduce" });
    // Keep the portal interactive during headless checks without rendering the separate 3D demo.
    await page.route("**/assets/HashField-*.js", route => route.fulfill({
      contentType: "text/javascript", body: "export default function HashField() { return null; }",
    }));
    page.setDefaultTimeout(20_000);
    const signingWallet = Wallet.createRandom();
    await page.exposeFunction("signFixtureTypedData", data => {
      const { EIP712Domain, ...types } = data.types;
      return signingWallet.signTypedData(data.domain, types, data.message);
    });
    await page.addInitScript(address => {
      window.ethereum = {
        isMetaMask: true,
        request({ method, params }) {
          if (method === "eth_requestAccounts") return Promise.resolve([address]);
          if (method === "eth_chainId") return Promise.resolve("0x1");
          if (method === "eth_signTypedData_v4") return window.signFixtureTypedData(JSON.parse(params[1]));
          throw new Error("Unexpected wallet method " + method);
        },
      };
    }, signingWallet.address);
    stage("create publisher in Chrome");
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: /register new company/i }).click();
    await page.getByPlaceholder("e.g. CORP001").fill("BROWSER");
    await page.locator("input[type=password]").fill("browser-only-test-password");
    await page.getByRole("button", { name: "Create Company Account" }).dispatchEvent("click");
    await page.getByText(/publisher approval is pending/i).waitFor();
    require("../db").provisionKey("BROWSER", "approve");

    stage("register a MetaMask-signed file");
    const original = path.join(directory, "evaluation-37-original.png");
    assert.equal(await page.locator("input[type=file]").first().isDisabled(), true);
    assert.equal(await page.locator("input[type=file]").last().isDisabled(), true);
    await page.getByRole("button", { name: "Connect MetaMask" }).click();
    await page.locator("input[type=file]").first().setInputFiles(original);
    if (process.env.HCMV_BROWSER_TRACE === "1") {
      page.on("response", response => {
        if (response.url().includes("/api/wallet") || response.url().endsWith("/api/register")) {
          console.log("Browser wallet response", response.status(), new URL(response.url()).pathname);
        }
      });
    }
    const registrationResponse = page.waitForResponse(
      response => response.url().endsWith("/api/register"), { timeout: 65_000 });
    await page.getByRole("button", { name: /sign with metamask & register/i }).click();
    const registered = await registrationResponse;
    assert.equal(registered.status(), 201, registered.ok() ? undefined : await registered.text());
    const registration = await registered.json();
    assert.equal(registration.wallet.address, signingWallet.address);
    if (process.env.HCMV_TEST_IPFS_API_URL) {
      await page.getByText("IPFS CID " + registration.cid, { exact: true }).waitFor();
      const dashboard = await browser.newPage();
      await dashboard.goto(origin + "/ipfs-dashboard.html");
      await dashboard.getByRole("cell", { name: registration.cid, exact: true }).waitFor();
      await dashboard.getByRole("cell", { name: "Pinned", exact: true }).waitFor();
      await dashboard.close();
    }

    const upload = async (file, verdict) => {
      await page.locator("input[type=file]").last().setInputFiles(path.join(directory, file));
      const verifying = page.waitForResponse(response => response.url().endsWith("/api/upload"), { timeout: 65_000 });
      await page.getByRole("button", { name: /sign with metamask & verify/i }).click();
      const response = await verifying;
      assert.equal(response.status(), 200);
      if (verdict) await page.getByText(verdict, { exact: true }).waitFor();
      return response.json();
    };
    stage("verify original");
    const exact = await upload("evaluation-37-original.png", "VERIFIED ORIGINAL");
    assert.equal(exact.cryptography.signature, "valid");
    assert.equal(exact.cryptography.wallet.status, "valid");
    stage("verify JPEG derivative");
    const compressed = await upload("evaluation-37-jpeg90.jpg");
    assert.equal(compressed.alignment.status, "aligned");
    await page.getByText("Verification evidence", { exact: true }).click();
    await page.getByText("RANSAC alignment", { exact: true }).waitFor();
    await page.getByAltText("SSIM difference map").waitFor();
    stage("verify edited file and download PDF");
    const edited = await upload("evaluation-37-replacement.png", "POTENTIAL TAMPERING");
    assert.ok(edited.ssim.boxes.length);
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("link", { name: "Download PDF report" }).click();
    const downloaded = await downloadPromise;
    assert.match(downloaded.suggestedFilename(), /^HCMV-.*\.pdf$/);
    assert.equal(fs.readFileSync(await downloaded.path()).subarray(0, 5).toString(), "%PDF-");
    stage("change backend and clear the previous session");
    await page.route("**/alternate/api/health", route =>
      route.fulfill({ json: { status: "ok" } }));
    await page.getByTitle("Click to view or change backend API URL").click();
    await page.getByPlaceholder("https://your-backend.onrender.com").fill(origin + "/alternate");
    const logout = page.waitForResponse(response => response.url() === origin + "/api/company/logout");
    await page.getByRole("button", { name: "Connect & Save" }).click();
    assert.equal((await logout).status(), 200);
    await page.getByRole("button", { name: "Sign Out", exact: true }).waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => sessionStorage.getItem("ctoken")), null);

  } catch (error) {
    console.error("Chrome scenario failed during " + phase + ": " + error.message);
    throw new Error("Chrome scenario failed during " + phase + ": " + error.message, { cause: error });
  } finally {
    stage("close browser test resources");
    server.closeAllConnections();
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
