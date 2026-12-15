"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { spawnSync } = require("node:child_process");
const { randomBytes } = require("node:crypto");

process.env.HCMV_DB_PATH = ":memory:";
process.env.HCMV_KEY_ENCRYPTION_KEY = randomBytes(32).toString("hex");
delete process.env.HCMV_TRUST_PROXY;
process.env.RENDER = "true";
const { app } = require("../server");
const db = require("../db");

test("Render defaults to exactly one trusted hop and auth limits resist forged leftmost IPs", async () => {
  assert.equal(app.get("trust proxy"), 1);
  const server = app.listen(0, "127.0.0.1");
  try {
    if (!server.listening) await once(server, "listening");
    const endpoint = "http://127.0.0.1:" + server.address().port + "/api/company/login";
    const login = async (xff) => {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": xff },
        body: "{}",
      });
      await response.text();
      return response.status;
    };
    for (let i = 1; i <= 12; i++) {
      assert.equal(await login("198.51.100." + i + ", 203.0.113.10"), 401);
    }
    assert.equal(await login("198.51.100.99, 203.0.113.10"), 429);
    assert.equal(await login("198.51.100.99, 203.0.113.11"), 401);
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
  }
});

test("local defaults to no trust; explicit override is strict", () => {
  const run = (render, proxy) => {
    const env = { ...process.env };
    delete env.RENDER;
    delete env.HCMV_TRUST_PROXY;
    if (render !== undefined) env.RENDER = render;
    if (proxy !== undefined) env.HCMV_TRUST_PROXY = proxy;
    return spawnSync(process.execPath, ["-e", "console.log(require('./backend/server').app.get('trust proxy'))"], {
      cwd: require("node:path").resolve(__dirname, "../.."), env, encoding: "utf8"
    });
  };
  assert.equal(run(undefined, undefined).stdout.trim(), "false");
  assert.equal(run("true", "0").stdout.trim(), "false");
  assert.equal(run(undefined, "1").stdout.trim(), "1");
  const invalid = run(undefined, "true");
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /HCMV_TRUST_PROXY must be 0 or 1/);
});
