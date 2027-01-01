import type { BillingPlatform, PaidZoneTier, SubscriptionPeriod } from '@rider-comms/shared';
import type { NativeBillingStatus } from '../api/client';
import { APPLE_ANNUAL_PRODUCT_IDS, SUBSCRIPTION_PRODUCT_IDS, tierForProductId } from '@rider-comms/shared';

/**
 * The purchase flow without React or the store SDK, so it can be tested on
 * its own. storeAdapter.ts connects it to App Store / Google Play.
 */

export interface StoreProduct {
  id: string;
  /** Localised price from the store, e.g. "£4.99". */
  displayPrice: string;
  /** Confirmed App Store terms. Trial days are present only when eligible. */
  appleTerms?: {
    trialDays?: 14;
    period?: SubscriptionPeriod;
    groupId?: string;
    /** StoreKit's ordinary recurring price, not a parsed display label or introductory offer. */
    regularPrice?: { amount: number; currency: string; period: SubscriptionPeriod };
  };
  /** Google Play needs the base plan's offer token to buy. */
  offerToken?: string | null;
}

export interface StorePurchase {
  platform: BillingPlatform;
  productId: string;
  /** Apple: the transaction ID. */
  transactionId: string | null;
  /** Google: the purchase token. */
  purchaseToken: string | null;
  /** The SDK's own object, handed back to it to finish the transaction. */
  raw: unknown;
}

export interface StoreError {
  cancelled: boolean;
  message: string;
}

export interface StoreAdapter {
  readonly platform: BillingPlatform | null;
  connect(): Promise<boolean>;
  disconnect(): Promise<void>;
  loadProducts(productIds: string[]): Promise<StoreProduct[]>;
  purchase(product: StoreProduct, options: { appAccountToken: string; replacing: StorePurchase | null; upgrade: boolean }): Promise<void>;
  /** iOS only: refresh the App Store account after an explicit Restore tap. */
  syncForRestore?(): Promise<'synced' | 'cancelled'>;
  availablePurchases(): Promise<StorePurchase[]>;
  finish(purchase: StorePurchase): Promise<void>;
  manageSubscriptions(productId?: string): Promise<void>;
  onPurchase(listener: (purchase: StorePurchase) => void): () => void;
  onError(listener: (error: StoreError) => void): () => void;
}

export type VerifyRequest =
  | { platform: 'apple'; transactionId: string }
  | { platform: 'google'; purchaseToken: string; productId: string };

export interface BillingApi {
  getBilling(): Promise<NativeBillingStatus>;
  verifyPurchase(request: VerifyRequest): Promise<NativeBillingStatus>;
}

export type VerifyOutcome =
  | { kind: 'verified'; status: NativeBillingStatus }
  | { kind: 'linked_elsewhere' }
  | { kind: 'ignored' }
  | { kind: 'failed'; message: string };

export function canStartStorePurchase(status: NativeBillingStatus | null, platform: StoreAdapter['platform']): boolean {
  return platform !== null && status?.purchasesEnabledByPlatform?.[platform] === true
    && typeof status.appAccountToken === 'string' && status.appAccountToken.trim().length > 0;
}

export const PRODUCT_IDS: string[] = Object.values(SUBSCRIPTION_PRODUCT_IDS);

export function productIdsFor(platform: StoreAdapter['platform']): string[] {
  return platform === 'apple' ? [...PRODUCT_IDS, ...Object.values(APPLE_ANNUAL_PRODUCT_IDS)] : PRODUCT_IDS;
}

export function confirmedAnnualProduct(
  productId: string,
  prices: Record<string, string>,
  terms: Record<string, StoreProduct['appleTerms']>,
): boolean {
  const group = terms[SUBSCRIPTION_PRODUCT_IDS.premium]?.groupId;
  return Object.values(APPLE_ANNUAL_PRODUCT_IDS).includes(productId)
    && Boolean(prices[productId]?.trim() && group
      && terms[SUBSCRIPTION_PRODUCT_IDS.premium_plus]?.groupId === group
      && terms[SUBSCRIPTION_PRODUCT_IDS.premium]?.period !== 'year'
      && terms[SUBSCRIPTION_PRODUCT_IDS.premium_plus]?.period !== 'year'
      && terms[productId]?.period === 'year'
      && terms[productId]?.groupId === group);
}

export function verifyRequestFor(purchase: StorePurchase): VerifyRequest | null {
  if (purchase.platform === 'apple' && purchase.transactionId) return { platform: 'apple', transactionId: purchase.transactionId };
  if (purchase.platform === 'google' && purchase.purchaseToken) {
    return { platform: 'google', purchaseToken: purchase.purchaseToken, productId: purchase.productId };
  }
  return null;
}

function errorCode(error: unknown): string {
  const body = (error as { body?: unknown })?.body;
  return body && typeof body === 'object' && 'error' in body ? String((body as { error: unknown }).error) : '';
}

function errorStatus(error: unknown): number {
  return Number((error as { status?: unknown })?.status ?? 0);
}

/**
 * Has the server verify a purchase, then finishes it with the store. A
 * purchase the server couldn't check (offline, store down) is left
 * unfinished: the store hands it back on the next launch and it's tried
 * again, and Google refunds one that's never acknowledged.
 */
