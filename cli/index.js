#!/usr/bin/env node
const { randomBytes } = require("node:crypto");
const fs = require("node:fs");
const { homedir } = require("node:os");
const { join } = require("node:path");
const { createInterface } = require("node:readline");
const qr = require("qrcode");
const protocol = require("@passie/protocol");

const [command, ...options] = process.argv.slice(2);
const remote = command === "vault-request" && options.includes("--remote");
if (remote) options.splice(options.indexOf("--remote"), 1);
const explicitOnce = command === "vault-request" && options.includes("--once");
if (explicitOnce) options.splice(options.indexOf("--once"), 1);
const once = remote || explicitOnce;
const [flag, profile] = options;
const account = profile ?? "personal";
const directory = join(homedir(), ".passie-demo");
function stateFile() {
  if (!protocol.isProfileId(account)) throw new UsageError(usage);
  // Retain the v1 paths and keep new names clear of Windows reserved filenames.
  const legacy = account === "personal" || account === "knowall";
  return join(directory, (legacy ? account : "profile-" + account) + ".json");
}
const usage =
  "node index.js pair|request|verify|vault-request|vault-verify|cancel|forget [--profile name] [--once or --remote for vault-request] (1–32 lowercase letters, digits or hyphens, starting with a letter)";
class UsageError extends Error {}

// Only hold the profile lock for synchronous file access and verification.
// In particular never wait for an interactive response while holding it.
function transaction(update) {
  const file = stateFile();
  fs.mkdirSync(directory, { mode: 0o700, recursive: true });
  const dir = fs.lstatSync(directory);
  if (
    !dir.isDirectory() ||
    (process.getuid && (dir.uid !== process.getuid() || dir.mode & 0o077))
  ) {
    throw new UsageError(
      "The demo state directory must be private to your user.",
    );
  }
  const lock = file + ".lock";
  try {
    fs.mkdirSync(lock, { mode: 0o700 });
  } catch (error) {
    if (error.code === "EEXIST")
      throw new UsageError(
        "Profile is busy. Retry after the other command completes.",
      );
    throw error;
  }

  try {
    const current = fs.existsSync(file)
      ? JSON.parse(fs.readFileSync(file, "utf8"))
      : null;
    const next = update(current);
    if (next === null) {
      fs.rmSync(file, { force: true });
    } else {
      const temp = join(lock, "state");
      fs.writeFileSync(temp, JSON.stringify(next), { flag: "wx", mode: 0o600 });
      fs.renameSync(temp, file);
    }
  } finally {
    fs.rmSync(lock, { recursive: true });
  }
}

async function display(link, code) {
  console.log(await qr.toString(link, { type: "terminal", small: true }));
  console.log(link);
  console.log("Compare this code on both devices", code);
}

async function readLines(run) {
  const maxWait = protocol.lifetime * 1000;
  const raw = process.env.PASSIE_INPUT_TIMEOUT_MS ?? String(maxWait);
  if (!/^[0-9]+$/.test(raw)) throw new UsageError("Invalid input timeout.");
  const wait = Number.parseInt(raw, 10);
  if (!Number.isInteger(wait) || wait < 1 || wait > maxWait)
    throw new UsageError("Invalid input timeout.");
  const input = createInterface({
    input: process.stdin,
    terminal: false,
    crlfDelay: Infinity,
  });
  const lines = input[Symbol.asyncIterator]();
  try {
    await run(async (prompt) => {
      console.log(prompt);
      let timer;
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new UsageError("Input timed out.")), wait);
      });
      const { value, done } = await Promise.race([lines.next(), timeout])
        .finally(() => clearTimeout(timer));
      if (done || !value || value.length > 1024)
        throw new UsageError("Missing or invalid input.");
      return value;
    });
  } finally {
    input.close();
  }
}

function unpaired(state) {
  if (state?.pending)
    throw new UsageError("Verify or cancel the current request first.");
  if (state)
    throw new UsageError(
      "Profile already paired. Use forget on both devices to start again.",
    );
}

