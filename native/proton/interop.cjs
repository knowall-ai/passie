// Exercise the exact requester used by the CLI without sending anything.
const {
  createDiscovery,
  openDiscovery,
  createGrant,
  openGrant,
} = require("../../cli/node_modules/@passie/protocol");
const { randomBytes } = require("node:crypto");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const pending = createGrant(
  randomBytes,
  {
    agent: "Offline",
    vault: "Offline",
    purpose: "Test synthetic viewer access",
    role: "viewer",
    durationMinutes: 60,
  },
  "studio",
);
const temp = fs.mkdtempSync(
  require("node:path").join(require("node:os").tmpdir(), "passie-fixture-"),
);
try {
  fs.writeFileSync(temp + "/request", pending.link + "\n" + pending.challenge, {
    mode: 0o600,
  });
  const discoveries = ["vaults", "labels", "usernames"].map((mode) => {
    const job = createDiscovery(
      randomBytes,
      {
        agent: "Fixture",
        purpose: "Check selection",
        mode,
        terms: mode === "vaults" ? ["Studio"] : ["build", "server"],
      },
      "studio",
    );
    fs.writeFileSync(temp + "/" + mode, job.link + "\n" + job.challenge, {
      mode: 0o600,
    });
    return { mode, job };
  });
  const key = randomBytes(32);
  const { link } = require("../../cli/request-items").requestItems({
    profile: "studio",
    count: 2,
    purpose: "Check build",
    terms: ["Server", "Build"],
    expiresAt: Math.floor(Date.now() / 1000) + 900,
    token:
      "pst_" +
      randomBytes(20).toString("hex") +
      "::" +
      key.toString("base64url"),
  });
  fs.writeFileSync(temp + "/items", link + "\n" + key.toString("hex"), {
    mode: 0o600,
  });
  const tests = spawnSync(
    process.argv[2],
    ["passie::", "personal_access_token::", "--test-threads=1"],
    { env: { ...process.env, TEST_JOB: temp }, stdio: "inherit" },
  );
  assert.equal(tests.status, 0);
  for (const { mode, job } of discoveries) {
    const encrypted = fs.readFileSync(temp + "/" + mode + ".response", "utf8");
    const expected =
      mode === "vaults"
        ? [{ vault: "Studio" }]
        : ["Build", "Server café"].map((label) => ({
            vault: "Studio",
            label,
            ...(mode === "usernames" ? { username: "fixture-user" } : {}),
          }));
    assert.deepEqual(openDiscovery(job, "studio", encrypted), expected);
    assert.throws(() => openDiscovery(job, "studio", encrypted));
  }
  console.log(
    "All three discovery responses verified, with only approved fields",
  );
  const envelope = fs.readFileSync(temp + "/result", "utf8");
  assert(!envelope.includes("pst_"));
  const result = openGrant(pending, "studio", envelope);
  assert(result.startsWith("pst_fixtureonly::"));
  assert.throws(() => openGrant(pending, "studio", envelope));
  console.log("Native to CLI reply verified and replay rejected");
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
