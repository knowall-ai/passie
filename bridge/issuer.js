const { randomBytes } = require("node:crypto");
const { spawn } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");
const { performance } = require("node:perf_hooks");

const randomKey = () => randomBytes(32).toString("base64url");

// Only a locally configured, absolute executable and a fixed argument list.
// Neither provider output nor the owner environment is returned to the phone.
function proton(config, start = spawn) {
  const env = { PATH: "/usr/bin:/bin" };
  for (const key of [
    "HOME",
    "USER",
    "LANG",
    "XDG_CONFIG_HOME",
    "XDG_DATA_HOME",
    "XDG_RUNTIME_DIR",
    "DBUS_SESSION_BUS_ADDRESS",
    "XDG_CACHE_HOME",
    "TMPDIR",
  ]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return (operation) =>
    new Promise((resolve, reject) => {
      if (operation !== "grant" && operation !== "revoke")
        return reject(Error());
      const args = [
        "agent",
        "access",
        operation,
        config.agent,
        "--share-id",
        config.shareId,
      ];
      if (operation === "grant") args.push("--role", "viewer");
      const child = start(config.passCli, args, {
        shell: false,
        stdio: "ignore",
        env,
        timeout: 15_000,
        killSignal: "SIGKILL",
      });
      child.once("error", () => reject(Error()));
      child.once("close", (code) => (code === 0 ? resolve() : reject(Error())));
    });
}

// SQLite holds an exclusive lock for the life of this issuer. A committed marker
// survives a crash, including a crash between provider success and local update.
function journal(path, config) {
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA locking_mode=EXCLUSIVE;
             PRAGMA synchronous=FULL;
             BEGIN EXCLUSIVE;
             CREATE TABLE IF NOT EXISTS pending(
               id INTEGER PRIMARY KEY CHECK(id=1), agent TEXT, share TEXT, deadline INTEGER,
               confirmed INTEGER NOT NULL DEFAULT 0
             );
             COMMIT;`);
    // Rows from earlier builds cannot prove whether the grant finished.
    if (
      !db
        .prepare("PRAGMA table_info(pending)")
        .all()
        .some((column) => column.name === "confirmed")
    )
      db.exec(
        "ALTER TABLE pending ADD COLUMN confirmed INTEGER NOT NULL DEFAULT 0",
      );
    const row = db.prepare("SELECT * FROM pending WHERE id=1").get();
    if (row && (row.agent !== config.agent || row.share !== config.shareId)) {
      throw Error(
        "Restore previous agent and share configuration before restart",
      );
    }
    return {
      pending: row?.deadline ?? null,
      confirmed: row?.confirmed === 1,
      record(deadline) {
        db.prepare(
          "INSERT INTO pending (id,agent,share,deadline) VALUES (1, ?, ?, ?)",
        ).run(config.agent, config.shareId, deadline);
      },
      confirm() {
        db.exec("UPDATE pending SET confirmed=1 WHERE id=1");
      },
      clear() {
        db.exec("DELETE FROM pending WHERE id=1");
      },
      close() {
        db.close();
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

function issuer(config, store, execute, warn = () => {}) {
  const { agent, vault, durationSeconds } = config;
  let expiresAt = store.pending;
  let state = expiresAt === null ? "idle" : "uncertain";
  let ambiguous = expiresAt !== null && !store.confirmed;
  let nonce = randomKey();
  let timer, pending;
  let closing = false;

  function status() {
    return {
      agent,
      vault,
      role: "viewer",
      durationSeconds,
      state,
      expiresAt,
      nonce,
    };
  }

  function schedule(delay) {
    clearTimeout(timer);
    if (!closing) timer = setTimeout(() => run("revoke"), delay);
  }

  async function revoke() {
    state = "uncertain";
    try {
      await execute("revoke");
      // A timed-out grant could still arrive after this successful revoke.
      // Retain the journal across restarts until the owner checks independently.
      if (ambiguous) {
        warn(
          "Grant outcome unknown. Check Proton and follow the recovery guide. Grants remain blocked.",
        );
        return;
      }
      store.clear();
      expiresAt = null;
      state = "idle";
    } catch {
      warn(
        "Revocation unconfirmed. Check Proton immediately. Grants remain blocked.",
      );
      schedule(30_000);
    }
  }

  async function grant() {
    const deadline = Math.floor(Date.now() / 1000) + durationSeconds;
    const monotonic = performance.now() + durationSeconds * 1000;
    // Never contact Proton before the crash recovery marker is durable.
    try {
      store.record(deadline);
    } catch {
      warn("Grant blocked. Check local state storage.");
      return;
    }
    expiresAt = deadline;
    state = "uncertain";
    ambiguous = true;
    try {
      await execute("grant");
      store.confirm();
      ambiguous = false;
      const remaining = Math.min(
        deadline * 1000 - Date.now(),
        monotonic - performance.now(),
      );
      if (remaining > 0 && !closing) {
        state = "active";
        schedule(remaining);
        return;
      }
    } catch {
      warn("Grant unconfirmed. Attempting immediate revocation.");
    }
    await revoke();
  }

  function run(operation) {
    clearTimeout(timer);
    nonce = randomKey();
    pending = (operation === "grant" ? grant() : revoke()).finally(() => {
      pending = undefined;
      nonce = randomKey(); // Even a nonce read while busy is invalid afterwards.
    });
    return pending;
  }

  return {
    status,
    async recover() {
      if (state === "uncertain") await run("revoke");
    },
    async mutate(operation, supplied) {
      if (pending || closing || supplied !== nonce) return 409;
      if (
        operation === "grant"
          ? state !== "idle"
          : operation !== "revoke" || state === "idle"
      )
        return 409;
      await run(operation);
      return state === (operation === "grant" ? "active" : "idle") ? 200 : 503;
    },
    async stop() {
      closing = true;
      clearTimeout(timer);
      await pending;
      if (state !== "idle") await run("revoke");
      store.close();
      return state === "idle";
    },
  };
}

module.exports = { issuer, journal, proton, randomKey };
