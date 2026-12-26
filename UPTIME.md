# Uptime monitoring

The backend emails staff about errors while it is running (see `README.md`, "Error alerts"). It can't report its own outage, so `.github/workflows/uptime.yml` checks production from GitHub on a 10-minute schedule. In practice GitHub delays scheduled runs by hours: on 2026-10-05 it ran at 05:34 and 12:35 and slept through a 20-minute web app outage.

The backend therefore also checks the branded product and privacy pages itself every 5 minutes (`backend/src/siteMonitor.ts`) and emails staff after two failed checks in a row, once per outage. That covers the branded public site being down, but not the backend being down. For an independent backend check, add a free external monitor such as UptimeRobot on `/health`.

| Check | URL | Fails when |
| --- | --- | --- |
| API | `https://backend-production-7fa0.up.railway.app/health` | The backend process isn't serving requests. |
| Database | `https://backend-production-7fa0.up.railway.app/ready` | Postgres is unreachable or migrations haven't applied. |
| Rider Comms product | `https://btslabs.co.uk/apps/rider-comms/` | The public product page is unavailable. |
| Privacy policy | `https://btslabs.co.uk/privacy/` | The published privacy page is unavailable. |

A check counts as down only after three failed attempts 20 seconds apart, so a deploy restart or one dropped request doesn't raise an alarm.

## When something is down
- **GitHub emails you** about the failed run: whoever last changed the workflow's schedule gets scheduled-run failures.
- The workflow opens a **"Production is down"** issue, adds a comment on each later failure, and closes it automatically once every check passes again.

Then:
1. Open the run linked in the issue to see which check failed.
2. **API or Database:** in Railway, open the `rider-comms-backend` project and check the latest `backend` deployment and its logs, then the `Postgres` service. Roll back to the previous deployment if a deploy caused it.
3. **Branded public website and Staff Hub:** check the current deployments and logs for https://btslabs.co.uk/ and https://staff.btslabs.co.uk/staff/. Do not republish the retired Pages origin.

You can run the check by hand at any time: Actions, then **Uptime**, then **Run workflow**.

## Limits
- GitHub runs it every few hours at best, despite the 10-minute schedule, so it catches long outages only. The backend's own branded public website check covers the site within about 10 minutes.
- It confirms that the API and database answer. It doesn't test voice (LiveKit), email (Resend) or Google Maps; see `OUTAGES.md`.
