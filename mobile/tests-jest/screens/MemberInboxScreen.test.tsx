import * as React from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import type { DecisionNotice } from '../../src/api/decisionNotices';
import { MemberInboxScreen } from '../../src/screens/MemberInboxScreen';
import { MemberInboxOffersSettings } from '../../src/screens/MemberInboxOffersSettings';
import { ApiError, type MemberInboxItem, type MemberInboxSnapshot } from '../../src/api/client';

let mockRiderId = 'rider';
let mockPreventRemove: (() => void) | undefined;
const mockClient = {
  getDecisionNotices: jest.fn<Promise<DecisionNotice[] | null>, [AbortSignal]>(),
  markDecisionRead: jest.fn<Promise<void>, [string, AbortSignal]>(),
  submitDecisionAppeal: jest.fn(),
  getMemberInbox: jest.fn<Promise<MemberInboxSnapshot>, []>(),
  setMemberInboxOffers: jest.fn<Promise<{ offersEnabled: boolean }>, [boolean]>(),
  markMemberInboxRead: jest.fn<Promise<{ readAt: number }>, [string]>(),
};
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../../src/auth/AuthContext', () => ({ useAuth: () => ({ riderId: mockRiderId, client: mockClient }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (callback: () => void) => jest.requireActual<typeof React>('react').useEffect(callback, [callback]),
  usePreventRemove: (prevent: boolean, callback: () => void) => { mockPreventRemove = prevent ? callback : undefined; },
}));

const referenceTime = Date.now();
const day = 86_400_000;
const update: MemberInboxItem = { id: 'update', kind: 'update', title: 'App update', body: 'Ready for your next ride.', startsAt: referenceTime - day, endsAt: referenceTime + 10 * day, readAt: null };
const offer: MemberInboxItem = { ...update, id: 'offer', kind: 'offer', title: 'Optional offer' };

function props(goBack = jest.fn()): React.ComponentProps<typeof MemberInboxScreen> {
  return { route: { key: 'inbox', name: 'MemberInbox' }, navigation: { goBack } } as unknown as React.ComponentProps<typeof MemberInboxScreen>;
}

beforeEach(() => {
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  mockRiderId = 'rider';
  mockClient.getDecisionNotices.mockReset().mockResolvedValue([]);
  mockClient.markDecisionRead.mockReset().mockResolvedValue(undefined);
  mockClient.submitDecisionAppeal.mockReset().mockResolvedValue('submitted');
  mockClient.getMemberInbox.mockReset().mockResolvedValue({ items: [update], offersEnabled: false });
  mockClient.setMemberInboxOffers.mockReset().mockImplementation(async (offersEnabled) => ({ offersEnabled }));
  mockClient.markMemberInboxRead.mockReset().mockResolvedValue({ readAt: update.startsAt + 1 });
});

test('only a signed-in rider loads the inbox and the shared back action works', async () => {
  mockRiderId = '';
  const goBack = jest.fn();
  await render(<MemberInboxScreen {...props(goBack)} />);
  expect(screen.getByText('Sign in to view your inbox.')).toBeTruthy();
  expect(mockClient.getMemberInbox).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Back to menu' }));
  expect(goBack).toHaveBeenCalledTimes(1);
});

test('shows titles only, opens full detail, and only clears unread after a confirmed receipt', async () => {
  let finish!: (receipt: { readAt: number }) => void;
  mockClient.markMemberInboxRead.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  const goBack = jest.fn();
  await render(<MemberInboxScreen {...props(goBack)} />);
  const message = await screen.findByRole('button', { name: /App update,.*Unread/ });
  expect(screen.queryByText(update.body)).toBeNull();
  expect(mockClient.markMemberInboxRead).not.toHaveBeenCalled();

  await fireEvent.press(message);
  expect(screen.getByRole('header', { name: update.title })).toBeTruthy();
  expect(screen.getByText(update.body)).toBeTruthy();
  expect(mockClient.markMemberInboxRead).toHaveBeenCalledWith('update');

  await fireEvent.press(screen.getByRole('button', { name: 'Back to inbox' }));
  expect(goBack).not.toHaveBeenCalled();
  expect(screen.queryByText(update.body)).toBeNull();
  expect(screen.getByRole('button', { name: /App update,.*Unread/, disabled: true })).toBeTruthy();
  expect(mockClient.markMemberInboxRead).toHaveBeenCalledTimes(1);

  await act(async () => { finish({ readAt: Date.now() }); });
  await fireEvent.press(screen.getByRole('button', { name: /App update,.* Read$/ }));
  expect(screen.getByText(update.body)).toBeTruthy();
  expect(mockClient.markMemberInboxRead).toHaveBeenCalledTimes(1);
  expect(mockPreventRemove).toBeDefined();
  await act(async () => { mockPreventRemove?.(); });
  expect(screen.getByRole('header', { name: 'Inbox' })).toBeTruthy();
  expect(goBack).not.toHaveBeenCalled();
  expect(mockPreventRemove).toBeUndefined();
});

