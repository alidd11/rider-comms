# Rider Comms: notes for coding agents

## Main Rider Comms app boundaries

- The public rider app is iOS/Android only; the legacy rider web shell is an internal test fixture, not an installable product. Audit entire
  journeys, not just screens: permissions, loading, errors, offline recovery,
  accessibility, safe areas and parked versus moving behavior. Label evidence
  as source review, fixture or simulator observation, or physical-device
  verification. A green simulator does not establish real GPS, Bluetooth,
  background behavior or a distributable build.
- Maps preview and the routing provider are separate. An admin-only preview
  must exercise implemented preview interactions, recheck access, and provide
  a safe way back to the classic map. Preserve Ride Safe, keep provider content
  separate, and leave public defaults and beta access unchanged unless the
  approved change specifically covers release. Do not claim unsupported
  platform or routing features are available.
- Coordinate one writer per branch and shared file. Work in a draft, report
  the branch, exact commit, checks and unresolved risks, and distinguish
  merged code from deployed and enabled behavior. Do not treat design or
  implementation approval as permission to merge, deploy or change live
  settings. Do not put credentials, private notes, or operational approvals
  in this public repository.

## Release re-review and code cleanup

- Green CI is not release sign-off. Recheck the exact candidate commit against
  the release workboard, review its diff for missed fixes or regressions, read
  the actual native smoke evidence and run the signed iPhone acceptance checks.
  Fix genuine blockers and repeat the applicable checks before promotion.
- Once the signed build is verified, clean up dead paths, unused assets and
  duplicated components in small separate changes. Verify callers, deep links,
  build scripts and both platform adapters before deleting or moving anything.
  Do not turn cosmetic cleanup into a new release blocker.
- Do not introduce competitor brands into first-party code names, comments,
  example data, mock assets, marketing or app copy. Remove unnecessary legacy
  comparisons and references on sight during the cleanup. The only exceptions
  are exact names required for an intentionally supported external integration,
  dependency/API identifiers, mandated map attribution and licence notices.
  Keep such references in their own adapters, provider choices or attribution
  surfaces rather than spreading them through shared UI. Do not break an
  integration or remove required attribution in the name of cleanup.

## Keep GitHub Actions runtime low

Every push to a PR starts CI again. `native-builds` (iOS on macOS plus
Android, about 35 minutes) runs whenever `mobile/**`, `shared/**`,
`package-lock.json` or that workflow changes; `CI` (parallel jobs, about 7 minutes) runs on
every PR push and again on `main` after each merge. Lessons from earlier PRs:

- **Push once per round, not once per fix.** Commit locally and push when the
  round of work is finished and checked. Several pushes in a row each start a
  full run (superseded runs are cancelled, but the minutes already spent are
  not returned).
- **Run the checks locally first**, so CI confirms rather than discovers:
  - `npm run lint`
  - `npm test` with the database, or 30 backend tests skip without saying so:
    `service postgresql start`, then
    `DATABASE_URL=postgres://postgres:postgres@localhost:5432/rider_comms_test npm test`
  - `npm run test:jest --workspace=mobile` and `npx tsc --noEmit -p mobile`
  - `npm run test:coverage` (with `DATABASE_URL` set) when you add code: CI
    fails any package under 99% line coverage, and a new component without
    tests for its gestures or error paths drops the native Jest figure below it
  - after web changes: `npm run build:web` (production Staff and public Pages)
    and `npm run build:web:test` (the legacy rider fixture, isolated in
    `dist/pwa-test` and never deployed), then
    `npx playwright test` for the affected spec files and a couple of projects
- **Keep native and web work apart when it's cheap to.** A PR that touches
  only `docs/`, `backend/` or `tests/` skips the 35-minute native run.
- **Don't push to a PR while its native run is still going** unless the push
  fixes that run; queue the change locally and push it with the next round.
- **Maestro flows can't run here**, so read them twice before pushing:
  - Wait for each screen before tapping it (`extendedWaitUntil`).
  - Wrap taps that iOS has dropped in a `retry`.
  - Match iOS labels with `(,.*)?`, because iOS appends text to labels.
  - Change a flow only together with the screen change that needs it.
- **Look before re-running.** Read the failing job's log first; re-run only
  for an infrastructure failure (runner lost, artifact upload outage), and at
  most once.
- **Stacked work waits locally.** When a follow-up PR depends on one still in
  CI, keep it on a local branch and push after the first PR merges.

The repository is public, so GitHub doesn't bill these minutes; the reason
is turnaround: a red native run costs the better part of an hour.

## CI and other agents

Several agents work on open PRs at once. These rules keep them out of each
other's way:

- **Nothing pushes to your branch but you.** After a merge to main, the
  "Check PR branches against main" workflow only comments when your PR no
  longer merges cleanly. PR workflows already test your branch merged with
  the current main (`refs/pull/N/merge`) on every push.
- **Before merging, catch up if main has moved.** If main changed since the
  PR's last green run, merge main into the branch (a merge commit; never
  rebase or force-push), push, and merge only once that run is green. Push
  with your own credentials so the checks run without anyone approving them.
- **Read the overlap comment.** The "PR overlap check" comment lists files
  and migration numbers another open PR also changes; whichever merges second
  merges main and resolves them. Take the next free migration number.
- **Never push to another agent's branch** unless the owner hands the PR
  over. Coordinate through the overlap comment or the owner.
- **What a check result means:**
  - red with test output is a code failure in your PR: fix it;
  - red before any test ran (install, runner) is infrastructure: re-run once;
  - grey "cancelled" means a newer push to the same PR replaced the run;
  - "approval required" is a commit pushed with the workflow token, which
    nothing in this repo does any more.

## Rider Social (`social/`)

A separate Expo app (`social/mobile`, its own `package.json` and lockfile,
not a root workspace) on the same Rider Comms accounts. Its backend is
`backend/src/socialPostStore.ts`, `socialMediaProcessor.ts`,
`socialMediaService.ts` and `routes/socialPosts.ts`; see
`backend/SOCIAL_PILOT.md`. It deploys as its own Railway web service.

- **Checks** (the `Social app checks` workflow runs them on `social/**`):
  from `social/mobile`, `npm ci`, `npm run typecheck`, `npm test`, then
  `EXPO_PUBLIC_SOCIAL_TEST_FIXTURES=true npm run build:web` and
  `npx playwright test`, then the production build
  (`EXPO_PUBLIC_SOCIAL_TEST_FIXTURES=false`) and
  `npx playwright test --config=playwright.production.config.mjs`. Locally,
  point both configs at `/opt/pw-browsers/chromium-1243/chrome-linux64/chrome`
  (its Playwright pins a different browser build); WebKit runs only in CI.
- **The server decides what Social can do.** `/social/bootstrap` reports
  each capability; the app never assumes one, and the capabilities turn on
  only when private media storage is configured.
- **Media never reaches storage as uploaded.** Every photo and video is
  re-encoded on the server (sharp, ffmpeg-static), which strips location
  data; files are served only through per-viewer signed links that re-check
  the post's visibility. Keep it that way.
- **Moderation decisions need a note** and go in `moderation_actions`, like
  the rest of the staff dashboard.
- **Ride safety still applies:** nothing in Social is reachable from the
  Rider Comms map while the rider is moving.

## One look for both apps

Colours live in `shared/src/brandPalette.json`; the logo, radii and sign-in
words in `shared/src/brand.ts`. Native reads them directly, Social's
`styles.ts` derives its colours from them, and `npm run build:pwa-app`
writes the web's colour block at the top of `docs/app.css` (lint fails if
it's stale). Change the look there, not in each app.
