# Private device MLS KeyPackage reservations (staged, disabled)

This is a prerequisite, not working end-to-end encryption. Production does not
construct the private device registry or its package adapters. Both
`bindEpoch` and `validatePackage` must be supplied by reviewed implementations;
without either, the package routes are unavailable (404). A current advisory
directory response is **not** epoch authority. No endpoint grants transport,
message relay, SFrame keys, Commit acceptance, Welcome acceptance or group
membership.

## Protocol

* The authenticated publisher owns the target device; the claimant is the
  sponsoring current group device. Both devices must be distinct, registered,
  non-revoked, current eligible pilot members, and the caller must possess a
  current account session. Directory membership checks run inside the same
  serializable transaction as proof consumption and reservation changes.
* An authoritative epoch adapter must use that transaction to lock current
  canonical group state and verify group ID, exact base epoch, sponsor, and
  planned target membership. No caller-provided metadata is authoritative.
  Friend context uses publisher rider ID; both rider/device pairs are separately
  bound. Ride context uses the actual ride ID.
* Challenge and completion use the exact canonical UTF-8 JSON array returned by
  `keyPackageTranscript`; the device's registered Ed25519 credential signs it.
  Challenge is scoped to operation, session, both identities, group/epoch,
  exact package SHA-256, and a fresh two-minute nonce. Epoch is a canonical
  decimal string, not a JS number.
* Public validator must parse exact raw MLS TLS (no wrapper or trailing bytes),
  verify signatures, suite, lifetime, public credential identity and registered
  signature key binding. Invalid bytes never create a digest record. The
  server never obtains the MLS device private key. A valid signed lifetime is at
  most 10 minutes + 60 seconds skew, with an absolute expiry checked both on
  validation and on claim. Native recipient validation remains mandatory.
* A validated public package's globally unique digest is reserved atomically.
  Claim deletes only the matching reservation and returns exact public TLS
  bytes once. A lost HTTP response burns the package; clients must generate a
  new one, not retry consumption. No reissue of consumed/expired/revoked
  reservations. Transaction failure rolls back both challenge consumption and
  reservation mutation.
* Payload and challenge rows cascade with either device/account deletion and
  the owning session, and are explicitly cleared on device revocation.
  Unlinked digest only remains until signed expiry + 60 seconds, preventing
  replay within the allowable cryptographic validity. Expired rows are already
  unusable; normal retention sweep removes them. No body plaintext, Welcome,
  Commit, media or content key is stored.

## Verification

Focused HTTP/SQL tests use disposable Postgres. Ordinary test mode explicitly
uses synthetic epoch and validator fixtures. For actual OpenMLS public validation
set both `TEST_OPENMLS_PUBLIC_VALIDATOR` and
`TEST_OPENMLS_SYNTHETIC_FIXTURE` to host binaries built from the reviewed Rust
source. The fixture helper receives only a fresh test-only ephemeral key on
stdin; the public validator receives the exact bytes and pinned public identity.
The actual-host test rejects a real foreign-credential KeyPackage without
burning its digest, rejects valid proof over malformed TLS, and exercises
publication, concurrent claim, replay, expiry, revocation and rollback.
No actual production epoch adapter, native app wiring, signed-device build, or
live end-to-end path is verified by these tests.
