# Case desk support replies: local preparation boundary

The Case desk preview remains read-only and cannot send. A separate, **default-off** preparation route is implemented for internal integration, not exposed as a Send button. It is not a delivery queue. It records an attributable review ID without storing draft text, recipient address, or the review token. Preparation records are deleted with the case or associated rider account.

- `BTS_SUPPORT_REPLY_PREPARE_ENABLED=true` plus a dedicated 32-byte cryptographically random hex `BTS_SUPPORT_REPLY_PREPARE_KEY` are both required. No live configuration or key is needed for the preview. Leave preparation disabled in production while delivery is unwired.
- An eligible preview returns a ten-minute review token only when preparation is enabled. The token is bound to the exact staff actor, case and version, verified rider and address, and normalized message.
- `POST /admin/cases/{caseId}/reply-prepare` takes `expectedVersion`, `message` and `reviewToken`; staff permissions and fresh password checks still apply. Case ownership, version and current verified recipient are checked again before a record is made. Concurrent repeats of the same review return the same record ID. The only successful delivery value is `prepared_not_sent`.
- There is no sending endpoint, provider call, message storage, dispatch worker or receipt handling here. A later dispatch implementation needs a privacy-reviewed payload strategy, send/retry limits, durable claims, revalidation at dispatch, a monitored and independently tested reply address, and acceptance/delivery/failure states that tell staff what actually happened. Do not send from a prepared record today.

## Private delivery-attempt groundwork (no Send path)

Migration `0109_support_reply_delivery_claims` adds a single durable attempt per preparation. The internal claim checks the preparation key/flag **and** a separate `BTS_SUPPORT_REPLY_DELIVERY_ENABLED` flag, current staff role, locked case/assignment/version and locked current verified recipient, then revalidates the still-fresh review and exact preparation fingerprint. Neither output nor records contain the address, draft or review token. Duplicate claims see the state but cannot acquire or complete the same attempt.

The private attempt states are `claimed`, `provider_accepted`, `provider_refused` and `unknown`. Only the matching claim ID can finish an attempt; outcomes are not overwritten. A reconciliation tool can quarantine an abandoned claim as unknown after 15 minutes. It cannot rerun it. Acceptance by a provider is not delivery. Claims are removed when their preparation is deleted.

No HTTP route, Send button, scheduled worker or provider calls this layer. Do not enable the flags for production or interpret these records as outbound mail. A real sender still needs a privacy-approved transient/encrypted payload path, confirmation and fresh staff authentication at its boundary, safe persistence of classified outcomes, bounded rate and retries, protected reconciliation, and end-to-end testing on a verified monitored mailbox. Keep the authentication and operational mail boolean result separate; it is not evidence of support-mail acceptance or delivery.

## Provider result and staff copy (proposal; not activated)

An unexportable-in-JSON, single-use in-memory grant holds the message/address only after a durable claim commits. The grant expires after 30 seconds. The scoped adapter rejects copied/forged grant objects and refuses network dispatch unless delivery is explicitly enabled and the monitored BTS Labs reply-to and sender are configured. It derives the provider key from the durable attempt ID and never retries. The adapter is callable only in fake tests today; no HTTP or worker path invokes it. Its health results do not affect password-reset or account-verification email reporting.

Suggested Staff Hub copy:

| Condition | Staff-visible wording |
| --- | --- |
| Preview available | “Preview ready. No email was sent.” |
| Sender blocked before dispatch | “Email wasn’t sent. Check support email setup.” |
| Confirmed provider acceptance | “Accepted by the email service. Delivery is not confirmed.” |
| Definite refusal | “The email service rejected this reply.” |
| Timeout, provider conflict, or unclear response | “Send status unknown. Don’t send it again until it’s checked.” |

Do not show rider addresses, provider payloads, draft text in history, or internal notes in results. Provider IDs are returned only internally for future protected reconciliation. Before adding any Send control, handle a known not-attempted grant explicitly in the delivery-attempt state and define a restricted reconciliation procedure; protect credentials and confirm the monitored reply-to mailbox independently. Keep the delivery flag off while those steps remain.

## Local orchestration proof and status

