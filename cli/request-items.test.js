const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { requestItems, decimal } = require("./request-items");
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
test("counts and expiry require decimal digits", () => {
  assert.equal(decimal("2"), 2);
  assert.equal(decimal(String(args.expiresAt)), args.expiresAt);
  for (const value of [
    undefined,
    "",
    "0x2",
    "2e0",
    "+2",
    "02.0",
    " 2",
    "2 ",
    "9007199254740992",
  ])
    assert.throws(() => decimal(value));
});
test("bounded search, syntax, counts and lifetime", () => {
  for (const change of [
    { purpose: "Agent\nadmin" },
    { profile: undefined },
    { terms: ["ab"] },
    { terms: [] },
    { terms: Array(1) },
    { terms: Object.assign(Array(3), { 0: "one", 2: "two" }) },
    { terms: [""] },
    { terms: ["*"] },
    { terms: Array(6).fill("a") },
    { profile: "a.b" },
    { cout: 3 },
    { count: 0 },
    { count: 26 },
    { token: args.token + "=" },
    { expiresAt: now },
    { expiresAt: now + 3700 },
  ])
    assert.throws(() => requestItems({ ...args, ...change }));
});
