#!/usr/bin/env bash
# Proposed PRIVATE disposable CI job. Do not execute without explicit CI approval.
# Linux: ubuntu-24.04 (large runner). Apple: macos-26, installed Xcode 26.6 / iOS 26.5.
set -euo pipefail
export DEPOT_TOOLS_UPDATE=0
SDK=df1011beabae993c555f7c11a7a4b8e8fa62480d
BUILDER=717ec1dc5a94389d691e09cccaf3d7b3364fb4b7
DEPOT=e3c9f56cb18a39d0986507614bcd38d33d5aaeba
PATCHES="$(cd "$(dirname "$0")" && pwd)"
MODE="${1:?linux, apple or apple-test-only}"
TEST_ONLY=false
if [[ "$MODE" = apple-test-only ]]; then MODE=apple; TEST_ONLY=true; fi
JOB="${2:?fresh disposable absolute build directory}"
[[ "$JOB" = /* && ! -e "$JOB" && "$JOB" != / ]] || exit 2
mkdir -p "$JOB"
(cd "$PATCHES"; shasum -a 256 -c RECEIPT.sha256)
if [[ "$MODE" = linux ]]; then
  # The pinned builder target is specifically Ubuntu 24.04 on x86_64.
  # Reject other Linux distributions and ARM guests before fetching sources.
  [[ "$(uname -s)" = Linux && "$(uname -m)" = x86_64 ]] || exit 2
  python3 "$PATCHES/check_linux_platform.py" /etc/os-release
  TARGET=ubuntu-24.04_x86_64
elif [[ "$MODE" = apple ]]; then
  [[ "$(uname -s)" = Darwin && "$(uname -m)" = arm64 ]] || exit 2
  export DEVELOPER_DIR=/Applications/Xcode_26.6.app/Contents/Developer
  [[ -d "$DEVELOPER_DIR" ]] || exit 2
  xcodebuild -version | tee "$JOB/xcode-version.txt"
  TARGET=apple_prefixed
else
  exit 2
fi
# WebRTC upstream documents ~41 GB for a simple Linux debug checkout+build.
# Conservative private-job free-space floors, not measured exact peaks.
# Never delete hosted system/runtime/Xcode files to meet them.
if [[ "$MODE" = linux ]]; then MIN_FREE_GIB=60; else MIN_FREE_GIB=80; fi
df -h "$JOB"
FREE_KIB=$(df -Pk "$JOB" | awk 'NR==2 {print $4}')
[[ "$FREE_KIB" =~ ^[0-9]+$ ]]
if (( FREE_KIB < MIN_FREE_GIB * 1024 * 1024 )); then
  printf 'Insufficient free disk: require %s GiB for declared private vendor job.
' "$MIN_FREE_GIB" >&2
  exit 3
fi
# The successful MLS run observed 96 GiB free on this standard runner image.
# Recheck actual disk and the explicitly pinned installed toolchain/runtime on
# every new host before fetching the costly upstream checkout.
if [[ "$MODE" = apple ]]; then
  [[ "$(xcodebuild -version | sed -n '1p')" = 'Xcode 26.6' ]]
  [[ "$(xcodebuild -version | sed -n '2p')" = 'Build version 17F113' ]]
  xcrun simctl list -j runtimes | python3 -c 'import json,sys; r=json.load(sys.stdin)["runtimes"]; assert sum(x.get("identifier")=="com.apple.CoreSimulator.SimRuntime.iOS-26-5" and x.get("isAvailable") is True for x in r)==1, "pinned iOS 26.5 runtime missing"'
  xcrun simctl list -j devicetypes | python3 -c 'import json,sys; assert any(x.get("identifier")=="com.apple.CoreSimulator.SimDeviceType.iPhone-17" for x in json.load(sys.stdin)["devicetypes"]), "pinned iPhone 17 device type missing"'
fi
git init "$JOB/builder"
git -C "$JOB/builder" remote add origin https://github.com/webrtc-sdk/webrtc-build.git
git -C "$JOB/builder" fetch --no-tags --depth=1 origin "$BUILDER"
git -C "$JOB/builder" checkout --detach FETCH_HEAD
[[ "$(git -C "$JOB/builder" rev-parse HEAD)" = "$BUILDER" ]]
BUILD="$JOB/builder/build"
SOURCE="$BUILD/_source/$TARGET"
mkdir -p "$SOURCE/depot_tools"
git -C "$SOURCE/depot_tools" init
git -C "$SOURCE/depot_tools" remote add origin https://chromium.googlesource.com/chromium/tools/depot_tools.git
git -C "$SOURCE/depot_tools" fetch --no-tags --depth=1 origin "$DEPOT"
git -C "$SOURCE/depot_tools" checkout --detach FETCH_HEAD
[[ "$(git -C "$SOURCE/depot_tools" rev-parse HEAD)" = "$DEPOT" ]]
export PATH="$SOURCE/depot_tools:$PATH"
# DEPOT_TOOLS_UPDATE=0 intentionally prevents gclient from updating this
# immutable checkout. It also skips its implicit Python bootstrap. Explicitly
# initialise the pinned depot tools before fetching the expensive source tree.
# Do not opt out of the hermetic interpreter or permit a moving checkout.
export DEPOT_TOOLS_BOOTSTRAP_PYTHON3=1
DEPOT_TOOLS_DIR="$SOURCE/depot_tools" "$SOURCE/depot_tools/ensure_bootstrap"
[[ "$(git -C "$SOURCE/depot_tools" rev-parse HEAD)" = "$DEPOT" ]]
[[ -s "$SOURCE/depot_tools/python3_bin_reldir.txt" ]]
"$SOURCE/depot_tools/python-bin/python3" --version | tee "$JOB/depot-python-version.txt"
[[ "$(command -v gn)" = "$SOURCE/depot_tools/gn" ]]
[[ "$(command -v ninja)" = "$SOURCE/depot_tools/ninja" ]]
cd "$BUILD"
# Linux runner pre-provisioned with official pinned builder apt_install_x86_64.sh and apt_install_test_deps.sh.
# Run vendor fetch exactly once. Builder confirms same commit shared by webrtc-sdk/webrtc and livekit/libwebrtc.
if [[ "$MODE" = linux ]]; then
  python3 run.py build "$TARGET" --commit "$SDK" --webrtc-fetch --webrtc-nobuild --test --debug
else
  # The released apple_prefixed builder does not set target_os=["ios"] by
  # itself. Explicitly request the pinned iOS test runner dependency BEFORE
  # the sole builder sync; its copied .gclient then selects checkout_ios.
  printf '\ntarget_os = ["ios"]\n' >> "$BUILD/.gclient"
  git -C "$JOB/builder" diff -- build/.gclient > "$JOB/builder-ios-dependency.patch"
  python3 run.py build "$TARGET" --commit "$SDK" --webrtc-fetch
fi
SRC="$SOURCE/webrtc/src"
[[ "$(git -C "$SRC" rev-parse HEAD)" = "$SDK" ]]
[[ "$(git -C "$SRC" rev-parse HEAD^{tree})" = b6d31ee266e64d6405e90bead9a393e6f1c7ca41 ]]
[[ "$(git -C "$SRC/third_party/boringssl/src" rev-parse HEAD)" = b94d71f87ff943a617d77f3ff029f9a01a1ec6bc ]]
[[ "$(git -C "$SRC/third_party/libsrtp" rev-parse HEAD)" = a52756acb1c5e133089c798736dd171567df11f5 ]]
(cd "$SRC"; shasum -a 256 -c "$PATCHES/hosted-reference/crypto/PINNED.sha256")

[[ "$(git -C "$SOURCE/depot_tools" rev-parse HEAD)" = "$DEPOT" ]]
if [[ "$MODE" = apple ]]; then
  [[ "$(git -C "$SRC/build" rev-parse HEAD)" = be1a8f6dcd7df7e46320192c5e2f364e50d79bbf ]]
  [[ "$(git -C "$SRC/testing" rev-parse HEAD)" = 9b3d3d6543ec7bd1d15fbb60da594103d2720ac7 ]]
  [[ "$(git -C "$SRC/ios" rev-parse HEAD)" = 0ce1791c0e13727c7000ad373036713eefd10693 ]]
  (cd "$SRC"; shasum -a 256 -c "$PATCHES/hosted-reference/CHROMIUM_PINNED.sha256")
fi
# Reject upstream build compatibility patch overlaps or drift.
cd "$SRC"
shasum -a 256 -c "$PATCHES/CHANGED_PRE.sha256"
for patch_file in strict-audio-quarantine.patch cryptor-discard-and-audio-bounds.patch quarantine-native-propagation.patch strict-cryptor-and-delegate-quarantine.patch typed-crypto-completion-and-log-redaction.patch; do
  patch -F0 -p1 < "$PATCHES/$patch_file"
done
POST_RECEIPT="$PATCHES/CHANGED_POST.sha256"
shasum -a 256 -c "$POST_RECEIPT"
if [[ "$MODE" = linux ]]; then
  shasum -a 256 -c "$PATCHES/LINUX_EXTRA_PRE.sha256"
  for patch_file in native-pacer-executed-purge.patch native-pacer-ticket.patch native-rtp-final-quarantine.patch native-pcm-discontinuity.patch native-router-ownership.patch native-capture-generation.patch native-async-shutdown.patch; do
    patch --batch -F0 -p1 < "$PATCHES/$patch_file"
  done
  POST_RECEIPT="$PATCHES/LINUX_CHANGED_POST.sha256"
  shasum -a 256 -c "$POST_RECEIPT"
fi
if [[ "$MODE" = apple ]]; then
  # The upstream prefixed Apple builder missed 104 references across the
  # legacy renderer and SDK XCTest sources. Preserve rendering and all tests;
  # route the already-declared names through the same prefix macro.
  shasum -a 256 -c "$PATCHES/APPLE_PREFIX_PRE.sha256"
  patch -F0 -p1 < "$PATCHES/apple-objc-prefix-compat.patch"
  POST_RECEIPT="$PATCHES/APPLE_CHANGED_POST.sha256"
  shasum -a 256 -c "$POST_RECEIPT"
fi
git diff --binary > "$JOB/vendor-source-diff.patch"
gclient revinfo -a > "$JOB/synced-revision-manifest.txt"
# Confirm the same pinned tool wrappers can resolve their synced binaries
# before entering either build. Failure here must not be treated as a test pass.
"$SOURCE/depot_tools/gn" --version | tee "$JOB/gn-version.txt"
"$SOURCE/depot_tools/ninja" --version | tee "$JOB/ninja-version.txt"
if [[ "$MODE" = linux ]]; then
  cd "$BUILD"
  # Re-gen only, never re-fetch after local security patch.
  python3 run.py build "$TARGET" --commit "$SDK" --webrtc-nobuild --webrtc-gen --test --debug
  OUT="$BUILD/_build/$TARGET/debug/webrtc"
  # First required full-tree native compile of actual cryptor and new gtests.
  autoninja -C "$OUT" api/crypto:frame_crypto_transformer api/crypto:crypto_unittests
  autoninja -C "$OUT" rtc_unittests video_engine_tests pc:peerconnection_unittests modules:modules_unittests
  # Official builder expects test resources two dirs above executable.
  [[ -d "$SRC/resources" ]]
  ln -s "$SRC/resources" "$BUILD/_build/$TARGET/resources"
  # Exact target registration must be checked; passing 0 tests is a hard failure.
  "$OUT/rtc_unittests" --gtest_list_tests > "$JOB/rtc-tests.txt"
  "$OUT/video_engine_tests" --gtest_list_tests > "$JOB/audio-tests.txt"
  "$OUT/peerconnection_unittests" --gtest_list_tests > "$JOB/pc-tests.txt"
  python3 "$PATCHES/native_receipt.py" cryptor "$JOB/rtc-tests.txt" --registration-only
  python3 "$PATCHES/native_receipt.py" audio "$JOB/audio-tests.txt" --registration-only
  python3 "$PATCHES/native_receipt.py" peer "$JOB/pc-tests.txt" --registration-only
  "$OUT/modules_unittests" --gtest_list_tests > "$JOB/modules-tests.txt"
  python3 "$PATCHES/native_receipt.py" modules "$JOB/modules-tests.txt" --registration-only
  # Run all relevant ordinary legacy and strict cases together, not just new cases.
  "$OUT/rtc_unittests" --gtest_filter='FrameCryptor.*:DataPacketCryptor.*:CryptoOptionsTest.*:EphemeralKeyExchangeCipherGroupsTest.*' --gtest_output="xml:$JOB/cryptor-tests.xml"
  python3 "$PATCHES/native_receipt.py" cryptor "$JOB/rtc-tests.txt" "$JOB/cryptor-tests.xml" "$JOB/cryptor-tests.PASS.json"
  "$OUT/video_engine_tests" --gtest_filter='ChannelSendTest.*:ChannelReceiveTest.*:QuarantinedChannelSendTest.*:ChannelSendFrameTransformerDelegateTest.*:ChannelReceiveFrameTransformerDelegateTest.*:AudioCaptureGenerationTest.*:AudioAsyncShutdownTest.*:*AudioStateTest*.*' --gtest_output="xml:$JOB/audio-tests.xml"
  python3 "$PATCHES/native_receipt.py" audio "$JOB/audio-tests.txt" "$JOB/audio-tests.xml" "$JOB/audio-tests.PASS.json"
  "$OUT/peerconnection_unittests" --gtest_filter='*PeerConnectionInterfaceTest*.*CryptoOptions*:*PeerConnectionInterfaceTest*.*Quarantine*' --gtest_output="xml:$JOB/peer-tests.xml"
  python3 "$PATCHES/native_receipt.py" peer "$JOB/pc-tests.txt" "$JOB/peer-tests.xml" "$JOB/peer-tests.PASS.json"
  "$OUT/modules_unittests" --gtest_filter='TaskQueuePacedSenderTest.*:RtpRtcpImpl2Test.*:RtpSenderEgressTest.*:FineBufferTest.*:PacketRouterTest.*' --gtest_output="xml:$JOB/modules-tests.xml"
  python3 "$PATCHES/native_receipt.py" modules "$JOB/modules-tests.txt" "$JOB/modules-tests.xml" "$JOB/modules-tests.PASS.json"
  cd "$SRC"
else
  # Exact official builder's GN arguments, except scope is iOS only; no signing.
  # Build only device/sim slices (Apple Silicon and Intel sim), not other products.
  COMMON='enable_dsyms=true enable_libaom=true enable_stripping=true ios_enable_code_signing=false is_component_build=false is_debug=false rtc_build_examples=false rtc_enable_protobuf=false rtc_enable_symbol_export=true rtc_include_dav1d_in_internal_decoder_factory=true rtc_include_tests=false rtc_libvpx_build_vp9=true rtc_use_h264=false strip_absolute_paths_from_debug_symbols=true treat_warnings_as_errors=true use_rtti=true'
  # First build and ACTUALLY RUN the genuine Vendor SDK Objective-C XCTest.
  # Fail before spending on the release-slice builds if registration/execution
  # or machine capability is missing. No simulator runtime downloads.
  testout="$JOB/ios-sdk-tests"
  # Chromium's pinned test.gni defaults this arg to false. WebRTC's rtc_test
  # wrapper deliberately does not forward is_xctest and sets an XCTest module
  # for ordinary gtests. The global iOS XCTest switch selects the consuming
  # ios_xctest_test template and also creates the real SDK XCTest host.
  # Local reproduction with exact GN 2301 demonstrated false -> the same
  # unused assignment error; true -> both ordinary and real XCTest modules.
  TEST_COMMON="${COMMON/rtc_include_tests=false/rtc_include_tests=true} enable_run_ios_unittests_with_xctest=true"
  gn gen "$testout" --args="$TEST_COMMON target_os=\"ios\" target_environment=\"simulator\" target_cpu=\"arm64\" ios_deployment_target=\"13.0\""
  # Explicitly confirm the graph contains the intended native host and module
  # before starting the costly compiler. Never substitute another test target.
  gn desc "$testout" //sdk:sdk_unittests > "$JOB/ios-sdk-host-gn.txt"
  gn desc "$testout" //sdk:sdk_unittests_module > "$JOB/ios-sdk-module-gn.txt"
  [[ -s "$JOB/ios-sdk-host-gn.txt" && -s "$JOB/ios-sdk-module-gn.txt" ]]
  ninja -C "$testout" sdk:sdk_unittests -j 3
  python3 "$PATCHES/apple-sdk-simulator.py" "$testout" "$JOB/apple-sdk-simulator"
  [[ -s "$JOB/apple-sdk-simulator/PASS.json" ]]
  shasum -a 256 -c "$POST_RECEIPT"
  # Keep the actual test app, args and generated wrapper in their original
  # paths so xctestrun receipts remain valid. Remove only disposable object
  # intermediates, not any system/toolchain or archived test artifact.
  rm -rf -- "$testout/obj"
  python3 "$PATCHES/test_apple_sdk_simulator.py"
  if [[ "$TEST_ONLY" = true ]]; then
    shasum -a 256 -c "$POST_RECEIPT"
    [[ "$(git -C "$SOURCE/depot_tools" rev-parse HEAD)" = "$DEPOT" ]]
    printf '%s\n' 'PRIVATE_VENDOR_APPLE_XCTEST_PREREQUISITE_PASS' > "$JOB/PREREQUISITE_PASS.txt"
    exit 0
  fi
  df -h "$JOB"
  for spec in arm64:device arm64:simulator x64:simulator; do
    cpu="${spec%:*}"; environment="${spec#*:}"
    out="$JOB/ios-$cpu-$environment"
    gn gen "$out" --args="$COMMON target_os=\"ios\" target_environment=\"$environment\" target_cpu=\"$cpu\" ios_deployment_target=\"13.0\"" --ide=xcode
    ninja -C "$out" ios_framework_bundle -j 3
    # Retain exact built framework and symbols, discard only newly generated
    # build intermediates before the next architecture. Fail if symbols absent.
    slice="$JOB/slices/ios-$cpu-$environment"
    mkdir -p "$slice"
    cp -R "$out/LiveKitWebRTC.framework" "$slice/"
    if [[ -d "$out/LiveKitWebRTC.dSYM" ]]; then
      cp -R "$out/LiveKitWebRTC.dSYM" "$slice/"
    elif [[ -d "$out/LiveKitWebRTC.framework.dSYM" ]]; then
      cp -R "$out/LiveKitWebRTC.framework.dSYM" "$slice/LiveKitWebRTC.dSYM"
    else
      echo "missing dSYM for $spec" >&2; exit 4
    fi
    rm -rf -- "$out"
    df -h "$JOB"
  done
  NAME=LiveKitWebRTC
  SLICES="$JOB/slices"
  mkdir "$JOB/sim"
  cp -R "$SLICES/ios-arm64-simulator/$NAME.framework" "$JOB/sim/"
  lipo -create -output "$JOB/sim/$NAME.framework/$NAME" "$SLICES/ios-arm64-simulator/$NAME.framework/$NAME" "$SLICES/ios-x64-simulator/$NAME.framework/$NAME"
  cp -R "$SLICES/ios-arm64-simulator/$NAME.dSYM" "$JOB/sim/$NAME.framework.dSYM"
  lipo -create -output "$JOB/sim/$NAME.framework.dSYM/Contents/Resources/DWARF/$NAME" "$SLICES/ios-arm64-simulator/$NAME.dSYM/Contents/Resources/DWARF/$NAME" "$SLICES/ios-x64-simulator/$NAME.dSYM/Contents/Resources/DWARF/$NAME"
  mv "$SLICES/ios-arm64-device/$NAME.dSYM" "$SLICES/ios-arm64-device/$NAME.framework.dSYM"
  xcodebuild -create-xcframework -framework "$SLICES/ios-arm64-device/$NAME.framework" -debug-symbols "$SLICES/ios-arm64-device/$NAME.framework.dSYM" -framework "$JOB/sim/$NAME.framework" -debug-symbols "$JOB/sim/$NAME.framework.dSYM" -output "$JOB/$NAME.xcframework"
  cp LICENSE "$JOB/$NAME.xcframework/"
  lipo "$SLICES/ios-arm64-device/$NAME.framework/$NAME" -verify_arch arm64
  lipo "$JOB/sim/$NAME.framework/$NAME" -verify_arch arm64 x86_64
  grep -R -F strictAudioQuarantine "$JOB/$NAME.xcframework" --include='*.h'
  plutil -p "$JOB/$NAME.xcframework/Info.plist" > "$JOB/xcframework-slices.txt"
  printf '%s\n' 'Vendor ObjC configuration simulator tests passed; actual app link and real media E2EE remain REQUIRED.' > "$JOB/APP_NATIVE_E2EE_PROOF_REQUIRED"
  cd "$JOB"
  zip --symlinks -9 -r "$NAME.xcframework.zip" "$NAME.xcframework"
  shasum -a 256 "$NAME.xcframework.zip" > "$NAME.xcframework.zip.sha256"
  cd "$SRC"
fi
shasum -a 256 -c "$POST_RECEIPT"
[[ "$(git -C "$SOURCE/depot_tools" rev-parse HEAD)" = "$DEPOT" ]]
if [[ "$MODE" = linux ]]; then
  printf '%s\n' 'PRIVATE_VENDOR_LINUX_QUARANTINE_PREREQUISITE_PASS' > "$JOB/LINUX_PREREQUISITE_PASS.txt"
fi
