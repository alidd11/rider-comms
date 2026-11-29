# Rider Comms — Stripe payments and billing implementation

Status: first-party subscription architecture accepted by Stripe planner. Sandbox access verified. Owner authorized sandbox-only development; isolated checkout policy and tests added. Runtime integration and live activation not implemented. Connect responsibility and tax decisions outstanding.

## Scope and invariants

- One Rider Comms account, one effective entitlement. Preserve Apple and Google store purchase verification, restore, notifications and renewal paths. Web/PWA uses authenticated hosted Stripe Checkout; native digital goods follow store rules per storefront and distribution program. No unrestricted native payment links.
- Existing tiers in shared/src/billing.ts: free, premium, premium_plus. Existing UK display fallback prices £4.99 and £9.99 monthly are not approved Stripe prices. Product per paid tier; distinct prices per cadence/currency; start GBP monthly and annual with a 14-day introductory trial. See commercial decisions below; no live pricing or discounts until approved.
- Stripe planner accepted hosted Checkout, flat-rate, freemium, Customer Portal, Smart Retries and automated recovery emails. Use flexible billing mode. Stripe is a new provider, not a second independent membership system.
- No new paid infrastructure. Use current backend and PostgreSQL. Dedicated non-production Stripe sandbox and isolated database; never point sandbox events at production. No live charges, prices or account activation during development.

## Increment 1 — sandbox and configuration

Owner created and authorized Rider Comms sandbox; account mode verified as test, product catalogue empty. Separate CI sandbox if needed. Verify Stripe account ID, mode and endpoint signing secret separately per environment. Use a restricted API key scoped to required operations; configure secrets only in the backend deployment secret store, never in public GitHub, client bundles, logs, or chat. Suggested environment variable names (not implemented): STRIPE_BILLING_ENABLED (default false), STRIPE_MODE, STRIPE_ACCOUNT_ID, STRIPE_API_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_PREMIUM_MONTHLY_PRICE_ID, STRIPE_PREMIUM_ANNUAL_PRICE_ID, STRIPE_PREMIUM_PLUS_MONTHLY_PRICE_ID, STRIPE_PREMIUM_PLUS_ANNUAL_PRICE_ID, STRIPE_WEB_RETURN_ORIGIN. Refuse incomplete or inconsistent configuration. Live rollout separately authorized. Hosted checkout does not require the publishable key on the client.

## Increment 2 — backend

Existing code: backend/src/billingStore.ts aggregates store_subscriptions and projects zone_tier/zone_tier_expires_at; backend/src/routes/billing.ts supports authenticated status and native verification; backend/src/migrations.ts migration 0048 restricts platform to apple/google. shared/src/billing.ts defines platform union and status DTO. Audit all exhaustive provider switches and account deletion before extending.

- Install official Node Stripe SDK with matching lockfile; use pinned supported API version and typed server instance. Keep provider-specific purchase verification input Apple/Google only; Stripe must never be claimable through the native receipt endpoint.
- Add provider-aware schema/migration for Stripe customer ownership and subscription projection, unique on account/mode/provider resource; preserve existing records. Project all provider entitlements transactionally; serialize by rider for concurrent updates, not only subscription ID. Expiry and effective tier calculation must be identical across clients; isolate test entitlements. Reconcile unknown/out-of-order states against current provider data; don't treat payment success redirect as proof.
- Authenticated checkout session endpoint: actor from session, server maps requested tier to allowlisted price; never accept caller-supplied customer ID, amount, return URL or arbitrary Price ID. Create/reuse Stripe customer under concurrency control; persist ownership before checkout; prevent duplicate sessions/subscriptions across providers with transactional reservation/idempotency and expiry; explicitly handle native purchase races. Use Checkout Sessions subscription mode, flexible billing, dynamic methods, integration identifier. Existing active subscription routed to appropriate management UI.
- Authenticated portal endpoint uses mapped customer and approved return origin. Set period-end cancellation; align upgrade/downgrade/proration with existing native behavior and confirm policy. Never send Stripe customers to Apple/Google management or vice versa.
- Webhook endpoint: use exact bounded raw body before JSON parsing; verify Stripe-Signature, timestamp, account and mode. Unique event IDs plus transactionally durable processing; safe retries and out-of-order delivery. Retrieve current authoritative objects as needed; map Stripe customer/subscription IDs to local rider, not untrusted metadata. Reconcile checkout.session.completed, checkout.session.async_payment_succeeded and async_payment_failed; customer.subscription.created/updated/deleted, invoice.paid/payment_failed, charge.refunded, charge.dispute.created and radar.early_fraud_warning.created. Only grant access when verified eligible; define explicit refund/dispute/grace policies before activation. Handle delayed payments and expired sessions. Periodic reconciliation and alerting; log redacted identifiers and outcome, no payment data or secrets.
- Account deletion: preserve legally required financial records, detach PII where appropriate, ensure active paid billing is addressed and never orphan an active Stripe renewal. Audit role permissions and server-side paid-feature enforcement.
- Test one-time payments only after an actual first-party product and fulfilment rules exist; no generic arbitrary payment endpoint.

