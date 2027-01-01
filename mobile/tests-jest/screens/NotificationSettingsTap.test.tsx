import * as React from 'react';
import { Alert, Linking, Platform } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { NotificationsPage } from '../../src/screens/NotificationsPage';
import { ApiError } from '../../src/api/client';
import { PushNotConfiguredError } from '../../src/notifications/pushNotifications';

const mockEnable = jest.fn();
const mockDisable = jest.fn();
const mockClient = {};
const mockRefresh = jest.fn();
const mockStop = jest.fn();
const mockPermission = jest.fn();
let mockInitial = { on: false, permission: 'granted' };
let mockRiderId = 'test-rider';
let mockDeviceHandler: (next: boolean) => void;
let mockPublish: (p: { on: boolean; permission: string }) => void;
let mockReadError: () => void;
let mockDelayFirstRead = false;

jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (fn: Parameters<typeof React.useEffect>[0]) => jest.requireActual<typeof import('react')>('react').useEffect(fn, [fn]),
}));
jest.mock('../../src/auth/AuthContext', () => ({ useAuth: () => ({ riderId: mockRiderId, client: mockClient }) }));
jest.mock('../../src/settings/SettingsContext', () => ({ useSettings: () => ({
  notifyInvites: true, notifyChat: true, notifyUpdates: true,
  setNotifyInvites: jest.fn(), setNotifyChat: jest.fn(), setNotifyUpdates: jest.fn(),
}) }));
jest.mock('../../src/screens/SettingsListUi', () => {
  const { Pressable, Switch, Text, View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    SettingsGroup: ({ note, children }: {note?: string; children: React.ReactNode}) => (
      <View>{children}{note ? <Text>{note}</Text> : null}</View>
    ),
    PlainRow: ({ title, onPress }: { title: string; onPress: () => void }) => (
      <Pressable accessibilityRole="button" onPress={onPress}><Text>{title}</Text></Pressable>
    ),
    SwitchRow: ({ title, busy, disabled, value, onValueChange }: {
      title: string; busy?: boolean; disabled?: boolean; value: boolean; onValueChange: (value: boolean) => void;
    }) => {
      if (title === 'Notifications on this device') mockDeviceHandler = onValueChange;
      return <Switch accessibilityLabel={title} accessibilityState={{ busy, disabled }} disabled={disabled} value={value} onValueChange={onValueChange} />;
    },
  };
});
jest.mock('../../src/notifications/pushNotifications', () => ({
  PushNotConfiguredError: class PushNotConfiguredError extends Error { constructor() { super('Push not configured'); } },
  enablePush: (...args: unknown[]) => mockEnable(...args),
  disablePush: (...args: unknown[]) => mockDisable(...args),
  pushPermission: () => mockPermission(),
  watchPushDeviceStatus: (_id: string, publish: typeof mockPublish, onReadError: () => void) => {
    mockPublish = publish;
    mockReadError = onReadError;
    if (!mockDelayFirstRead) publish(mockInitial);
    return { stop: mockStop, refresh: mockRefresh };
  },
}));

const toggle = () => screen.getByLabelText('Notifications on this device');
beforeEach(() => {
  jest.clearAllMocks();
  mockEnable.mockReset();
  mockDisable.mockReset();
  mockInitial = { on: false, permission: 'granted' };
  mockRiderId = 'test-rider';
  mockDelayFirstRead = false;
  mockPermission.mockResolvedValue('denied');
  mockRefresh.mockResolvedValue(undefined);
});

test('device control waits for its real state and cannot start duplicate setup', async () => {
  mockDelayFirstRead = true;
  await render(<NotificationsPage />);
  expect(screen.getByText('Checking notifications on this device…')).toBeTruthy();
  expect(toggle()).toBeDisabled();
  await act(async () => mockDeviceHandler(true));
  expect(mockEnable).not.toHaveBeenCalled();
  await act(async () => mockPublish({ on: true, permission: 'granted' }));
  expect(toggle()).toBeChecked();
  expect(toggle()).not.toBeDisabled();
});

