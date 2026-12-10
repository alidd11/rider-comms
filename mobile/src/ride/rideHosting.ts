export type RideHostAllowance =
  | { mode: 'unlimited' }
  | { mode: 'limited'; remaining: number; limit: number; resetsOn: string };

export function parseRideHostAllowance(value: unknown): RideHostAllowance | null {
  if (!value || typeof value !== 'object') return null;
  const data = value as { mode?: unknown; remaining?: unknown; limit?: unknown; resetsOn?: unknown };
  if (data.mode === 'unlimited') return { mode: 'unlimited' };
  const { mode, remaining, limit, resetsOn } = data;
  if (mode !== 'limited' || typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1
    || typeof remaining !== 'number' || !Number.isSafeInteger(remaining) || remaining < 0 || remaining > limit
    || typeof resetsOn !== 'string' || !/^\d{4}-\d{2}-01$/.test(resetsOn) || !Number.isFinite(Date.parse(resetsOn))) return null;
  return { mode, remaining, limit, resetsOn };
}

const hostResetDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export function rideHostAllowanceCopy(value: RideHostAllowance | 'checking' | null): string {
  if (value === 'checking') return 'Checking hosting allowance…';
  if (value === null) return 'Couldn’t check hosting allowance. You can still try to start a ride or join with a code.';
  if (value.mode === 'unlimited') return 'Your plan has no monthly hosting cap.';
  const reset = hostResetDate.format(new Date(value.resetsOn));
  return `${value.remaining} of ${value.limit} Free rides left to host. Resets ${reset} (UK time). You can still join with a code.`;
}
