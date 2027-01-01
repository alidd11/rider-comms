import * as React from 'react';
import { AppState, Dimensions, Linking, Platform, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import type { NativeBillingStatus } from '../../src/api/client';
import { BillingProvider, useBilling } from '../../src/billing/BillingContext';
import type { StoreAdapter, StoreError, StoreProduct, StorePurchase } from '../../src/billing/subscriptionFlow';
import { BillingScreen } from '../../src/screens/BillingScreen';
import { LEGAL_LINKS } from '../../src/legalLinks';

let mockBottomInset = 0;
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: mockBottomInset, left: 0, right: 0 }),
}));

const mockRefreshProfile = jest.fn(async () => undefined);
jest.mock('../../src/settings/SettingsContext', () => ({
  useSettings: () => ({ zoneTier: 'free', refreshProfile: mockRefreshProfile }),
}));

const LEGACY: NativeBillingStatus = { tier: 'free', expiresAt: null, appAccountToken: 'acct-token', subscriptions: [], purchasesEnabled: true };
const FREE: NativeBillingStatus = { ...LEGACY, purchasesEnabledByPlatform: { apple: true, google: true } };
const PREMIUM: NativeBillingStatus = {
  ...FREE,
  tier: 'premium',
  expiresAt: Date.UTC(2026, 10, 7),
  subscriptions: [{ platform: 'apple', productId: 'premium_monthly', tier: 'premium', expiresAt: Date.UTC(2026, 10, 7), active: true, willRenew: true }],
};

let mockClient: { getBilling: jest.Mock; verifyPurchase: jest.Mock };
let mockRiderId = 'me';
jest.mock('../../src/auth/AuthContext', () => ({
  useAuth: () => ({ riderId: mockRiderId, client: mockClient }),
}));

function fakeStore(overrides: Partial<StoreAdapter> = {}) {
  let purchaseListener: ((purchase: StorePurchase) => void) | null = null;
  let errorListener: ((error: StoreError) => void) | null = null;
  const store: StoreAdapter = {
    platform: 'apple',
    connect: jest.fn(async () => true),
    disconnect: jest.fn(async () => undefined),
    loadProducts: jest.fn(async () => [
      { id: 'premium_monthly', displayPrice: '£4.49', appleTerms: {} },
      { id: 'premium_plus_monthly', displayPrice: '£8.99', appleTerms: {} },
    ]),
    purchase: jest.fn(async () => undefined),
    availablePurchases: jest.fn(async () => []),
    finish: jest.fn(async () => undefined),
    manageSubscriptions: jest.fn(async () => undefined),
    onPurchase: (listener) => { purchaseListener = listener; return () => { purchaseListener = null; }; },
    onError: (listener) => { errorListener = listener; return () => { errorListener = null; }; },
    ...overrides,
  };
  return {
    store,
    deliver: (purchase: StorePurchase) => purchaseListener?.(purchase),
    fail: (error: StoreError) => errorListener?.(error),
  };
}

async function renderScreen(store: StoreAdapter, goBack: () => void = jest.fn()) {
  return await render(
    <BillingProvider store={store}>
      <BillingScreen navigation={{ goBack }} />
    </BillingProvider>,
  );
}

beforeEach(() => {
  mockRiderId = 'me';
  mockBottomInset = 0;
  mockRefreshProfile.mockClear();
  mockClient = { getBilling: jest.fn(async () => FREE), verifyPurchase: jest.fn(async () => PREMIUM) };
});

