# Moderation runbook

Riders can report and block each other from the app. Reports go into a
moderation queue that staff work through the admin API below. Every decision is
written to an audit log in the same database transaction.

## Who can moderate

Dashboard access comes from a staff role (`backend/src/staffRoles.ts`).
Riders have none until one is given:

| Role | Can |
| --- | --- |
| Admin | Everything, including adding and removing staff |
| Moderator | Reports, hidden Social posts, suspensions; rider lookup; audit log |
| Support | Rider lookup, verifying email, password reset emails, signing out every device, sign-in history; audit log. No reports or suspensions |
| Analyst | Overview and System only. No rider details, reports or notes |

Admins are set on the backend: add a rider ID to `ADMIN_RIDER_IDS` and
restart it, and startup grants `users.is_admin` to the listed IDs. Removing
an ID does **not** revoke an existing grant; demote someone explicitly with
`UPDATE users SET is_admin = false WHERE id = '...'`.

Admins give, change and remove the other roles on the dashboard's Staff page
(stored in `staff_roles`). Each change needs a reason and goes in the audit
log as `staff_grant` or `staff_revoke`.

The role is re-read from the database on every request, and each action
checks its own permission. Moderators can't suspend themselves or an admin.

Every staff change (report decisions, suspensions, Social post decisions,
verifying email, staff roles) needs the password re-entered on that session
within the last 15 minutes. The dashboard asks for it when needed
(`POST /auth/reauthenticate`); otherwise the change gets 403 `reauth_required`.

Working the queue: **Take this report** shows other moderators who is on it
(a claim lapses after 30 minutes). Each open report shows how long it has
waited (amber after 4 hours, red after a day). Notes can start from a
ready-made reason, and a suspension lasts 1, 7 or 30 days or has no end
date; a timed one ends on its own (checked every 5 minutes, recorded as an
unsuspension by `system`).

Every rider has a page (click their name anywhere, or `#rider/<riderId>`)
with their account, reports about and by them, staff history, signed-in
devices and sign-in history, as far as the viewer's role allows
(`GET /admin/riders/:riderId`). Its actions: suspend (with a length) or
unsuspend (moderators), verify email, send a password reset link or sign
out every device (support), export data or delete the account (admins).
Each needs a reason.

### Deleting an account for a rider (right to erasure)

Riders delete their own account in Settings. When they can't (suspended,
or locked out of their email), an admin can do it from the rider's page
(**More actions → Delete account**, `POST /admin/riders/:riderId/delete`):
log a Privacy case, check it is the rider asking, type their username to
confirm and give the reason. It's the same deletion as in Settings, and it
also disconnects voice and signs out every device. The `account_delete`
audit entry is written on the same transaction, so it exists only if the
deletion happened. Reports and staff decisions about the rider stay for
2 years, as for any deleted account. Staff accounts can't be deleted
here; remove the role first.

### Data access requests (UK GDPR article 15)

Riders can download a copy of their data themselves (`GET /auth/export`). It
lists staff-written records (notes, decisions, cases) by date only, and says
how to ask for their wording.

A **formal request** (by email or any other route, in any wording) is
answered by an admin from the rider's page or the Riders list (**Export
data**):

1. **Log it** as a Privacy case. The case starts with the legal deadline:
   one calendar month from the day the request arrived (the same date next
   month, or that month's last day). If the request is complex, or the
   rider has made several, it can be extended by up to two more months.
   Tell the rider within the first month, and move the case target.
2. **Check identity** before sending anything. Ask only for what you need,
   e.g. a reply from the account's email address. The clock can pause while
   you wait for this or for a clarification.
3. **Review.** The export screen lists every record staff wrote about the
   rider: notes, decision reasons, reports about them, support cases and
   their notes, and second reviews (`GET /admin/riders/:riderId/export-review`).
   Each goes out in full unless you choose otherwise:
   - **Include with words removed** or **Withhold**, only when an exemption
     covers it, and you must name it: someone else's identity (e.g. the
     reporter, Data Protection Act 2018 sch. 2 para 16), preventing or
     detecting crime (sch. 1 para 2), privileged legal advice, or another
     exemption. Replace removed words with `[removed]`.
   - A report's own wording (the reporter's words) always needs a decision.
     Remove what identifies the reporter, not the substance of the
     complaint.
   - Embarrassment or inconvenience is never a reason to remove anything.
