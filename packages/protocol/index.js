// Separate formats for demo, consent and one-job token delivery. No token issuance.
// Each signed message has a distinct prefix and a fixed number of ASCII fields.
const nacl = require("tweetnacl");
const base64 = require("base64-js");

const name = "Demo workstation";
const scope = "demo:example:signer:read";
const lifetime = 300;
const pairPrefix = "passie:pair/v1.";
const phonePrefix = "passie:paired/v1.";
const requestPrefix = "passie:request/v1.";
const replyPrefix = "passie:reply/v1.";
const vaultPrefix = "passie:vault/v1.";
const decisionPrefix = "passie:decision/v1.";
const oncePrefix = "passie:once/v1.";
const remotePrefix = "passie:once/v2.";
const onceDecisionPrefix = "passie:once-decision/v1.";
const now = () => Math.floor(Date.now() / 1000);

function check(ok) {
  if (!ok) throw Error("Invalid, expired or untrusted Passie message");
}

function encode(bytes) {
  return base64
    .fromByteArray(bytes)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function decode(input, length) {
  check(
    typeof input === "string" && input.length === Math.ceil((length * 4) / 3),
  );
  const padded = input
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(length / 3) * 4, "=");
  const bytes = base64.toByteArray(padded);
  check(bytes.length === length && encode(bytes) === input);
  return bytes;
}

function ascii(value) {
  check(!/[^\x21-\x7e]/.test(value));
  return Uint8Array.from(value, (c) => c.charCodeAt(0));
}

function fields(value, prefix, count) {
  check(
    typeof value === "string" &&
      value.length <= 1024 &&
      value.startsWith(prefix),
  );
  const parts = value.slice(prefix.length).split(".");
  check(parts.length === count);
  return parts;
}

// Identifiers appear in the signed wire format, command examples and storage keys.
// Only accept the same canonical spelling everywhere, before any storage access.
function isProfileId(value) {
  return typeof value === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(value);
}

function profile(account) {
  check(isProfileId(account));
  return account;
}

function generateIdentity(randomBytes) {
  const key = nacl.sign.keyPair.fromSeed(randomBytes(32));
  return { publicKey: encode(key.publicKey), secretKey: encode(key.secretKey) };
}

function checkShape(value, field) {
  check(
    value && typeof value === "object" &&
    Reflect.ownKeys(value).length === 2 &&
    Object.hasOwn(value, field) && Object.hasOwn(value, "secretKey"),
  );
}

function sign(message, identity) {
  checkShape(identity, "publicKey");
  const secret = decode(identity.secretKey, 64);
  check(
    encode(nacl.sign.keyPair.fromSeed(secret.subarray(0, 32)).publicKey) ===
      identity.publicKey,
  );
  check(encode(secret.subarray(32)) === identity.publicKey);
  return nacl.sign.detached(ascii(message), secret);
}

function signedLink(message, identity) {
  return message + "." + encode(sign(message, identity));
}

function verifyLink(link, signature, key) {
  const message = link.slice(0, link.lastIndexOf("."));
  check(
    nacl.sign.detached.verify(
      ascii(message),
      decode(signature, 64),
      decode(key, 32),
    ),
  );
}

function code(bytes) {
  return Array.from(nacl.hash(bytes).slice(0, 8), (b) =>
    b.toString(16).padStart(2, "0"),
  )
    .join("")
    .match(/.{4}/g)
    .join(" ")
    .toUpperCase();
}

function fingerprint(publicKey) {
  return code(decode(publicKey, 32));
}

// Self-signing demonstrates possession only. Both users must compare the
// fingerprints over a trusted channel before pinning their respective peers.
function pairingLink(desktop, account = "personal") {
  return signedLink(
    pairPrefix + profile(account) + "." + desktop.publicKey,
    desktop,
  );
}

function parsePairing(link) {
  const [account, publicKey, signature] = fields(link, pairPrefix, 3);
  verifyLink(link, signature, publicKey);
  return {
    name,
    account: profile(account),
    publicKey,
    code: fingerprint(publicKey),
  };
}

