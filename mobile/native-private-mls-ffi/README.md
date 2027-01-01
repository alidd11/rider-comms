# Staged native MLS ABI — not active
This is a standalone Rust static library and C header, tested on Linux with
synthetic native callback implementations. No Expo module registration,
production transport, public JS API or iOS Keychain connection is included.
The existing staged iOS device Keychain module is a separate prerequisite.
Do not enable private chat/voice or make E2EE claims based on these files.

## Host proof
Use Rust 1.101.0 (official toolchain) and the committed lockfiles.
From repository root:

```sh
export CARGO_BUILD_JOBS=2
export CARGO_INCREMENTAL=0
export CARGO_PROFILE_DEV_DEBUG=0
export CARGO_PROFILE_TEST_DEBUG=0
base="$(mktemp -d)"
mobile/native-private-mls/build-patched-sqlcipher.sh linux "$base/sqlcipher"
export SQLCIPHER_LIB_DIR="$base/sqlcipher/lib" SQLCIPHER_INCLUDE_DIR="$base/sqlcipher/include" SQLCIPHER_STATIC=1
export PKG_CONFIG_PATH="$SQLCIPHER_LIB_DIR/pkgconfig"
cargo +1.101.0 test --locked --manifest-path mobile/native-private-mls/Cargo.toml
cargo +1.101.0 test --locked --manifest-path mobile/native-private-mls-ffi/Cargo.toml
cargo +1.101.0 build --locked --manifest-path mobile/native-private-mls-ffi/Cargo.toml
cc -Wall -Werror -x c -I mobile/native-private-mls-ffi/include -fsyntax-only - <<'C'
#include "rider_private_mls.h"
int main(void) { return 0; }
C
```

Both actual core/ABI tests use only temporary synthetic SQLCipher databases
and synthetic Ed25519 signing keys. On the cloud Linux host, both lockfiles
resolved from crates.io and the core, static library, C header and ABI test
built and passed with network disabled. This does not prove Apple compilation.

## Apple hosted CI build (NOT YET EXECUTED)
Use an authorised macOS runner with installed Xcode, official Rust 1.101.0,
matching llvm-tools (required to read Rust LLVM bitcode),
and these Rust targets, installed on CI only:
`aarch64-apple-ios`, `aarch64-apple-ios-sim` (Intel simulator optional and
separate, if needed). No local Mac Xcode installation and no EAS/Expo build.
Use minimum iOS 16.4 consistently. From repo root:

```sh
export CARGO_BUILD_JOBS=2 CARGO_INCREMENTAL=0
export IPHONEOS_DEPLOYMENT_TARGET=16.4
export CARGO_TARGET_DIR="$RUNNER_TEMP/rider-private-mls-target"
# Only on an appropriately provisioned authorised macOS CI runner:
for pair in ios:aarch64-apple-ios ios-sim:aarch64-apple-ios-sim; do
  platform="${pair%:*}"; target="${pair#*:}"
  mobile/native-private-mls/build-patched-sqlcipher.sh "$platform" "$RUNNER_TEMP/sqlcipher-$platform"
  export SQLCIPHER_LIB_DIR="$RUNNER_TEMP/sqlcipher-$platform/lib"
  export SQLCIPHER_INCLUDE_DIR="$RUNNER_TEMP/sqlcipher-$platform/include"
  export SQLCIPHER_STATIC=1 PKG_CONFIG_ALLOW_CROSS=1
  export PKG_CONFIG_PATH="$SQLCIPHER_LIB_DIR/pkgconfig"
  cargo +1.101.0 build --locked --release --target "$target" \
    --manifest-path mobile/native-private-mls-ffi/Cargo.toml
done
for target in aarch64-apple-ios aarch64-apple-ios-sim; do
  lib="$CARGO_TARGET_DIR/$target/release/librider_private_mls_ffi.a"
  test -s "$lib"
  xcrun lipo -info "$lib"
  host="$(rustc +1.101.0 -vV | sed -n 's/^host: //p')"
  rust_nm="$(rustc +1.101.0 --print sysroot)/lib/rustlib/$host/bin/llvm-nm"
  "$rust_nm" --extern-only --defined-only --format=bsd "$lib" > "$RUNNER_TEMP/$target-symbols.txt"
  for symbol in open call buffer_copy buffer_destroy destroy preview_v1 verify_committed_context_v1 install_voice_epoch_v2; do
    grep -Eq " [Tt] _rc_mls_${symbol}$" "$RUNNER_TEMP/$target-symbols.txt"
  done
  if grep -Eq ' [Tt] _rc_mls_install_voice_epoch_v1$' "$RUNNER_TEMP/$target-symbols.txt"; then exit 1; fi
done
test ! -e "$RUNNER_TEMP/RiderPrivateMLSFFI.xcframework"
xcodebuild -create-xcframework \
  -library "$CARGO_TARGET_DIR/aarch64-apple-ios/release/librider_private_mls_ffi.a" \
  -headers mobile/native-private-mls-ffi/include \
  -library "$CARGO_TARGET_DIR/aarch64-apple-ios-sim/release/librider_private_mls_ffi.a" \
  -headers mobile/native-private-mls-ffi/include \
  -output "$RUNNER_TEMP/RiderPrivateMLSFFI.xcframework"
```

