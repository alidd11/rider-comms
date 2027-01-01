import * as React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { Alert, Platform, type AlertButton } from 'react-native';
import { BlockedRidersList } from '../../src/screens/BlockedRidersList';
jest.mock('@expo/vector-icons/Ionicons', () => () => null);

const MAYA = { riderId: 'rider-2', displayName: 'Maya', handle: '@maya_moto', blockedAt: 1 };
const JAY = { riderId: 'rider-3', displayName: 'Jay', handle: '', blockedAt: 2 };

function client(blocked = [MAYA, JAY]) {
  return {
    getBlockedRiders: jest.fn(async () => ({ blockedRiderIds: blocked.map((rider) => rider.riderId), blocked })),
    unblockRider: jest.fn(async () => undefined),
  };
}

async function renderList(api: ReturnType<typeof client>) {
  await render(<BlockedRidersList client={api as never} />);
  await act(async () => {});
}

function pressAlertButton(label: string) {
  const calls = (Alert.alert as jest.Mock).mock.calls;
  const button = (calls[calls.length - 1][2] as AlertButton[]).find((entry) => entry.text === label);
  button?.onPress?.();
}

beforeEach(() => {
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

afterEach(() => jest.restoreAllMocks());

test('lists blocked riders and unblocks after confirmation', async () => {
  const api = client();
  await renderList(api);
  expect(screen.getByText('Maya')).toBeTruthy();
  expect(screen.getByText('@maya_moto')).toBeTruthy();
  expect(screen.getByText('Jay')).toBeTruthy();

  await fireEvent.press(screen.getByLabelText('Unblock Maya'));
  expect(Alert.alert).toHaveBeenLastCalledWith('Unblock Maya?', expect.any(String), expect.any(Array));
  expect(api.unblockRider).not.toHaveBeenCalled();
  await act(async () => { pressAlertButton('Unblock'); });
  expect(api.unblockRider).toHaveBeenCalledWith('rider-2');
  expect(screen.queryByText('Maya')).toBeNull();
  expect(screen.getByText('Jay')).toBeTruthy();
});

test('shows an empty state when nobody is blocked', async () => {
  await renderList(client([]));
  expect(within(screen.getByTestId('blocked-riders-empty')).getByRole('header', { name: 'You haven’t blocked anyone.' })).toBeTruthy();
});

test('a load failure offers retry', async () => {
  const api = client();
  api.getBlockedRiders.mockRejectedValueOnce(new Error('offline'));
  await renderList(api);
  expect(screen.getByText(/Couldn’t load blocked riders/)).toBeTruthy();
  expect(screen.queryByTestId('blocked-riders-empty')).toBeNull();
  await fireEvent.press(screen.getByText('Retry'));
  await act(async () => {});
  expect(screen.getByText('Maya')).toBeTruthy();
});

test('an Android unblock failure still shows its native alert and keeps the rider listed', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const api = client();
  api.unblockRider.mockRejectedValueOnce(new Error('offline'));
  await renderList(api);
  await fireEvent.press(screen.getByLabelText('Unblock Jay'));
  await act(async () => { pressAlertButton('Unblock'); });
  expect(screen.getByText('Jay')).toBeTruthy();
  expect(Alert.alert).toHaveBeenLastCalledWith('Couldn’t unblock', expect.any(String));
});

test('iOS keeps confirmation, but unblock failure only highlights the affected rider action', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const api = client();
  api.unblockRider.mockRejectedValueOnce(new Error('offline'));
  await renderList(api);
  const jay = () => screen.getByRole('button', { name: 'Unblock Jay' });
  const maya = () => screen.getByRole('button', { name: 'Unblock Maya' });
  await fireEvent.press(jay());
  expect(Alert.alert).toHaveBeenLastCalledWith('Unblock Jay?', expect.stringContaining('previous friendship isn’t restored'), expect.any(Array));
  await act(async () => { pressAlertButton('Cancel'); });
  expect(api.unblockRider).not.toHaveBeenCalled();
  await fireEvent.press(jay());
  await act(async () => { pressAlertButton('Unblock'); });
  expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn’t unblock Jay/);
  expect(Alert.alert).toHaveBeenCalledTimes(2);
  const hidden = { includeHiddenElements: true };
  expect(within(jay()).getByTestId('blocked-rider-action-glow', hidden)).toBeTruthy();
  expect(within(maya()).queryByTestId('blocked-rider-action-glow', hidden)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Dismiss unblock message' }));
  expect(screen.queryByRole('alert')).toBeNull();
  await fireEvent.press(jay());
  await act(async () => { pressAlertButton('Unblock'); });
  expect(screen.queryByText('Jay')).toBeNull();
  expect(screen.getByText('Maya')).toBeTruthy();
});

test('unblock keeps the rider listed until acknowledgement and ignores duplicate confirmation callbacks', async () => {
  const api = client();
  let finish!: () => void;
  api.unblockRider.mockImplementationOnce(() => new Promise<undefined>((resolve) => { finish = () => resolve(undefined); }));
  await renderList(api);
  await fireEvent.press(screen.getByRole('button', { name: 'Unblock Maya' }));
  const confirm = (Alert.alert as jest.Mock).mock.calls.at(-1)?.[2].find((entry: AlertButton) => entry.text === 'Unblock').onPress;
  await act(async () => { confirm(); confirm(); });
  expect(api.unblockRider).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Maya')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Unblock Maya' })).toBeDisabled();
  expect(screen.getByText('Unblocking…')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Unblock Jay' })).not.toBeDisabled();
  await act(async () => { finish(); });
  expect(screen.queryByText('Maya')).toBeNull();
  await act(async () => { confirm(); });
  expect(api.unblockRider).toHaveBeenCalledTimes(1);
});

test('a stale unblock confirmation cannot affect a replacement client', async () => {
  const old = client();
  const replacement = client([]);
  const view = await render(<BlockedRidersList client={old as never} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Unblock Maya' }));
  const stale = (Alert.alert as jest.Mock).mock.calls.at(-1)?.[2].find((entry: AlertButton) => entry.text === 'Unblock').onPress;
  await view.rerender(<BlockedRidersList client={replacement as never} />);
  expect(screen.getByTestId('blocked-riders-empty')).toBeTruthy();
  await act(async () => stale());
  expect(old.unblockRider).not.toHaveBeenCalled();
  expect(replacement.unblockRider).not.toHaveBeenCalled();
});

test('a late list response is ignored after replacing the client', async () => {
  const old = client();
  let finish!: (value: { blockedRiderIds: string[]; blocked: typeof MAYA[] }) => void;
  old.getBlockedRiders.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const replacement = client([]);
  const view = await render(<BlockedRidersList client={old as never} />);
  expect(screen.getByLabelText('Loading blocked riders')).toBeTruthy();
  await view.rerender(<BlockedRidersList client={replacement as never} />);
  await act(async () => finish({ blockedRiderIds: [MAYA.riderId], blocked: [MAYA] }));
  expect(screen.getByTestId('blocked-riders-empty')).toBeTruthy();
  expect(screen.queryByText('Maya')).toBeNull();
});