async function pair() {
  transaction((state) => {
    unpaired(state);
    return null;
  });
  const desktop = protocol.generateIdentity(randomBytes);
  const link = protocol.pairingLink(desktop, account);
  await display(link, protocol.parsePairing(link).code);
  await readLines(async (read) => {
    const answer = await read(
      "After comparing codes and pairing, paste the phone pairing response.",
    );
    const phone = protocol.verifyPairing(link, answer, account);
    const code = await read(
      "Enter the phone fingerprint from the phone screen to confirm.",
    );
    if (
      code.toUpperCase().replaceAll(" ", "") !==
      protocol.fingerprint(phone).replaceAll(" ", "")
    ) {
      throw new UsageError(
        "Phone fingerprint mismatch. Pairing was cancelled.",
      );
    }
    transaction((state) => {
      unpaired(state);
      return { desktop, phone };
    });
    console.log("Phone paired for this profile.");
  });
}

function requirePaired(state) {
  if (!state?.desktop || !state.phone) throw new UsageError("Run pair first.");
  return state;
}

function inspect(state) {
  if (!state.pending) throw new UsageError("No pending request.");
  return protocol.inspectRequest(
    state.pending.link,
    state.desktop.publicKey,
    state.phone,
    account,
  );
}

async function request() {
  let pending;
  let details;
  transaction((state) => {
    const { desktop, phone } = requirePaired(state);
    if (state.pending)
      throw new UsageError("Verify or cancel the current request first.");
    pending = protocol.createRequest(desktop, phone, randomBytes, account);
    details = inspect({ ...state, pending });
    return { desktop, phone, pending };
  });
  await display(pending.link, details.code);
  console.log("Example vault · Signer · Read once (simulated)");
  console.log("Reply before", new Date(details.expiresAt * 1000).toISOString());
  console.log(
    "Run verify to consume the reply or cancel to close this request.",
  );
}

async function verify() {
  await readLines(async (read) => {
    const reply = await read("Paste the encrypted demo reply.");
    transaction((state) => {
      const { desktop, phone, pending } = requirePaired(state);
      inspect(state);
      protocol.verifyReply(pending, reply, desktop.publicKey, phone, account);
      inspect(state); // recheck the deadline before consumption
      return { desktop, phone };
    });
    console.log("Demo approval verified and consumed. No access granted.");
  });
}

async function vaultRequest() {
  console.log("Request details are readable. Use non-sensitive labels only.");
  await readLines(async (read) => {
    const agent = await read("Agent name");
    const vault = await read("Vault name");
    const minutes = await read("Viewer duration in minutes (60–4320)");
    if (
      !/^[1-9]\d{1,3}$/.test(minutes) ||
      Number(minutes) < 60 ||
      Number(minutes) > 4320
    )
      throw new UsageError("Choose a whole number of minutes from 60 to 4320.");
    const purpose = await read("Purpose");
    const scope = {
      agent,
      vault,
      purpose,
      durationMinutes: Number(minutes),
      role: "viewer",
    };
    let link, details;
    transaction((state) => {
      if (state?.pending)
        throw new UsageError("Verify or cancel the current request first.");
      if (once || !state) {
        link = protocol.createOnceRequest(randomBytes, scope, account, remote);
        details = protocol.inspectOnceRequest(link, account);
        // A one-off profile stores only the public challenge until consumption.
        // An explicit --once must never replace a pre-existing pairing.
        return { ...state, pending: { link, mode: "once" } };
      }
      const { desktop, phone } = requirePaired(state);
      link = protocol.createVaultRequest(
        desktop,
        phone,
        randomBytes,
        scope,
        account,
      );
      details = protocol.inspectVaultRequest(
        link,
        desktop.publicKey,
        phone,
        account,
      );
      return { desktop, phone, pending: { link } };
    });
    let displayed = false;
    async function show() {
      if (details.desktop)
        console.log(
          "One-off request. Agent and phone identities are unverified. Compare the code independently.",
        );
      await display(link, details.code);
      displayed = true;
      console.log("Viewer only ·", agent, "·", vault, "·", minutes, "minutes");
      console.log("Purpose:", purpose);
      console.log(
        "Reply before",
        new Date(details.expiresAt * 1000).toISOString(),
      );
    }
    if (!remote) {
      await show();
      console.log(
        "Use vault-verify or cancel. Consent alone grants no access.",
      );
      return;
    }
    console.log(
      "Waiting via ntfy.sh. Anyone with the link can answer. No access will be granted.",
    );
    let decision;
    try {
      const { waitForDecision } = require("./remote");
      decision = await waitForDecision(link, account, show);
    } catch {
      throw new UsageError(
        displayed
          ? "Remote return unavailable or expired. No consent confirmed. Use vault-verify with the phone fingerprint before expiry or cancel the request."
          : "Remote return unavailable. Run cancel, then retry vault-request --once for an offline decision.",
      );
    }
    transaction((state) => {
      if (state?.pending?.mode !== "once" || state.pending.link !== link)
        throw new UsageError("Request cancelled or already consumed.");
      protocol.inspectOnceRequest(link, account);
      return clearPending(state);
    });
    console.log(
      "Remote response:",
      decision,
      "· Unverified phone identity. No access granted.",
    );
    if (decision === "decline") process.exitCode = 2;
  });
}

