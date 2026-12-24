import { Platform } from 'react-native';
import {
  deepLinkToSubscriptions,
  endConnection,
  fetchProducts,
  finishTransaction,
  getAvailablePurchases,
  initConnection,
  isEligibleForIntroOfferIOS,
  isUserCancelledError,
  purchaseErrorListener,
  purchaseUpdatedListener,
  requestPurchase,
  syncIOS,
} from 'expo-iap';
import type { Purchase, ProductSubscription } from 'expo-iap';
import type { StoreAdapter, StoreProduct, StorePurchase } from './subscriptionFlow';

const ANDROID_PACKAGE = 'com.ridercomms.app';

function toStorePurchase(purchase: Purchase): StorePurchase {
  const platform = Platform.OS === 'ios' ? 'apple' : 'google';
  return {
    platform,
    productId: purchase.productId,
    // StoreKit's transaction ID is the purchase's id; Google's is the token.
    transactionId: platform === 'apple' ? purchase.id : null,
    purchaseToken: platform === 'google' ? purchase.purchaseToken ?? null : null,
    raw: purchase,
  };
}

function toStoreProduct(product: ProductSubscription): StoreProduct {
  const offers = product.subscriptionOffers ?? [];
  // The base plan (no offer ID tag) is the plain monthly price.
  const base = offers.find((offer) => offer.offerTokenAndroid && !(offer.offerTagsAndroid ?? []).length) ?? offers.find((offer) => offer.offerTokenAndroid);
  return { id: product.id, displayPrice: product.displayPrice, offerToken: base?.offerTokenAndroid ?? null };
}

async function appleTerms(
  product: ProductSubscription,
  eligibility: Map<string, Promise<boolean>>,
): Promise<StoreProduct['appleTerms']> {
  if (product.platform !== 'ios' || (product.subscriptionPeriodUnitIOS !== 'month' && product.subscriptionPeriodUnitIOS !== 'year')
      || product.subscriptionPeriodNumberIOS !== '1' || !product.displayPrice.trim()) return undefined;

  const groupId = product.subscriptionGroupIdIOS?.trim();
  const unit = product.subscriptionPeriodUnitIOS;
  const confirmed: StoreProduct['appleTerms'] = unit === 'year' ? { period: unit, groupId } : groupId ? { groupId } : {};
  const trial = product.subscriptionOffers?.find((offer) => {
    const period = offer.period;
    const count = offer.periodCount ?? offer.numberOfPeriodsIOS ?? 0;
    if (offer.type !== 'introductory' || offer.paymentMode !== 'free-trial' || offer.price !== 0
        || !period || count !== 1) return false;
    return (period.unit === 'week' && period.value === 2) || (period.unit === 'day' && period.value === 14);
  });
  if (!groupId || !trial || unit === 'year') return confirmed;

  let result = eligibility.get(groupId);
  if (!result) {
    result = isEligibleForIntroOfferIOS(groupId).catch(() => false);
    eligibility.set(groupId, result);
  }
  return await result === true ? { ...confirmed, trialDays: 14 } : confirmed;
}

/** App Store / Google Play through expo-iap. Null on platforms without a store. */
export function createStoreAdapter(): StoreAdapter {
  const platform = Platform.OS === 'ios' ? 'apple' : Platform.OS === 'android' ? 'google' : null;
  return {
    platform,
    async connect() {
      if (!platform) return false;
      try {
        return await initConnection();
      } catch {
        return false;
      }
    },
    async disconnect() {
      if (platform) await endConnection().catch(() => undefined);
    },
    async loadProducts(productIds) {
      const products = await fetchProducts({ skus: productIds, type: 'subs' });
      const subscriptions = (products ?? []) as ProductSubscription[];
      if (platform !== 'apple') return subscriptions.map(toStoreProduct);
      const eligibility = new Map<string, Promise<boolean>>();
      return Promise.all(subscriptions.map(async (product) => {
        const terms = await appleTerms(product, eligibility);
        return { ...toStoreProduct(product), ...(terms && { appleTerms: terms }) };
      }));
    },
    async purchase(product, { appAccountToken, replacing, upgrade }) {
      await requestPurchase({
        type: 'subs',
        request: {
          apple: { sku: product.id, appAccountToken },
          google: {
            skus: [product.id],
            obfuscatedAccountId: appAccountToken,
            subscriptionOffers: product.offerToken ? [{ sku: product.id, offerToken: product.offerToken }] : [],
            // Upgrades start now with the unused time credited; downgrades
            // start when the current period ends.
            ...(replacing?.purchaseToken
              ? {
                purchaseToken: replacing.purchaseToken,
                subscriptionProductReplacementParams: {
                  oldProductId: replacing.productId,
                  replacementMode: upgrade ? 'with-time-proration' : 'deferred',
                },
              }
              : {}),
          },
        },
      });
    },
    ...(platform === 'apple' && {
      async syncForRestore() {
        try {
          if (!await syncIOS()) throw new Error('Purchase sync did not complete');
          return 'synced' as const;
        } catch (error) {
          if (isUserCancelledError(error)) return 'cancelled' as const;
          throw error;
        }
      },
    }),
    async availablePurchases() {
      const purchases = await getAvailablePurchases({ onlyIncludeActiveItemsIOS: true });
      return (purchases ?? []).map(toStorePurchase);
    },
    async finish(purchase) {
      await finishTransaction({ purchase: purchase.raw as Purchase, isConsumable: false });
    },
    async manageSubscriptions(productId) {
      await deepLinkToSubscriptions({ packageNameAndroid: ANDROID_PACKAGE, skuAndroid: productId ?? null });
    },
    onPurchase(listener) {
      const subscription = purchaseUpdatedListener((purchase) => listener(toStorePurchase(purchase)));
      return () => subscription.remove();
    },
    onError(listener) {
      const subscription = purchaseErrorListener((error) => listener({ cancelled: isUserCancelledError(error), message: error.message }));
      return () => subscription.remove();
    },
  };
}
