# Rider Comms

Expo/React Native for proximity-based rider communication and private group rides. The monorepo contains the native app, a dependency-light Node.js API, PostgreSQL persistence, and shared TypeScript logic.

## Project snapshot

- **Lifecycle:** release candidate. Store submission requires the release-specific acceptance evidence and outstanding checks in [LAUNCH_CHECKLIST.md](LAUNCH_CHECKLIST.md).
- **Main checks:** every change lands through a pull request whose CI `verify` job is green; Railway deploys the backend from `main` behind a database-aware health check (`/ready`), and the branded public site and Staff Hub have their own release paths.

See [PROJECT_STATUS.md](PROJECT_STATUS.md) for the detailed current handover, active PR ownership/overlap, release blockers and source-of-truth rules.

## Current status

Working and verified in this repository:

- Postgres-backed username/password accounts with expiring, revocable bearer sessions; native tokens use SecureStore.
- Actor-authorised profiles, rides, friendships, messages, hideouts, presence, blocks, reports, and account deletion.
- Instagram and TikTok profile usernames with Public, Friends only, or Private visibility.
- Private ride creation, joining, roster polling, host removal, leaving, and ending.
- Opt-in foreground GPS presence with server-controlled mutual radius, fresh/accurate fix validation, indexed geographic candidate queries and durable cross-replica transition state.
- In-app plan preview, privacy/safety information, and direct-message block/report controls.
- Shared geo, ride-code, rate-limit, zone-transition, and audio-priority algorithms.
- Foreground GPS and navigation health remain independent of app settings.
- Active-ride voice surfaces report token, LiveKit and native audio-routing failures explicitly. The ride sheet shows whether music is playing; on Android it also has previous, play/pause and next buttons for the rider's music app (iOS doesn't allow controlling other apps, so it points to helmet buttons).
- Android and iOS Metro exports plus an EAS internal Android APK profile.

Known limitations:

- Account credentials, expiring sessions, profiles, rides, friendships, messages, hideouts, presence, hazards, moderation records and scenic-route submissions are durable in Postgres. Anonymous guest sessions are process-local and disappear on restart by design; they are not recoverable accounts.
- The native client uses a real Apple Maps/Google Maps surface for the rider's own location, selected places, shared destinations and hazard coordinates. Nearby riders are deliberately shown as a privacy-preserving count because the public presence API does not expose their exact coordinates. Riders can choose Rider Comms in-app guidance or explicit Google Maps, Waze, or Apple Maps handoff in Settings; the native in-app route client remains a pre-release development path until physical riding/background/voice validation is complete. A production Android build still needs a restricted Maps SDK key.
- Earlier physical-device tests confirmed LiveKit ride/public proximity voice and VOX gating; they do not establish acceptance of the current signed build. Native audio-session/Bluetooth coexistence is implemented, and Android voice now starts a microphone-typed foreground service before LiveKit audio so an active call remains eligible for background execution. Repeat two-rider voice, headset and reconnect acceptance on the current signed candidate. Wind/engine-noise, Android locked-screen continuity, navigation-prompt and external-music coexistence still need physical-device validation.
- Store billing is implemented with server-side Apple App Store and Google Play verification, renewal refreshes, and account-bound subscriptions. Purchases remain disabled until the production store credentials and store-side products/notifications are configured; see [SUBSCRIPTIONS.md](SUBSCRIPTIONS.md).
- Scenic-route discovery is available, but still needs broader route coverage and live road-condition data.

Account recovery, the retention schedule, moderation tooling, monitoring and provider backups are in place. Before real riders' data goes in, the owner still needs to complete the off-site backup configuration, legal details, support/moderation operations, store setup, and physical-device checks; see [LAUNCH_CHECKLIST.md](LAUNCH_CHECKLIST.md) and [COMPLIANCE.md](COMPLIANCE.md).

## Setup and verification

Node.js 22 or newer is required.

```bash
npm install
npm run check
npm run test:pages:visual
npx expo-doctor mobile
```

The Pages browser checks exercise Staff Hub, public pages and the isolated native map preview. Native rider flows have their own Jest and device acceptance checks.

Run the API:

```bash
npm run dev:backend
```

Run the mobile app on the same network:

```bash
npm run start --workspace=mobile
```

The development API host is normally derived from Expo. Override it for a deployed HTTPS API:

```bash
EXPO_PUBLIC_API_URL=https://api.example.com npm run start --workspace=mobile
```

For a deployed API, configure the exact browser origins that may call it:

```bash
CORS_ALLOWED_ORIGINS=https://staff.btslabs.co.uk
TRUST_PROXY=true
HOST=0.0.0.0
PORT=4000
```

Private Railway PostgreSQL URLs can omit `sslmode`. External PostgreSQL URLs
must use `sslmode=require`, `verify-ca`, or `verify-full`; certificates are
always verified. If the provider uses a private CA, set `DATABASE_CA_CERT` to
its PEM chain (literal newlines or escaped `\n` are accepted).

`CORS_ALLOWED_ORIGINS` is a comma-separated allowlist. Production origins must
use HTTPS and must not include a path. Set `TRUST_PROXY=true` only when the API
is behind a trusted reverse proxy that replaces `X-Forwarded-For`; otherwise
leave it false.

Outages are caught from outside by a 10-minute GitHub check that emails you and opens an issue; see `UPTIME.md`.
Capacity figures and how to load test are in `LOAD_TESTING.md`.
What riders see and what to do when Railway, LiveKit, Google or Resend is down is in `OUTAGES.md`.
Accessibility checks and the remaining manual checklist are in `ACCESSIBILITY.md`.

