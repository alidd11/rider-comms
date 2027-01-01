# Private MLS scope and epoch ledger (staged, disabled)

The ledger is an access-control and ordering prerequisite. It is not a group
cryptographic authority. Production does not construct the private-device
registry, enable the group ledger, or wire a real KeyPackage validator. Group
routes require explicit pilot construction. No relay, Commit/Welcome acceptance,
epoch promotion, transport or content keys are implemented. MLS clients must
independently authenticate exact peer identity/keys and verify actual MLS
cryptographic state; server membership metadata cannot replace that trust.

## Exact scope and proof

* A friend scope is the ASCII-sorted pair of canonical rider IDs, while a ride
  scope uses the real ride ID. The opaque group ID is 16–64 raw bytes (canonical
  unpadded base64url over HTTP). Only one live metadata group per scope. A
  permanent unlinked SHA-256 group-ID tombstone prevents a destroyed group ID
  being initialized again. No account, device, timestamp or raw group ID is
  associated with that tombstone.
* `init` creates epoch 0 metadata with exactly the actor's pinned registered
  public device key. It requires an active eligible application directory;
  this does not assert that the client actually created an MLS group.
* `add`, `remove`, `rekey` derive exact next device roster from stored base
  roster and current eligible application directory. Sponsor must be an active
  retained base member. Add targets one distinct active registered device
  absent from base; remove targets one non-sponsor base device no longer in the
  eligible application roster; rekey retains exact roster. If directory cannot
  affirm the remaining roster or any pinned key no longer matches, fail closed.
  There is never a general caller-supplied roster operation.
* Device's registered Ed25519 key signs the canonical transcript, request,
  scope, group, base epoch, target, exact base/next/eligible roster digests,
  monotonic application revision and two-minute challenge. Proof is session-
  bound and one-use; serializable transactions lock current canonical group
  and plan. One active plan at a time, 10-minute expiry, bound to sponsor's
  active session. It never advances the live epoch. The API returns metadata
  only with `transportAvailable:false`.
* Normalized membership keys are group/plan + device UUID; rider ID is an
  authenticated mapping included in roster digest, not a roster uniqueness
  constraint. The current upstream device registry and directory deliberately
  allow one pilot device per rider; Rider and Social must not share device
  private keys or assume a shared OS keychain. Multi-device sponsor enrollment,
  recovery and per-app peer pins must be separately implemented before broadening.
* Friend removal/block destroys metadata and linked plans/reservations; a new
  opaque group ID is required if friendship is later restored. Ride membership,
  removal-marker and block changes increment `application_revision` and
  invalidate pending stage proofs, plan and package reservations. This detects
  remove/re-add ABA even if final membership is identical. Missing/deleted base
  member cannot silently reduce the stored roster: count and digest mismatch
  fail closed. Account/scope/device deletion cascades relevant rows; revocation
  invalidates sponsor/target/plan-member proofs. Current account eligibility,
  session validity, blocks and device keys are checked anew for operations.
* `bindStoredGroupEpoch` implements 0122's injected callback. It requires the
  same serializable transaction, row-locks group/plan, checks exact canonical
  scope/base revision, sponsor=claimant, addition target=publisher, exact
  eligible and planned roster. A prior plan's packages/challenges are cleared
  on deletion/replacement without removing one-use digest tombstones. 0122
  repeats binding after public package validation to catch plan expiry.
* `epoch_application_revision` tracks the revision of actual accepted epoch
  (initially 0); future promotion must advance only on the exact accepted
  cryptographic Commit, with exact next-roster and separately accepted
  recipient-bound Welcome. Future transport must require current application
  revision == promoted epoch application revision, with live account/roster
  revalidation. Transient account-policy changes outside a materialized
  membership change are currently rechecked against current eligibility; no
  operational grant exists, and a future live authority must review whether
  additional policy-generation fencing is necessary.

## Verified boundary

Focused real disposable PostgreSQL and HTTP tests cover disabled routes,
canonical friend uniqueness, actor proof, nonce replay, wrong session and
signature, expiry, directory drift, concurrent init, Add/Remove/Rekey plan,
actual stored epoch adapter with synthetic public validator, old package
invalidation, group revision, rollback, and scope/account deletion. Fixture
SQL simulates an already advanced base solely to exercise removal logic; no
production epoch promotion path is created. Shared ride/retention regression
tests exercise schema foreign keys and no-op triggers without a pilot group.
Actual OpenMLS validator and signed-device/peer integration remain separate.
