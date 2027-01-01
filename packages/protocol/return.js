// The random, signed link is a bearer capability for returning one decision.
// Neither the opaque topic nor the encryption key can be used as a Proton grant.
const nacl = require("tweetnacl");
const { fromByteArray, toByteArray } = require("base64-js");
const { inspectOnceRequest, readRemoteDecision } = require("./index.js");

function context(link) {
  if (typeof link !== "string" || link.length > 1024)
    throw Error("Invalid request");
  const account = /^passie:once\/v2\.([a-z][a-z0-9-]{0,31})\./.exec(link)?.[1];
  if (!account || !inspectOnceRequest(link, account).remote)
    throw Error("Not remote");
  return account;
}

const encode = (bytes) =>
  fromByteArray(bytes)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const ascii = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const derive = (link, purpose) =>
  nacl.hash(ascii("passie:return/v1." + purpose + "." + link)).slice(0, 32);

function returnTopic(link) {
  context(link);
  return encode(derive(link, "topic"));
}

function sealReturn(link, receipt, randomBytes) {
  readRemoteDecision(link, receipt, context(link));
  const nonce = randomBytes(nacl.secretbox.nonceLength);
  const body = nacl.secretbox(ascii(receipt), nonce, derive(link, "key"));
  return encode(new Uint8Array([...nonce, ...body]));
}

function openReturn(link, sealed) {
  const account = context(link);
  if (typeof sealed !== "string" || !/^[A-Za-z0-9_-]{64,1024}$/.test(sealed))
    throw Error("Invalid response");
  const bytes = toByteArray(
    sealed
      .replace(/-/g, "+")
      .replace(/_/g, "/")
      .padEnd(Math.ceil(sealed.length / 4) * 4, "="),
  );
  if (encode(bytes) !== sealed) throw Error("Invalid encoding");
  const n = nacl.secretbox.nonceLength;
  const plain = nacl.secretbox.open(
    bytes.slice(n),
    bytes.slice(0, n),
    derive(link, "key"),
  );
  if (!plain) throw Error("Wrong response");
  const receipt = String.fromCharCode(...plain);
  readRemoteDecision(link, receipt, account);
  return receipt;
}
module.exports = { returnTopic, sealReturn, openReturn };
