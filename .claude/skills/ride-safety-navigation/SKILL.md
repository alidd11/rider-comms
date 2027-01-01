---
name: ride-safety-navigation
description: Review changes that affect riding: turn-by-turn navigation, safe controls, GPS handling and location privacy. Use when touching movement detection, the map while riding, navigation, or anything that sends or shows a rider's position.
---

# Ride safety, navigation and location privacy

Riders use Rider Comms on a moving motorcycle. A change here is judged first
by whether it distracts a moving rider or exposes where someone is.

## Current product boundary

- Ride Safe and the parked-mode product feature were retired. Do not recreate
  a generic speed-based lock, toggle, banner or legacy web implementation.
- Retain location permission handling, consent, current navigation behavior
  and narrowly scoped report safeguards. The existing Android Nearby report
  guard is separate from a general movement lock; do not widen or remove
  its semantics without a separately reviewed product decision.
- Prefer large tap targets, glanceable output and spoken guidance. Do not
  require typing or a long read while riding.
- Verify unknown, stale and inaccurate GPS behavior, permission denial and
  foreground/background transitions on the affected native paths.

## Navigation

- Shared, tested modules:
  - `navigationGuidance`
  - `navigationCamera`
  - `navigationRoadEvents`
  - `positionInterpolation`
  - the navigation puck
- Compare shared modules and the native platform adapters. Run the active
  navigation and native accessibility checks from the root lint command.
- Keep the supported Google Maps, Waze and Apple Maps hand-off behavior
  consistent through native tests; do not recreate retired web counterparts.
- While navigating, the map owns the screen: the Where to drawer and other
  overlays step aside.

## Location privacy

- **Nearby never shows exact positions.** Riders in range appear as a count
  ("exact locations private").
- **The server rejects bad fixes.** Fixes older than `MAX_PRESENCE_FIX_AGE_MS`
  or less accurate than `MAX_PRESENCE_ACCURACY_METERS`
  (`backend/src/routes/context.ts`) are refused.
- **Private ride location needs consent inside the ride.** It is shared only
  with that ride's members and stops when the rider leaves.
- **Turning sharing off is immediate.** Turning Nearby or sharing off removes
  presence on the server straight away and hangs up Nearby Voice
  (`backend/src/routes/live.ts`).
- **Check every response.** For any new endpoint or payload, confirm it can't
  return another rider's coordinates unless they are in the same ride and have
  consented. Blocks apply both ways.

## Before committing

- Run `npm run lint` and the backend tests for the routes touched.
- Run relevant native Jest tests under `mobile/tests-jest/`, shared tests,
  and the backend Nearby/ride tests. Use the current native smoke flow where applicable.
- Say in the PR what a moving rider now sees, and whether anything new is
  usable while moving.