CI must verify both slices' platform/architecture, each of the eight named
C symbols independently, xcframework/header/modulemap import with actual
Swift compiler, real linking of a small native test harness, SQLCipher
presence/encrypted file handling, and a native iOS/simulator test exercising
the ABI calls and native callbacks. Do not claim a working app just
because an archive or symbols exist. Pinned external SQLCipher native platform
linking (Security and CoreFoundation frameworks) needs Apple CI verification. Preserve the exact source SHA, all three
Cargo.lock SHA256, compiler/SDK/target versions, static library/xcframework
SHA256 manifest, full native build/test receipts and dependency/license
SBOM. Keep all artifacts in private CI and do not export a public build.
Signed privacy/export classification and independent security review remain.

## ABI and custody contracts
- Opaque numeric process-unique IDs never point to memory; all core/buffer
  handles are confined to the creating OS thread. Native must run all calls
  on a dedicated native thread (a serial GCD queue is not sufficient to
  guarantee an OS thread). Thread-owned state is bounded to eight cores and
  16 output buffers. Reentrant callback entry is rejected. C pointer memory
  validity, lifetime and non-overlap are caller responsibility; no pointer
  is retained except caller-supplied native callback context until destroy.
  PANIC invalidates all thread handles. Always explicitly destroy buffers
  and core on owning thread; core destroy also drops/zeroizes its outstanding
  outputs. Native copies of decrypted plaintext must be zeroed by native
  caller; do not log or expose these bytes through JS.
- Storage key callback receives metadata JSON
  `{create: boolean,rider_id:string,device_id:string}`; raw wire is empty.
  Return exactly 32 bytes from account/device-scoped, device-only native
  Keychain; native creates key only for explicit new encrypted DB creation,
  never on locked, missing-on-reopen, corrupt, inaccessible or invalid state.
  Key is only returned to this internal Rust-owned zeroizing buffer. Do not
  expose it or signing private material through JS.
- Signer callback receives fixed metadata string
  `rider-native-mls-sign-v1`, exact internal MLS payload in wire, returns
  exactly 64 bytes using the same device-only Ed25519 Keychain key matching
  the pinned registry record. There is no arbitrary sign ABI method. Native
  must restrict callback to trusted MLS operation/current session; do not
  expose callback to application JS.
- Authority callback receives tagged JSON metadata `op`: device, live_epoch,
  roster, can_stage, key_package_authorized, commit_accepted, welcome_accepted.
  Group is a raw byte array, exact epoch numbers and IDs are typed. For
  package/commit/welcome operation the exact original raw TLS bytes are
  passed separately (not reconstructed). Results are respectively exact
  device descriptor, unsigned epoch, exact distinct device-ID array, or
  verified boolean. Unavailable/invalid response fails closed.
  Native callback must read already-authenticated, current, account-scoped
  authority/pin snapshots; no blocking network while Rust holds database
  transaction, no authoritative trust from advisory relay directory alone.
  Production trusted epoch/roster/lease/receipt authority and pin integration
  remain unimplemented.
- Encrypted native state must be in an app-private, file-protected,
  device-only non-backup directory, bound to the specific account and
  registered device identity. Native logout locks/revokes access to the
  active session and destroys live handles but does NOT erase history or
  device keys. Only after authoritative account deletion confirmation,
  a separately audited deletion routine must erase the account's native
  identity keys, MLS DB and associated protected caches and backups.
  No destructive path is implemented here.
- ABI requests (metadata JSON): create_group {group}, key_package {}, pending/
  stage_add/stage_rekey/accept_pending/join/encrypt/decrypt {group,epoch},
  stage_remove {group,epoch,target}, apply_commit {group,epoch,actor}; every
  object also contains exact snake_case op. Unknown fields are rejected.
  Native caller supplies raw wire only for stage_add, join, apply_commit,
  encrypt/decrypt; all other payloads must be empty. Epoch rotates only with
  actual authoritative accepted receipt. Header defines output framing,
  numeric status, bounded sizes, and explicit destroy.

### Versioned internal candidate preview
The separate `rc_mls_preview_v1` preserves all existing callbacks, structure
layout, symbols and `rc_mls_call` operation contract. No production bridge
or generic JS opcode exists; no native activation. Metadata <=4096 bytes,
strict exact JSON fields: role (pending / commit / welcome), candidate_id,
plan_id, group (byte array), base_epoch, application_revision, actor (device
ID), operation (add/remove/rekey), target_device_id (explicit null for rekey),
old_roster/new_roster arrays (unique IDs, at most 20), claim_receipt_id
(explicit null except add), expected_context_digest (explicit null for
pending; exactly 32 bytes for commit/welcome).
Wire frame = three big-endian u32 lengths (Commit, Welcome, KeyPackage),
followed by exact bytes in that order. Commit nonempty, each <=1MiB;
Welcome and KeyPackage required only for add. No trailing bytes.

