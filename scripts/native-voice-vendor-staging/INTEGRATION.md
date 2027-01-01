# Private staging boundary

These are exact source patches, upstream test changes and reproducible private
verification scripts only, for the pinned upstream WebRTC checkout. No app
package, Expo config, podspec or runtime dependency points here. No binary is
bundled and no default workflow starts this expensive build automatically.
The retained upstream license is from the exact pinned public source, verified
by `UPSTREAM-LICENSE.sha256`. Unified-diff context lines contain formatting
spaces required by the patch format; verify the exact patch receipt rather
than trimming them. Product source whitespace checks remain unchanged.

Do not execute the hosted build, provision paid compute, replace a dependency,
open private media or publish any artifact until the exact scope is expressly
approved and the required capacity/authority/independent review is established.
A passed source guard or quarantine test does not prove actual E2EE.