describe('BillingScreen', () => {
  it('shows every plan with the store’s prices, the subscription terms and legal links', async () => {
    const { store } = fakeStore();
    await renderScreen(store);
    expect(screen.getByTestId('billing-screen-title')).toHaveTextContent('Store');
    expect(await screen.findByText('£4.49 / month')).toBeTruthy();
    expect(screen.getByText('£8.99 / month')).toBeTruthy();
    expect(screen.getByText('Up to 6 mi of Nearby Voice')).toBeTruthy();
    expect(screen.getByText('Up to 20 mi of Nearby Voice')).toBeTruthy();
    expect(screen.getByText('Current')).toBeTruthy();
    expect(screen.getByText(/renews automatically at the same price each month/)).toBeTruthy();
    expect(screen.getByText('Restore purchases')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Manage subscription' })).toBeNull();
    const free = within(screen.getByTestId('billing-plan-free'));
    expect(free.queryByRole('button')).toBeNull();
    expect(free.getByLabelText('Current plan')).toHaveTextContent('Current');
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await fireEvent.press(screen.getByText('Terms of Use'));
    await fireEvent.press(screen.getByText('Privacy Policy'));
    expect(open).toHaveBeenCalledWith(LEGAL_LINKS.terms);
    expect(open).toHaveBeenCalledWith(LEGAL_LINKS.privacy);
  });

  it('compares hosting frequency and ride size inside every card', async () => {
    const { store } = fakeStore();
    await renderScreen(store);
    await screen.findByText('£4.49 / month');
    const cards = screen.getAllByTestId(/^billing-plan-/);
    expect(cards.map((card) => card.props.testID)).toEqual([
      'billing-plan-free', 'billing-plan-premium', 'billing-plan-premium_plus',
    ]);
    for (const [index, name] of ['Free', 'Premium', 'Premium+'].entries()) {
      const card = within(cards[index]!);
      expect(card.getByRole('header', { name })).toBeTruthy();
      expect(card.getByText(/^Up to .* mi of Nearby Voice$/)).toBeTruthy();
      for (const benefit of ['Up to 20 riders per ride, including the host', ['Host 2 group rides per month', 'Check hosting allowance on Host a ride', 'Unlimited group ride hosting'][index]!]) {
        expect(card.getByText(benefit, { exact: true })).toBeTruthy();
      }
    }
    expect(screen.getByTestId('billing-common-benefits')).toHaveTextContent(/navigation and road alerts.*without using a hosting slot/);
    expect(screen.queryByText('Host 10 group rides per month')).toBeNull();
    expect(screen.getByTestId('billing-common-benefits')).toHaveTextContent(/Check your current hosting allowance on Host a ride/);
  });

  it('keeps the compact iOS Plans page still when it fits and scrollable for overflow', async () => {
    const { store } = fakeStore();
    await renderScreen(store);
    await screen.findByText('£4.49 / month');
    const scroll = screen.getByTestId('billing-scroll');
    expect(scroll.props.alwaysBounceVertical).toBe(false);
    expect(scroll.props.scrollEnabled).toBe(false);
    expect(screen.queryByText('Ride together. Talk farther.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Restore purchases' })).toBeEnabled();
    expect(screen.getByRole('link', { name: 'Terms of Use' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Privacy Policy' })).toBeTruthy();
    expect(screen.getByText(/cancel at least 24 hours/)).toBeTruthy();
  });

  it('uses real annual prices and permits monthly-to-annual changes at the same tier', async () => {
    mockClient.getBilling.mockResolvedValue(PREMIUM);
    const { store, fail } = fakeStore({
      loadProducts: jest.fn(async () => [
        { id: 'premium_monthly', displayPrice: '£3.99', appleTerms: { groupId: 'main' } },
        { id: 'premium_plus_monthly', displayPrice: '£4.99', appleTerms: { groupId: 'main' } },
        { id: 'premium_annual', displayPrice: '£29.99', appleTerms: { period: 'year' as const, groupId: 'main' } },
        { id: 'premium_plus_annual', displayPrice: '£39.99', appleTerms: { period: 'year' as const, groupId: 'other' } },
      ]),
    });
    await renderScreen(store);
    const annual = await screen.findByRole('button', { name: 'Annual' });
    expect(screen.getByRole('button', { name: 'Monthly', selected: true })).toBeTruthy();
    expect(screen.queryByText('£29.99 / year')).toBeNull();
    expect(within(screen.getByTestId('billing-plan-premium')).getByText('Check hosting allowance on Host a ride')).toBeTruthy();
    expect(store.purchase).not.toHaveBeenCalled();
    await fireEvent.press(annual);
    expect(screen.getByRole('button', { name: 'Annual', selected: true })).toBeTruthy();
    expect(store.purchase).not.toHaveBeenCalled();
    const change = await screen.findByRole('button', { name: 'Change billing period to Premium Annual, £29.99 / year' });
    expect(within(screen.getByTestId('billing-plan-premium')).getByText('Check hosting allowance on Host a ride')).toBeTruthy();
    expect(screen.queryByText('Host 10 group rides per month')).toBeNull();
    expect(screen.queryByText('£39.99 / year')).toBeNull();
    const active = within(screen.getByTestId('billing-current-plan-summary'));
    expect(active.getByRole('header', { name: 'Premium · Monthly' })).toBeTruthy();
    expect(active.getByText(/Renews /)).toBeTruthy();
    expect(active.queryByRole('button')).toBeNull();
    expect(screen.queryByText(/£3.99 \/ month|£4.99 \/ month/)).toBeNull();
    expect(screen.queryByText('Current')).toBeNull();
    expect(screen.queryByTestId('billing-plan-free')).toBeNull();
    expect(screen.getAllByTestId(/^billing-plan-/).map(card => card.props.testID)).toEqual(['billing-plan-premium']);
    await fireEvent.press(change);
    await waitFor(() => expect(store.purchase).toHaveBeenCalledWith(expect.objectContaining({ id: 'premium_annual' }), expect.objectContaining({ replacing: null, upgrade: false })));
    await act(async () => { fail({ cancelled: true, message: 'Cancelled' }); });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Change billing period to Premium Annual, £29.99 / year' })).toBeEnabled();
  });

  it('shows conservative annual savings only for store-confirmed regular prices', async () => {
    mockClient.getBilling.mockResolvedValue(PREMIUM);
    const { store } = fakeStore({
      loadProducts: jest.fn(async () => [
        { id: 'premium_monthly', displayPrice: '£3.99', appleTerms: { groupId: 'main', regularPrice: { amount: 3.99, currency: 'GBP', period: 'month' as const } } },
        { id: 'premium_plus_monthly', displayPrice: '£4.99', appleTerms: { groupId: 'main', regularPrice: { amount: 4.99, currency: 'GBP', period: 'month' as const } } },
        { id: 'premium_annual', displayPrice: '£29.99', appleTerms: { period: 'year' as const, groupId: 'main', regularPrice: { amount: 29.99, currency: 'GBP', period: 'year' as const } } },
        { id: 'premium_plus_annual', displayPrice: '£39.99', appleTerms: { period: 'year' as const, groupId: 'main', regularPrice: { amount: 39.99, currency: 'GBP', period: 'year' as const } } },
      ]),
    });
    await renderScreen(store);
    const annual = await screen.findByRole('button', { name: 'Annual' });
    const current = within(screen.getByTestId('billing-plan-premium'));
    expect(current.getByLabelText('Current plan')).toHaveTextContent('Current');
    expect(current.queryByRole('button')).toBeNull();
    expect(screen.queryByText(/less than 12 regular monthly payments/)).toBeNull();
    await fireEvent.press(annual);
    expect(within(screen.getByTestId('billing-current-plan-summary')).getByText('Premium · Monthly')).toBeTruthy();
    expect(screen.getByTestId('billing-saving-premium')).toHaveTextContent('37% less than 12 regular monthly payments');
    expect(screen.getByTestId('billing-saving-premium_plus')).toHaveTextContent('33% less than 12 regular monthly payments');
    expect(screen.getByText('£29.99 / year')).toBeTruthy();
    expect(screen.getByText('£39.99 / year')).toBeTruthy();
    expect(store.purchase).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', undefined],
    ['other currency', { amount: 29.99, currency: 'EUR', period: 'year' }],
    ['equal annual price', { amount: 48, currency: 'GBP', period: 'year' }],
    ['higher annual price', { amount: 49, currency: 'GBP', period: 'year' }],
    ['zero', { amount: 0, currency: 'GBP', period: 'year' }],
    ['negative', { amount: -30, currency: 'GBP', period: 'year' }],
    ['wrong recurring period', { amount: 29.99, currency: 'GBP', period: 'month' }],
    ['nonfinite', { amount: Infinity, currency: 'GBP', period: 'year' }],
  ] as const)('does not invent a comparison for %s regular price metadata', async (_name, regularPrice) => {
    const { store } = fakeStore({
      loadProducts: jest.fn(async () => [
        { id: 'premium_monthly', displayPrice: '£4.00', appleTerms: { groupId: 'main', regularPrice: { amount: 4, currency: 'GBP', period: 'month' as const } } },
        { id: 'premium_plus_monthly', displayPrice: '£5.00', appleTerms: { groupId: 'main' } },
        { id: 'premium_annual', displayPrice: '£29.99', appleTerms: { period: 'year' as const, groupId: 'main', regularPrice } },
      ]),
    });
    await renderScreen(store);
    await fireEvent.press(await screen.findByRole('button', { name: 'Annual' }));
    expect(screen.getByText('£29.99 / year')).toBeTruthy();
    expect(screen.queryByText(/less than 12 regular monthly payments/)).toBeNull();
    expect(store.purchase).not.toHaveBeenCalled();
  });

  it('omits an annual offer with a mismatched subscription group despite valid numeric prices', async () => {
    const { store } = fakeStore({
      loadProducts: jest.fn(async () => [
        { id: 'premium_monthly', displayPrice: '£3.99', appleTerms: { groupId: 'main', regularPrice: { amount: 3.99, currency: 'GBP', period: 'month' as const } } },
        { id: 'premium_plus_monthly', displayPrice: '£4.99', appleTerms: { groupId: 'main', regularPrice: { amount: 4.99, currency: 'GBP', period: 'month' as const } } },
        { id: 'premium_annual', displayPrice: '£29.99', appleTerms: { period: 'year' as const, groupId: 'other', regularPrice: { amount: 29.99, currency: 'GBP', period: 'year' as const } } },
        { id: 'premium_plus_annual', displayPrice: '£39.99', appleTerms: { period: 'year' as const, groupId: 'main', regularPrice: { amount: 39.99, currency: 'GBP', period: 'year' as const } } },
      ]),
    });
    await renderScreen(store);
    await fireEvent.press(await screen.findByRole('button', { name: 'Annual' }));
    expect(screen.queryByTestId('billing-plan-premium')).toBeNull();
    expect(screen.queryByTestId('billing-saving-premium')).toBeNull();
    expect(screen.getByTestId('billing-saving-premium_plus')).toHaveTextContent('33% less than 12 regular monthly payments');
    expect(store.purchase).not.toHaveBeenCalled();
  });

  it('defaults to the verified annual plan and identifies it separately when comparing monthly offers', async () => {
    mockClient.getBilling.mockResolvedValue({
      ...PREMIUM,
      subscriptions: [{ ...PREMIUM.subscriptions[0]!, productId: 'premium_annual', willRenew: false }],
    });
    const { store } = fakeStore({
      loadProducts: jest.fn(async () => [
        { id: 'premium_monthly', displayPrice: '£3.99', appleTerms: { groupId: 'main' } },
        { id: 'premium_plus_monthly', displayPrice: '£4.99', appleTerms: { groupId: 'main' } },
        { id: 'premium_annual', displayPrice: '£29.99', appleTerms: { period: 'year' as const, groupId: 'main' } },
      ]),
    });
    await renderScreen(store);
    expect(await screen.findByRole('button', { name: 'Annual', selected: true })).toBeTruthy();
    expect(within(screen.getByTestId('billing-plan-premium')).getByText('Current')).toBeTruthy();
    expect(within(screen.getByTestId('billing-plan-premium')).getByLabelText('Current plan')).toHaveTextContent('Current');
    expect(within(screen.getByTestId('billing-plan-premium')).queryByRole('button')).toBeNull();
    expect(screen.queryByTestId('billing-current-plan-summary')).toBeNull();
    expect(screen.queryByTestId('billing-plan-free')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Monthly' }));
    const active = within(screen.getByTestId('billing-current-plan-summary'));
    expect(active.getByRole('header', { name: 'Premium · Annual' })).toBeTruthy();
    expect(active.getByText(/Ends /)).toBeTruthy();
    expect(active.queryByRole('button')).toBeNull();
    expect(screen.queryByText('Current')).toBeNull();
    expect(screen.queryByText('£29.99 / year')).toBeNull();
    expect(screen.getByTestId('billing-plan-free')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Change billing period to Premium, £3.99 / month' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Restore purchases' })).toBeEnabled();
    await fireEvent.press(screen.getByRole('button', { name: 'Manage subscription' }));
    expect(store.manageSubscriptions).toHaveBeenCalledWith('premium_annual');
    expect(store.purchase).not.toHaveBeenCalled();
  });

  it('keeps the monthly default and an annual current-plan summary if checkout is not configured', async () => {
    mockClient.getBilling.mockResolvedValue({
      ...PREMIUM,
      purchasesEnabledByPlatform: { apple: false, google: true },
      subscriptions: [{ ...PREMIUM.subscriptions[0]!, productId: 'premium_annual' }],
    });
    const { store } = fakeStore();
    await renderScreen(store);
    const summary = await screen.findByTestId('billing-current-plan-summary');
    expect(within(summary).getByRole('header', { name: 'Premium · Annual' })).toBeTruthy();
    expect(screen.getByTestId('billing-plan-free')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Annual' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Subscribe|Upgrade|Change billing period/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Restore purchases' })).toBeEnabled();
    expect(store.purchase).not.toHaveBeenCalled();
  });

  it('lists only annual paid offers on Annual for a Free rider, without a selectable Free offer', async () => {
    const { store } = fakeStore({
      loadProducts: jest.fn(async () => [
        { id: 'premium_monthly', displayPrice: '£3.99', appleTerms: { groupId: 'main' } },
        { id: 'premium_plus_monthly', displayPrice: '£4.99', appleTerms: { groupId: 'main' } },
        { id: 'premium_annual', displayPrice: '£29.99', appleTerms: { period: 'year' as const, groupId: 'main' } },
        { id: 'premium_plus_annual', displayPrice: '£39.99', appleTerms: { period: 'year' as const, groupId: 'main' } },
      ]),
    });
    await renderScreen(store);
    await fireEvent.press(await screen.findByRole('button', { name: 'Annual' }));
    expect(screen.getAllByTestId(/^billing-plan-/).map(card => card.props.testID)).toEqual(['billing-plan-premium', 'billing-plan-premium_plus']);
    expect(screen.queryByText(/£3.99 \/ month|£4.99 \/ month/)).toBeNull();
    expect(within(screen.getByTestId('billing-current-plan-summary')).getByRole('header', { name: 'Free' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Manage subscription' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Monthly' }));
    expect(within(screen.getByTestId('billing-plan-free')).getByLabelText('Current plan')).toHaveTextContent('Current');
    expect(screen.queryByText(/£29.99 \/ year|£39.99 \/ year/)).toBeNull();
    expect(screen.queryByTestId('billing-current-plan-summary')).toBeNull();
    expect(store.purchase).not.toHaveBeenCalled();
  });

  it('keeps the paywall title accessible and returns with one back tap', async () => {
    const { store } = fakeStore();
    const goBack = jest.fn();
    await renderScreen(store, goBack);
    expect(screen.getByRole('header', { name: 'Store' })).toHaveTextContent('Store');
    await fireEvent.press(screen.getByRole('button', { name: 'Go back' }));
    expect(goBack).toHaveBeenCalledTimes(1);
  });

  it('discloses the eligible trial next to its localized renewal price', async () => {
    const { store } = fakeStore({
      loadProducts: jest.fn(async () => [
        { id: 'premium_monthly', displayPrice: '£4.49', appleTerms: { trialDays: 14 as const } },
        { id: 'premium_plus_monthly', displayPrice: '£8.99', appleTerms: {} },
      ]),
    });
    await renderScreen(store);
    expect(await screen.findByText('2-week free trial, then £4.49 / month')).toBeTruthy();
    expect(screen.getByText('£8.99 / month')).toBeTruthy();
    expect(screen.getByLabelText('Subscribe to Premium, 2-week free trial, then £4.49 / month')).toBeTruthy();
    expect(screen.queryByText(/when you confirm the purchase/)).toBeNull();
    expect(store.purchase).not.toHaveBeenCalled();
  });

  it('shows unavailable prices without purchase buttons until StoreKit returns monthly terms', async () => {
    const { store } = fakeStore({ loadProducts: jest.fn(async () => [
      { id: 'premium_monthly', displayPrice: '£4.49' },
    ]) });
    await renderScreen(store);
    await waitFor(() => expect(screen.getAllByText('Price unavailable')).toHaveLength(2));
    expect(screen.queryByRole('button', { name: /Subscribe/ })).toBeNull();
    expect(screen.queryByText(/4\.99|4\.49/)).toBeNull();
    expect(screen.getByText('Restore purchases')).toBeTruthy();
    expect(store.purchase).not.toHaveBeenCalled();
  });

  it('keeps selected annual cards and prices stable while StoreKit refreshes after foregrounding', async () => {
    const initialProducts: StoreProduct[] = [
      { id: 'premium_monthly', displayPrice: '£4.49', appleTerms: { trialDays: 14, groupId: 'main' } },
      { id: 'premium_annual', displayPrice: '£29.99', appleTerms: { period: 'year', groupId: 'main' } },
      { id: 'premium_plus_monthly', displayPrice: '£4.99', appleTerms: { groupId: 'main' } },
    ];
    const refresh: { resolve?: (products: StoreProduct[]) => void } = {};
    const loadProducts = jest.fn()
      .mockResolvedValueOnce(initialProducts)
      .mockImplementationOnce(() => new Promise<StoreProduct[]>((resolve) => { refresh.resolve = resolve; }));
    const listener = jest.spyOn(AppState, 'addEventListener');
    try {
      const { store } = fakeStore({ loadProducts });
      await renderScreen(store);
      expect(await screen.findByText('2-week free trial, then £4.49 / month')).toBeTruthy();
      await fireEvent.press(screen.getByRole('button', { name: 'Annual' }));
      await act(async () => {
        for (const [event, onStateChange] of listener.mock.calls) {
          if (event === 'change') onStateChange('active');
        }
      });
      expect(screen.getByRole('button', { name: 'Annual', selected: true })).toBeTruthy();
      expect(screen.getByText('£29.99 / year')).toBeTruthy();
      const subscribe = screen.getByRole('button', { name: 'Subscribe to Premium Annual, £29.99 / year' });
      expect(subscribe).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Restore purchases' })).toBeEnabled();
      await fireEvent.press(subscribe);
      expect(store.purchase).not.toHaveBeenCalled();
      await act(async () => {
        refresh.resolve?.([
          { id: 'premium_monthly', displayPrice: '£4.49', appleTerms: { groupId: 'main' } },
          { ...initialProducts[1]!, displayPrice: '£32.99' },
          initialProducts[2]!,
        ]);
      });
      expect(screen.getByRole('button', { name: 'Subscribe to Premium Annual, £32.99 / year' })).toBeEnabled();
      await fireEvent.press(screen.getByRole('button', { name: 'Monthly' }));
      expect(screen.getByText('£4.49 / month')).toBeTruthy();
      expect(screen.queryByText(/free trial/)).toBeNull();
    } finally {
      listener.mockRestore();
    }
  });

  it('removes unconfirmed prices if the foreground storefront refresh fails', async () => {
    const loadProducts = jest.fn()
      .mockResolvedValueOnce([{ id: 'premium_monthly', displayPrice: '£4.49', appleTerms: {} }])
      .mockRejectedValueOnce(new Error('store unavailable'));
    const listener = jest.spyOn(AppState, 'addEventListener');
    try {
      const { store } = fakeStore({ loadProducts });
      await renderScreen(store);
      expect(await screen.findByText('£4.49 / month')).toBeTruthy();
      await act(async () => {
        for (const [event, onStateChange] of listener.mock.calls) {
          if (event === 'change') onStateChange('active');
        }
      });
      expect(screen.queryByText('£4.49 / month')).toBeNull();
      expect(screen.queryByRole('button', { name: /Subscribe/ })).toBeNull();
      expect(screen.getByRole('button', { name: 'Restore purchases' })).toBeEnabled();
    } finally {
      listener.mockRestore();
    }
  });

  it('does not open the store with an earlier quote if foregrounding interrupts purchase preparation', async () => {
    const listener = jest.spyOn(AppState, 'addEventListener');
    const readiness: { resolve?: (status: NativeBillingStatus) => void } = {};
    try {
      const { store } = fakeStore();
      await renderScreen(store);
      const subscribe = await screen.findByRole('button', { name: 'Subscribe to Premium, £4.49 / month' });
      mockClient.getBilling.mockImplementationOnce(() => new Promise<NativeBillingStatus>((resolve) => { readiness.resolve = resolve; }));
      await fireEvent.press(subscribe);
      await act(async () => {
        for (const [event, onStateChange] of listener.mock.calls) {
          if (event === 'change') onStateChange('active');
        }
      });
      await act(async () => { readiness.resolve?.(FREE); });
      expect(store.purchase).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Subscribe to Premium, £4.49 / month' })).toBeEnabled();
    } finally {
      listener.mockRestore();
    }
  });

  it('does not let a slow foreground status check undo a verified Restore', async () => {
    const listener = jest.spyOn(AppState, 'addEventListener');
    const pending: { resolve?: (status: NativeBillingStatus) => void } = {};
    const owned: StorePurchase = { platform: 'apple', productId: 'premium_monthly', transactionId: '2000', purchaseToken: null, raw: {} };
    try {
      const { store } = fakeStore({ availablePurchases: jest.fn(async () => [owned]) });
      await renderScreen(store);
      await screen.findByText('£4.49 / month');
      mockClient.getBilling.mockImplementationOnce(() => new Promise<NativeBillingStatus>((resolve) => { pending.resolve = resolve; }));
      await act(async () => {
        for (const [event, onStateChange] of listener.mock.calls) {
          if (event === 'change') onStateChange('active');
        }
      });
      await fireEvent.press(screen.getByText('Restore purchases'));
      expect(await screen.findByText('Your subscription is restored.')).toBeTruthy();
      await act(async () => { pending.resolve?.(FREE); });
      expect(within(screen.getByTestId('billing-plan-premium')).getByText('Current')).toBeTruthy();
      expect(store.finish).toHaveBeenCalledTimes(1);
    } finally {
      listener.mockRestore();
    }
  });

  it('buys a plan tied to this account, verifies it, then finishes the transaction', async () => {
    const { store, deliver } = fakeStore();
    await renderScreen(store);
    await screen.findByText('£4.49 / month');
    await fireEvent.press(screen.getByLabelText('Subscribe to Premium, £4.49 / month'));
    await waitFor(() => expect(store.purchase).toHaveBeenCalledWith(
      { id: 'premium_monthly', displayPrice: '£4.49', appleTerms: {} },
      { appAccountToken: 'acct-token', replacing: null, upgrade: true },
    ));
    const bought: StorePurchase = { platform: 'apple', productId: 'premium_monthly', transactionId: '1000', purchaseToken: null, raw: {} };
    await act(async () => { deliver(bought); });
    await waitFor(() => expect(store.finish).toHaveBeenCalledWith(bought));
    expect(mockClient.verifyPurchase).toHaveBeenCalledWith({ platform: 'apple', transactionId: '1000' });
    expect(mockRefreshProfile).toHaveBeenCalled();
    expect(await screen.findByText('Manage subscription')).toBeTruthy();
    expect(screen.getByText(/Renews /)).toBeTruthy();
  });

  it.each([
    ['apple', { apple: false, google: true }],
    ['google', { apple: true, google: false }],
    ['apple', undefined],
    ['google', { apple: true }],
  ] as const)('does not offer a new %s purchase without explicit readiness', async (platform, readiness) => {
    mockClient.getBilling.mockResolvedValue({ ...LEGACY, purchasesEnabledByPlatform: readiness });
    const { store } = fakeStore({ platform });
    await renderScreen(store);
    await waitFor(() => expect(store.loadProducts).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /Subscribe/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Restore purchases' })).toBeEnabled();
    expect(store.purchase).not.toHaveBeenCalled();
  });

  it.each(['disabled', 'legacy', 'offline', 'invalid-token'] as const)('blocks the sheet when a fresh check is %s despite cached readiness', async (mode) => {
    const { store } = fakeStore();
    await renderScreen(store);
    const subscribe = await screen.findByLabelText('Subscribe to Premium, £4.49 / month');
    if (mode === 'offline') mockClient.getBilling.mockRejectedValueOnce(new Error('offline'));
    else if (mode === 'legacy') mockClient.getBilling.mockResolvedValueOnce(LEGACY);
    else if (mode === 'invalid-token') mockClient.getBilling.mockResolvedValueOnce({ ...FREE, appAccountToken: '' });
    else mockClient.getBilling.mockResolvedValueOnce({ ...FREE, purchasesEnabledByPlatform: { apple: false, google: true } });
    const before = mockClient.getBilling.mock.calls.length;
    await fireEvent.press(subscribe);
    await waitFor(() => expect(mockClient.getBilling).toHaveBeenCalledTimes(before + 1));
    expect(store.purchase).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Restore purchases' })).toBeEnabled();
    expect(screen.getByText(/couldn’t confirm that new purchases are available/)).toBeTruthy();
  });

  it.each(['offline', 'disabled'] as const)('keeps the paid plan and annual selection but disables checkout after a %s fresh check', async (mode) => {
    mockClient.getBilling.mockResolvedValue(PREMIUM);
    const { store } = fakeStore({
      loadProducts: jest.fn(async () => [
        { id: 'premium_monthly', displayPrice: '£3.99', appleTerms: { groupId: 'main' } },
        { id: 'premium_plus_monthly', displayPrice: '£4.99', appleTerms: { groupId: 'main' } },
        { id: 'premium_annual', displayPrice: '£29.99', appleTerms: { period: 'year' as const, groupId: 'main' } },
      ]),
    });
    await renderScreen(store);
    await fireEvent.press(await screen.findByRole('button', { name: 'Annual' }));
    const change = () => screen.getByRole('button', { name: 'Change billing period to Premium Annual, £29.99 / year' });
    if (mode === 'offline') mockClient.getBilling.mockRejectedValueOnce(new Error('private network detail'));
    else mockClient.getBilling.mockResolvedValueOnce({ ...PREMIUM, purchasesEnabledByPlatform: { apple: false, google: true } });
    await fireEvent.press(change());
    await waitFor(() => expect(change()).toBeDisabled());
    expect(screen.getByRole('button', { name: 'Annual', selected: true })).toBeTruthy();
    expect(screen.getByText('£29.99 / year')).toBeTruthy();
    expect(within(screen.getByTestId('billing-current-plan-summary')).getByRole('header', { name: 'Premium · Monthly' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Restore purchases' })).toBeEnabled();
    expect(screen.queryByText(/private network detail/)).toBeNull();
    expect(store.purchase).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole('button', { name: 'Check purchases again' }));
    await waitFor(() => expect(change()).toBeEnabled());
    expect(screen.queryByRole('button', { name: 'Check purchases again' })).toBeNull();
    expect(store.purchase).not.toHaveBeenCalled(); // A check is never consent to open checkout.
  });

  it('uses the fresh token and relevant verifier even if the other store is not available', async () => {
    const { store } = fakeStore({ platform: 'google' });
    await renderScreen(store);
    const subscribe = await screen.findByRole('button', { name: /Subscribe to Premium,/ });
    mockClient.getBilling.mockResolvedValueOnce({ ...FREE, appAccountToken: 'fresh', purchasesEnabledByPlatform: { apple: false, google: true } });
    await fireEvent.press(subscribe);
    await waitFor(() => expect(store.purchase).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'premium_monthly' }),
      { appAccountToken: 'fresh', replacing: null, upgrade: true },
    ));
  });

  it('stays quiet when the rider cancels, and explains a failed purchase', async () => {
    const { store, fail } = fakeStore();
    await renderScreen(store);
    await screen.findByText('£4.49 / month');
    await act(async () => { fail({ cancelled: true, message: 'cancelled' }); });
    expect(screen.queryByText(/couldn’t confirm your purchase/)).toBeNull();
    await act(async () => { fail({ cancelled: false, message: 'declined' }); });
    expect(screen.getByText(/couldn’t confirm your purchase.*Restore purchases/)).toBeTruthy();
    expect(screen.queryByText(/haven’t been charged/)).toBeNull();
    await fireEvent.press(screen.getByText(/couldn’t confirm your purchase/));
    expect(screen.queryByText(/couldn’t confirm your purchase/)).toBeNull();
  });

  it('restores purchases even if new purchases are unavailable in a legacy response', async () => {
    mockClient.getBilling.mockResolvedValueOnce(LEGACY);
    const owned: StorePurchase = { platform: 'apple', productId: 'premium_plus_monthly', transactionId: '2000', purchaseToken: null, raw: {} };
    const { store } = fakeStore({ availablePurchases: jest.fn(async () => [owned]) });
    await renderScreen(store);
    await waitFor(() => expect(store.loadProducts).toHaveBeenCalled());
    await fireEvent.press(screen.getByText('Restore purchases'));
    expect(await screen.findByText('Your subscription is restored.')).toBeTruthy();
    expect(mockClient.verifyPurchase).toHaveBeenCalledWith({ platform: 'apple', transactionId: '2000' });
  });

  it('verifies and finishes once when StoreKit also emits the restored transaction', async () => {
    const owned: StorePurchase = { platform: 'apple', productId: 'premium_monthly', transactionId: '2000', purchaseToken: null, raw: {} };
    const { store, deliver, fail } = fakeStore({
      availablePurchases: jest.fn(async () => {
        deliver(owned);
        return [owned];
      }),
    });
    const finishCheck: { resolve?: (status: NativeBillingStatus) => void } = {};
    mockClient.verifyPurchase.mockImplementationOnce(() => new Promise<NativeBillingStatus>((resolve) => { finishCheck.resolve = resolve; }));
    await renderScreen(store);
    await screen.findByText('£4.49 / month');
    await fireEvent.press(screen.getByText('Restore purchases'));
    expect(mockClient.verifyPurchase).toHaveBeenCalledTimes(1);
    expect(store.finish).not.toHaveBeenCalled();
    await act(async () => {
      fail({ cancelled: false, message: 'A StoreKit event arrived during Restore' });
    });
    const restore = screen.getByRole('button', { name: 'Restore purchases', busy: true });
    expect(restore).toBeDisabled();
    expect(within(restore).getByText('Restore purchases')).toHaveStyle({ opacity: 0 });
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => {
      finishCheck.resolve?.(PREMIUM);
    });
    expect(await screen.findByText('Your subscription is restored.')).toBeTruthy();
    expect(store.finish).toHaveBeenCalledTimes(1);
  });

  it('updates the plan when StoreKit verifies a purchase while Restore is cancelled', async () => {
    const owned: StorePurchase = { platform: 'apple', productId: 'premium_monthly', transactionId: '2000', purchaseToken: null, raw: {} };
    const { store, deliver } = fakeStore({
      syncForRestore: async () => { deliver(owned); return 'cancelled'; },
    });
    await renderScreen(store);
    await screen.findByText('£4.49 / month');
    await fireEvent.press(screen.getByText('Restore purchases'));
    expect(await screen.findByText('Manage subscription')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mockClient.verifyPurchase).toHaveBeenCalledTimes(1);
  });

  it('sends a paid rider to the store’s subscription settings to cancel or manage', async () => {
    mockClient.getBilling.mockResolvedValue(PREMIUM);
    const { store } = fakeStore();
    await renderScreen(store);
    const manage = await screen.findByRole('button', { name: 'Manage subscription' });
    expect(screen.getAllByRole('button', { name: 'Manage subscription' })).toHaveLength(1);
    expect(within(screen.getByTestId('billing-plan-free')).queryByRole('button')).toBeNull();
    expect(screen.queryByText('Cancel in subscription settings')).toBeNull();
    await fireEvent.press(manage);
    await waitFor(() => expect(store.manageSubscriptions).toHaveBeenCalledWith('premium_monthly'));
    await fireEvent.press(screen.getByText('Manage subscription'));
    expect(screen.getByLabelText('Upgrade to Premium+, £8.99 / month')).toBeTruthy();
  });

  it('upgrades a Google Play subscription by replacing the current one', async () => {
    mockClient.getBilling.mockResolvedValue(PREMIUM);
    const current: StorePurchase = { platform: 'google', productId: 'premium_monthly', transactionId: null, purchaseToken: 'old-token', raw: {} };
    const { store } = fakeStore({ platform: 'google', availablePurchases: jest.fn(async () => [current]) });
    await renderScreen(store);
    await fireEvent.press(await screen.findByLabelText('Upgrade to Premium+, £8.99 / month'));
    await waitFor(() => expect(store.purchase).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'premium_plus_monthly' }),
      { appAccountToken: 'acct-token', replacing: current, upgrade: true },
    ));
  });

  it('disables buying when the store isn’t reachable, but still allows restore', async () => {
    const { store } = fakeStore({ connect: jest.fn(async () => false) });
    await renderScreen(store);
    expect(await screen.findByText(/Subscriptions aren’t available right now/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Subscribe/ })).toBeNull();
    expect(screen.queryByText('Price unavailable')).toBeNull();
    expect(screen.queryByText('£4.99 / month')).toBeNull();
    expect(screen.getByText('Restore purchases')).toBeTruthy();
  });

  it('explains a store failure while starting a purchase', async () => {
    const { store } = fakeStore({ purchase: jest.fn(async () => { throw new Error('boom'); }) });
    await renderScreen(store);
    await screen.findByText('£4.49 / month');
    await fireEvent.press(screen.getByLabelText('Subscribe to Premium+, £8.99 / month'));
    expect(await screen.findByText(/couldn’t open App Store checkout/)).toBeTruthy();
  });


});

