# App Store submission guide

Draft App Store Connect answers for Rider Comms. Verify them against the signed release build and the intended storefronts before submission.

**Release status (30 December 2026):** the installed private Build 14 is a
baseline only. Both Nearby and Group Voice were reported connected but silent
on two iPhones. The underlying cause is not established. Do not upload a new
build or use the voice descriptions below as verified storefront claims until
the corresponding signed acceptance tests pass. The next build is held for
verified private end-to-end encryption; no additional hosted build, signing,
public submission or paid compute is authorised by this document.

## Before you submit

1. **Verify the Rider Comms policies on BTS Labs** against the release build. This candidate targets a UK-only manual iOS release; confirm that setting before scheduling availability. Android release remains paused.
2. **Confirm who monitors Rider Comms support requests.** The public Support and account-deletion pages direct riders to the BTS Labs contact page.
3. **Confirm who owns the moderation queue.** The public policy commits to
   reviewing reports within 24 hours. Verify staffing and escalation coverage
   before submitting the listing or review notes.
4. **Create a demo account for App Review**, with the email verified.
   Ideally create a second account and make the two friends, so the reviewer
   can see chat and the ride roster.
5. **Apple Developer setup.** You need an Apple Developer Program membership,
   the bundle ID `com.ridercomms.app`, and, only after the release holds are
   resolved and separate build approval is granted, signing via the approved
   production profile and private TestFlight distribution.
