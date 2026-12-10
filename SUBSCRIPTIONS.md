# Subscriptions: store setup

Rider Comms has two auto-renewing paid tiers. Both stores support monthly products; iOS also supports annual products when available from StoreKit. A plan sets the maximum Nearby range, and the rider can choose a shorter range on a supported iPhone and backend.

| Plan | Product ID (both stores) | Price | Nearby range |
| --- | --- | --- | --- |
| Free | none | Free | 1 mi |
| Premium | `premium_monthly` | $4.99 / month | 6 mi |
| Premium+ | `premium_plus_monthly` | $9.99 / month | 20 mi |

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
3. In that group, create two subscriptions:

   | Reference name | Product ID | Duration | Price | Level |
   | --- | --- | --- | --- | --- |
   | Premium+ monthly | `premium_plus_monthly` | 1 month | $9.99 (tier) | 1 (highest) |
   | Premium monthly | `premium_monthly` | 1 month | $4.99 (tier) | 2 |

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
     `https://alidd11.github.io/rider-comms/terms.html`, or keep Apple's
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

## 2. Google Play Console

1. **Monetization setup:** set up a payments profile (merchant account).
2. **Your app → Monetize → Products → Subscriptions:** create two
   subscriptions:

   | Product ID | Name | Base plan ID | Billing period | Price |
   | --- | --- | --- | --- | --- |
   | `premium_monthly` | Premium | `monthly` | 1 month, auto-renewing | $4.99 (set local prices) |
   | `premium_plus_monthly` | Premium+ | `monthly` | 1 month, auto-renewing | $9.99 (set local prices) |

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

1. Install a development or TestFlight build and sign in.
2. Open Settings → Account → Your plan. Check that the store prices load.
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
purchases stay restricted to the authorised test accounts. Repeat until these
are verified on the exact signed candidate before submitting annual products.

## Finance reports (Staff Hub)

The admin-only Revenue page keeps the list-price estimate separate from the
stores' reports. Apple Sales and Trends and Google estimated sales are
operational estimates, not extra revenue to add to monthly settlements.
Settlement net is the reported ledger total, not a reconciled bank deposit.
Amounts are grouped by currency and retain exact minor units; a full GBP total
is shown only when supported by the reported currency. Separate Google
adjustment files and bank-level FX/withholding are not reconciled here.

The integration is off without dedicated credentials. Set them as server
secrets, never in chat, source control, a mobile build, the public dashboard,
or a URL. Check the exact deployment uses Node 22.2 or later before enabling
Google. Allow the first real report to be reconciled against the portal before
relying on it.

- **App Store:** In App Store Connect, use a **team Finance** API key,
  not the In-App Purchase key or an individual key. Set
  `ASC_FINANCE_ISSUER_ID`, `ASC_FINANCE_KEY_ID`, `ASC_FINANCE_PRIVATE_KEY`
  and `ASC_VENDOR_NUMBER` (Payments and Financial Reports). Set
  `ASC_FINANCE_APP_ID` to the numeric app ID and `ASC_FINANCE_APP_SKU` to
  its exact App Store Connect SKU, to exclude other apps in the team report.
  The worker requests daily summary sales and subscription snapshots, and
  monthly detailed financial reports using Apple's fiscal period labels.
- **Google Play:** Copy the financial reports bucket name into
  `GOOGLE_PLAY_REPORTS_BUCKET`. Create a separate service account with
  **View financial data** in Play Console and read-only access used by the
  financial reporting export; no order or payout management permissions.
  Set `GOOGLE_PLAY_FINANCE_SERVICE_ACCOUNT_JSON` to its credentials. The
  importer filters to the existing `GOOGLE_PLAY_PACKAGE_NAME`. The bucket
  may contain other apps' data; only Rider Comms rows are kept. Earnings
  files are monthly and estimated sales files are updated on their own
  posting schedule.

The daily worker rereads recent report files and replaces each successfully
parsed snapshot atomically. It never treats an unavailable report as a confirmed
zero. Look for the latest imported settlement date/period in Revenue. A repeated
failure alerts through operational error notifications without reporting
credentials or source data. Disable by removing that store's finance settings;
previous rows are not shown for disabled stores and are not deleted by this step.

Provider references: [Apple finance reports](https://developer.apple.com/help/app-store-connect/getting-paid/download-financial-reports),
[Apple API key types](https://developer.apple.com/documentation/AppStoreConnectAPI/creating-api-keys-for-app-store-connect-api),
[Google financial report downloads](https://support.google.com/googleplay/android-developer/answer/6135870?hl=en-GB).
