/** Pure sandbox checkout policy. No network, credentials or entitlement writes. */
export type StripePlan = 'premium' | 'premium_plus';
export type StripeCadence = 'month' | 'year';
export type StripeOffer = `${StripePlan}:${StripeCadence}`;
export const STRIPE_TRIAL_DAYS = 14;
const OFFERS: readonly StripeOffer[] = ['premium:month', 'premium:year', 'premium_plus:month', 'premium_plus:year'];
export type SandboxCheckoutConfig = { accountId: string; origin: string; prices: Record<StripeOffer, string> };

/** Only explicit sandbox configuration can produce checkout parameters. */
export function sandboxCheckoutConfig(env: Record<string, string | undefined>): SandboxCheckoutConfig | null {
  if (env.STRIPE_BILLING_ENABLED !== 'true' || env.STRIPE_MODE !== 'sandbox') return null;
  const accountId = env.STRIPE_ACCOUNT_ID ?? '';
  if (!/^acct_[A-Za-z0-9]+$/.test(accountId)) return null;
  let origin: URL;
  try { origin = new URL(env.STRIPE_WEB_RETURN_ORIGIN ?? ''); } catch { return null; }
  if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) return null;
  const prices = {
    'premium:month': env.STRIPE_PREMIUM_MONTHLY_PRICE_ID ?? '',
    'premium:year': env.STRIPE_PREMIUM_ANNUAL_PRICE_ID ?? '',
    'premium_plus:month': env.STRIPE_PREMIUM_PLUS_MONTHLY_PRICE_ID ?? '',
    'premium_plus:year': env.STRIPE_PREMIUM_PLUS_ANNUAL_PRICE_ID ?? '',
  };
  const ids = Object.values(prices);
  if (ids.some(id => !/^price_[A-Za-z0-9]+$/.test(id)) || new Set(ids).size !== OFFERS.length) return null;
  return { accountId, origin: origin.origin, prices };
}

/** Must be supplied by server-side ownership, history and reservation lookups. */
export interface CheckoutEvidence {
  accountId: string;
  livemode: boolean;
  customerId: string;
  activeOrPendingSubscription: boolean;
  previouslyUsedPaidTrialOrPlan: boolean;
  exclusiveCheckoutReservation: boolean;
}

/** Fail closed on missing ownership, trial history, or checkout reservation. */
export function sandboxCheckoutParams(config: SandboxCheckoutConfig, offer: unknown, evidence: CheckoutEvidence) {
  if (typeof offer !== 'string' || !OFFERS.includes(offer as StripeOffer)) return null;
  if (evidence.accountId !== config.accountId || evidence.livemode !== false || !/^cus_[A-Za-z0-9]+$/.test(evidence.customerId)) return null;
  if (evidence.activeOrPendingSubscription !== false || evidence.exclusiveCheckoutReservation !== true || typeof evidence.previouslyUsedPaidTrialOrPlan !== 'boolean') return null;
  return {
    mode: 'subscription' as const,
    customer: evidence.customerId,
    line_items: [{ price: config.prices[offer as StripeOffer], quantity: 1 }],
    success_url: `${config.origin}/?billing=success`,
    cancel_url: `${config.origin}/?billing=cancelled`,
    integration_identifier: 'rider-comms-web-vqmtzjka',
    payment_method_collection: 'always' as const,
    subscription_data: {
      billing_mode: { type: 'flexible' as const },
      ...(evidence.previouslyUsedPaidTrialOrPlan ? {} : { trial_period_days: STRIPE_TRIAL_DAYS }),
    },
  };
}
