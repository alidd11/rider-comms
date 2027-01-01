# Staged native MLS core — not active
This is a Linux-host-tested, native-oriented Rust library, not an operational
private chat/voice service. No production caller exists. The product must
not advertise E2EE based on this crate.

- OpenMLS 0.10.0, RustCrypto/traits 0.7.0, SQLite storage 0.4.0, TLS codec 0.5.0
  and rusqlite 0.41.1 pinned. Cargo.lock pins the entire registry graph.
  OpenMLS's Oct 2026 nested-extension recursion advisory is patched in
  0.8.2/0.9.1 and later; see upstream GHSA-gc79-23g3-8g52. Re-audit
  the complete dependency graph and licenses before shipping.
- Uses fixed MLS X25519/AES128GCM/SHA256/Ed25519 ciphersuite and upstream
  MLS cryptography; the native signer must match the registered device
  public key. Core verifies signer possession using a domain-scoped random
  challenge and verifies every roster credential's canonical account/device
  identity and signature key against a mandatory authenticated authority.
- No private signing key is imported/exported by the core; Rust Signer is
  an internal native capability only. Native wrapper must restrict it to
  this trusted MLS core and active session/custody context; do not expose
  arbitrary signing to JS or accept private keys through application data.
- Authority MUST verify peer key pins independently of the untrusted relay,
  enforce exact current roster and epoch, single-use KeyPackage leases,
  and authenticated exact commit/welcome receipts. It is not implemented
  here. Existing staged backend directory is advisory, not this authority.
  No production lease/epoch/transport exists. Never use a bare relay
  response as sufficient proof. Host tests provide fixture authority only.
- Encrypted SQLCipher 4.22.0 storage: direct key PRAGMA before schema reads,
  exact SQLCipher and SQLite version check, actual encrypted page authentication on reopen,
  identity binding, no plaintext or memory fallback, immediate SQLite
  transaction for each operation, fresh group reload every time,
  persistent pending-commit outbox, exact authenticated receipt before
  merge. Corrupt/wrong keys fail; creation explicitly refuses existing file,
  and an incomplete first creation cannot silently recreate.
- Native storage directory must be private, non-backup, device-only with
  platform file protection and explicit Keychain custody of a high entropy
  random database key, app/session/device scoping, secure deletion/retention
  and antirollback authority. SQLCipher host proof does not prove iOS
  filesystem/Keychain/linkage/privacy.
- KeyPackage creation has ten-minute validity with 60-second clock skew,
  exact one-use authorized lease callback, local sponsor-use tombstone until
  expiry; OpenMLS's sender/recipient state provides the actual protocol.
  Global lease freshness and expiry must be enforced by authenticated native
  product admission; no globally trusted provider currently exists.
- No public/legacy fallback, no application messages during pending epoch
  changes, no previous-epoch sharing; message send/decrypt requires exact
  live epoch/current active roster. Revoked member removal must complete
  rekey before traffic resumes. Offline, revoked, unknown or unverifiable
  device causes rejection.
- Product still needs message delivery/outbox acknowledgement, secure
  device transfer/recovery, native FFI and Apple builds, real physical
  private-chat/voice integration, trust/epoch authority, independent crypto
  review, disclosure/compliance, dependency audit and native SBOM.
  Never connect existing cleartext routes quietly.

## Host test
Requires official Rust 1.101.0, a C compiler, pkg-config and OpenSSL development headers.
From repository root, using a new temporary directory:

```sh
export CARGO_BUILD_JOBS=2 CARGO_INCREMENTAL=0 CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0
base="$(mktemp -d)"
mobile/native-private-mls/build-patched-sqlcipher.sh linux "$base/sqlcipher"
export SQLCIPHER_LIB_DIR="$base/sqlcipher/lib"
export SQLCIPHER_INCLUDE_DIR="$base/sqlcipher/include"
export SQLCIPHER_STATIC=1
export PKG_CONFIG_PATH="$SQLCIPHER_LIB_DIR/pkgconfig"
cargo test --locked --manifest-path mobile/native-private-mls/Cargo.toml
cargo build --locked --manifest-path mobile/native-private-mls/Cargo.toml --bin validate-key-package
```

