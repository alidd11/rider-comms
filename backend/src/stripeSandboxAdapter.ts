import Stripe from 'stripe';
import { sandboxCheckoutConfig } from './stripeCheckoutPolicy.ts';
import type { SandboxSessionProvider } from './stripeSandboxSessions.ts';

export const STRIPE_API_VERSION = '2026-11-18.endive' as const;

/** Server-only adapter. No credentials are accepted from requests. A separate
 * sandbox database and endpoint must be configured by the eventual caller. */
export function createStripeSandboxAdapter(
  env: Record<string, string | undefined>,
  httpClient?: Stripe.HttpClient,
) {
  const config = sandboxCheckoutConfig(env);
  const key = env.STRIPE_API_KEY ?? '';
  const secret = env.STRIPE_WEBHOOK_SECRET ?? '';
  // Require a restricted test key; a standard or live key is never accepted.
  if (!config || !/^rk_test_[A-Za-z0-9]+$/.test(key) || !/^whsec_[A-Za-z0-9]+$/.test(secret)) return null;
  const stripe = new Stripe(key, {
    apiVersion: STRIPE_API_VERSION,
    timeout: 10_000,
    maxNetworkRetries: 1,
    telemetry: false,
    ...(httpClient ? { httpClient } : {}),
  });

  let verifiedAccount: Promise<{ id: string }> | undefined;
  function account(): Promise<{ id: string }> {
    if (!verifiedAccount) {
      // GET /v1/account (current authenticated account), not retrieval of an
      // arbitrary connected account. Never use a Stripe-Account override.
      verifiedAccount = stripe.accounts.retrieveCurrent().then(result => {
        if (result.id !== config!.accountId) throw new Error('stripe_sandbox_account_mismatch');
        return { id: result.id };
      }).catch(() => {
        verifiedAccount = undefined;
        throw new Error('stripe_sandbox_account_unavailable');
      });
    }
    return verifiedAccount;
  }
  const provider: SandboxSessionProvider = {
    account,
    async customer(id) {
      await account();
      const customer = await stripe.customers.retrieve(id);
      // Normalize the SDK's Customer | DeletedCustomer union explicitly.
      // Deleted objects have no reliable livemode; never allow them to proceed.
      if (customer.deleted === true) return { id: customer.id, deleted: true };
      return { id: customer.id, livemode: customer.livemode, deleted: false };
    },
    async price(id) { await account(); return stripe.prices.retrieve(id); },
    async checkout(params, options) { await account(); return stripe.checkout.sessions.create(params, options); },
    async portal(params) { await account(); return stripe.billingPortal.sessions.create(params); },
  };
  return {
    config,
    provider,
    // Stripe SDK checks the signature against the exact raw bytes and rejects
    // expired timestamps. The ingress subsequently checks event mode/account.
    verify(raw: Buffer, signature: string) {
      return stripe.webhooks.constructEvent(raw, signature, secret, 300);
    },
  };
}