describe('BillingScreen edge cases', () => {
  const bought: StorePurchase = { platform: 'apple', productId: 'premium_monthly', transactionId: '1000', purchaseToken: null, raw: {} };

  it('explains a purchase that belongs to another account, or couldn’t be confirmed', async () => {
    const { store, deliver } = fakeStore();
    mockClient.verifyPurchase
      .mockRejectedValueOnce(Object.assign(new Error('409'), { status: 409, body: { error: 'subscription_linked_to_another_account' } }))
      .mockRejectedValueOnce(new Error('offline'));
    await renderScreen(store);
    await screen.findByText('£4.49 / month');
    await act(async () => { deliver(bought); });
    expect(await screen.findByText(/already linked to another Rider Comms account/)).toBeTruthy();
    await act(async () => { deliver(bought); });
    expect(await screen.findByText(/couldn’t confirm your purchase/)).toBeTruthy();
  });

  it('loads Google Play prices at purchase time when they hadn’t loaded yet', async () => {
    const loadProducts = jest.fn()
      .mockRejectedValueOnce(new Error('store slow'))
      .mockResolvedValue([{ id: 'premium_monthly', displayPrice: '£4.49' }]);
    const { store } = fakeStore({ platform: 'google', loadProducts });
    await renderScreen(store);
    await fireEvent.press(await screen.findByLabelText('Subscribe to Premium, £4.99 / month'));
    await waitFor(() => expect(store.purchase).toHaveBeenCalledWith({ id: 'premium_monthly', displayPrice: '£4.49' }, expect.any(Object)));
  });

  it('explains when restore or manage can’t reach the store', async () => {
    mockClient.getBilling.mockResolvedValue(PREMIUM);
    const { store } = fakeStore({
      availablePurchases: jest.fn(async () => { throw new Error('store down'); }),
      manageSubscriptions: jest.fn(async () => { throw new Error('no deep link'); }),
    });
    await renderScreen(store);
    await fireEvent.press(await screen.findByText('Restore purchases'));
    expect(await screen.findByText(/couldn’t reach the store to restore/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Manage subscription'));
    expect(await screen.findByText(/tap your name, then Subscriptions/)).toBeTruthy();
  });

  it('points Android riders to Google Play when manage fails', async () => {
    mockClient.getBilling.mockResolvedValue(PREMIUM);
    const { store } = fakeStore({ platform: 'google', manageSubscriptions: jest.fn(async () => { throw new Error('no deep link'); }) });
    await renderScreen(store);
    await fireEvent.press(await screen.findByText('Manage subscription'));
    expect(await screen.findByText(/Open Google Play/)).toBeTruthy();
  });
});


test.each([1, 2])('Store keeps the legal footer reachable above the home indicator at font scale %s', async (fontScale) => {
  mockBottomInset = 34;
  const dims = jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 393, height: 852, scale: 3, fontScale });
  try {
    const { store } = fakeStore();
    await renderScreen(store);
    await screen.findByText('£4.49 / month');
    const scroll = screen.getByTestId('billing-scroll');
    expect(scroll.props.contentInsetAdjustmentBehavior).toBe('never');
    expect(StyleSheet.flatten(scroll.props.contentContainerStyle)).toMatchObject({ flexGrow: 1, paddingBottom: 42 });
    const footer = within(scroll).getByTestId('billing-legal-footer');
    expect(StyleSheet.flatten(footer.props.style)).toMatchObject({ marginTop: 'auto' });
    const legal = within(footer);
    expect(legal.getByText(/cancel at least 24 hours/)).not.toHaveProp('numberOfLines');
    expect(legal.getByRole('link', { name: 'Terms of Use' })).toBeTruthy();
    expect(legal.getByRole('link', { name: 'Privacy Policy' })).toBeTruthy();
    const marks = screen.queryAllByTestId('store-route-mark', { includeHiddenElements: true });
    expect(marks).toHaveLength(fontScale === 1 ? 3 : 0);
    for (const mark of marks) {
      expect(mark.props.accessibilityElementsHidden).toBe(true);
      expect(mark.props.pointerEvents).toBe('none');
    }
    expect(store.purchase).not.toHaveBeenCalled();
  } finally {
    dims.mockRestore();
  }
});

