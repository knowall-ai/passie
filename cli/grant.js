// The local operator selects the job and the expected Proton share. A link,
// status, or relay message never supplies executable text or a share ID.
const { randomBytes } = require("node:crypto");
const { execFile, spawn, fork } = require("node:child_process");
const { mkdtemp, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { isAbsolute, join } = require("node:path");
const { promisify } = require("node:util");
const qr = require("qrcode");
const {
  createGrant,
  inspectGrant,
  openGrant,
  validAgentToken,
} = require("@passie/protocol");
const { waitForEnvelope } = require("./remote");
const exec = promisify(execFile);

async function proton(args, env, signal) {
  const { stdout } = await exec(env.PASSIE_PASS_CLI, args, {
    env,
    signal,
    timeout: 15000,
    killSignal: "SIGKILL",
    maxBuffer: 1024 * 1024,
    windowsHide: true,
  });
  return stdout;
}

function localJob(executable, env, signal, report) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(executable, [], {
      env,
      stdio: "ignore",
      detached: true,
    });
    if (child.pid) report?.({ group: child.pid });
    // End the local process group, including ordinary descendants, before cleanup.
    const kill = (signal) => {
      if (child.pid)
        try {
          process.kill(-child.pid, signal);
        } catch {}
    };
    let grace;
    const stop = () => {
      if (grace) return;
      kill("SIGTERM");
      grace = setTimeout(() => kill("SIGKILL"), 2000);
    };
    const timer = setTimeout(stop, 3600000);
    signal.addEventListener("abort", stop, { once: true });
    child.once("error", reject);
    child.once("close", (code) => {
      report?.({ group: null });
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      clearTimeout(grace);
      kill("SIGKILL");
      if (code === 0 && !grace && !signal.aborted) resolve();
      else reject(Error("Job failed"));
    });
  });
}

async function createSession(cli) {
  const dir = await mkdtemp(join(tmpdir(), "passie-job-"));
  const env = {
    PATH: "/usr/bin:/bin",
    PASSIE_PASS_CLI: cli,
    HOME: dir,
    XDG_DATA_HOME: dir,
    XDG_CONFIG_HOME: dir,
    PROTON_PASS_SESSION_DIR: dir,
    PROTON_PASS_KEY_PROVIDER: "env",
    PROTON_PASS_DISABLE_TELEMETRY: "1",
    PROTON_PASS_NO_UPDATE_CHECK: "1",
    PROTON_PASS_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
    PROTON_PASS_AGENT_REASON: "Check the approved vault for one local job",
  };
  return env;
}

