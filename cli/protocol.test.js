const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const p = require("@passie/protocol");

const desktop = p.generateIdentity(randomBytes);
const phone = p.generateIdentity(randomBytes);
const other = p.generateIdentity(randomBytes);
const request = () => p.createRequest(desktop, phone.publicKey, randomBytes);
const inspect = (link) =>
  p.inspectRequest(link, desktop.publicKey, phone.publicKey);
const approve = (link) =>
  p.approveRequest(link, desktop.publicKey, phone, randomBytes);
const verify = (pending, reply, account) =>
  p.verifyReply(pending, reply, desktop.publicKey, phone.publicKey, account);

test("pairing pins both generated identities and binds each to the account", () => {
  const link = p.pairingLink(desktop, "knowall");
  const response = p.pairingResponse(link, phone, "knowall");
  assert.equal(p.parsePairing(link).code, p.fingerprint(desktop.publicKey));
  assert.equal(p.verifyPairing(link, response, "knowall"), phone.publicKey);
  assert.throws(() => p.pairingResponse(link, phone, "personal"));
  assert.throws(() => p.verifyPairing(link, response, "personal"));
  assert.throws(() => p.parsePairing(link.replace("knowall", "personal")));
  assert.throws(() =>
    p.verifyPairing(p.pairingLink(other, "knowall"), response, "knowall"),
  );
  assert.throws(() =>
    p.verifyPairing(
      link,
      response.replace(phone.publicKey, other.publicKey),
      "knowall",
    ),
  );
});

test("only paired devices can review the signed, fixed-scope request", () => {
  const { link } = request();
  assert.equal(inspect(link).scope, p.scope);
  assert.equal(inspect(link).account, "personal");
  assert.throws(() => p.inspectRequest(link, other.publicKey, phone.publicKey));
  assert.throws(() =>
    p.inspectRequest(link, desktop.publicKey, other.publicKey),
  );
  assert.throws(() =>
    p.inspectRequest(link, desktop.publicKey, phone.publicKey, "knowall"),
  );
  assert.throws(() =>
    p.approveRequest(link, desktop.publicKey, other, randomBytes),
  );
  assert.throws(() =>
    p.approveRequest(link, desktop.publicKey, phone, randomBytes, "knowall"),
  );
  for (const invalid of [
    "",
    "passie:request/",
    link.replace("/v1.", "/v2."),
    link.replace("read", "write"),
    link.replace(inspect(link).id, inspect(request().link).id),
    link + ".extra",
    link + "\n",
    link + "?redirect=https://example.invalid",
    link.repeat(8),
  ])
    assert.throws(() => inspect(invalid));
});

test("a fresh encrypted approval is valid only for its original request", () => {
  const pending = request();
  const reply = approve(pending.link);
  assert.equal(verify(pending, reply), true);
  assert.notEqual(approve(pending.link), reply);
  assert.doesNotMatch(reply, /FAKE-DEMO-ONLY|personal|demo:example/);
  assert.throws(() => verify(pending, reply, "knowall"));
  assert.throws(() => verify(pending, reply.slice(0, -3) + "!!"));
  assert.throws(() => verify(pending, reply.replace("/v1.", "/v2.")));
  assert.throws(() => verify(request(), reply));
  assert.throws(() =>
    verify({ ...request(), secretKey: pending.secretKey }, reply),
  );
});

test("both peers reject expired requests and excessive lifetimes", (t) => {
  const time = Date.now();
  const clock = t.mock.method(Date, "now", () => time);
  const pending = request();
  const reply = approve(pending.link);
  clock.mock.mockImplementation(() => time - 1000);
  assert.throws(() => inspect(pending.link));
  clock.mock.mockImplementation(() => time + p.lifetime * 1000);
  assert.throws(() => inspect(pending.link));
  assert.throws(() => approve(pending.link));
  assert.throws(() => verify(pending, reply));
});

