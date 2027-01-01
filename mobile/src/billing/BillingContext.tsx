import * as React from 'react';
import { AppState } from 'react-native';
import type { PaidZoneTier, SubscriptionPeriod } from '@rider-comms/shared';
import { APPLE_ANNUAL_PRODUCT_IDS, SUBSCRIPTION_PRODUCT_IDS, compareTiers } from '@rider-comms/shared';
import { useAuth } from '../auth/AuthContext';
import { useSettings } from '../settings/SettingsContext';
import type { NativeBillingStatus } from '../api/client';
import { createStoreAdapter } from './storeAdapter';
import {
  linkedElsewhereMessage,
  canStartStorePurchase,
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
  status: NativeBillingStatus | null;
  /** Localised prices by product ID, once the store has answered. */
  prices: Record<string, string>;
  platform: StoreAdapter['platform'];
  appleTerms: Record<string, StoreProduct['appleTerms']>;
  storeAvailable: boolean;
  refreshingProducts: boolean;
  purchaseCheckFailed: boolean;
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
  const session = React.useMemo(() => ({ client, riderId }), [client, riderId]);
  const api: BillingApi = React.useMemo(() => ({
    getBilling: () => session.client.getBilling(),
    verifyPurchase: (request) => session.client.verifyPurchase(request),
  }), [session]);
  const verify = React.useMemo(() => createPurchaseVerifier(store, api), [store, api]);
  const currentVerifier = React.useRef<typeof verify | null>(null);
  React.useLayoutEffect(() => {
    currentVerifier.current = verify;
    return () => { currentVerifier.current = null; };
  }, [verify]);
  const statusRevision = React.useRef(0);
  const lookupRevision = React.useRef(0);
  const lastVerifiedStatus = React.useRef<NativeBillingStatus | null>(null);
  const [status, setStatus] = React.useState<NativeBillingStatus | null>(null);
  const [products, setProducts] = React.useState<StoreProduct[]>([]);
  const [refreshingProducts, setRefreshingProducts] = React.useState(false);
  const catalogRefresh = React.useRef({ revision: 0, pending: false });
  const [connected, setConnected] = React.useState(false);
  const restoreInFlight = React.useRef(false);
  const startingPurchase = React.useRef<object | null>(null);
  const [busy, setBusy] = React.useState<BillingContextValue['busy']>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const [purchaseCheckFailed, setPurchaseCheckFailed] = React.useState(false);
  const purchaseCheckFailedRef = React.useRef(false);
  const markPurchaseCheckFailed = React.useCallback((failed: boolean) => {
    purchaseCheckFailedRef.current = failed;
    setPurchaseCheckFailed(failed);
  }, []);

  const applyStatus = React.useCallback((next: NativeBillingStatus) => {
    statusRevision.current += 1;
    lastVerifiedStatus.current = next;
    setStatus(next);
    if (canStartStorePurchase(next, store.platform)) markPurchaseCheckFailed(false);
    void refreshProfile().catch(() => undefined);
  }, [markPurchaseCheckFailed, refreshProfile, store.platform]);

  const refresh = React.useCallback(async () => {
    const revision = ++statusRevision.current;
    lookupRevision.current += 1;
    try {
      const next = await api.getBilling();
      if (currentVerifier.current === verify && statusRevision.current === revision) {
        setStatus(next);
        if (canStartStorePurchase(next, store.platform)) markPurchaseCheckFailed(false);
      }
    } catch {
      // Offline: preserve the known plan and any checkout block.
    }
  }, [api, markPurchaseCheckFailed, store.platform, verify]);

  const handlePurchase = React.useCallback(async (purchase: StorePurchase) => {
    const startedDuringRestore = restoreInFlight.current;
    const revision = statusRevision.current;
    const outcome = await verify(purchase);
    // Restore owns its spinner and final message, even if StoreKit also emits
    // a purchase update for the same receipt before Restore has finished.
    if (currentVerifier.current !== verify) return;
    if (outcome.kind === 'verified') {
      if (revision === statusRevision.current) applyStatus(outcome.status);
      else { void refresh(); void refreshProfile().catch(() => undefined); }
    }
    if (startedDuringRestore || restoreInFlight.current) return;
    setBusy(null);
    if (outcome.kind === 'verified') {
      setMessage(null);
    } else if (outcome.kind === 'linked_elsewhere') {
      setMessage(linkedElsewhereMessage());
    } else if (outcome.kind === 'failed') {
      setMessage(outcome.message);
    }
  }, [applyStatus, refresh, refreshProfile, verify]);

  // StoreKit delivery belongs to the mounted native store, not to a
  // replacement Rider API client. Keep the native listener and connection
  // intact while the account-scoped verification handler is refreshed.
  const handlePurchaseRef = React.useRef(handlePurchase);
  const refreshRef = React.useRef(refresh);
  React.useLayoutEffect(() => {
    handlePurchaseRef.current = handlePurchase;
    refreshRef.current = refresh;
  }, [handlePurchase, refresh]);

  React.useLayoutEffect(() => {
    // Every authenticated client change retires the previous account's
    // billing state and in-flight UI actions, independently of StoreKit.
    setStatus(null);
    lastVerifiedStatus.current = null;
    setBusy(null);
    setMessage(null);
    restoreInFlight.current = false;
    startingPurchase.current = null;
    markPurchaseCheckFailed(false);
    void refresh();
  }, [markPurchaseCheckFailed, riderId, refresh]);

  React.useEffect(() => {
    let cancelled = false;
    setConnected(false);
    const removePurchase = store.onPurchase((purchase) => {
      if (!cancelled) void handlePurchaseRef.current(purchase);
    });
    const removeError = store.onError((error) => {
      if (cancelled || restoreInFlight.current) return;
      setBusy(null);
      if (!error.cancelled) setMessage('We couldn’t confirm your purchase. If it appears in your store subscriptions, use Restore purchases.');
    });
    let connectedToStore = false;
    let lookup = 0;
    const load = async (refreshing = false) => {
      const request = ++lookup;
      if (refreshing) {
        catalogRefresh.current = { revision: catalogRefresh.current.revision + 1, pending: true };
        setRefreshingProducts(true);
      }
      try {
        const loaded = await store.loadProducts(productIdsFor(store.platform));
        if (!cancelled && lookup === request) setProducts(loaded);
      } catch {
        // A failed storefront refresh no longer confirms the previous prices.
        // An unavailable store can be queried again on the next foreground.
        if (refreshing && !cancelled && lookup === request) setProducts([]);
      } finally {
        if (refreshing && !cancelled && lookup === request) {
          catalogRefresh.current.pending = false;
          setRefreshingProducts(false);
        }
      }
    };
    const foreground = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || !connectedToStore) return;
      void refreshRef.current();
      if (store.platform !== 'apple') return;
      // Keep the cards in place while checking whether the storefront or
      // introductory eligibility changed. Don't launch with that old quote.
      void load(true);
    });
    if (store.platform === 'apple') setProducts([]);
    catalogRefresh.current = { revision: catalogRefresh.current.revision + 1, pending: false };
    setRefreshingProducts(false);
    void store.connect().then((ok) => {
      if (cancelled) return;
      connectedToStore = ok;
      setConnected(ok);
      if (ok) void load();
    });
    return () => {
      cancelled = true;
      statusRevision.current += 1;
      removePurchase();
      removeError();
      foreground?.remove();
      startingPurchase.current = null;
      void store.disconnect();
    };
  }, [store]);

  const subscribe = React.useCallback(async (tier: PaidZoneTier, period: SubscriptionPeriod = 'month') => {
    if (startingPurchase.current || restoreInFlight.current || busy !== null) return;
    if (purchaseCheckFailedRef.current || catalogRefresh.current.pending || !connected || (period === 'year' && store.platform !== 'apple')) return;
    const attempt = {};
    const catalogRevision = catalogRefresh.current.revision;
    startingPurchase.current = attempt;
    setMessage(null);
    const productId = (period === 'year' ? APPLE_ANNUAL_PRODUCT_IDS : SUBSCRIPTION_PRODUCT_IDS)[tier];
    setBusy('purchase');
    let step: 'quote' | 'verification' | 'checkout' = 'quote';
    let verificationRevision: number | undefined;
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
      const replacing = store.platform === 'google' ? purchaseToReplace(await store.availablePurchases(), tier) : null;
      // The cached status can be stale if server credentials changed while
      // the Plans page was open. Check again directly before opening the store.
      step = 'verification';
      verificationRevision = ++statusRevision.current;
      lookupRevision.current += 1;
      const current = await api.getBilling();
      if (currentVerifier.current !== verify) return;
      if (statusRevision.current !== verificationRevision || catalogRevision !== catalogRefresh.current.revision) {
        step = 'quote';
        throw new Error('Purchase readiness or storefront changed');
      }
      setStatus(current);
      if (!canStartStorePurchase(current, store.platform)) throw new Error('Store verification unavailable');
      step = 'checkout';
      await store.purchase(product, {
        appAccountToken: current.appAccountToken,
        replacing,
        upgrade: compareTiers(tier, current.tier) > 0,
      });
      // The result arrives through onPurchase / onError.
    } catch {
      if (currentVerifier.current !== verify) return;
      setBusy(null);
      if (step === 'verification') {
        if (statusRevision.current === verificationRevision) markPurchaseCheckFailed(true);
      } else if (step === 'quote') {
        setMessage('We couldn’t confirm this price. Check the plan and try again.');
      } else {
        setMessage(store.platform === 'apple'
          ? 'We couldn’t open App Store checkout. You can try again or check your subscriptions.'
          : 'We couldn’t open Google Play checkout. You can try again or check your subscriptions.');
      }
    } finally {
      if (startingPurchase.current === attempt) startingPurchase.current = null;
    }
  }, [api, busy, connected, markPurchaseCheckFailed, products, store, verify]);

  const restore = React.useCallback(async () => {
    if (restoreInFlight.current || startingPurchase.current || busy !== null) return;
    restoreInFlight.current = true;
    setMessage(null);
    setBusy('restore');
    const revision = lookupRevision.current;
    const receiptRevision = statusRevision.current;
    try {
      const result = await restorePurchases(store, api, verify);
      if (currentVerifier.current !== verify) return;
      if (result.status) {
        if (revision === lookupRevision.current && (receiptRevision === statusRevision.current || lastVerifiedStatus.current === result.status)) applyStatus(result.status);
        else {
          void refresh();
          void refreshProfile().catch(() => undefined);
          // A stale receipt must not announce a plan that is no longer current.
          return;
        }
      }
      setMessage(restoreMessage(result));
    } finally {
      if (currentVerifier.current === verify) {
        restoreInFlight.current = false;
        setBusy(null);
      }
    }
  }, [api, applyStatus, busy, refresh, refreshProfile, store, verify]);

  const manage = React.useCallback(async () => {
    const active = status?.subscriptions
      .filter(subscription => subscription.active && subscription.platform === store.platform && subscription.tier === status.tier)
      .sort((a, b) => b.expiresAt - a.expiresAt)[0];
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
    storeAvailable: connected && canStartStorePurchase(status, store.platform),
    refreshingProducts,
    purchaseCheckFailed,
    busy,
    message,
    clearMessage: () => setMessage(null),
    subscribe,
    restore,
    manage,
    refresh,
  }), [appleTerms, busy, connected, manage, message, prices, purchaseCheckFailed, refresh, refreshingProducts, restore, status, store.platform, subscribe]);

  return <BillingContext.Provider value={value}>{children}</BillingContext.Provider>;
}

export function useBilling(): BillingContextValue {
  const value = React.useContext(BillingContext);
  if (!value) throw new Error('useBilling must be used inside BillingProvider');
  return value;
}
