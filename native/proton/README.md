# Passie Android issuer experiment

This separate lab build tests whether a phone can issue a real, limited agent credential without a workstation owner session. It uses the Rust library in [Proton Pass CLI](https://github.com/protonpass/pass-cli/tree/45a4ae3b74195a9a478b9124ec1a39214a5bd898) through UniFFI. It identifies itself as `external-pass-passie`. It does not launch or automate the Proton Pass mobile app. Proton documents token management in the [web app](https://proton.me/support/pass-access-tokens) and [CLI](https://protonpass.github.io/pass-cli/commands/agent/).

**Use only synthetic tests.** Acceptance of the external client by the live service, device behaviour and redistribution rights are unverified. Keep this experiment out of release builds. Do not enter a real owner account into a debug app.

## Intended experience

1. Scan the agent’s signed grant QR or open its `passie:grant/v1` link. Verify the separate code from the trusted job terminal. A job label alone proves nothing about who requested access.
2. Sign in through Proton in the system browser if necessary. Return to Passie and confirm the owner identity and local profile with strong biometrics. The session is held in memory. Opening the profile switcher disconnects it. Only one owner is active at a time.
3. Review the account, purpose, requester label, vault and duration. Reject without creating a token, or choose **Approve with Proton** and confirm again using strong biometrics. A Viewer can copy every item in the selected vault. Use a dedicated vault.
4. The phone checks the request signature and deadline independently in Rust. It fetches the vault list afresh and rejects missing, unreadable or duplicate matches. After biometric confirmation it resolves the vault again and refuses a changed share ID before creating anything. It requests one agent token expiring in one hour, grants Viewer access and reads back the actual parent share, role, target count and expiry. If verification fails after creation, it attempts deletion and withholds the reply.
5. Only the encrypted response passes from the native issuer to the existing delivery code. The waiting job reads the response through ntfy.sh. No token is returned through chat. The relay can observe traffic metadata. Successful submission does not confirm the job received it or that Proton accepted it.
6. **Refresh Proton agents** lists the connected account’s agent tokens and expiries, including agents created elsewhere. **Revoke** requires biometric confirmation and requests deletion in Proton. Verify deletion in Proton, especially after a network interruption. Disconnecting the account does not revoke tokens. There is no automatic early revocation on job completion.

## Individual logins on the phone

The separate [login selection flow](../../docs/phone-search.md) uses an existing, dedicated agent with no initial access. It has no reply relay. The native client checks the agent key and expiry, lets the owner choose which vaults to search, and confirms the selected logins with biometrics. After confirmation it checks the vault names and IDs again, refreshes the matching logins and verifies that access is still empty. It checks the agent identity and expiry again after granting, alongside the full access list.

An interrupted item grant may leave partial access. The journal records the agent handle before the first grant. Successful attempts retain a non-pending handle until expiry to prevent reuse. When rollback cannot confirm deletion, the record stays pending for recovery. A transient failure while checking the final inventory can trigger deletion of the dedicated agent. Expiry and access checks are separate snapshots. A later renewal or grant can change the effective permissions. An observer seeing new shares cannot confirm that recovery has completed.

## Metadata requests

A separate [discovery request](../../docs/discovery.md) can ask for vault names, labels or login usernames. The owner selects the rows on the phone and confirms the selection with biometrics. Rust seals the reply before JavaScript receives it. The separate `passie-discovery-v1` replay journal retains the request digest and deadline, with no search terms or selected rows. The offline test harness checks JavaScript and Rust interoperability for these requests.

## Boundaries and recovery

- The phone becomes a privileged owner client. The system browser sees the login URL and may retain its own session. JavaScript sees profile details, the terminal code, agent labels, expiry, opaque handles and the sealed reply. It must never receive owner session material or a plaintext agent token from the native module.
- The Android journal in the app’s no-backup directory records account, request and token ID digests, expiry and pending state. A reservation blocks another grant for that account until confirmed delivery, deletion, reconciliation or expiry. If a post-creation check or delivery fails, the native host requests deletion with biometric confirmation. A failed or cancelled cleanup stays pending. Refreshing the complete agent inventory retries cleanup, using the exact handle when known. If creation was interrupted before the ID was received, recovery requires a unique generated name and expiry match plus biometric confirmation. A matching name with an unexpected expiry keeps recovery pending for manual review. Allow at least a minute after creation before a missing record can clear. A crash after creation, failed delivery or failed cleanup can leave a token active. Check for unexpected `Passie-` entries in Proton and delete them. Clearing local data loses replay state. Provider-side sessions may outlive local process death.
- Session reuse across restarts, accounts with an additional Pass password, iOS integration and device-level end-to-end tests remain open. The normal Expo app excludes this module. Its existing manual transfer and consent flows remain separate.
- No upstream files are edited in place. The staging script adds the adapter to an isolated copy to reach the exact parent share identifier, reject partial inventories and reuse in-memory storage implementations. Audit these changes whenever the upstream revision changes.

## Reproduce

Use Node 22, Python 3.12+, Git, Rust 1.95, Android SDK 37, NDK 27.1.12297006 and a compatible JDK. Start at the repository root. The initial fetch contacts crates.io and Proton’s Rust registry. The test server is local and uses synthetic keys.

```sh
(cd cli && npm ci)
(cd app && npm ci && npm run check)
cd native/proton
export PASS_BUILD="$(mktemp -d)"
export PASS_SOURCE="$PASS_BUILD/pass-cli"
git clone https://github.com/protonpass/pass-cli.git "$PASS_SOURCE"
export CARGO_TARGET_DIR="$PASS_BUILD/target"
export CARGO_PROFILE_DEV_DEBUG=0
bash check.sh fetch
bash check.sh test
```

Test the recovery decisions separately with Kotlin 2.2 and a JDK.

```sh
kotlinc android/src/main/java/ie/getpass/proton/Pending.kt tests/PendingTest.kt -include-runtime -d "$PASS_BUILD/recovery.jar"
java -jar "$PASS_BUILD/recovery.jar"
```

For Android ARM64 on Linux, set `ANDROID_HOME` to the SDK directory. The lab app uses Android 11 or later. The build also resolves npm and Gradle dependencies. Generated sources, keys, build outputs and the upstream checkout stay outside the repository.

```sh
rustup target add aarch64-linux-android
export ANDROID_NDK_HOME="$ANDROID_HOME/ndk/27.1.12297006"
ndk="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64"
export CC_aarch64_linux_android="$ndk/bin/aarch64-linux-android24-clang"
export CXX_aarch64_linux_android="$ndk/bin/aarch64-linux-android24-clang++"
export AR_aarch64_linux_android="$ndk/bin/llvm-ar"
export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$CC_aarch64_linux_android"
export BINDGEN_EXTRA_CLANG_ARGS_aarch64_linux_android="--sysroot=$ndk/sysroot --target=aarch64-linux-android24"
bash check.sh android
bash check.sh bindings
bash prepare-android.sh
# In the printed lab directory
cd app/android
./gradlew :app:assembleDebug
```

The generator emits Kotlin and Swift interfaces. Only Android has a host implementation. An APK from this command requires Metro and is for development only. The Android package is `ie.getpass.issuerlab`. Use an isolated device to avoid collisions between apps handling the same custom scheme.

### Offline Android emulator check

The lab entry mounts the single review screen directly. Passie validates requests through React Native Linking. This avoids a development router error page that exposed request text. Use synthetic fixtures only. Keep all credentials and real accounts off the test device.

To test without Metro on an API 34 emulator that advertises ARM64 support, start in the generated lab app directory containing package.json. Use a fresh scratch directory. The legacy packaging flag lets Android extract the ARM libraries.

```sh
mkdir -p android/app/src/debug/assets
npx --no-install expo export:embed --entry-file lab-entry.js --platform android --dev true --minify false --bundle-output android/app/src/debug/assets/index.android.bundle --assets-dest android/app/src/debug/res
cd android
./gradlew :app:assembleDebug -Pexpo.useLegacyPackaging=true
```

Install the debug APK on the isolated emulator. Open a synthetic item request from a cold start, then while the home screen is open. Check that the expected scope is visible and the raw link stays hidden. While reviewing a request, open a different link and confirm the first request remains on screen. Reject and confirm the home screen returns.

Before distribution, verify the external login and deletion lifecycle with Proton, audit the full owner-session and local journal implementation, exercise real Android biometric prompts and interruption recovery, and resolve all third-party licence and source obligations. See [third-party notices](../../THIRD_PARTY_NOTICES.md).