export async function verifyAndFinish(store: StoreAdapter, api: BillingApi, purchase: StorePurchase): Promise<VerifyOutcome> {
  if (!tierForProductId(purchase.productId, purchase.platform)) return { kind: 'ignored' };
  const request = verifyRequestFor(purchase);
  if (!request) return { kind: 'failed', message: 'The store didn’t return a receipt for this purchase.' };
  try {
    const status = await api.verifyPurchase(request);
    await finishQuietly(store, purchase);
    return { kind: 'verified', status };
  } catch (error) {
    if (errorStatus(error) === 409 && errorCode(error) === 'subscription_linked_to_another_account') {
      // A valid purchase for another Rider Comms account; finishing it here
      // just stops the store re-delivering it.
      await finishQuietly(store, purchase);
      return { kind: 'linked_elsewhere' };
    }
    if (errorStatus(error) === 502) return { kind: 'failed', message: 'The store returned a purchase, but we couldn’t verify it with the store yet. Use Restore purchases to retry without buying again.' };
    if (errorStatus(error) === 503) return { kind: 'failed', message: 'We couldn’t verify your purchase yet. If it appears in your store subscriptions, use Restore purchases when service returns.' };
    return { kind: 'failed', message: 'We couldn’t confirm your purchase yet. Check your connection; we’ll keep trying.' };
  }
}

async function finishQuietly(store: StoreAdapter, purchase: StorePurchase): Promise<void> {
  try {
    await store.finish(purchase);
  } catch {
    // Already acknowledged by the server (Google), or finished before.
  }
}

export interface RestoreResult {
  status: NativeBillingStatus | null;
  restored: number;
  linkedElsewhere: number;
  failed: number;
  issue?: 'store' | 'account' | 'cancelled';
}

/** Share a verification already in flight between StoreKit updates and a Restore
 * tap. Do not cache a result: a later tap must be able to retry a failed request. */
export function createPurchaseVerifier(store: StoreAdapter, api: BillingApi) {
  const pending = new Map<string, Promise<VerifyOutcome>>();
  return (purchase: StorePurchase): Promise<VerifyOutcome> => {
    const request = verifyRequestFor(purchase);
    if (!request || !tierForProductId(purchase.productId, purchase.platform)) {
      return verifyAndFinish(store, api, purchase);
    }
    const key = JSON.stringify(request);
    const existing = pending.get(key);
    if (existing) return existing;
    const running = verifyAndFinish(store, api, purchase).finally(() => { pending.delete(key); });
    pending.set(key, running);
    return running;
  };
}

/** "Restore purchases": re-link every subscription the store account owns. */
export async function restorePurchases(
  store: StoreAdapter,
  api: BillingApi,
  verify = createPurchaseVerifier(store, api),
): Promise<RestoreResult> {
  const result: RestoreResult = { status: null, restored: 0, linkedElsewhere: 0, failed: 0 };
  let purchases: StorePurchase[];
  try {
    const knownSubscriptions = async () =>
      (await store.availablePurchases()).filter((purchase) => tierForProductId(purchase.productId, purchase.platform));
    // StoreKit already keeps current entitlements available. Don't make a
    // separate account prompt or sync failure block a receipt we can verify.
    purchases = await knownSubscriptions();
    if (purchases.length === 0 && store.syncForRestore) {
      if (await store.syncForRestore() === 'cancelled') return { ...result, issue: 'cancelled' };
      purchases = await knownSubscriptions();
    }
  } catch {
    return { ...result, issue: 'store' };
  }
  const seen = new Set<string>();
  for (const purchase of purchases) {
    const request = verifyRequestFor(purchase);
    if (request) {
      const key = JSON.stringify(request);
      if (seen.has(key)) continue;
      seen.add(key);
    }
    const outcome = await verify(purchase);
    if (outcome.kind === 'verified') {
      result.restored += 1;
      result.status = outcome.status;
    } else if (outcome.kind === 'linked_elsewhere') {
      result.linkedElsewhere += 1;
    } else if (outcome.kind === 'failed') {
      result.failed += 1;
    }
  }
  if (!result.status) {
    try {
      result.status = await api.getBilling();
    } catch {
      result.issue = 'account';
    }
  }
  return result;
}

export function restoreMessage(result: RestoreResult): string | null {
  if (result.issue === 'cancelled') return null;
  if (result.issue === 'store') return 'We couldn’t reach the store to restore your purchase. Try again in a moment.';
  if (result.restored > 0) return result.status?.tier === 'free'
    ? 'Your past purchase was found, but there’s no active subscription to restore.'
    : 'Your subscription is restored.';
  if (result.linkedElsewhere > 0) return 'This store account’s subscription belongs to another Rider Comms account. Sign in to that account to use it.';
  if (result.failed > 0) return 'The store found a purchase. Couldn’t verify it with your Rider Comms account yet. Try Restore purchases again later.';
  if (result.issue === 'account') return 'We couldn’t refresh your Rider Comms plan. Check your connection and try Restore purchases again.';
  if (result.status && result.status.tier !== 'free') {
    return 'Your Rider Comms plan is already active. No additional subscription was found in this store account.';
  }
  return 'No subscription was found for this store account.';
}

/**
 * Google Play changes plan by replacing the current purchase; the App Store
 * does it within the subscription group by itself. Returns the purchase to
 * replace, if any.
 */
export function purchaseToReplace(purchases: StorePurchase[], target: PaidZoneTier): StorePurchase | null {
  return purchases.find((purchase) => {
    const tier = tierForProductId(purchase.productId, purchase.platform);
    return purchase.platform === 'google' && tier !== null && tier !== target;
  }) ?? null;
}

export function linkedElsewhereMessage(): string {
  return 'This subscription is already linked to another Rider Comms account. Sign in to that account to use it.';
}