test("identity and pending records reject extra fields", () => {
  assert.throws(() => p.pairingLink({ ...desktop, extra: true }));
  const pending = request();
  assert.throws(() => verify({ ...pending, extra: true }, approve(pending.link)));
});

test("only canonical IDs are signed, including custom profiles", () => {
  for (const invalid of ["", "Case", ".","..", "hello.world", "-test", "a/b", "abc\n", "a".repeat(33), null, ["ok"]]) {
    assert.equal(p.isProfileId(invalid),false);
    assert.throws(()=>p.pairingLink(desktop,invalid));
  }
  for (const id of ["team-a", "studio2", "a".repeat(32)]) {
    const pending=p.createRequest(desktop,phone.publicKey,randomBytes,id);
    assert.equal(p.inspectRequest(pending.link,desktop.publicKey,phone.publicKey,id).account,id);
    assert.throws(()=>p.approveRequest(pending.link,desktop.publicKey,phone,randomBytes,"studio"));
  }
});

const scope = {
  agent: "studio-1",
  vault: "Example work",
  purpose: "Check deployment status.",
  durationMinutes: 90,
  role: "viewer",
};
const vaultRequest = (changes = {}) =>
  p.createVaultRequest(desktop, phone.publicKey, randomBytes, { ...scope, ...changes }, "studio");
const reviewVault = (link) =>
  p.inspectVaultRequest(link, desktop.publicKey, phone.publicKey, "studio");
const decide = (link, decision) =>
  p.decideVaultRequest(link, desktop.publicKey, phone, decision, "studio");
const verifyVault = (link, receipt) =>
  p.verifyVaultReceipt(link, receipt, desktop.publicKey, phone.publicKey, "studio");

test("vault request binds profile, peers, purpose, role, duration and ID", () => {
  const link = vaultRequest();
  const { id, expiresAt, code, account, ...requested } = reviewVault(link);
  assert.deepEqual(requested, scope);
  assert.equal(account, "studio");
  assert.ok(code && id && expiresAt > Date.now() / 1000);
  assert.notEqual(reviewVault(vaultRequest()).id, id);
  assert.throws(() => inspect(link));
  assert.throws(() => reviewVault(request().link));
  assert.throws(() => p.inspectVaultRequest(link, desktop.publicKey, phone.publicKey, "personal"));
  assert.throws(() => p.inspectVaultRequest(link, other.publicKey, phone.publicKey, "studio"));
  assert.throws(() => p.decideVaultRequest(link, desktop.publicKey, other, "approve", "studio"));
  for (let i=1; i<link.split(".").length; i++) {
    const parts = link.split(".");
    parts[i]=(parts[i][0]==="A"?"B":"A")+parts[i].slice(1);
    assert.throws(() => reviewVault(parts.join(".")));
  }
});

test("vault requests allow only one named vault and exact viewer durations", () => {
  for (const durationMinutes of [60, 61, 4320])
    assert.equal(reviewVault(vaultRequest({ durationMinutes })).durationMinutes, durationMinutes);
  for (const change of [
    { role: "editor" }, { vault: "*" }, { vault: ["One","Two"] }, { agent: "" },
    { purpose: "\nOther" }, { purpose: " " }, { purpose: "a".repeat(141) },
    { token: "forbidden" }, { durationMinutes: 59 }, { durationMinutes: 4321 },
    { durationMinutes: "60" }, { durationMinutes: 60.5 },
  ]) assert.throws(() => vaultRequest(change));
});

test("signed consent and decline bind the complete unexpired request", (t) => {
  const time = Date.now();
  const clock = t.mock.method(Date, "now", () => time);
  const link = vaultRequest();
  const receipt = decide(link, "approve");
  assert.equal(verifyVault(link, receipt), "approve");
  assert.equal(verifyVault(link, decide(link, "decline")), "decline");
  assert.throws(() => decide(link, "deny"));
  assert.throws(() => verifyVault(link, receipt.replace("approve", "decline")));
  assert.throws(() => verifyVault(link, receipt.slice(0,-2)+"!!"));
  assert.throws(() => verifyVault(vaultRequest(), receipt));
  assert.throws(() => p.verifyVaultReceipt(link,receipt,desktop.publicKey,phone.publicKey,"personal"));
  clock.mock.mockImplementation(() => time + p.lifetime * 1000);
  assert.throws(() => reviewVault(link));
  assert.throws(() => decide(link, "approve"));
  assert.throws(() => verifyVault(link, receipt));
});

