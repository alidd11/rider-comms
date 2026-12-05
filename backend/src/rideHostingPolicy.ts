/** Hosting allowance policy only; enforcement requires a durable transactional ledger. */
export type HostingTier = 'free' | 'premium' | 'premium_plus';
export const FREE_MONTHLY_HOST_LIMIT = 2;

/** UK calendar month, including British Summer Time. Use a server-supplied clock. */
export function hostingMonth(at: number): string {
  if (!Number.isFinite(at)) throw new RangeError('Invalid hosting timestamp');
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London', year: 'numeric', month: '2-digit',
  }).formatToParts(new Date(at));
  const year = parts.find(part => part.type === 'year')?.value;
  const month = parts.find(part => part.type === 'month')?.value;
  if (!year || !month) throw new RangeError('Invalid hosting month');
  return `${year}-${month}`;
}

/** Counts come from the server's account ledger, never client input. */
export function hostingAllowance(tier: HostingTier, used: number, reserved: number, freeLimit = FREE_MONTHLY_HOST_LIMIT) {
  if (![used, reserved, freeLimit].every(value => Number.isSafeInteger(value) && value >= 0) || !Number.isSafeInteger(used + reserved)) {
    throw new RangeError('Invalid hosting allowance counts');
  }
  if (tier === 'premium' || tier === 'premium_plus') {
    return { limit: null, used, reserved, remaining: null, canHost: true };
  }
  if (tier !== 'free') throw new RangeError('Invalid hosting tier');
  const remaining = Math.max(0, freeLimit - used - reserved);
  return { limit: freeLimit, used, reserved, remaining, canHost: remaining > 0 };
}
