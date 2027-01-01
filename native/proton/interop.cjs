// Exercise the exact requester used by the CLI without sending anything.
const {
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
  const tests = spawnSync(
    process.argv[2],
    ["passie::", "personal_access_token::", "--test-threads=1"],
    { env: { ...process.env, TEST_JOB: temp }, stdio: "inherit" },
  );
  assert.equal(tests.status, 0);
  const envelope = fs.readFileSync(temp + "/result", "utf8");
  assert(!envelope.includes("pst_"));
  const result = openGrant(pending, "studio", envelope);
  assert(result.startsWith("pst_fixtureonly::"));
  assert.throws(() => openGrant(pending, "studio", envelope));
  console.log("Native to CLI reply verified and replay rejected");
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
