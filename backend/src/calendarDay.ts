/** Strict YYYY-MM-DD UTC calendar day, not an instant or a local timezone conversion. */
const ISO_CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
export function parseCalendarDay(value: unknown): number | null {
  if (typeof value !== 'string' || !ISO_CALENDAR_DAY.test(value)) return null;
  const timestamp = Date.parse(value + 'T00:00:00Z');
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) return null;
  return timestamp / DAY_MS;
}
export function isCalendarDay(value: unknown): value is string {
  return parseCalendarDay(value) !== null;
}
