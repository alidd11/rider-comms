# Rider Comms consumer passkeys

This opt-in implementation adds discoverable iOS passkey sign-in, and add/remove in Account and login. The previous password, Sign in with Apple, and Staff Hub paths remain separate. APIs are off unless `RIDER_PASSKEYS_ENABLED=true` and both `RIDER_PASSKEYS_RP_ID` and `RIDER_PASSKEYS_ORIGIN` are set to the exact verified consumer host and its HTTPS origin. The iOS app only exposes this option if its build config has the same explicit `RIDER_PASSKEYS_IOS_RP_ID`, a locally available native module and the enabled backend. The production iOS EAS profile selects the approved consumer host `btslabs.co.uk`; the backend remains disabled by default. Other profiles must not acquire it implicitly except profiles that intentionally extend production iOS. Confirm direct HTTPS AASA delivery and Apple device association before enabling.

## Release access gate

The backend requires an explicit access mode in addition to the existing enable flag and verified origin. For private signed testing, use `RIDER_PASSKEYS_ACCESS=pilot` and `RIDER_PASSKEYS_PILOT_RIDER_IDS` containing an explicit comma-separated list of exact, approved synthetic rider IDs. An absent, blank, malformed or wildcard list disables the feature entirely; wrong accounts cannot enrol, enumerate or remove keys, or receive a session even with a valid assertion. Anonymous challenges remain account-neutral and rate-limited. An allowlisted rider still must satisfy every existing account, password, credential and session check.

Only after device testing and explicit release approval may operations select `RIDER_PASSKEYS_ACCESS=public` and remove the pilot list variable (do not leave it empty). Conflicting or missing access mode fails closed. Keep `RIDER_PASSKEYS_ENABLED=false` until approved private testing begins. Disable it to halt new passkey actions; normal password/Apple sign-in and existing session/recovery behaviour remain unchanged.

## Contract

GET `/auth/passkeys/availability` indicates the feature's server availability, not individual account enrollment. POST `/auth/passkeys/sign-in/challenge` issues a short-lived challenge without an account selector. POST `/auth/passkeys/sign-in/complete` accepts the challenge and original verified credential; it consumes the challenge once, resolves the registered credential's active rider, binds user handle, verifies origin, relying-party hash, signature and user verification, and issues a normal-duration account session transactionally. A failed assertion never changes the credential owner or signs in. Error responses contain no proof material. Both POST routes are IP-rate limited.

Authenticated GET `/auth/passkeys` lists key metadata. POST `/auth/passkeys/enrol/challenge`, POST `/auth/passkeys/enrol/complete` and POST `/auth/passkeys/remove` require a fresh password on the same live session. Unverified, suspended, admin/staff and Apple-only accounts without a password are ineligible; they do not gain an alternate sensitive-action bypass. Passkey sign-in is not password step-up, and deleting a passkey does not close existing signed-in devices. Existing account security retains password confirmation and device/session sign-out. No private keys or biometrics are retained by the app or server.

## iOS preflight (local only)

Apple’s [Supporting passkeys](https://developer.apple.com/documentation/authenticationservices/supporting-passkeys) and [Connecting to a service with passkeys](https://developer.apple.com/documentation/authenticationservices/connecting-to-a-service-with-passkeys) require the selected relying-party domain to be listed as `webcredentials` and its AASA to include the actual app identifier. Existing Sign in with Apple does not prove either condition. No domain is inferred from this repository, the API host, the public website or Staff Hub.

Once the consumer domain and expected origin have been independently confirmed, run this offline against a JSON conversion of the app's **signed** entitlements and a copy of the exact AASA artifact intended for that host:

```sh
node scripts/check-rider-passkey-association.mjs \
  '<approved-consumer-rp-host>' '<exact-https-origin>' signed-entitlements.json apple-app-site-association
```

A pass does not verify Apple's CDN, a provisioning profile, public hosting or native origin. Before use against live accounts: confirm valid HTTPS and direct AASA delivery on the selected host without redirects, verify association on a signed iPhone, and inspect the signed test registration and assertion (including the client data origin and RPID binding) locally with synthetic credentials only. Do not put raw client data, challenges or credential material into logs. The server presently accepts only an explicit HTTPS origin exactly matching the RP host. If Apple produces different native origin evidence, validate the official behavior and review an explicit allowlist; do not weaken origin verification.

Local JavaScript tests exercise the sign-in screen and account management against a fixture native bridge. Disposable PostgreSQL tests use synthetic credentials and do not prove signed iPhone behaviour. Before enabling, confirm actual associated domain ownership, entitlement, AASA, and Apple CDN/device association, and run signed device enrollment, sign-in, cancel, removal, and password fallback without real rider accounts. Do not enable production pending this proof.
