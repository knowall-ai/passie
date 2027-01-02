# Security policy

## Report a vulnerability privately

[Submit a private GitHub vulnerability report](https://github.com/KnowAll-AI/passie/security/advisories/new). Include the affected commit, platform, prerequisites, a minimal reproduction with **synthetic data**, and the impact you observed. For a suspected secret exposure, identify its location without including the value. Keep sensitive details out of public issues, pull requests, screenshots and logs.

If a real credential has been exposed, revoke it at its issuer immediately. End affected sessions, rotate any underlying secrets that could have been copied and review access logs from a trusted device. Deleting a chat message or repository commit cannot guarantee removal of existing copies.

## Supported code

This is a pre-release research prototype. Reports against the latest main branch are welcome. There are no supported production releases. Do not use Passie to transport real passwords, signing keys, recovery material or access tokens.

## Experimental job access

The [phone grant flow](docs/phone-grants.md) is available only in development builds. Release builds reject its QR codes and links before showing a terminal code or token field. The user supplies a short-lived token issued in Proton on their phone. The waiting job checks access in a temporary session. The existing decision flow below remains consent only. Use synthetic test inputs pending release review.

## Phone consent

A paired decision verifies the pinned phone key. One-off decisions use fresh signing keys and never create or change a pairing. A self-signature cannot identify its sender. Compare the request code over an independent trusted channel. For manual one-off returns, enter the phone fingerprint directly from the phone or over an independently authenticated channel. Comparing a fingerprint supplied alongside an untrusted receipt proves nothing.

Automatic remote return is opt-in via `vault-request --remote`. The signed `passie:once/v2.` request fixes this transport choice. The waiting CLI subscribes to an opaque topic on ntfy.sh and the phone sends an encrypted signed decision. Separate topic and encryption keys derive from the signed request link. Anyone who sees that link can read the response or submit a decision first. Protect QR images, terminal output, links, local pending files, backups and chat history accordingly. The relay can observe addresses, topic, message size and traffic timing. Delivery can fail. Verify the original receipt and independent phone fingerprint manually before expiry, or cancel the outstanding request. No other request type enables remote return.

The CLI checks the requested profile, exact signed scope and five-minute deadline, then consumes a result under a profile lock. An automatic response carries **no verified phone identity**. Never use a decision or process exit code to issue credentials, trigger the bridge or perform a privileged operation.

The request contains readable labels chosen by the agent. A label does not prove which Proton account or vault the requester controls. Passie does not issue, receive or revoke tokens in this flow. Its device-only history contains request metadata and manual reports. Verify all permissions, expiry and deletion in Proton. Keep personal information out of links and never send credentials through chat.

## Previous experimental Proton Pass bridge

Treat the issuer computer as a vault administrator. Isolate it from the agent and public infrastructure. It needs an authenticated Proton Pass CLI session and private HTTPS. The mobile app cannot create tokens or log into Proton. It can ask the bridge to grant or revoke viewer access to all items in one configured vault for one existing agent.

The pairing QR is a sensitive, single-use invitation. The first device to redeem it within 60 seconds obtains the bridge credential. Compare the endpoint on both devices and never share an image of the QR. The phone stores the credential in SecureStore. Possession of a copied credential bypasses the local biometric UI. Restarting the bridge invalidates the connection. Check the grant in Proton and revoke it separately. Disconnecting the phone alone leaves any grant intact.

The timer and local journal support recovery. They cannot guarantee a cutoff when Proton, networking or the issuer is unavailable. A bridge status response describes local observations only. Delete the dedicated agent in Proton on suspected compromise, review the audit trail and rotate any exposed secrets. See the [setup and recovery guide](bridge/README.md). Hardware and real-provider end-to-end testing remain outstanding.

## Standalone browser demo

The demo creates two ephemeral signing identities and a fresh response key for each request. It uses the JOSE library for signed requests and signed, encrypted replies. The receiver checks the audience, request ID, scope and deadline, accepts at most one reply and drops its reference to the request key on completion or cancellation. The short display code is a visual comparison aid. It cannot grant access.

Both roles run in the same browser context. There is no independent device pairing, hardware isolation, biometric verification, secure erasure guarantee or provider token lifecycle. The request is signed and readable. Never include personal details, secrets or sensitive item names in a QR or URL. The clipboard and chat can retain encrypted replies. Treat those as sensitive.

## Requirements before live use

- Pair devices over a trusted path. Pin the peer identities. Treat links, QR payloads, agent text and clipboard contents as untrusted input. Reject unknown versions, untrusted devices, malformed data and expired or replayed approvals.
- Show the authenticated device, provider, operation, resource, permission and deadline before explicit confirmation. Bind each field to the signed request. A scan or deep link must never approve a request by itself.
- Prefer performing a narrowly scoped action on a trusted machine. A compromised workstation can use or copy any credential delivered there. Never install an owner session on an agent host.
- Distinguish the reply deadline from provider access lifetime. Enforce permission and expiry at the provider. Revoke job credentials on completion, cancellation and timeout. Handle crashes and failed revocation explicitly. Expiry cannot recall previously copied data.
- Keep secrets and payloads out of process arguments, analytics, notifications, logs and crash reports. Verify device storage, transport, recovery and provider-specific behaviour independently before any release.

## Paired phone and CLI

The [paired demo](cli/README.md) uses a separate format. Each profile pins one workstation and one phone after manual fingerprint checks. Compare both fingerprints over a trusted path. The QR code or custom URI alone cannot authenticate a new device. Another app could intercept a custom link. Pairing and request metadata are readable.

The mobile client keeps profile pairings in Expo SecureStore and checks biometrics for pairing and approval. This is an app-level check. The CLI stores disposable signing keys and pending state unencrypted under the current OS user. A compromised host, malicious update or restored backup can undermine these protections. Keep the demo separate from real provider credentials.

The paired demo uses local named profiles. A signed request binds the selected profile to both devices. The CLI checks an encrypted response against that pending request and consumes it once. Forget a lost device on each side separately. The demo has no remote revocation service.

## Isolated Android issuer experiment

The [optional lab module](native/proton/README.md) adds a privileged, in-memory Proton owner session on the phone. This changes the trust boundary. A compromised mobile process could access the owner's vaults. Keep this module out of release builds and use only synthetic fixtures. Reject ambiguous vaults, partial provider results and failed biometric checks. Verify and revoke unexpected tokens directly in Proton after any interruption. Browser and remote sessions can survive local logout or process death.

## One-time discovery

[Discovery](docs/discovery.md) discloses user-selected names to the waiting job. Treat titles and usernames as sensitive, untrusted input. A job can retain these values. Keep request terms generic since signed links are readable. The phone retrieves items under an owner session for local filtering. Never serialise item objects, resolve custom fields by name, substitute email for username or use a Viewer token for discovery. A valid discovery result grants no permissions.

## Phone-only login selection

The [item grant lab](docs/phone-search.md) gives a dedicated pre-provisioned agent full read access to selected logins. A compromised agent can request access and copy any granted content immediately. The owner device must verify the agent key, expiry, selected item IDs, empty initial scope and exact Viewer grants. An authenticated request proves possession of key material only. The caller must independently recognise the job. Keep the phone's owner session off the workstation, prevent concurrent reuse or renewal and revoke the dedicated agent in Proton after use.

Search results stay in the native phone picker. Search terms are visible in the link. A count observed by the CLI cannot prove which items were selected. Grants are sequential and rollback is best effort. Review interrupted or uncertain grants in Proton. Expiration and deletion cannot recall copied credentials. Keep this path restricted to synthetic research until device and provider testing, security review and distribution checks are complete.
