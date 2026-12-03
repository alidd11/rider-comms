# Rider Social — product development programme

## Positioning
A separate entertainment and community product for motorcyclists, built on a shared Rider Comms account, not a generic TikTok clone. Prioritise the motorcycle community before considering wider automotive audiences. No public launch or production changes are authorised by this plan.

## Release gates and sequence
1. **Foundation** — search-visible by default for eligible Social participants, disclosed at entry, server-backed hide control, no enrolment from the shared Rider Comms app, bounded and rate-limited discovery; current posting/moderation controls, secure media pipeline, native/PWA parity. Search visibility is not private-profile access control; separate controls are required for posts, follower lists and shared links. Age self-declaration is not age assurance. Review age safeguards and Social-specific privacy/terms before public beta.
2. **Reliable media** — finish resumable storage/leases, cleanup, finalisation and byte progress; actual client integration, offline recovery, verified native and WebKit; benchmark HD encoding, disk, CPU and ride/voice isolation. No new paid infrastructure without approval.
3. **Discovery and retention** — safe, chronological fallback and a transparent ranking experiment, event consent/minimisation, explicit topic preferences, reset/opt-out, diversity, recency and safety filters. Avoid engagement-only objectives. Measure repeat active riders, creator activation, returning viewers, playback start latency, errors, moderation reports and feed quality; define baseline before thresholds.
4. **Creator tools** — video trim/cover, captions, accessible playback, drafts, scheduled posting, Stories, official editorial uploads through the same scanner, analytics and moderation. Rights-cleared original audio only until licensing is approved.
5. **Rider-specific value** — optional completed-ride links with endpoint redaction and no live/private coordinates, digital garage, safe event discovery and club integration; never encourage app use while riding.
6. **Commercial readiness** — creator eligibility, marketplace/affiliate disclosure, advertising, payouts, taxation and rights review, fraud prevention, moderation staffing and unit economics. Separate approval for financial changes and any production billing activation.
7. **Launch** — creator seeding, invite cohort, measured retention and safety review, gradual expansion, rollback switches. Do not claim competitive parity or viability before evidence.

Each increment must have server authorization, negative tests, native/PWA parity, CI exact-head evidence and independent real-device checks where appropriate. PR #652 merged on 1 December 2026. Continue in a new draft PR from main; document dependencies and coordinate cross-PR files. Do not merge or deploy from this roadmap.
