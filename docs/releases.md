# Passie releases

Passie 0.2.0 includes an experimental live bridge. Use generated test data and a mock CLI for automated verification. Include bridge tests and verify TLS, biometric cancellation and revocation on a controlled test account before production use. The offline browser demo runs separately from the app and CLI.

## Verify a candidate

1. Follow [the contribution checks](../CONTRIBUTE.md) on a clean checkout using Node 22. Match the versions in `app/app.json`, `app/package.json`, `cli/package.json` and `packages/protocol/package.json`.
2. Review the diff and staged files for private data. Verify the standalone HTML rebuild. Inspect the Expo archive for the shared protocol, local keys and unintended files.
3. Record device coverage explicitly. For TestFlight, exercise camera consent, cancellation, biometric failure, both profiles, cold and warm links, replay and expiry. Record any missing physical checks in the release notes.
4. Tag the reviewed commit as `vX.Y.Z` and publish a GitHub prerelease with the offline demo, installable skill ZIP, checksums and known limitations. Verify the downloaded assets against the published checksums.

## iOS and TestFlight

From `app/`, use the KnowAll AI Expo project for official builds. Forks should use their own project, application ID and account. A simulator build provides a native compile check without distribution signing.

```sh
eas build --platform ios --profile simulator
eas build --platform ios --profile production
eas submit --platform ios --profile production --id "$VERIFIED_BUILD_ID"
```

Replace the placeholder with the reviewed production build ID. The bundle ID is `ie.getpass.app`. Configure signing and an [App Store Connect app record](https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app/) with the release owner. Review [Apple’s encryption questions](https://developer.apple.com/help/app-store-connect/manage-app-information/determine-and-upload-app-encryption-documentation/) for the bundled cryptographic library. Keep keys, passwords and sessions outside the checkout.

Confirm Apple processing and TestFlight availability separately. A successful JavaScript export, simulator build or GitHub release alone does not establish TestFlight availability.
