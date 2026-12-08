---
name: staff-hub-design
description: The Staff Hub design standard. Use before adding or changing anything in the staff dashboard (docs/admin.js, docs/admin.css, docs/admin.html, docs/staff/index.html), and when asked to review, audit or "make consistent" any Staff Hub page. It lists the components to build with, the patterns every page follows, the house style, and how to review a change against the bundled Vercel Web Interface Guidelines.
---

# Staff Hub design standard

The Staff Hub is one tool for six roles: admin, moderator, support, analyst,
partnerships and the Social media team (`backend/src/staffRoles.ts`). Every
page should feel like the same product, so that someone who has learnt one
page already knows how the next works. Consistency beats novelty: reuse a
pattern that exists before inventing one, and if a page needs something new,
add it here as a pattern so the next page can reuse it.

## Where things live

- `docs/admin.js`: one IIFE. Pages are in `VIEWS`, `VIEW_TITLES` and
  `VIEW_PERMISSIONS`, and `render()` dispatches to them. A new page also
  needs its nav button in **both** `docs/admin.html` and
  `docs/staff/index.html`.
- `docs/admin.css`: one stylesheet read top to bottom: tokens, base, shell,
  page frame, controls, surfaces, data, then each area.
- Brand colours come from `shared/src/brandPalette.json` (CLAUDE.md, "One
  look for both apps"). Never type a brand colour into `admin.css`; use the
  tokens. The Hub's own neutrals, radii and status tints are the tokens at
  the top of `admin.css`.
- Permissions are enforced on the server. `VIEW_PERMISSIONS` only hides what
  a role can't use; never rely on it for access control.

## Look

Table-first operations console: white panels on a pale canvas, hairline
dividers, one accent (the brand ink) for primary actions and links, status
colour only where it means something. Light and dark follow the device; check
both. Tabular figures (`font-variant-numeric: tabular-nums`) for every number
column and figure. Pages use the full width; form pages (`FORM_VIEWS`) cap at
1040px, left-aligned with the heading.

## Components: build with these, don't hand-roll

| Need | Use | Notes |
| --- | --- | --- |
| Page title, subtitle, actions | `pageHeader(title, subtitle, actions, info)` | `subtitle` is one short live fact ("2 items need a decision"), never instructions. |
| What a page is for | `pageHeader(..., info)` → `infoTip` | The ⓘ beside the title. One or two sentences: what the page is for and what data it covers. |
| Status, priority, role | `badge(text, tone)` / `statusBadge(state, label)` | Always the dotted pill. See "Status tones". |
| Category or kind | `badge(text, null, true)` | Plain pill, no dot: a category isn't a status. |
| Change vs previous period | `deltaBadge(current, previous, { lowerIsBetter })` | |
| Filters above a list | `filterBar(items, { label, count })` | One per list, in this order: view tabs, a search box, captioned dropdowns, then the count of what's shown. See "Filters". |
| Switch between views of a list | `segmented(options, value, onChange, label)` | Two to five options. More than five: `filterSelect`. |
| Search a list | `searchBox({ label, placeholder, value, onSubmit, button })` | Always has its own button ("Search", or "Filter" when it narrows a list by ID). |
| Filter a list by a value | `filterSelect(caption, options, value, onChange, ariaLabel)` | Captioned inside the box like the Period picker. |
| Reporting period | `reportingWindow()` (via `pageHeader`) | Only on reporting pages; operational queues show live work. |
| Overflow actions | `dropdownMenu({ label, ariaLabel, iconOnly, items })` | Rarely used or risky actions go here, not in the row. |
| Tables | `sortableTable(columns, rows, renderRow, opts)` inside `.table-scroll` | Wide tables fade the hidden edge on phones; pin the first column with `pin-first` when rows are named by it. |
| Export | `csvExportButton(label, onExport)` + `downloadCsv(name, rows)` | Files are `rider-comms-<name>-YYYY-MM-DD.csv`. Export what is shown; leave email addresses out. |
| Figures | `kpiCard({ label, value, delta, foot, spark })` | |
| Charts | `areaChart({...})` | Call `chart.redraw()` after it's in the page. Read the `dataviz` skill before any new chart. |
| Times | `timeEl(ms)` for "5m ago" that stays live; `formatDateTime(ms)` for full dates | Never `toLocaleString()` bare. |
| Counts under a list | `shownShare(count, total, [one, many], verb)` | Plain words; hidden for an empty list. |
| A person | `person(name, sub, key)` / `avatar(name, key)` | |
| Required note on a write | `auditNote({ label, hint, context })` | See "Writes". |
| Confirm a risky action | `confirmAction({ title, description, confirmLabel, danger })` | |
| Feedback after an action | `flash(text, tone)` | |
| Nothing to show | `emptyState(icon, title, text)` | Title says what's empty; text says what to do next. |
| Loading | skeletons via `render()` | Figure pages use `FIGURE_SKELETONS`; lists use `skeletonList()`. |
| Optional detail | `<details class="workspace-disclosure">` | For whole optional sections (activity report, add a staff member). Not for explaining the page: that's the ⓘ. |

## Status tones

One meaning per colour, everywhere:

- `danger`: act now or it's broken: overdue, suspended, urgent, failing.
- `warning`: needs attention soon or is degraded: high priority, restricted,
  waiting, not used yet.
- `success`: healthy or done in a good way: active, working, approved.
- `accent`: informational state worth noticing: a role, "assigned to you".
- no tone: neutral state (open, normal priority).

Colour is never the only signal: the pill always has words, and the dot
marks it as a status. Categories (case kind, store, plan) use the plain pill.

## Filters

Every list filters through one `filterBar`, so staff find the controls in
the same place on every page. It wraps on narrow screens; on a phone the
search box and each dropdown take the full width so values aren't cut off.
Put the period picker in the page header (it's part of `pageHeader`), not in
the bar. Exports sit in the header actions.

## Writes

Every staff action that changes something is recorded in
`moderation_actions` with a note (CLAUDE.md, "Moderation decisions need a
note"). The note field looks the same everywhere: build it with
`auditNote()`. It has a visible label ("Note for the audit log" unless the
context needs another), a "Required" marker, and a hint that stays visible
while typing (what the note should say here). Placeholders are examples, not
instructions; they disappear once someone types.

Risky or wide-reaching actions (suspend, delete, push to every rider, app
switches) confirm with `confirmAction`, naming exactly what will happen.

## Copy

- Sentence case for everything: titles, buttons, table headers, tabs.
  (Overrides the Vercel rule on Title Case.)
- Plain English, second person, active voice. Say what is shown ("2 riders
  shown"), not how the system got it ("loaded", "returned", "bounded
  sample").
- Buttons say what they do: "Suspend rider", "Export CSV", not "OK".
- Errors say what to do next.
- Ellipsis character `…`, curly quotes `“ ”` and `’` in UI text.
- Loading text ends with `…`.

## Forms and inputs

- Every control has a visible label or, for search boxes and inline filters,
  an `aria-label`. Placeholders end with `…` when they're examples.
- IDs, usernames, handles, codes and emails: `spellcheck: 'false'`,
  `autocapitalize: 'off'`. Every input that isn't sign-in:
  `autocomplete: 'off'`, so password managers leave it alone.
- Show errors next to the field and move focus to the first one.
- Unsaved drafts are protected by `confirmLeaveDraft()`; keep new forms
  inside that guard.

## Roles

Before building, name which roles use the page and what each needs to do
there, then check the page with each role's permissions (tests mock roles
through `mockModerationApi(page, { role })`). A role that can't use a page
sees "Your role doesn't include this page", not an error.

## Density

Staff can turn on "Compact rows" from the account menu (wide screens only;
phones keep 44px touch targets). It sets `data-density="compact"` on
`<html>`. A new list or table that should tighten adds its row rule to the
Density block at the end of `admin.css`; never shrink text for density.

## Phones

The Hub is an installed web app too. At 390px: no horizontal page scroll,
44px touch targets, tables scroll inside `.table-scroll` with the edge fade,
header actions wrap. Check iPhone WebKit in CI (it can't start locally).

## Reviewing a change

1. Read `references/web-interface-guidelines.md` (Vercel's rules, pinned,
   MIT). Apply them to the changed files, except where this file overrides
   them:
   - Title Case → sentence case.
   - "URL reflects state" → the Hub routes by hash (`#cases`, `#rider/<id>`);
     deep-link pages and records, not every filter.
   - Virtualise lists over 50 → lists are paged (50 to 200 per request) with
     "Load more"; virtualise only if a page shows more than that.
2. Check this file's components, tones, writes, copy and forms rules.
3. Report findings as `file:line - issue`, grouped by file.
4. Prove it: the checks in CLAUDE.md, plus for any visual change
   `tests/visual/admin.spec.js` at 1280px and at phone sizes, the axe check
   in both colour schemes, and a look at screenshots in light and dark.

## Updating the Vercel rules

Don't fetch them at review time. To update: download `command.md` at a
specific commit of `vercel-labs/web-interface-guidelines`, read the diff,
replace the text below the licence block, update the commit and SHA-256 in
the header, and note any new conflicts with this file under "Reviewing a
change".