async function runGrant(
  { token, share, vault, executable, cli, signal, session, report },
  invoke = proton,
  start = localJob,
) {
  if (
    !validAgentToken(token) ||
    !share ||
    share.startsWith("-") ||
    share.length > 512 ||
    /\s/.test(share) ||
    !isAbsolute(cli) ||
    !isAbsolute(executable)
  )
    throw Error();
  const env = session ?? (await createSession(cli));
  const dir = env.HOME;
  let attempted = false;
  try {
    signal.throwIfAborted();
    attempted = true;
    await invoke(
      ["login"],
      { ...env, PROTON_PASS_PERSONAL_ACCESS_TOKEN: token },
      signal,
    );

    // The CLI's agent prefix is a sanity check only. The operator must still
    // verify the agent flag and expiry in Proton before sending the token.
    const info = JSON.parse(
      await invoke(["info", "--output", "json"], env, signal),
    );
    if (
      info?.id !== "N/A" ||
      typeof info.personal_access_token_name !== "string" ||
      !info.personal_access_token_name.startsWith("[Agent] ")
    )
      throw Error();

    // vault list omits roles. An unfiltered share list also exposes unexpected
    // item and folder grants. Reject an unreadable vault's CLI sentinel name.
    const listing = JSON.parse(
      await invoke(["share", "list", "--output", "json"], env, signal),
    );
    const row = listing?.shares?.[0];
    if (
      !Array.isArray(listing?.shares) ||
      Object.keys(listing).length !== 1 ||
      listing.shares.length !== 1 ||
      row?.share_type !== "Vault" ||
      row.share_role !== "Viewer" ||
      row.id !== share ||
      row.name !== vault ||
      row.name === "ERROR" ||
      Object.keys(row).length !== 4
    )
      throw Error();
    const items = JSON.parse(
      await invoke(
        ["item", "list", "--share-id", share, "--output", "json"],
        env,
        signal,
      ),
    );
    if (!Array.isArray(items?.items)) throw Error();
    signal.throwIfAborted();
    await start(
      executable,
      {
        ...env,
        PASSIE_EXPECTED_SHARE_ID: share,
        PROTON_PASS_AGENT_REASON: "Run the approved local job",
      },
      signal,
      report,
    );
  } finally {
    try {
      if (attempted) await invoke(["logout"], env);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}

async function receive(pending, account, show, wait = waitForEnvelope) {
  try {
    const r = inspectGrant(pending.link, account);
    return await wait(
      r.topic,
      r.expiresAt,
      () => show(pending.link, pending.challenge, r.expiresAt),
      (message) => openGrant(pending, account, message),
    );
  } finally {
    pending.secret.fill(0);
  }
}

async function main() {
  const [account, agent, vault, purpose, executable, ...extra] =
    process.argv.slice(2);
  const share = process.env.PASSIE_EXPECTED_SHARE_ID;
  const cli = process.env.PASSIE_PASS_CLI;
  if (
    !cli ||
    !isAbsolute(cli) ||
    !process.stderr.isTTY ||
    process.platform === "win32" ||
    extra.length ||
    !executable ||
    !isAbsolute(executable) ||
    !share
  ) {
    console.error(
      "Set PASSIE_EXPECTED_SHARE_ID and an absolute PASSIE_PASS_CLI in a private terminal. Run node grant.js PROFILE AGENT VAULT PURPOSE /absolute/path/to/job on Linux or macOS.",
    );
    return 1;
  }
  const pending = createGrant(
    randomBytes,
    { agent, vault, purpose, durationMinutes: 60, role: "viewer" },
    account,
  );
  const token = await receive(pending, account, async (link, code, expires) => {
    console.log(await qr.toString(link, { type: "terminal", small: true }));
    console.log(link);
    console.error("Private phone code. Keep this out of chat:", code);
    console.log(
      "Waiting for",
      vault,
      "via ntfy.sh until",
      new Date(expires * 1000).toISOString(),
    );
  });
  if (token === null) {
    console.log("Rejection received. Job skipped.");
    return 2;
  }
  const ok = await supervise({ token, share, vault, executable, cli });
  console.log(
    ok
      ? "Vault listing checked. Job completed and session closed. Delete the token in Proton."
      : "Session, vault check, job or cleanup failed. Delete the token in Proton.",
  );
  return ok ? 0 : 3;
}

async function supervise(job) {
  const session = await createSession(job.cli);
  const signals = ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT"];
  let group = null,
    completed = false;
  try {
    return await new Promise((resolve, reject) => {
      const worker = fork(join(__dirname, "grant-worker.js"), [], {
        silent: true,
        env: {},
        execArgv: [],
      });
      const cancel = () => {
        // Keep IPC open until the worker reports its group exit.
        if (worker.connected) worker.send("cancel", () => {});
      };
      for (const sig of signals) process.on(sig, cancel);
      worker.on("message", (message) => {
        if (message === "complete") completed = true;
        if (
          message?.group === null ||
          (Number.isSafeInteger(message?.group) && message.group > 1)
        )
          group = message.group;
      });
      const release = () => {
        for (const sig of signals) process.off(sig, cancel);
      };
      worker.once("error", (err) => {
        release();
        reject(err);
      });
      worker.once("exit", (code) => {
        release();
        resolve(completed && code === 0);
      });
      worker.send({ ...job, session });
    });
  } finally {
    // A worker may die before its finally handler. Only use the parent's
    // own directory and binary for recovery, never paths from IPC.
    if (group)
      try {
        process.kill(-group, "SIGKILL");
      } catch {}
    if (!completed && require("node:fs").existsSync(session.HOME)) {
      try {
        await proton(["logout"], session);
      } finally {
        await rm(session.HOME, { force: true, recursive: true });
      }
    }
  }
}
module.exports = { runGrant, receive, supervise };
if (require.main === module)
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      console.error(
        "Grant or job incomplete. Check the profile, share and deadline. Delete any issued token in Proton.",
      );
      process.exitCode = 1;
    });