A private orchestration helper now exercises review binding, claim acquisition, operation against an explicitly supplied provider adapter, and durable settlement. It has no Send endpoint, UI button, worker or scheduled/live caller. It stores a provider message UUID only for confirmed acceptance, uniquely across attempts; if a conflicting receipt cannot be recorded, the attempt is quarantined as unknown without replay. A request blocked before dispatch is recorded separately as `not_attempted`.

The read-only Staff endpoint `GET /admin/cases/{caseId}/reply-status` returns the latest 20 records for that exact support case to active admin/support authorised by role and current case ownership. It returns status, preparation ID and timestamps only, not the provider reference, actor/subject identity, message, address, review token or fingerprint. The Case desk shows this read-only history when the current case has records. Missing/empty history does not alter existing Case desk controls. Protected reconciliation and any Send control remain unwired. No live credential, verified mailbox, receipt/webhook or inbound workflow has been configured here.

## Confirmation rehearsal and product direction

The local-only `reply-confirm-test` route is unavailable unless the app is explicitly constructed with the fake test adapter **and** the rehearsal/preparation/delivery gates and test key are present. The production entry point never constructs that adapter. The clearly marked **Confirm test reply** button only appears when a matching preview advertises rehearsal availability. It requires a recent staff password check, a separate explicit confirmation, and the original reviewed text and token for the current case version and verified rider. Nothing here dispatches live mail or changes email/DNS configuration. No real Send control is present.

The intended live model does **not** require buying a mailbox, adding an alias, or monitoring an inbox. Staff work in Case Desk; Resend provides outbound notification only. The notification should point to a private Rider Comms case page where the authenticated case participant can read and follow up. A supplied contact-form email does not establish that identity. Until scoped rider-side access, separate rider-visible reply storage, an authenticated follow-up flow, and notification/link copy are implemented and verified, keep the live sender disabled and do not tell riders that they can reply by email or follow a link. Earlier monitored reply-to examples above are transport-fixture values, not requirements for this product direction.

## Authenticated rider case reader (metadata only)

A Rider Comms account must **not** see every staff case where it is a subject. A staff member may open an internal investigation without informing the rider. Migration `0111_rider_support_case_audience` adds a separate explicit audience record and an independently generated public reference, not a bearer credential. A matching verified, active signed-in rider can read only the reference and activation timestamp after an audience record is present and currently visible. Anonymous/contact-form addresses, other riders, staff acting as themselves, and unshared or withdrawn cases cannot read the record. The lookup does not select case titles, descriptions, priority, assignment, staff notes, identity details, delivery history or reply drafts. Responses are not cached, and the optional request logger records the route template instead of the reference.

The reader is a local fixture option only. No production configuration calls it, no audience records are generated by app routes, and no link or UI is published in this patch. An eventual case URL should require ordinary Rider Comms sign-in, carry **only** the neutral reference, and never include a passwordless token or case information. Show a generic unavailable state on mismatch; do not offer follow-up until enabled. Keep anonymous submissions outside this path unless they go through a separately approved identity verification and explicit linking process.

The contract returns `messageContentAvailable: false` and `followUpAvailable: false`. Drafts are deliberately not stored by the existing preview/preparation flow and cannot be recovered from its keyed fingerprints. A real case reader still needs an approved separate participant-visible message store with explicit sharing/retention/deletion policy, audited publish controls, and scoped follow-up submission. Do not reuse internal notes or start storing email drafts in plaintext to populate the page.

## Separate published-message store (fixture only)

Migration `0112_rider_support_published_messages` stores only explicitly
confirmed rider-facing messages, never an internal note or draft-in-progress.
The inert store is constructed only by tests with separately injected review
and encryption keys; no route, sender, startup setting, or staff control calls
it. It rechecks current case assignment/version, verified active recipient,
audience, and exact prepared review in one transaction. One preparation can
produce at most one published message. AES-256-GCM binds the ciphertext to
its separate audience, internal case, preparation, and rider; deletes cascade
from the case, audience, or preparation. A fresh read requires the current
verified participant and active audience. No raw address or provider metadata
is present in the message row, and internal records are not queried for output.

