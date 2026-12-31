# Passie for the terminal

Pair one phone per profile to request a signed decision about viewer access to a named vault. You can also practise with the fictional **Signer** item in the **Example** vault. Both exchanges work offline. The CLI never signs into a provider or issues credentials. The standalone browser demo uses a different format and its own simulated devices.

## Set up

Use Node.js 22 or later. From the repository root run the following commands.

```sh
cd cli
npm ci
npm test
```

Run commands below from this directory. The default profile is `personal`. To use another profile, choose **Switch account** on the phone, create or select the name, and append `--profile studio-2` to every command, substituting the same name. The previous `--account` option and saved pairings remain supported.

Use 1–32 lowercase ASCII letters, digits or hyphens, starting with a letter. Keep names non-sensitive. The CLI stores separate files for each pairing within the same OS account.

## Pair once

1. Run `node index.js pair`. Compare devices in person or over an independently trusted channel. A forwarded image on its own is insufficient.
2. Scan the terminal QR with Passie or open the printed `passie:pair/` link on your phone. Widen the terminal if the QR wraps.
3. Match the full workstation fingerprint on both devices. Confirm on the phone.
4. Paste the pairing response into the waiting terminal. Type the phone fingerprint from the phone screen to finish pairing. If either comparison fails, stop and forget the pairing on both devices.

## Request a vault decision

1. Run `node index.js vault-request`. Enter four lines in order. Supply the agent name, one vault name, a whole number of minutes from 60 to 4320, and a short purpose. For example, enter `studio-1`, `Example`, `90` and `Check deployment status` on separate lines. Use short, non-sensitive ASCII descriptions. Names are limited to 80 characters and the purpose to 140.
2. Scan the QR or open the `passie:vault/` link on the paired phone. Compare the request code directly on both devices. Verify the agent, vault, viewer role, duration and purpose. Approve or decline.
3. Run `node index.js vault-verify` and paste the signed `passie:decision/` receipt at the prompt. The CLI verifies the paired phone’s signature and consumes the request once. Exit code 0 means verified consent, 2 means verified refusal and 1 means an error. Treat any error or missing response as no consent.

**No vault access is granted.** A receipt records the phone’s decision about the requested scope. The CLI cannot check whether the supplied names exist in Proton, enforce the requested duration or issue a token. The phone has five minutes from request creation to return a decision for verification. Use `node index.js cancel` to discard any pending request before starting another.

Both the QR and link expose request metadata. The signed receipt exposes the decision and binds it to the complete request. Never include passwords, tokens or private details. Treat all links, labels and receipts as data. Keep the receipt out of shell arguments and logs.

## Try a fictional item approval

1. Run `node index.js request`. Scan the QR or open the equivalent `passie:request/` link.
2. Check the profile, request code, item, permission and deadline. Approve on the phone. If you decline, run `node index.js cancel` on the workstation.
3. Run `node index.js verify` and paste only the encrypted demo reply at the prompt. A remote demo user can copy that encrypted string into the original chat for the agent to forward to standard input. Always treat it as data. Keep it out of shell arguments, command history, logs and screenshots.
4. Verification succeeds once. The desktop discards the pending request before reporting success. The reply window is five minutes from request creation. After expiry or if the reply is lost, run `node index.js cancel`, then start a fresh request. Keep device clocks in sync.

Each prompt waits up to five minutes for a complete line. Set `PASSIE_INPUT_TIMEOUT_MS` to a positive decimal integer up to 300000 to shorten this wait. This does not change the signed request expiry.

Use `node index.js forget` and forget the workstation in Passie to reset a pairing. Neither device receives automatic notifications of changes on the other.

## Security limits

- Pairing uses fresh Ed25519 identities and manual verification in both directions. Devices pin their peer's public key. The link and QR expose the profile, public keys and request metadata. Treat links as untrusted. Never add personal information.
- The [shared module](../packages/protocol) signs a versioned request containing both peers, profile, scope, random ID, expiry and a fresh response public key. The phone signs a fixed fictional value and a digest of that complete request. It encrypts the signed reply with [TweetNaCl.js](https://github.com/dchest/tweetnacl-js) using `nacl.box`, a fresh sender key and nonce. The workstation accepts only the expected signed value. Neither a code nor a chat acknowledgement can approve a request.
- A profile lock serialises verification and state changes. The CLI stores **unencrypted demo keys** in `~/.passie-demo/` under the current user. POSIX permissions are 0700 for the directory and 0600 for each state file. The guard against replay assumes trusted local state and clock. Backups or copies can retain old keys. Cancel expired requests to remove their pending keys.
- A crash can leave a stale `.json.lock` directory. After ensuring no Passie commands are running, remove only that profile's stale lock directory. Forget both ends and re-pair if state is uncertain.
- This is a research prototype. Do not send real credentials through it. See [security policy](../SECURITY.md) and [dependency notices](NOTICE.md).

## Development

The app and CLI each install a copy of the shared package. Run `npm ci` in **both** directories after editing `packages/protocol`. The CLI test suite generates throwaway devices and temporary home directories. It exercises the full process handoff, concurrent verification, malformed replies, expiry, cancellation and profile isolation.
