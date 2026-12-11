# Staff Hub support replies: rollout contract

The public contact form currently opens a support case and shows a reference.
A reference proves receipt, not ownership of an email address or account.
Existing staff can read the case within their role. Do not show a Send action
until the appropriate recipient proof and the delivery workflow are verified.

## Recipient proof

- A linked rider case may use that rider's verified account address. Check the
  same rider, verified address, case version and ownership again before send.
- A public case starts with an unverified address. Keep it in a restricted,
  structured record separate from the case description. Never extract an
  address from a case note or associate a public case to a rider solely because
  their email addresses match.
- For a public case, send a generic address confirmation to the address the
  form received. It must contain no case details. Use a short-lived, single-use,
  case-bound challenge stored as a hash. A link-opening GET must not confirm
  anything; require an intentional confirmation POST, so a mail scanner cannot
  consume it. Avoid third-party scripts on the confirmation page and do not
  include proof tokens in analytics or support logs.
- Apply abuse limits before sending verification (case, recipient, source,
  global budget), including resends, with generic outward-facing outcomes.
  A confirmation proves mailbox control alone. For account recovery, deletion,
  moderation decisions and billing details, use the authenticated account
  workflow or a separate identity-verified process.

## Staff preview and send

Support and administrators may reply only to accessible open support cases.
Respect assignment and require fresh sign-in. Keep internal notes and the
rider-visible message in separate inputs and serializers. Preview should not
send anything and must make clear when sending is unavailable.

On an explicit send, verify fresh authorization, case version and recipient
proof again, and bind the reviewed body to a durable delivery record before
calling the provider. Use the same delivery ID and unchanged content for
bounded retries. Do not automatically send again when the provider outcome is
uncertain; reconcile first. Record staff actor and delivery state without
logging private message bodies, email addresses or provider response bodies.
Provider acceptance is not proof of arrival in the mailbox.

Keep the current authenticated transactional sender where it is appropriate.
Enable a reply-to address only once a monitored BTS Labs inbox is confirmed,
staff access is scoped and a harmless approved test proves both directions.
Never use the internal operations address as a public Reply-To by default.

## Release evidence

| Gate | Evidence to retain |
| --- | --- |
| Permissions | Assigned support/admin can preview; unassigned, revoked, unauthenticated or wrong-role callers cannot; stale case version is refused. |
| Privacy | Public address without proof cannot receive a case reply; confirmation carries no case content; sensitive topics stay in verified account workflows; internal notes never appear in render or mail. |
| Idempotency | A retry uses the existing delivery ID; duplicate staff clicks create one delivery; uncertain provider outcomes are distinguishable. |
| Mail routing | Sandbox or explicitly approved test mailbox receives the previewed message; a real reply arrives in the monitored mailbox. |
| Rollback | Disable reply/verification without dropping contact intake, changing existing email flows or losing staff access. |

Keep local, staging and production evidence separate. A mock provider response
does not establish live delivery or mailbox routing.


## Private case thread and neutral notice (local bootstrap)

The workflow is closed by default. Normal server startup requires all three
flags (`BTS_PRIVATE_SUPPORT_ENABLED`, `BTS_PRIVATE_SUPPORT_NOTICE_ENABLED`,
`BTS_PRIVATE_SUPPORT_DESTINATION_VERIFIED`), the exact approved HTTPS
`BTS_PRIVATE_SUPPORT_CASE_ORIGIN`, an approved outbound
`BTS_PRIVATE_SUPPORT_NOTICE_FROM`, existing Resend credentials, and distinct
32-byte hexadecimal `BTS_PRIVATE_SUPPORT_THREAD_KEY` and
`BTS_PRIVATE_SUPPORT_REVIEW_KEY`. Keep all flags off until independently
authorized, including device and mail evidence. The destination flag records
an operator's completed verification; it is not itself proof of reachability
or a check the server performs. Local tests inject fake fetch and fixtures. No
configuration has been set and no outbound delivery is verified.

- In Case Desk, staff explicitly enable access for the existing verified rider
  already linked to an open support case. The server never infers identity from
  an intake email. Sharing or withdrawing requires assignment, current case
  version, an enrolled MFA-backed active session and recent password
  confirmation. Retiring access invalidates old links; do not automatically
  resurrect historical data by regranting the same case. Closed cases permit
  reading existing messages by the same verified rider, but no new follow-up.
- Staff preview the exact private message and explicitly publish it. The
  message and participant follow-ups are encrypted, and participants never see
  internal notes, identity metadata, staff actions or preview tokens. A rider
  can submit a bounded follow-up using the existing persisted signed-in session.
- The notification contains one generic HTTPS handoff at the approved origin’s exact `/account/support/` path. It contains no case reference, rider ID, text, or token. The verified
  destination is rechecked against the prepared routing fingerprint just before
  dispatch. One durable claim prevents repeated delivery on double clicks or a
  provider timeout. The action does not use an inbound mailbox or Reply-To;
  the rider replies in the private case. Acceptance is not delivery.
- The landing document (review source in `docs/support-inbox-landing/index.html`)
  is script-free, with no credentials, form, API calls, analytics or automatic
  redirect. The public landing needs no cross-origin API allowance. The rider explicitly opens the existing signed-in Inbox. The native
  link carries no case data, remains disabled unless
  `EXPO_PUBLIC_PRIVATE_SUPPORT_INBOX_ENABLED` is baked into the signed app, and
  waits for the focused map without guidance, arrival, or Ride Safe lock.
  Older clients fall back to opening Menu → Inbox manually after updating.
- Before activation, supply the approved rider-facing origin and signed-in
  client for that case path, verify the provider sender and neutral message
  using an approved sandbox, and agree on key custody/rotation, deletion,
  export and claimed/unknown reconciliation. The current public website archive
  does not ship this route until its standalone update is approved; do not set
  the destination flag on evidence from a local archive. Test the exact HTTPS
  path, the explicit app handoff on the signed device (including signed-out
  launch, return from background and active guidance), and the manual entry
  before enabling. Anonymous contact cases are excluded and receive no notice.
  On rollback, turn off the feature and notice flags without changing public
  intake or deleting case data. The older neutral link stays harmless, and
  already claimed/unknown attempts must not be retried. Never pass credentials,
  case references or real data through local fixtures.
