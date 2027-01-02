// Request-only link. The key stays with the dedicated agent and Proton owner.
const { createHmac, hkdfSync, randomBytes } = require("node:crypto");
const { validAgentToken } = require("@passie/protocol");
const { pollItems } = require("./poll-items");

const { itemOptions } = require("./item-options");

function requestItems(options) {
  const { profile, count, purpose, terms, token, expiresAt } = itemOptions(
    options,
    ["profile", "count", "purpose", "terms", "token", "expiresAt"],
  );
  const now = Math.floor(Date.now() / 1000);
  const deadline = Math.min(now + 240, expiresAt);
  function encode(text, limit) {
    if (
      typeof text !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9 -]*$/.test(text) ||
      text.trim() !== text ||
      (limit === 32 && text.length < 3) ||
      text.length > limit
    )
      throw Error();
    return text.replaceAll(" ", "_");
  }
  if (
    !validAgentToken(token) ||
    typeof profile !== "string" ||
    !/^[a-z][a-z0-9-]{0,31}$/.test(profile) ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > 25 ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= now ||
    expiresAt - now > 3600 ||
    !Array.isArray(terms) ||
    !terms.length ||
    terms.length > 5
  )
    throw Error();
  const encodedTerms = [];
  for (let i = 0; i < terms.length; i++) {
    if (!Object.hasOwn(terms, i)) throw Error();
    encodedTerms.push(encode(terms[i], 32));
  }
  const salt = randomBytes(16);
  const body = [
    "passie:items/v1",
    profile,
    salt.toString("hex"),
    deadline,
    expiresAt,
    count,
    encode(purpose, 80),
    encodedTerms.join("~"),
  ].join(".");
  const raw = token.split("::")[1];
  const key = Buffer.from(raw, "base64url");
  try {
    if (key.length !== 32 || key.toString("base64url") !== raw) throw Error();
    const subkey = Buffer.from(
      hkdfSync("sha256", key, salt, "passie:items/v1", 32),
    );
    try {
      const tag = createHmac("sha256", subkey).update(body).digest("hex");
      return { link: body + "." + tag, deadline };
    } finally {
      subkey.fill(0);
    }
  } finally {
    key.fill(0);
  }
}

function decimal(value) {
  if (typeof value !== "string" || !/^[0-9]+$/.test(value)) throw Error();
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw Error();
  return number;
}

async function main() {
  const [profile, n, purpose, ...terms] = process.argv.slice(2);
  const token = process.env.PROTON_PASS_PERSONAL_ACCESS_TOKEN;
  const expiresAt = decimal(process.env.PASSIE_AGENT_EXPIRES_AT);
  const count = decimal(n);
  const { link, deadline } = requestItems({
    profile,
    count,
    purpose,
    terms,
    token,
    expiresAt,
  });
  const abort = new AbortController();
  process.once("SIGINT", () => abort.abort());
  process.once("SIGTERM", () => abort.abort());
  const ids = await pollItems({
    token,
    expiresAt,
    deadline,
    expectedCount: count,
    signal: abort.signal,
    cli: process.env.PASSIE_PASS_CLI,
    async show() {
      const qr = await require("qrcode").toString(link, {
        type: "terminal",
        small: true,
      });
      console.error(
        "Scan privately in Passie. The link includes the search terms and purpose.\n" +
          qr +
          "\n" +
          link,
      );
    },
  });
  console.log(
    "Observed " +
      ids.length +
      " individual Viewer shares. Verify the intended items before use.",
  );
}
if (require.main === module)
  main().catch(() => {
    console.error(
      "Access uncertain. Shares may already be active. Check the agent and revoke unexpected access in Proton Pass.",
    );
    process.exitCode = 1;
  });
module.exports = { decimal, requestItems };
