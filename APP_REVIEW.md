# App Store submission guide

Draft App Store Connect answers for Rider Comms. Verify them against the signed release build before submission.

**First release: United Kingdom only.** The app and both subscriptions are
offered in the UK App Store and on Google Play in the UK only. Other
countries come later, and each one needs these answers checked again.

## Before you submit (you)

1. **Verify the Rider Comms policies on BTS Labs** against the release build.
   For the UK, the Privacy Policy names BTS Labs as the data controller under
   UK GDPR and states how long location, messages and reports are kept
   (`RETENTION.md`).
2. **Confirm who monitors Rider Comms support requests.** The public Support and account-deletion pages direct riders to the BTS Labs contact page.
3. **Confirm who owns the moderation queue.** The public policy commits to
   reviewing reports within 24 hours. Verify staffing and escalation coverage
   before submitting the listing or review notes.
4. **Create a demo account for App Review**, with the email verified.
   Ideally create a second account and make the two friends, so the reviewer
   can see chat and the ride roster. Until rider verification emails are
   sent from btslabs.co.uk (`RESEND_USER_FROM_EMAIL`), verify the demo
   accounts' emails from the Staff Hub (Riders → Verify email).
5. **Set availability to the United Kingdom only.** In App Store Connect,
   Pricing and Availability: tick only the United Kingdom, for the app and for
   each subscription. Set the subscription prices in pounds; Apple collects
   and pays UK VAT on App Store sales.
6. **UK legal checks with your adviser** (see "Known judgement calls"):
   the Online Safety Act assessments, and whether BTS Labs must pay the ICO
   data protection fee.
7. **Decide on Sign in with Apple** (see "4.8 sign in with Apple"): turn it on
   on the server, or leave it off. Either is fine; the button only appears
   when the server offers it.
8. **Apple Developer setup.** You need an Apple Developer Program membership,
   the bundle ID `com.ridercomms.app`, and signing via
   `npx eas-cli build --platform ios --profile production`, then upload to
   TestFlight.
