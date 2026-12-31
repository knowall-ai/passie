# Passie on iOS and Android

**Manage live access** controls a dedicated Proton Pass agent through a private [Passie bridge](../bridge/README.md). **Open demo** lets you practise an offline approval with fictional data. These paths are independent.

## Create a profile

Select **Manage profiles** and choose or add a profile. Use a short identifier such as `studio-2`. It must start with a lowercase ASCII letter and contain at most 32 lowercase ASCII letters, digits or hyphens. The app saves up to 32 profiles and remembers the last selection. Each has its own bridge and demo pairing. Old pairings remain available. A profile name can appear in demo links, so leave out sensitive details.

To remove a profile, first revoke any live access, disconnect its bridge and forget its demo workstation. Select it under **Manage profiles** and choose **Remove**. Keep at least one profile.

## Connect Proton Pass

This experimental control path can change real vault permissions. Use a reviewed release build on a trusted phone. Keep debug tools, recording and network inspection disabled. The app never takes a Proton password or agent token.

1. Follow the [private bridge setup](../bridge/README.md) on a separate, trusted computer. Configure a dedicated agent, a single task-specific vault and a short duration. Use a domain you control with a publicly trusted HTTPS certificate and its full chain. Configure private DNS so the phone resolves the bridge name to its LAN or VPN address. Keep the listener private. [DNS-based certificate validation](https://letsencrypt.org/docs/challenge-types/#dns-01-challenge) allows public issuance without a public web listener. Neither IP literals nor local names such as `bridge.local` are accepted. Passie retains normal platform certificate checks. [Android release builds](https://developer.android.com/privacy-and-security/security-config#CustomTrust) generally ignore user-installed CAs.
2. In the intended profile choose **Manage live access → Scan bridge QR**. Scan the private code directly from the trusted host within 60 seconds. Compare the full HTTPS address against the host before confirming with biometrics. Keep every QR out of chat, screenshots and logs.
3. Check the profile, agent, vault and duration. **Grant viewer access** allows reads of the entire vault after biometric confirmation. The bridge needs to stay online and signed in to revoke on schedule. Use **Revoke access now** as soon as the job finishes.
4. Choose **Refresh status**. The live screen checks again after the deadline and shows **Revoking** while the bridge is working. It waits progressively longer between checks, up to 30 seconds, while status remains uncertain, overdue or unavailable. A conflicting action triggers a fresh status read without replaying the action. The bridge reports its own operations. Verify actual access independently in Proton. When status is uncertain, connectivity fails or the timer passes without confirmation, follow the [recovery steps](../bridge/README.md#deadlines-and-recovery) immediately. See also [Proton’s token management guide](https://proton.me/support/pass-access-tokens).

**Proton token expiry** applies to this profile’s configured agent. **Scheduled vault revocation** is the separate time the bridge will try to remove viewer access. If expiry is unavailable, check Proton Pass. Removing vault access leaves the token intact. Only the owner can delete the agent in Proton.

The app saves the new control key immediately after exchanging the one-time QR. If the first status read fails, keep the pairing and retry **Refresh status**. If the exchange response is lost or the phone fails to store the key, resolve any active grant on the trusted computer and restart the bridge to obtain a fresh invitation.

**Disconnect bridge** removes this phone’s local key. It cannot revoke an existing grant or invalidate other copies of a key. Restarting the bridge invalidates its connection key and requires fresh pairing. Revocation cannot recover secrets already copied.

The camera-only QR holds a short-lived pairing secret. After biometric approval the app exchanges it once at the confirmed origin and stores the fresh bridge key in Expo SecureStore with device-only, unlocked access. The app uses the key to refresh status without repeated prompts. Grant, revoke and disconnect require another biometric check. This is app-level protection. A compromised device can steal the key and operate the bridge until it restarts. The live path ignores deep links and clipboard input. HTTPS redirects are rejected.

## Run locally

Use Node.js 22 and npm from this directory. Keep the sibling [shared protocol](../packages/protocol) in place. Run `npm ci` again here and in the [CLI](../cli) after any change to that package.

```sh
npm ci
npm run check
npm run ios
# or
npm run android
```

Use a native build with enrolled biometrics for the cross-device flow. iOS development requires macOS and Xcode. Android development requires the Android SDK. To check the JavaScript bundles without a device, run `npx expo export --platform all`.

## Try the offline demo

**Phone only** — Select **Open demo → Try a practice request**. Review the fictional read, decline it or approve it. Temporary keys simulate both devices and the app verifies the reply locally. This path skips biometrics and cannot export an approval.

**Phone and workstation** — Select **Open demo** and start with [CLI pairing](../cli/README.md#pair-once). Select the same profile on both devices. Compare fingerprints directly on trusted displays. Use the in-app scanner, open the printed `passie:` link, or copy it and select **Paste Passie link**. Passie reads the clipboard only when you ask.

Confirm matching codes and use biometrics. Paste the pairing response into the waiting terminal and enter the fingerprint displayed on your phone. For subsequent requests check the account, code, vault, item, permission and countdown. Return only the encrypted demo reply to the original chat or verification prompt. Never send an actual secret. A decline sends nothing. Cancel the pending request in the CLI. The five-minute reply window never grants live access.

If pairing is interrupted or you lose a pairing response, forget that profile on both devices and pair again. If the camera is unavailable, use paste. If biometrics are unavailable, use phone-only practice.

## Demo trust boundaries

- Expo SecureStore holds the selected profile, a separate signing identity and pinned workstation per profile, and a short list of approved request IDs and deadlines to reject duplicates. The app prunes expired entries on the next approval. It refuses more than 16 outstanding approvals per profile. Forgetting a workstation clears that profile’s pairing and approval cache. Use this control before uninstalling because iOS Keychain items can persist.
- The biometric check gates the app’s action. The signing key enters app memory and has no hardware signing or device-integrity guarantee. A compromised phone or workstation can defeat this demo.
- Pairing responses contain public information and a signature. Requests are signed and readable. The encrypted reply can still be copied, forwarded or retained by the clipboard or chat. The workstation enforces one-time consumption. Custom URL handlers offer no identity guarantee.
- Demo approvals never reach the live bridge. The standalone browser demo has its own independent format.

Tests mock native services and live bridge responses. No live account was used. Before distribution, check real camera capture and denial, cold and warm URL launches, biometric cancellation, expiry during authentication, two-profile isolation, forgetting both peers, and one successful and one rejected duplicate verification on each platform.

[Security policy](../SECURITY.md) · [Dependency notices](THIRD_PARTY_NOTICES.md)
