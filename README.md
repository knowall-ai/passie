<p align="center">
  <img src="docs/images/passie.svg" width="100%" alt="Passie by KnowAll.ai — Your agent asks. You decide.">
</p>

<p align="center">
  <a href="https://github.com/KnowAll-AI/passie/actions/workflows/checks.yml"><img src="https://github.com/KnowAll-AI/passie/actions/workflows/checks.yml/badge.svg" alt="Build and test status"></a>
  <a href="#try-the-demo"><img src="https://img.shields.io/badge/demo-offline-9dff0a?labelColor=172033" alt="Offline demo"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-cbd5e1?labelColor=172033" alt="MIT licence"></a>
</p>

<p align="center">
  <a href="https://github.com/KnowAll-AI/passie/archive/refs/heads/main.zip"><strong>Download the demo</strong></a>
  &nbsp; · &nbsp; <a href="#how-it-works">How it works</a>
  &nbsp; · &nbsp; <a href="skills/passie/SKILL.md">Codex skill</a>
  &nbsp; · &nbsp; <a href="CONTRIBUTE.md">Contribute</a>
</p>

**Passie** is an open-source project from [KnowAll AI](https://knowall.ai). Review a signed request on your phone without a desktop bridge or a Proton owner session on the workstation.

**Android research** · [Choose individual logins on the phone](docs/phone-search.md). Search existing vaults privately, then grant selected logins to a dedicated empty agent. This requires prior provisioning and still needs live validation.

> [!WARNING]
> **Experimental.** Passie verifies consent. Token creation, verification and revocation remain separate steps in Proton Pass. Released builds may still show the older demo.

The separate [Android issuer experiment](native/proton/README.md) is excluded from standard builds. Its test harness simulates Proton responses. The lab APK can contact Proton. Use synthetic tests only and keep real accounts disconnected.
The lab also supports [one-time discovery](docs/discovery.md) of selected vault names, item titles and login usernames without granting vault access.

## Experimental job access

The [phone grant flow](docs/phone-grants.md) is available only in development builds. Release builds reject its QR codes and links before showing a terminal code or token field. The user supplies a short-lived token issued in Proton on their phone. The waiting job checks access in a temporary session. The existing decision flow below remains consent only. Use synthetic test inputs pending release review.

## Review a vault request

1. Select **Switch account** and check the local profile. In the [CLI](cli/README.md#request-a-vault-decision), run `node index.js vault-request`. A new profile needs no pairing. Use `--once` to make a one-off request even when a phone is already paired.
2. Scan the QR in Passie or open the printed link. Compare the request code over a trusted channel. Check the agent, profile, purpose, vault and duration. Viewer covers **all items in the named vault**. Request labels are readable and supplied by the requester. One-off agents are unverified.
3. Approve or reject with biometrics. Complete verification within five minutes. Choose the return method when making the request.
   - **Offline by default**. Run `node index.js vault-verify` and paste the signed receipt at the prompt. For a one-off response, enter the phone fingerprint from the phone screen over an independent trusted channel. An existing pairing checks the pinned phone key automatically.
   - **Optional automatic return**. Start with `node index.js vault-request --remote` and leave it running. Passie returns an encrypted decision through ntfy.sh. Anyone who sees the link can read and answer this request. The responder's identity remains unverified. If the relay disconnects, use offline verification with the original receipt and phone fingerprint. If no QR appeared, run `node index.js cancel`, then retry with `--once`.
4. Check **Access history** for decisions recorded on this phone. Signing a receipt gives the agent no access. Only create an agent token if you have a separate secure way to supply it. In [Proton Pass](https://pass.proton.me/), check the signed-in account, then go to **Settings → Access tokens**. Limit access to the requested vault, Viewer role and duration or less. To revoke, delete the matching token in Proton.

The decision flow does not log in to Proton or deliver tokens. The app records up to 24 local decisions per profile. Grant and deletion reports are manual. Scheduled expiry uses the time of your report and the requested duration. Check actual permissions and expiry in [Proton](https://proton.me/support/pass-access-tokens). Never paste a token into chat. An optional **Previous connection** entry is for profiles paired with the earlier experimental bridge. Verify revocation in Proton before disconnecting it.

## Paired demo

1. Set up the [React Native app](app/README.md) and [workstation CLI](cli/README.md). Use the same profile identifier on both devices. Pair each profile once, checking both device fingerprints over a trusted channel.
2. Ask for a demo read on the workstation. Scan the QR, open the `passie:request/` link, or paste it into the app. Review the account, device, item and deadline before confirming with biometrics.
3. Copy the encrypted `passie:reply/` back to the original chat or CLI prompt. The workstation verifies it once. If you decline, cancel the pending request on the workstation.

Switching between profiles keeps each pairing intact. Passie remembers the last profile and rejects requests for the other one. This paired workflow runs offline.

## Try the demo

The **standalone browser demo** below simulates both roles in one tab. Its links and replies work only in the simulator. Use the CLI to generate requests for the native app.

[Download the ZIP](https://github.com/KnowAll-AI/passie/archive/refs/heads/main.zip), extract it and open **`skills/passie/assets/index.html`** in a modern browser with Web Crypto. Everything runs offline. You can leave your phone in your pocket.

<p align="center">
  <a href="docs/images/request.png"><img src="docs/images/request.png" width="228" alt="Step 1. Open the request link or simulate scanning the QR code."></a>
  <a href="docs/images/review.png"><img src="docs/images/review.png" width="228" alt="Step 2. Review the device, item, permission and duration."></a>
  <a href="docs/images/reply.png"><img src="docs/images/reply.png" width="228" alt="Step 3. Copy and verify the encrypted reply."></a>
</p>

1. Select **Simulate phone scan** or **Open in Passie**. Both open the same request.
2. Match the request code and check the device, item and permission. Select **Approve for 1 hour** to continue, or **Deny request** to stop.
3. Select **Copy encrypted reply**, paste it into the workstation simulator and select **Verify reply**. If your browser blocks clipboard access, select **Simulate paste**.
4. To test replay protection, save the copied demo reply before verifying. Restart, approve a fresh request and paste the saved reply into the new verification field. Passie rejects it.

The **five-minute** deadline to return a reply is enforced. The **one-hour** vault permission is illustrative. No real access is granted.

## How it works

The following messages belong to the offline demo. The CLI documents the separate vault decision protocol.

| Step | What Passie does |
| --- | --- |
| **Request** | The workstation signs a request with a unique ID and a fresh public key for the reply. The QR code and `passie:request/` link carry the same readable request. |
| **Approval** | The phone verifies the request. On approval it signs and encrypts a fictional response for the requesting workstation. |
| **Return** | The `passie:reply/` string carries the encrypted response. The workstation checks the signature, recipient, permissions, request ID and deadline. It accepts the reply once. |

The short code helps you compare screens. It grants no access. A compromised workstation could still copy a credential after decryption. See the [security model and limitations](SECURITY.md).

## Repository guide

| Directory | Purpose |
| --- | --- |
| [bridge](bridge/) | Earlier experimental issuer and recovery instructions |
| [app](app/) | Expo and TypeScript app for iOS and Android |
| [cli](cli/) | Workstation pairing, requests and verification |
| [skills](skills/) | Passie skill for Codex and the offline browser demo |
| [website](website/) | Static landing page and browser demo · [Preview locally](website/README.md) |
| [docs](docs/) | [Release checklist](docs/releases.md), guides and artwork |
| [packages/protocol](packages/protocol/) | Shared phone and CLI message format |

## What’s next

- **Agent tools** — an MCP integration so a local helper can perform an approved action and return only the result to the agent.
- **Provisioning** — safer initial token delivery and independently verified expiry across providers.

Passie is an independent KnowAll AI project. It has no affiliation with Proton.

## Build from source

Use Node.js 22.13 or later and npm.

```sh
git clone https://github.com/KnowAll-AI/passie.git
cd passie
npm ci
npm test
npm run build
```

Open `skills/passie/assets/index.html` to try your build. The [Passie skill](skills/passie/SKILL.md) can guide Codex through the offline demo.

## Get involved

Read the [contribution guide](CONTRIBUTE.md) or [instructions for coding agents](AGENTS.md). Share ideas in [GitHub Issues](https://github.com/KnowAll-AI/passie/issues). Please [report security concerns privately](https://github.com/KnowAll-AI/passie/security/advisories/new).

<p align="center">
  Built by <a href="https://knowall.ai"><strong>KnowAll AI</strong></a>
  &nbsp; · &nbsp; <a href="LICENSE">MIT licence</a>
  &nbsp; · &nbsp; <a href="THIRD_PARTY_NOTICES.md">Third-party notices</a>
</p>