test("one-off requests sign a fresh agent, nonce, profile, scope and return mode", () => {
  const first = p.createOnceRequest(randomBytes, scope, "studio");
  const second = p.createOnceRequest(randomBytes, scope, "studio");
  const {
    desktop: key,
    remote,
    account,
    code,
    id,
    expiresAt,
    ...actual
  } = p.inspectOnceRequest(first, "studio");
  const next = p.inspectOnceRequest(second, "studio");
  assert.deepEqual(actual, scope);
  assert.equal(remote, false);
  assert.equal(account, "studio");
  assert.ok(expiresAt > Date.now() / 1000);
  assert.notEqual(key, next.desktop);
  assert.notEqual(id, next.id);
  assert.notEqual(code, next.code);
  for (const link of [
    first.replace("/v1.", "/v2."),
    first + ".extra",
    vaultRequest(),
  ])
    assert.throws(() => p.inspectOnceRequest(link, "studio"));
  assert.throws(() => p.inspectOnceRequest(first, "other"));
  assert.throws(() => reviewVault(first));
  for (const change of [
    { role: "editor" },
    { vault: "*" },
    { purpose: "line\nbreak" },
    { durationMinutes: 59 },
    { durationMinutes: 4321 },
    { token: "forbidden" },
  ])
    assert.throws(() =>
      p.createOnceRequest(randomBytes, { ...scope, ...change }),
    );
  for (let i = 1; i < first.split(".").length; i++) {
    const fields = first.split(".");
    fields[i] = (fields[i][0] === "A" ? "B" : "A") + fields[i].slice(1);
    assert.throws(() => p.inspectOnceRequest(fields.join("."), "studio"));
  }
});

test("one-off receipts require the matching request and independent phone fingerprint", (t) => {
  const time = Date.now();
  const clock = t.mock.method(Date, "now", () => time);
  const link = p.createOnceRequest(randomBytes, scope);
  const receipt = p.decideOnceRequest(link, phone, "approve");
  const code = p.fingerprint(phone.publicKey);
  assert.equal(p.verifyOnceReceipt(link, receipt, code), "approve");
  for (const invalid of ["", undefined, p.fingerprint(other.publicKey)])
    assert.throws(() => p.verifyOnceReceipt(link, receipt, invalid));
  assert.throws(() => p.readRemoteDecision(link, receipt));
  assert.throws(() =>
    p.verifyOnceReceipt(link, receipt.replace("approve", "decline"), code),
  );
  assert.throws(() =>
    p.verifyOnceReceipt(
      link,
      receipt.replace(phone.publicKey, other.publicKey),
      code,
    ),
  );
  assert.throws(() =>
    p.verifyOnceReceipt(p.createOnceRequest(randomBytes, scope), receipt, code),
  );
  assert.throws(() =>
    p.verifyOnceReceipt(link, decide(vaultRequest(), "approve"), code),
  );
  assert.throws(() => p.decideOnceRequest(link, phone, "allow"));
  const remote = p.createOnceRequest(randomBytes, scope, "personal", true);
  assert.equal(p.inspectOnceRequest(remote).remote, true);
  const decline = p.decideOnceRequest(remote, phone, "decline");
  assert.equal(p.readRemoteDecision(remote, decline), "decline");
  assert.throws(() => p.readRemoteDecision(remote, receipt));
  assert.throws(() => p.readRemoteDecision(remote, decline, "other"));
  clock.mock.mockImplementation(() => time + p.lifetime * 1000);
  assert.throws(() => p.verifyOnceReceipt(link, receipt, code));
  assert.throws(() => p.readRemoteDecision(remote, decline));
});
