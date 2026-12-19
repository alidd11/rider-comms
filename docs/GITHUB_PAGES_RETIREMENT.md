# GitHub Pages cutover checklist

Rider Comms navigation uses the native `ridercomms://` scheme. GitHub
Actions CI runs independently of Pages. Retire the Rider Comms Pages project
without redirects once the remaining dependencies below are cleared. The Pages workflow is manual and only builds main.
Merging the native release does not publish a new Pages bundle. Verify
replacement domains and installed native builds before retiring old URLs.

| Dependency | One-time cutover step |
| --- | --- |
| Browser Map beta | Ship the iOS and Android builds that remove the Settings launcher. Remove the published preview. The released native Maps remain available. The experimental renderer stays off in the app. |
| Branded Staff Hub | Confirm the branded shell, assets, worker and API origin work independently of the Pages project. Move any remaining legacy Staff users to fresh sessions and branded Home Screen installs. Retire the legacy `/admin.html` and `/staff/` fallback, then remove the former Staff browser origin from the backend allowlist when no other approved surface uses it. |
| Legacy caches | Keep the Rider retirement worker at its exact old URL for an agreed migration window. It clears only Rider caches and unregisters itself. If cleaning up the legacy Staff install, use a separate worker at the old Staff scope that clears only those Staff caches on the Pages origin. Remove the cleanup endpoints and disable the project at the end of the window. |
| Privacy, support and deletion | Update store and public references to their branded destinations before shutdown. Verify the external deletion route alongside native account deletion. Coordinate Social.'s remaining Policy links separately before withdrawing their old documents. |
| Branded account email | Keep the verified branded reset and verification delivery paths. Previously sent links to the removed Rider web root require reissue. |
| Operational links and uptime | Verify the active backend and uptime probes use the branded product and privacy URLs. Replace any Pages URL overrides and stale published links before disabling the project. |

After shutdown, check that old URLs are unavailable and the branded Staff,
support, legal and recovery paths still work. Keep Pages deployment and
rollback approval separate from the native build.
