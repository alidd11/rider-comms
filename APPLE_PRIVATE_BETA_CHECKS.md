# Sign in with Apple: private beta checks

This candidate contains native signup and returning login, confirmation for
account deletion and export, encrypted deletion-token revocation with retry,
and the signed notification endpoint. Email/password and staff MFA remain
separate. New Apple sign-in stays off unless explicitly enabled.

The Apple confirmation timestamp is separate from staff confirmation. The
user's account, current live session, and verified Apple subject must match
before the server authorizes export/deletion. The outbox is written in the
Rider Comms deletion transaction and its encrypted credential is removed
after revocation succeeds. Signed notices invalidate Apple-backed sessions
without deleting an independent password session.

## Before enabling on the private backend

- Apply and verify the migration on the designated private/staging database;
  do not change the public rollout or any unrelated setting.
- Confirm the existing native App ID `com.ridercomms.app` on the correct Apple
  Developer team. Confirm the capability, signing profile and signed entitlement.
- Stage `APPLE_SIGN_IN_TEAM_ID`, `APPLE_SIGN_IN_KEY_ID`,
  `APPLE_SIGN_IN_PRIVATE_KEY` and `APPLE_SIGN_IN_REFRESH_KEY` in the private
  server secrets store before enabling `APPLE_SIGN_IN_ENABLED`. These are
  independent of the App Store purchase key. No values in logs, client config,
  or chat. Keep the revocation key on the server if new sign-in is paused.
- Verify the exact intended Apple server notification URL at
  `/auth/apple/notifications` for this app before using real Apple accounts.
  Confirm the private relay sender for recovery if Hide My Email is used.
- Locally run the synthetic HTTP/native checks and the isolated PostgreSQL
  integration. Check exact GitHub CI, and inspect any overlapping open PR.

## On the first private signed build

Verify signup and return using both Apple email-sharing choices, cancellation,
normal password sign-in, persistence across relaunch, data export and deletion
using disposable test accounts, and sign-out on provider revocation. Verify the
TestFlight group and each existing tester before reporting the build available.
No public submission from this workflow.

See Apple's processing guide:
https://developer.apple.com/documentation/signinwithapple/processing-changes-for-sign-in-with-apple-accounts
