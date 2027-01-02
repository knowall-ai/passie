// Observe a dedicated, initially empty agent token. The caller must bind it to
// one request during trusted provisioning. pass-cli info exposes neither the
// token ID nor its real expiry. These local deadlines cannot revoke a token.
const { execFile } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { addAbortListener } = require("node:events");
const { mkdtemp, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { isAbsolute, join } = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");
const { promisify } = require("node:util");
const { validAgentToken } = require("@passie/protocol");
const { itemOptions } = require("./item-options");
const exec = promisify(execFile);

async function proton(cli, args, env, signal) {
  const { stdout } = await exec(cli, args, {
    cwd: env.HOME,
    env,
    signal,
    timeout: 15000,
    killSignal: "SIGKILL",
    maxBuffer: 256 * 1024,
    windowsHide: true,
  });
  return stdout;
}

// Check the complete unfiltered response. --only-items would hide vault grants.
// The CLI opens items to obtain their titles. Never forward those titles.
function itemIds(output, expectedCount) {
  const result = JSON.parse(output);
  if (
    !Array.isArray(result?.shares) ||
    Object.keys(result).length !== 1 ||
    result.shares.length > expectedCount
  )
    throw Error();
  const ids = new Set();
  for (const row of result.shares) {
    if (
      row?.share_type !== "Item" ||
      row.share_role !== "Viewer" ||
      typeof row.name !== "string" ||
      typeof row.id !== "string" ||
      row.id.length > 512 ||
      !/^[A-Za-z0-9_+/][A-Za-z0-9_+/-]*={0,2}$/.test(row.id) ||
      Object.keys(row).length !== 4 ||
      ids.has(row.id)
    )
      throw Error();
    ids.add(row.id);
  }
  return ids;
}

async function display(show, signal) {
  let listener;
  const aborted = new Promise((_, reject) => {
    listener = addAbortListener(signal, () => reject(Error()));
  });
  try {
    await Promise.race([aborted, show()]);
  } finally {
    listener[Symbol.dispose]();
  }
}

// Both timestamps are Unix seconds. show() may display the request only once
// the CLI reports an empty session. Returns share IDs in memory, never contents.
// An observed grant is not a signed decision or authorisation to execute code.
async function pollItems(
  options,
  { invoke = proton, wait = sleep, now = Date.now } = {},
) {
  try {
    const { token, cli, expiresAt, deadline, expectedCount, show, signal } =
      itemOptions(
        options,
        ["token", "cli", "expiresAt", "deadline", "expectedCount", "show"],
        ["signal"],
      );
    const start = now();
    const remaining = deadline * 1000 - start;
    if (
      !validAgentToken(token) ||
      !isAbsolute(cli) ||
      typeof show !== "function" ||
      !Number.isInteger(expectedCount) ||
      expectedCount < 1 ||
      expectedCount > 25 ||
      !Number.isSafeInteger(expiresAt) ||
      !Number.isSafeInteger(deadline) ||
      deadline > expiresAt ||
      expiresAt * 1000 - start > 3600000 ||
      remaining <= 0 ||
      remaining > 300000
    )
      throw Error();
    const timer = AbortSignal.timeout(remaining);
    const stop = signal ? AbortSignal.any([timer, signal]) : timer;
    function check() {
      stop.throwIfAborted();
      if (now() >= deadline * 1000) throw Error();
    }
    check();
    const dir = await mkdtemp(join(tmpdir(), "passie-items-"));
    let ids;
    try {
      const env = {
        PATH: "/usr/bin:/bin",
        HOME: dir,
        XDG_CONFIG_HOME: dir,
        XDG_DATA_HOME: dir,
        XDG_CACHE_HOME: dir,
        PROTON_PASS_SESSION_DIR: dir,
        PROTON_PASS_KEY_PROVIDER: "env",
        PROTON_PASS_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
        PROTON_PASS_DISABLE_TELEMETRY: "1",
        PROTON_PASS_NO_UPDATE_CHECK: "1",
        PROTON_PASS_AGENT_REASON: "Check individual read-only item grants",
      };
      async function run(args, environment = env) {
        check();
        const result = await invoke(cli, args, environment, stop);
        check();
        return result;
      }
      const snapshot = async () =>
        itemIds(
          await run(["share", "list", "--output", "json"]),
          expectedCount,
        );
      check();
      try {
        await run(["login"], {
          ...env,
          PROTON_PASS_PERSONAL_ACCESS_TOKEN: token,
        });
        const info = JSON.parse(await run(["info", "--output", "json"]));
        // A defensive check only. A user-controlled token name can mimic this
        // marker, so the owner client must verify the actual PassAgent flag.
        if (
          info?.id !== "N/A" ||
          typeof info.personal_access_token_name !== "string" ||
          !info.personal_access_token_name.startsWith("[Agent] ") ||
          (await snapshot()).size !== 0
        )
          throw Error();
        check();
        await display(show, stop);
        ids = new Set();
        // Require the same complete set twice. This cannot attest to
        // the phone's final readback or guarantee against later revocation.
        for (;;) {
          check();
          await wait(Math.min(5000, deadline * 1000 - now()), undefined, {
            signal: stop,
          });
          const current = await snapshot();
          for (const id of ids) if (!current.has(id)) throw Error();
          if (ids.size === expectedCount) break;
          ids = current;
        }
      } finally {
        // The request may have been cancelled. Give logout its own bounded run.
        await invoke(cli, ["logout"], env);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    check();
    return [...ids];
  } catch {
    // Provider exceptions and parsing failures can contain private data.
    throw Error("Access uncertain. Shares may already be active.");
  }
}

module.exports = { pollItems };
