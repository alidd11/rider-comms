import * as React from 'react';
import { AppState } from 'react-native';
import type { BillingStatus, PaidZoneTier, SubscriptionPeriod } from '@rider-comms/shared';
import { APPLE_ANNUAL_PRODUCT_IDS, SUBSCRIPTION_PRODUCT_IDS, compareTiers } from '@rider-comms/shared';
import { useAuth } from '../auth/AuthContext';
import { useSettings } from '../settings/SettingsContext';
import { createStoreAdapter } from './storeAdapter';
import {
  linkedElsewhereMessage,
  confirmedAnnualProduct,
  productIdsFor,
  purchaseToReplace,
  restoreMessage,
  restorePurchases,
  createPurchaseVerifier,
  type BillingApi,
  type StoreAdapter,
  type StoreProduct,
  type StorePurchase,
} from './subscriptionFlow';

interface BillingContextValue {
  status: BillingStatus | null;
  /** Localised prices by product ID, once the store has answered. */
  prices: Record<string, string>;
  platform: StoreAdapter['platform'];
  appleTerms: Record<string, StoreProduct['appleTerms']>;
  storeAvailable: boolean;
  busy: 'purchase' | 'restore' | null;
  message: string | null;
  clearMessage: () => void;
  subscribe: (tier: PaidZoneTier, period?: SubscriptionPeriod) => Promise<void>;
  restore: () => Promise<void>;
  manage: () => Promise<void>;
  refresh: () => Promise<void>;
}

const BillingContext = React.createContext<BillingContextValue | null>(null);

/**
 * Connects to App Store / Google Play while signed in. The purchase
 * listener runs for the whole session, because the store also delivers
 * purchases the app didn't finish last time (a crash mid-purchase, Ask to
 * Buy approved later) and Apple renewals.
 */
