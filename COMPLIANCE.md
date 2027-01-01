# Mobile store readiness

The step-by-step App Store submission guide, with App Store Connect answers and reviewer notes, is in `APP_REVIEW.md`. Store review compliance is an ongoing operational obligation, not something code alone can guarantee. The current release target is UK-only manual iOS; Android release is paused. The next signed build remains held under the private end-to-end encryption and export classification gates in `APP_REVIEW.md`. The checklist describes obligations, not verified approvals.

## Source-level safeguards (verify on the signed release candidate)

- "While Using" location permission with an in-context prompt, opt-in sharing and explicit leave. The app never asks for Always (or Android background) location. The only background use is turn-by-turn navigation the rider starts: iOS shows its location indicator and Android a navigation notification, and updates stop when navigation ends. Sharing with riders still happens only while the app is open.
- Store technical checks in CI on every native build: iOS purpose strings for every linked privacy-sensitive framework and a bundled privacy manifest; Android target API 36, 16 KB page-size support, and a manifest limited to the declared permissions (`scripts/check-ios-purpose-strings.sh`, `scripts/check-android-release.sh`).
- Android 12+ Bluetooth and Android 13+ notification permissions requested in context when voice or navigation starts; voice and navigation keep working if either is denied.
- Secure device storage for the guest bearer token and server-derived actor identity.
- Atomic in-app account deletion that revokes sessions and removes the rider's durable profile, social, message, ride, friendship, hideout, presence, hazard, moderation and submitted-route data.
- Agreement to the Terms of Service and Community Guidelines at signup, and once for existing accounts whenever the terms version changes (`TERMS_VERSION`). Posting, chat and voice are refused until the rider agrees.
- Server-side filtering of slurs and explicit terms in usernames, display names, handles, social usernames, hideout names and messages (`backend/src/contentFilter.ts`).
- Report and block from profiles, chats, the ride roster, friend requests and the Nearby Voice rider list (with per-rider mute), plus a Blocked riders list in Settings. Blocking removes the friendship and prevents messages, friend requests and Nearby pairing in either direction.
- Published Privacy Policy, Terms, Community Guidelines and Support pages, generated from `legal/` (`npm run build:legal`) and linked from signup, the Legal screen and Settings.
- Instagram and TikTok usernames with independent Public, Friends only, and Private visibility.
- In-app privacy, safety and community-rule summaries linking to the published pages.
- iOS privacy manifest declaring collected data types and required-reason APIs, a full-bleed app icon and splash screen, explicit application identifiers, Android versioning, and an EAS internal APK profile.
- No advertising SDK, tracking permission, background-location permission, billing unlock, or unimplemented video feed is exposed in the native build. Microphone permission is declared only for the explicit rider voice features.
- Location permissions, consent and active navigation GPS checks are kept separate.

## Required before public iOS submission (Android reference only)

1. Operate the data controls now in the repository: password-reset account recovery, the retention schedule and scheduled deletion sweeps (`RETENTION.md`), and encrypted nightly backups with a restore-verification script (`BACKUP_RESTORE.md`). Still required: configure the backup secrets and private-key custody, confirm the database host encrypts storage at rest, run and record the monthly restore drill, and settle the open retention decisions listed in `RETENTION.md`.
2. Complete the published legal pages: fill in `legal/site-details.json` (company name, support email, postal address), have a lawyer complete the bracketed legal sections the pages still show, run `npm run build:legal`, and configure a monitored support address.
3. Staff the moderation queue. Reports now carry a review status, admins can dismiss them or suspend riders, and every decision goes to an audit log (see `MODERATION.md`). Still required: named moderators, published response targets, and a monitored appeals/support channel.
4. Complete Apple privacy nutrition labels, content-rating, target-audience, account-deletion URL, and testing-access declarations accurately. Retain Google Play Data safety and store declarations for a separately approved Android release.
5. Add acceptance of Terms and Community Guidelines before any future user-generated video upload. The video feature must include proactive filtering, report/block tools, moderation, age controls, per-post Public/Friends/Private visibility, and separate product and safety review before introducing any new video surface.
6. Complete physical-device accessibility, navigation and motorcycle distraction testing, including permission denial, tunnels/GPS loss, reconnect and background/foreground transitions. The retired Ride Safe and parked-mode product features are not release requirements and must not be restored.
7. Verify Apple developer account, signing credentials, production identifiers, store listing, screenshots, reviewer notes and private TestFlight testing group. Do not resume Android release preparations without separate approval.
8. Verify every production third-party integration, including maps/navigation, voice, billing receipt validation, abuse tooling, and the deployed HTTPS API.

## Internal testing

Use the existing local checks and Expo exports where approved; they do not establish physical-device acceptance. Private iOS distribution requires authorised signing and the production TestFlight profile after the release holds are resolved. Android internal distribution remains paused.
