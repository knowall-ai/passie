# Passie on iOS and Android

Review a fictional agent request, match the code with a workstation and copy a signed, encrypted reply. **Personal** and **KnowAll** are separate local demo profiles. Neither connects to a real account or password vault.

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

## Try it

**Phone only** — Select **Try a practice request**. Review the fictional read, decline it or approve it. Temporary keys simulate both devices and the app verifies the reply locally. This path skips biometrics and cannot export an approval.

**Phone and workstation** — Start with [CLI pairing](../cli/README.md#pair-once). Select the same profile on both devices. Compare fingerprints directly on trusted displays. Use the in-app scanner, open the printed `passie:` link, or copy it and select **Paste Passie link**. Passie reads the clipboard only when you ask.

Confirm matching codes and use biometrics. Paste the pairing response into the waiting terminal and enter the fingerprint displayed on your phone. For subsequent requests check the account, code, vault, item, permission and countdown. Return only the encrypted demo reply to the original chat or verification prompt. Never send an actual secret. A decline sends nothing. Cancel the pending request in the CLI. The simulated hour of access does not extend the five-minute reply window.

If pairing is interrupted or you lose a pairing response, forget that profile on both devices and pair again. If the camera is unavailable, use paste. If biometrics are unavailable, use phone-only practice.

## Trust boundaries

- Expo SecureStore holds the selected profile, a separate signing identity and pinned workstation per profile, and a short list of approved request IDs and deadlines to reject duplicates. The app prunes expired entries on the next approval. It refuses more than 16 outstanding approvals per profile. Forgetting a workstation clears that profile’s pairing and approval cache. Use this control before uninstalling because iOS Keychain items can persist.
- The biometric check gates the app’s action. The signing key enters app memory and has no hardware signing or device-integrity guarantee. A compromised phone or workstation can defeat this demo.
- Pairing responses contain public information and a signature. Requests are signed and readable. The encrypted reply can still be copied, forwarded or retained by the clipboard or chat. The workstation enforces one-time consumption. Custom URL handlers offer no identity guarantee.
- The app does not issue tokens, revoke provider credentials or run a background listener. The standalone browser demo has its own independent format.

Tests mock native services. Before distribution, check real camera capture and denial, cold and warm URL launches, biometric cancellation, expiry during authentication, two-profile isolation, forgetting both peers, and one successful and one rejected duplicate verification on each platform.

[Security policy](../SECURITY.md) · [Dependency notices](THIRD_PARTY_NOTICES.md)