Voice uses LiveKit via `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` on the backend (LiveKit Cloud or self-hosted). To run your own LiveKit server instead of paying for LiveKit Cloud, follow `SELF_HOSTED_VOICE.md`.

Error alerts: the production server emails staff when a request fails with a
500, the process crashes, or an app sends a crash report. The first error in
a quiet period is sent at once; later ones are batched into at most one email
every 15 minutes. Recipients are `ALERT_EMAIL` (comma-separated) if set,
otherwise every admin account (`ADMIN_RIDER_IDS` / `users.is_admin`) with a
verified email. Delivery uses the same Resend settings as account email. The API exposes `/health` and `/ready`, emits structured JSON
request logs, carries a safe `X-Request-ID`, and shuts down gracefully on
`SIGTERM`/`SIGINT`. `/health` is process liveness only; `/ready` verifies the
PostgreSQL connection and migration state. Production startup applies all
pending migrations before opening the HTTP listening socket, and graceful
shutdown drains both HTTP traffic and the PostgreSQL pool.

### Branded Staff Hub and public website

Use the branded [Staff sign-in](https://btslabs.co.uk/staff/), [Staff Hub](https://staff.btslabs.co.uk/staff/) and [Support](https://btslabs.co.uk/support/). Rider Comms is distributed through the native apps only; the manual legacy Pages workflow is not the release path for these branded sites. Do not dispatch it as part of a native release.

The native Expo client uses `react-native-maps`, which can be tested in Expo Go
without additional native setup. iOS uses Apple Maps by default. A standalone
Android release still requires the Maps SDK for Android to be enabled and a
restricted key tied to `com.ridercomms.app` plus the signing certificate SHA-1;
configure that key through the `react-native-maps` Expo plugin for the release
build. Native place search and in-app route guidance go through the backend
(`POST /places/search`, `/places/nearby` and `/directions`), so the app bundle
carries no Google web-service key. Configure `GOOGLE_DIRECTIONS_API_KEY` and,
optionally, a separate `GOOGLE_PLACES_API_KEY` on the backend only (see
`.env.example`).

### Native app links and maps handoff

The native client accepts validated navigation links using the app scheme:

```text
ridercomms://navigate?lat=51.5074&lon=-0.1278&label=Tower%20Bridge
```

Cold-start and running-app links are filtered through the same coordinate
parser before React Navigation opens the Map tab. The Navigation preference in
Settings is device-local and account-scoped. Destination actions can stay
inside Rider Comms or hand off explicitly to Google Maps, Waze, or Apple Maps;
hideout destinations use the same preference. External navigation is OS/web
linking only; it does not provide or imply an Uber Eats, Deliveroo, or other
partner integration.

These links require Rider Comms to be installed on iOS or Android.

With an authenticated Expo account, build an installable Android preview:

```bash
cd mobile
npx eas-cli build --profile preview --platform android
```

See [docs/spec.md](docs/spec.md) for the product specification and [AUDIT.md](AUDIT.md) for the engineering assessment.

## Branded Staff Hub operations

The public [Staff sign-in](https://btslabs.co.uk/staff/) links to the
[Staff Hub](https://staff.btslabs.co.uk/staff/). Public help belongs at
[Support](https://btslabs.co.uk/support/). Keep these entry points on their
branded hosts; do not revive the retired Rider browser app or publish a legacy
redirect.

Keep the backend's existing authorised staff origins, including
`https://staff.btslabs.co.uk`, in `CORS_ALLOWED_ORIGINS`. Do not add the public
marketing origin to authenticated staff endpoints. The list takes origins
only (no path, trailing slash or wildcard). Public support and recovery
origin rules are separate. Do not edit production configuration solely to
perform a rehearsal.

Before a Staff Hub release, verify the deployed bundle and service worker,
and the staff login, `GET /admin/me` and logout preflights from the branded
staff origin; the marketing origin must still be denied on staff paths.
Use a designated staff account in a fresh browser profile to verify login,
existing MFA/recovery, role access and sign-out. An allowed preflight
is not successful authentication. Passkey activation is a separate change.

The repository can build an isolated Staff shell with
`node scripts/build-pwa.mjs --branded-staff` for local rehearsal. The independent
branded site's authoritative source and version must be checked before
publishing; a repository build alone is not evidence of the deployed version.
Serve a single installable shell at `https://staff.btslabs.co.uk/staff/`
with its manifest, worker and assets on the same host. Preserve restrictive
CSP, no-index and server-side role checks. No-index is not access control.
Use a host identity gate for a private preview, in addition to backend checks.

Browser sessions, Home Screen installs and caches are origin-specific.
Sign in afresh at the branded address and reinstall there if needed. Never
copy tokens between origins. Verify refresh, role denial, sign-out and
worker rollover. For rollback, restore the last verified branded site
version with its matching worker/cache revision; do not restore old public
URLs or change staff access rules. Verify public support using disposable
data before a public website release.

Local rehearsal: run `node --experimental-strip-types --test tests/brandedStaffCors.test.ts`
from `backend/` against an empty disposable PostgreSQL test database.
The rehearsal exercises allowed/denied origins, role checks, authenticator
enrollment, recovery and sign-out on separate sessions. Legacy-origin cases
in this fixture test compatibility only and do not authorise redeployment.
It does not verify the live host, browser installation or production secrets.