test('offers are managed in Settings, start off and only reflect saved changes', async () => {
  mockClient.getMemberInbox.mockResolvedValueOnce({ items: [update, offer], offersEnabled: false });
  const inbox = await render(<MemberInboxScreen {...props()} />);
  expect(screen.getByText('App update')).toBeTruthy();
  expect(screen.queryByText('Optional offer')).toBeNull();
  expect(screen.queryByLabelText('Show offers')).toBeNull();
  await inbox.unmount();

  mockClient.getMemberInbox.mockResolvedValueOnce({ items: [update, offer], offersEnabled: false });
  let finish!: (value: { offersEnabled: boolean }) => void;
  mockClient.setMemberInboxOffers.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  await render(<MemberInboxOffersSettings />);
  const toggle = await screen.findByLabelText('Show offers');
  expect(toggle.props.value).toBe(false);
  await fireEvent(toggle, 'valueChange', true);
  expect(screen.getByLabelText('Show offers').props.value).toBe(false);
  expect(screen.getByLabelText('Show offers').props.disabled).toBe(true);
  await act(async () => { finish({ offersEnabled: true }); });
  expect(screen.getByLabelText('Show offers').props.value).toBe(true);
  await fireEvent(screen.getByLabelText('Show offers'), 'valueChange', false);
  expect(screen.getByLabelText('Show offers').props.value).toBe(false);
  expect(mockClient.setMemberInboxOffers.mock.calls).toEqual([[true], [false]]);
});

test('a failed offers write does not pretend to have saved; recheck loads server state', async () => {
  mockClient.getMemberInbox.mockRejectedValueOnce(new ApiError(404, { error: 'not_found' }));
  mockClient.setMemberInboxOffers.mockRejectedValueOnce(new Error('offline'));
  await render(<MemberInboxOffersSettings />);
  expect(await screen.findByText('Inbox preferences aren’t available yet.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Retry inbox preference' }));
  await fireEvent(screen.getByLabelText('Show offers'), 'valueChange', true);
  expect(screen.getByText('Couldn’t confirm your inbox preference.')).toBeTruthy();
  expect(screen.queryByLabelText('Show offers')).toBeNull();
  mockClient.getMemberInbox.mockResolvedValueOnce({ items: [], offersEnabled: true });
  await fireEvent.press(screen.getByRole('button', { name: 'Retry inbox preference' }));
  expect(screen.getByLabelText('Show offers').props.value).toBe(true);
});

test('the preference is not available or fetched when signed out', async () => {
  mockRiderId = '';
  await render(<MemberInboxOffersSettings />);
  expect(screen.queryByLabelText('Show offers')).toBeNull();
  expect(mockClient.getMemberInbox).not.toHaveBeenCalled();
});

test('load failure is retryable, with a compact empty state and an invalid date omitted', async () => {
  mockClient.getMemberInbox.mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ items: [{ ...update, startsAt: Number.NaN, readAt: 0 }], offersEnabled: false });
  await render(<MemberInboxScreen {...props()} />);
  await fireEvent.press(await screen.findByRole('button', { name: 'Refresh inbox' }));
  expect(screen.getByRole('button', { name: 'App update, Update, Read' })).toBeTruthy();
  expect(screen.queryByText(/Invalid Date/)).toBeNull();
  mockClient.getMemberInbox.mockResolvedValue({ items: [], offersEnabled: true });
  await fireEvent.press(await screen.findByRole('button', { name: 'Refresh inbox' }));
  expect(await screen.findByText('No messages yet.')).toBeTruthy();
  expect(screen.getByTestId('member-inbox-scroll').props.alwaysBounceVertical).toBe(false);
});