9. **Test the signed release candidate on two physical iPhones.** Run [Signed iPhone acceptance](#signed-iphone-acceptance) and the checks in `ACCESSIBILITY.md`.

## App Store Connect answers

| Field | Answer |
| --- | --- |
| Privacy Policy URL | https://btslabs.co.uk/privacy/ |
| Support URL | https://btslabs.co.uk/support/ |
| Marketing URL (optional) | https://btslabs.co.uk/apps/rider-comms/ |
| Category | Navigation (primary), Social Networking (secondary) |
| Availability | United Kingdom only |
| Price | Free download. Premium and Premium+ are monthly auto-renewing subscriptions, priced in pounds for the UK storefront. Check the prices StoreKit shows on the signed build match App Store Connect. See `SUBSCRIPTIONS.md`. |
| Sign-in required | Yes. Give the demo account in Review Notes. Riders sign in with a Rider Comms username and password, or with Sign in with Apple when the server turns it on. |
| Encryption export | **Decide before the first App Store submission** (see "Known judgement calls"). The build currently declares `ITSAppUsesNonExemptEncryption: false`. The UK-only release doesn't need the French declaration. |
| Content rights | The app shows riders' own content, plus Google and Apple maps under their terms. Route photos are licensed (`ROUTE_IMAGE_LICENSES.md`). |

### Age rating questionnaire

Your answers decide the rating. These match the app as built:

- **User-generated content:** yes (chat, profiles, voice), with reporting, blocking and filtering.
- **Messaging and chat:** yes.
- **Location sharing:** yes, opt-in only.
- Everything else (violence, sexual content, gambling, drugs, horror, mature themes): none.
- **Web access:** no general web browser. Links open Safari for Instagram, TikTok and maps.

The Terms set a minimum age of 16, so pick the rating band that covers that.

### App Privacy ("nutrition label")

These match `mobile/app.json` → `privacyManifests` and the Privacy Policy.
For every row: not used for tracking, and no third-party advertising.

| Data type | Linked to the rider | Purpose |
| --- | --- | --- |
| Contact info → Email address | Yes | App functionality |
| Contact info → Name (display name) | Yes | App functionality |
| Identifiers → User ID | Yes | App functionality |
| Location → Precise location | Yes | App functionality |
| User content → Emails or text messages (chat) | Yes | App functionality |
| User content → Other user content (profile, hideouts, hazard reports) | Yes | App functionality |
| Purchases → Purchase history (which plan, renewal date) | Yes | App functionality |
| Usage data → Product interaction (last active, first ride) | Yes | Analytics |
| Diagnostics → Crash data | No | App functionality |

Voice is carried live and never stored, so it isn't "collected" in Apple's
sense. Answer **No** to tracking.

## Store listing

Draft copy within App Store limits. It describes only features that ship;
check it again if a feature changes.

| Field (limit) | Text |
| --- | --- |
| Name (30) | Rider Comms |
| Subtitle (30) | Group voice & rides for bikers |
| Promotional text (170) | Talk to your group hands-free, see everyone on the map, and get warned about hazards ahead. Built for motorcycle riders. |
| Keywords (100 bytes) | motorcycle,intercom,biker,group ride,helmet,voice chat,ride tracker,hazard,route,moto,navigation |

Keywords leave out "rider" and "comms" because Apple already indexes the
app name. The copy doesn't mention police or speed-camera reports: warning
of speed cameras is illegal in some countries (the Terms flag this for legal
review). The first release is UK only; settle this before listing the app in
any other country, and before advertising it.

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
> Turn on Nearby to talk to other riders close by, even if you aren't
> friends yet. It's off until you switch it on. Other riders never see your
> exact position, and you can mute, report or block anyone.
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

Screenshots must show the iOS app itself (6.9" and 6.5" iPhone sizes), so
take them from a TestFlight build rather than the PWA.

## Review notes (paste into App Store Connect)

> Rider Comms is a companion app for motorcycle riders: group voice chat,
> private group rides with live positions, an opt-in "Nearby" mode for
> riders close by, hazard reports, chat with friends and navigation.
>
> **Demo account:** [username] / [password] (email verified). A second account
> [username2] is already a friend for testing chat and rides.
>
> **Sign in with Apple** is offered on the sign-in and sign-up screens when
> it's turned on. Deleting an account that used it revokes the Apple
> sign-in for this app. [Delete this paragraph if Sign in with Apple is off
> for the submitted build.]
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
> - Reports enter a moderation queue. The published policy commits to review within 24 hours.
>   Moderators can suspend accounts.
>
> **Account deletion** is under Settings → Account and login → Delete
> account. Follow the confirmation prompts. If you can’t sign in, request
> deletion help through https://btslabs.co.uk/account-deletion/.
>
> **Subscriptions:** tap your avatar on the map → Your plan. Premium and Premium+
> are auto-renewing monthly subscriptions in one subscription group; they
> only widen the Nearby range (1 mi Free, 6 mi Premium, 20 mi Premium+).
> The screen shows the price and period, the renewal terms, Restore
> purchases, Manage subscription, and links to the Terms of Use and Privacy
> Policy. Buy with a Sandbox account; the server verifies every purchase
> with the App Store Server API, including sandbox purchases.
>
> Voice needs two devices to hear each other. To test Nearby, both accounts
> must go live within a mile of each other.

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
| Nearby resume | With test riders eligible and Nearby enabled, lock and resume one phone. Verify that voice resumes only with current authorization. Withdraw consent during the interruption and verify that the old peer does not reconnect. |
| Remote push | With permission granted and device notifications on, send a message and friend request. Verify foreground, background, lock-screen and cold-launch delivery and tap routing. Test notification actions if enabled. Turn device notifications off and send fresh events. Sign out A, sign in as another test rider on the same phone, and verify that a notification for A cannot open a conversation or perform an action in the new account. |
| System permission and accessibility | Deny microphone and notification permission in separate runs. Verify the recovery copy and paths. Check Settings back and close with VoiceOver and larger text. |

Tester sign-off, date and evidence location: ____________________

PR #684’s native CI at `3589ba2` passed the iOS simulator build and
authenticated smoke flow. Record physical acceptance separately for the
exact signed build tested. Physical acceptance remains pending.

## Google Play Console answers

The Android build (`com.ridercomms.app`) uses the same backend and features.
These answers match what the app sends off the device.

| Field | Answer |
| --- | --- |
| Privacy policy | https://alidd11.github.io/rider-comms/privacy.html |
| Account deletion URL | https://alidd11.github.io/rider-comms/support.html. The "Delete your account" section covers deleting from the app, on the web without installing the app, and by email. |
| Ads | No |
| Countries | United Kingdom only (Production → Countries / regions) |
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
  - The placeholder Google and Discord sign-in buttons were removed. Sign in
    with Apple is real, and its button only appears when the server turns
    it on (`GET /auth/apple/availability`), so a reviewer never sees a
    button that doesn't work.
  - Hideouts use a map picker instead of typed coordinates.
  - All "test build" and "coming soon" wording is gone.
- **3.1.1 / 3.1.2 payments:**
  - Paid plans are sold only through StoreKit and Google Play Billing. The
    web app lists the plans but has no buy button or link to buy elsewhere.
  - The plan screen shows the title, length (monthly) and price of each
    subscription, how auto-renewal works and how to cancel, Restore
    purchases, Manage subscription, and Terms of Use (EULA) and Privacy
    Policy links. Add the same two links to the App Store description.
  - The server grants a plan only after the store confirms the purchase;
    the app can't set its own plan.
- **4.8 sign in with Apple:** the only sign-in options are a Rider Comms
  account and Sign in with Apple, so there is no third-party sign-in that
  would require it. When it's on, account deletion also revokes the rider's
  Apple sign-in (`backend/src/appleRevocationOutbox.ts`). To turn it on, set
  `APPLE_SIGN_IN_ENABLED`, `APPLE_SIGN_IN_TEAM_ID`, `APPLE_SIGN_IN_KEY_ID`,
  `APPLE_SIGN_IN_PRIVATE_KEY` and `APPLE_SIGN_IN_REFRESH_KEY` on the server,
  using a Sign in with Apple key from the Apple Developer account.
- **5.1.1 data and permissions:**
  - Permission strings explain each use.
  - Purpose strings that SDK plugins add for APIs the app doesn't use (camera,
    Face ID, photo library, "always" location, motion) say so plainly instead of the generic
    "Allow Rider Comms to access…" text. `scripts/check-native-permissions.mjs`
    keeps it that way. Unused Android permissions (camera, storage, draw over
    other apps) are removed from the manifest.
  - The screen before the location prompt says "Continue", not "Enable" or "Allow".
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
  only with iOS's built-in encryption. Apple's questionnaire treats that as
  "standard encryption algorithms instead of, or in addition to, using or
  accessing the encryption within Apple's operating system." The build
  currently says `false` (exempt), which is accurate only if the app
  qualifies for an exemption. Many voice apps answer instead: uses
  encryption, standard algorithms. Apple asks this whatever the storefront.
  The follow-up question about France (an ANSSI declaration) doesn't apply
  while the app is UK only, but comes back if France is added. Ask your
  lawyer or export adviser. If the answer is "uses standard encryption", set
  `ITSAppUsesNonExemptEncryption` to `true` in `mobile/app.json` and answer
  the questions in App Store Connect.

- **Sign-in is required for the whole app.** Apple can ask for
  account-free browsing (5.1.1(v)) when core features don't need an account.
  Rider Comms is built around riders finding and talking to each other, so
  requiring an account is defensible. If App Review pushes back, the fix is
  to let the map and routes open signed-out.
- **UK Online Safety Act.** Chat, Nearby Voice and shared hazards make Rider
  Comms a user-to-user service. Ofcom expects a written illegal-content risk
  assessment and a children's access assessment. The Terms set a minimum age
  of 16, and sign-up asks riders to confirm their age; if the children's
  access assessment finds children are likely to use the app, the children's
  safety duties apply and may need stronger age checks. Settle this with
  your adviser before launch. Report, block, mute, server-side filtering and
  the moderation queue are already in place.
- **Nearby Voice connects riders who aren't friends.** That's the product. The
  rider list with mute, report and block, plus filtering and moderation, addresses guideline 1.2. Confirm the moderation coverage before submission.
