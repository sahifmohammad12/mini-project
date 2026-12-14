"use strict";
const db = require("./db");
const { isHash } = require("./crypto-evidence");

try {
  const [operation, input, keyId] = process.argv.slice(2);
  const companyId = input?.toUpperCase();
  if (!companyId || !/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(companyId)) throw new Error("Valid publisher ID required");
  if (operation === "approve" || operation === "rotate") console.log(db.provisionKey(companyId, operation));
  else if (operation === "revoke" && isHash(keyId)) db.revokeKey(companyId, keyId);
  else if (operation === "reset-password") {
    const password = require("node:fs").readFileSync(0, "utf8").replace(/\r?\n$/, "");
    if (password.length < 12 || Buffer.byteLength(password) > 256) throw new Error("Supply a 12-character or longer password through stdin");
    db.resetPassword(companyId, password);
    console.log("Password reset. Restart the server to invalidate existing sessions.");
  } else throw new Error("Use approve ID, rotate ID, revoke ID KEY_ID, or reset-password ID");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