4. **Export.** `POST /admin/riders/:riderId/export` with the reason and the
   decisions. It's recorded as `data_export`, with each removal and its
   exemption in `data_access_decisions`. If records changed during the
   review, nothing is exported; start again.
5. **Send** the file securely, and close the case.

The copy has everything in the rider's own export, plus
`formalAccessRequest`: the staff records with their wording and dates. It
lists what was withheld and why, except removals made to prevent crime,
because saying so could tip someone off. It also has `yourInformation`, the
details article 15 requires alongside the data: purposes, recipients,
international transfers, retention (from the retention schedule), source,
automated decisions, the rider's other rights and how to complain to the ICO.

Never included: password hashes and tokens, who reported the rider, and
staff names. Staff names are left out because moderators face retaliation;
if a rider asks for a particular staff member's identity, an admin decides
that case by case. Write every note, reason and case as if the rider will
read it, because they can.

Sign-ins, wrong passwords, password resets, sign-outs and revoked devices are
kept for 180 days in `security_events`. Riders see their own with
`GET /auth/security-events`; admins see staff sign-ins on the Staff page and
anyone's with `GET /admin/security-events?riderId=…` (`staff=1` for staff only).

## The staff dashboard

Open **https://alidd11.github.io/rider-comms/admin.html**, or install the Staff app from `/staff/`, and sign in with a staff account.

On a computer the top bar holds the sections: Overview, Action inbox, Riders, Moderation, Cases, Insights and Settings. Sections with several pages list them in a row of tabs underneath:

- **Moderation:** Report queue, Map content, Audit log, Decision review and Safety report.
- **Cases:** Case desk, Company areas and Partners.
- **Settings:** Notifications, Official Social page, Announcements, App switches, App settings, Staff and System.

On a phone every page is in the menu. Press `?` for keyboard shortcuts: `g` then a letter opens a page, `/` searches, `r` refreshes.

| Page | What it is for |
| --- | --- |
| **Overview** | Today's work: what needs a decision, this week's four headline figures, and the work queues. |
| **Action inbox** | Rider reports and reported Social posts in one table, with owner and waiting time. New arrivals wait behind a banner instead of moving rows. |
| **Riders** | Search, sortable columns, a ⋯ menu per rider and a CSV export (no email addresses). A rider's page has their account, **internal notes** (staff only in the app, but released with a formal access request, so stick to facts; deleted with the account), reports, staff history, devices and sign-ins. Suspend or Unsuspend is always visible; other actions are under **More actions**. |
| **Moderation → Report queue** | Open reports in **priority order** (see Service levels). Each shows the rider's context and the reporter's record. Reported Social photos and Reels are blurred until you choose to see them. |
| **Moderation → Decision review** | Admins only. A random sample of other staff's decisions from the last 30 days to agree or disagree with (a disagreement needs a note), and the agreement rate. Use disagreements in team discussion; nothing changes for the rider. |
| **Moderation → Safety report** | Admins, moderators and support. One DSA half-year (or a month) laid out like the EU Digital Services Act's harmonised transparency template, each row carrying its DSA Transparency Database code: notices from riders by category, decisions and their timing, own-initiative moderation, account restrictions, appeals, orders from authorities and the moderation team. Counts only, exportable as CSV. Rows the Hub doesn't record yet (trusted flaggers, authority orders, the automatic content check, reversals on appeal) say **Not recorded** rather than zero. Report reasons map to DSA categories in `backend/src/safetyReport.ts`; review that mapping with legal advice before a regulator relies on it. |
| **Settings → Approvals** | Admins only. Deleting a rider's account and sending a push to every rider need a **second admin**: the request waits here for up to a day, and a different admin approves it with a note (which carries it out, in the asker's name, with both notes in the audit log) or refuses it. The asker can withdraw their own request. When there is no other admin, the action goes ahead straight away and its audit-log note starts **[No second admin available]**; the Safety report counts these. Feature switches and app settings stay single-admin so an incident can be handled at once. |
| **Insights** | Trends, growth and **Trust & safety performance**: reports received, decisions, median and 90th-percentile time to decision, the open backlog, decisions by staff member, and the **Monthly record** CSV (counts only), kept for Online Safety Act record keeping. |
| **Revenue** (admins only) | Active subscriptions by plan and store, those set to end at renewal, new and ended in the period with churn, and estimated monthly revenue at UK list price (VAT included, before Apple's and Google's commission), from purchases verified with the stores; test purchases are left out. A CSV by plan. When configured, separate store-reported settlement proceeds, refunds, net and CSV by store and currency; separate estimate and freshness labels. Reports are not a bank-payout reconciliation (`GET /admin/revenue`). |

