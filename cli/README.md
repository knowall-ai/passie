# Passie for the terminal

See [phone-only login selection](../docs/phone-search.md) for the separate lab requester, required empty agent, privacy boundaries and mock tests.

Request a signed approval or refusal for Viewer access to one vault. Start with a QR or link, no pairing required. Offline and optional remote return are available. The approval commands never sign into a provider or issue credentials.

## Experimental job access

The [phone grant flow](../docs/phone-grants.md) is available only in development builds. Release builds reject its QR codes and links before showing a terminal code or token field. The user supplies a short-lived token issued in Proton on their phone. The waiting job checks access in a temporary session. The existing decision flow below remains consent only. Use synthetic test inputs pending release review.

## Set up

Use Node.js 22 or later. From the repository root run the following commands.

```sh
cd cli
npm ci
npm test
```

Run commands below from this directory. The default profile is `personal`. To use another profile, choose **Switch account** on the phone, create or select the name, and append `--profile studio-2` to every command, substituting the same name. The previous `--account` option and saved pairings remain supported.

Use 1–32 lowercase ASCII letters, digits or hyphens, starting with a letter. Keep names non-sensitive. The CLI stores separate files for each pairing within the same OS account.

## Request a vault decision

Run a single command from `cli/`. Choose the same local profile on both devices. Include `--profile studio-2` for a named profile, including when verifying or cancelling.

| Command | Behaviour |
| --- | --- |
| `node index.js vault-request` | Uses the existing pairing if available. Otherwise creates a one-off offline request. |
| `node index.js vault-request --once` | Creates a one-off offline request and leaves any existing pairing intact. |
| `node index.js vault-request --remote` | Creates a one-off request and waits for an encrypted reply via ntfy.sh. Anyone who has the link can reply. |

Enter four lines in order, for example `studio-1`, `Example`, `90` and `Check deployment status`. These specify the agent, one vault, whole minutes from 60 to 4320 and the purpose. Names are limited to 80 characters and the purpose to 140. Use non-sensitive ASCII labels. The QR code and link expose these details. Never enter a token or password.

Scan the QR with Passie or open the printed link. Widen the terminal if the QR wraps. Compare the request code over a trusted channel and check the agent, profile, purpose, duration and Viewer access to every item in the named vault. Approve or reject with biometrics. Finish within five minutes of creating the request.

### Return the result

- **One-off offline** (`passie:once/v1.`). Run `node index.js vault-verify`. Paste the signed `passie:once-decision/` receipt into standard input. Enter the one-off phone fingerprint shown on the phone using a separate trusted channel. A fingerprint derived from the receipt or copied from the same untrusted conversation cannot authenticate the phone.
- **Paired offline** (`passie:vault/v1.`). Run `node index.js vault-verify` and paste the signed `passie:decision/` receipt. The CLI checks the pinned phone key.
- **Remote** (`passie:once/v2.`). Keep the requesting terminal open. It opens an [ntfy JSON subscription](https://docs.ntfy.sh/subscribe/api/) before showing the QR. The phone sends its encrypted signed receipt to this topic. The first matching response is consumed automatically. Its sender is **unverified**. Anyone with the link can read and answer this request. The relay can observe network addresses, an opaque topic and timing. If the listener cannot open, run `node index.js cancel`, then `node index.js vault-request --once`. If it drops after the QR appears, run `node index.js vault-verify` and use the manual one-off steps before expiry, or cancel and start over.

Exit 0 means an approval response, 2 means a rejection and 1 means an error. Treat missing or invalid responses as no consent. Neither a response nor the exit status grants access, authenticates a provider account or authorises an operation. The CLI consumes a matching response once. Run `node index.js cancel` to discard a pending request. A one-off request leaves no pairing behind.

## Optional pairing for repeat requests

1. Run `node index.js pair`. Compare devices in person or over an independently trusted channel. A forwarded image on its own is insufficient.
2. Scan the terminal QR with Passie or open the printed `passie:pair/` link on your phone. Widen the terminal if the QR wraps.
3. Match the full workstation fingerprint on both devices. Confirm on the phone.
4. Paste the pairing response into the waiting terminal. Type the phone fingerprint from the phone screen to finish pairing. If either comparison fails, stop and forget the pairing on both devices.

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
- A profile lock serialises verification and state changes. A one-off pending file stores the signed link, including its remote return capability if selected, until verified, cancelled or forgotten. The CLI stores **unencrypted demo keys** in `~/.passie-demo/` under the current user. POSIX permissions are 0700 for the directory and 0600 for each state file. The guard against replay assumes trusted local state and clock. Backups or copies can retain old keys. Cancel expired requests to remove their pending keys.
- A crash can leave a stale `.json.lock` directory. After ensuring no Passie commands are running, remove only that profile's stale lock directory. Forget both ends and re-pair if state is uncertain.
- This is a research prototype. Do not send real credentials through it. See [security policy](../SECURITY.md) and [dependency notices](NOTICE.md).

## Development

The app and CLI each install a copy of the shared package. Run `npm ci` in **both** directories after editing `packages/protocol`. The CLI test suite generates throwaway devices and temporary home directories. It exercises the process handoff, mock relay return, concurrent verification, malformed replies, expiry, cancellation and profile isolation.

### Check an existing Proton agent's access

The optional standalone command `node watch-access.js` checks actual vault visibility independently of any approval receipt. You can run it while waiting for the owner to grant access in Proton. It never reads decisions or follows links.

Use an isolated agent runtime with a pre-issued, short-lived [Proton agent token](https://developer.proton.me/pass-cli/reference/agent). Supply `PROTON_PASS_PERSONAL_ACCESS_TOKEN` through the runtime's secret manager and configure `PASSIE_EXPECTED_SHARE_ID` with the exact share ID expected in the agent's vault list. Verify that ID independently. An owner's own share ID may differ. If the agent's share ID is unknown, wait for confirmation in Proton. Never use an owner login, put tokens in chat or derive the target from the QR. Install the official `pass-cli` on a trusted PATH.

The command logs in with that token in an isolated temporary session and checks the vault list every ten seconds for up to five minutes. It returns success only after the matching share allows listing items. Item metadata is discarded. The check does not prove that a particular secret is readable, that the role is Viewer only, or that the grant is still active later. The agent must still handle access denial at use time. The command logs out of its temporary session on completion. Revoke grants and expire the agent token independently in Proton.

## Android lab discovery

See [one-time discovery](../docs/discovery.md) for the three scopes, private-terminal requirement, JSON output and reply limits. Use synthetic fixtures only. This command does not log the workstation into Proton.
