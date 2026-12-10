import * as React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { DecisionNotice } from '../../src/api/decisionNotices';
import { DecisionNoticesScreen } from '../../src/screens/DecisionNoticesScreen';

let mockRiderId = 'rider';
const mockClient = { getDecisionNotices: jest.fn(), markDecisionRead: jest.fn(), submitDecisionAppeal: jest.fn() };
jest.mock('../../src/auth/AuthContext', () => ({ useAuth: () => ({ riderId: mockRiderId, client: mockClient }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (callback: () => void) => jest.requireActual<typeof React>('react').useEffect(callback, [callback]),
}));
const entry: DecisionNotice = { id: 'entry', title: 'Post removed', details: ['Rider-facing reason'], createdAt: Date.now(), readAt: null, appealBy: Date.now() + 60_000, appealed: false };
function page(): React.JSX.Element {
  const props = { navigation: { goBack: jest.fn() } } as unknown as React.ComponentProps<typeof DecisionNoticesScreen>;
  return <DecisionNoticesScreen {...props} />;
}
beforeEach(() => {
  mockRiderId = 'rider';
  mockClient.getDecisionNotices.mockReset().mockResolvedValue([entry]);
  mockClient.markDecisionRead.mockReset().mockResolvedValue(undefined);
  mockClient.submitDecisionAppeal.mockReset().mockResolvedValue('submitted');
});

test('only opens and marks read on an explicit press, then submits an eligible appeal', async () => {
  await render(page());
  const open = await screen.findByRole('button', { name: 'Open: Post removed' });
  expect(screen.queryByText('Rider-facing reason')).toBeNull();
  expect(mockClient.markDecisionRead).not.toHaveBeenCalled();
  await fireEvent.press(open);
  expect(await screen.findByText('Rider-facing reason')).toBeTruthy();
  expect(mockClient.markDecisionRead).toHaveBeenCalledWith(entry.id, expect.anything());
  await fireEvent.changeText(screen.getByLabelText('Appeal statement'), 'Please review this.');
  await fireEvent.press(screen.getByRole('button', { name: 'Submit appeal' }));
  expect(await screen.findByText('Appeal submitted.')).toBeTruthy();
  expect(mockClient.submitDecisionAppeal).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('button', { name: 'Back to decisions' }));
  expect(screen.getByText(/ · Read$/)).toBeTruthy();
});

test('disabled rollout is not shown as an empty inbox or a retry error', async () => {
  mockClient.getDecisionNotices.mockResolvedValue(null);
  await render(page());
  expect(await screen.findByText('Account decisions aren’t available right now.')).toBeTruthy();
  expect(screen.queryByText('No decisions yet.')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
});

test('connection errors offer an explicit retry', async () => {
  mockClient.getDecisionNotices.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([]);
  await render(page());
  await fireEvent.press(await screen.findByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(screen.getByText('No decisions yet.')).toBeTruthy());
});

test('unconfirmed read stays unread until the rider retries and receives confirmation', async () => {
  mockClient.markDecisionRead.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
  await render(page());
  await fireEvent.press(await screen.findByRole('button', { name: 'Open: Post removed' }));
  await fireEvent.press(await screen.findByRole('button', { name: 'Mark as read again' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Mark as read again' })).toBeNull());
  await fireEvent.press(screen.getByRole('button', { name: 'Back to decisions' }));
  expect(screen.getByText(/ · Read$/)).toBeTruthy();
  expect(mockClient.markDecisionRead).toHaveBeenCalledTimes(2);
});

test('switching accounts aborts the old load and never renders the old rider’s notice', async () => {
  let complete!: (notices: DecisionNotice[]) => void;
  mockClient.getDecisionNotices.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; })).mockResolvedValue([]);
  const view = await render(page());
  const signal = mockClient.getDecisionNotices.mock.calls[0]?.[0] as AbortSignal;
  mockRiderId = 'different-rider';
  await view.rerender(page());
  expect(signal.aborted).toBe(true);
  expect(await screen.findByText('No decisions yet.')).toBeTruthy();
  await act(async () => complete([entry]));
  expect(screen.queryByText('Post removed')).toBeNull();
});

test('an expired notice can be read but does not expose a submission form', async () => {
  mockClient.getDecisionNotices.mockResolvedValue([{ ...entry, appealBy: Date.now() - 10 }]);
  await render(page());
  await fireEvent.press(await screen.findByRole('button', { name: 'Open: Post removed' }));
  expect(await screen.findByText('The deadline to appeal has passed.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Submit appeal' })).toBeNull();
  expect(mockClient.submitDecisionAppeal).not.toHaveBeenCalled();
});
