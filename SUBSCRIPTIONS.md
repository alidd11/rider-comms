# Subscriptions: store setup

Rider Comms has two auto-renewing paid tiers. Both stores support monthly products; iOS also supports annual products when available from StoreKit. A plan sets the maximum Nearby range, and the rider can choose a shorter range on a supported iPhone and backend.

| Plan | Monthly product ID | UK iOS launch price (monthly / annual) | Nearby range |
| --- | --- | --- | --- |
| Free | none | Free | 1 mi |
| Premium | `premium_monthly` | £3.99 / £29.99 | 6 mi |
| Premium+ | `premium_plus_monthly` | £4.99 / £39.99 | 20 mi |

The UK iOS figures are launch targets, not proof of storefront configuration.
StoreKit and Google Play Billing supply the live device price; legacy fallback
figures are not approved pricing. The website refers riders to the app for
pricing rather than guessing the store, region, or billing period.

Group Ride hosting is separate from Nearby Voice range. The approved
rollout policy is Free 2 and Premium 10 private group ride hosts each UK
calendar month, with Premium+ unlimited. Until rollout is enabled, Premium
remains unlimited; see the rollout control below. Joining by code, rejoining, and private voice never use a
hosting slot. Successful hosts while on a capped plan share one monthly count;
ending the ride or changing plan does not refund slots. Premium+ hosting is not
counted or estimated retrospectively. All groups still have the existing
20-rider capacity and request rate limits. On the hosting screen, riders see
their current server balance and the next reset date. If it cannot be
checked, no allowance is guessed; the server still checks before a ride
is created.

Rollout control: the backend defaults to unlimited Premium hosting until
`PREMIUM_RIDE_HOST_CAP_ENABLED` is exactly `true`. Enable only with a compatible
signed app and aligned service replicas. An older app can mislabel the Premium
allowance; do not expose the new cap to that app. Keep the expanded database
constraint and counters if rolling back the switch. Do not ship Store copy
advertising the cap independently of enforcement.

How it works:

- The app buys through StoreKit (iOS) or Google Play Billing (Android),
  using `expo-iap`.
- The app sends the server only the transaction ID or purchase token. The
  server asks Apple or Google for the subscription
  (`backend/src/storeBilling.ts`) and only then sets the plan
  (`backend/src/billingStore.ts`). The app can't set its own plan.
