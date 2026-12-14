# Rider Comms Privacy Policy: DRAFT

> **Draft for legal review, not for publication.** Written by engineering to
> describe what the software actually does as of the repository state it ships
> with. A qualified lawyer must review it for your jurisdiction, your legal
> entity and your final launch configuration before it is published at a
> stable HTTPS URL and linked from the app and store listings. Items in
> `[brackets]` must be filled in. Keep this file in sync with `RETENTION.md`.

**Last updated:** [date]

[Company legal name] ("we", "us") operates Rider Comms, an app for motorcycle
and moped riders that provides group voice, private group rides, rider
presence nearby, hazard reports, messaging and navigation. This policy
explains what personal data we collect, why, who we share it with, how long we
keep it and your choices.

Contact: [BTS Labs support form](https://btslabs.co.uk/support/#help-contact-title) · [postal address] · [Data Protection Officer or EU/UK
representative, if required]

## What we collect and why

| Data | When | Why | Legal basis (GDPR-style)[confirm] |
| --- | --- | --- | --- |
| Username, email address, password (stored only as a salted hash) | Creating an account | To run your account, verify your email and let you reset your password | Contract |
| Profile: display name, handle, avatar, distance units, optional Instagram/TikTok usernames with your chosen visibility | When you edit your profile | To show you to other riders the way you choose | Contract |
| Precise location | While the app is in use. The one exception is turn-by-turn navigation you start: it keeps using your location with the screen locked so directions continue, and stops when navigation ends. | Nearby riders (only if you turn on sharing and go live), private-ride locations (only if you opt in for that ride), hazard reports, map search, navigation | Consent (you can turn each off at any time) |
| Voice audio | Only while you're connected to a voice channel | Carried live between riders by our voice provider. We don't record or store voice. | Contract |
| Messages, friend requests, hideouts | When you use them | To deliver them to the riders you choose | Contract |
| Hazard reports and confirmations | When you submit them | To warn nearby riders; they expire within hours | Legitimate interest (road safety) |
| Reports and blocks about other riders | When you report or block | To keep riders safe and enforce our rules | Legitimate interest / legal obligation |
| Subscription details: which plan, the store's transaction or purchase ID, renewal date and status. We never see your card or payment details. | When you subscribe or restore a purchase | To give you the plan you paid for, and to keep it in step with renewals, cancellations and refunds | Contract |
| Push notification address for each device where you turn notifications on (a push token from Apple or Google via Expo, or your browser's push subscription) and your notification choices | When you turn notifications on in Settings | To tell you about friend requests and messages. Removed when you turn notifications off for that device, sign out on it, or delete your account. | Consent (you turn them on, and can turn them off at any time) |
| Device name, sign-in times, session tokens (stored only as hashes) | Each sign-in | So you can see and sign out of your devices, and to protect your account | Contract / legitimate interest (security) |
| IP address, request logs | Every request | Security, abuse prevention and troubleshooting. Rate limiting uses a one-way hash of your IP address. | Legitimate interest (security) |
| Product usage: when you were last active, and when you first joined a group ride or went live on Nearby | As you use the app | To understand, in aggregate, whether new riders find the app useful. Our staff dashboard shows only totals. | Legitimate interest (improving the service) |
| Crash reports: error message, technical stack trace, platform, app version | When the app hits an unexpected error | To find and fix bugs. Kept only in server logs, not linked to your account. | Legitimate interest (reliability) |

We don't use advertising SDKs, don't sell personal data, don't track you
across other apps or websites, and don't collect location in the background
except during navigation you start. Your position is shared with other
riders only while the app is open and sharing is on.

## Cookies and storage on your device

Rider Comms doesn't set cookies, and uses no analytics or advertising
cookies or trackers. The apps keep a small amount of data on your device
only so they work:

- **Your sign-in**, if you tick "Remember me": in the device's secure
  storage in the iOS and Android apps, or in the web app's local storage.
  Without it, the web app forgets your sign-in when you close the tab and
  the apps when they're closed.
- **Preferences**: settings such as distance units, navigation app and
  Ride Safe, your recent place searches and your saved Home and Work.

This storage is strictly necessary for features you ask for, so it doesn't
need a consent banner. You can clear it by signing out, clearing the app's
data, or clearing your browser's site data.

The web app loads Google Maps directly in your browser to show the map.
Google may use its own cookies or storage for that, under
[Google's privacy policy](https://policies.google.com/privacy).

## Who we share data with

Other riders see only what the app shows them under your settings (for
example, your profile, and your location only while you share it).

We use these service providers ("processors"), who handle data only on our
instructions:

| Provider | What they receive | Purpose |
| --- | --- | --- |
| [Hosting provider, e.g. Railway] | All account and app data, request logs | Runs our servers and database |
| LiveKit | Live voice audio, your rider ID, room membership | Real-time voice |
| Google (Maps Platform) | Map views, search text and nearby coordinates, route start and end points | Maps, place search and navigation. Place searches and routes go through our servers, so Google sees our server, not your device. The web app loads Google Maps directly in your browser. |
| Apple (Apple Maps, iOS app only) | Map views of the area you're looking at | The iOS app's base map. Android shows Google Maps. |
| Resend | Your email address and the message | Verification and password-reset emails |
| Expo, Apple (APNs) and Google (Firebase Cloud Messaging) for the apps; your browser's push service (Apple, Google, Mozilla or Microsoft) for the web app | The device's push address and the notification: who it's from and, for messages, a short preview | Delivering notifications you turned on. Notifications to the web app are encrypted so only your browser can read them. |
| GitHub Pages | Standard web request data | Hosts the web app |
| Apple App Store and Google Play | Your purchase, under their own privacy policies. We send them the transaction ID to check a subscription, and a one-way code for your account so a purchase is tied to it. | App distribution, and selling and verifying subscriptions |

We may also disclose data where the law requires it, or to protect someone
from serious harm.

Some of these providers process data outside the UK, including in the United
States. When data leaves the UK we rely on UK adequacy regulations (including
the UK Extension to the EU–US Data Privacy Framework, where the provider is
certified) or on the Information Commissioner's International Data Transfer
Addendum to the EU Standard Contractual Clauses. Contact us for details of
the safeguard used for a particular provider.

## How long we keep data

Summary of our retention schedule:

- **Live locations** are shown for about 30 seconds and deleted within an hour.
- **Your last nearby-sharing position** is kept for 30 minutes, only to check
  that each new position is physically possible (this stops people faking
  locations to find other riders). It is never shown to anyone.
- **Hazard reports** expire after 1–8 hours depending on type.
- **Ride join codes** expire after 12 hours. Rides are deleted when the host
  ends them, or 30 days after creation at the latest.
- **Push notification addresses** are kept until you turn notifications
  off on that device, sign out on it, or the push service tells us the
  address no longer works. An address the app hasn't used for 60 days is
  deleted.
- **Sign-in sessions** last 30 days. Email-verification links last 24 hours,
  and password-reset links last 1 hour. Your **sign-in and security
  history** (device names and sign-in times) is kept for 90 days.
- **Messages** are deleted 12 months after they're sent, or sooner if you or
  the other rider deletes your account.
- **Friendships, profile and account data**, and **subscription details**,
  are kept until you delete your account.
- **Notes our support and safety team keep about your account** (for example,
  what you asked us and what we did) are written and read only by staff, and
  are kept until you delete your account. The copy of your data you download
  in the app lists when each note was written. If you ask us for your data
  (a data access request), we'll also send what staff wrote, without staff
  names, except where the law lets us hold part of it back, for example to
  protect someone else or to prevent crime.
- **Support cases** (for example a help request, an appeal or a data
  request) are kept while open, then for 2 years after they're closed, even
  if you delete your account, so we can show how we handled them.
- **Safety reports and moderation decisions** are kept while a report is
  open, then for 2 years after it's closed. They're kept for those 2 years
  even if either rider deletes their account, so we can deal with repeated
  abuse and answer appeals and legal requests.
- **Backups** are kept for 30 days, so deleted data can remain in a backup
  for up to 30 days after deletion.
- **Server logs** are kept for [hosting provider log retention].

## Your choices and rights

- **Location:** sharing is off by default. Nearby sharing and each private
  ride's sharing are separate switches, and you can turn them off at any time.
  You can also withdraw location permission in your device settings.
- **Social handles:** each can be Public, Friends only or Private.
- **Blocking and reporting** are available from profiles, chats, ride rosters,
  friend requests and Nearby Voice. You can review and undo blocks in Settings.
- **Delete your account** in Settings. This permanently deletes your account
  and associated data straight away, except safety reports, moderation
  decisions and backups, as above. If your
  account is suspended and you can't sign in, use the [BTS Labs support form](https://btslabs.co.uk/support/#help-contact-title) to
  request deletion.
- Depending on where you live, you may have rights to access, correct,
  export, restrict or object to processing of your data, and to complain to
  your data protection authority ([e.g. ICO in the UK]). Contact [support
  email] and we'll respond within [30 days / the legal deadline].

## Safety and moderation

Reports are reviewed by our moderators. We may suspend accounts that break our
[Terms](TERMS_DRAFT.md) and [Community Guidelines](COMMUNITY_GUIDELINES.md). We review reports within 24 hours. A suspension revokes all sign-ins. Decisions are
logged, and you can appeal through the [BTS Labs support form](https://btslabs.co.uk/support/#help-contact-title).

## Security

Passwords and session tokens are stored only as one-way hashes. Traffic is
encrypted in transit (HTTPS). Backups are encrypted. Access to production
systems is limited to [roles]. No system is perfectly secure; we'll notify
you and regulators of a breach where the law requires.

## Children

Rider Comms is not intended for anyone under [16 / the minimum age in your
country / the age required to ride]. We don't knowingly collect data from
children. Contact us if you believe a child has created an account.

## Changes

We'll update this policy when our practices change, and give notice in the
app of material changes.