The independent preview callback (passed only for this call, no change to
the original callback struct) gets original metadata and exact frame with
the existing retained session context, one-byte output capacity. It must
authenticate exact current candidate/plan/application revision, roster,
scope, actor/device pins, claim receipt and exact raw payload. For retained
and target roles independently authenticate the signed candidate's expected
context digest; sponsor preview is used to compute it before candidate proof.
Return success only as byte 1 with out_len=1, otherwise reject. It must
not perform network I/O, retain pointers, or reenter the ABI. Ordinary
authority callbacks still independently supply live base and expected
rosters/device registry; the rollback-only core validates actual MLS
proposals, sender/Welcome key package and computed GroupContext.
Returns exactly 32 public digest bytes (owned native buffer), no epoch
promotion, private keys or plaintext. Peer-role digest mismatch fails after
rollback. Explicit destroy and owner-thread bounds remain identical.
Native session authorization, immutable authenticated authority, Apple
compilation and physical integration are not yet implemented/proven.

### Fixed-purpose native voice epoch installation
The separate `rc_mls_install_voice_epoch_v2` retains old callback layout,
the original core/buffer ABI and separate preview/committed-context symbols; it replaces the never-shipped V1 voice installer with no compatibility alias. No generic buffer,
secret-returning function or JS opcode exists for this path. Exact lease
JSON <=16384 bytes: lease_id, session_id, actor_rider_id, actor_device_id,
group byte array, epoch, application_revision, exact installed context_digest,
per-device binding_digest (both 32-byte arrays), room_generation, room_id, expires_at Unix seconds,
members sorted unique array of exact rider_id/device_id/participant_id
records. All fields required; core validates bounds, ownership, expires
within 60s, 2..20 exact active mapped members and current merged epoch.
The separately supplied voice_authority callback verifies the exact original
JSON against trusted native authenticated current session/pins/group/epoch/
application revision/independently verified committed metadata receipt binding,
roster/room generation and pending/block/revocation policy each time.
Return only successful length=1 byte=1, no wire bytes. Callback never
network/reentry/pointer retention. Native authority adapter remains unimplemented.

The separate native installer callback uses exact original metadata and
operation BEGIN=1 (create staged closed provider), KEY=2 (member index in
canonical roster, synchronous borrowed exactly 32 bytes), COMMIT=3
(recheck lease/generation, atomically complete provider while media gate
remains closed), ABORT=4 (destroy temporary provider including partial
failure). Non-KEY receives UINT32_MAX member index and NULL length-0 key.
Return 0 only on actual success. FFI returns status only with zero handle
and length. Status 8 native install failed (abort invoked), 9 native cleanup
unconfirmed (must keep native gate closed and discard session/provider).
Native callback uses the existing retained context and no pointer survives
the invocation. Any key copy must remain exclusively in the private native
cryptor; no generic JS-accessible provider, no logs or server, zero scratch.
No actual provider implementation or transport, no E2EE/first-frame claim.
Host test uses synthetic native callbacks and zeroizing fixture keys only;
actual Apple/Android cryptor compilation, first-frame gating, physical
headset/reconnect/rekey, session authorization and independent review remain.

### Native held-output fencing
The FFI checks the current exact device identity before calls, preview, voice
installation and every buffer copy. If the device is absent/inactive/changed,
the core is closed and all Rust-owned buffers are destroyed; explicit handle
destruction is still required before freeing callbacks. An observed stale or
unavailable group roster/epoch at copy also closes that native core and
invalidates every held result, not just the first stale buffer. Group outputs
bind the exact current roster; preview digest buffers bind both exact planned
rosters. No caller buffer is written on denial. This does not revoke already
copied plaintext or prove a native authority snapshot is fresh; the native
owner must independently verify current session/access generation and clear
its own copies synchronously on lifecycle changes. Host regressions use real
MLS authenticated ciphertext, simulated authority changes and actual ABI.

Native process-wide reservation additionally refuses competing live handles
for a registered device or canonical database path before key lookup, even
on another OS thread. Absolute path in the trusted native container is
required; existing-file create and missing/symlink/hard-link/special-file
reopen fail without requesting a new storage key. Failed opens release the
reservation; revoked handles retain it until explicit destroy so a stale
owner cannot coexist with a new one. This is in-process defensive fencing,
not a replacement for exclusive trusted native container ownership or
cross-process filesystem protection. Real SQLCipher host tests cover a
competing thread with the exact same synthetic key/identity, another device,
a second database path, aliases, and failed wrong-key retry.

### Voice installer final authority fence (staged)
Native COMMIT only completes a still-closed provider. Core revalidates the
exact current authenticated lease, installed MLS context, and roster after the
callback reports success; if revoked/replaced, it invokes ABORT instead of
returning success. ABORT must destroy only the named provider even when the
lease is no longer current, and must be idempotent and safe after COMMIT.
If teardown is unconfirmed, discard the session and keep both media directions
closed. This is a local status boundary, not a substitute for real media-path
first-frame and per-frame checks or the Apple/LiveKit integration.
