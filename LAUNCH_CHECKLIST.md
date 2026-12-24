# Launch checklist

Release checklist for Rider Comms. Verify each item against the exact
signed candidate and deployed services. This is not a claim that every
feature is complete. Maintain one current release record; do not repeat
checks already evidenced for the same build.

## Already done

- Historical two-rider helmet voice tests passed on older builds; repeat
  the acceptance on the next signed candidate.
- Privacy, Terms and Support are served on the branded BTS Labs website;
  verify current text and support/moderation ownership before submission.
- Store answers drafted: App Store listing, privacy labels, age rating,
  review notes, and Google Play Data safety (`APP_REVIEW.md`).
- Production monitoring: the backend checks branded product and privacy
  pages every five minutes. GitHub uptime checks are scheduled every ten
  minutes. Error alerts, request tracing and database-aware readiness are
  separate checks.
- Verify current Railway snapshot settings; do not assume a historical
  schedule proves that snapshots exist.
- A daily encrypted database backup (Railway `db-backup` service, 02:41
  UTC). Each copy is verified by a test restore before upload and kept for
  30 days. The owner holds the decryption key, `rider-comms-backup.agekey`.
- Both apps show "No connection" when a rider loses signal (#398).
- Both native apps compile and launch (iPhone simulator, Android emulator)
  on every mobile change and weekly, including after the LiveKit 3.0
  upgrade. Voice itself still needs the device check below.
- Store technical checks run on those builds: the iPhone app has a purpose
  string for every privacy-sensitive framework it links and bundles its
  privacy manifest. The Android APK targets API 36, supports 16 KB memory
  pages, and requests only the permissions the store answers describe.

## 0. Google Cloud API key (verify current evidence first)

Two live features are waiting on this: **place search** in both apps, and
**photo and Reel posting in Rider Social**. The backend has one Google key,
stored on Railway as `GOOGLE_DIRECTIONS_API_KEY`. Historical provider failures included:
search gets `PERMISSION_DENIED`, and on 2026-11-19 the Rider Social content
check got "Requests to this API vision.googleapis.com … are blocked". Every
upload is refused until the check can run, so nothing is posted unchecked.

1. In Google Cloud Console, go to **APIs & Services → Library** and make sure
   **Places API (New)**, **Routes API** and **Cloud Vision API** are all
   enabled for the project. Cloud Vision is already on.
2. Go to **APIs & Services → Credentials** and open the backend's key.
3. **API restrictions:** keep the key restricted to the required APIs:
   **Places API (New)**, **Routes API** and **Cloud Vision API** as applicable.
4. **Application restrictions:** **None**. The key is used only by the
   server, so website or app restrictions block it.
5. After an authorised configuration change, verify place search and use
   an approved isolated Social. moderation fixture. If either fails, the backend logs say why
   (`places_provider_refused`, `media_scan_refused`).

Verify the current Cloud Vision pricing and budget before enabling any
paid scanning. Do not enable public posting just to test the provider.

## 0b. Railway infrastructure

Verify current database recovery settings and Social. media storage region,
privacy and moderation gates against the deployed configuration. Social.
remains invite-only. Any live storage migration or backup setting change
requires a separate approved plan, including cost, residency, retention,
rollback and recovery evidence. Do not delete or migrate an existing bucket
from historical assumptions.

## 1. Legal and support (about a day, plus lawyer time)

**Verify current email delivery using a disposable account when needed.**
On 2026-10-05, Resend refused a new rider's verification email (HTTP 403),
twice. Your own alert emails still arrive. That pattern almost always means
the sending domain isn't verified in Resend, so it only delivers to the
account owner. Until a rider verifies their email they can't go live, join
voice, message, send friend requests or report hazards.

1. In Resend (resend.com → Domains), add a domain you own, for example
   `ridercomms.app`, and add the DNS records it shows at your domain
   registrar. Use only the current branded domain.
2. If a sender change is needed and authorized, set `RESEND_FROM_EMAIL` on the
   Railway backend to an address on it, for example
   `Rider Comms <noreply@ridercomms.app>`.
3. Sign up with a fresh email and check the verification email arrives. If
   it doesn't, the backend log line `Resend returned HTTP …` now includes
   Resend's reason.

1. Fill in `legal/site-details.json`: company legal name, support email and
   postal address. Then run `npm run build:legal` and merge.
2. Have a lawyer complete the sections the pages still show in brackets:
   data protection officer or representative, international transfers,
   police and camera reports, liability, and governing law.
3. Set up the support inbox and make sure someone reads it. Apple checks
   that it works.
4. Name who reviews reports. The app promises review within 24 hours
   (`MODERATION.md`).

## 2. Backup key, and optionally an off-Railway copy

1. **Save the backup key** (`rider-comms-backup.agekey`, sent in the
   session) in your password manager and one other safe place. Without it
   the daily backups can't be restored.

The Railway job reports offsite encrypted upload and readback. That is
not independent decryption and restore proof. The separate GitHub backup
workflow requires:

1. The same age public key, or a new key pair.
2. A read-only database role, a TCP proxy on the Postgres service, and TLS
   on Postgres. The plain image has no certificate.
3. The `BACKUP_AGE_RECIPIENT` and `PRODUCTION_DATABASE_URL` repository
   secrets.
4. One manual run of the Database backup workflow, then a restore drill.

Steps and commands are in `BACKUP_RESTORE.md`. Missing configuration fails the GitHub job; it does not produce a copy.
Do not dispatch against production or transfer secrets without authorization.

## 3. Apple (a few days, mostly Apple's review time)

1. Join the Apple Developer Program and register the bundle ID
   `com.ridercomms.app`.
2. Decide the encryption export answer with your lawyer or export adviser
   before the first upload (`APP_REVIEW.md`, "Known judgement calls"). It
   decides one line in `mobile/app.json` and whether France needs a
   declaration.
3. Build and upload:
   `cd mobile && npx eas-cli build --platform ios --profile production`,
   then `npx eas-cli submit --platform ios`. Build numbers increment
   automatically. Or from GitHub, without a computer: Actions → **Release
   apps** → Run workflow (platform `ios`, profile `production`, tick
   *submit*). It needs the repository secret `EXPO_TOKEN` (an Expo access
   token) and the repository variable `EAS_PROJECT_ID` (from step 4's
   `eas init`), and says which is missing if either isn't set. The
   `preview` profile gives an install link for testing instead.
4. Push notifications (friend requests and messages) for the native
   iOS and Android apps:
   - Link the app to an Expo project: `cd mobile && npx eas-cli init`,
     then set its project id as the EAS environment variable
     `EAS_PROJECT_ID` (or leave the `extra.eas.projectId` that `eas init`
     writes into `app.json`). On the iOS production builder, the app can use
     Expo's own `EAS_BUILD_PROJECT_ID` when neither is set, and rejects a
     missing, invalid or conflicting ID instead of producing a build that
     cannot register reliably. It sets the production APNs mode; verify
     `aps-environment=production` in the exact signed app as well. Neither
     check verifies the APNs credentials or proves delivery.
   - iOS: `npx eas-cli credentials`, choose iOS, and let it create a push
     key (APNs). Build again so the app has the push entitlement.
   - Android: create a Firebase project for `com.ridercomms.app`, upload its
     FCM v1 service account key with `npx eas-cli credentials` (Android →
     Google Service Account → push notifications), and add
     `google-services.json` to the app config.
   - Optional: if you turn on "enhanced push security" in Expo, set
     `EXPO_ACCESS_TOKEN` on the server (Railway).
   - Test on a real phone: Settings → Notifications → turn it on. Use
     Staff Hub’s **Send test to my devices** for a private check, and verify
     friend request and message pushes separately in the foreground and
     background. Check that tapping opens the intended destination.
   - Staff Hub counts accepted push tickets, not delivery. For an existing
     self-test, use **Copy test reference** in Send history to find its `push_staff_test_receipts`
     event in the authorised logs. After 15 minutes, submit only those
     receipt IDs to `node --experimental-strip-types scripts/check-expo-push-receipts.mjs`
     on stdin in the authorised environment. Do not paste provider IDs or
     credentials into chat, issues or command arguments. The tool only reads
     receipts and prints counts. Handoff to Apple or Google is still not
     proof that the phone received or showed it. [Expo push receipt guide](https://docs.expo.dev/push-notifications/sending-notifications/#check-push-receipts-for-errors).
5. Create two demo accounts with verified email that are friends with each
   other, for App Review.
6. Capture screenshots from the exact signed release candidate for the
   currently required App Store Connect screenshot slots.
7. Fill in App Store Connect from `APP_REVIEW.md`: listing copy, privacy
   label, age rating, and review notes with the demo accounts.
8. Optional: to make shared links open the app, add the Apple Team ID and
   the association file (README, "Native app links and maps handoff").

## 4. Google Play (paused; separate future release scope)

1. Create a Play Console account and app.
2. Create the Android map key. Without it the Android map can't load, and
   the production build refuses to start:
   - In Google Cloud, enable **Maps SDK for Android** and create an API key.
   - Restrict it to Android apps: package `com.ridercomms.app` with the
     SHA-1 of the EAS upload key (`npx eas-cli credentials`) and of Play's
     app signing key (Play Console → Test and release → App integrity).
   - Save it in EAS as `GOOGLE_MAPS_ANDROID_API_KEY` for the production
     and preview environments: `npx eas-cli env:create --name
     GOOGLE_MAPS_ANDROID_API_KEY --environment production --environment
     preview --visibility sensitive`.
3. `cd mobile && npx eas-cli build --platform android --profile production`.
4. Fill in Data safety, target audience, content rating and the account
   deletion URL from `APP_REVIEW.md`.
5. Record the two short videos Play asks for to justify the foreground
   services: voice keeps going after the screen locks, and navigation keeps
   speaking turns after the screen locks (`APP_REVIEW.md`).

## 5. Device checks before submitting

On a real iPhone, with location and microphone allowed:

- Navigation with turn prompts while riding, including losing GPS in a
  tunnel.
- Navigation with the phone locked: start a route, lock the phone, and
  check the next turn is spoken, with and without voice chat and music
  playing. iPhone shows the blue location pill; Android shows a "Rider Comms
  navigation" notification. Both disappear when navigation ends.
- On both platforms, verify the retired automatic screen lock is absent and location permissions and navigation still work.
- VoiceOver on sign-in, map, ride and chat, and the largest Dynamic Type
  size (`ACCESSIBILITY.md`).
- Account deletion from Settings.
- Voice on the first native build after the LiveKit React Native 3.0
  upgrade (#391): a group ride and Nearby, on iPhone and Android.
- Music from the rider's own app during a ride: it keeps playing, quieter,
  under voice chat and turn prompts, on iPhone and Android.
- Dark and light mode on Android follow the phone's setting.

## 6. Submit

Submit for review in App Store Connect. If App Review asks for sign-in-free
browsing, the planned answer is in `APP_REVIEW.md` ("Known judgement
calls").
