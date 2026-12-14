"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const crypto = require("node:crypto");
const { once } = require("node:events");
const { Wallet } = require("ethers");
const key = crypto.randomBytes(32).toString("hex");
process.env.HCMV_DB_PATH = ":memory:";
process.env.HCMV_KEY_ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");
process.env.HCMV_OPERATOR_KEY_HASH = crypto.createHash("sha256").update(key).digest("hex");
process.env.HCMV_IPFS_REQUIRED = "0";
delete process.env.HCMV_IPFS_API_URL;
delete process.env.NODE_ENV;

test("operator API fails closed when unconfigured", async t => {
  const digest = process.env.HCMV_OPERATOR_KEY_HASH;
  delete process.env.HCMV_OPERATOR_KEY_HASH;
  delete process.env.HCMV_OPERATOR_ORIGIN;
  const express = require("express");
  const app = express();
  app.use(express.json());
  app.use("/api/operator", require("../operator").router({}));
  process.env.HCMV_OPERATOR_KEY_HASH = digest;
  const server = app.listen(0, "127.0.0.1");
  if (!server.listening) await once(server,"listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = "http://127.0.0.1:" + server.address().port;
  assert.equal((await fetch(origin+"/api/operator/login",{method:"POST",
    headers:{Origin:origin,"Content-Type":"application/json"},body:JSON.stringify({key})})).status,503);
});

test("operator auth, review, key management and wallet gates", async t => {
  const server = http.createServer().listen(0, "127.0.0.1");
  if (!server.listening) await once(server,"listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  process.env.HCMV_OPERATOR_ORIGIN = origin;
  process.env.HCMV_WALLET_ORIGINS = origin;
  const db = require("../db");
  server.on("request", require("../server").app);
  t.after(async () => { await new Promise(resolve => server.close(resolve)); db.close(); });
  const call = (p, body, token, source = origin) => fetch(origin+p, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(source ? {Origin:source}:{}), ...(token ? {Authorization:"Bearer "+token}:{}),
      ...(body === undefined ? {} : {"Content-Type":"application/json"}) },
    ...(body === undefined ? {} : {body:JSON.stringify(body)})
  });
  const op = "/api/operator";
  if (require("node:fs").existsSync(require("node:path").resolve(__dirname,"../../dist/operator.html"))) {
    const page = await fetch(origin+"/operator.html");
    assert.equal(page.status,200);
    assert.match(await page.text(), /Operator sign-in/);
    assert.equal((await fetch(origin+"/operator.js")).status,200);
    assert.equal((await fetch(origin+"/operator.css")).status,200);
  }
  const company = await call("/api/company/register",{company_id:"DEMO",name:"Demo publisher",password:"fixture-password-123"});
  assert.equal(company.status,201);
  const publisherToken = (await company.json()).token;
  assert.equal((await call(op+"/publishers",undefined,publisherToken)).status,401);
  assert.equal((await call(op+"/publishers/DEMO/approve",{},publisherToken)).status,401);
  assert.equal((await call(op+"/login",{key:"a".repeat(64)})).status,401);
  assert.equal((await call(op+"/login",{key},undefined,"https://invalid.example")).status,403);
  assert.equal((await call(op+"/login",{key},undefined,null)).status,403);
  const login=await call(op+"/login",{key});
  assert.equal(login.status,200);
  const {token}=await login.json();
  assert.equal((await call("/api/company/me",undefined,token)).status,401);
  const list = await (await call(op+"/publishers",undefined,token)).json();
  assert.equal(list.companies[0].approved,0);
  assert.equal(list.companies[0].password,undefined);
  const challenge = {hash:"a".repeat(64),address:Wallet.createRandom().address,chainId:1,purpose:"register"};
  assert.equal((await call("/api/wallet/challenge",challenge,publisherToken)).status,403);
  assert.equal((await call(op+"/publishers/DEMO/approve",{},token,"https://invalid.example")).status,403);
  assert.equal((await call(op+"/publishers/DEMO/reject",{},token)).status,200);
  assert.equal((await (await call(op+"/publishers",undefined,token)).json()).companies[0].review,"reject");
  assert.equal((await call("/api/wallet/challenge",challenge,publisherToken)).status,403);
  const approval=await call(op+"/publishers/DEMO/approve",{},token);
  assert.equal(approval.status,200);
  const approved=await approval.json();
  assert.equal(approved.company.approved,1);
  assert.equal(approved.keys.length,1);
  assert.equal(approved.keys[0].encrypted_key,undefined);
  assert.equal(approved.audit[0].event,"approve");
  const old=approved.keys[0].key_id;
  assert.equal((await call("/api/wallet/challenge",challenge,publisherToken)).status,200);
  assert.equal((await call(op+"/publishers/DEMO/approve",{},token)).status,409);
  assert.equal((await call(op+"/publishers/DEMO/reject",{},token)).status,409);
  const rotation=await call(op+"/publishers/DEMO/rotate",{},token);
  assert.equal(rotation.status,200);
  const rotated=(await rotation.json()).keys;
  const active=rotated.find(k=>!k.retired_at && !k.revoked_at).key_id;
  assert.notEqual(active,old);
  assert.equal((await call(op+"/publishers/DEMO/revoke",{keyId:active},token)).status,200);
  assert.equal((await call("/api/wallet/challenge",challenge,publisherToken)).status,403);
  assert.equal((await call(op+"/publishers/DEMO/revoke",{keyId:active},token)).status,409);
  assert.equal((await call(op+"/logout",{},token)).status,200);
  assert.equal((await call(op+"/publishers",undefined,token)).status,401);

  if(process.env.HCMV_OPERATOR_BROWSER) {
    await t.test("browser operator login, approval and logout",async()=>{
      const {chromium}=require("playwright-core");
      const browser=await chromium.launch({executablePath:process.env.HCMV_OPERATOR_BROWSER,headless:true,args:["--no-sandbox"]});
      try {
        db.createCompany({company_id:"UI",name:"Browser publisher",password:"fixture-password-123"});
        const page=await browser.newPage();
        const errors=[];page.on("pageerror",error=>errors.push(error.message));
        await page.goto(origin+"/operator.html");
        await page.getByLabel("Operator access key").fill(key);
        await page.getByRole("button",{name:"Sign in",exact:true}).click();
        const row=page.locator(".publisher").filter({hasText:"Browser publisher"});
        await row.getByText("Pending review").waitFor();
        page.once("dialog",dialog=>dialog.accept());
        await row.getByRole("button",{name:"Approve",exact:true}).click();
        await row.getByText("Approved",{exact:true}).waitFor();
        await row.getByRole("button",{name:"Details"}).click();
        await page.getByText("Signing keys",{exact:true}).waitFor();
        assert.equal(db.companyStatus("UI").approved,1);
        await page.getByRole("button",{name:"Sign out",exact:true}).click();
        await page.getByRole("heading",{name:"Operator sign-in"}).waitFor();
        assert.deepEqual(errors,[]);
      } finally { await browser.close(); }
    });
  }
  for(let i=0;i<4;i++) assert.equal((await call(op+"/login",{key:"a".repeat(64)})).status,401);
  assert.equal((await call(op+"/login",{key})).status,429);
});