test('a saved phone registration does not claim that notifications are delivered', async () => {
  await render(<NotificationsPage />);
  expect(screen.getByText('Notifications are off on this phone.')).toBeTruthy();
  expect(toggle()).not.toBeChecked();

  await act(async () => mockPublish({ on: true, permission: 'granted' }));
  expect(toggle()).toBeChecked();
  expect(screen.getByText('A local notification registration was found. Delivery hasn’t been verified.')).toBeTruthy();
  expect(screen.getByLabelText('Phone permission, Allowed')).toBeTruthy();
  expect(screen.getByLabelText('Registration, Saved on this phone')).toBeTruthy();
  expect(screen.getByLabelText('Push delivery, Not verified')).toBeTruthy();
  expect(mockEnable).not.toHaveBeenCalled();
  expect(mockRefresh).not.toHaveBeenCalled();

  await act(async () => mockPublish({ on: false, permission: 'denied' }));
  expect(screen.getByText(/Notifications are blocked/)).toBeTruthy();
  expect(screen.queryByText(/Delivery hasn’t been verified/)).toBeNull();
  expect(screen.getByLabelText('Phone permission, Blocked')).toBeTruthy();
  expect(screen.getByLabelText('Registration, Not checked')).toBeTruthy();
  expect(screen.getByLabelText('Push delivery, Not verified')).toBeTruthy();
});

test('the first failed status check can be retried without assuming Off', async () => {
  mockDelayFirstRead = true;
  await render(<NotificationsPage />);
  await act(async () => mockReadError());
  expect(screen.queryByLabelText('Notifications on this device')).toBeNull();
  expect(screen.getByText(/Couldn’t check this phone/)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Retry notification check' }));
  expect(mockRefresh).toHaveBeenCalledTimes(1);
  expect(toggle()).toBeDisabled();
  await act(async () => mockPublish({ on: true, permission: 'granted' }));
  await act(async () => mockReadError());
  expect(toggle()).toBeChecked();
  expect(toggle()).not.toBeDisabled();
  expect(screen.getByLabelText('Phone permission, Unknown')).toBeTruthy();
  expect(screen.getByLabelText('Registration, Unknown')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Retry notification check' }));
  expect(screen.getByLabelText('Phone permission, Checking…')).toBeTruthy();
  expect(toggle()).toBeDisabled();
  expect(mockRefresh).toHaveBeenCalledTimes(2);
});

test('permission undecided does not imply registration failure or delivery success', async () => {
  mockInitial = { on: false, permission: 'undetermined' };
  await render(<NotificationsPage />);
  expect(screen.getByLabelText('Phone permission, Not decided')).toBeTruthy();
  expect(screen.getByLabelText('Registration, Not checked')).toBeTruthy();
  expect(screen.getByLabelText('Push delivery, Not verified')).toBeTruthy();
  expect(screen.getByText(/Inbox offers are managed separately/)).toBeTruthy();
  expect(screen.getByLabelText('Friend requests')).not.toBeDisabled();
  expect(mockEnable).not.toHaveBeenCalled();
});

test('switching accounts clears the previous phone registration display until a new check', async () => {
  mockInitial.on = true;
  const view = await render(<NotificationsPage />);
  expect(toggle()).toBeChecked();
  mockRiderId = 'another-rider';
  mockDelayFirstRead = true;
  await view.rerender(<NotificationsPage />);
  expect(mockStop).toHaveBeenCalled();
  expect(screen.getByLabelText('Phone permission, Checking…')).toBeTruthy();
  expect(screen.getByLabelText('Registration, Checking…')).toBeTruthy();
  expect(toggle()).toBeDisabled();
  expect(toggle()).not.toBeChecked();
  await act(async () => mockPublish({ on: false, permission: 'granted' }));
  expect(screen.getByLabelText('Registration, Not saved on this phone')).toBeTruthy();
  expect(toggle()).not.toBeChecked();
});

test('first tap shows registration is running and does not claim notifications are on', async () => {
  let finish!: (value: boolean) => void;
  mockEnable.mockReturnValueOnce(new Promise<boolean>(resolve => { finish = resolve; }));
  const result = await render(<NotificationsPage />);
  const sameTickHandler = mockDeviceHandler;
  await act(async () => { sameTickHandler(true); sameTickHandler(true); });
  expect(screen.getByText('Turning on notifications…')).toBeTruthy();
  expect(toggle()).toBeDisabled();
  expect(toggle()).not.toBeChecked();
  await act(async () => { mockPublish({ on: true, permission: 'granted' }); });
  expect(toggle()).not.toBeChecked();
  expect(mockEnable).toHaveBeenCalledTimes(1);
  await act(async () => { finish(true); });
  expect(toggle()).toBeChecked();
  expect(toggle()).not.toBeDisabled();
  expect(mockRefresh).toHaveBeenCalled();
  await result.unmount();
  expect(mockStop).toHaveBeenCalled();
});

test('off waits for the server before showing the change', async () => {
  mockInitial.on = true;
  let finish!: () => void;
  mockDisable.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  await render(<NotificationsPage />);
  await fireEvent(toggle(), 'valueChange', false);
  expect(screen.getByText('Turning off notifications…')).toBeTruthy();
  expect(toggle()).toBeChecked();
  expect(mockDisable).toHaveBeenCalledWith(mockClient, 'test-rider', { requireServerAck: true });
  await act(async () => { finish(); });
  expect(toggle()).not.toBeChecked();
});

test('denied permission keeps notifications off and offers to open iOS Settings', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
  try {
    mockEnable.mockResolvedValueOnce(false);
    await render(<NotificationsPage />);
    await fireEvent(toggle(), 'valueChange', true);
    expect(toggle()).not.toBeChecked();
    expect(await screen.findByText(/Notifications are blocked/)).toBeTruthy();
    await act(async () => { alert.mock.calls[0]?.[2]?.find(button => button.text === 'Open Settings')?.onPress?.(); });
    expect(open).toHaveBeenCalledTimes(1);
  } finally { alert.mockRestore(); open.mockRestore(); }
});

test('Android blocked notifications keep the direct Settings action and native failure alert', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'android');
  const open = jest.spyOn(Linking, 'openSettings').mockRejectedValueOnce(new Error('unavailable'));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    mockInitial = { on: false, permission: 'denied' };
    await render(<NotificationsPage />);
    await fireEvent.press(screen.getByRole('button', { name: 'Open phone settings' }));
    expect(alert).toHaveBeenCalledWith('Couldn’t open Settings', expect.stringContaining('Rider Comms'));
    expect(mockEnable).not.toHaveBeenCalled();
    await act(async () => mockPublish({ on: false, permission: 'granted' }));
    expect(screen.queryByRole('button', { name: 'Open phone settings' })).toBeNull();
    expect(screen.getByText('Notifications are off on this phone.')).toBeTruthy();
  } finally { open.mockRestore(); alert.mockRestore(); platform.restore(); }
});

