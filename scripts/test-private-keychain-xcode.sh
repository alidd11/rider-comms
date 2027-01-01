#!/usr/bin/env bash
# A focused Apple-hosted baseline: standard Xcode simulator signing, no invented
# application ID, custom keychain group, Apple account, profile or production key.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
base="${1:?fresh absolute evidence directory}"
sim="${2:?fresh simulator UDID}"
[[ "$(uname -s)" = Darwin && "$(uname -m)" = arm64 && "$base" = /* && ! -e "$base" && "$sim" =~ ^[0-9A-Fa-f-]{36}$ ]]
mkdir -p "$base"
exec > >(tee "$base/apple-receipt.txt") 2>&1
bundle=uk.co.btslabs.private-mls-smoke.synthetic
project="$root/scripts/private-mls-apple-fixture/KeychainPreflight.xcodeproj"
xcodebuild -version
xcrun simctl bootstatus "$sim" -b
if xcrun simctl get_app_container "$sim" "$bundle" data >/dev/null 2>&1; then echo 'Unexpected installed fixture'; exit 1; fi
# Only the simulator SDK is allowed; no -allowProvisioningUpdates or real team.
xcodebuild -project "$project" -target PrivateMLSSmoke -configuration Debug -sdk iphonesimulator ARCHS=arm64 ONLY_ACTIVE_ARCH=YES CONFIGURATION_BUILD_DIR="$base/products" OBJROOT="$base/obj" SYMROOT="$base/sym" build
app="$base/products/PrivateMLSSmoke.app"
# Real Xcode-generated signing and entitlements, not hand-crafted or re-signed.
/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Info.plist" | grep -Fx "$bundle"
xcrun vtool -show-build "$app/PrivateMLSSmoke" | tee "$base/simulator-build.txt"
grep -Eq 'platform[[:space:]]+IOSSIMULATOR([[:space:]]|$)' "$base/simulator-build.txt"
codesign --verify --strict "$app"
codesign -d --entitlements - "$app" > "$base/xcode-entitlements.plist"
# Record only generated entitlement keys and synthetic identity; fail if a real
# team, unrelated group, or broad wildcard got into the fixture.
python3 - "$base/xcode-entitlements.plist" "$bundle" <<'PY'
import plistlib, sys, pathlib
raw=pathlib.Path(sys.argv[1]).read_bytes(); ent=plistlib.loads(raw) if raw.strip() else {}; bundle=sys.argv[2]
assert isinstance(ent,dict)
assert not ent.get('com.apple.developer.team-identifier'), 'Unexpected team'
for key in ('application-identifier','com.apple.application-identifier'):
    if key in ent: assert ent[key] == bundle or ent[key] == '.'+bundle, 'Unexpected app identity'
for group in ent.get('keychain-access-groups',[]): assert group in (bundle,'.'+bundle), 'Unexpected keychain group'
assert not ent.get('com.apple.security.application-groups'), 'Unexpected application group'
print('XCODE_GENERATED_SIMULATOR_ENTITLEMENTS_VERIFIED',sorted(ent))
PY
xcrun simctl install "$sim" "$app"
trap 'xcrun simctl terminate "$sim" "$bundle" >/dev/null 2>&1 || true; xcrun simctl uninstall "$sim" "$bundle" >/dev/null 2>&1 || true' EXIT
container="$(xcrun simctl get_app_container "$sim" "$bundle" data)"
marker="$container/Documents/keychain-platform-result.txt"
[[ ! -e "$marker" ]]
if ! xcrun simctl launch "$sim" "$bundle"; then
  echo 'PRIVATE_MLS_KEYCHAIN_PLATFORM_FAIL STAGE=xcode-simulator-launch'
  # Narrowly scoped synthetic launch diagnostics; no general device logs.
  xcrun simctl spawn "$sim" log show --last 2m --style compact --predicate 'eventMessage CONTAINS "uk.co.btslabs.private-mls-smoke.synthetic"' | tail -60 > "$base/synthetic-launch-log.txt" || true
  exit 1
fi
for _ in $(seq 1 30); do
  if [[ -f "$marker" ]]; then cat "$marker" | tee "$base/keychain-platform-result.txt"; break; fi
  sleep 1
done
test -s "$base/keychain-platform-result.txt"
grep -Fx 'PRIVATE_MLS_KEYCHAIN_PLATFORM_PASS' "$base/keychain-platform-result.txt"
