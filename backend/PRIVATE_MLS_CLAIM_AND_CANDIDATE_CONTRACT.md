# Plan-bound private MLS claimed-package metadata and candidate contract

Staged only. The existing registry/package routes remain dependency-injected
and unavailable in production. This prerequisite neither accepts an MLS
Commit/Welcome nor advances an epoch, grants message/voice transport, or
creates a server MLS/content key. No candidate/ACK route, signer, relay or
candidate persistence is present.

## KeyPackage v2 proof and durable claim

The begin request retains its canonical scope fields. The server's stored
epoch adapter now returns an exact plan UUID, canonical decimal application
revision and expiry, and sponsor session hash internally. The challenge
response includes planId and applicationRevision, which the client must
compare with its independently authenticated signed stage plan. Neither the
client's supplied epoch nor a challenge alone establishes that plan.

Sign the UTF-8 JSON array:
`["rider-comms:private-device-key-package:v2",operation,riderId,kind,contextId,groupId,baseEpoch,publisherRiderId,publisherDeviceId,claimantRiderId,claimantDeviceId,digest,planId,applicationRevision,challengeId,nonce]`.
Complete echoes the plan and revision, challenge UUID, signature, and exact
raw base64url TLS package only for publication. Claim requires the same
active sponsor session that signed the stage plan. Existing v1 unscoped
ephemeral reservations/challenges are deleted by migration rather than
unsafe backfill; digest tombstones remain.

Atomic claim consumes the payload and returns exact bytes plus receiptId,
digest, planId, applicationRevision, groupId, baseEpoch, expiresAt. The
metadata receipt records exact global digest, group/base/revision, plan,
both device IDs and their active sessions, and expiry no later than package,
plan or either session expiry. Composite foreign keys enforce exact
persisted plan/sponsor/target. Plan replacement, churn, revocation, group,
device, account or session deletion cascades the receipt; sweeper removes
expired metadata. The unlinked digest remains until its signed lifetime
plus clock skew. Lost claim response burns the package; no replay or retry
can retrieve the raw package. No private key, plaintext, Welcome or Commit
is stored.

`consumeClaimForCandidate` is an internal CAS prerequisite. A future handler
must validate a fresh sponsor-signed exact candidate proof and obtain a
current authenticated directory snapshot, lock the group via this helper
and insert its candidate in the SAME serializable transaction. A second
candidate cannot consume the receipt; failure to insert must roll back
consumption. This helper has no route and cannot authenticate a caller-
provided roster or grant authority on its own.

## Candidate proof and independent ACK agreement (pure contract only)

Canonical candidate envelope in `privateMlsCandidateContract.ts` commits
to candidate UUID, plan UUID, canonical scope, group ID, base and next epoch
(base + 1), application revision, actor account/device, operation and
target, exact base/next/eligible roster digests, cryptographic MLS GroupContext
digest, exact Commit SHA-256 and bounded length, plus recipient-bound Welcome
SHA-256/length and claimed-package receipt+digest for Add only. Remove/Rekey
omit Welcome and package. Fresh challenge proof signs the domain-separated
candidate digest, actor identity, challenge ID and nonce.

Each retained non-sponsor old-epoch device must independently preview and
verify the exact Commit; new Add target independently previews only the
exact Welcome. Target cannot decrypt the previous-epoch Commit, and its ACK
must not claim it did. Independently verified role-specific ACK binds
candidate digest, verifier identity/device, expected exact payload digest,
identical candidate GroupContext digest, fresh challenge and nonce. ACK
quorum derives from exact durable base/next device rosters; missing verifier
or single-survivor transition fails closed, never invent independent proof.
Clients verify device signatures using independently pinned registered
credentials. These helpers only canonicalize/check the contract.

Native rollback-only preview is a separate prerequisite: process exact
opaque Commit against old state, preview sponsor pending merge, or stage
Welcome in SQLCipher; independently check actual next roster, group and
epoch, compare domain-separated SHA-256 of exact MLS GroupContext TLS
(version, suite, group, epoch, tree hash, confirmed transcript hash,
extensions). Roll back all persistent state, ratchet and KeyPackage private
init-key changes. Actual merge later must recheck identical context digest
and exact accepted receipt. Aborted pending commit recovery must be
authenticated and never reuse a package. Do not fake a promoted
live_epoch for pre-acceptance verification.

Future durable candidate acceptance requires fresh eligibility and
application-generation revalidation at promotion, exact signed quorum
evidence, atomic CAS of group/base/revision, immutable historical base/next
roster for native commit application, and receipt-bound payload delivery.
Only promote to base+1 on the exact accepted candidate and set
epoch_application_revision from exact current plan revision. Current
transport must require live epoch and matching application revision.
A metadata-only receipt signer/key ID and pinned verification key must be
separately provisioned/reviewed/injected, not invented here; server receipt
would attest ordering/access control, not MLS cryptographic validity. No
server content keys or blanket device trust.

## Verified

Real disposable PostgreSQL, HTTP and pure contract tests use an explicitly
synthetic pre-existing epoch fixture with the REAL stored epoch binding.
Opt-in host test uses genuine OpenMLS public validation and freshly
generated synthetic signer inputs. Tests prove exact plan/revision scope,
wrong session/proof/foreign package rejection, raw TLS hash binding, one-use
claim and candidate CAS, concurrent contenders, transaction rollback,
receipt expiry and plan replacement invalidation, and role-specific ACK
scope. Deliberate wrong fixture executable exits with an assertion and
cleans HTTP/SQL resources instead of hanging. No signed-device or live
encrypted delivery is verified.