The upstream OpenMLS SQLite storage 0.4.0 requires rusqlite ^0.41. The
bundled-sqlcipher feature of libsqlite3-sys 0.39.1 pins vulnerable
sqlcipher-src 419.0.6 (RUSTSEC-2026-0502). Instead, use its documented
external SQLCipher linkage and independently pinned upstream source crate
422.0.0. There are no local edits to the cryptographic source. The upstream
crate checksum is locked in sqlcipher-source/Cargo.lock; audit all lockfiles
including this separate source-only lock. No system SQLCipher fallback.
Build script requires explicit static library and include paths; runtime
also verifies exact versions 4.22.0 and 3.55.0. Confirm source and output
checksums and archive those alongside compiler and lockfile receipts. Host test uses synthetic Ed25519
signers, synthetic verified directory/authority and temporary SQLCipher
databases; no live user, server, keys, or network.

Exact host test exercises authentic three-party MLS add, genuine messages
in both directions, further admission, strict receipt/epoch and lease
checks, invalid-signature/credential and wrong-key rejection, replay state
persisted through reopen, wrong roster transactional failure/rollback,
revocation and self-rekey, stale epoch rejection, and disk ciphertext.
No Xcode/iOS build or Expo allowance was used.

## Rollback-only candidate preview (staged host prerequisite)
The separate `PreviewAuthority` returns an independently authenticated
candidate plan bound to candidate and plan UUID, exact group/base epoch,
current application revision, sponsor, exact old/new roster and operation,
exact Commit and (only for add) Welcome, claim receipt and claimed public
KeyPackage bytes. Authority must bind this to the current application scope,
active registry, authenticated device pins and actual claim receipt; a
plain relay response or a JS-provided plan is not authority. No production
adapter or native ABI operation for this exists.

- Sponsor previews persisted pending Commit/Welcome exactly; retained other
  members process exact authorized Commit and verify real MLS sender, old
  roster, sole permitted add/remove proposal or no rekey proposal, and
  exact new roster; new target processes exact authorized Welcome (not old
  Commit), verifies its real MLS author and actual sole KeyPackage ref
  against claimed TLS KeyPackage, and validates exact next roster/own leaf.
- Every operation requires the still-live **base** epoch; candidate next
  epoch is not granted, and a single-survivor change is rejected. All MLS
  mutation is inside a SQLCipher transaction with explicit successful
  rollback before returning the result; sponsor pending state, recipient
  ratchets, group creation and KeyPackage consumption remain unchanged.
- Context digest = SHA256(UTF8 ASCII domain
  `rider-comms:private-mls-group-context:v1` followed by NUL, u32 big-endian
  TLS byte length, then upstream canonical TLS GroupContext). This is
  exact real GroupContext: protocol version, ciphersuite, group ID, next
  epoch, tree hash, confirmed transcript hash and full extensions, using
  production OpenMLS serialization. Compare identical 32-byte output from
  independent devices, encode unpadded base64url for candidate envelope.
  Neither content keys nor raw MLS secret state are returned.
- Successful previews are repeatable at the same still-live base epoch;
  after final accepted epoch advances, old candidate replay is rejected.
  Existing final merge/join APIs still require distinct exact accepted
  receipt and already-live next epoch. Preview does not sign acknowledgements
  or promote epoch, and cannot enable chat/voice.
- Host synthetic three-rider test verifies all three contexts match,
  wrong actor/package/roster/revoked/tampered/role/revision/stale candidate
  fail, successful and failed preview remains rollback-only after encrypted
  reopen, and normal accepted admission, removal, rekey and message
  encryption/decryption continue. Native custody/authority and transport
  integration, race handling, Apple build and independent review remain.