6. **Test the signed release candidate on two physical iPhones.** Run [Signed iPhone acceptance](#signed-iphone-acceptance) and the checks in `ACCESSIBILITY.md`.

## Account-link cutover check

Verify that new verification and reset emails use the current BTS Labs
links and that both actions work against the intended backend. Reissue any
expired or obsolete account links through the supported account flow; do not
restore a retired rider web app or redirect. Preserve the branded Staff Hub,
its permissions and the trusted Maps beta launcher. In-app deletion and the public deletion request page must both
be verified; one isn't a replacement for the other.

## App Store Connect answers

| Field | Answer |
| --- | --- |
| Privacy Policy URL | https://btslabs.co.uk/privacy/ |
| Support URL | https://btslabs.co.uk/support/ |
| Marketing URL (optional) | https://btslabs.co.uk/apps/rider-comms/ |
| Category | Navigation (primary), Social Networking (secondary) |
| Price | Proposed free download. Premium and Premium+ are auto-renewing subscriptions with monthly and annual iOS products. Verify the UK catalogue and localized StoreKit prices before submitting; do not advertise a product the store does not return. See `SUBSCRIPTIONS.md`. |
| Sign-in required | Yes. Give the demo account in Review Notes. Password sign-in remains available; Sign in with Apple is conditional on the native capability and backend availability. |
| Encryption export | **Confirm classification before public submission or a new signed upload** (see "Known judgement calls"). The candidate omits `ITSAppUsesNonExemptEncryption` pending a supported determination; answer Apple’s questionnaire accurately, including bundled WebRTC. |
| Content rights | The app shows riders' own content, plus Google and Apple maps under their terms. Route photos are licensed (`ROUTE_IMAGE_LICENSES.md`). |

### Age rating questionnaire

Your answers decide the rating. These match the app as built:

- **User-generated content:** yes (chat, profiles, voice), with reporting, blocking and filtering.
- **Messaging and chat:** yes.
- **Location sharing:** yes, opt-in only.
- Everything else (violence, sexual content, gambling, drugs, horror, mature themes): none.
- **Web access:** no general web browser. External support, legal and map-provider links open outside the app.

The Terms set a minimum age of 16, so pick the rating band that covers that.

### App Privacy ("nutrition label")

The following is the intended disclosure for the next signed candidate.
Verify the generated privacy report and published App Privacy answers; the
existing signed Build 14 archive cannot be modified in place.
For every row: not used for tracking, and no third-party advertising.

| Data type | Linked to the rider | Purpose |
| --- | --- | --- |
| Contact info → Email address | Yes | App functionality |
| Contact info → Name (display name) | Yes | App functionality |
| Identifiers → User ID | Yes | App functionality |
| Location → Precise location | Yes | App functionality |
| User content → Emails or text messages (chat) | Yes | App functionality |
| User content → Other user content (profile, hideouts, hazard reports) | Yes | App functionality |
| Purchases → Purchase history | Yes | App functionality |
| Usage data → Product interaction (last active, first ride, Inbox read state) | Yes | Analytics, app functionality |
| Usage data → Other usage data (latest ten private ride summaries, no GPS trail or peer identities) | Yes | App functionality |
| Diagnostics → Crash data | Yes | App functionality |
| Diagnostics → Other diagnostic data (non-crash error categories) | Yes | App functionality |
| Identifiers → Device ID (push routing) | Yes | App functionality |

The intended live-voice disclosure assumes audio is not retained. Verify actual
processing, retention and processor handling against the signed implementation
before answering Apple’s audio-data collection questions. **No** tracking is
the intended answer, subject to the signed privacy review.

## Store listing

Draft copy within App Store limits, not verified storefront claims. Recheck
each feature against the actual signed candidate, including voice and privacy,
before using this copy.

| Field (limit) | Text |
| --- | --- |
| Name (30) | Rider Comms |
| Subtitle (30) | Group voice & rides for bikers |
| Promotional text (170) | Talk to your group hands-free, see everyone on the map, and get warned about hazards ahead. Built for motorcycle riders. |
| Keywords (100 bytes) | motorcycle,intercom,biker,group ride,helmet,voice chat,ride tracker,hazard,route,moto,navigation |

Keywords leave out "rider" and "comms" because Apple already indexes the
app name. The copy doesn't mention police or speed-camera reports: warning
of speed cameras is illegal in some countries (the Terms flag this for legal
review), so settle that, and the countries the app is listed in, before
advertising it.

**Description (4,000):**

> Rider Comms keeps your group together on the road.
>
> GROUP VOICE
> Talk to the riders in your group through your helmet intercom or
> earphones. Voice opens when you speak, so you keep your hands on the bars.
> It keeps working with the screen off.
>
> GROUP RIDES
> Start a private ride and share the code. Everyone in the ride sees each
> other on the map, and the roster shows who has joined.
>
> NEARBY
> Start directions, then switch on Nearby Voice while safely parked to talk
> to riders close by, even if you aren't friends yet. Nearby ends with your
> route. Other riders don't see your exact position. While parked, open Trip
> details → Nearby riders to mute, report or block.
>
> HAZARDS
> Report crashes and road closures in a tap. Riders near you see them on
> the map, and reports disappear once other riders say they're gone.
>
> ROUTES AND NAVIGATION
> Browse riding routes, plan a ride to your favourite meeting spots, and
> navigate with spoken turn-by-turn directions.
>
> FRIENDS AND CHAT
> Add friends by handle, message them, and see who's online.
>
> SAFETY
> Location sharing is opt-in. You can report or block any rider from their
> profile, chat or the ride roster. You can delete your account and data from Settings at any time.
>
> Please ride safely and follow local laws. Set up voice and your route
> before you set off, and don't use your phone while riding.

**What's New (first release):** First release.

Capture the actual signed iOS release candidate. Use the screenshot slots
shown in App Store Connect for that submission. Do not substitute screenshots
from an earlier build, a website mockup, or the retired rider web app.

## Review notes (draft only, pending signed acceptance)

> Rider Comms is a companion app for motorcycle riders: group voice chat,
> private group rides with live positions, an opt-in "Nearby" mode for
> riders close by, hazard reports, chat with friends and navigation.
>
> **Demo account:** [username] / [password] (email verified). A second account
> [username2] is already a friend for testing chat and rides.
>
> **Background audio** is used for live voice chat with your group while
> riding (the screen is usually off) and for spoken turn-by-turn directions.
>
> **Background location** is used only during turn-by-turn navigation that
> the rider starts in the app, so directions keep working with the phone
> locked. It runs under the "While Using the App" permission (the app never
> asks for "Always"), iOS shows the blue location indicator while it runs,
> and it stops as soon as navigation ends. To see it: start navigation to
> any place from the map, lock the phone, and move; the next turn is spoken.
>
> **Live Activity:** during navigation, the next turn shows on the Lock
> Screen and in the Dynamic Island. It ends when navigation ends.
>
> **Safety and moderation (guideline 1.2):**
> - Signing up requires agreeing to the Terms and Community Guidelines, which
>   have zero tolerance for objectionable content.
> - Names, handles, usernames, hideout names and messages are filtered on the
>   server.
> - Riders can report and block from profiles, chats, the ride roster, friend
>   requests and the Nearby Voice rider list, and can mute a nearby rider.
> - Nearby Voice can connect eligible signed-in riders who are not friends,
>   after they opt in while parked on an active route. Live voice is not
>   automatically filtered; mute, block and report are available for it.
> - Reports enter a moderation queue. The published policy commits to review within 24 hours.
>   Moderators can suspend accounts.
>
> **Optional Apple Music controls (iPhone):** While parked, tap the Apple Music
> button on the map. Allow access only if you choose to use the
> controls; the app can display, pause, resume or skip the phone’s current
> music. It does not collect music library data, change ride voice or require
> access for navigation. Start a track in the Music app first.
>
> **Account deletion:** open Menu → Settings → Account and login → Advanced
> → Delete account. Follow the confirmation prompts. If you can’t sign in, request
> deletion help through https://btslabs.co.uk/account-deletion/.
>
> **Subscriptions:** open Menu → Store. Premium and Premium+
> have monthly and annual auto-renewing products in one subscription group.
> The plan sets the maximum Nearby range (1 mi Free, 6 mi Premium,
> 20 mi Premium+). Riders can choose a shorter range in Voice & Sound;
> two riders must be within each other's limits. The screen shows the
> StoreKit price and period for each available product, the renewal terms, Restore
> purchases, Manage subscription, and links to the Terms of Use and Privacy
> Policy. Buy with a Sandbox account; the server verifies every purchase
> with the App Store Server API, including sandbox purchases.
>
> Voice needs two devices to hear each other. To test Nearby on iPhone,
> start directions on both phones, then tap Nearby and confirm Join while
> stopped and within their mutual range. Trip details → Nearby riders is
> available while parked during the session. Ending the route turns off
> Nearby Voice. Private Group Ride voice does not require directions.

## Private TestFlight release sequence

Keep the approval to push and run PR checks separate from merging and
uploading. Legacy GitHub Pages was unpublished on 25 December 2026; its
publication workflow was removed in PR #726. Backend and Social deployments
may follow a merge and need separate release-scope review. Verify the separately
deployed branded BTS Labs public site and Staff Hub without restoring obsolete
rider web links.

1. Freeze the exact source SHA and check the required PR jobs on that
   candidate. Native PR builds are simulator or emulator checks, not
   store-signable iPhone builds.
2. For the authorized iOS build, use the production profile and leave
   automatic submission off. Record EAS build ID, source SHA, build image,
   the actual remote-assigned version/build, and the IPA checksum.
3. Inspect that exact signed IPA: correct bundle and team, distribution
   profile, SDK/deployment target, production notifications, Apple Sign In,
   relevant purpose strings and privacy manifest. Confirm the export
   classification before upload. A simulator build does not establish these.
4. Upload by exact EAS build ID, not by the latest build. Use the verified
   App Store Connect app ID and separately authorized submit credential.
   The repository does not declare an unattended iOS submit app ID;
   see [Expo's iOS submission requirements](https://docs.expo.dev/submit/ios/#use-other-cicd-services).
5. Verify the same version/build after Apple processing and in the intended
   private TestFlight groups. No public link, tester changes or App Review
   submission is implied. Confirm the signed checks below before proposing
   UK App Review and manual release.
6. Before submission, verify the intended signed build is selected in the
   App Store Connect version draft, public screenshots are current, and the
   first subscription group and launch products are added to the same review
   submission. Subscription review screenshots alone do not establish this.

## Signed iPhone acceptance

Record the commit, iOS version and hardware for each phone, build number and
signing profile, tester names, and test date. Use two disposable test riders
and an approved test environment. Run the helmet and network tests while parked.
Record pass, fail or blocked for every row, with the phone, timestamps and
sanitised evidence for failures.

| Check | Expected on the signed build |
| --- | --- |
| Sign-in persistence | With Remember me on, relaunch online and offline and confirm the same rider. With it off, relaunch to sign-in. Sign out, relaunch and switch riders. Verify that a revoked saved session returns to sign-in when connectivity returns. |
| Group voice both ways | Have A host and B join by code, enable voice, and speak A → B, then B → A. Repeat with the guest joining before enabling voice. Record what each rider hears. |
| Helmet routing | Pair each iPhone to a separate helmet intercom. Verify the headset microphone and output on both phones. Disconnect and reconnect one headset at a time and check the route and both directions again. |
| Lock and background | Lock A, then B, then both. Speak in both directions at each step. Unlock and confirm the ride and voice controls reflect the connection. |
| Reconnect and manual mute | Interrupt A’s data connection during voice setup and again during an established call. Restore data, verify automatic reconnect, and exercise Retry if offered. Repeat with A manually muted. B hears nothing from A until A explicitly unmutes, and A can still hear B. Swap roles. |
| iPhone onboarding | On a new installation, complete the four steps without an unsolicited location prompt. Use Back and large text, then close and reopen to confirm the tour is remembered. |
| Sign in with Apple | Exercise new and returning sign-in with Share My Email and Hide My Email on disposable accounts. Cancel once and verify email/password sign-in is still available. |
| Re-centre after backgrounding | With no route running, leave the app in the background, move well away, reopen and immediately tap Centre on my location. It should move to a fresh position, or stay put and show an error if unavailable; it must not jump back. |
| Route preview and guidance | Try an address, petrol search, a pin on the map and a route with multiple stops. Confirm alternatives when returned, full-route Overview, one Re-centre, rerouting and the displayed next turn on supported Live Activity surfaces. |
| Map search and Discovery | Swipe up once from the map without tapping Search. Discovery and recents appear in that drawer. Open a category, open a result, then go Back. Confirm there is no second search screen and distances shown as route mileage never fall back to a straight-line estimate. |
| Navigation controls and status | With a route active, swipe Trip Details up and down. Confirm there is only one place to end the trip, the Nearby and hazard controls retain their distinct positions and meaning, and the music control remains accessible. For an unavailable action, verify the shared banner does not cover controls and only the affected icon glows. |
| Menu, Profile and Friends | Reopen Menu repeatedly; confirm Social stays put without a flicker. Open Profile, Recent Rides and Edit Profile. On Friends, verify the add icon beside Search, accessible labels and no unnecessary scroll when the list fits. Repeat with large text so overflowing content can still be reached. |
| Inbox, Routes and Store layout | Pull to refresh Inbox while the header stays fixed; open a message and return to the list. Distinguish a genuine service error from an empty inbox. Verify Routes keeps its header fixed and Store sits below Inbox. In Store, Monthly and Annual show only their respective products; the active plan shows Current. |
| Navigation and night theme | Verify re-centring, basic music controls and location permissions. Confirm the map and app chrome agree in night mode with reduced motion and larger text. |
| StoreKit purchase and Restore | In the private sandbox, verify which UK monthly and annual products the store returns. Restore a known purchase after reinstall; confirm restored, pending, no-purchase and verification-error states. Do not use a live charged purchase. |
| Apple Music and voice | While parked with active guidance, test play/pause and skipping the phone's current music. Verify turn prompts and the helmet microphone still work with music and Nearby Voice, including screen lock. |
| Nearby resume | With test riders eligible and Nearby enabled, lock and resume one phone. Verify that voice resumes only with current authorization. Withdraw consent during the interruption and verify that the old peer does not reconnect. |
| Remote push | With permission granted and device notifications on, send a message and friend request. Verify foreground, background, lock-screen and cold-launch delivery and tap routing. Test notification actions if enabled. Turn device notifications off and send fresh events. Sign out A, sign in as another test rider on the same phone, and verify that a notification for A cannot open a conversation or perform an action in the new account. |
| System permission and accessibility | Deny microphone and notification permission in separate runs. Verify the recovery copy and paths. Check Settings back and close with VoiceOver and larger text. |

Tester sign-off, date and evidence location: ____________________

Keep the installed build number and source commit next to every result.
Earlier simulator runs and existing TestFlight build results are useful
baselines, not acceptance of this candidate. If a row fails or cannot be
run, record why instead of marking it passed.

### Private encryption acceptance — additional release gates

The following checks supplement, rather than replace, the device checks
above. The current staging is deliberately closed and does not establish
product E2EE. Use synthetic test accounts and sanitised receipts only. Record
the exact commit, dependency and artifact digests, signed build and device
identities on all applicable evidence. A skipped or unexecuted gate is blocked,
not passed.

| Gate | Evidence required before release |
| --- | --- |
| Pinned native vendor | Full native Linux compile against the pinned WebRTC source, all required registration and execution receipts, exact post-patch source hashes and zero test failures/skips. The existing Apple configuration XCTest is a separate prerequisite, not proof of the Linux gate or app linkage. |
| Native iOS linkage and authority | Actual signed product includes the audited vendor and native MLS dependencies for the intended architecture. Verify independently authenticated product/account/device/session/group/epoch authority, secure on-device storage, fail-closed admission, replacement and retirement of stale authority, and no generic fallback. |
| Private group voice | Two physical iPhones with synthetic accounts: confirm audible two-way voice only after current authenticated participant admission; test lock, reconnect, network change, mute and leave/rejoin. Verify no private audio is emitted or rendered while authority is unavailable, expired or retired. Verify actual transport encryption separately from audibility. |
| Private direct messages | Two signed devices: send and receive after authorised membership, read only the intended conversation, verify offline/reconnect and rekeying, revocation, device lock and replacement. Native-required sessions must not fall back to legacy plaintext services. Verify permitted ciphertext storage and the absence of message text in unrelated responses/logs. |
| Public and private boundaries | Public Nearby remains separately moderated; do not label it E2EE. Verify that its distinct voice path and safety actions work after the native private changes, without sharing private keys, state or permissions. |
| Recovery, reporting and disclosures | Verify the chosen trusted-device/history-recovery boundaries, account deletion, notifications without inappropriate content, and explicit reporting consent. Update retention, processor disclosures, Apple privacy answers and export classification against the verified signed implementation. |
| Independent review and release | Independent review of the exact cryptographic design and implementation; all ordinary app acceptance and relevant regressions green. Verify private tester-group availability only after separately authorised upload. Public release requires a separate decision. |

Do not put an encryption claim in the listing, privacy notice, support copy or
reviewer notes solely because a host test, source check, Apple fixture or
quarantine test passes. Each proves a different prerequisite. Preserve the
current truthful description until the actual product implementation is proven.

## Google Play Console answers

Reference only: Android release is paused. These draft answers describe the
intended Android app (`com.ridercomms.app`); they are not current verified
store declarations and must not be submitted while release is paused.

| Field | Answer |
| --- | --- |
| Privacy policy | https://btslabs.co.uk/privacy/ |
| Account deletion URL | https://btslabs.co.uk/account-deletion/. Verify this public resource and the in-app flow independently before release. |
| Ads | No |
| Target audience | 16 and over (the Terms' minimum age); not designed for children |
| Content rating (IARC) | Users interact, shares location (opt-in), digital purchases (subscriptions), no other mature content |
| App access | Sign-in required: give the same demo account as App Review |

**Data safety.** Collected data is not shared with third parties: maps,
voice and email providers process it on our behalf, which Google doesn't
count as sharing. Data is encrypted in transit. Riders can delete their
account and data.

| Data type | Purpose | Notes |
| --- | --- | --- |
| Location → Precise location | App functionality | Optional (riders turn sharing on) |
| Personal info → Name | App functionality | Display name |
| Personal info → Email address | App functionality, account management | |
| Personal info → User IDs | App functionality | |
| Messages → Other in-app messages | App functionality | Chat with friends |
| Audio → Voice or sound recordings | App functionality | Live voice only, processed ephemerally and never stored |
| Photos and videos | Not collected | |
| App activity → App interactions | Analytics | Last active, first ride |
| App activity → Other user-generated content | App functionality | Profiles, hideouts, hazard reports |
| App info and performance → Crash logs | App functionality | Not linked to the rider |
| Financial info → Purchase history | App functionality | Which plan, the purchase token and renewal date. Google Play handles payment details; the app never sees them. |

**Foreground service declaration.** Two foreground services, each with a
short video Play asks for. Record both on a test device.

- **Microphone** (`FOREGROUND_SERVICE_MICROPHONE`): voice keeps running with
  the screen off. Use case: "Voice chat with your riding group while the
  screen is off." Video: voice continuing after the screen locks.
- **Location** (`FOREGROUND_SERVICE_LOCATION`): turn-by-turn navigation the
  rider starts keeps working with the screen off, with a "Rider Comms
  navigation" notification, and stops when navigation ends. Use case:
  "Navigation: spoken turn-by-turn directions while the screen is off."
  Video: start navigation, lock the screen, and hear the next turn.

The app doesn't request `ACCESS_BACKGROUND_LOCATION`, so Play's background
location declaration doesn't apply.

**Subscriptions.** Premium and Premium+ use Google Play Billing (product
IDs `premium_monthly` and `premium_plus_monthly`). Setup steps are in
`SUBSCRIPTIONS.md`.

## Rejection risks already handled in code

- **2.1 completeness:**
  - Settings includes a device-level notification toggle. Verify delivery, routing and opt-out on the signed release candidate.
  - Offline maps were removed.
  - Placeholder sign-in buttons were removed. The iPhone offers real Sign in with Apple when enabled by the backend.
  - Hideouts use a map picker instead of typed coordinates.
  - All "test build" and "coming soon" wording is gone.
- **3.1.1 / 3.1.2 payments:**
  - Paid plans are sold only through the native stores: StoreKit and Google
    Play Billing. Do not introduce an external checkout or a rider web app.
  - The plan screen shows the title, billing period, and price of each available
    subscription, how auto-renewal works and how to cancel, Restore
    purchases, Manage subscription, and Terms of Use (EULA) and Privacy
    Policy links. Add the same two links to the App Store description.
  - The server grants a plan only after the store confirms the purchase;
    the app can't set its own plan.
- **4.8 Sign in with Apple:** native Sign in with Apple is offered on iPhone when configured; email/password remains available.
- **5.1.1 data and permissions:**
  - Permission strings explain each use.
  - Purpose strings that SDK plugins add for APIs the app doesn't use (camera,
    photo library, "always" location, motion) say so plainly instead of the generic
    "Allow Rider Comms to access…" text. The iOS profile with the approved
    consumer passkey domain describes Face ID only for user-selected passkey
    authentication. The app does not receive or store biometric data.
    `scripts/check-native-permissions.mjs`
    keeps it that way. Unused Android permissions (camera, storage, draw over
    other apps) are removed from the manifest.
  - On iPhone, the four-step onboarding explains optional location without
    requesting it. The final action says “Open map”; location permission is
    requested only after explicit use of a location-dependent feature. The
    existing Android onboarding path remains unchanged (release paused).
  - Account deletion is in the app.
  - The privacy manifest declares collected data and required-reason APIs,
    and CI confirms it's in the built app.
  - WebRTC can trigger iOS's local network prompt, so
    `NSLocalNetworkUsageDescription` explains it instead of showing a blank
    reason.
  - CI fails if the built app links a privacy-sensitive system framework
    (camera, Bluetooth, contacts, photos and so on) without its purpose
    string, which App Store Connect would reject on upload (ITMS-90683).
    `scripts/check-ios-purpose-strings.sh`.
- **1.2 user-generated content:** agreement at signup (and once for existing
  accounts), server-side filtering, report, block and mute everywhere other
  riders appear, a blocked-riders list, and a 24-hour moderation commitment.
- **Icon:** full-bleed 1024×1024 with no transparency (`mobile/assets/brand/`).
- **Google Play technical requirements**, checked by CI on every release
  APK (`scripts/check-android-release.sh`):
  - Targets API 36, the level Play requires for new apps and updates.
  - Every 64-bit native library supports 16 KB memory pages, which Play
    requires for apps targeting Android 15 and later.
  - The manifest has only the permissions these answers describe, with no
    background location, camera, storage or media access.
- **Android runtime permissions:** voice asks for the microphone first, then
  Bluetooth (Android 12+, so helmet intercoms appear as an audio route) and
  notifications (Android 13+, so the voice and navigation notifications are
  visible). Saying no to either still leaves voice and navigation working.
- **Android map:** needs a Google Maps key from the build environment
  (`mobile/app.config.js`). A production Android build without one fails
  instead of shipping a blank map.

## Known judgement calls

- **Encryption export compliance.** Voice uses WebRTC, which encrypts audio
  with standard algorithms (DTLS-SRTP) from its own bundled library, not
  only with iOS's built-in encryption. The candidate deliberately omits
  `ITSAppUsesNonExemptEncryption` because the exemption has not been established.
  Apple’s questionnaire must be answered accurately before distribution; omission
  is not an exemption or a waiver of documentation. Standard algorithms alone
  do not establish whether encryption is exempt. Before the next upload, inventory
  bundled cryptography for the exact signed configuration, determine the
  export classification for the planned storefronts, and make any build
  declaration and App Store Connect answers match that determination. Confirm
  uncertain classifications with a qualified export adviser; do not
  change the flag just to clear the upload prompt.
  [Apple's export compliance guidance](https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance/).

- **UK operational compliance, separate from store review.** Confirm the
  service's scope with a qualified UK adviser, including the chat, public
  Nearby Voice and shared-content features. For in-scope services, retain
  the required illegal-content risk assessment, children's access assessment
  and applicable safety-control records. A minimum age in the Terms or a
  self-declared age is not proof that children cannot access the service.
  Document the actual moderation, reporting and escalation coverage. Use the
  [Ofcom compliance guide](https://www.ofcom.org.uk/online-safety/illegal-and-harmful-content/guide-for-services)
  and [children's access assessment guidance](https://www.ofcom.org.uk/online-safety/illegal-and-harmful-content/childrens-access-assessment-duties-under-the-online-safety-act).
  Separately verify the data controller's [ICO fee assessment](https://ico.org.uk/for-organisations/data-protection-fee/data-protection-fee-self-assessment/)
  and retain any applicable registration or exemption record. These are
  operational checks, not declarations that the requirements are satisfied.

- **Sign-in is required for the whole app.** Apple can ask for
  account-free browsing (5.1.1(v)) when core features don't need an account.
  Rider Comms is built around riders finding and talking to each other, so
  requiring an account is defensible. If App Review pushes back, the fix is
  to let the map and routes open signed-out.
- **Nearby Voice connects riders who aren't friends.** Guideline 1.2 requires
  abuse safeguards and calls out services used primarily for random or
  anonymous chat. Do not infer approval from having moderation controls.
  Verify that the actual rider journey is account-based, opt-in and tied to
  a navigation use case. Demonstrate filtering, report, block, published
  support contact and a staffed moderation response in the reviewer notes.
  [UK App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/uk/#user-generated-content).


### Existing rider Apple account linking (locally tested; production enabled 25 December 2026)

The native flow lives in iPhone Menu → Settings → Account and login → Login info. Production was separately authorised to enable `APPLE_ACCOUNT_LINKING_ENABLED` on
25 December 2026. Signed iPhone account-linking proof remains outstanding; the
server also requires configured, enabled Sign in with Apple. The iOS flow must opt in from Settings on the existing
rider account, re-enter the password using `POST /auth/reauthenticate`, then
call `POST /auth/apple/link/challenge`, supply its nonce to the system Apple
prompt, and send the returned proof to `POST /auth/apple/link/complete` from
the same session. Require fresh confirmation (five minutes), preserve
password sign-in, and never join accounts by matching email or transfer an
Apple identity already attached to a different account. Test cancellation,
stale/signed-out sessions and Share/Hide My Email without leaking a token.
Verify the same rider ID, ride history and Store entitlement after switching
sign-in methods, before public release. Staff sign-in and passkeys are
separate and unchanged.


### Account Recent Rides release gate

The latest ten completed/saved ride summaries sync to the rider's own account. Only the end date/time,
duration, distance if recorded, rider count and kind are stored; no coordinates, route names,
GPS trails or other riders' identities. The release flag `RIDER_RECENT_RIDES_SYNC_ENABLED` stays
off until the branded privacy notice and App Store privacy label disclose linked Other Usage Data,
used for App Functionality, not tracking. Test on two signed devices (same account), on a second
account, after an offline ride/reconnect, and after data export/account deletion with a spare account.
Do not mistake a local cached list for verified server history.