function pairingResponse(link, phone, account = "personal") {
  const desktop = parsePairing(link);
  check(desktop.account === account && desktop.publicKey !== phone.publicKey);
  return signedLink(
    phonePrefix + [account, desktop.publicKey, phone.publicKey].join("."),
    phone,
  );
}

function verifyPairing(link, response, account = "personal") {
  const desktop = parsePairing(link);
  const [claimed, receiver, phone, signature] = fields(
    response,
    phonePrefix,
    4,
  );
  check(
    claimed === account &&
      desktop.account === account &&
      receiver === desktop.publicKey &&
      phone !== receiver,
  );
  verifyLink(response, signature, phone);
  return phone;
}

function createRequest(desktop, phone, randomBytes, account = "personal") {
  decode(phone, 32);
  check(phone !== desktop.publicKey);
  const box = nacl.box.keyPair.fromSecretKey(randomBytes(32));
  const message =
    requestPrefix +
    [
      profile(account),
      desktop.publicKey,
      phone,
      scope,
      encode(randomBytes(16)),
      now() + lifetime,
      encode(box.publicKey),
    ].join(".");
  return {
    link: signedLink(message, desktop),
    secretKey: encode(box.secretKey),
  };
}

function readRequest(link, desktop, phone, account) {
  const [claimed, sender, receiver, operation, id, deadline, recipient, sig] =
    fields(link, requestPrefix, 8);
  check(
    profile(account) === claimed &&
      sender === desktop &&
      receiver === phone &&
      phone !== desktop,
  );
  check(operation === scope && /^\d{10}$/.test(deadline));
  const expiresAt = Number(deadline);
  const time = now();
  check(expiresAt > time && expiresAt <= time + lifetime);
  decode(receiver, 32);
  decode(id, 16);
  verifyLink(link, sig, sender);
  return {
    request: { account, id, expiresAt, name, scope, code: code(ascii(link)) },
    recipient: decode(recipient, 32),
  };
}

function inspectRequest(link, desktop, phone, account = "personal") {
  return readRequest(link, desktop, phone, account).request;
}

// The signed plaintext commits to the entire original request, including
// the one-time response key. The receiver reconstructs the sole allowed value.
function approval(link) {
  return "passie:approved/v1.FAKE-DEMO-ONLY." + encode(nacl.hash(ascii(link)));
}

function approveRequest(
  link,
  desktop,
  phone,
  randomBytes,
  account = "personal",
) {
  const { recipient } = readRequest(link, desktop, phone.publicKey, account);
  const sender = nacl.box.keyPair.fromSecretKey(randomBytes(32));
  const nonce = randomBytes(nacl.box.nonceLength);
  const message = approval(link);
  const body = new Uint8Array(nacl.sign.signatureLength + message.length);
  body.set(sign(message, phone));
  body.set(ascii(message), nacl.sign.signatureLength);
  const box = nacl.box(body, nonce, recipient, sender.secretKey);
  return replyPrefix + [sender.publicKey, nonce, box].map(encode).join(".");
}

function verifyReply(pending, reply, desktop, phone, account = "personal") {
  checkShape(pending, "link");
  const { recipient } = readRequest(pending.link, desktop, phone, account);
  const receiver = nacl.box.keyPair.fromSecretKey(
    decode(pending.secretKey, 32),
  );
  check(nacl.verify(recipient, receiver.publicKey));
  const [sender, nonce, cipher] = fields(reply, replyPrefix, 3);
  const expected = ascii(approval(pending.link));
  const box = decode(
    cipher,
    nacl.box.overheadLength + nacl.sign.signatureLength + expected.length,
  );
  const body = nacl.box.open(
    box,
    decode(nonce, nacl.box.nonceLength),
    decode(sender, 32),
    receiver.secretKey,
  );
  check(
    body && nacl.verify(body.subarray(nacl.sign.signatureLength), expected),
  );
  check(
    nacl.sign.detached.verify(
      expected,
      body.subarray(0, nacl.sign.signatureLength),
      decode(phone, 32),
    ),
  );
  return true;
}