function clearPending(state) {
  if (state?.pending?.mode === "once" && !state.desktop && !state.phone)
    return null;
  const { desktop, phone } = requirePaired(state);
  return { desktop, phone };
}

async function vaultVerify() {
  await readLines(async (read) => {
    const receipt = await read("Paste the signed decision receipt.");
    // Ask before taking the profile lock. The pending state determines which
    // verification rules apply, even if a different kind of receipt is pasted.
    const fingerprint = receipt.startsWith("passie:once-decision/v1.")
      ? await read(
          "Enter the one-off fingerprint from the phone screen, independently of the receipt.",
        )
      : undefined;
    let decision;
    transaction((state) => {
      if (!state?.pending) throw new UsageError("No pending request.");
      const { link, mode } = state.pending;
      if (mode === "once") {
        decision = protocol.verifyOnceReceipt(
          link,
          receipt,
          fingerprint,
          account,
        );
        protocol.inspectOnceRequest(link, account);
      } else {
        const { desktop, phone } = requirePaired(state);
        decision = protocol.verifyVaultReceipt(
          link,
          receipt,
          desktop.publicKey,
          phone,
          account,
        );
        protocol.inspectVaultRequest(link, desktop.publicKey, phone, account);
      }
      return clearPending(state);
    });
    if (decision === "decline") {
      console.log("Verified decline. No access granted.");
      process.exitCode = 2;
    } else {
      console.log("Verified consent only. No access granted.");
    }
  });
}

async function main() {
  if (
    ![0, 2].includes(options.length) ||
    (flag !== undefined && !["--account", "--profile"].includes(flag)) ||
    !protocol.isProfileId(account)
  )
    throw new UsageError(usage);
  console.log(remote ? "Passie · Remote ·" : "Passie · Offline ·", account);
  switch (command) {
    case "pair":
      return pair();
    case "request":
      return request();
    case "verify":
      return verify();
    case "vault-request":
      return vaultRequest();
    case "vault-verify":
      return vaultVerify();
    case "cancel":
      transaction(clearPending);
      console.log("No pending request remains.");
      break;
    case "forget":
      transaction(() => null);
      console.log(
        "Local pairing and request removed. Forget this pairing on the phone too.",
      );
      break;
    default:
      throw new UsageError(usage);
  }
}

main().catch((error) => {
  // Suppress payloads, malformed input, paths and stack traces.
  console.error(
    error instanceof UsageError
      ? error.message
      : "Passie could not complete this step. Check the profile, reply, deadline and state directory.",
  );
  process.exitCode = 1;
});