## Increment 3 — clients and finance dashboard

PWA account plan page: backend-provided price and provider availability, authenticated checkout, pending/success/cancel states, portal, receipt access, failure recovery. Native: same account entitlement and billing history with compliant store-specific purchase/manage UI. No device-local paid tier. Preserve SafeRide and accessibility; account switch/logout clears stale entitlement. Update parity contract to distinguish capability parity from store policy differences.

Staff finance area: least-privilege Finance Viewer and Finance Administrator permissions; server authorization for every endpoint, read-only reporting first, explicit approval for financial mutations, immutable audit trail. Display currency-separated revenue, active subscriptions, refunds, disputes, failed payments, webhook/reconciliation health. Avoid PAN and unnecessary customer PII. No social/moderation role inherits financial access.

## Connect and Tax gates

Connect is required in the long-term architecture, but the actual payees, merchant of record, fee model, refund/dispute liability and payout timing are not confirmed. Do not create connected accounts or choose irreversible dashboard/responsibility configuration until confirmed. Use Accounts v2, Stripe-hosted onboarding, capability checks, signed webhooks and separate ledgers for approved money flows. No transfers/payouts in first-party subscription checkout.

VAT registration status is unconfirmed. Check real obligations, tax registrations, product tax codes and inclusive/exclusive price treatment before enabling automatic tax; do not infer no obligation from absence of a Stripe registration. Start with appropriate monitoring where eligible. Tax and fees are not a reason to change the advertised prices without approval.

## Acceptance gates

- Unit and integration coverage: missing/mismatched config, authentication, price tampering, customer ownership, invalid/replayed signature, duplicated/out-of-order events, concurrent purchases, delayed payments, upgrade/downgrade/cancel/expiry, refunds/disputes, sandbox isolation, account deletion, finance permissions and provider-specific management.
- Sandbox end-to-end: Stripe test cards, SCA, declined payments, renewal simulation, cancellation, retries, portal and webhook redelivery, sign-in across devices, existing store purchase/restore regression. Verify no production billing grants.
- Follow CLAUDE.md: local lint, database-backed tests, coverage and affected client/native/Playwright checks; one push per round, coordinate overlaps, exact-head CI before release. Do not claim physical-device verification without evidence.
- Deployment gate defaults off; approve live prices, key permissions, VAT treatment, finance roles, support/consumer cancellation/refund policy and storefront compliance. Verify live endpoint configuration and monitoring before activating. Keep rollback able to stop new checkouts without losing webhook reconciliation for existing customers.

## Official references

- https://docs.stripe.com/sandboxes
- https://docs.stripe.com/billing/subscriptions/build-subscriptions
- https://docs.stripe.com/billing/subscriptions/webhooks
- https://docs.stripe.com/customer-management/integrate-customer-portal
- https://docs.stripe.com/billing/revenue-recovery
- https://docs.stripe.com/keys
- https://docs.stripe.com/connect/accounts-v2
- https://docs.stripe.com/tax
- https://developer.apple.com/app-store/review/guidelines/
- https://support.google.com/googleplay/android-developer/answer/9858738

This document is a development handoff, not evidence that Stripe code, credentials, webhooks, prices, transactions, sandbox or CI have been implemented or verified.

## Owner decisions — 29 November 2026

