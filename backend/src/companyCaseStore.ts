import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { getPool, withTransaction } from './db.ts';
import { supportReplyRecipient } from './supportReplyPolicy.ts';
import { validateSupportReplyReview } from './supportReplyPreparation.ts';
import { roleCan } from './staffRoles.ts';
import type { StaffRole } from './staffRoles.ts';

/** Manually created internal work items. No customer messages, finance
 * accounting or automatic rider contact. Privacy cases start with the
 * statutory one-month target; staff can change it (an extension, say). */
/**
 * The UK GDPR deadline for answering a rider's rights request: one calendar
 * month from the day it arrives, to the same date next month, or the month's
 * last day when it has no such date (31 January is due 28 or 29 February).
 * Due by the end of that day (UTC).
 */
export function privacyRequestDueAt(receivedAt: number): number {
  const received = new Date(receivedAt);
  const year = received.getUTCFullYear(), month = received.getUTCMonth() + 1;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Date.UTC(year, month, Math.min(received.getUTCDate(), lastDay), 23, 59, 59, 999);
}

export const CASE_KINDS = ['support', 'appeal', 'privacy', 'incident'] as const;
export type CaseKind = (typeof CASE_KINDS)[number];
export const CASE_STATUSES = ['open', 'in_progress', 'waiting', 'resolved', 'closed'] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];
export const CASE_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export type CasePriority = (typeof CASE_PRIORITIES)[number];
export const MAX_CASE_LIMIT = 50;
export const MAX_CASE_TITLE_LENGTH = 120;
export const MAX_CASE_BODY_LENGTH = 2000;

export const isCaseKind = (v: unknown): v is CaseKind =>
  typeof v === 'string' && (CASE_KINDS as readonly string[]).includes(v);
export const isCaseStatus = (v: unknown): v is CaseStatus =>
  typeof v === 'string' && (CASE_STATUSES as readonly string[]).includes(v);
export const isCasePriority = (v: unknown): v is CasePriority =>
  typeof v === 'string' && (CASE_PRIORITIES as readonly string[]).includes(v);

/** No cross-team read leaks. Admin can access every case; analysts none. */
export function caseKindsForRole(role: StaffRole | null): CaseKind[] {
  if (role === 'admin') return [...CASE_KINDS];
  if (role === 'moderator') return ['appeal'];
  if (role === 'support') return ['support'];
  return [];
}
export function canAccessCaseKind(role: StaffRole | null, kind: CaseKind): boolean {
  return caseKindsForRole(role).includes(kind);
}
type CaseRow = {
  id: string; kind: CaseKind; title: string; description: string;
  status: CaseStatus; priority: CasePriority; subject_rider_id: string | null;
  created_by: string; assigned_to: string | null; created_at: string; updated_at: string;
  due_at: string | null; version: number;
};
export interface CompanyCase {
  id: string; kind: CaseKind; title: string; description: string;
  status: CaseStatus; priority: CasePriority; subjectRiderId: string | null;
  createdBy: string; assignedTo: string | null; createdAt: number;
  updatedAt: number; dueAt: number | null; version: number;
}
type EventRow = { id: string; case_id: string; actor_id: string; event: string;
  note: string; from_value: string | null; to_value: string | null; created_at: string };
