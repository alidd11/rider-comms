import { Platform } from 'react-native';
import { waitFor } from '@testing-library/react-native';
import * as iap from 'expo-iap';
import { createStoreAdapter } from '../../src/billing/storeAdapter';

const mocked = iap as unknown as Record<string, jest.Mock>;

function setPlatform(os: string) {
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
}

afterEach(() => {
  jest.clearAllMocks();
  setPlatform('ios');
});

describe('store adapter', () => {
  it('syncs the App Store only on explicit iOS restore and handles cancellation', async () => {
    setPlatform('ios');
    const ios = createStoreAdapter();
    await ios.availablePurchases();
    expect(mocked.syncIOS).not.toHaveBeenCalled();
    expect(await ios.syncForRestore?.()).toBe('synced');
    mocked.syncIOS.mockResolvedValueOnce(false);
    await expect(ios.syncForRestore?.()).rejects.toThrow('Purchase sync did not complete');
    mocked.syncIOS.mockRejectedValueOnce(new Error('cancelled'));
    mocked.isUserCancelledError.mockReturnValueOnce(true);
    expect(await ios.syncForRestore?.()).toBe('cancelled');
    setPlatform('android');
    expect(createStoreAdapter().syncForRestore).toBeUndefined();
  });

  it('buys on the App Store with the account token and reads transactions by ID', async () => {
    setPlatform('ios');
    const store = createStoreAdapter();
    expect(store.platform).toBe('apple');
    mocked.initConnection.mockResolvedValueOnce(true);
    expect(await store.connect()).toBe(true);
    mocked.fetchProducts.mockResolvedValueOnce([{ id: 'premium_monthly', displayPrice: '£4.49' }]);
    expect(await store.loadProducts(['premium_monthly'])).toEqual([{ id: 'premium_monthly', displayPrice: '£4.49', offerToken: null }]);
    expect(mocked.fetchProducts).toHaveBeenCalledWith({ skus: ['premium_monthly'], type: 'subs' });

    await store.purchase({ id: 'premium_monthly', displayPrice: '£4.49' }, { appAccountToken: 'acct', replacing: null, upgrade: true });
    expect(mocked.requestPurchase).toHaveBeenCalledWith(expect.objectContaining({
      type: 'subs',
      request: expect.objectContaining({ apple: { sku: 'premium_monthly', appAccountToken: 'acct' } }),
    }));

    const raw = { id: '2000', productId: 'premium_monthly', purchaseToken: 'jws' };
    mocked.getAvailablePurchases.mockResolvedValueOnce([raw]);
    const [owned] = await store.availablePurchases();
    expect(owned).toEqual({ platform: 'apple', productId: 'premium_monthly', transactionId: '2000', purchaseToken: null, raw });
    await store.finish(owned);
    expect(mocked.finishTransaction).toHaveBeenCalledWith({ purchase: raw, isConsumable: false });
    await store.manageSubscriptions('premium_monthly');
    expect(mocked.deepLinkToSubscriptions).toHaveBeenCalledWith({ packageNameAndroid: 'com.ridercomms.app', skuAndroid: 'premium_monthly' });
    await store.disconnect();
    expect(mocked.endConnection).toHaveBeenCalled();
  });

  const freeTrial = {
    type: 'introductory', paymentMode: 'free-trial', price: 0,
    period: { unit: 'week', value: 2 }, periodCount: 1,
  };
  const monthlyProduct = {
    id: 'premium_monthly', platform: 'ios', displayPrice: '£4.49',
    subscriptionGroupIdIOS: 'test-group',
    subscriptionPeriodUnitIOS: 'month', subscriptionPeriodNumberIOS: '1',
    subscriptionOffers: [freeTrial],
  };

  it('checks StoreKit eligibility once for products sharing an introductory offer group', async () => {
    mocked.fetchProducts.mockResolvedValueOnce([
      monthlyProduct, { ...monthlyProduct, id: 'premium_plus_monthly' },
    ]);
    mocked.isEligibleForIntroOfferIOS.mockResolvedValueOnce(true);
    const products = await createStoreAdapter().loadProducts(['premium_monthly', 'premium_plus_monthly']);
    expect(products.map((product) => product.appleTerms)).toEqual([{ groupId: 'test-group', trialDays: 14 }, { groupId: 'test-group', trialDays: 14 }]);
    expect(mocked.isEligibleForIntroOfferIOS).toHaveBeenCalledTimes(1);
    expect(mocked.isEligibleForIntroOfferIOS).toHaveBeenCalledWith('test-group');
  });

  it.each([
    ['promotional', { type: 'promotional' }],
    ['paid', { paymentMode: 'pay-up-front' }],
    ['nonzero price', { price: 1 }],
    ['one week', { period: { unit: 'week', value: 1 } }],
    ['unknown number of periods', { periodCount: undefined }],
  ])('shows regular pricing for a %s offer', async (_name, offer) => {
    mocked.fetchProducts.mockResolvedValueOnce([
      { ...monthlyProduct, subscriptionOffers: [{ ...freeTrial, ...offer }] },
    ]);
    const [product] = await createStoreAdapter().loadProducts(['premium_monthly']);
    expect(product.appleTerms).toEqual({ groupId: 'test-group' });
    expect(mocked.isEligibleForIntroOfferIOS).not.toHaveBeenCalled();
  });

  it('falls back to regular pricing when StoreKit refuses or can’t confirm eligibility', async () => {
    mocked.fetchProducts.mockResolvedValue([monthlyProduct]);
    mocked.isEligibleForIntroOfferIOS.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('offline'));
    const store = createStoreAdapter();
    expect((await store.loadProducts(['premium_monthly']))[0].appleTerms).toEqual({ groupId: 'test-group' });
    expect((await store.loadProducts(['premium_monthly']))[0].appleTerms).toEqual({ groupId: 'test-group' });
    mocked.fetchProducts.mockResolvedValue([]);
  });

  it('accepts one-year terms but does not advertise an annual trial', async () => {
    const annual = { ...monthlyProduct, id: 'premium_annual', displayPrice: '€32.99', subscriptionPeriodUnitIOS: 'year' };
    mocked.fetchProducts.mockResolvedValueOnce([annual, { ...annual, id: 'premium_plus_annual', subscriptionPeriodNumberIOS: '2' }]);
    const [valid, invalid] = await createStoreAdapter().loadProducts(['premium_annual', 'premium_plus_annual']);
    expect(valid).toMatchObject({ displayPrice: '€32.99', appleTerms: { period: 'year', groupId: 'test-group' } });
    expect(valid.appleTerms?.trialDays).toBeUndefined();
    expect(invalid.appleTerms).toBeUndefined();
    expect(mocked.isEligibleForIntroOfferIOS).not.toHaveBeenCalled();
  });

  it('preserves native regular price amounts and currency without parsing localized labels', async () => {
    const annual = { ...monthlyProduct, id: 'premium_annual', subscriptionPeriodUnitIOS: 'year',
      displayPrice: '29,99 €', price: 29.99, currency: 'EUR' };
    mocked.fetchProducts.mockResolvedValueOnce([
      { ...monthlyProduct, displayPrice: '3,99 €', price: 3.99, currency: 'EUR' },
      annual,
    ]);
    mocked.isEligibleForIntroOfferIOS.mockResolvedValueOnce(true);
    const [monthly, yearly] = await createStoreAdapter().loadProducts(['premium_monthly', 'premium_annual']);
    expect(monthly.appleTerms).toEqual({ trialDays: 14, groupId: 'test-group', regularPrice: { amount: 3.99, currency: 'EUR', period: 'month' as const } });
    expect(yearly.appleTerms).toEqual({ period: 'year', groupId: 'test-group', regularPrice: { amount: 29.99, currency: 'EUR', period: 'year' as const } });
  });

  it.each([
    ['missing amount', { price: undefined }],
    ['missing currency', { currency: undefined }],
    ['currency symbol only', { currency: '£' }],
    ['lowercase currency', { currency: 'gbp' }],
    ['zero amount', { price: 0 }],
    ['negative amount', { price: -1 }],
    ['nonfinite amount', { price: NaN }],
    ['string amount', { price: '3.99' }],
    ['commitment terms', { pricingTermsIOS: [{ billingPlanType: 'monthly' }] }],
  ])('omits the regular price comparison metadata for %s', async (_name, override) => {
    mocked.fetchProducts.mockResolvedValueOnce([{ ...monthlyProduct, price: 3.99, currency: 'GBP', ...override }]);
    mocked.isEligibleForIntroOfferIOS.mockResolvedValueOnce(false);
    const [product] = await createStoreAdapter().loadProducts(['premium_monthly']);
    expect(product.appleTerms).toEqual({ groupId: 'test-group' });
    expect(product.displayPrice).toBe('£4.49');
  });

  it.each([
    ['wrong unit', { subscriptionPeriodUnitIOS: 'week' }],
    ['unknown unit', { subscriptionPeriodUnitIOS: undefined }],
    ['multiple months', { subscriptionPeriodNumberIOS: '2' }],
    ['unknown number', { subscriptionPeriodNumberIOS: undefined }],
  ])('does not confirm ordinary recurring pricing for %s', async (_name, override) => {
    mocked.fetchProducts.mockResolvedValueOnce([{ ...monthlyProduct, price: 3.99, currency: 'GBP', ...override }]);
    const [product] = await createStoreAdapter().loadProducts(['premium_monthly']);
    expect(product.appleTerms).toBeUndefined();
    expect(mocked.isEligibleForIntroOfferIOS).not.toHaveBeenCalled();
  });

  it('buys the base plan on Google Play and replaces the current plan when changing', async () => {
    setPlatform('android');
    const store = createStoreAdapter();
    expect(store.platform).toBe('google');
    mocked.fetchProducts.mockResolvedValueOnce([{
      id: 'premium_plus_monthly',
      displayPrice: '£8.99',
      subscriptionOffers: [
        { id: 'trial', displayPrice: '£0', offerTokenAndroid: 'offer-trial', offerTagsAndroid: ['trial'] },
        { id: 'monthly', displayPrice: '£8.99', offerTokenAndroid: 'offer-base', offerTagsAndroid: [] },
      ],
    }]);
    const [product] = await store.loadProducts(['premium_plus_monthly']);
    expect(product.offerToken).toBe('offer-base');
    const current = { platform: 'google' as const, productId: 'premium_monthly', transactionId: null, purchaseToken: 'old', raw: {} };
    await store.purchase(product, { appAccountToken: 'acct', replacing: current, upgrade: true });
    expect(mocked.requestPurchase.mock.calls[0][0].request.google).toEqual({
      skus: ['premium_plus_monthly'],
      obfuscatedAccountId: 'acct',
      subscriptionOffers: [{ sku: 'premium_plus_monthly', offerToken: 'offer-base' }],
      purchaseToken: 'old',
      subscriptionProductReplacementParams: { oldProductId: 'premium_monthly', replacementMode: 'with-time-proration' },
    });
    await store.purchase({ id: 'premium_monthly', displayPrice: '£4.49' }, { appAccountToken: 'acct', replacing: { ...current, productId: 'premium_plus_monthly' }, upgrade: false });
    expect(mocked.requestPurchase.mock.calls[1][0].request.google.subscriptionProductReplacementParams.replacementMode).toBe('deferred');
    expect(mocked.requestPurchase.mock.calls[1][0].request.google.subscriptionOffers).toEqual([]);

    mocked.getAvailablePurchases.mockResolvedValueOnce([{ id: 'GPA.1', productId: 'premium_monthly', purchaseToken: 'tok' }]);
    expect((await store.availablePurchases())[0]).toMatchObject({ platform: 'google', transactionId: null, purchaseToken: 'tok' });
  });

  it('passes purchases and errors to listeners, and survives a failed connection', async () => {
    setPlatform('ios');
    const store = createStoreAdapter();
    const remove = jest.fn();
    mocked.purchaseUpdatedListener.mockImplementationOnce((listener: (p: unknown) => void) => { listener({ id: '1', productId: 'premium_monthly' }); return { remove }; });
    const purchases: unknown[] = [];
    store.onPurchase((purchase) => purchases.push(purchase))();
    expect(purchases).toHaveLength(1);
    expect(remove).toHaveBeenCalled();

    mocked.isUserCancelledError.mockReturnValueOnce(true);
    mocked.purchaseErrorListener.mockImplementationOnce((listener: (e: unknown) => void) => { listener({ message: 'cancelled' }); return { remove }; });
    const errors: unknown[] = [];
    store.onError((error) => errors.push(error))();
    expect(errors).toEqual([{ cancelled: true, message: 'cancelled' }]);

    mocked.initConnection.mockRejectedValueOnce(new Error('no store'));
    expect(await store.connect()).toBe(false);
    mocked.fetchProducts.mockResolvedValueOnce(null);
    expect(await store.loadProducts([])).toEqual([]);
    mocked.getAvailablePurchases.mockResolvedValueOnce(null);
    expect(await store.availablePurchases()).toEqual([]);
  });

  it('settles an old native connect and disconnect before starting a replacement connection', async () => {
    setPlatform('ios');
    const first = createStoreAdapter();
    const replacement = createStoreAdapter();
    let finishConnect!: (connected: boolean) => void;
    let finishDisconnect!: (disconnected: boolean) => void;
    mocked.initConnection.mockImplementationOnce(() => new Promise<boolean>(resolve => { finishConnect = resolve; }));
    mocked.endConnection.mockImplementationOnce(() => new Promise<boolean>(resolve => { finishDisconnect = resolve; }));
    const firstConnect = first.connect();
    await waitFor(() => expect(mocked.initConnection).toHaveBeenCalledTimes(1));

    const firstDisconnect = first.disconnect();
    const nextConnect = replacement.connect();
    await Promise.resolve();
    expect(mocked.endConnection).not.toHaveBeenCalled();
    expect(mocked.initConnection).toHaveBeenCalledTimes(1);

    finishConnect(true);
    expect(await firstConnect).toBe(true);
    await waitFor(() => expect(mocked.endConnection).toHaveBeenCalledTimes(1));
    expect(mocked.initConnection).toHaveBeenCalledTimes(1);
    mocked.initConnection.mockResolvedValueOnce(true);
    finishDisconnect(true);
    await firstDisconnect;
    expect(await nextConnect).toBe(true);
    expect(mocked.initConnection).toHaveBeenCalledTimes(2);
    await replacement.disconnect();
  });

  it('does nothing on platforms without a store', async () => {
    setPlatform('web');
    const store = createStoreAdapter();
    expect(store.platform).toBeNull();
    expect(await store.connect()).toBe(false);
    await store.disconnect();
    expect(mocked.endConnection).not.toHaveBeenCalled();
  });
});