test.each([
  [new PushNotConfiguredError(), /Push not configured/],
  [new ApiError(409, { error: 'device_in_use' }), /linked to another Rider Comms account/],
  [new Error('Offline'), /Check your connection/],
])('setup errors clear the pending state without enabling notifications', async (error, message) => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    mockEnable.mockRejectedValueOnce(error);
    await render(<NotificationsPage />);
    await fireEvent(toggle(), 'valueChange', true);
    await act(async () => {});
    expect(toggle()).not.toBeDisabled();
    expect(toggle()).not.toBeChecked();
    expect(alert).toHaveBeenCalledWith('Couldn’t change notifications', expect.stringMatching(message));
  } finally { alert.mockRestore(); }
});

test('iOS keeps its permission choice but a failed Settings handoff is dismissible, inline and retryable', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  const open = jest.spyOn(Linking, 'openSettings').mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce(undefined);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    mockEnable.mockResolvedValueOnce(false);
    await render(<NotificationsPage />);
    await fireEvent(toggle(), 'valueChange', true);
    expect(toggle()).not.toBeChecked();
    expect(alert).toHaveBeenCalledWith('Notifications are off', expect.any(String), expect.any(Array));
    const openChoice = alert.mock.calls[0]?.[2]?.find(button => button.text === 'Open Settings');
    expect(openChoice?.onPress).toBeDefined();
    await act(async () => { openChoice?.onPress?.(); });
    expect(await screen.findByRole('alert')).toHaveTextContent(/notifications for Rider Comms/i);
    expect(alert).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', { name: 'Dismiss phone settings message' }));
    expect(screen.queryByRole('alert')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Open phone settings' }));
    expect(open).toHaveBeenCalledTimes(2);
    expect(toggle()).not.toBeChecked();
  } finally { open.mockRestore(); alert.mockRestore(); platform.restore(); }
});