test('the compact Store stacks actions and hides ornamental artwork on narrow screens', async () => {
  mockClient.getBilling.mockResolvedValue(PREMIUM);
  const dims = jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 600, scale: 2, fontScale: 1 });
  try {
    const { store } = fakeStore();
    await renderScreen(store);
    await screen.findByText('£4.49 / month');
    expect(screen.queryAllByTestId('store-route-mark', { includeHiddenElements: true })).toHaveLength(0);
    expect(screen.getByRole('header', { name: 'Store' })).toBeTruthy();
    const restore = screen.getByRole('button', { name: 'Restore purchases' });
    const manage = screen.getByRole('button', { name: 'Manage subscription' });
    expect(StyleSheet.flatten(restore.props.style)).toMatchObject({ width: '100%', minHeight: 48 });
    expect(StyleSheet.flatten(manage.props.style)).toMatchObject({ width: '100%', minHeight: 48 });
    await fireEvent.press(manage);
    expect(store.manageSubscriptions).toHaveBeenCalledWith('premium_monthly');
  } finally {
    dims.mockRestore();
  }
});

test('Store only scrolls when the plans and legal footer exceed the available height', async () => {
  const { store } = fakeStore();
  await renderScreen(store);
  await screen.findByText('£4.49 / month');
  const view = () => screen.getByTestId('billing-scroll');
  expect(view().props).toMatchObject({ scrollEnabled: false, bounces: false });
  await fireEvent(view(), 'layout', { nativeEvent: { layout: { height: 700 } } });
  await fireEvent(view(), 'contentSizeChange', 390, 700.5);
  expect(view().props).toMatchObject({ scrollEnabled: false, bounces: false });
  await fireEvent(view(), 'layout', { nativeEvent: { layout: { height: 490 } } });
  expect(view().props).toMatchObject({ scrollEnabled: true, bounces: true });
  expect(within(view()).getByRole('link', { name: 'Terms of Use' })).toBeTruthy();
  await fireEvent(view(), 'layout', { nativeEvent: { layout: { height: 710 } } });
  expect(view().props).toMatchObject({ scrollEnabled: false, bounces: false });
});

