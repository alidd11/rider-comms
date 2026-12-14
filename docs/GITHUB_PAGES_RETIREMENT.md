# GitHub Pages cutover checklist

Rider Comms is an iOS and Android app. GitHub Actions does not need GitHub
Pages to run CI. The current release still depends on Pages for several
links and for migrating older web-app installations.

| Existing dependency | Safe retirement check |
| --- | --- |
| Staff Hub sign-in | Verify the branded sign-in and Staff access on phone and desktop. Require exact API browser origin, logged-out data denial, role checks, MFA and the recovery path. Keep the legacy address until branded use is verified. |
| Privacy, support and deletion | Verify the BTS Labs destination and replace published store/listing URLs. Validate the external deletion route and the separate native deletion controls. Preserve links already sent to riders. |
| Email verification and password reset | Verify production uses the branded account routes, then test expiry, single use and cancel paths with an authorized test account. Already-issued links to the removed root require reissue from the app. If either branded email gate is off, the backend reports delivery unavailable and does not generate a Pages link. Verify both gates and a normal branded flow before deploying the cutover. |
| Native URL routes, saved links and map beta | Inventory public deep links and the admin-only map beta separately. Add a tested successor or preserve the existing origin; do not widen beta access during retirement. |
| Previously installed web app | Keep the legacy origin online long enough for returning installations to receive the retirement worker, clear only Rider caches and unregister. The worker serves no app content and issues no redirects. Revisit removal of this cleanup endpoint once the supported migration window has ended and returning legacy installations have had time to update. |
| Uptime and Pages workflow | Point uptime probes at the intended replacement surfaces before removing this host. A merge to main can publish Pages independently of TestFlight. Review and disable Pages only when the retirement and rollback are approved. |

The branded endpoints for current lookup are the BTS Labs Rider Comms,
privacy, support and account-deletion pages. This checklist is not evidence
that the production Staff site, account links or store metadata have been
cut over.