The fixture Publish boundary requires an active account session belonging to
the reviewing staff user, active MFA enrollment and a session verification not
older than that enrollment, and a password recheck within the shared 15-minute
window. These facts are checked durably inside the publisher transaction, not
through an in-memory session cache. A direct-invocation fixture handler
in the test tree derives the actor and bounds attempts per staff member;
no production router, startup, or configuration imports it. The publication
and a content-free staff audit event commit atomically. Reviewing, denied
attempts, retries and rate-limited attempts never append a publication event.
There is still no live Publish endpoint.

Before any live wiring, use the existing authenticated staff route guards and
rate limits in addition to this store boundary. Approve retention
and covering deletion/export, separately protect and rotate encryption keys,
audit publish/withdraw without content, and verify role/rate limits. A later
notification-only Resend adapter must link to the verified branded, authenticated
case page, without embedding message content or implying a reply mailbox.


A local notification-copy fixture generates fixed plain text and a link only
after a new private publication committed. It accepts an explicitly injected
canonical HTTPS origin and a one-use, short-lived in-memory receipt minted by
that isolated store; no client payload, email address, staff details, draft,
case notes, tokens, or reply invitation enter the output. It rechecks active
audience, current linked verified rider and that the publication still exists.
The one-use proof is an assertion for this fixture, not a durable outbox or a
delivery proof. There is no provider call, UI, route, environment flag, or
change to verification, recovery, or other account mail.

A real notification requires approval and proof of the canonical sign-in page,
durable idempotent delivery, current recipient re-verification before dispatch,
a verified sender, and safe handling of provider outcomes. The older fake
email-reply rehearsal is not the live notification path.


The independent outbox rehearsal writes one pending record with the newly
published message in the same transaction. The record stores an HMAC bound to
that publication, configured origin, rider and verified address, not the
address or any notice/reply content. A durable claim rechecks the active case,
audience and current verified address immediately before handing only neutral
notice copy to an explicitly injected fake function. A provider exception or
unclear result becomes terminal unknown. A stranded claim is never replayed
without independent reconciliation. This rehearsal does not have a live
scheduler, transport, origin, credentials, or endpoint; the production
dispatcher still needs its own permission, limits, recovery/settlement and
removal tests, and verified sender/destination.


An explicitly injected fixture reader now returns the encrypted store's
published messages through the existing authenticated GET resource. Accounts
without the active explicit audience, invalid ciphertext, and the default
server all return unavailable. Metadata and messages come from the same
scoped lookup when injected; the metadata-only fixture is unchanged. The
response includes only approved message content/time and safe metadata and is
not cacheable. Request logs redact the reference even on rejected subpaths. Following up remains unavailable, including by POST. No native
or web case screen, production database, credentials, links, or email involved.


A separate fixture-only POST rehearses writing a rider follow-up. It requires
the active verified account's persisted bearer session, an open case, and the
matching active audience under transaction locks. Plain text is bounded to
1,600 characters, encrypted separately with purpose-bound associated data,
deduplicated by a client submission UUID, and limited to five new posts per
minute and twenty per case in this rehearsal. It neither mails staff nor
exposes follow-ups in the GET, audit log or internal case notes. Production
never injects the writer; the default and metadata-only cases still do not
allow POST. No UI capability is advertised. Before live, define the staff
participant-only review UI, case lifecycle, retention/export and cross-case
abuse limits.


A separate fixture staff GET reads at most twenty encrypted rider follow-ups
for the exact permitted case. It shares the publisher's durable MFA and recent
password checks, verifies current staff role and assignment, and rechecks the
active verified linked rider and audience within the read transaction. Output
is only the approved participant text/timestamp; it never joins general case
detail, internal notes, delivery status or CSV. No browser panel or production
reader is wired. The product still needs a retention/export/deletion decision
for participant bodies before any live enablement.


A collapsed Case Desk disclosure is exercised with browser mocks only.
The mock detail response alone advertises its local capability. No deployed
case API emits that marker. The panel loads only when opened, uses literal
text, and aborts requests and clears bodies/password prompts on close,
rerender, navigation or logout. Production does not enable the reader.