test('only scrolls when measured inbox contents need more room and tracks changes in either direction', async () => {
  await render(<MemberInboxScreen {...props()} />);
  const view = () => screen.getByTestId('member-inbox-scroll');
  expect(view().props.scrollEnabled).toBe(false);
  await fireEvent(view(), 'layout', { nativeEvent: { layout: { height: 640 } } });
  await fireEvent(view(), 'contentSizeChange', 390, 640.5);
  expect(view().props.scrollEnabled).toBe(false);
  await fireEvent(view(), 'contentSizeChange', 390, 780);
  expect(view().props.scrollEnabled).toBe(true);
  await fireEvent(view(), 'layout', { nativeEvent: { layout: { height: 820 } } });
  expect(view().props.scrollEnabled).toBe(false);
  await fireEvent(view(), 'layout', { nativeEvent: { layout: { height: 420 } } });
  expect(view().props.scrollEnabled).toBe(true);
  await fireEvent(view(), 'contentSizeChange', 390, 120);
  expect(view().props.scrollEnabled).toBe(false);
});

test('keeps a failed mark unread and lets the rider retry', async () => {
  mockClient.markMemberInboxRead.mockRejectedValueOnce(new Error('offline'));
  await render(<MemberInboxScreen {...props()} />);
  await fireEvent.press(await screen.findByRole('button', { name: /App update,.*Unread/ }));
  expect(await screen.findByText('Couldn’t mark the message as read.')).toBeTruthy();
  expect(screen.getByText(update.body)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Retry marking as read' }));
  expect(screen.queryByText('Couldn’t mark the message as read.')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Back to inbox' }));
  expect(screen.getByRole('button', { name: /App update,.* Read$/ })).toBeTruthy();
});

test('manual refresh reconciles withdrawn messages without polling or overlapping requests', async () => {
  let finish!: (updated: MemberInboxSnapshot) => void;
  mockClient.getMemberInbox.mockImplementationOnce(async () => ({ items: [update], offersEnabled: false }))
    .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await render(<MemberInboxScreen {...props()} />);
  expect(await screen.findByText('App update')).toBeTruthy();
  expect(mockClient.getMemberInbox).toHaveBeenCalledTimes(1);
  const refresh = screen.getByRole('button', { name: 'Refresh inbox' });
  await fireEvent.press(refresh);
  await fireEvent.press(refresh);
  expect(screen.getByRole('button', { name: 'Refresh inbox', disabled: true })).toBeTruthy();
  expect(mockClient.getMemberInbox).toHaveBeenCalledTimes(2);
  expect(screen.getByText('App update')).toBeTruthy();
  await act(async () => { finish({ items: [], offersEnabled: false }); });
  expect(screen.getByRole('button', { name: 'Refresh inbox', disabled: false })).toBeTruthy();
  expect(screen.queryByText('App update')).toBeNull();
  expect(screen.getByText('No messages yet.')).toBeTruthy();
});

test('removes expired cached items at their own deadlines without polling', async () => {
  jest.useFakeTimers({ now: referenceTime });
  try {
    mockClient.getMemberInbox.mockResolvedValue({
      items: [{ ...update, endsAt: referenceTime + 2_000 }, { ...offer, endsAt: referenceTime + 1_000 }],
      offersEnabled: true,
    });
    const view = await render(<MemberInboxScreen {...props()} />);
    await fireEvent.press(screen.getByRole('button', { name: /Optional offer,.*Unread/ }));
    expect(screen.getByText(offer.body)).toBeTruthy();
    await act(async () => { jest.advanceTimersByTime(1_000); });
    expect(screen.queryByText('Optional offer')).toBeNull();
    expect(screen.queryByText(offer.body)).toBeNull();
    expect(screen.getByRole('header', { name: 'Inbox' })).toBeTruthy();
    expect(screen.getByText('App update')).toBeTruthy();
    await act(async () => { jest.advanceTimersByTime(1_000); });
    expect(screen.queryByText('App update')).toBeNull();
    expect(screen.getByText('No messages yet.')).toBeTruthy();
    expect(mockClient.getMemberInbox).toHaveBeenCalledTimes(1);
    await view.unmount();
  } finally {
    jest.useRealTimers();
  }
});

test('hides expired items on foreground even when the background timer has not fired', async () => {
  jest.useFakeTimers({ now: referenceTime });
  let listener!: (state: AppStateStatus) => void;
  const remove = jest.fn();
  const subscribe = jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, callback) => {
    listener = callback;
    return { remove };
  });
  try {
    mockClient.getMemberInbox.mockResolvedValue({
      items: [{ ...offer, endsAt: referenceTime + 1_000 }], offersEnabled: true,
    });
    const view = await render(<MemberInboxScreen {...props()} />);
    await act(async () => { listener('background'); });
    jest.setSystemTime(referenceTime + 60_000);
    expect(screen.getByText('Optional offer')).toBeTruthy();
    await act(async () => { listener('active'); });
    expect(screen.queryByText('Optional offer')).toBeNull();
    expect(mockClient.getMemberInbox).toHaveBeenCalledTimes(1);
    await view.unmount();
    expect(remove).toHaveBeenCalled();
  } finally {
    subscribe.mockRestore();
    jest.useRealTimers();
  }
});