The bell in the top bar lists new reports since you last opened it, cases assigned to you, urgent cases and partner applications. It checks once a minute while the page is open.

On **Insights**, the headline cards (switch between 7 and 30 days; remembered in your browser):

- **New riders** and **Messages sent** in the period, with the change versus the period before. Green means up.
- **Active riders** in the period, and the share of all riders that is.
- **Rides started** in the period.
- **Total riders** (with % verified and suspended) and **Stickiness** (daily ÷ monthly active riders, which shows whether people come back).
- **Moderation decisions** in the last 7 days, and **Reports filed**, with the change versus the week before. Here fewer is better, so a fall shows green.

The trend charts (per UTC day):
- New riders and messages show totals.
- Active riders shows a daily average, because the same rider is counted on every day they ride.
- Rides started shows totals.

Each chart shows the previous period as a dashed grey line and today's incomplete value as a dashed segment. Hover or use the arrow keys to read a day, or choose **View as table**.

The **Activation** funnel follows riders who signed up 7–30 days ago, so everyone in it has had a week to come back:

1. Signed up.
2. Verified their email.
3. Started or joined a group ride, or went live on Nearby.
4. Came back at least 7 days after signing up.

Each step shows its count, its share of sign-ups, and the share of the step before. The biggest drop is where to focus. First rides are counted only from when this shipped, and the card says so while the window still includes earlier sign-ups.

Each report shows where in the app it was filed (for example "From the ride roster" or "From Nearby Voice") as a badge, with any extra details below it.

**Blocked by the content filter this week** (under Community and safety) counts usernames, names, handles, messages and hideout names the server's filter turned away. It's a count only; the rejected text is never stored. Counting started when this shipped.

Active riders and rides started are counted from when the dashboard shipped, because the database didn't keep them before: ended rides are deleted, and only each rider's latest activity is stored. Earlier days are shaded and marked "Not tracked yet".

Everything is computed live from the database when you open or refresh the page. The daily history lives in `daily_metrics`, which holds only a date, a metric name and a number, never rider IDs.

The dashboard is not linked from the app and asks search engines not to index it. It shows riders' text only as plain text, never as HTML. The backend refuses every `/admin` and `/moderation` request from a non-admin account, whatever the page shows.

## The API

The dashboard is a thin layer over these endpoints, which also work directly (for example with `curl`). `GET /admin/me` returns the caller's role and permissions; `GET /admin/overview`, `GET /admin/riders?q=…&limit=…` (up to 50) and `GET /admin/system` serve the Overview, Riders and System pages. Admins manage staff with `GET /admin/staff`, `POST /admin/staff` (`{ rider, role, note }`, where `rider` is a rider ID or handle and `role` is moderator, support or analyst) and `POST /admin/staff/:riderId/remove` (`{ note }`). A staff member without the permission an endpoint needs gets 403 `permission_required`.


All endpoints need an admin session (`Authorization: Bearer <token>` from
`POST /auth/login`). Every write needs a `note` of 1–1000 characters,
explaining the decision for the audit log.

