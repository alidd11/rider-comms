---
name: parity-audit
description: Compare the supported native Rider Comms journeys on iOS and Android without restoring the retired rider web app. Use when changing rider-facing functionality.
---

# Native platform parity audit

Rider Comms has native iOS and Android clients in `mobile/`. Android release
work is paused unless explicitly scoped; shared fixes must still preserve its
existing contracts. The branded Staff Hub and public BTS Labs website are
separate surfaces. Repository web fixtures are for tests only, not a rider
product or a reason to recreate a retired web app.

1. List the affected screens, controls, permissions, loading, error, empty,
   offline, accessibility and back/close outcomes.
2. Follow the iOS and Android entry points and shared modules. Preserve
   intentional differences in storage, permissions, audio, maps and OS UI.
3. Check the backend contract, consent boundaries, stale responses and
   per-account storage. Do not duplicate shared logic to achieve parity.
4. Run the relevant Jest, shared and backend tests, plus lint and typecheck.
   Use `scripts/check-native-a11y.mjs`, `scripts/check-native-permissions.mjs`
   and `scripts/check-rider-web-retirement.mjs` through the existing lint
   command. Update native smoke assertions when the changed journey is covered.
5. Record the exact source commit and platform evidence. A simulator, export
   or fixture does not prove signed-phone behavior.

Do not restore old web links, test-only UI, Ride Safe or parked-mode features.
Keep separate release approval and avoid starting a cloud build for a docs-only
or backend-only check.