test('shows an unavailable state on an older backend and can recover on refresh', async () => {
  mockClient.getMemberInbox
    .mockRejectedValueOnce(new ApiError(404, { error: 'not_found' }))
    .mockResolvedValueOnce({ items: [update], offersEnabled: false });
  await render(<MemberInboxScreen {...props()} />);
  expect(await screen.findByText('Inbox isn’t available on this version of the service yet.')).toBeTruthy();
  expect(screen.queryByText('No messages yet.')).toBeNull();
  expect(screen.queryByLabelText('Show offers')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Refresh inbox' }));
  expect(await screen.findByText('App update')).toBeTruthy();
  expect(screen.queryByText('Inbox isn’t available on this version of the service yet.')).toBeNull();
  expect(mockClient.getMemberInbox).toHaveBeenCalledTimes(2);
});

test('hides stale inbox controls if the server rolls back to a version without Inbox', async () => {
  mockClient.getMemberInbox
    .mockResolvedValueOnce({ items: [update], offersEnabled: false })
    .mockRejectedValueOnce(new ApiError(404, { error: 'not_found' }));
  await render(<MemberInboxScreen {...props()} />);
  expect(await screen.findByText('App update')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Refresh inbox' }));
  expect(await screen.findByText('Inbox isn’t available on this version of the service yet.')).toBeTruthy();
  expect(screen.queryByText('App update')).toBeNull();
  expect(screen.queryByLabelText('Show offers')).toBeNull();
});

const decision: DecisionNotice = { id: update.id, title: 'Post removed', details: ['Rider-facing reason'], createdAt: referenceTime, readAt: null, appealBy: referenceTime + day, appealed: false };

test('shows decisions directly beside messages, with namespaced IDs, fixed header and an inline appeal', async () => {
  mockClient.getDecisionNotices.mockResolvedValue([decision]);
  await render(<MemberInboxScreen {...props()} />);
  const post = await screen.findByRole('button', { name: /Post removed, Account decision.*Unread/ });
  expect(screen.getByRole('button', { name: /App update,.*Unread/ })).toBeTruthy();
  expect(screen.queryByText('Decisions about your account')).toBeNull();
  expect(screen.queryByText('Rider-facing reason')).toBeNull();
  expect(screen.getByRole('header', { name: 'Inbox' }).parent).not.toBe(screen.getByTestId('member-inbox-scroll'));
  expect(within(screen.getByTestId('member-inbox-fixed-header')).getByRole('header', { name: 'Inbox' })).toBeTruthy();
  expect(within(screen.getByTestId('member-inbox-scroll')).queryByRole('header', { name: 'Inbox' })).toBeNull();
  expect(mockClient.markDecisionRead).not.toHaveBeenCalled();

  await fireEvent.press(post);
  expect(await screen.findByText('Rider-facing reason')).toBeTruthy();
  expect(mockClient.markDecisionRead).toHaveBeenCalledWith(decision.id, expect.anything());
  expect(mockClient.markMemberInboxRead).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('Appeal statement'), 'Please review this.');
  await fireEvent.press(screen.getByRole('button', { name: 'Submit appeal' }));
  expect(await screen.findByText('Appeal submitted.')).toBeTruthy();
  expect(mockClient.submitDecisionAppeal).toHaveBeenCalledWith(decision.id, 'Please review this.', expect.anything());
  await fireEvent.press(screen.getByRole('button', { name: 'Back to inbox' }));
  expect(screen.getByRole('button', { name: /Post removed, Account decision.*Read/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /App update,.*Unread/ })).toBeTruthy();
});

test.each(['unavailable','offline'])('an unavailable decisions source (%s) does not fabricate an empty inbox', async (scenario) => {
  mockClient.getMemberInbox.mockResolvedValue({ items: [], offersEnabled: false });
  if (scenario === 'unavailable') mockClient.getDecisionNotices.mockResolvedValueOnce(null);
  else mockClient.getDecisionNotices.mockRejectedValueOnce(new Error('offline'));
  await render(<MemberInboxScreen {...props()} />);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByText('No messages yet.')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Refresh inbox' }));
  expect(await screen.findByText('No messages yet.')).toBeTruthy();
});

test('an expired decision stays visible and a failed read remains unread until retry', async () => {
  mockClient.getDecisionNotices.mockResolvedValue([{ ...decision, appealBy: referenceTime - 10 }]);
  mockClient.markDecisionRead.mockRejectedValueOnce(new Error('offline'));
  await render(<MemberInboxScreen {...props()} />);
  await fireEvent.press(await screen.findByRole('button', { name: /Post removed,.*Unread/ }));
  expect(await screen.findByText('The deadline to appeal has passed.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Submit appeal' })).toBeNull();
  await fireEvent.press(await screen.findByRole('button', { name: 'Retry marking as read' }));
  expect(mockClient.markDecisionRead).toHaveBeenCalledTimes(2);
  await fireEvent.press(screen.getByRole('button', { name: 'Back to inbox' }));
  expect(screen.getByRole('button', { name: /Post removed,.*Read/ })).toBeTruthy();
});