// A decision is bound to a signed request. Neither message authorises a
// provider action. Metadata is readable. Keep these distinct from demo links.
function validateScope(scope) {
  const keys = ["agent", "vault", "purpose", "durationMinutes", "role"];
  check(scope && typeof scope === "object" &&
    Reflect.ownKeys(scope).length === keys.length &&
    keys.every(key => Object.hasOwn(scope, key)));
  const { agent, vault, role, durationMinutes, purpose } = scope;
  check(role === "viewer" && Number.isInteger(durationMinutes) &&
    durationMinutes >= 60 && durationMinutes <= 4320);
  for (const value of [agent, vault, purpose]) {
    check(typeof value === "string" && !/[a-zA-Z0-9_-]{40,}/.test(value));
  }
  for (const label of [agent, vault]) {
    check(typeof label === "string" && label.trim() === label &&
      /^[a-zA-Z0-9][a-zA-Z0-9_. -]{0,79}$/.test(label));
  }
  check(typeof purpose === "string" && purpose.trim() === purpose &&
    /^[a-zA-Z0-9][a-zA-Z0-9 _.,'()!?/-]{0,139}$/.test(purpose));
}

function encodeLabel(text) {
  return encode(Uint8Array.from(text, c => c.charCodeAt(0)));
}

function decodeLabel(text) {
  return String.fromCharCode(...decode(text, Math.floor(text.length * 3 / 4)));
}

// Share scope validation and deadline checks while keeping the paired v1 wire
// format unchanged. A one-off link has its own prefix and no destination key.
function vaultFields(randomBytes, scope) {
  validateScope(scope);
  return [
    encode(randomBytes(16)), now() + lifetime, scope.role, scope.durationMinutes,
    encodeLabel(scope.agent), encodeLabel(scope.vault), encodeLabel(scope.purpose),
  ];
}

function createVaultRequest(desktop, phone, randomBytes, scope, account = "personal") {
  decode(phone, 32);
  check(phone !== desktop.publicKey);
  const message = vaultPrefix + [
    profile(account), desktop.publicKey, phone, ...vaultFields(randomBytes, scope),
  ].join(".");
  return signedLink(message, desktop);
}

function inspectVaultRequest(link, desktop, phone, account = "personal") {
  const [claimed, sender, receiver, ...rest] = fields(link, vaultPrefix, 11);
  check(profile(account) === claimed && desktop === sender &&
    phone === receiver && sender !== receiver);
  decode(receiver, 32);
  return inspectVaultFields(link, sender, account, rest);
}

function inspectVaultFields(link, sender, account, rest) {
  const [id, deadline, role, minutes, agent, vault, purpose, signature] = rest;
  decode(id, 16);
  verifyLink(link, signature, sender);
  check(/^\d{10}$/.test(deadline) && /^[1-9]\d{1,3}$/.test(minutes));
  const expiresAt = Number(deadline);
  const time = now();
  check(expiresAt > time && expiresAt <= time + lifetime);
  const scope = {
    agent: decodeLabel(agent), vault: decodeLabel(vault), purpose: decodeLabel(purpose),
    durationMinutes: Number(minutes), role,
  };
  validateScope(scope);
  return { ...scope, account, id, expiresAt, code: code(ascii(link)) };
}

function decisionMessage(link, decision) {
  check(decision === "approve" || decision === "decline");
  return decisionPrefix + decision + "." + encode(nacl.hash(ascii(link)));
}

function decideVaultRequest(link, desktop, phone, decision, account = "personal") {
  inspectVaultRequest(link, desktop, phone.publicKey, account);
  return signedLink(decisionMessage(link, decision), phone);
}

function verifyVaultReceipt(link, receipt, desktop, phone, account = "personal") {
  inspectVaultRequest(link, desktop, phone, account);
  const [decision, , signature] = fields(receipt, decisionPrefix, 3);
  check(receipt === decisionMessage(link, decision) + "." + signature);
  verifyLink(receipt, signature, phone);
  return decision;
}

// No identity is pinned or reused. Self-signatures establish possession only.
// Compare the request code and return fingerprint over an independent channel.
function createOnceRequest(
  randomBytes,
  scope,
  account = "personal",
  remote = false,
) {
  check(typeof remote === "boolean");
  const desktop = generateIdentity(randomBytes);
  const message =
    (remote ? remotePrefix : oncePrefix) +
    [
      profile(account),
      desktop.publicKey,
      ...vaultFields(randomBytes, scope),
    ].join(".");
  return signedLink(message, desktop);
}

function inspectOnceRequest(link, account = "personal") {
  const remote = typeof link === "string" && link.startsWith(remotePrefix);
  const [claimed, desktop, ...rest] = fields(
    link,
    remote ? remotePrefix : oncePrefix,
    10,
  );
  check(profile(account) === claimed);
  return {
    ...inspectVaultFields(link, desktop, account, rest),
    desktop,
    remote,
  };
}

function decideOnceRequest(link, phone, decision, account = "personal") {
  const { desktop } = inspectOnceRequest(link, account);
  check(phone.publicKey !== desktop);
  check(decision === "approve" || decision === "decline");
  const digest = encode(nacl.hash(ascii(link)));
  return signedLink(
    onceDecisionPrefix + [decision, phone.publicKey, digest].join("."),
    phone,
  );
}

function inspectOnceReceipt(receipt) {
  const [decision, phone, digest, signature] = fields(
    receipt,
    onceDecisionPrefix,
    4,
  );
  check(decision === "approve" || decision === "decline");
  decode(digest, 64);
  verifyLink(receipt, signature, phone);
  return { decision, phone, digest };
}

function matchOnceReceipt(link, receipt, account) {
  const { desktop, remote } = inspectOnceRequest(link, account);
  const { decision, phone, digest } = inspectOnceReceipt(receipt);
  check(phone !== desktop && digest === encode(nacl.hash(ascii(link))));
  return { decision, phone, remote };
}

// Only a signed v2 request opts into an unidentified remote response.
function readRemoteDecision(link, receipt, account = "personal") {
  const { decision, remote } = matchOnceReceipt(link, receipt, account);
  check(remote);
  return decision;
}

function verifyOnceReceipt(
  link,
  receipt,
  phoneFingerprint,
  account = "personal",
) {
  const { decision, phone } = matchOnceReceipt(link, receipt, account);
  check(
    typeof phoneFingerprint === "string" &&
      /^(?:[a-f0-9]{4} ?){3}[a-f0-9]{4}$/i.test(phoneFingerprint) &&
      phoneFingerprint.toUpperCase().replaceAll(" ", "") ===
        fingerprint(phone).replaceAll(" ", ""),
  );
  return decision;
}

// A separate request version for releasing one already-issued agent credential.
// The signed request is public. Never use link-derived keys for this channel.
const grantPrefix = "passie:grant/v1.";
function createGrant(randomBytes, scope, account = "personal") {
  check(scope.durationMinutes === 60);
  const sender = generateIdentity(randomBytes);
  const receiver = nacl.box.keyPair.fromSecretKey(randomBytes(32));
  // Bind the 128-bit terminal challenge to this one-time requester. A
  // forwarded public link cannot supply the challenge or change the key.
  const challenge = encode(randomBytes(16));
  const scoped = vaultFields(randomBytes, scope);
  scoped[0] = grantId(challenge, sender.publicKey);
  const message = grantPrefix + [
    profile(account), sender.publicKey, encode(receiver.publicKey),
    ...scoped,
  ].join(".");
  return { link: signedLink(message, sender), secret: receiver.secretKey, challenge };
}

function inspectGrant(link, account) {
  const [claimed, sender, key, ...rest] = fields(link, grantPrefix, 11);
  check(claimed === profile(account));
  const request = inspectVaultFields(link, sender, account, rest);
  check(request.durationMinutes === 60);
  decode(key, 32);
  return { ...request, sender, key, topic: encode(nacl.hash(ascii(link)).slice(0, 32)) };
}

function grantId(challenge, sender) {
  return encode(nacl.hash(ascii("passie:grant/code." + sender + "." + challenge)).slice(0, 16));
}

function matchesGrantCode(request, challenge) {
  return typeof challenge === "string" && /^[A-Za-z0-9_-]{22}$/.test(challenge) &&
    grantId(challenge, request.sender) === request.id;
}

function validAgentToken(token) {
  return typeof token === "string" && token.length <= 1800 && /^pst_[A-Za-z0-9+_=\/-]{10,}::[A-Za-z0-9+_=\/-]{10,}$/.test(token);
}

// Only encrypt to a request whose private code the operator entered
// independently. The phone's ephemeral sender key is not an identity.
function sealGrant(link, account, code, token, randomBytes) {
  const request = inspectGrant(link, account);
  check(matchesGrantCode(request, code) && (token === null || validAgentToken(token)));
  return boxReply(request, code, token ?? "", randomBytes);
}

function boxReply(request, code, payload, randomBytes) {
  const sender = nacl.box.keyPair.fromSecretKey(randomBytes(32));
  const nonce = randomBytes(nacl.box.nonceLength);
  const plain = ascii(request.topic + "." + code + "." + payload);
  try {
    const receiver = decode(request.key, 32);
    check(nacl.scalarMult(sender.secretKey, receiver).some(byte => byte !== 0));
    const boxed = nacl.box(plain, nonce, receiver, sender.secretKey);
    return [sender.publicKey, nonce, boxed].map(encode).join(".");
  } finally {
    sender.secretKey.fill(0);
    plain.fill(0);
  }
}

// The waiting process owns the only private key. Consume it after one result,
// even on denial, and discard it on timeout. Still verify access with Proton.
function openGrant(pending, account, response) {
  return consumeReply(pending, inspectGrant(pending.link, account), response, bytes => {
    const token = String.fromCharCode(...bytes);
    check(!token || validAgentToken(token));
    return token || null;
  });
}

function consumeReply(pending, { topic, key }, response, parse) {
  check(typeof response === "string" && response.length <= 3000);
  check(encode(nacl.box.keyPair.fromSecretKey(pending.secret).publicKey) === key);
  const fields = response.split(".");
  check(fields.length === 3);
  const [sender, nonce, body] = fields;
  const plain = nacl.box.open(
    decode(body, Math.floor(body.length * 3 / 4)),
    decode(nonce, nacl.box.nonceLength), decode(sender, 32), pending.secret,
  );
  check(plain);
  try {
    const prefix = ascii(topic + "." + pending.challenge + ".");
    check(plain.length >= prefix.length && nacl.verify(prefix, plain.subarray(0, prefix.length)));
    const result = parse(plain.subarray(prefix.length));
    pending.secret.fill(0);
    return result;
  } finally {
    plain.fill(0);
  }
}

// A discovery link requests a single metadata snapshot. No credential role,
// executable, share ID, or token can be carried in this response format.
const discoveryPrefix = "passie:discover/v1.";
function validateDiscovery({ agent, purpose, mode, terms }) {
  validateScope({ agent, purpose, vault: "Discovery", role: "viewer", durationMinutes: 60 });
  check(["vaults", "labels", "usernames"].includes(mode));
  check(Array.isArray(terms) && terms.length <= 5);
  for (let i = 0; i < terms.length; i++) {
    check(Object.hasOwn(terms, i));
    const t = terms[i];
    check(typeof t === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_. -]{0,31}$/.test(t) && t.trim() === t);
  }
}
function createDiscovery(random, scope, account = "personal") {
  validateDiscovery(scope);
  check(Reflect.ownKeys(scope).length === 4 &&
    ["agent", "purpose", "mode", "terms"].every(key => Object.hasOwn(scope, key)));
  const sender = generateIdentity(random);
  const receiver = nacl.box.keyPair.fromSecretKey(random(32));
  const challenge = encode(random(16));
  const message = discoveryPrefix + [
    profile(account), sender.publicKey, encode(receiver.publicKey),
    grantId(challenge, sender.publicKey), now() + lifetime, scope.mode,
    encodeLabel(scope.agent), encodeLabel(scope.purpose), encodeLabel(scope.terms.join("|")),
  ].join(".");
  return { link: signedLink(message, sender), secret: receiver.secretKey, challenge };
}
function inspectDiscovery(link, account) {
  const [claimed, sender, key, id, until, mode, agent, purpose, query, signature] =
    fields(link, discoveryPrefix, 10);
  check(claimed === profile(account));
  verifyLink(link, signature, sender);
  decode(key, 32);
  decode(id, 16);
  const expiresAt = Number(until);
  const time = now();
  check(/^\d{10}$/.test(until) && expiresAt > time && expiresAt <= time + lifetime);
  const scope = { mode, agent: decodeLabel(agent), purpose: decodeLabel(purpose),
    terms: query ? decodeLabel(query).split("|") : [] };
  validateDiscovery(scope);
  return { ...scope, account, sender, key, id, expiresAt, topic: encode(nacl.hash(ascii(link)).slice(0, 32)) };
}

function rejectDiscovery(link, account, challenge, random) {
  const request = inspectDiscovery(link, account);
  check(matchesGrantCode(request, challenge));
  return boxReply(request, challenge, "", random);
}

// CLI only. Never interpret a listing as evidence of identity or authorisation.
function openDiscovery(pending, account, response) {
  const request = inspectDiscovery(pending.link, account);
  return consumeReply(pending, request, response, bytes => {
    if (!bytes.length) return null;
    check(bytes.length <= 2000);
    const rows = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    check(Array.isArray(rows) && rows.length > 0 && rows.length <= 25);
    const encoder = new TextEncoder();
    const fold = text => text.replace(/[A-Z]/g, c => c.toLowerCase());
    const terms = request.terms.map(fold);
    for (const row of rows) {
      check(row && typeof row === "object" && !Array.isArray(row));
      const allowed = ["vault"];
      if (request.mode !== "vaults") allowed.push("label");
      if (request.mode === "usernames" && Object.hasOwn(row,"username")) allowed.push("username");
      check(Object.keys(row).length === allowed.length && allowed.every(k =>
        Object.hasOwn(row,k) && typeof row[k] === "string" && row[k].trim().length &&
        encoder.encode(row[k]).length <= 180 && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(row[k])));
      // Match the native picker's ASCII-only case folding. Usernames and
      // vault names cannot make an unrelated login title match the request.
      const target = request.mode === "vaults" ? row.vault : row.label;
      const lowered = fold(target);
      check(!terms.length || terms.some(t => lowered.includes(t)));
    }
    return rows;
  });
}

module.exports = {
  createDiscovery, inspectDiscovery, rejectDiscovery, openDiscovery,
  createGrant, inspectGrant, matchesGrantCode, validAgentToken, sealGrant, openGrant,
  isProfileId,
  scope,
  lifetime,
  generateIdentity,
  fingerprint,
  pairingLink,
  parsePairing,
  pairingResponse,
  verifyPairing,
  createRequest,
  inspectRequest,
  approveRequest,
  verifyReply,
  createVaultRequest,
  inspectVaultRequest,
  decideVaultRequest,
  verifyVaultReceipt,
  createOnceRequest,
  inspectOnceRequest,
  decideOnceRequest,
  readRemoteDecision,
  verifyOnceReceipt,
};
