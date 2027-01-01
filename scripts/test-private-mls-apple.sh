#!/usr/bin/env bash
# Standalone synthetic Apple proof. Requires pre-provisioned Apple Silicon CI, not Expo.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
base="${1:?fresh absolute evidence directory}"
sim="${2:?UDID of available iOS simulator}"
[[ "$(uname -s)" = Darwin && "$(uname -m)" = arm64 ]]
[[ "$base" = /* && ! -e "$base" ]]
[[ "$sim" =~ ^[0-9A-Fa-f-]{36}$ ]]
export RUSTUP_TOOLCHAIN=1.101.0 CARGO_BUILD_JOBS=2 CARGO_INCREMENTAL=0 IPHONEOS_DEPLOYMENT_TARGET=16.4
export CARGO_TARGET_DIR="$base/target"
mkdir -p "$base"
exec > >(tee "$base/apple-receipt.txt") 2>&1
rustc --version
cargo --version
node --version
xcodebuild -version
test "$(rustc --version | awk '{print $2}')" = 1.101.0
rustup target list --installed | grep -Fx aarch64-apple-ios
rustup target list --installed | grep -Fx aarch64-apple-ios-sim
# The Rust standard library includes LLVM bitcode produced by Rust's LLVM.
# Apple's older LLVM nm rejects it before any Swift link can be attempted.
# Use the symbol reader shipped with the same pinned Rust compiler instead.
host="$(rustc -vV | sed -n 's/^host: //p')"
[[ "$host" == aarch64-apple-darwin ]]
rust_nm="$(rustc --print sysroot)/lib/rustlib/$host/bin/llvm-nm"
test -x "$rust_nm"
"$rust_nm" --version
shasum -a 256 mobile/native-private-mls/Cargo.lock mobile/native-private-mls/sqlcipher-source/Cargo.lock mobile/native-private-mls-ffi/Cargo.lock
headers="$root/mobile/native-private-mls-ffi/include"
fixture="$root/scripts/private-mls-apple-fixture/Smoke.swift"
grant_fixture="$root/scripts/private-mls-apple-fixture/GrantSmoke.swift"
grant_verifier="$root/mobile/native-private-mls-ffi/apple-staging/NativeSessionGrantVerifier.swift"
storage_custody="$root/mobile/native-private-mls-ffi/apple-staging/NativeMlsStorageCustody.swift"
custody_fixture="$root/scripts/private-mls-apple-fixture/CustodySmoke.swift"
committed_verifier="$root/mobile/native-private-mls-ffi/apple-staging/NativeCommittedMetadataVerifier.swift"
committed_smoke="$root/scripts/private-mls-apple-fixture/CommittedMetadataSmoke.swift"
committed_vector="$root/scripts/private-mls-apple-fixture/CommittedMetadataVector.swift"
# Use the exact Xcode-generated simulator signing proven by the independent
# Keychain baseline. Keep the real probe ahead of expensive Rust builds.
bundle=uk.co.btslabs.private-mls-smoke.synthetic
/bin/bash "$root/scripts/test-private-keychain-xcode.sh" "$base/keychain-platform" "$sim"
cp "$base/keychain-platform/keychain-platform-result.txt" "$base/keychain-platform-result.txt"
cp "$base/keychain-platform/xcode-entitlements.plist" "$base/keychain-preflight-entitlements.plist"
grep -Fx 'PRIVATE_MLS_KEYCHAIN_PLATFORM_PASS' "$base/keychain-platform-result.txt"
# The baseline EXIT trap must have removed its disposable app.
if xcrun simctl get_app_container "$sim" "$bundle" data >/dev/null 2>&1; then
  echo 'Preflight container still installed.' >&2; exit 1
fi
for pair in ios:aarch64-apple-ios:iphoneos:arm64-apple-ios16.4 ios-sim:aarch64-apple-ios-sim:iphonesimulator:arm64-apple-ios16.4-simulator; do
  IFS=: read -r platform target sdk swift_target <<< "$pair"
  mobile/native-private-mls/build-patched-sqlcipher.sh "$platform" "$base/sqlcipher-$platform"
  export SQLCIPHER_LIB_DIR="$base/sqlcipher-$platform/lib"
  export SQLCIPHER_INCLUDE_DIR="$base/sqlcipher-$platform/include"
  export SQLCIPHER_STATIC=1 PKG_CONFIG_ALLOW_CROSS=1
  export PKG_CONFIG_PATH="$SQLCIPHER_LIB_DIR/pkgconfig"
  cargo build --locked --release --target "$target" --manifest-path mobile/native-private-mls-ffi/Cargo.toml
  lib="$CARGO_TARGET_DIR/$target/release/librider_private_mls_ffi.a"
  test -s "$lib"
  # Apple lipo -verify_arch consumes the remaining arguments as architecture
  # names; the file must precede the command (verified by hosted Xcode 26.6).
  xcrun lipo "$lib" -verify_arch arm64
  [[ "$(xcrun lipo "$lib" -archs)" == arm64 ]]
  "$rust_nm" --extern-only --defined-only --format=bsd "$lib" > "$base/$platform-symbols.txt"
  for symbol in open call buffer_copy buffer_destroy destroy preview_v1 verify_committed_context_v1 install_voice_epoch_v2; do
    grep -Eq " [Tt] _rc_mls_${symbol}$" "$base/$platform-symbols.txt"
  done
  if grep -Eq ' [Tt] _rc_mls_install_voice_epoch_v1$' "$base/$platform-symbols.txt"; then
    echo 'Obsolete private voice installation ABI unexpectedly exported' >&2; exit 1
  fi
  sdkpath="$(xcrun --sdk "$sdk" --show-sdk-path)"
  # This builds an actual Swift executable against each Rust static library,
  # rather than only checking the archive/Clang header. No signing is used.
  xcrun --sdk "$sdk" swiftc -swift-version 5 -parse-as-library -target "$swift_target" -sdk "$sdkpath" \
    -I "$headers" "$fixture" "$grant_fixture" "$grant_verifier" "$storage_custody" "$custody_fixture" "$committed_verifier" "$committed_smoke" "$committed_vector" "$lib" -framework UIKit -framework Security -framework CoreFoundation -framework CryptoKit \
    -o "$base/$platform-smoke"
  xcrun vtool -show-build "$base/$platform-smoke" | tee "$base/$platform-build.txt"
  expected=IOS
  [[ "$platform" == ios-sim ]] && expected=IOSSIMULATOR
  grep -Eq "platform[[:space:]]+$expected([[:space:]]|$)" "$base/$platform-build.txt"
  shasum -a 256 "$lib" "$base/$platform-smoke"
done
xcodebuild -create-xcframework \
  -library "$CARGO_TARGET_DIR/aarch64-apple-ios/release/librider_private_mls_ffi.a" -headers "$headers" \
  -library "$CARGO_TARGET_DIR/aarch64-apple-ios-sim/release/librider_private_mls_ffi.a" -headers "$headers" \
  -output "$base/RiderPrivateMLSFFI.xcframework"
find "$base/RiderPrivateMLSFFI.xcframework" -type f -exec shasum -a 256 {} \;
# Validate packaged slices and byte-identical headers/archives; import/link
# above used these precise source archives and headers, not cached binaries.
python3 - "$base/RiderPrivateMLSFFI.xcframework" "$CARGO_TARGET_DIR" "$headers" <<'PYTHON'
import hashlib, pathlib, plistlib, sys
root, target, headers = map(pathlib.Path, sys.argv[1:])
info = plistlib.loads((root / "Info.plist").read_bytes())
items = info["AvailableLibraries"]
assert len(items) == 2
assert {(x["SupportedPlatform"], x.get("SupportedPlatformVariant")) for x in items} == {("ios", None), ("ios", "simulator")}
for item in items:
    assert item["SupportedArchitectures"] == ["arm64"]
    variant = item.get("SupportedPlatformVariant")
    rust = "aarch64-apple-ios-sim" if variant == "simulator" else "aarch64-apple-ios"
    path = root / item["LibraryIdentifier"]
    assert hashlib.sha256((path / item["LibraryPath"]).read_bytes()).digest() == hashlib.sha256((target / rust / "release/librider_private_mls_ffi.a").read_bytes()).digest()
    for name in ("module.modulemap", "rider_private_mls.h"):
        assert (path / item["HeadersPath"] / name).read_bytes() == (headers / name).read_bytes()
PYTHON
# Build the actual linked simulator fixture using the verified standard Xcode
# target settings. No re-signing, fabricated identity, or real team/profile.
project="$root/scripts/private-mls-apple-fixture/FullMLSSmoke.xcodeproj"
simlib="$CARGO_TARGET_DIR/aarch64-apple-ios-sim/release/librider_private_mls_ffi.a"
test -s "$simlib"
xcodebuild -project "$project" -target PrivateMLSSmoke -configuration Debug -sdk iphonesimulator ARCHS=arm64 ONLY_ACTIVE_ARCH=YES CONFIGURATION_BUILD_DIR="$base/full-products" OBJROOT="$base/full-obj" SYMROOT="$base/full-sym" "OTHER_SWIFT_FLAGS=-parse-as-library -I $headers" "OTHER_LDFLAGS=$simlib" build
app="$base/full-products/PrivateMLSSmoke.app"
/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Info.plist" | grep -Fx "$bundle"
xcrun vtool -show-build "$app/PrivateMLSSmoke" | tee "$base/full-xcode-build.txt"
grep -Eq 'platform[[:space:]]+IOSSIMULATOR([[:space:]]|$)' "$base/full-xcode-build.txt"
codesign --verify --strict "$app"
codesign -d --entitlements - "$app" > "$base/full-fixture-entitlements.plist"
# Compare the generated entitlement sets exactly against the successful probe;
# on the verified runner this is the empty entitlement set.
python3 - "$base/keychain-preflight-entitlements.plist" "$base/full-fixture-entitlements.plist" <<'PYTHON'
import plistlib, sys, pathlib
sets=[]
for f in sys.argv[1:]:
    raw=pathlib.Path(f).read_bytes(); sets.append(plistlib.loads(raw) if raw.strip() else {})
assert sets[0] == sets[1], 'Full fixture generated entitlement mismatch'
print('FULL_XCODE_SIMULATOR_ENTITLEMENTS_MATCH_BASELINE')
PYTHON
# Independently confirm real linked Rust ABI in Xcode-built executable.
"$rust_nm" --defined-only --format=bsd "$app/PrivateMLSSmoke" > "$base/full-xcode-symbols.txt"
for symbol in open call buffer_copy buffer_destroy destroy preview_v1 verify_committed_context_v1 install_voice_epoch_v2; do
  # Linker may strip unused ABI functions; direct library export proof above
  # remains comprehensive. Only check functions actually used by this fixture.
  case "$symbol" in open|call|buffer_copy|destroy) grep -Eq " [Tt] _rc_mls_${symbol}$" "$base/full-xcode-symbols.txt";; esac
done
shasum -a 256 "$simlib" "$app/PrivateMLSSmoke"
# Fresh CI simulator only. Do not choose a user simulator or erase any device.
xcrun simctl bootstatus "$sim" -b
# No pre-existing fixture may satisfy the gate.
if xcrun simctl get_app_container "$sim" "$bundle" data >/dev/null 2>&1; then
  echo 'Fixture already installed; provide a fresh disposable CI simulator.' >&2; exit 1
fi
xcrun simctl install "$sim" "$app"
trap 'xcrun simctl terminate "$sim" "$bundle" >/dev/null 2>&1 || true; xcrun simctl uninstall "$sim" "$bundle" >/dev/null 2>&1 || true' EXIT
container="$(xcrun simctl get_app_container "$sim" "$bundle" data)"
marker="$container/Documents/private-mls-result.txt"
[[ ! -e "$marker" ]]
xcrun simctl launch "$sim" "$bundle"
for _ in $(seq 1 90); do
  if [[ -f "$marker" ]]; then
    cat "$marker" | tee "$base/simulator-result.txt"
    # Independently retain and verify only the two fixed synthetic signatures
    # if their stages completed, even if a later custody/ABI gate failed.
    signatures="$container/Documents/synthetic-vector-signatures.json"
    if [[ -s "$signatures" ]]; then
      cp "$signatures" "$base/synthetic-vector-signatures.json"
      node "$root/scripts/private-mls-apple-fixture/verify-apple-signatures.mjs" "$base/synthetic-vector-signatures.json" | tee "$base/cross-language-verification.txt"
    fi
    # Overall success still requires *all* runtime stages and independent Node.
    grep -Fx 'PRIVATE_MLS_SYNTHETIC_SMOKE_PASS' "$marker"
    test -s "$base/cross-language-verification.txt"
    grep -Fx 'PRIVATE_MLS_SYNTHETIC_NODE_CROSS_LANGUAGE_PASS' "$base/cross-language-verification.txt"
    exit 0
  fi
  sleep 1
done
echo 'No synthetic success marker before timeout' >&2
exit 1
