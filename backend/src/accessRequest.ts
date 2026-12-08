import type { PoolClient } from 'pg';
import { getPool } from './db.ts';
import { RETENTION_RULES } from './retentionPolicy.ts';
import { REPORTS_TO_HIDE } from './socialPostStore.ts';

/**
 * Answering a formal data access request (UK GDPR art. 15). Staff-written
 * records about a rider are the rider's personal data too, so the formal
 * copy includes their wording. Before it goes out, a staff member reviews
 * each record: include it, include it with words removed, or withhold it,
 * naming the exemption (Data Protection Act 2018, sch. 2) for anything
 * removed. Those decisions are kept with the audit-log entry for the export.
 *
 * Staff identities are never included: moderators face retaliation, which
 * outweighs the rider's interest in a name (third-party balancing, sch. 2
 * para 16); the rider still gets every record's content and date.
 */

export const ACCESS_EXEMPTIONS = ['third_party', 'crime_prevention', 'legal_privilege', 'other'] as const;
export type AccessExemption = typeof ACCESS_EXEMPTIONS[number];
export const ACCESS_DECISIONS = ['include', 'edit', 'withhold'] as const;
export type AccessDecision = typeof ACCESS_DECISIONS[number];
export const ACCESS_ITEM_KINDS = ['staff_note', 'staff_action', 'report', 'case', 'case_note', 'decision_review'] as const;
export type AccessItemKind = typeof ACCESS_ITEM_KINDS[number];
export const MAX_ACCESS_TEXT_LENGTH = 4000;

/** A staff-written record about the rider, for review before release. */
export type AccessReviewItem = {
  kind: AccessItemKind; id: string; createdAt: number; label: string; text: string;
  /** Written by or about someone else (a reporter's words): needs a decision. */
  needsDecision: boolean;
};

export type AccessItemDecision = { kind: AccessItemKind; id: string; decision: AccessDecision; text?: string; exemption?: AccessExemption };

const KIND_LABELS: Record<AccessItemKind, string> = {
  staff_note: 'Staff note', staff_action: 'Staff decision', report: 'Report about you',
  case: 'Support case', case_note: 'Support case note', decision_review: 'Second review of a decision',
};

export const EXEMPTION_LABELS: Record<AccessExemption, string> = {
  third_party: 'It would identify someone else',
  crime_prevention: 'Disclosure would prejudice preventing or detecting crime',
  legal_privilege: 'Legal advice that is privileged',
  other: 'Another exemption under the Data Protection Act 2018',
};

const key = (item: { kind: string; id: string }) => `${item.kind}:${item.id}`;

/** Every staff-written record about the rider, oldest first. */
export async function accessReviewItems(riderId: string): Promise<AccessReviewItem[]> {
  const pool = getPool();
  type R = { id: string; created_at: string; label: string; text: string };
  const run = async (kind: AccessItemKind, sql: string, needsDecision = false) =>
    (await pool.query<R>(sql, [riderId])).rows.map((row) => ({
      kind, id: String(row.id), createdAt: Number(row.created_at), label: row.label, text: row.text, needsDecision,
    }));
  const groups = await Promise.all([
    run('staff_note', "SELECT id, created_at, 'Staff note' AS label, body AS text FROM rider_staff_notes WHERE rider_id = $1"),
    run('staff_action', `SELECT id, created_at, action AS label, note AS text FROM moderation_actions
      WHERE target_rider_id = $1 AND action <> 'data_export' AND note <> ''`),
    // A reporter's own words: they may identify the reporter, so a person decides.
    run('report', "SELECT id, created_at, reason AS label, details AS text FROM safety_reports WHERE reported_rider_id = $1 AND details <> ''", true),
    run('case', `SELECT id::text AS id, created_at, kind AS label,
      title || CASE WHEN description <> '' THEN E'\\n\\n' || description ELSE '' END AS text
      FROM company_cases WHERE subject_rider_id = $1`),
    run('case_note', `SELECT e.id::text AS id, e.created_at, c.kind AS label, e.note AS text
      FROM company_case_events e JOIN company_cases c ON c.id = e.case_id
      WHERE c.subject_rider_id = $1 AND e.event = 'note'`),
    run('decision_review', `SELECT r.id, r.created_at, r.verdict AS label, r.note AS text
      FROM decision_reviews r JOIN moderation_actions a ON a.id = r.action_id
      WHERE a.target_rider_id = $1 AND r.note <> ''`),
  ]);
  return groups.flat().sort((a, b) => a.createdAt - b.createdAt || key(a).localeCompare(key(b)));
}

/** Checks a request body's decisions. Returns an error message, or the decisions by item. */
export function parseAccessDecisions(value: unknown): { error: string } | { decisions: Map<string, AccessItemDecision> } {
  const decisions = new Map<string, AccessItemDecision>();
  if (value === undefined) return { decisions };
  if (!Array.isArray(value) || value.length > 2000) return { error: 'decisions must be a list' };
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') return { error: 'each decision must be an object' };
    const entry = raw as Record<string, unknown>;
    const kind = ACCESS_ITEM_KINDS.find((candidate) => candidate === entry.kind);
    const decision = ACCESS_DECISIONS.find((candidate) => candidate === entry.decision);
    const id = typeof entry.id === 'string' ? entry.id : '';
    if (!kind || !id || !decision) return { error: 'each decision needs a kind, an id and include, edit or withhold' };
    const exemption = ACCESS_EXEMPTIONS.find((candidate) => candidate === entry.exemption);
    if (decision !== 'include' && !exemption) return { error: 'removing anything needs the exemption it relies on' };
    const text = typeof entry.text === 'string' ? entry.text.trim() : '';
    if (decision === 'edit' && (!text || text.length > MAX_ACCESS_TEXT_LENGTH)) return { error: `edited text must be 1-${MAX_ACCESS_TEXT_LENGTH} characters` };
    const item: AccessItemDecision = { kind, id, decision };
    if (decision === 'edit') item.text = text;
    if (exemption && decision !== 'include') item.exemption = exemption;
    if (decisions.has(key(item))) return { error: 'each record can have one decision' };
    decisions.set(key(item), item);
  }
  return { decisions };
}

