# Security policy

## Report a vulnerability privately

[Submit a private GitHub vulnerability report](https://github.com/KnowAll-AI/passie/security/advisories/new). Include the affected commit, platform, prerequisites, a minimal reproduction with **synthetic data**, and the impact you observed. For a suspected secret exposure, identify its location without including the value. Keep sensitive details out of public issues, pull requests, screenshots and logs.

If a real credential has been exposed, revoke it at its issuer immediately. End affected sessions, rotate any underlying secrets that could have been copied and review access logs from a trusted device. Deleting a chat message or repository commit cannot guarantee removal of existing copies.

## Supported code

This is a pre-release research prototype. Reports against the latest main branch are welcome. There are no supported production releases. Do not use Passie to transport real passwords, signing keys, recovery material or access tokens.

## What the demo protects

The demo creates two ephemeral signing identities and a fresh response key for each request. It uses the JOSE library for signed requests and signed, encrypted replies. The receiver checks the audience, request ID, scope and deadline, accepts at most one reply and drops its reference to the request key on completion or cancellation. The short display code is a visual comparison aid. It cannot grant access.

Both roles run in the same browser context. There is no independent device pairing, hardware isolation, biometric verification, secure erasure guarantee or provider token lifecycle. The request is signed and readable. Never include personal details, secrets or sensitive item names in a QR or URL. The clipboard and chat can retain encrypted replies. Treat those as sensitive.

## Requirements before live use

- Pair devices over a trusted path. Pin the peer identities. Treat links, QR payloads, agent text and clipboard contents as untrusted input. Reject unknown versions, untrusted devices, malformed data and expired or replayed approvals.
- Show the authenticated device, provider, operation, resource, permission and deadline before explicit confirmation. Bind each field to the signed request. A scan or deep link must never approve a request by itself.
- Prefer performing a narrowly scoped action on a trusted machine. A compromised workstation can use or copy any credential delivered there. Never install an owner session on an agent host.
- Distinguish the reply deadline from provider access lifetime. Enforce permission and expiry at the provider. Revoke job credentials on completion, cancellation and timeout. Handle crashes and failed revocation explicitly. Expiry cannot recall previously copied data.
- Keep secrets and payloads out of process arguments, analytics, notifications, logs and crash reports. Verify device storage, transport, recovery and provider-specific behaviour independently before any release.
