#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
: "${PASS_SOURCE:?Set PASS_SOURCE to a local checkout of protonpass/pass-cli}"
: "${PASS_BUILD:?Set PASS_BUILD to an empty scratch directory outside the repo}"
mkdir -p "$PASS_BUILD"
stage=$(mktemp -d "$PASS_BUILD/checkout.XXXXXX")/source
python3 stage.py "$PASS_SOURCE" "$stage"
root=$PWD
cd "$stage"
case "${1:-test}" in
  fetch)
    cargo fetch --locked
    cargo fetch --locked --manifest-path "$root/generator/Cargo.toml" ;;
  bindings)
    : "${CARGO_TARGET_DIR:?Use the target directory from check.sh android}"
    generator="$PASS_BUILD/generator"
    cargo build --locked --offline --manifest-path "$root/generator/Cargo.toml" --target-dir "$generator"
    "$generator/debug/passie-bindgen-probe" generate --library "$CARGO_TARGET_DIR/aarch64-linux-android/debug/libpass.so" \
      --language kotlin --language swift --metadata-no-deps --no-format --out-dir "$PASS_BUILD/bindings" ;;
  test)
    cargo test --locked --offline -p pass --features uniffi --lib --no-run --message-format=json > "$PASS_BUILD/tests.jsonl"
    binary=$(python3 -c 'import sys,json; print(next(x["executable"] for x in map(json.loads,sys.stdin) if x.get("executable") and x.get("profile",{}).get("test") and x["target"]["name"]=="pass"))' < "$PASS_BUILD/tests.jsonl")
    node "$root/interop.cjs" "$binary" ;;
  android) cargo rustc --locked --offline -p pass --features uniffi --target aarch64-linux-android --lib -- -C link-arg=-Wl,-z,max-page-size=16384 -C link-arg=-Wl,-z,common-page-size=16384 ;;
  *) exit 2;;
esac
