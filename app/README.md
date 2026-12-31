# Passie on iOS and Android

Use the camera or a Passie link to review a request. Only a signed decision leaves the app when you copy a receipt. No desktop bridge is needed for this flow.

## Switch Passie accounts

Tap **Switch account** beside the current avatar on the home screen. The active account is marked with a check. Select another account to switch. Each account is a local Passie profile. Switching leaves your Proton sign-in and existing grants unchanged. Finish or decline any pending approval before switching.

To create a profile, choose **Add account**, enter a profile ID and select **Create account**. Use a short identifier such as `studio-2`. It must start with a lowercase ASCII letter and contain at most 32 lowercase ASCII letters, digits or hyphens. The app saves up to 32 profiles and remembers the last selection. Each has its own pairing and decision history. Old pairings remain available. A profile ID can appear in request links, so leave out sensitive details.

Choose **Switch account → Edit profile** to give the active profile an optional display name and username, which can be a Proton email. The circular avatar defaults to initials such as **BW** for **Blake Woods**. You can also select a preset. These preferences stay on this phone and are excluded from QR codes and pairing links. Entering a username does not sign you in. The account identifier used in pairing and approvals stays the same.

To remove a profile, first revoke any live access, disconnect any previous bridge and forget its workstation. Choose **Switch account → Manage accounts**, tap **Remove** beside the account, then confirm **Remove from this phone**. Keep at least one profile.

## Review a vault request

1. Select **Switch account** and check the local profile. Pair your agent once using the [CLI instructions](../cli/README.md#pair-once). Compare both device fingerprints through a trusted channel.
2. Have the paired agent run `vault-request`. Scan its QR or open the `passie:vault/` link. Check the code, profile, agent, purpose, vault and duration. Viewer access covers **all items in the named vault**. Labels are supplied by the requester and are visible in the link.
3. Approve or reject with biometrics. Return only the signed `passie:decision/` receipt to the original agent. It must verify the receipt within five minutes of making the request. Either decision can be consumed once.
4. Check **Access history** for decisions recorded on this phone. Signing a receipt gives the agent no access. Only create an agent token if you have a separate secure way to supply it. In [Proton Pass](https://pass.proton.me/), check the signed-in account, then go to **Settings → Access tokens**. Limit access to the requested vault, Viewer role and duration or less. To revoke, delete the matching token in Proton.

Passie does not log in to Proton or deliver tokens. The app records up to 24 local decisions per profile. Grant and deletion reports are manual. Scheduled expiry uses the time of your report and the requested duration. Check actual permissions and expiry in [Proton](https://proton.me/support/pass-access-tokens). Never paste a token into chat. An optional **Previous connection** entry is for profiles paired with the earlier experimental bridge. Verify revocation in Proton before disconnecting it.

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