- Each purchase is tied to the Rider Comms account that bought it (Apple's
  `appAccountToken`, Google's `obfuscatedAccountId`). Another account can't
  use it.
- Renewals, cancellations and refunds come from store notifications. A
  15-minute sweep also re-checks any subscription close to its end, so a
  missed notification can't leave a rider on the wrong plan.

Until the backend has store credentials, the plan screen shows the plans but
buying is switched off ("Subscriptions can't be bought right now").

## 1. App Store Connect

1. **Agreements, Tax, and Banking:** accept the Paid Apps agreement, and add
   bank and tax details. Nothing can be sold until this is active.
2. **Your app → Monetization → Subscriptions:** create a subscription group
   named `Rider Comms plans`.
3. In that group, verify the four subscription products:

   | Reference name | Product ID | Duration | UK launch target | Level |
   | --- | --- | --- | --- | --- |
   | Premium+ monthly | `premium_plus_monthly` | 1 month | £4.99 | 1 (highest) |
   | Premium+ annual | `premium_plus_annual` | 1 year | £39.99 | 1 (highest) |
   | Premium monthly | `premium_monthly` | 1 month | £3.99 | 2 |
   | Premium annual | `premium_annual` | 1 year | £29.99 | 2 |

   Put Premium+ above Premium in the group. Apple then treats moving to
   Premium+ as an upgrade (immediate) and moving to Premium as a downgrade
   (from the next renewal).
4. For each subscription, add an App Store localization:
   - Display name: `Premium` or `Premium+`.
   - Description: `6 mile Nearby range` or `20 mile Nearby range`.
5. Add a review screenshot of the plan screen. A simulator screenshot is fine.
6. Add the subscriptions to the app version you submit, under **In-App
   Purchases and Subscriptions** on the version page.
7. **App Information:**
   - Set the License Agreement to the custom EULA
     `https://btslabs.co.uk/terms/`, or keep Apple's
     standard EULA.
   - Either way, the app description must link to the Terms of Use and the
     Privacy Policy (guideline 3.1.2).
8. **Users and Access → Integrations → In-App Purchase:** generate an
   in-app purchase key. Download the `.p8` file (you can only download it
   once), and note the **Key ID** and the **Issuer ID** shown on that page.
9. **App Information → App Store Server Notifications:** set both the
   Production and Sandbox URL to
   `https://backend-production-7fa0.up.railway.app/billing/apple/notifications`,
   with **Version 2**.
10. **Users and Access → Sandbox:** create a sandbox tester for testing
    purchases on a device.

## 2. Google Play Console (paused; separate future release)

1. **Monetization setup:** set up a payments profile (merchant account).
2. **Your app → Monetize → Products → Subscriptions:** create two
   subscriptions:

   | Product ID | Name | Base plan ID | Billing period | Price |
   | --- | --- | --- | --- | --- |
   | `premium_monthly` | Premium | `monthly` | 1 month, auto-renewing | Verify in Play Console |
   | `premium_plus_monthly` | Premium+ | `monthly` | 1 month, auto-renewing | Verify in Play Console |

   Activate both base plans. Don't add offers for now. The app buys the
   base plan.
3. **Google Cloud Console** (the project linked to Play Console):
   1. Enable the **Google Play Android Developer API**.
   2. Create a **service account** and download a JSON key for it.
4. **Play Console → Users and permissions:** invite the service account's
   email address, with app permissions **View financial data** and **Manage
   orders and subscriptions**. It can take up to 24 hours to start working.
5. **Real-time developer notifications:**
   1. In Google Cloud, create a Pub/Sub topic, e.g. `play-billing`.
   2. Grant `google-play-developer-notifications@system.gserviceaccount.com`
      the **Pub/Sub Publisher** role on that topic.
   3. Add a **push** subscription to the topic, with endpoint
      `https://backend-production-7fa0.up.railway.app/billing/google/notifications?token=<GOOGLE_RTDN_TOKEN>`.
      Use the same random value you set for `GOOGLE_RTDN_TOKEN` below.
   4. In Play Console go to **Monetize → Monetization setup**, enter the
      topic name, and press **Send test notification**.
6. **License testing:** add your Google account so test purchases aren't
   charged.

## 3. Backend (Railway) variables

| Variable | Value |
| --- | --- |
| `APPLE_IAP_KEY_ID` | Key ID from App Store Connect step 8 |
| `APPLE_IAP_ISSUER_ID` | Issuer ID from App Store Connect step 8 |
| `APPLE_IAP_PRIVATE_KEY` | Full contents of the `.p8` file. Newlines may be written as `\n`. |
| `APPLE_BUNDLE_ID` | Optional; defaults to `com.ridercomms.app` |
| `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` | Full contents of the service account JSON key |
| `GOOGLE_PLAY_PACKAGE_NAME` | Optional; defaults to `com.ridercomms.app` |
| `GOOGLE_RTDN_TOKEN` | A long random string, e.g. `openssl rand -hex 32`; also used in the Pub/Sub push URL |

To check them after deploying, look for this line in the deploy logs:
`{"event":"billing_configured","purchasesEnabled":true}`.

## 4. Test before submitting

1. Install the exact authorised signed TestFlight candidate and sign in.
   Record its build and source commit. Earlier signed-build proof must not
   be relabelled as proof of the new candidate.
2. Open Menu → Store (or Settings → Store). Check that the store prices load.
3. Buy Premium with the sandbox tester (iOS) or license tester (Android).
   - The plan should switch to Premium within a few seconds.
   - Going live on Nearby should report a 6 mi range.
4. Upgrade to Premium+, then use **Manage subscription** to cancel.
   - The plan screen should say "Ends …" and keep Premium+ until then.
5. Delete and reinstall the app, sign in, and tap **Restore purchases**.
6. Sign in to a second Rider Comms account on the same store account and tap
   **Restore purchases**. It should say the subscription belongs to another
   account.

Sandbox renewals are fast: a monthly subscription renews every 5 minutes, up
to 12 times. That's a quick way to watch renewals and expiry reach the
server.


### iOS annual plans (release setup and sandbox sign-off)

| UK product | StoreKit ID | Target annual UK price |
|---|---|---|
| Premium Annual | `premium_annual` | £29.99 |
| Premium+ Annual | `premium_plus_annual` | £39.99 |

Create both as 1 Year auto-renewable subscriptions in the existing monthly
subscription group. Place each annual product on the same service level as
its matching monthly product, with Premium+ above Premium. Keep Google Play
unchanged. Verify the tax-inclusive storefront pricing, localizations, review
information and screenshots in App Store Connect. App pricing comes from
StoreKit, not these target prices. No annual introductory offer is advertised.

Test both purchases, restore after reinstall, monthly-to-annual and annual-to-
monthly changes, cancellation before confirming a purchase, and turning off
auto-renew on an active annual subscription. Confirm the old billing period
remains current until Apple reports the new effective transaction, and the
same tier stays active until the paid-through date if renewal is cancelled.
Verify Apple server notifications refresh the linked purchase and sandbox
purchases stay restricted to the authorised test accounts. Verify these on the exact signed candidate before submitting annual products.
The Build 13 UK price display and restore were confirmed on 21 December
2026; that evidence does not establish a fresh purchase, renewal, cross-account
restore or the future Premium cap rollout.