export function BillingProvider({ children, store: injectedStore }: { children: React.ReactNode; store?: StoreAdapter }): React.JSX.Element {
  const { client, riderId } = useAuth();
  const { refreshProfile } = useSettings();
  const store = React.useMemo(() => injectedStore ?? createStoreAdapter(), [injectedStore]);
  const api: BillingApi = React.useMemo(() => ({
    getBilling: () => client.getBilling(),
    verifyPurchase: (request) => client.verifyPurchase(request),
  }), [client]);
  const verify = React.useMemo(() => createPurchaseVerifier(store, api), [store, api]);
  const currentVerifier = React.useRef<typeof verify | null>(null);
  React.useLayoutEffect(() => {
    currentVerifier.current = verify;
    return () => { currentVerifier.current = null; };
  }, [verify]);
  const [status, setStatus] = React.useState<BillingStatus | null>(null);
  const [products, setProducts] = React.useState<StoreProduct[]>([]);
  const [connected, setConnected] = React.useState(false);
  const restoreInFlight = React.useRef(false);
  const [busy, setBusy] = React.useState<BillingContextValue['busy']>(null);
  const [message, setMessage] = React.useState<string | null>(null);

  const applyStatus = React.useCallback((next: BillingStatus) => {
    setStatus(next);
    void refreshProfile().catch(() => undefined);
  }, [refreshProfile]);

  const refresh = React.useCallback(async () => {
    try {
      setStatus(await api.getBilling());
    } catch {
      // Offline: the screen keeps the last known plan.
    }
  }, [api]);

  const handlePurchase = React.useCallback(async (purchase: StorePurchase) => {
    const startedDuringRestore = restoreInFlight.current;
    const outcome = await verify(purchase);
    // Restore owns its spinner and final message, even if StoreKit also emits
    // a purchase update for the same receipt before Restore has finished.
    if (currentVerifier.current !== verify) return;
    if (outcome.kind === 'verified') applyStatus(outcome.status);
    if (startedDuringRestore || restoreInFlight.current) return;
    setBusy(null);
    if (outcome.kind === 'verified') {
      setMessage(null);
    } else if (outcome.kind === 'linked_elsewhere') {
      setMessage(linkedElsewhereMessage());
    } else if (outcome.kind === 'failed') {
      setMessage(outcome.message);
    }
  }, [applyStatus, verify]);

  // The listener stays attached across renders; it always calls the latest handler.
  const handlePurchaseRef = React.useRef(handlePurchase);
  React.useEffect(() => { handlePurchaseRef.current = handlePurchase; }, [handlePurchase]);

  React.useEffect(() => {
    let cancelled = false;
    setStatus(null);
    void refresh();
    const removePurchase = store.onPurchase((purchase) => { void handlePurchaseRef.current(purchase); });
    const removeError = store.onError((error) => {
      if (restoreInFlight.current) return;
      setBusy(null);
      if (!error.cancelled) setMessage('We couldn’t confirm your purchase. If it appears in your store subscriptions, use Restore purchases.');
    });
    let connectedToStore = false;
    let lookup = 0;
    const load = async () => {
      const request = ++lookup;
      try {
        const loaded = await store.loadProducts(productIdsFor(store.platform));
        if (!cancelled && lookup === request) setProducts(loaded);
      } catch {
        // An unavailable store can be queried again on the next foreground.
      }
    };
    const foreground = store.platform === 'apple' ? AppState.addEventListener('change', (state) => {
      if (state !== 'active' || !connectedToStore) return;
      // Storefront and introductory eligibility may have changed in Settings.
      setProducts([]);
      void load();
    }) : undefined;
    if (store.platform === 'apple') setProducts([]);
    void store.connect().then((ok) => {
      if (cancelled) return;
      connectedToStore = ok;
      setConnected(ok);
      if (ok) void load();
    });
    return () => {
      cancelled = true;
      removePurchase();
      removeError();
      foreground?.remove();
      void store.disconnect();
    };
  }, [store, riderId, refresh]);

  const subscribe = React.useCallback(async (tier: PaidZoneTier, period: SubscriptionPeriod = 'month') => {
    setMessage(null);
    if (period === 'year' && store.platform !== 'apple') return;
    const productId = (period === 'year' ? APPLE_ANNUAL_PRODUCT_IDS : SUBSCRIPTION_PRODUCT_IDS)[tier];
    setBusy('purchase');
    try {
      let loaded = products;
      let product = loaded.find((candidate) => candidate.id === productId);
      if (!product) {
        loaded = await store.loadProducts(productIdsFor(store.platform));
        setProducts(loaded);
        product = loaded.find((candidate) => candidate.id === productId);
      }
      if (!product) throw new Error('product unavailable');
      if (period === 'year' && !confirmedAnnualProduct(productId,
        Object.fromEntries(loaded.map((candidate) => [candidate.id, candidate.displayPrice])),
        Object.fromEntries(loaded.map((candidate) => [candidate.id, candidate.appleTerms])),
      )) throw new Error('annual product unavailable');
      const current = status ?? await api.getBilling();
      const replacing = store.platform === 'google' ? purchaseToReplace(await store.availablePurchases(), tier) : null;
      await store.purchase(product, {
        appAccountToken: current.appAccountToken,
        replacing,
        upgrade: compareTiers(tier, current.tier) > 0,
      });
      // The result arrives through onPurchase / onError.
    } catch {
      setBusy(null);
      setMessage('The store isn’t available right now. Try again in a moment.');
    }
  }, [api, products, status, store]);

  const restore = React.useCallback(async () => {
    if (restoreInFlight.current) return;
    restoreInFlight.current = true;
    setMessage(null);
    setBusy('restore');
    try {
      const result = await restorePurchases(store, api, verify);
      if (result.status) applyStatus(result.status);
      setMessage(restoreMessage(result));
    } finally {
      restoreInFlight.current = false;
      setBusy(null);
    }
  }, [api, applyStatus, store, verify]);

  const manage = React.useCallback(async () => {
    const active = status?.subscriptions.find((subscription) => subscription.active);
    try {
      await store.manageSubscriptions(active?.productId);
    } catch {
      setMessage(store.platform === 'google'
        ? 'Open Google Play, then Payments & subscriptions, to manage your subscription.'
        : 'Open Settings, tap your name, then Subscriptions, to manage your subscription.');
    }
  }, [status, store]);

  const prices = React.useMemo(() => Object.fromEntries(products.map((product) => [product.id, product.displayPrice])), [products]);
  const appleTerms = React.useMemo(() => Object.fromEntries(products.map((product) => [product.id, product.appleTerms])), [products]);
  const value = React.useMemo<BillingContextValue>(() => ({
    status,
    prices,
    platform: store.platform,
    appleTerms,
    storeAvailable: connected && status?.purchasesEnabled !== false,
    busy,
    message,
    clearMessage: () => setMessage(null),
    subscribe,
    restore,
    manage,
    refresh,
  }), [appleTerms, busy, connected, manage, message, prices, refresh, restore, status, store.platform, subscribe]);

  return <BillingContext.Provider value={value}>{children}</BillingContext.Provider>;
}

export function useBilling(): BillingContextValue {
  const value = React.useContext(BillingContext);
  if (!value) throw new Error('useBilling must be used inside BillingProvider');
  return value;
}
