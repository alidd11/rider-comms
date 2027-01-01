# Private MLS access generation (staged, disabled)

Fresh policy checks alone were susceptible to ABA: a temporarily suspended
rider, staff/admin grant, removed terms acceptance, or changed device key
could return to the identical eligible roster before an old proof was used.
This is a metadata freshness fence, not MLS authenticity, receipt signing,
epoch promotion, native integration or production transport.

## Narrow monotonic fence

* Only riders with a registered private-device identity have a private
  access-generation row. Migration seeds existing registrations, and device
  registration creates/increments the private counter. Ordinary accounts
  without a registered private device never acquire a row through normal
  terms, suspension, verification, admin or staff-role changes.
* PostgreSQL triggers on actual changes to email verification, terms
  version/acceptance, admin status, suspension start/end, staff-role
  membership, and device registration/key/revocation/owner/deletion bump
  only the affected rider's indexed row. No auth trigger scans or locks
  group/plan/candidate rows or writes unrelated business records.
  Counter rollback/truncation and deletion while account exists are
  rejected; account-deletion FK cascade removes the row. Revocation
  tombstones cannot be changed/reactivated. No private keys or policy
  history are stored.
* An exact canonical digest of current eligible registered rider IDs and
  their monotonically increasing generations is bound server-side to
  each group proof challenge and persisted stage plan. Missing row fails
  closed. Signature already binds the unique consumed challenge UUID/
  nonce and exact plan identity; no wire or transcript change is needed.
  New group metadata records its epoch's eligibility-generation digest.
* Exact package and candidate adapters recompute the digest from the
  authenticated current application directory in the same serializable
  group/plan transaction as their existing checks. Any intervening
  policy loss invalidates old proof/plan regardless of later roster
  equality. This applies to every candidate submit, delivery and signed
  independent ACK. New authorized stage under usual group lock cascades
  a generation-stale plan, claim, candidate and proof; or ordinary
  expiry retention removes it. Stale payloads are never deliverable
  merely because original eligibility returned.
* Auth triggers only take a point row update; they never take the group
  lock in reverse order. Private store reads generation and directory
  in its serializable snapshot. An operation overlapping the auth
  mutation may serialize before it, but every operation starting after
  the committed mutation sees a new generation. No existing production
  auth endpoint grants MLS access. PostgreSQL serialization failure
  remains fail closed.

Migration deliberately removes ephemeral plans/challenges created without
generation binding. Existing group epoch-generation metadata is NULL
(unknown, fail closed); group ID and epoch metadata/digest tombstones are
not reset or reconstructed.

## Future promotion/transport gate

Along with current epoch, exact membership/keys and application revision,
future promotion must rederive the current eligibility-generation digest
and compare exact signed-plan binding plus independent ACKs. Promotion
must persist that exact digest as epoch generation. Future transport
requires epoch-generation digest == freshly derived eligible generation
digest (unknown is denial), in addition to epoch application revision,
current sessions and native receipt/trust verification. Account suspension
itself deletes sessions in production; session expiry is write-once and
logout/revocation deletes sessions, already bound by foreign keys and
fresh checks. If session-expiry renewal or mutable pilot/terms policy
configuration is introduced, add durable incarnation/config-generation
fences; current pilot config is not a production transport mechanism.
No server receipt signer or accepted Commit/Welcome implementation exists.

## Evidence

Real disposable PostgreSQL tests demonstrate group-init terms ABA,
stage suspend/resume ABA, package staff ABA, exact candidate submit admin
ABA, correctly signed independent ACK rejected after sponsor terms ABA,
device key mutation/restoration invalidating old package proof, ordinary
unregistered accounts not creating counters, monotonic rollback/delete/
truncate guards and irreversible device revocation. Existing package
tests now explicitly reject restored-terms replay rather than assuming a
previous stage plan could survive. Existing directory/registry/lifecycle
and candidate/ledger checks pass. No signed app, network relay, remote CI,
deployment, or live encrypted message/voice verification.
