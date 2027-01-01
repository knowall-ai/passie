const fs = require("node:fs");
const { dirname, isAbsolute, join } = require("node:path");
const { isIPv4 } = require("node:net");
const { X509Certificate } = require("node:crypto");
const { once } = require("node:events");
const qr = require("qrcode");
const {
  issuer,
  journal,
  proton,
  randomKey,
  expiryLookup,
} = require("./issuer");
const { serve, pairingWindow } = require("./http");

function privateFile(path) {
  const stat = fs.lstatSync(path);
  if (!stat.isFile() || stat.uid !== process.getuid() || stat.mode & 0o077)
    throw Error();
  return fs.readFileSync(path);
}

function validate(c) {
  const keys = [
    "agent",
    "vault",
    "shareId",
    "durationSeconds",
    "passCli",
    "bind",
    "origin",
    "cert",
    "key",
  ];
  if (
    Object.keys(c).length !== keys.length ||
    keys.some((key) => key !== "durationSeconds" && typeof c[key] !== "string")
  )
    throw Error();
  if (
    ![c.passCli, c.cert, c.key].every((path) => isAbsolute(path)) ||
    ![c.agent, c.vault].every((label) =>
      /^[a-zA-Z0-9][a-zA-Z0-9_. -]{0,79}$/.test(label),
    ) ||
    !/^[A-Za-z0-9_+=/][A-Za-z0-9_+=/-]{0,511}$/.test(c.shareId) ||
    !Number.isInteger(c.durationSeconds) ||
    c.durationSeconds < 60 ||
    c.durationSeconds > 900
  )
    throw Error();

  // Bind a single IPv4 address on loopback, a private LAN or a CGNAT overlay.
  const [a, b] = c.bind.split(".").map(Number);
  if (
    !isIPv4(c.bind) ||
    !(
      a === 127 ||
      a === 10 ||
      (a === 192 && b === 168) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 100 && b >= 64 && b <= 127)
    )
  )
    throw Error();
  const url = new URL(c.origin);
  if (
    url.protocol !== "https:" ||
    url.origin !== c.origin ||
    url.port === "0" ||
    url.hostname.length > 253
  )
    throw Error();
  if (
    !isIPv4(url.hostname) &&
    (!/^[a-z]/.test(url.hostname.split(".").at(-1)) ||
      url.hostname
        .split(".")
        .some((part) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)))
  )
    throw Error();
  return { ...c, port: Number(url.port || 443), hostname: url.hostname };
}

function load(path) {
  if (
    !process.getuid ||
    !isAbsolute(path) ||
    process.env.PROTON_PASS_PERSONAL_ACCESS_TOKEN
  )
    throw Error();
  const dir = fs.lstatSync(dirname(path));
  if (!dir.isDirectory() || dir.uid !== process.getuid() || dir.mode & 0o077)
    throw Error();
  const config = validate(JSON.parse(privateFile(path)));
  fs.accessSync(config.passCli, fs.constants.X_OK);
  return config;
}

function loadTls(config) {
  // Require a DNS origin for the phone. Apply this after recovery so an old
  // IP-based configuration can still revoke outstanding grants.
  const host = config.hostname;
  const suffix = host.split(".").at(-1);
  if (
    !host.includes(".") ||
    (!/^[a-z]{2,63}$/.test(suffix) && !suffix.startsWith("xn--")) ||
    /^(local|localhost|internal|lan|home|arpa|onion|invalid|test|example)$/.test(
      suffix,
    )
  )
    throw Error();
  const tls = {
    cert: fs.readFileSync(config.cert),
    key: privateFile(config.key),
  };
  const certificate = new X509Certificate(tls.cert);
  if (!certificate.checkHost(host, { subject: "never" })) throw Error();
  if (
    Date.now() < Date.parse(certificate.validFrom) ||
    Date.now() >= Date.parse(certificate.validTo)
  )
    throw Error();
  return { ...config, tls };
}

function confirmRevoked(store) {
  // Local operator only, after verifying removal directly in Proton.
  try {
    store.acknowledgeRemoval();
  } finally {
    store.close();
  }
}

// Register before recovery and keep the handlers installed while revoking.
// A repeated Ctrl-C must not restore Node's default process termination.
function watchShutdown(manager, hide, signals = process) {
  let closing = false;
  let started;
  async function close() {
    if (closing) return;
    closing = true;
    hide();
    // If binding is in flight, wait for success or failure before closing.
    // Before listen (or on bind failure) only the issuer needs to stop.
    const server = started && (await started.catch(() => null));
    const stopped = server ? server.shutdown() : manager.stop();
    if (!(await stopped.catch(() => false))) {
      console.error(
        "Shutdown or revocation unconfirmed. Verify access directly in Proton.",
      );
      process.exitCode = 1;
    }
  }
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
    signals.on(signal, close);
  return {
    get closing() {
      return closing;
    },
    listen(server, port, bind) {
      if (closing) return;
      started = once(server, "listening").then(() => server);
      server.listen(port, bind);
      return started;
    },
  };
}

async function main() {
  const acknowledge =
    process.argv.length === 4 && process.argv[3] === "--confirm-revoked";
  if (!process.stdout.isTTY || (process.argv.length !== 3 && !acknowledge)) {
    console.error(
      "Use an unrecorded private terminal and node index.js /absolute/path/to/config.json",
    );
    process.exitCode = 1;
    return;
  }
  process.umask(0o077);
  const path = process.argv[2];
  const config = load(path);
  const store = journal(join(dirname(path), "passie.sqlite"), config);
  if (acknowledge) {
    confirmRevoked(store);
    console.log("Owner confirmation recorded. No provider action performed.");
    return;
  }
  const manager = issuer(
    config,
    store,
    proton(config),
    (message) => console.error(message),
    expiryLookup(config),
  );
  const token = randomKey();
  const target = [
    "Origin: " + config.origin,
    "Agent: " + config.agent,
    "Vault: " +
      config.vault +
      " (viewer, " +
      config.durationSeconds +
      " seconds)",
    "",
  ].join("\n");
  let visible = false;
  function hide() {
    if (visible) process.stdout.write("\x1b[2J\x1b[?1049l");
    visible = false;
  }
  const lifecycle = watchShutdown(manager, hide);
  // A broken or expired TLS setup must not prevent recovery of an existing grant.
  await manager.recover();
  if (lifecycle.closing) return;
  const server = serve(loadTls(config), manager, token, () => {
    hide();
    process.stdout.write(
      "Paired. Check the target on your phone. Stop immediately if unexpected.\n" +
        target,
    );
  });
  process.once("exit", hide);
  await lifecycle.listen(server, config.port, config.bind);
  if (lifecycle.closing) return;
  const payload = Buffer.from(
    JSON.stringify({ origin: config.origin, token }),
  ).toString("base64url");
  const picture = await qr.toString("passie:bridge/v1." + payload, {
    type: "terminal",
    small: true,
  });
  if (lifecycle.closing) return;
  visible = true;
  process.stdout.write(
    "\x1b[?1049h\x1b[2J\x1b[HScan privately in Passie. One use within 60 seconds.\n" +
      target +
      picture,
  );
  setTimeout(() => {
    if (!visible) return;
    hide();
    process.stdout.write(
      "Pairing expired. Stop and restart the bridge to try again.\n",
    );
  }, pairingWindow).unref();
}

if (require.main === module)
  main().catch(() => {
    console.error(
      "Issuer startup failed. Check private config, TLS, active issuer and pending revocations.",
    );
    process.exitCode = 1;
  });

module.exports = { validate, load, loadTls, confirmRevoked, watchShutdown };
