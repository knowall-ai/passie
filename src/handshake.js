// Synthetic proof only. The demo co-locates both actors for offline testing.
import {
  generateKeyPair,
  exportJWK,
  importJWK,
  SignJWT,
  jwtVerify,
  CompactEncrypt,
  compactDecrypt,
} from "jose";
const REQUEST = "passie:request/",
  REPLY = "passie:reply/";
const scope = "demo:example:signer:read";
const signed = (payload, key, audience, id, expires) =>
  new SignJWT(payload)
    .setProtectedHeader({ alg: "ES256", typ: "JWT" })
    .setIssuedAt()
    .setAudience(audience)
    .setJti(id)
    .setExpirationTime(expires)
    .sign(key);
const verify = async (token, key, audience) =>
  (
    await jwtVerify(token, key, {
      algorithms: ["ES256"],
      audience,
      requiredClaims: ["exp", "iat", "jti"],
      maxTokenAge: "5m",
    })
  ).payload;
const now = () => Math.floor(Date.now() / 1000);
function body(value, prefix) {
  if (!value.startsWith(prefix) || value.length > 4096)
    throw Error("Invalid link");
  return value.slice(prefix.length);
}
export async function demoPair() {
  const phone = await generateKeyPair("ES256"),
    desk = await generateKeyPair("ES256");
  return {
    async request() {
      const id = crypto.randomUUID(),
        expires = now() + 300;
      let receiver = await generateKeyPair("ECDH-ES", { crv: "P-256" });
      const link =
        REQUEST +
        (await signed(
          { scope, recipient: await exportJWK(receiver.publicKey) },
          desk.privateKey,
          "demo-phone",
          id,
          expires,
        ));
      return {
        link,
        cancel() {
          receiver = null;
        },
        async consume(reply) {
          if (!receiver) throw Error("Request closed");
          const { plaintext } = await compactDecrypt(
            body(reply, REPLY),
            receiver.privateKey,
            {
              keyManagementAlgorithms: ["ECDH-ES"],
              contentEncryptionAlgorithms: ["A256GCM"],
            },
          );
          const result = await verify(
            new TextDecoder().decode(plaintext),
            phone.publicKey,
            "demo-workstation",
          );
          if (
            !receiver ||
            result.jti !== id ||
            result.scope !== scope ||
            result.exp !== expires ||
            expires <= now() ||
            result.token !== "FAKE-DEMO-ONLY"
          )
            throw Error("Rejected");
          receiver = null;
          return true;
        },
      };
    },
    async approve(link) {
      const req = await verify(
        body(link, REQUEST),
        desk.publicKey,
        "demo-phone",
      );
      if (
        req.scope !== scope ||
        req.exp > now() + 300 ||
        req.recipient.crv !== "P-256"
      )
        throw Error("Unexpected request");
      const answer = await signed(
        { scope, token: "FAKE-DEMO-ONLY" },
        phone.privateKey,
        "demo-workstation",
        req.jti,
        req.exp,
      );
      return (
        REPLY +
        (await new CompactEncrypt(new TextEncoder().encode(answer))
          .setProtectedHeader({ alg: "ECDH-ES", enc: "A256GCM" })
          .encrypt(await importJWK(req.recipient, "ECDH-ES")))
      );
    },
  };
}
