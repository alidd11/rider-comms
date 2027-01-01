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
  getPrivateSupportCases: jest.fn(),
  getPrivateSupportCase: jest.fn(),
  submitPrivateSupportFollowUp: jest.fn(),
  getMemberInbox: jest.fn<Promise<MemberInboxSnapshot>, [AbortSignal]>(),
  setMemberInboxOffers: jest.fn<Promise<{ offersEnabled: boolean }>, [boolean]>(),
  markMemberInboxRead: jest.fn<Promise<{ readAt: number }>, [string, AbortSignal]>(),
};
jest.mock('@expo/vector-icons/Ionicons', () => () => null);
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
  expect(mockClient.markMemberInboxRead).toHaveBeenCalledWith('update', expect.any(AbortSignal));

  await fireEvent.press(screen.getByRole('button', { name: 'Back to inbox' }));
  expect(goBack).not.toHaveBeenCalled();
  expect(screen.queryByText(update.body)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: /App update,.*Unread/, busy: true }));
  expect(screen.getByText(update.body)).toBeTruthy();
  expect(mockClient.markMemberInboxRead).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('button', { name: 'Back to inbox' }));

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
  expect(screen.getByText(/Offers only appear in your inbox, not as push alerts/)).toBeTruthy();
  expect(toggle.props.value).toBe(false);
  await fireEvent(toggle, 'valueChange', true);
  expect(screen.getByLabelText('Show offers').props.value).toBe(false);
  expect(screen.getByLabelText('Show offers').props.disabled).toBe(true);
  expect(screen.getByText('Saving inbox preference…')).toBeTruthy();
  await act(async () => { finish({ offersEnabled: true }); });
  expect(screen.getByLabelText('Show offers').props.value).toBe(true);
  expect(screen.queryByText('Saving inbox preference…')).toBeNull();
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
  await act(() => screen.getByTestId('member-inbox-scroll').props.refreshControl.props.onRefresh());
  expect(await screen.findByText('No messages yet.')).toBeTruthy();
});

