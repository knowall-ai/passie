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

**Passie** is an open-source prototype from [KnowAll AI](https://knowall.ai) for approving an AI agent’s access to a single vault item from your phone.

Imagine you’re away from your desk and Codex needs to check a setting before a deployment. You can see which computer is asking, what it wants to read and for how long. If you approve, you can paste an encrypted reply back into the same chat.

> [!IMPORTANT]
> **Prototype with fictional credentials only.** The paired app and CLI exchange real signed requests and encrypted replies. They cannot sign into Proton Pass or grant real access. Keep passwords, access tokens and private keys out of Passie and chat.

## Use your phone

1. Set up the [React Native app](app/README.md) and [workstation CLI](cli/README.md). Choose **Personal** or **KnowAll**. Pair each profile once, checking both device fingerprints over a trusted channel.
2. Ask for a demo read on the workstation. Scan the QR, open the `passie:request/` link, or paste it into the app. Review the account, device, item and deadline before confirming with biometrics.
3. Copy the encrypted `passie:reply/` back to the original chat or CLI prompt. The workstation verifies it once. If you decline, cancel the pending request on the workstation.

Switching between profiles keeps each pairing intact. Passie remembers the last profile and rejects requests for the other one. The phone can also run a practice request on its own. No relay, web service or background listener is required.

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

| Step | What Passie does |
| --- | --- |
| **Request** | The workstation signs a request with a unique ID and a fresh public key for the reply. The QR code and `passie:request/` link carry the same readable request. |
| **Approval** | The phone verifies the request. On approval it signs and encrypts a fictional response for the requesting workstation. |
| **Return** | The `passie:reply/` string carries the encrypted response. The workstation checks the signature, recipient, permissions, request ID and deadline. It accepts the reply once. |

The short code helps you compare screens. It grants no access. A compromised workstation could still copy a credential after decryption. See the [security model and limitations](SECURITY.md).

## Repository guide

| Directory | Purpose |
| --- | --- |
| [app](app/) | Expo and TypeScript app for iOS and Android |
| [cli](cli/) | Workstation pairing, requests and verification |
| [skills](skills/) | Passie skill for Codex and the offline browser demo |
| [website](website/) | Static landing page and browser demo · [Preview locally](website/README.md) |
| [docs](docs/) | [Release checklist](docs/releases.md), guides and artwork |
| [packages/protocol](packages/protocol/) | Shared phone and CLI message format |

## What’s next

- **Agent tools** — an MCP integration so a local helper can perform an approved action and return only the result to the agent.
- **Vault integrations** — starting with Proton Pass. Its [official CLI](https://developer.proton.me/pass-cli/guides/install) runs on desktop platforms. Live issuance needs a trusted integration that keeps privileged sessions off the agent’s machine.

Passie is an independent KnowAll AI project. It has no affiliation with Proton.

## Build from source

Use Node.js 22 or later and npm.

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
