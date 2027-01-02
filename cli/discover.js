// Only approved metadata goes to stdout. Keep the challenge on a trusted TTY.
const { randomBytes } = require("node:crypto");
const {
  createDiscovery,
  inspectDiscovery,
  openDiscovery,
} = require("@passie/protocol");
const { waitForEnvelope } = require("./remote");
const qr = require("qrcode");

async function discover(account, scope, show, wait = waitForEnvelope) {
  const pending = createDiscovery(randomBytes, scope, account);
  try {
    const { topic, expiresAt } = inspectDiscovery(pending.link, account);
    return await wait(
      topic,
      expiresAt,
      () => show(pending.link, pending.challenge),
      (response) => openDiscovery(pending, account, response),
    );
  } finally {
    pending.secret.fill(0);
  }
}
async function main() {
  const [profile, agent, mode, purpose, ...terms] = process.argv.slice(2);
  if (!process.stderr.isTTY || !purpose) throw Error();
  const rows = await discover(
    profile,
    { agent, mode, purpose, terms },
    async (link, code) => {
      console.error(await qr.toString(link, { type: "terminal", small: true }));
      console.error(link);
      console.error("Private terminal code. Keep out of chat:", code);
      console.error(
        "Waiting for a one-time selection via ntfy.sh. No vault access requested.",
      );
    },
  );
  if (rows === null) {
    console.error("Discovery declined.");
    return 2;
  }
  console.log(JSON.stringify({ type: "passie.discovery", rows }));
  return 0;
}
if (require.main === module)
  main().then(
    (status) => {
      process.exitCode = status;
    },
    () => {
      console.error(
        "Discovery unavailable or expired. Use a private terminal: node discover.js PROFILE AGENT vaults|labels|usernames PURPOSE [TERM ...]",
      );
      process.exitCode = 1;
    },
  );
module.exports = { discover };