test('a late receipt acknowledgement cannot replace a newer known plan before an offline refresh', async () => {
  let resolve!: (value: NativeBillingStatus) => void;
  mockClient.verifyPurchase.mockImplementation(() => new Promise<NativeBillingStatus>(r => { resolve = r; }));
  const { store, deliver } = fakeStore();
  let context!: ReturnType<typeof useBilling>;
  // Drive the actual provider directly so its refresh entry point can race a receipt.
  function Probe() { context = useBilling(); return null; }
  await render(<BillingProvider store={store}><Probe /></BillingProvider>);
  await waitFor(() => expect(context.status?.tier).toBe('free'));
  await act(async () => { deliver({ platform: 'apple', productId: 'premium_monthly', transactionId: '1000', purchaseToken: null, raw: {} }); });
  mockClient.getBilling.mockResolvedValueOnce({ ...FREE, purchasesEnabled: false }).mockRejectedValueOnce(new Error('offline'));
  await act(async () => { await context.refresh(); });
  await act(async () => { resolve(PREMIUM); });
  expect(context.status?.tier).toBe('free');
  expect(context.status?.purchasesEnabled).toBe(false);
});

test('restore does not announce a stale subscription after a newer account lookup', async () => {
  const purchase: StorePurchase = { platform: 'apple', productId: 'premium_monthly', transactionId: 'restore-late', purchaseToken: null, raw: {} };
  let resolve!: (value: NativeBillingStatus) => void;
  mockClient.verifyPurchase.mockImplementation(() => new Promise<NativeBillingStatus>(r => { resolve = r; }));
  const { store } = fakeStore({ availablePurchases: jest.fn(async () => [purchase]) });
  let context!: ReturnType<typeof useBilling>;
  function Probe() { context = useBilling(); return null; }
  await render(<BillingProvider store={store}><Probe /></BillingProvider>);
  await waitFor(() => expect(context.status?.tier).toBe('free'));
  let restoration!: Promise<void>;
  await act(() => { restoration = context.restore(); });
  await waitFor(() => expect(mockClient.verifyPurchase).toHaveBeenCalledTimes(1));
  mockClient.getBilling.mockResolvedValueOnce({ ...FREE, purchasesEnabled: false }).mockRejectedValueOnce(new Error('offline'));
  await act(async () => { await context.refresh(); });
  await act(async () => { resolve(PREMIUM); await restoration; });
  expect(context.status?.tier).toBe('free');
  expect(context.status?.purchasesEnabled).toBe(false);
  expect(context.message).toBeNull();
  expect(context.busy).toBeNull();
  expect(store.finish).toHaveBeenCalledWith(purchase);
});


