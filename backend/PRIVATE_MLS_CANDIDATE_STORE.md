# Staged opaque MLS candidate and independent proof store (disabled)

The store is an internal prerequisite, not a production route. Registry must
explicitly opt into BOTH group ledger and candidate store. No HTTP handler,
epoch promotion, receipt signer, accepted Commit/Welcome, message/voice
transport or server content key is introduced. Even a complete set of
independently signed ACKs records device attestations only: server cannot
verify private MLS semantics or prove that a device actually ran preview.
Native rollback-only preview and independent peer pins must be verified by
clients before signing and actual MLS processing after a future accepted
receipt. No apparent success represents encrypted delivery.

## Exact candidate proof and atomic persistence

* Candidate scope is the signed 0126 canonical envelope, with exact
  plan/group/base+1/application revision, actor/target/operation, stored base
  and planned next roster digests, current eligible-directory digest, native
  GroupContext digest, exact opaque Commit and optional recipient Welcome
  hashes and lengths. Payload limit is 1 MiB each, matching native core.
  No server parser pretends to authenticate opaque MLS state.
* A live, independently registered sponsor with the exact plan-signing
  session obtains a two-minute challenge. Sponsor signs the exact canonical
  candidate digest and fresh nonce. Every operation rederives actual scope,
  pinned base/next roster and revision from the stored plan in one
  serializable transaction with group/plan locks and current application
  directory, registered device and session checks.
* Add requires the actual 0126 claimed-package receipt and consumes it via
  the real one-use CAS transactionally with candidate insertion. Composite
  FKs bind the candidate to the exact consumed receipt/candidate ID and
  sponsor plan/session. Remove/Rekey cannot attach a Welcome or claim receipt.
  One candidate per plan. The plan's durable consumed flag bars another
  candidate or new KeyPackage lease even after expired payload retention.
  Any insert failure rolls back the candidate flag, claim CAS and proof
  consumption. Timeout or plan replacement does not silently reset native
  pending state; an authenticated abort/recovery contract remains required.
* Stored sponsor detached signature and challenge accompany recipient
  delivery so clients can independently verify their pinned sponsor before
  preview. Envelope and exact payload hash/size are rechecked on delivery.
  Candidate and proof rows expire no later than live plan, claim or sponsor
  session expiry. Group/plan invalidation, membership ABA, revocation and
  account/scope deletion cascade metadata, opaque bytes and pending proofs.

## Recipient delivery and ACK

A required verifier list is derived from exact stored base/next rosters, not
caller claims. Every retained non-sponsor member must verify exact Commit;
the new Add target verifies exact Welcome only. The target has no previous
epoch private state and cannot claim to decrypt the Commit. Removed members,
sponsor and outsiders cannot fetch. A transition with no independent verifier
fails closed. Required count/digest cannot silently shrink after deletion.

Recipient fetch requires fresh current registered-device proof over canonical
`["rider-comms:private-mls-candidate-delivery:v1",candidateDigest,riderId,deviceId,role,challengeId,nonce]`.
The recipient receives the exact role-specific payload and signed sponsor
envelope; never both payloads. Delivery is recorded under that device's
current authenticated session. ACK requires another independent fresh
challenge and signature over the 0126 role-specific ACK transcript including
actual preview GroupContext and exact payload digest. Challenge is one-use;
wrong role, hash, context, signature, session, nonce or duplicate is refused.
Existing ACK does not transfer to a new session; fresh delivery replaces it,
and sign-out invalidates the old ACK. Foreign keys bind ACK to the precise
candidate/device/delivery session. Server count includes only live sessions,
active device identities and exact required device roles.

The result `allRequiredProofsRecorded` is NOT acceptance or live status.
Future promotion must independently reverify stored signatures and rederive
current application generation, plan, roster and candidate/claim data under
the same locks, then atomically CAS epoch and archive the historical rosters
and exact accepted receipt. Current epoch is unchanged by every store method.
No server metadata signer is provisioned. Future server receipt signature
must be separate from MLS and only attest access-control ordering. Review
transient account-policy generation fencing before any transport activation.

## Verification

Real disposable PG and synthetic Ed25519 devices exercise initial scope,
actual stored plan binding and claim CAS; prior epoch roster is explicitly
seeded fixture metadata (there is no operational promotion). Opaque test
payloads deliberately are NOT claimed as real MLS messages; actual native
preview and OpenMLS public KeyPackage host tests live in separate suites.
Forced insert rollback preserves receipt and nonce; concurrent candidates,
wrong proof/role/context/hash, missing and duplicate ACK, expired proof,
receipt/session/sponsor invalidation, plan revision ABA, recipient
revocation and account/scope deletion all fail closed. Candidate expiry
does not reopen the plan. Shared ride, retention and earlier ledger/package
regression checks pass. No live app session or signed-device test performed.