test('only scrolls a message detail when it overflows its measured viewport', async () => {
  await render(<MemberInboxScreen {...props()} />);
  await fireEvent.press(await screen.findByRole('button', { name: /App update,.*Unread/ }));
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

test('read and unread messages open during refresh and an older snapshot cannot undo a receipt', async () => {
  const read = { ...update, id: 'read', title: 'Earlier update', readAt: referenceTime };
  const snapshot = { items: [update, read], offersEnabled: false };
  let finishRefresh!: (value: MemberInboxSnapshot) => void;
  mockClient.getMemberInbox.mockResolvedValueOnce(snapshot)
    .mockImplementationOnce(() => new Promise((resolve) => { finishRefresh = resolve; }));
  await render(<MemberInboxScreen {...props()} />);
  await screen.findByText(update.title);
  await act(() => screen.getByTestId('member-inbox-scroll').props.refreshControl.props.onRefresh());
  await fireEvent.press(screen.getByRole('button', { name: /Earlier update,.* Read$/ }));
  expect(screen.getByRole('header', { name: read.title })).toBeTruthy();
  expect(mockClient.markMemberInboxRead).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Back to inbox' }));
  await fireEvent.press(screen.getByRole('button', { name: /App update,.*Unread/ }));
  expect(screen.getByRole('header', { name: update.title })).toBeTruthy();
  expect(mockClient.markMemberInboxRead).toHaveBeenCalledTimes(1);
  await act(async () => { finishRefresh(snapshot); });
  await fireEvent.press(screen.getByRole('button', { name: 'Back to inbox' }));
  expect(screen.getByRole('button', { name: /App update,.* Read$/ })).toBeTruthy();
});

test('aborts list and read work on account switch and aborts the new list on exit', async () => {
  let finishRefresh!: (value: MemberInboxSnapshot) => void;
  let finishRead!: (value: { readAt: number }) => void;
  mockClient.getMemberInbox.mockImplementationOnce(async () => ({ items: [update], offersEnabled: false }))
    .mockImplementationOnce(() => new Promise((resolve) => { finishRefresh = resolve; }))
    .mockImplementationOnce(() => new Promise(() => {}));
  mockClient.markMemberInboxRead.mockImplementationOnce(() => new Promise((resolve) => { finishRead = resolve; }));
  const view = await render(<MemberInboxScreen {...props()} />);
  await screen.findByText(update.title);
  await act(() => screen.getByTestId('member-inbox-scroll').props.refreshControl.props.onRefresh());
  await fireEvent.press(screen.getByRole('button', { name: /App update,.*Unread/ }));
  const [, [listSignal]] = mockClient.getMemberInbox.mock.calls;
  const [[, readSignal]] = mockClient.markMemberInboxRead.mock.calls;
  expect(listSignal.aborted).toBe(false);
  expect(readSignal.aborted).toBe(false);
  mockRiderId = 'replacement';
  await view.rerender(<MemberInboxScreen {...props()} />);
  expect(listSignal.aborted).toBe(true);
  expect(readSignal.aborted).toBe(true);
  await act(async () => {
    finishRefresh({ items: [update], offersEnabled: false });
    finishRead({ readAt: referenceTime });
  });
  expect(screen.queryByText(update.title)).toBeNull();
  const [, , [replacementListSignal]] = mockClient.getMemberInbox.mock.calls;
  await view.unmount();
  expect(replacementListSignal.aborted).toBe(true);
});

test('manual refresh reconciles withdrawn messages without polling or overlapping requests', async () => {
  let finish!: (updated: MemberInboxSnapshot) => void;
  mockClient.getMemberInbox.mockImplementationOnce(async () => ({ items: [update], offersEnabled: false }))
    .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await render(<MemberInboxScreen {...props()} />);
  expect(await screen.findByText('App update')).toBeTruthy();
  expect(mockClient.getMemberInbox).toHaveBeenCalledTimes(1);
  const refresh = () => screen.getByTestId('member-inbox-scroll').props.refreshControl;
  await act(() => refresh().props.onRefresh());
  await act(() => refresh().props.onRefresh());
  expect(refresh().props.refreshing).toBe(true);
  expect(mockClient.getMemberInbox).toHaveBeenCalledTimes(2);
  expect(screen.getByText('App update')).toBeTruthy();
  await act(async () => { finish({ items: [], offersEnabled: false }); });
  expect(refresh().props.refreshing).toBe(false);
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
  await act(() => screen.getByTestId('member-inbox-scroll').props.refreshControl.props.onRefresh());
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

test('an offline decisions source does not fabricate an empty inbox', async () => {
  mockClient.getMemberInbox.mockResolvedValue({ items: [], offersEnabled: false });
  mockClient.getDecisionNotices.mockRejectedValueOnce(new Error('offline'));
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

test('the empty inbox has a purposeful, accessible state only after its sources load', async () => {
  let finish!: (snapshot: MemberInboxSnapshot) => void;
  mockClient.getMemberInbox.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await render(<MemberInboxScreen {...props()} />);
  expect(screen.queryByTestId('member-inbox-empty')).toBeNull();
  expect(screen.getByLabelText('Loading inbox')).toBeTruthy();
  await act(async () => { finish({ items: [], offersEnabled: false }); });
  const empty = screen.getByTestId('member-inbox-empty');
  expect(within(empty).getByRole('header', { name: 'No messages yet.' })).toBeTruthy();
  expect(within(empty).getByText('Updates and account messages will appear here.')).toBeTruthy();
  expect(within(empty).queryByRole('button')).toBeNull();
  expect(empty).toHaveStyle({ flexGrow: 1, alignItems: 'center', justifyContent: 'center' });
  expect(screen.getByTestId('member-inbox-scroll').props.scrollEnabled).toBe(true);
  expect(screen.queryByLabelText('Loading inbox')).toBeNull();
});

test('a delayed initial private-support source never briefly shows a false empty inbox', async () => {
  const key = 'EXPO_PUBLIC_PRIVATE_SUPPORT_INBOX_ENABLED';
  const previous = process.env[key];
  process.env[key] = 'true';
  let finish!: (cases: Array<{ reference: string; updatedAt: number }>) => void;
  mockClient.getMemberInbox.mockResolvedValue({ items: [], offersEnabled: false });
  mockClient.getPrivateSupportCases.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  try {
    await render(<MemberInboxScreen {...props()} />);
    expect(screen.getByLabelText('Loading inbox')).toBeTruthy();
    expect(screen.queryByTestId('member-inbox-empty')).toBeNull();
    expect(screen.queryByText('No messages yet.')).toBeNull();
    await act(async () => { finish([{ reference: '10000000-0000-4000-8000-000000000001', updatedAt: referenceTime }]); });
    expect(await screen.findByRole('button', { name: /Support update, Private support/ })).toBeTruthy();
    expect(screen.queryByLabelText('Loading inbox')).toBeNull();
    expect(screen.queryByText('No messages yet.')).toBeNull();
  } finally {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
    mockClient.getPrivateSupportCases.mockReset();
  }
});

test('pull refresh works before an empty inbox fills with messages, but not within message details', async () => {
  mockClient.getMemberInbox
    .mockResolvedValueOnce({ items: [], offersEnabled: false })
    .mockResolvedValueOnce({ items: [update], offersEnabled: false });
  await render(<MemberInboxScreen {...props()} />);
  expect(screen.getByText('No messages yet.')).toBeTruthy();
  expect(screen.getByTestId('member-inbox-empty')).toBeTruthy();
  const view = () => screen.getByTestId('member-inbox-scroll');
  expect(view().props.alwaysBounceVertical).toBe(true);
  expect(view().props.scrollEnabled).toBe(true);
  expect(screen.queryByRole('button', { name: 'Refresh inbox' })).toBeNull();
  await act(() => view().props.refreshControl.props.onRefresh());
  const refreshed = await screen.findByRole('button', { name: /App update,.*Unread/ });
  expect(screen.queryByTestId('member-inbox-empty')).toBeNull();
  await fireEvent.press(refreshed);
  expect(screen.getByText(update.body)).toBeTruthy();
  expect(view().props.refreshControl).toBeUndefined();
  expect(view().props.alwaysBounceVertical).toBe(false);
});

test('a legacy decisions endpoint does not make an otherwise empty Inbox report an error', async () => {
  mockClient.getMemberInbox.mockResolvedValue({ items: [], offersEnabled: false });
  mockClient.getDecisionNotices.mockResolvedValueOnce(null);
  await render(<MemberInboxScreen {...props()} />);
  expect(screen.getByText('No messages yet.')).toBeTruthy();
  expect(screen.getByText('Updates and account messages will appear here.')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});


test('private support is feature-gated, shows only signed-in cases, and safely retries an unchanged follow-up', async () => {
  const flag = process.env.EXPO_PUBLIC_PRIVATE_SUPPORT_INBOX_ENABLED;
  const appState = Object.getOwnPropertyDescriptor(AppState, 'currentState')!;
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' });
  const reference = '10000000-0000-4000-8000-000000000001';
  const message = 'Only shown in the private case <b>literal</b>.';
  mockClient.getMemberInbox.mockResolvedValue({ items: [], offersEnabled: false });
  mockClient.getPrivateSupportCases.mockResolvedValue([{ reference, updatedAt: referenceTime }]);
  mockClient.getPrivateSupportCase.mockResolvedValue({ case: { reference, availableSince: referenceTime,
    messageContentAvailable: true, followUpAvailable: true }, messages: [{ publishedAt: referenceTime, message }] });
  mockClient.submitPrivateSupportFollowUp.mockRejectedValueOnce(new ApiError(503, {}))
    .mockResolvedValueOnce({ state: 'already_submitted' });
  try {
    delete process.env.EXPO_PUBLIC_PRIVATE_SUPPORT_INBOX_ENABLED;
    const disabled = await render(<MemberInboxScreen {...props()} />);
    await screen.findByText('No messages yet.');
    expect(mockClient.getPrivateSupportCases).not.toHaveBeenCalled();
    await disabled.unmount();
    process.env.EXPO_PUBLIC_PRIVATE_SUPPORT_INBOX_ENABLED = 'true';
    await render(<MemberInboxScreen {...props()} />);
    const support = await screen.findByRole('button', { name: /Support update/ });
    expect(screen.queryByText(message)).toBeNull();
    expect(screen.queryByText('No messages yet.')).toBeNull();
    await fireEvent.press(support);
    expect(await screen.findByText(message)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Private support follow-up'), 'My private reply');
    await fireEvent.press(screen.getByRole('button', { name: 'Submit follow-up' }));
    expect(await screen.findByText(/Your draft is still here/)).toBeTruthy();
    const first = mockClient.submitPrivateSupportFollowUp.mock.calls[0];
    expect(first?.[0]).toBe(reference);
    expect(first?.[2]).toBe('My private reply');
    await fireEvent.press(screen.getByRole('button', { name: 'Submit follow-up' }));
    expect(await screen.findByText('Your follow-up was submitted.')).toBeTruthy();
    expect(mockClient.submitPrivateSupportFollowUp.mock.calls[1]?.[1]).toBe(first?.[1]);
    await fireEvent.press(screen.getByRole('button', { name: 'Back to inbox' }));
    expect(screen.queryByText(message)).toBeNull();
  } finally {
    Object.defineProperty(AppState, 'currentState', appState);
    if (flag === undefined) delete process.env.EXPO_PUBLIC_PRIVATE_SUPPORT_INBOX_ENABLED;
    else process.env.EXPO_PUBLIC_PRIVATE_SUPPORT_INBOX_ENABLED = flag;
    mockClient.getPrivateSupportCases.mockReset();
    mockClient.getPrivateSupportCase.mockReset();
    mockClient.submitPrivateSupportFollowUp.mockReset();
  }
});

test('private support list failure is not presented as an empty Inbox and retries in place', async () => {
  const key = 'EXPO_PUBLIC_PRIVATE_SUPPORT_INBOX_ENABLED';
  const previous = process.env[key];
  process.env[key] = 'true';
  mockClient.getMemberInbox.mockResolvedValue({ items: [], offersEnabled: false });
  mockClient.getPrivateSupportCases.mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce([{ reference: '10000000-0000-4000-8000-000000000001', updatedAt: referenceTime }]);
  try {
    await render(<MemberInboxScreen {...props()} />);
    expect(await screen.findByText('Couldn’t load private support updates. Try again.')).toBeTruthy();
    expect(screen.queryByText('No messages yet.')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Refresh inbox' }));
    expect(await screen.findByRole('button', { name: /Support update/ })).toBeTruthy();
    expect(screen.queryByText('Couldn’t load private support updates. Try again.')).toBeNull();
  } finally {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
    mockClient.getPrivateSupportCases.mockReset();
  }
});


test('opening the existing Inbox from the support link uses the current map as its back destination', async () => {
  const goBack = jest.fn();
  const testProps = props(goBack);
  testProps.route = { ...testProps.route, params: { fromSupportLink: true } };
  await render(<MemberInboxScreen {...testProps} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Back to map' }));
  expect(goBack).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Back to menu' })).toBeNull();
});