## Native-only MLS voice epoch installer (staged host prerequisite)
Fixed-purpose current merged OpenMLS exporter, not a voice transport or
production authority. Caller must independently authenticate the exact
current native session/device, signed private group/epoch, room ID and
shared lowercase room-generation UUID, live membership/block policy,
device pins and unique participant mapping. A lease expires within 60s,
includes exact sorted active 2..20-member roster and is revalidated before
each key and after successful rollback. Authority must issue **no lease**
while any group transition is pending, including on a retained endpoint
that has not received the pending change; local pending state is checked
again by the core. The actual provider must close on lease/epoch change.
Public Nearby never uses this exporter; no fallback to unencrypted voice.

Label `rider-comms:mls-voice-key:v2`; context compact canonical UTF8 JSON
array ["rider-comms:private-voice-context:v2", canonical unpadded base64url
group ID, epoch decimal string, application revision decimal, canonical
base64url installed GroupContext digest, room generation UUID, opaque room ID,
sender rider ID, sender device UUID, sender participant ID]. The independent
per-device committed metadata binding digest is validated by native authority
but intentionally excluded from the common sender derivation. No V1
installer remains in the staged ABI. All identifiers are bounded ASCII,
group bytes validated 16..64. All current authorized endpoints derive
32-byte material for each sender independently using standardized
OpenMLS `MlsGroup::export_secret` on *merged* state only. The upstream
`ExportedSecret<GroupExport>` contains zeroizing SecretVLBytes and provides
borrowed bytes; no raw extraction/copy returned by the core. This does not
prove native frame cryptor key-size compatibility or prevent malicious
authorized group members impersonating a sender; all members know MLS state.

Native installer begins a private closed temporary provider, receives only
synchronous borrowed 32-byte key for each exact verified member, then commits
complete provider to still-closed gate only after successful rollback and
fresh authority. Any begin/install/commit failure or core/lease failure after
begin invokes abort, destroying staged provider. Provider must close/fence
native generation and recheck lease atomically at commit; key material must
not enter JS-accessible provider registry, generic buffers, JSON, logs or
server. Native must zero scratch, and its actual SDK teardown remains
unverified. The core does not start publishing/capture or playback.

Actual host tests with synthetic MLS group members verify equal per-sender
key material across two/three endpoints, separation by sender, room,
generation, epoch; revoked, stale, pending, wrong membership/participant,
expiry, signer and installer failure rejection. No production caller exists;
native custody, first-frame encryption/decryption gate, physical audio,
authority and independent security/privacy review remain required.

The local committed-context verifier reads the actual persisted OpenMLS GroupContext
from the same authenticated SQLCipher transaction as the active group, rejects
preview-only/pending/stale/mismatched roster and wrong signer, and returns only
status through the native ABI. V2 voice install requires that exact context and
independently authenticated per-device scope binding before BEGIN and before COMMIT.
A native status is not a remote attestation or production grant.

SQLCipher 4.22 must be built with both upstream init hooks, including
`SQLITE_EXTRA_INIT_MUTEXED=sqlcipher_extra_init`. The non-mutexed build reproduced
`sqlcipher not initialized` under concurrent first opens. The core checks the
actual compile option after setting the DB key and refuses a wrong build.
The fresh-process cold-start test launches 16 synchronized encrypted create/reopen
operations without changing crypto code or loosening any test threshold.

### Durable native voice generation reservation (staged)
Before any native installer callback receives MLS-derived material, the core
validates the exact current signed lease and installed group, then commits a
unique room-generation and lease-ID reservation in its device-bound SQLCipher
database with synchronous FULL. Any duplicate identifier is rejected before
`begin`. Failed/interrupted installations intentionally consume their IDs; a
replacement provider must get a fresh independently authorised room generation,
not a renewed lease alone. The fixture proves denial after a separate process
reopens the database, and after abrupt process exit inside `begin`, followed
by success with a fresh generation. These rows are native-local metadata, not
keys; they must not be copied through device recovery or rolled back, nor
pruned while replay is possible. Any earlier experimental database lacking the
reservation table fails closed for voice; no production migration is implied.
This does not prove backup rollback resistance, distributed generation
uniqueness, independent authority, native media gating, or actual iOS audio.