export type FormalSection = {
  staffRecordsAboutYou: Array<{ type: string; createdAt: number; topic: string; text: string; partlyWithheld: boolean }>;
  withheld: Array<{ type: string; count: number; reason: string }>;
  aboutStaffRecords: string;
};

/**
 * Applies the decisions to the review items. Fails when a record that needs a
 * decision has none, or a decision names a record that no longer exists, so a
 * record added after the review is never released unseen.
 */
export function applyAccessDecisions(items: AccessReviewItem[], decisions: Map<string, AccessItemDecision>):
  { error: string } | { section: FormalSection; recorded: AccessItemDecision[] } {
  const known = new Set(items.map(key));
  for (const name of decisions.keys()) if (!known.has(name)) return { error: 'review_changed' };
  const missing = items.filter((item) => item.needsDecision && !decisions.has(key(item)));
  if (missing.length) return { error: 'review_incomplete' };
  const released: FormalSection['staffRecordsAboutYou'] = [];
  const withheldCounts = new Map<string, number>();
  for (const item of items) {
    const decision = decisions.get(key(item)) ?? { kind: item.kind, id: item.id, decision: 'include' as const };
    // Saying that something was withheld to prevent crime could itself tip
    // someone off, so those removals are not announced.
    const announce = decision.exemption !== 'crime_prevention';
    if (decision.decision === 'withhold') {
      if (announce) {
        const name = `${KIND_LABELS[item.kind]}|${EXEMPTION_LABELS[decision.exemption!]}`;
        withheldCounts.set(name, (withheldCounts.get(name) ?? 0) + 1);
      }
      continue;
    }
    released.push({
      type: KIND_LABELS[item.kind], createdAt: item.createdAt, topic: item.label,
      text: decision.decision === 'edit' ? decision.text! : item.text,
      partlyWithheld: decision.decision === 'edit' && announce,
    });
  }
  const withheld = [...withheldCounts].map(([name, count]) => {
    const [type, reason] = name.split('|');
    return { type, count, reason };
  });
  return {
    section: {
      staffRecordsAboutYou: released,
      withheld,
      aboutStaffRecords: 'These are the records our staff wrote about you, with their dates. The names of the staff who wrote them are left out to protect them. Where words were removed, or a record was held back, it is marked or listed, with the reason the law allows.',
    },
    recorded: [...decisions.values()].filter((entry) => entry.decision !== 'include'),
  };
}

/** Keeps what was removed, and why, with the audit-log entry for the export. */
export async function recordAccessDecisions(client: PoolClient, actionId: string, decisions: AccessItemDecision[]): Promise<void> {
  for (const entry of decisions) {
    await client.query(
      `INSERT INTO data_access_decisions (action_id, item_kind, item_id, decision, exemption)
       VALUES ($1, $2, $3, $4, $5)`,
      [actionId, entry.kind, entry.id, entry.decision, entry.exemption],
    );
  }
}

/**
 * What article 15 says a copy must come with besides the data: why we use
 * it, who receives it, how long it's kept, where it came from, the rider's
 * other rights and how to complain. Kept in step with the privacy policy;
 * the retention lines come straight from the retention schedule.
 */
export function accessRequestInformation(): Record<string, unknown> {
  return {
    purposes: [
      'Running your account and the features you use: group rides and voice, Nearby, messages, hazards, maps and Rider Social.',
      'Keeping riders safe: handling reports, moderation, and stopping fake locations and abuse.',
      'Support: helping you with your account and answering requests like this one.',
      'Security and keeping the service working: sign-in history, crash reports and server logs.',
      'Subscriptions: checking purchases with the app stores.',
    ],
    categories: 'Account and profile details, friends and blocks, messages, rides and locations you shared, hazard reports, Social posts, reports and moderation records, support cases and staff notes, devices and sign-in history, and subscriptions.',
    recipients: 'Other riders see only what the app shows them under your settings. Our service providers handle data on our instructions: our hosting provider, LiveKit (voice), Google and Apple (maps), Resend (email), push notification services, GitHub Pages (web hosting) and the app stores. We also disclose data where the law requires it, or to protect someone from serious harm.',
    internationalTransfers: 'Some providers process data outside the UK, including in the United States, under UK adequacy regulations or the ICO International Data Transfer Addendum. Ask us for the safeguard used for a particular provider.',
    retention: RETENTION_RULES.map((rule) => ({ data: rule.data, keptFor: rule.keptFor })),
    source: 'From you and your devices, from other riders (messages, friend requests, and reports about you), from our staff (notes, cases and moderation decisions), and from the app stores (purchases).',
    automatedDecisions: `We don't make decisions about you based only on automated processing that have legal or similarly significant effects. A Rider Social post is hidden automatically once ${REPORTS_TO_HIDE} riders report it, until a moderator reviews it.`,
    yourRights: 'You can ask us to correct, delete or restrict your data, object to how we use it, or receive it in a portable form. You can delete your account in Settings.',
    complaints: "You can complain to the Information Commissioner's Office (ico.org.uk, 0303 123 1113). We'd like the chance to put things right first.",
  };
}