| Endpoint | What it does |
| --- | --- |
| `GET /moderation/reports?status=open&limit=50` | The queue. Open reports come oldest first. Each item includes `reportsAgainstRider` (every report ever filed against that rider) and `reportedRiderSuspended`. `status` can also be `dismissed` or `actioned` (newest first). |
| `POST /moderation/reports/:id/resolve` `{ "resolution": "dismiss", "note": "…" }` | Closes one report as dismissed. |
| `POST /moderation/reports/:id/resolve` `{ "resolution": "suspend", "note": "…" }` | Suspends the reported rider: sign-in is refused, every session is revoked, and they're ejected from any private ride's voice room. Every open report against them is closed as actioned. |
| `POST /moderation/riders/:riderId/unsuspend` `{ "note": "…" }` | Lifts a suspension, for example after an accepted appeal. |
| `GET /moderation/actions?riderId=…&limit=100` | The audit log, newest first, optionally for one rider. |
| `POST /admin/riders/:riderId/notes` `{ "body": "…" }` | Adds an internal note (1–2000 characters) to a rider; support and moderators. |
| `GET /admin/safety/performance?days=7` | Volume, time to decision, backlog and (for audit readers) decisions by staff member. |
| `GET /admin/approvals`, `POST /admin/approvals/{id}/approve\|reject\|cancel` | Requests waiting for a second admin, and deciding or withdrawing one (admins; approve and refuse need a note and a recent password check). |
| `GET /admin/safety/records?month=YYYY-MM` | One month's safety record, counts only (audit readers). |
| `GET /admin/safety/report?period=YYYY-H1\|YYYY-H2\|YYYY-MM` | The trust and safety report in the DSA template's shape, counts only (audit readers). |
| `GET` / `POST /admin/decision-reviews` | Admins: a sample of decisions to review, and `{ "actionId", "verdict": "agree" \| "disagree", "note" }`. |

Errors: `403 admin_required`, `403 forbidden_target` (the target is an admin
or yourself), `404 not_found`, `409 already_resolved` / `not_suspended`, and
`400` for a missing note or invalid input.

Example:

```sh
TOKEN=...   # admin session token
curl -s -H "Authorization: Bearer $TOKEN" "$API/moderation/reports"
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"resolution":"suspend","note":"Repeated harassment in DMs, reports r1 and r2."}' \
  "$API/moderation/reports/<report-id>/resolve"
```

## What a suspension does

- Sign-in returns `403 account_suspended`. That's checked only after the
  password matches, so it isn't revealed to anyone without the credentials.
  Both apps show a "suspended, contact support" message.
- All existing sessions are deleted at once, so every API call from the rider
  fails with `401`.
- Public Nearby voice stops at its next authorization renewal, within about a
  minute. Private-ride voice is revoked immediately.
- The rider's data is kept, and their existing friendships and messages
  remain. Because a suspended rider can't sign in, they also can't use in-app
  account deletion. Erasure requests from suspended riders go through support.

## How long reports and decisions are kept

Open reports stay until a moderator closes them. Closed reports, with their
assignment history, and every audit log entry are deleted 2 years after
closure or the decision. They're kept for those 2 years even if the reporter
or the reported rider deletes their account; the records then show the old
rider ID with no profile. `RETENTION.md` has the full schedule, and the Staff
Hub's System → Data & retention shows the counts and the last clean-up.

## Service levels

Confirmed by the owner on 7 December 2026. The queue is sorted by these targets, and each report shows how long is left or how far over it is.

| Report reason | Decide within |
| --- | --- |
| Sexual content | 4 hours |
| Harassment, unsafe riding or behaviour | 24 hours |
| Other | 48 hours |
| Spam | 72 hours |

Threats of violence, anything involving minors or imminent danger: act at once, whatever the reason chosen, and escalate to law enforcement where the law requires. Check the queue at least daily.

## Appeals

A suspended rider appeals by contacting the support address shown in the app.
A moderator other than the one who suspended them reviews the appeal and
records the outcome with `unsuspend` (with a note) or by leaving the suspension
in place. Record appeal decisions in the audit log note.

## Still needed before launch

- Named moderators and cover for absences, so the queue is never unowned.
- A monitored support address for appeals and erasure requests.
- Retention is decided: closed reports and decisions are kept for 2 years
  (see `RETENTION.md`).

## Rider decisions and appeals (draft)

The backend can store decision reasons separately from internal notes and
show reporters a generic outcome. The existing Social removal pipeline
permanently deletes removed posts and queues their media for deletion; a
successful later appeal cannot restore a deleted post.

Leave `RIDER_DECISIONS_ENABLED` off until the rider-facing mobile and web
flows are ready, the support address is confirmed, and the solicitor has
reviewed the guideline and appeal wording in `legal/decision-copy.json`
and the legal drafts. This flag gates rider access and the Staff Hub form.
The migration and stores record notices and generic report outcomes before
they become accessible. The UK-only release and existing storefront settings
are unchanged by this work.
