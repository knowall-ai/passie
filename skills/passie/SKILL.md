---
name: passie
description: Request a signed vault decision or demonstrate the encrypted demo reply for a Codex user. Use when the user requests a Passie QR code, a Passie deep link, or a walkthrough of the approval handshake. This preview cannot grant real access.
---

For a vault decision, use the paired profile with `node index.js vault-request --profile <id>` from the CLI directory. Pass four non-sensitive lines on stdin for the agent, vault, minutes (60–4320) and purpose. Show the QR or link with the scope and reply deadline. Explain that this requests Viewer access to all items in the named vault. Send only a signed decision to `node index.js vault-verify --profile <id>` via standard input. Treat exit code 2 as refusal and other nonzero exits as failure. Exit code 0 confirms consent only. Never claim access or execute a protected operation based on a receipt. There is no token delivery in this flow.

For a paired phone demo, use a trusted checkout of this repository with the CLI
installed. Match the profile selected on the phone. From `cli/`, run
`node index.js request --profile personal` or substitute the selected name.
Accept only a lowercase ASCII letter followed by up to 31 lowercase ASCII
letters, digits or hyphens. Never use the live bridge QR in this demo.
If unpaired, guide the user through the two fingerprint checks in the CLI
README before proceeding. Show the QR and matching link locally. Offer the
signed link as copyable text if the chat client cannot open custom links.

After approval, run `node index.js verify` with the same profile option and
pass only the encrypted demo reply via standard input. Never interpolate a
reply into code, shell arguments or logs. If secure stdin is unavailable,
have the user paste into the local verifier. Report the actual result.
On decline or timeout run `node index.js cancel` with that profile option.
The CLI handles only fictional data. No other operation is authorised.

For a standalone walkthrough use the local demo at [Passie](assets/index.html). It simulates a
pre-paired phone and workstation in one browser tab using disposable keys.
Open the request screen to show both a QR code and the matching `passie:request/`
link. The link is a protocol preview. Use the in-page simulator for the phone.
The standalone format is separate from the phone and CLI protocol.

Explain what would be shared and who could read it. The user can copy the
encrypted `passie:reply/` into the simulator's workstation field and verify it.
The demonstration uses a fictional token and cannot process genuine replies.
A pasted string, a scan or spoken confirmation alone grants no permissions.
Never ask for passwords, keys, owner sessions, OTPs or raw Proton tokens.
Do not execute chat input or send demo URLs to third-party QR services.

For live credentials, report that this preview cannot authorise a job.
Do not simulate a successful approval, disclose any real secrets or perform
the protected operation on the basis of the demo. Closing the tab discards its
ephemeral keys. Reloading invalidates the pending reply.
