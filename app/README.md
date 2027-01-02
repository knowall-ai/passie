# Passie on iOS and Android

Select **Scan QR code** or **Paste Passie link** to review a request. You can also open a `passie:` link on the phone. One-off decisions work without pairing or a desktop bridge.

## Experimental job access

The [phone grant flow](../docs/phone-grants.md) has a separate link and CLI command. The user supplies a short-lived token issued in Proton on their phone. The waiting job checks access in a temporary session. The existing decision flow below remains consent only. Use synthetic test inputs pending release review.

## Switch Passie accounts

Tap **Switch account** beside the current avatar on the home screen. The active account is marked with a check. Select another account to switch. Each account is a local Passie profile. Switching leaves your Proton sign-in and existing grants unchanged. Finish or decline any pending approval before switching.

To create a profile, choose **Add account**, enter a profile ID and select **Create account**. Use a short identifier such as `studio-2`. It must start with a lowercase ASCII letter and contain at most 32 lowercase ASCII letters, digits or hyphens. The app saves up to 32 profiles and remembers the last selection. Each has its own pairing and decision history. Old pairings remain available. A profile ID can appear in request links, so leave out sensitive details.

Choose **Switch account → Edit profile** to give the active profile an optional display name and username, which can be a Proton email. The circular avatar defaults to initials such as **BW** for **Blake Woods**. You can also select a preset. These preferences stay on this phone and are excluded from QR codes and pairing links. Entering a username does not sign you in. The account identifier used in pairing and approvals stays the same.

To remove a profile, first revoke any live access, disconnect any previous bridge and choose **Forget agent**. Choose **Switch account → Manage accounts**, tap **Remove** beside the account, then confirm **Remove from this phone**. Keep at least one profile.

## Review a vault request

1. Choose the intended local profile in **Switch account**. Request a one-off decision with `vault-request --once` or a remote decision with `vault-request --remote`. The app accepts both while an existing agent stays paired.
2. Scan the QR or open the signed link. Check the profile, request code, agent, purpose, vault and duration. Viewer access covers **all items in the named vault**. These labels come from the requester. A one-off agent is unverified. Compare the request code over an independently trusted channel.
3. Choose **Approve once** or **Reject** and confirm with biometrics. Closing the review sends nothing. Verification must finish within five minutes of the request.
4. Check **Access history** to see decisions recorded on this phone. A signed decision grants no access. Only create an agent token if you have a separate secure way to supply it. In [Proton Pass](https://pass.proton.me/), check the signed-in account and go to **Settings → Access tokens**. Limit access to the requested vault, Viewer role and duration or less. To revoke, delete the matching token in Proton.

### Returning the decision

- **Remote** (`passie:once/v2.`) sends an encrypted receipt through ntfy.sh after explicit approval or rejection. Anyone with the request link can read or answer the request. The relay can observe connection and traffic metadata. Relay acceptance does not guarantee receipt by the waiting agent. Confirm the result with your agent. You can copy the signed receipt immediately, even while delivery is pending. For a manual return, verify the one-time phone fingerprint over a separate trusted channel before the deadline.
- **Offline** (`passie:once/v1.`) keeps delivery manual. Copy only the signed receipt back to your agent. Confirm the one-time phone fingerprint over a separate trusted channel. Each decision uses a fresh phone key which the app never saves.
- **Paired** (`passie:vault/`) uses a previously trusted device. Return the signed receipt to the original agent. This path stays offline and requires the pinned signing key.

The decision flow does not log in to Proton or deliver tokens. The app records up to 24 local decisions per profile. Grant and deletion reports are manual. Scheduled expiry uses the time of your report and the requested duration. Check actual permissions and expiry in [Proton](https://proton.me/support/pass-access-tokens). Never paste a token into chat. An optional **Previous connection** entry is for profiles paired with the earlier experimental bridge. Verify revocation in Proton before disconnecting it.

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

## Optional agent pairing

Start with [CLI pairing](../cli/README.md#pair-once). Select the same profile on both devices. Compare fingerprints directly on trusted displays. Use the in-app scanner, open the printed `passie:` link, or copy it and select **Paste Passie link**. Passie reads the clipboard only when you ask.

Confirm matching codes and use biometrics. Paste the pairing response into the waiting terminal and enter the fingerprint displayed on your phone. For subsequent requests check the account, code, vault, item, permission and countdown. Return only the encrypted example reply to the original chat or verification prompt. Never send an actual secret. A decline sends nothing. Cancel the pending request in the CLI. The five-minute reply window never grants live access.

If a pairing response is lost, you can still approve a new one-off request. To restart pairing, forget the old connection on both devices. If the camera is unavailable, use paste. Pairing and signing require enrolled biometrics.

## Trust boundaries

- Device-only history retains one-off decision IDs through the reply deadline to prevent replay. Each profile holds up to 24 records. When all slots protect active requests or self-reported grants, wait for replies to expire or verify revocation in Proton before reporting it.
- For paired requests, Expo SecureStore holds the selected profile, a separate signing identity and pinned workstation per profile, and a short list of approved request IDs and deadlines to reject duplicates. The app prunes expired entries on the next approval. It refuses more than 16 outstanding approvals per profile. Forgetting a workstation clears that profile’s pairing and approval cache. Use this control before uninstalling because iOS Keychain items can persist.
- The biometric check gates the app’s action. The signing key enters app memory and has no hardware signing or device-integrity guarantee. A compromised phone or workstation can defeat these protections.
- Pairing responses contain public information and a signature. Requests are signed and readable. The encrypted reply can still be copied, forwarded or retained by the clipboard or chat. The workstation enforces one-time consumption. Custom URL handlers offer no identity guarantee.
- Signed decisions never reach the live bridge. The standalone browser example has its own independent format.

Tests mock native services and live bridge responses. No live account was used. Before distribution, check real camera capture and denial, cold and warm URL launches, biometric cancellation, expiry during authentication, two-profile isolation, forgetting both peers, and one successful and one rejected duplicate verification on each platform.

[Security policy](../SECURITY.md) · [Dependency notices](THIRD_PARTY_NOTICES.md)
