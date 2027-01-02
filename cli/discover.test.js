const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const nacl = require("tweetnacl");
const {
  createDiscovery,
  inspectDiscovery,
  openDiscovery,
  rejectDiscovery,
  inspectGrant,
  createGrant,
  openGrant,
} = require("@passie/protocol");
const { discover } = require("./discover");
const profile = "studio";
const scope = {
  agent: "Helper",
  purpose: "Check login names",
  mode: "labels",
  terms: ["Build", "Server"],
};
function respond(link, challenge, rows) {
  const { key, topic } = inspectDiscovery(link, profile);
  const sender = nacl.box.keyPair();
  const nonce = randomBytes(24);
  const payload = Buffer.from(
    topic + "." + challenge + "." + JSON.stringify(rows),
  );
  return [
    sender.publicKey,
    nonce,
    nacl.box(payload, nonce, Buffer.from(key, "base64url"), sender.secretKey),
  ]
    .map((v) => Buffer.from(v).toString("base64url"))
    .join(".");
}

test("one query returns multiple selected labels through the waiting CLI", async () => {
  let job;
  const rows = [
    { vault: "Studio", label: "Build" },
    { vault: "Shared", label: "Server café" },
  ];
  const result = await discover(
    profile,
    scope,
    (link, code) => {
      job = { link, code };
    },
    async (topic, until, show, read) => {
      await show();
      const request = inspectDiscovery(job.link, profile);
      assert.equal(topic, request.topic);
      assert.equal(until, request.expiresAt);
      assert.deepEqual(request.terms, scope.terms);
      assert.throws(() => read(respond(job.link, "wrong", rows)));
      const envelope = respond(job.link, job.code, rows);
      const answers = read(envelope);
      assert.throws(() => read(envelope));
      return answers;
    },
  );
  assert.deepEqual(result, rows);
});

test("discovery rejects unrequested fields, control characters, credentials and excessive rows", () => {
  const p = createDiscovery(randomBytes, scope, profile);
  const base = { vault: "Studio", label: "Server" };
  for (const value of [
    [{ ...base, password: "excluded" }],
    [{ ...base, username: "fixture" }],
    [{ ...base, note: "excluded" }],
    [{ ...base, label: "bad\nname" }],
    [{ ...base, label: "bad\u202ename" }],
    Array(26).fill(base),
    [],
    null,
    "credential",
  ]) {
    assert.throws(() =>
      openDiscovery(p, profile, respond(p.link, p.challenge, value)),
    );
  }
  assert.deepEqual(
    openDiscovery(p, profile, respond(p.link, p.challenge, [base])),
    [base],
  );
});
test("replies must match the requested field and the phone's byte limit", () => {
  for (const [mode, invalid, valid] of [
    ["vaults", { vault: "Other" }, { vault: "BUILD" }],
    [
      "labels",
      { vault: "Build", label: "Other" },
      { vault: "Example", label: "server 1" },
    ],
    [
      "usernames",
      { vault: "Example", label: "Other", username: "Build" },
      { vault: "Example", label: "Server", username: "user" },
    ],
  ]) {
    const p = createDiscovery(randomBytes, { ...scope, mode }, profile);
    for (const row of [
      invalid,
      { ...valid, vault: "Build" + "é".repeat(88) },
    ]) {
      assert.throws(() =>
        openDiscovery(p, profile, respond(p.link, p.challenge, [row])),
      );
    }
    assert.deepEqual(
      openDiscovery(p, profile, respond(p.link, p.challenge, [valid])),
      [valid],
    );
  }
});

test("empty search allows labels exactly 180 UTF-8 bytes long", () => {
  const p = createDiscovery(randomBytes, { ...scope, terms: [] }, profile);
  const rows = [{ vault: "Sample", label: "é".repeat(90) }];
  assert.deepEqual(
    openDiscovery(p, profile, respond(p.link, p.challenge, rows)),
    rows,
  );
});
test("vault-only results cannot include item labels or usernames", () => {
  const p = createDiscovery(
    randomBytes,
    { ...scope, mode: "vaults", terms: [] },
    profile,
  );
  assert.throws(() =>
    openDiscovery(
      p,
      profile,
      respond(p.link, p.challenge, [{ vault: "Studio", label: "Server" }]),
    ),
  );
  assert.deepEqual(
    openDiscovery(
      p,
      profile,
      respond(p.link, p.challenge, [{ vault: "Studio" }]),
    ),
    [{ vault: "Studio" }],
  );
});
test("reject has no payload and cannot be replayed or treated as a grant", () => {
  const p = createDiscovery(randomBytes, scope, profile);
  assert.throws(() => inspectGrant(p.link, profile));
  assert.throws(() => inspectDiscovery(p.link, "other"));
  assert.throws(() => rejectDiscovery(p.link, profile, "bad", randomBytes));
  assert.throws(() =>
    inspectDiscovery(p.link.replace("labels", "usernames"), profile),
  );
  const denied = rejectDiscovery(p.link, profile, p.challenge, randomBytes);
  assert.throws(() => openGrant(p, profile, denied));
  assert.equal(openDiscovery(p, profile, denied), null);
  assert.throws(() => openDiscovery(p, profile, denied));
  const g = createGrant(
    randomBytes,
    {
      agent: "Helper",
      vault: "Test",
      purpose: "Check test access",
      durationMinutes: 60,
      role: "viewer",
    },
    profile,
  );
  assert.throws(() => inspectDiscovery(g.link, profile));
});
test("discovery accepts only the three field sets and bounded search terms", () => {
  const inherited = Object.assign(Object.create({ terms: [] }), {
    agent: scope.agent,
    purpose: scope.purpose,
    mode: scope.mode,
    extra: true,
  });
  assert.throws(() => createDiscovery(randomBytes, inherited, profile));
  for (const changes of [
    { mode: "passwords" },
    { mode: "viewer" },
    { terms: [""] },
    { terms: ["É"] },
    { terms: ["K"] },
    { terms: ["bad|term"] },
    { terms: Array(1) },
    { terms: Object.assign(Array(3), { 0: "Build", 2: "Server" }) },
    { terms: Array(6).fill("item") },
    { vault: "Test" },
  ]) {
    assert.throws(() =>
      createDiscovery(randomBytes, { ...scope, ...changes }, profile),
    );
  }
});
