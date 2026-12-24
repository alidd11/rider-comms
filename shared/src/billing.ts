import type { ZoneTier } from './types.ts';

export const MONTHLY_RIDE_HOST_LIMITS = { free: 2, premium: 10, premium_plus: null } as const satisfies Record<ZoneTier, number | null>;

export function rideHostingBenefit(tier: ZoneTier): string {
  const limit = MONTHLY_RIDE_HOST_LIMITS[tier];
  return limit === null ? 'Unlimited group ride hosting' : `Host ${limit} group rides per month`;
}

/**
 * Paid plans are auto-renewing subscriptions. Monthly products are available
 * on both stores; annual products are App Store only. The
 * backend verifies every purchase with the store before granting a tier.
 */
export type PaidZoneTier = Exclude<ZoneTier, 'free'>;

export const SUBSCRIPTION_PRODUCT_IDS: Record<PaidZoneTier, string> = {
  premium: 'premium_monthly',
  premium_plus: 'premium_plus_monthly',
};

/** Fallback prices (UK), shown only until the store returns the local price. */
export const SUBSCRIPTION_FALLBACK_PRICES: Record<PaidZoneTier, string> = {
  premium: '£4.99',
  premium_plus: '£9.99',
};

const TIER_RANK: Record<ZoneTier, number> = { free: 0, premium: 1, premium_plus: 2 };

export const APPLE_ANNUAL_PRODUCT_IDS: Record<PaidZoneTier, string> = {
  premium: 'premium_annual',
  premium_plus: 'premium_plus_annual',
};

export type SubscriptionPeriod = 'month' | 'year';

export function tierForProductId(productId: string, platform?: BillingPlatform): PaidZoneTier | null {
  if (productId === SUBSCRIPTION_PRODUCT_IDS.premium) return 'premium';
  if (productId === SUBSCRIPTION_PRODUCT_IDS.premium_plus) return 'premium_plus';
  if (platform === 'apple') {
    if (productId === APPLE_ANNUAL_PRODUCT_IDS.premium) return 'premium';
    if (productId === APPLE_ANNUAL_PRODUCT_IDS.premium_plus) return 'premium_plus';
  }
  return null;
}

export function higherTier(a: ZoneTier, b: ZoneTier): ZoneTier {
  return TIER_RANK[b] > TIER_RANK[a] ? b : a;
}

export function compareTiers(a: ZoneTier, b: ZoneTier): number {
  return TIER_RANK[a] - TIER_RANK[b];
}

export type BillingPlatform = 'apple' | 'google';

export interface BillingSubscription {
  platform: BillingPlatform;
  productId: string;
  tier: PaidZoneTier;
  expiresAt: number;
  active: boolean;
  willRenew: boolean;
}

/** GET /billing and POST /billing/verify response. */
export interface BillingStatus {
  tier: ZoneTier;
  /** When the current paid tier lapses unless renewed; null on Free. */
  expiresAt: number | null;
  /** Passed to the store at purchase so each purchase is tied to this
   * account: Apple's appAccountToken (a UUID) and Google's
   * obfuscatedAccountId. */
  appAccountToken: string;
  subscriptions: BillingSubscription[];
  /** False when the server has no store credentials configured. */
  purchasesEnabled: boolean;
}
