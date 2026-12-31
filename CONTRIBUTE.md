# Contributing to Passie

Start with [the demo](README.md) and [the security policy](SECURITY.md). Use a public issue for feature proposals and reproducible bugs with fictional data. Use private vulnerability reporting for security concerns.

## Set up

Use Node.js 22.13 or later and npm. From the repository root run these commands.

```sh
npm ci
npm test
npm run build
```

The demo runs locally by opening `skills/passie/assets/index.html`. The browser needs Web Crypto. No API key, sign-in or remote service is required.

## Make a change

1. Branch from main. Keep each change focused. For protocol changes, describe the threat, trust assumptions and compatibility impact before implementation.
2. Edit the source in `src/` and update tests. Rebuild the standalone HTML with `npm run build`. Commit the generated file with its source so people can use the demo offline.
3. Test both entry points, denial, cancellation, an invalid reply, a successful handoff and restart. Check narrow screens and keyboard access. Use only generated test keys and fictional identities.
4. Run the automated tests and build again. Check `git diff --check`. Review the staged diff for credentials, device identifiers and unrelated files. Include the lockfile and third-party notices when changing dependencies.
5. Open a pull request describing user impact, commands run, limitations and any change to who can read a credential. Include redacted screenshots for visible changes.

## Design conventions

Keep the desktop helper and provider integrations independent of the mobile UI. The mobile client uses React Native, TypeScript, Expo Router, SecureStore and EAS. Use the shared KnowAll palette with lime `#9dff0a`, navy `#020617` and slate surfaces. Use dark text on lime controls and communicate status in words as well as colour.

A new provider proposal should specify its supported platforms, minimum privileges, token lifetime, audit capabilities, cancellation semantics and recovery when revocation fails. Include a test double that needs no real account.

## Phone and workstation

See the [app](app/README.md), [CLI](cli/README.md) and [release guide](docs/releases.md). For the paired demo, run the following checks from the repository root. Both clients install local copies of the shared protocol.

```sh
(cd cli && npm ci && npm test)
(cd app && npm ci && npm run check && npx expo export --platform all)
```

Test multiple user-defined profiles. Switch accounts, reopen Passie, and confirm that the correct workstation remains paired. Verify rejection of a request from the other profile and of an already consumed reply. Test biometric cancellation and camera permission denial on device before claiming hardware support.

## Live controls

Read [the bridge guide](bridge/README.md). Run `cd bridge && npm ci --ignore-scripts && npm test` on an isolated development system. The tests use a mock CLI and loopback TLS. Exercise invitation expiry, profile isolation, denial, failed revocation and restart recovery. Never include real invitations or bridge keys in captures. Run `gitleaks protect --staged --redact` before committing.
