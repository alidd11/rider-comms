export const DECISION_ID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const titles = {
  account_suspended: 'Account suspended',
  account_reinstated: 'Account reinstated',
  post_removed: 'Post removed',
  report_outcome: 'We reviewed your report',
  appeal_outcome: 'Appeal decision',
} as const;

export interface DecisionNotice {
  id: string;
  title: string;
  createdAt: number;
  readAt: number | null;
  details: string[];
  appealBy: number | null;
  appealed: boolean;
}
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function date(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 8.64e15 ? value : null;
}
export function noticeDate(value: number): string {
  return new Date(value).toLocaleDateString(undefined, { dateStyle: 'medium' });
}
const copy = (value: unknown): string => typeof value === 'string' ? value.trim().slice(0, 2000) : '';

export function parseDecisionNotices(payload: unknown): DecisionNotice[] {
  const list = record(payload).notices;
  if (!Array.isArray(list)) throw new Error('Invalid decision notices response');
  return list.slice(0, 100).flatMap((entry): DecisionNotice[] => {
    const row = record(entry);
    const createdAt = date(row.createdAt);
    if (typeof row.id !== 'string' || !DECISION_ID.test(row.id) || createdAt === null
        || typeof row.kind !== 'string' || !Object.hasOwn(titles, row.kind)) return [];
    const kind = row.kind as keyof typeof titles;
    const base = { id: row.id, title: titles[kind], createdAt, readAt: date(row.readAt) };
    // A reporter sees only the result even if a server response supplies extra fields.
    if (kind === 'report_outcome') {
      const message = row.outcome === 'action_taken' ? 'Action taken.' :
        row.outcome === 'no_action' ? 'No action under our rules.' : '';
      return message ? [{ ...base, details: [message], appealBy: null, appealed: false }] : [];
    }
    const until = date(row.until);
    const guideline = copy(record(row.guideline).heading);
    const redress = record(row.redress);
    const appealBy = kind === 'post_removed' || kind === 'account_suspended' ? date(row.appealBy) : null;
    const outcome = kind === 'appeal_outcome' ? (
      row.outcome === 'upheld' ? 'The original decision stands.' :
        row.outcome === 'reversed' ? 'The original decision was reversed.' :
          row.outcome === 'partly_reversed' ? 'The original decision was partly reversed.' : ''
    ) : '';
    const details = [outcome, kind === 'account_suspended' ? (until ? `Suspended until ${noticeDate(until)}.` : 'No end date is set.') : '',
      guideline ? `Community Guidelines: ${guideline}` : '', copy(row.legalGround), copy(row.message),
      row.source === 'report' ? 'This decision followed a report.' : row.source === 'staff' ? 'Staff initiated this decision.' : '',
      row.automatedDetection === true ? 'Automated tools helped detect the issue.' : '',
      copy(redress.internal), copy(redress.external)].filter(Boolean);
    return [{ ...base, details, appealBy, appealed: appealBy !== null && date(row.appealSubmittedAt) !== null }];
  });
}
