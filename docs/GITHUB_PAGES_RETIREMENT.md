# GitHub Pages retirement

GitHub Pages was unpublished on 25 December 2026. The publication workflow was
removed in PR #726. Do not republish the retired Rider browser app, fallback
URLs, redirects or cache-cleanup workers.

Rider Comms navigation uses the native `ridercomms://` scheme. The branded
public site, [Support](https://btslabs.co.uk/support/), and
[Staff Hub](https://staff.btslabs.co.uk/staff/) are independent of Pages.
Retained repository Staff and public fixtures are for local testing only;
they do not represent the authoritative branded deployment.

## Verification
- Old hosted routes must return 404 without a redirect. Older links sent by
  email must be reissued through the branded recovery and verification flows.
- The retired browser origin must be denied by the backend. Branded public
  recovery and Staff origin access controls must still pass.
- Old offline browser caches may exist on devices that have not cleared them.
  There is no guarantee that unpublishing removes these device-local copies;
  do not republish the service worker.
- Run `npm run build:web` and `npm run test:pages:visual` to verify local
  regression fixtures. The retired root and root worker must be absent.
- Verify actual branded deployment assets, auth and uptime independently.
