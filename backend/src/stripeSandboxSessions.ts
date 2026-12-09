import { sandboxCheckoutParams, type CheckoutEvidence, type SandboxCheckoutConfig, type StripeOffer } from './stripeCheckoutPolicy.ts';

type CheckoutParams = NonNullable<ReturnType<typeof sandboxCheckoutParams>>;

/** Implement using the server's restricted-key Stripe SDK instance, never a client transport. */
export interface SandboxSessionProvider {
  account(): Promise<{ id: string }>;
  customer(id: string): Promise<{ id: string; livemode?: boolean; deleted?: boolean }>;
  price(id: string): Promise<{ id: string; livemode: boolean; active: boolean; currency: string; unit_amount: number | null; billing_scheme: string; recurring: null | { interval: string; interval_count: number; usage_type: string } }>;
  checkout(params: CheckoutParams, options: { idempotencyKey: string }): Promise<{ id: string; livemode: boolean; customer: unknown; mode: string; status: string | null; url: string | null; expires_at: number }>;
  portal(params: { customer: string; return_url: string; configuration: string }): Promise<{ id: string; livemode: boolean; customer: unknown; url: string }>;
}

const TEST_AMOUNTS: Record<StripeOffer, number> = {
  'premium:month': 499, 'premium:year': 3999, 'premium_plus:month': 999, 'premium_plus:year': 7999,
};

export class SandboxSessionError extends Error {
  constructor() { super('stripe_sandbox_session_unavailable'); }
}

function requireValid(condition: unknown): asserts condition {
  if (!condition) throw new SandboxSessionError();
}

function hostedUrl(raw: string | null, host: string): string {
  requireValid(typeof raw === 'string');
  let url: URL;
  try { url = new URL(raw); } catch { throw new SandboxSessionError(); }
  requireValid(url.protocol === 'https:' && url.hostname === host && !url.port && !url.username && !url.password);
  return raw;
}

/** Customer ID and ownership evidence come from a durable authenticated account mapping. */
async function verifyCustomer(provider: SandboxSessionProvider, config: SandboxCheckoutConfig, customerId: string): Promise<void> {
  requireValid(/^cus_[A-Za-z0-9]+$/.test(customerId));
  const account = await provider.account();
  requireValid(account.id === config.accountId);
  const customer = await provider.customer(customerId);
  requireValid(customer.id === customerId && customer.livemode === false && customer.deleted !== true);
}

/** No entitlement grants. The caller must retain the same durable reservation ID on retries,
 * and persist the returned session ID and expiry before returning the URL to the rider. */
export async function createSandboxCheckout(provider: SandboxSessionProvider, config: SandboxCheckoutConfig, offer: unknown, evidence: CheckoutEvidence, reservationId: string, nowMs: number) {
  const params = sandboxCheckoutParams(config, offer, evidence);
  requireValid(params && /^[A-Za-z0-9_-]{16,100}$/.test(reservationId) && Number.isSafeInteger(nowMs) && nowMs >= 0);
  await verifyCustomer(provider, config, evidence.customerId);
  const price = await provider.price(params.line_items[0].price);
  requireValid(price.id === params.line_items[0].price && price.livemode === false && price.active === true && price.currency === 'gbp' && price.unit_amount === TEST_AMOUNTS[offer as StripeOffer] && price.billing_scheme === 'per_unit');
  requireValid(price.recurring?.interval === (offer as StripeOffer).split(':')[1] && price.recurring.interval_count === 1 && price.recurring.usage_type === 'licensed');
  const session = await provider.checkout(params, { idempotencyKey: `rc-checkout-${config.accountId}-${reservationId}` });
  requireValid(/^cs_test_[A-Za-z0-9]+$/.test(session.id) && session.livemode === false && session.customer === evidence.customerId && session.mode === 'subscription' && session.status === 'open' && Number.isSafeInteger(session.expires_at) && session.expires_at > nowMs / 1000);
  return { sessionId: session.id, url: hostedUrl(session.url, 'checkout.stripe.com'), expiresAt: session.expires_at * 1000 };
}

/** Explicit, approved sandbox portal configuration only; do not fall back to Stripe defaults. */
export async function createSandboxPortal(provider: SandboxSessionProvider, config: SandboxCheckoutConfig, evidence: Pick<CheckoutEvidence, 'accountId' | 'livemode' | 'customerId'>, portalConfigurationId: string) {
  requireValid(evidence.accountId === config.accountId && evidence.livemode === false && /^bpc_[A-Za-z0-9]+$/.test(portalConfigurationId));
  await verifyCustomer(provider, config, evidence.customerId);
  const session = await provider.portal({ customer: evidence.customerId, configuration: portalConfigurationId, return_url: `${config.origin}/?billing=manage` });
  requireValid(/^bps_[A-Za-z0-9]+$/.test(session.id) && session.livemode === false && session.customer === evidence.customerId);
  return { url: hostedUrl(session.url, 'billing.stripe.com') };
}
