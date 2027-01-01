# Staged metadata-only MLS ordering promotion and receipt delivery

This is an isolated test-only store. Registry must explicitly enable the
group/candidate stores AND inject a metadata-only signer; no production
configuration, key provisioning, HTTP route, native binding, content/voice
key or operational grant is introduced. Native rollback-only preview is
host-tested separately; server verifies independent signed attestations and
ordering, not MLS cryptographic semantics. Every result expressly has
`transportAvailable:false`.

## Atomic ordering acceptance

* Sponsor reauthenticates via exact plan-signing session/device. A fresh
  promotion challenge binds canonical candidate digest, exact independent
  ACK-set digest, sponsor identity, fresh UUID/nonce. Begin and complete
  rederive current stored plan, canonical scope, exact old/new/eligible
  roster and application revision, monotonic account eligibility digest,
  registered keys and current sessions. No caller-supplied roster is
  authoritative.
* Reverify stored sponsor proof over exact candidate envelope; verify raw
  bounded Commit/Welcome length and SHA-256. Reverify **all** required
  independent device ACK signatures over exact role-specific payload and
  cryptographic context digest, using live directory identities and exact
  delivery/ACK session binding. A missing, forged, stale, wrong-role or
  unauthenticated proof fails closed. Each retained independent member
  attests Commit; Add target attests Welcome only. An actor-only resulting
  roster has no independent quorum and is not allowed. Signed device
  participation is metadata consent, not permission for voice, location
  or any other app capability.
* Add must have the actual consumed, exact candidate-bound claimed-package
  receipt with active publisher/claimant sessions and valid expiry.
  Remove/Rekey must have neither Welcome nor claimed package. Refresh
  the independent ACK-set, signatures, sponsor/claim expiry immediately
  before CAS. Serializability and group/plan locks fence membership and
  account ABA, concurrent acceptance and stale proof. A forced SQL
  failure rolls back everything including one-use challenge.
* In one transaction, archive immutable accepted candidate metadata,
  exact opaque bytes, sponsor/promotion/independent proof signatures,
  normalized historical base/next pinned public rosters, and exact
  recipient roles. CAS group base to base+1 only at exact application
  revision and old roster digest, replace normalized current membership
  with exact planned roster, persist epoch application revision and
  eligibility-generation digest. Delete consumed temporary plan only
  after archiving, cascading old candidate, claim and pending proofs.
  Metadata is committed before any receipt signing. No server claims
  device MLS merge has happened.

## Recipient-bound metadata receipt

Fresh registered-device proof is required for a receipt. Current live
accepted epoch, scope, exact next roster, application revision and epoch
eligibility generation must still match the immutable archive and current
directory. Verify archived sponsor/promotion/ACK signatures again, exact
historical roster counts/digests and opaque payload hash. No removed rider or
outsider receives a receipt. Sponsor and retained devices obtain exact Commit;
new Add target obtains only exact recipient-bound Welcome. Historical receipt
from an earlier epoch cannot be fetched as current.

The store signs the domain-separated canonical metadata receipt AFTER the
authorized SQL read commits. It clones/pins the explicitly injected Ed25519
public metadata key and key ID and independently verifies the returned
signature. Throwing or invalid signer returns nothing; a new challenge may
retry. A second authenticated current epoch/generation/roster read after
signing catches authorization changes during the external signing step.
This key is for metadata ordering/access control only; it is not an MLS,
media, private-message, device, or content key. No signer is provisioned or
configured in production. The synthetic test signer is ephemeral.

Receipt signature binds exact candidate digest, scope/group, epochs,
application and eligibility generations, old/new/eligible roster digests,
MLS GroupContext digest, Commit/Welcome digests, independent proof-set
digest, times, recipient role/device/account, exact returned payload
digest and request challenge. Returned envelope, historical rosters and
device proofs let future native clients independently verify peer pins,
exact accepted bytes and actual MLS merge. A historical receipt is never
a capability for future transport; eventual live transport must require
fresh authenticated epoch/generation and independent device trust, and
the signed metadata key pin must be provisioned separately.

## Retention/deletion

Accepted ordering metadata and opaque payload are immutable with a
15-minute recovery window. Access denies at expiry; sweeper removes
archive and proof metadata. Group/scope/account deletion cascades archive;
deletion of any historical roster device wipes the entire opaque accepted
transition rather than serving partial history. Current group epoch is
not rolled back or reconstructed after archive expiry. Later clients
without an applied accepted receipt must fail closed pending explicit
authenticated resync/recovery (not implemented). No plaintext or content
keys are stored. Server-side opaque envelope storage is not equivalent to
verified encrypted delivery.

## Evidence

Disposable real PostgreSQL tests exercise an explicitly synthetic prior
epoch fixture (actual native preview/MLS verification is separate), the
actual stored plan and claimed package CAS, valid device signatures, missing
or corrupted independent ACK, corrupted exact bytes, expired claim/candidate,
account ABA, wrong sponsor proof, transaction rollback after archive write,
concurrent one-winner epoch CAS, replay denial, synthetic metadata signer
success/throw/invalid signature, recipient role restriction, account change
during signer call, subsequent rekey metadata acceptance, old-epoch denial,
bounded archive expiry and account-deletion cascade. No production
route or operational receipt signer, no signed-device build and no encrypted
message/voice session verified.