- Sandbox-only development authority, UK-first launch, monthly and annual, 14-day introductory trial, discounts/referrals/promotion codes; Connect for business partners, creators and paid events. VAT status unknown.
- Proposed catalogue (not live and not yet created in Stripe): Premium £4.99/month or £39.99/year; Premium Plus £9.99/month or £79.99/year. Approximately 33% annual saving versus 12 monthly payments. Preserve monthly defaults and validate unit economics (mapping, voice, storage, store fees, tax) before release. UK App Store comparators: calimoto yearly £49.99; Detecht £6.49–£8.99 monthly and £49.99 annual options. Sources: https://apps.apple.com/gb/app/calimoto-motorbike-gps-routes/id1209129603 and https://apps.apple.com/gb/app/detecht-motorcycle-gps-app/id1373032762.
- Trial policy: one introductory trial per eligible rider across providers, payment method at signup on web, disclose renewal amount/date and cancellation, reminders before conversion. Prior subscription or trial is ineligible. Implement persistent history and transactional checkout reservation; test native trial eligibility separately. Promotion/referral defaults: no stacking or cash withdrawal, reward only after qualifying settled paid conversion and refund window, reverse on refunds/fraud, no live reward amounts yet.
- Stripe sandbox inspection: zero products and tax registrations; Tax settings pending head office. This does NOT establish UK VAT status. Defer product tax configuration and catalogue creation until actual VAT status is clarified; do not enable automatic tax. UK registration guidance: https://www.gov.uk/register-for-vat.
- Connect workstreams: independent merchants taking payments for their own goods/services are candidates for direct charges; creators and event organisers require separate merchant-of-record, delivery, refund and liability decisions (including possible destination charges or separate charges/transfers). Use Accounts v2, hosted onboarding, capability gating, ledger/reconciliation; do not finalize irreversible account settings or commission rates until reviewed. No live payouts.
- First implementation increment: backend/src/stripeCheckoutPolicy.ts builds sandbox-only hosted Checkout parameters from four allowlisted prices and server-supplied account/mode, customer ownership, subscription history and reservation evidence. It is intentionally NOT wired to HTTP routes and does not perform those checks against the DB or Stripe itself. No runtime enabling; real provider account verification, trusted ownership, reservation persistence, SDK, price verification and webhook handlers are mandatory before any checkout is reachable.
- Isolated Node 22 tests: six cases passed; module 100% line coverage, 87.18% branch coverage. Full repo lint/typecheck/DB and native tests not run locally (network/checkout unavailable). Exact-head CI required.

## Approved entitlement — group ride hosting (29 November 2026)

Owner approves Free: two hosted group rides per UK calendar month; Premium and Premium+: no subscription hosting quota. Joining is free on every plan; voice, live location (with consent), regroup, navigation, existing 20-member capacity and safety controls unchanged. No interruption of existing rides on downgrade or month rollover. Existing abuse/rate limits remain applicable.

Implementation decision: RideStore.createRide immediately creates a host-only room and endRide deletes it; there is no distinct start event. Reserve an account slot when creating the room, consume exactly once on the first successful non-host join, release if ended or expired before anyone joins. A consumed entry survives ride deletion and member removal. Record paid usage too, so upgrading/downgrading cannot reset history. At a UK calendar boundary, carry pending reservations into the new month for new-host admission; convert a pending reservation to usage in the month of first guest join. Never block a guest from joining an already-created ride; if carried reservations or a downgrade exceed the free allowance, accept the guest and disallow further hosting until allowance permits. Never terminate a ride or remove a member over quota.

Pending integration: durable per-account ledger with unique ride ID (not cascade-deleted by ride removal), idempotent reserve/consume/release, server time, transactional account locking and coordinated lock ordering with ride rows. Cover all create routes, join, cancellation, idle expiration, account deletion, month rollover, concurrent create/join/end and active subscription expiry. Gate off by default; staff-configured quota must be validated and audited, with a separate explicit release gate. No payment or entitlement checks in join, locations, voice or other active-ride paths. Server returns remaining and reset information for native/PWA Your Rides and hosting flows; show allowance while stationary, no upsells while moving, no lost state or automatic purchase. Test existing rides when feature enabled; define migration treatment rather than retroactively charging past usage.

First increment: backend/src/rideHostingPolicy.ts is a disconnected pure policy for paid/free allowances and Europe/London month selection. Six isolated Node 22 tests passed, 100% module line coverage, 95.45% branch coverage. These are arithmetic/policy tests, not database enforcement or end-to-end client verification. Full repository checks unavailable locally; exact-head CI required. No runtime restriction, dashboard or UI change in this increment.

## Approved entitlement — Nearby public chat (29 November 2026)

