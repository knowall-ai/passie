#!/usr/bin/env bash
# Assemble a separate Android-only lab app outside the repository.
set -euo pipefail
cd "$(dirname "$0")"
: "${PASS_BUILD:?Set PASS_BUILD to the scratch directory}"
: "${CARGO_TARGET_DIR:?Use the target directory from check.sh android}"
: "${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK}"
work=$(mktemp -d "$PASS_BUILD/android.XXXXXX")
echo "Lab build in $work"
app="$work/app"
module="$app/modules/passie-proton"
mkdir -p "$module" "$work/packages"
cp -R ../../packages/protocol "$work/packages/"
cp -R ../../app/{src,assets,.npmrc,package.json,package-lock.json,app.json,tsconfig.json} "$app/"
cp lab-entry.js "$app/"
cp -R android expo-module.config.json "$module/"
sourceDir="$module/android/src/main"
mkdir -p "$sourceDir/jniLibs/arm64-v8a"
cp "$CARGO_TARGET_DIR/aarch64-linux-android/debug/libpass.so" "$sourceDir/jniLibs/arm64-v8a/"
cp -R "$PASS_BUILD/bindings/uniffi" "$sourceDir/java/"
cd "$app"
node <<'JS'
const pkg = require('./package.json');
pkg.main = 'lab-entry.js';
require('fs').writeFileSync('package.json', JSON.stringify(pkg));
const config = require('./app.json');
const {expo} = config;
expo.android.package = 'ie.getpass.issuerlab';
expo.name = 'Passie Lab';
delete expo.extra.eas;
delete expo.owner;
require('fs').writeFileSync('app.json',JSON.stringify(config));
JS
npm ci --prefer-offline --no-audit --no-fund
export EXPO_OFFLINE=1
npx --no-install expo prebuild --platform android --no-install
# Match the platform biometric prompt API and the only compiled ABI.
printf '\nandroid.minSdkVersion=30\nreactNativeArchitectures=arm64-v8a\n' >> android/gradle.properties
# This scratch project contains a privileged research client. Forbid release tasks.
cat >>android/app/build.gradle <<'GRADLE'

gradle.taskGraph.whenReady { graph ->
  if (graph.allTasks.any { it.project == project && it.name.toLowerCase().contains('release') }) {
    throw new GradleException("Passie issuer lab cannot build release artifacts")
  }
}
GRADLE