test('a stale annual product with unconfirmed terms cannot open checkout', async () => {
  const { store } = fakeStore({
    loadProducts: jest.fn(async () => [
      { id: 'premium_monthly', displayPrice: '£3.99', appleTerms: { groupId: 'main' } },
      { id: 'premium_annual', displayPrice: '£29.99', appleTerms: { period: 'month' as const, groupId: 'main' } },
    ]),
  });
  let context!: ReturnType<typeof useBilling>;
  function Probe() { context = useBilling(); return null; }
  await render(<BillingProvider store={store}><Probe /></BillingProvider>);
  await waitFor(() => expect(context.storeAvailable).toBe(true));
  await waitFor(() => expect(context.prices.premium_annual).toBe('£29.99'));
  await act(async () => { await context.subscribe('premium', 'year'); });
  expect(context.message).toBe('We couldn’t confirm this price. Check the plan and try again.');
  expect(store.purchase).not.toHaveBeenCalled();
});

test('selects the most recent active Apple subscription for the plan and management link', async () => {
  mockClient.getBilling.mockResolvedValue({
    ...PREMIUM,
    subscriptions: [
      PREMIUM.subscriptions[0]!,
      { ...PREMIUM.subscriptions[0]!, productId: 'premium_annual', expiresAt: Date.UTC(2027, 10, 7) },
    ],
  });
  const { store } = fakeStore({ loadProducts: jest.fn(async () => [
    { id: 'premium_monthly', displayPrice: '£3.99', appleTerms: { groupId: 'main' } },
    { id: 'premium_annual', displayPrice: '£29.99', appleTerms: { period: 'year' as const, groupId: 'main' } },
  ]) });
  await renderScreen(store);
  expect(await screen.findByRole('button', { name: 'Annual', selected: true })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Monthly' }));
  expect(await screen.findByRole('header', { name: 'Premium · Annual' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Manage subscription' }));
  expect(store.manageSubscriptions).toHaveBeenCalledWith('premium_annual');
});

test('the Android back button returns from the store', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    const { store } = fakeStore({ platform: 'google' });
    const goBack = jest.fn();
    await renderScreen(store, goBack);
    await fireEvent.press(screen.getByRole('button', { name: 'Go back' }));
    expect(goBack).toHaveBeenCalledTimes(1);
  } finally {
    platform.restore();
  }
});


test('a same-rider API client refresh keeps one native store connection and listener set', async () => {
  const { store, deliver } = fakeStore();
  const listenPurchase = jest.spyOn(store, 'onPurchase');
  const listenError = jest.spyOn(store, 'onError');
  let context!: ReturnType<typeof useBilling>;
  function Probe() { context = useBilling(); return null; }
  const tree = () => <BillingProvider store={store}><Probe /></BillingProvider>;
  const view = await render(tree());
  await waitFor(() => expect(context.storeAvailable).toBe(true));
  await waitFor(() => expect(context.prices.premium_monthly).toBe('£4.49'));

  // An offline-session/profile refresh supplies a replacement authenticated
  // API client, but not a new native App Store storefront.
  mockClient = { getBilling: jest.fn(async () => FREE), verifyPurchase: jest.fn(async () => PREMIUM) };
  await view.rerender(tree());
  await waitFor(() => expect(mockClient.getBilling).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(context.storeAvailable).toBe(true));
  expect(store.connect).toHaveBeenCalledTimes(1);
  expect(store.disconnect).not.toHaveBeenCalled();
  expect(store.loadProducts).toHaveBeenCalledTimes(1);
  expect(listenPurchase).toHaveBeenCalledTimes(1);
  expect(listenError).toHaveBeenCalledTimes(1);

  await act(async () => { deliver({ platform: 'apple', productId: 'premium_monthly', transactionId: 'synthetic-latest', purchaseToken: null, raw: {} }); });
  await waitFor(() => expect(context.status?.tier).toBe('premium'));
  expect(mockClient.verifyPurchase).toHaveBeenCalledTimes(1);
  await view.unmount();
  expect(store.disconnect).toHaveBeenCalledTimes(1);
});

test('a changed rider never receives a suspended old billing response, without rebuilding the mounted native store', async () => {
  const { store, deliver } = fakeStore();
  let finishPrevious!: (status: NativeBillingStatus) => void;
  const previous = { getBilling: jest.fn(async () => FREE), verifyPurchase: jest.fn(() => new Promise<NativeBillingStatus>(resolve => { finishPrevious = resolve; })) };
  mockClient = previous;
  let context!: ReturnType<typeof useBilling>;
  function Probe() { context = useBilling(); return null; }
  const tree = () => <BillingProvider store={store}><Probe /></BillingProvider>;
  const view = await render(tree());
  await waitFor(() => expect(context.storeAvailable).toBe(true));
  await act(async () => { deliver({ platform: 'apple', productId: 'premium_monthly', transactionId: 'synthetic-old', purchaseToken: null, raw: {} }); });
  await waitFor(() => expect(previous.verifyPurchase).toHaveBeenCalledTimes(1));

  mockRiderId = 'other-rider';
  mockClient = { getBilling: jest.fn(async () => ({ ...FREE, appAccountToken: 'synthetic-other-account' })), verifyPurchase: jest.fn(async () => PREMIUM) };
  await view.rerender(tree());
  await waitFor(() => expect(context.status?.appAccountToken).toBe('synthetic-other-account'));
  expect(store.connect).toHaveBeenCalledTimes(1);
  expect(store.disconnect).not.toHaveBeenCalled();

  await act(async () => { finishPrevious(PREMIUM); });
  expect(context.status?.tier).toBe('free');
  expect(context.status?.appAccountToken).toBe('synthetic-other-account');
  expect(mockClient.verifyPurchase).not.toHaveBeenCalled();
  await view.unmount();
  expect(store.disconnect).toHaveBeenCalledTimes(1);
});

describe('verified subscription origin display', () => {
  const fresh = () => Date.now() + 86_400_000;
  const current = (overrides: Partial<NativeBillingStatus['subscriptions'][number]> = {}): NativeBillingStatus['subscriptions'][number] => ({
    ...PREMIUM.subscriptions[0]!, platform: 'google', expiresAt: fresh(), ...overrides,
  });
  const verifyStatus = (subscriptions: NativeBillingStatus['subscriptions'], tier: NativeBillingStatus['tier'] = 'premium') => {
    const matching = subscriptions.filter(sub => sub.tier === tier && sub.active && Number.isFinite(sub.expiresAt) && sub.expiresAt > Date.now());
    const expiresAt = matching.length ? Math.max(...matching.map(sub => sub.expiresAt)) : fresh();
    mockClient.getBilling.mockResolvedValue({ ...PREMIUM, tier, expiresAt, subscriptions });
  };

  it('labels a verified sole non-local Google subscription on iOS and does not offer misleading local management', async () => {
    verifyStatus([current(), current({ platform: 'apple', expiresAt: Date.now()-1 })]);
    const { store } = fakeStore();
    await renderScreen(store);
    const owner = await screen.findByTestId('billing-subscription-owner');
    expect(owner).toHaveTextContent(/Current plan was bought through Google Play/);
    expect(owner).toHaveTextContent(/original store account/);
    expect(screen.queryByRole('button', { name: 'Manage subscription' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Restore purchases' })).toBeTruthy();
    expect(screen.getByTestId('billing-legal-footer')).toHaveTextContent(/App Store subscriptions renew automatically/);
    expect(store.manageSubscriptions).not.toHaveBeenCalled();
    expect(store.purchase).not.toHaveBeenCalled();
  });

  it('labels sole non-local Apple ownership on Android without routing to another store', async () => {
    const platform = jest.replaceProperty(Platform, 'OS', 'android');
    try {
      verifyStatus([current({platform:'apple'})]);
      const {store} = fakeStore({platform:'google'});
      await renderScreen(store);
      const owner = await screen.findByTestId('billing-subscription-owner');
      expect(owner).toHaveTextContent(/Current plan was bought through App Store/);
      expect(screen.queryByRole('button',{name:'Manage subscription'})).toBeNull();
      expect(store.manageSubscriptions).not.toHaveBeenCalled();
      expect(screen.getByRole('button',{name:'Restore purchases'})).toBeTruthy();
    } finally { platform.restore(); }
  });

  it('keeps local management when a lower-tier local subscription is still active', async () => {
    verifyStatus([current({tier:'premium_plus',productId:'premium_plus_monthly'}), current({platform:'apple'})], 'premium_plus');
    const {store} = fakeStore();
    await renderScreen(store);
    expect(await screen.findByRole('button', { name:'Manage subscription' })).toBeTruthy();
    expect(screen.queryByTestId('billing-subscription-owner')).toBeNull();
  });

  it.each([
    ['both stores at the same tier', () => [current(), current({platform:'apple'})]],
    ['unknown active provider', () => [current(), current({platform:'unknown' as unknown as 'apple'})]],
    ['unknown active product', () => [current(), current({productId:'unknown-product'})]],
    ['unknown active marker', () => [current(), current({active:'unknown' as unknown as boolean})]],
    ['higher-tier contradiction', () => [current(),current({tier:'premium_plus',productId:'premium_plus_monthly'})]],
    ['unknown active expiry', () => [current(),current({platform:'apple',expiresAt:Number.NaN})]],
    ['no verified subscriptions', () => []],
    ['expired non-local subscription', () => [current({expiresAt:Date.now()-1})]],
    ['inactive non-local subscription', () => [current({active:false})]],
    ['no active subscription for the current tier', () => [current({tier:'premium_plus',productId:'premium_plus_monthly'})]],
  ] as const)('preserves existing management for %s', async (_name, records) => {
    verifyStatus(records());
    const { store } = fakeStore();
    await renderScreen(store);
    expect(await screen.findByRole('button', { name:'Manage subscription' })).toBeTruthy();
    expect(screen.queryByTestId('billing-subscription-owner')).toBeNull();
  });
});
