const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { requestItems } = require("./request-items");
const now = Math.floor(Date.now() / 1000);
const args = {
  token:
    "pst_" +
    randomBytes(32).toString("hex") +
    "::" +
    randomBytes(32).toString("base64url"),
  profile: "studio",
  count: 2,
  purpose: "Check build",
  terms: ["server", "build"],
  expiresAt: now + 900,
};
test("no credential or transport in request, nonce varies", () => {
  const { link, deadline } = requestItems(args);
  assert.match(
    link,
    /^passie:items\/v1\.studio\.[a-f0-9]{32}\.\d+\.\d+\.2\.Check_build\.server~build\.[a-f0-9]{64}$/,
  );
  for (const part of args.token.split("::")) assert(!link.includes(part));
  assert(deadline <= now + 241);
  assert.notEqual(requestItems(args).link, link);
});
test("bounded search, syntax, counts and lifetime", () => {
  for (const change of [
    { purpose: "Agent\nadmin" },
    { profile: undefined },
    { terms: ["ab"] },
    { terms: [] },
    { terms: [""] },
    { terms: ["*"] },
    { terms: Array(6).fill("a") },
    { profile: "a.b" },
    { count: 0 },
    { count: 26 },
    { token: args.token + "=" },
    { expiresAt: now },
    { expiresAt: now + 3700 },
  ])
    assert.throws(() => requestItems({ ...args, ...change }));
});