test('a late notice from the previous account cannot populate the list', async () => {
  let resolve!: (decisions: DecisionNotice[]) => void;
  mockClient.getDecisionNotices.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
  const page = await render(<MemberInboxScreen {...props()} />);
  const signal = mockClient.getDecisionNotices.mock.calls[0]?.[0];
  mockRiderId = 'new-rider';
  await page.rerender(<MemberInboxScreen {...props()} />);
  expect(signal?.aborted).toBe(true);
  await act(async () => resolve([decision]));
  expect(screen.queryByText(decision.title)).toBeNull();
});

test('an appeal that expires while the form is open is not submitted', async () => {
  const time = jest.spyOn(Date, 'now').mockReturnValue(referenceTime);
  try {
    mockClient.getDecisionNotices.mockResolvedValue([{ ...decision, appealBy: referenceTime + 1000 }]);
    await render(<MemberInboxScreen {...props()} />);
    await fireEvent.press(await screen.findByRole('button', { name: /Post removed,.*Unread/ }));
    await fireEvent.changeText(screen.getByLabelText('Appeal statement'), 'Please review this.');
    const submit = screen.getByRole('button', { name: 'Submit appeal' });
    time.mockReturnValue(referenceTime + 1001);
    await fireEvent.press(submit);
    expect(await screen.findByText('This decision is no longer available to appeal.')).toBeTruthy();
    expect(mockClient.submitDecisionAppeal).not.toHaveBeenCalled();
  } finally {
    time.mockRestore();
  }
});

test('a network rejection does not erase the appeal or report success', async () => {
  mockClient.getDecisionNotices.mockResolvedValue([decision]);
  mockClient.submitDecisionAppeal.mockRejectedValueOnce(new Error('offline'));
  await render(<MemberInboxScreen {...props()} />);
  await fireEvent.press(await screen.findByRole('button', { name: /Post removed,.*Unread/ }));
  await fireEvent.changeText(screen.getByLabelText('Appeal statement'), 'Please review this.');
  await fireEvent.press(screen.getByRole('button', { name: 'Submit appeal' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t send your appeal. Check your connection and try again.');
  expect(screen.getByLabelText('Appeal statement')).toHaveProp('value', 'Please review this.');
  expect(screen.queryByText('Appeal submitted.')).toBeNull();
});