Public chat remains available to all tiers, without subscription-based speaking or listening time caps. Preserve consent, mute, block, report, voice token security, peer capacity, rate limits and operational kill switches. Existing shared TIER_RADIUS_MILES (1/6/20 mi) remains the single maximum-range authority. No increase until measured capacity and cost testing supports it.

Premium/Premium+ may optionally reduce their radius within their verified plan maximum (initial design: integer miles, minimum 1; reset to maximum). Free remains at 1 mi. Badge is off by default and strictly opt-in; it identifies a paid membership, not identity verification or moderation status. Derive badge from current server entitlement, never a client-chosen label. Downgrades clamp effective range; corrupt persisted preferences fall back to 1 mi rather than widening. Before integration, agree on whether to persist the clamped preference on downgrade so a later upgrade cannot unexpectedly widen visibility. Do not add upsells during riding.

First increment: backend/src/publicChatEntitlement.ts and matching tests. Pure policy only, no public chat route, voice room, presence, profile schema, client or dashboard edits. Six isolated Node 22 tests passed with 100% line/branch/function coverage for the new module, using a minimal local shared-package stub matching the inspected 1/6/20 constants. Full checkout, lint/typecheck, repository and native tests not run locally; GitHub DNS unavailable. Exact-head CI required.

Coordinate with the proximity-chat owner before modifying live.ts, presence filtering, token authorization, PWA or native voice screens. Future implementation must enforce effective range server-side for both directions of eligibility, reconcile/revoke stale pair authorizations after a radius or tier change, preserve private rides and all existing block/consent protections, and test simultaneous account changes and multiple devices. Badge publishing must respect profile visibility and explicit opt-in. No live payment or chat change in this increment.

## Hosting persistence increment

Staged SQL schema and transaction helpers in backend/src/rideHostingLedger.ts: account-level row locking, quota reads, reservations, first guest consumption and release without deleting used history. Account deletion cascades ledger data, ride deletion does not. Unexpired reservations carry across months. Calls are not yet connected to the migration runner or RideStore; callers must obey the lock ordering and insert the ride/code in the same transaction. Current overlapping PRs #652 (migrations) and #653 (live routes) require reconciliation. Six local mocked-query tests passed, new ledger module 100% line/branch/function coverage. SQL has not been executed against real PostgreSQL and end-to-end concurrency, schema and entitlement race tests remain outstanding. Do not enable enforcement or merge on this evidence alone. Stripe catalogue creation remains deferred because VAT treatment is unknown. No credentials or live resources changed.

## Creator payouts — approved workstream

Owner additionally approved the creator payout onboarding and dashboard workstream. See [Rider Social creator monetisation and payouts](CREATOR_PAYOUTS_IMPLEMENTATION.md) for the UI, security, acceptance and Connect gates. Sandbox only; no approval of commercial payout terms or irreversible account configuration. First status policy and five isolated tests implemented.

## Sandbox Checkout and Portal orchestration — 29 November 2026

Added backend/src/stripeSandboxSessions.ts and six mocked provider tests. The service calls a dependency-injected Stripe provider to verify the expected platform account, non-deleted sandbox customer and exact active GBP recurring price/cadence before Checkout. The sandbox amounts are the previously agreed test defaults, not live prices. Stable checkout idempotency key derived from durable reservation ID; requires matching account/customer/mode, open test session, expiry and HTTPS Stripe-hosted URL. Portal requires an explicit trusted configuration ID and bound customer; no fallback to default configuration. No entitlements granted on return. The provider adapter must verify a restricted sandbox-only key before making API requests; the caller must bind customer/reservation to the authenticated rider, persist the session and expiry, reconcile uncertain create responses using the same idempotency key, and never expose provider errors or URL tokens in logs. Portal configuration capabilities must be verified before enabling. Webhooks and durable ownership/entitlement data are still mandatory. No real provider, route or database wiring in this increment.

Local verification: 6/6 tests passed with 100% new module line/branch/function coverage and strict TypeScript source check (using a local copy of the checkout policy function/type definitions). Full repo checkout, registry and PostgreSQL unavailable locally; GitHub and npm DNS fail. Exact-head CI needed. No new dependencies, live actions or changes to overlapping migration and voice routes. VAT and commercial Connect responsibility decisions remain unresolved; do not enable automatic tax, create real payout accounts or deploy.
