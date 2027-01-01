# Synthetic-only Apple hosted MLS smoke gate

This fixture is not included in Rider Comms or Social. It does not register
an Expo module, use production APIs, create user keys, use real accounts,
implement E2EE authority, or activate anything. No Xcode has been installed
or run locally. Apple compile/run remains unverified until the first
authorised hosted CI result.

Use the same pinned source commit and all three audited Cargo.lock files,
a provisioned Apple Silicon macOS CI runner, installed Xcode, official
Rust 1.101.0 with its matching llvm-tools component and aarch64-apple-ios and aarch64-apple-ios-sim targets, and a
fresh disposable available iPhone simulator (select exact UDID from
`xcrun simctl list devices available -j`). Do not target a user's simulator.
First run the pinned Linux RustSec audit of all three lockfiles. On the provisioned Apple runner, from repository root, run:

```sh
rustup toolchain install 1.101.0 --profile minimal --component llvm-tools
rustup target add --toolchain 1.101.0 aarch64-apple-ios aarch64-apple-ios-sim
bash scripts/test-private-mls-apple.sh "$RUNNER_TEMP/private-mls-apple-proof" "$DISPOSABLE_SIMULATOR_UDID"
```

This requires all eight exact C symbols, including separate preview, committed-context and V2 voice-install symbols, arm64 device and simulator archives,
real Swift compilation and linkage for each platform, platform metadata,
and packaging of the byte-identical xcframework headers and archives.
The device executable is unsigned and never installed. Only the disposable
simulator fixture uses a local ad hoc signature (no developer signing key).

The real standalone simulator app tests native CryptoKit fixture callbacks
on one OS thread, actual C ABI create/open, malformed preview, committed-context and voice-install refusal, MLS group creation, key package
generation, bounded output copies, database encryption header, duplicate
creation rejection, wrong-key reopen rejection, correct-key reopen,
persisted group identity, new key package and explicit handle destruction.
Only a fresh success marker after all assertions and temporary fixture
cleanup passes the script; launch or timeout alone never counts as success.
The synthetic authority and signing keys are test-only. A separate actual Apple
Keychain callback creates and reopens an encrypted SQLCipher fixture, refuses
wrong product/account, duplicate create, absent key and post-grant-invalidation
copies, then deletes only the unique synthetic item. No permission or trust is
granted in production. Full multi-device protocol proof remains in the host
test; actual iOS native session-authorized custody, Keychain access/revocation,
file protection under real lock, native transport and physical multi-device
voice/chat remain separate mandatory gates. No E2EE claims based on smoke.

Upload only private CI artifacts, not public builds. Preserve exact commit,
all lockfile/source/artifact SHA256s, SDK/toolchain/target, both symbol/platform
receipts, XCFramework inventory, Apple receipt and simulator-result marker.
Do not print raw key/fixture package or production identifiers. The script
removes its own fixture app from the disposable simulator.


The standalone fixture now also compiles the staged native session-grant
verifier and synthetic per-product Ed25519 authorities. Success requires
matching signed canonical grant and rejection of wrong audience, domain,
device/public key/session/nonce/generation/permission, noncanonical JSON,
bad signature, expired/overlong grant, absent context, replay, stale
generation and sign-out invalidation; separate Social audience/authority
cannot reuse a Rider grant. This does not install a production issuer,
authority key, pod, app module or native login. Actual Apple compilation
and simulator test still required.
