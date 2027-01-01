// Separate provider check. No request link, phone decision or QR input is accepted.
// Only the pre-provisioned agent session can establish access.
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: sleep } = require("node:timers/promises");
const { mkdtemp, rm } = require("node:fs/promises");
const { randomBytes } = require("node:crypto");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

const exec = promisify(execFile);
async function run(args, env, timeout) {
  const { stdout } = await exec("pass-cli", args, {
    env,
    timeout,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
  });
  return stdout;
}

async function watch(env, invoke = run, wait = sleep, now = Date.now) {
  const share = env.PASSIE_EXPECTED_SHARE_ID;
  const token = env.PROTON_PASS_PERSONAL_ACCESS_TOKEN;
  if (
    !token ||
    !token.startsWith("pst_") ||
    !share ||
    share.startsWith("-") ||
    share.length > 512 ||
    /\s/.test(share)
  )
    throw Error("Missing agent configuration");
  const dir = await mkdtemp(join(tmpdir(), "passie-check-"));
  const isolated = {
    PATH: env.PATH,
    HOME: dir,
    PROTON_PASS_SESSION_DIR: dir,
    PROTON_PASS_KEY_PROVIDER: "env",
    PROTON_PASS_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
    PROTON_PASS_AGENT_REASON: "Verify access to the configured vault",
  };
  let loggedIn = false;
  try {
    await invoke(
      ["login"],
      { ...isolated, PROTON_PASS_PERSONAL_ACCESS_TOKEN: token },
      15000,
    );
    loggedIn = true;
    const deadline = now() + 300000;
    while (now() < deadline) {
      const output = await invoke(
        ["vault", "list", "--output", "json"],
        isolated,
        Math.min(10000, Math.max(1, deadline - now())),
      );
      const response = JSON.parse(output);
      const vaults = Array.isArray(response) ? response : response?.vaults;
      if (!Array.isArray(vaults)) throw Error("Invalid vault response");
      if (vaults.some((v) => v.share_id === share)) {
        if (now() >= deadline) return false;
        // Never fetch item contents. Only verify that listing is authorised.
        const result = await invoke(
          ["item", "list", "--share-id", share, "--output", "json"],
          isolated,
          Math.min(10000, Math.max(1, deadline - now())),
        );
        const listing = JSON.parse(result);
        return (
          now() < deadline &&
          (Array.isArray(listing) || Array.isArray(listing?.items))
        );
      }
      await wait(Math.min(10000, Math.max(0, deadline - now())));
    }
    return false;
  } finally {
    try {
      if (loggedIn) await invoke(["logout"], isolated, 10000);
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  }
}

module.exports = { watch };
if (require.main === module) {
  if (process.argv.length !== 2) {
    console.error(
      "Configure a scoped agent token and expected share ID via the runtime.",
    );
    process.exitCode = 1;
  } else {
    watch(process.env)
      .then((ok) => {
        console.log(
          ok
            ? "Proton confirmed item listing for the configured vault."
            : "Vault access was not confirmed.",
        );
        if (!ok) process.exitCode = 1;
      })
      .catch(() => {
        // Child process errors can carry private provider output.
        console.error(
          "Could not confirm access or finish session cleanup. Check the agent session.",
        );
        process.exitCode = 1;
      });
  }
}