export interface CaseEvent {
  id: string; caseId: string; actorId: string; event: string;
  note: string; fromValue: string | null; toValue: string | null; createdAt: number;
}
const toCase = (row: CaseRow): CompanyCase => ({
  id: row.id, kind: row.kind, title: row.title, description: row.description,
  status: row.status, priority: row.priority, subjectRiderId: row.subject_rider_id,
  createdBy: row.created_by, assignedTo: row.assigned_to,
  createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
  dueAt: row.due_at === null ? null : Number(row.due_at), version: row.version,
});
const toEvent = (row: EventRow): CaseEvent => ({
  id: row.id, caseId: row.case_id, actorId: row.actor_id, event: row.event,
  note: row.note, fromValue: row.from_value, toValue: row.to_value,
  createdAt: Number(row.created_at),
});
const appendEvent = (client: PoolClient, id: string, actorId: string, event: string,
  note: string, before: string | null, after: string | null, now: number) =>
  client.query(
    `INSERT INTO company_case_events
      (id, case_id, actor_id, event, note, from_value, to_value, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [randomUUID(), id, actorId, event, note, before, after, now],
  );

export type CaseMutation = { ok: true; item: CompanyCase } |
  { ok: false; error: 'not_found' | 'stale_case' | 'unchanged' |
    'assigned_to_other' | 'invalid_assignee' | 'invalid_transition' };
const cursorRe = /^(\d{1,16}):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
export function parseCaseCursor(raw: string | null): { at: number; id: string } | null | undefined {
  if (raw === null) return null;
  const match = cursorRe.exec(raw);
  if (!match) return undefined;
  const at = Number(match[1]);
  return Number.isSafeInteger(at) && at > 0 ? { at, id: match[2]! } : undefined;
}

export class CompanyCaseStore {
  async list(kinds: CaseKind[], options: { kind?: CaseKind; status?: CaseStatus; limit: number;
    owner: 'all' | 'mine' | 'unassigned'; actorId: string;
    before: { at: number; id: string } | null }) {
    const selected = options.kind ? kinds.filter((kind) => kind === options.kind) : kinds;
    if (selected.length === 0) return { items: [] as CompanyCase[], hasMore: false, nextCursor: null as string | null, generatedAt: Date.now() };
    const { rows } = await getPool().query<CaseRow>(
      `SELECT * FROM company_cases
       WHERE kind = ANY($1::text[])
       AND ($2::text IS NULL OR status = $2)
       AND ($3::bigint IS NULL OR (updated_at, id) < ($3::bigint, $4::uuid))
       AND ($5::text = 'all' OR ($5 = 'mine' AND assigned_to = $6)
          OR ($5 = 'unassigned' AND assigned_to IS NULL))
       ORDER BY updated_at DESC, id DESC LIMIT $7`,
      [selected, options.status ?? null, options.before?.at ?? null, options.before?.id ?? null,
        options.owner, options.actorId, options.limit + 1],
    );
    const hasMore = rows.length > options.limit;
    const items = rows.slice(0, options.limit).map(toCase);
    const last = items.at(-1);
    return { items, hasMore, nextCursor: hasMore && last ? last.updatedAt + ':' + last.id : null, generatedAt: Date.now() };
  }

  /** Real database counts, scoped to the caller's visible workstreams.
   * Distinguishes all case records from actionable cases and own workload. */
  async summary(kinds: CaseKind[], actorId: string) {
    const { rows } = await getPool().query<{
      kind: CaseKind; total: string; active: string; unassigned: string; mine: string; urgent: string;
    }>(
      `SELECT kind, COUNT(*) AS total,
        COUNT(*) FILTER (WHERE status NOT IN ('resolved', 'closed')) AS active,
        COUNT(*) FILTER (WHERE status NOT IN ('resolved', 'closed') AND assigned_to IS NULL) AS unassigned,
        COUNT(*) FILTER (WHERE status NOT IN ('resolved', 'closed') AND assigned_to = $2) AS mine,
        COUNT(*) FILTER (WHERE status NOT IN ('resolved', 'closed') AND priority = 'urgent') AS urgent
       FROM company_cases WHERE kind = ANY($1::text[]) GROUP BY kind`,
      [kinds, actorId],
    );
    const byKind = kinds.map((kind) => {
      const row = rows.find((value) => value.kind === kind);
      return { kind, total: Number(row?.total ?? 0), active: Number(row?.active ?? 0),
        unassigned: Number(row?.unassigned ?? 0), mine: Number(row?.mine ?? 0),
        urgent: Number(row?.urgent ?? 0) };
    });
    const totals = byKind.reduce((value, item) => ({
      total: value.total + item.total, active: value.active + item.active,
      unassigned: value.unassigned + item.unassigned, mine: value.mine + item.mine,
      urgent: value.urgent + item.urgent,
    }), { total: 0, active: 0, unassigned: 0, mine: 0, urgent: 0 });
    return { generatedAt: Date.now(), byKind, totals };
  }

  async detail(id: string): Promise<{ item: CompanyCase; events: CaseEvent[] } | null> {
    const { rows } = await getPool().query<CaseRow>('SELECT * FROM company_cases WHERE id = $1', [id]);
    if (!rows[0]) return null;
    const history = await getPool().query<EventRow>(
      'SELECT * FROM company_case_events WHERE case_id = $1 ORDER BY seq DESC LIMIT 200',
      [id],
    );
    return { item: toCase(rows[0]), events: history.rows.reverse().map(toEvent) };
  }

  /** One read-only snapshot. Select no notes, contact-form address, or unrelated case data. */
  async supportReplyContext(id: string) {
    const { rows } = await getPool().query<{
      kind: CaseKind; status: CaseStatus; assigned_to: string | null; version: number;
      subject_rider_id: string | null; rider_id: string | null; email: string | null; email_verified: boolean;
    }>(`SELECT c.kind, c.status, c.assigned_to, c.version, c.subject_rider_id,
        u.id AS rider_id, u.email, (u.email_verified_at IS NOT NULL) AS email_verified
        FROM company_cases c LEFT JOIN users u ON u.id = c.subject_rider_id
        WHERE c.id = $1 AND c.kind = 'support'`, [id]);
    const row = rows[0];
    if (!row) return null;
    return {
      item: { kind: row.kind, status: row.status, assignedTo: row.assigned_to, subjectRiderId: row.subject_rider_id },
      version: row.version,
      rider: row.rider_id ? { riderId: row.rider_id, email: row.email, emailVerified: row.email_verified } : null,
    };
  }

  /** Atomically authorise and stage an exact reviewed reply. This only
   * writes an attributable preparation record; no send/provider is wired. */
  async prepareSupportReply(input: { id: string; version: number; actorId: string; role: StaffRole;
    key: Buffer; message: string; reviewToken: unknown; now: number }) {
    return withTransaction(async (client) => {
      if (input.role !== 'admin' && input.role !== 'support') return { error: 'not_found' } as const;
      const { rows: cases } = await client.query<{
        kind: CaseKind; status: CaseStatus; assigned_to: string | null; version: number; subject_rider_id: string | null;
      }>(`SELECT kind, status, assigned_to, version, subject_rider_id
        FROM company_cases WHERE id = $1 AND kind = 'support' FOR UPDATE`, [input.id]);
      const row = cases[0];
      if (!row) return { error: 'not_found' } as const;
      if (row.version !== input.version) return { error: 'stale_case' } as const;
      if (!row.subject_rider_id) return { error: 'reply_preview_unavailable' } as const;
      const { rows: riders } = await client.query<{ id: string; email: string | null; email_verified: boolean }>(
        'SELECT id, email, (email_verified_at IS NOT NULL) AS email_verified FROM users WHERE id = $1 FOR SHARE',
        [row.subject_rider_id]);
      const rider = riders[0];
      const email = supportReplyRecipient(
        { kind: row.kind, status: row.status, assignedTo: row.assigned_to, subjectRiderId: row.subject_rider_id },
        { id: input.actorId, role: input.role },
        rider ? { riderId: rider.id, email: rider.email, emailVerified: rider.email_verified } : null,
      );
      if (!email || !rider) return { error: 'reply_preview_unavailable' } as const;
      const review = { caseId: input.id, version: input.version, actorId: input.actorId,
        riderId: rider.id, email, message: input.message };
      const fingerprint = validateSupportReplyReview(input.key, review, input.reviewToken, input.now);
      if (!fingerprint) return { error: 'reply_review_required' } as const;
      const { rows: prepared } = await client.query<{ id: string }>(
        'SELECT id FROM support_reply_preparations WHERE review_fingerprint = $1', [fingerprint]);
      if (prepared[0]) return { id: prepared[0].id };
      const id = randomUUID();
      await client.query(`INSERT INTO support_reply_preparations
        (id, case_id, case_version, actor_id, rider_id, review_fingerprint, prepared_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7)`, [id, input.id, input.version, input.actorId, rider.id, fingerprint, input.now]);
      return { id };
    });
  }

  async create(input: { kind: CaseKind; title: string; description: string;
    priority: CasePriority; subjectRiderId: string | null; actorId: string }): Promise<CompanyCase | null> {
    return withTransaction(async (client) => {
      if (input.subjectRiderId) {
        const rider = await client.query('SELECT 1 FROM users WHERE id = $1', [input.subjectRiderId]);
        if (!rider.rowCount) return null;
      }
      const now = Date.now(), id = randomUUID();
      // Privacy requests (access, deletion, correction) have a legal deadline.
      const dueAt = input.kind === 'privacy' ? privacyRequestDueAt(now) : null;
      const { rows } = await client.query<CaseRow>(
        `INSERT INTO company_cases (id, kind, title, description, priority,
         subject_rider_id, created_by, created_at, updated_at, due_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8,$9) RETURNING *`,
        [id, input.kind, input.title, input.description, input.priority,
          input.subjectRiderId, input.actorId, now, dueAt],
      );
      await appendEvent(client, id, input.actorId, 'created', 'Internal case created', null, 'open', now);
      return toCase(rows[0]!);
    });
  }

  /** Row locking + version checks make competing ownership/state edits safe. */
  async mutate(input: { id: string; actorId: string; actorRole: StaffRole;
    expectedVersion: number; action: 'note' | 'status' | 'priority' | 'assign' | 'target';
    note: string; value?: string | null }): Promise<CaseMutation> {
    return withTransaction<CaseMutation>(async (client) => {
      const { rows } = await client.query<CaseRow>('SELECT * FROM company_cases WHERE id = $1 FOR UPDATE', [input.id]);
      const row = rows[0];
      if (!row || !canAccessCaseKind(input.actorRole, row.kind)) return { ok: false, error: 'not_found' };
      if (row.version !== input.expectedVersion) return { ok: false, error: 'stale_case' };
      if (input.action === 'note') {
        const now = Date.now();
        const updated = await client.query<CaseRow>(
          'UPDATE company_cases SET updated_at = $2, version = version + 1 WHERE id = $1 RETURNING *',
          [input.id, now],
        );
        await appendEvent(client, input.id, input.actorId, 'note', input.note, null, null, now);
        return { ok: true, item: toCase(updated.rows[0]!) };
      }
      let column: 'status' | 'priority' | 'assigned_to' | 'due_at';
      let next: string | null;
      let event: string;
      if (input.action === 'status') {
        const value = input.value;
        if (row.kind === 'appeal' && (value === 'resolved' || value === 'closed' ||
          row.status === 'resolved' || row.status === 'closed')) {
          const linked = await client.query('SELECT 1 FROM decision_appeals WHERE case_id = $1', [input.id]);
          if (linked.rowCount) return { ok: false, error: 'invalid_transition' };
        }
        if (!isCaseStatus(value)) return { ok: false, error: 'invalid_transition' };
        const nextByStatus: Record<CaseStatus, readonly CaseStatus[]> = {
          open: ['in_progress', 'waiting', 'resolved'],
          in_progress: ['waiting', 'resolved'],
          waiting: ['in_progress', 'resolved'],
          resolved: ['in_progress', 'closed'],
          closed: ['in_progress'],
        };
        if (row.status === value) return { ok: false, error: 'unchanged' };
        if (!nextByStatus[row.status].includes(value)) return { ok: false, error: 'invalid_transition' };
        column = 'status'; next = value; event = 'status';
      } else if (input.action === 'priority') {
        if (!isCasePriority(input.value)) return { ok: false, error: 'invalid_transition' };
        if (row.priority === input.value) return { ok: false, error: 'unchanged' };
        column = 'priority'; next = input.value; event = 'priority';
      } else if (input.action === 'target') {
        // A target is only an internal follow-up reminder. Do not infer
        // statutory GDPR deadlines or promise a customer-visible SLA.
        if (['resolved', 'closed'].includes(row.status)) return { ok: false, error: 'invalid_transition' };
        if (input.actorRole !== 'admin' && row.assigned_to && row.assigned_to !== input.actorId) {
          return { ok: false, error: 'assigned_to_other' };
        }
        const timestamp = input.value === null ? null : Number(input.value);
        const now = Date.now();
        if (timestamp !== null &&
          (!Number.isSafeInteger(timestamp) || timestamp < now + 60_000 ||
            timestamp > now + 90 * 86_400_000)) {
          return { ok: false, error: 'invalid_transition' };
        }
        if (timestamp === (row.due_at === null ? null : Number(row.due_at))) {
          return { ok: false, error: 'unchanged' };
        }
        column = 'due_at'; next = timestamp === null ? null : String(timestamp); event = 'target';
      } else {
        column = 'assigned_to'; next = input.value ?? null; event = next ? 'assigned' : 'released';
        if (next === row.assigned_to) return { ok: false, error: 'unchanged' };
        if (input.actorRole !== 'admin' &&
          (next !== null && next !== input.actorId ||
           row.assigned_to !== null && row.assigned_to !== input.actorId)) {
          return { ok: false, error: 'assigned_to_other' };
        }
        if (next !== null) {
          const staff = await client.query<{ is_admin: boolean; role: StaffRole | null }>(
            `SELECT u.is_admin, s.role FROM users u
             LEFT JOIN staff_roles s ON s.rider_id = u.id WHERE u.id = $1`, [next]);
          const entry = staff.rows[0];
          const role: StaffRole | null = entry ? entry.is_admin ? 'admin' : entry.role : null;
          if (!roleCan(role, 'view_cases') || !canAccessCaseKind(role, row.kind)) {
            return { ok: false, error: 'invalid_assignee' };
          }
        }
      }
      const before = column === 'assigned_to' ? row.assigned_to :
        column === 'due_at' ? row.due_at :
        column === 'status' ? row.status : row.priority;
      const now = Date.now();
      const updated = await client.query<CaseRow>(
        `UPDATE company_cases SET ${column} = $2, updated_at = $3, version = version + 1
         WHERE id = $1 RETURNING *`, [input.id, next, now]);
      await appendEvent(client, input.id, input.actorId, event,
        input.note, before, next, now);
      return { ok: true, item: toCase(updated.rows[0]!) };
    });
  }
}
