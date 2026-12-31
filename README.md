# Passie

**Approve a single agent request from your phone.** A KnowAll AI open-source prototype.

Imagine asking an agent to check a configuration item while you're away from your desk. You open a `passie:request/` link on your phone or scan the same request as a QR code. After reviewing the request, you copy an encrypted reply into the original chat. The paired workstation verifies the reply and resumes the job.

**Current status** — an offline simulation of both devices in one browser tab. The demo signs and encrypts a fictional credential. It cannot access a real vault, register a phone link handler or grant access to an agent. No website, messaging relay or provider account is needed for the demo.

| Request | Review | Encrypted reply |
| --- | --- | --- |
| ![Desktop request](docs/images/request.png) | ![Phone approval](docs/images/review.png) | ![Copy or simulate paste](docs/images/reply.png) |

## Try it offline

Download the [repository ZIP](https://github.com/KnowAll-AI/passie/archive/refs/heads/main.zip), extract it and open `passie/assets/index.html` in a modern browser with Web Crypto. The optional [Codex skill](passie/SKILL.md) explains the demo.

1. Select **Simulate phone scan** or **Open in Passie**. Both stay in the same tab.
2. Check the matching code, device and requested permission. Approve or deny.
3. Select **Copy encrypted reply**. Paste the demo text into the workstation simulator and select **Verify reply**. If clipboard access is blocked, use **Simulate paste**.
4. Restart to generate a new request. The old reply cannot be used again.

The reply window is five minutes. The one-hour permission is an illustration. The demo does not create a one-hour credential. Do not enter real secrets. See [security limits](SECURITY.md).

## Design direction

- A React Native phone app using Expo, TypeScript, Expo Router and EAS. Pair devices explicitly and confirm approval using a system biometric prompt.
- A workstation helper with CLI and MCP interfaces. Each request gets a fresh response key. Keep decrypted values out of the agent transcript. Prefer returning only the result of a narrow operation.
- Provider adapters, starting with Proton Pass. Its [documented CLI](https://developer.proton.me/pass-cli/guides/install) runs on desktop platforms. Live token issuance needs a trusted provider integration. Keep privileged sessions away from the agent computer.
- QR and custom links share a request format. Copying an encrypted response back into chat avoids a listening server. A short receipt alone would require a separate authenticated delivery channel.

Passie is independent of Proton. No provider partnership or production security review is implied.

## Project

[Contributing](CONTRIBUTE.md) · [Security reporting](SECURITY.md) · [Agent guide](AGENTS.md) · [MIT licence](LICENSE) · [Dependency notices](THIRD_PARTY_NOTICES.md)
