import * as React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { RiderPasskeySettings } from '../../src/screens/RiderPasskeySettings';
import { ApiError } from '../../src/api/client';

const mockAvailable = jest.fn();
const mockAuthorize = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (effect: () => void) => jest.requireActual('react').useEffect(effect, [effect]),
}));
jest.mock('../../src/auth/nativeRiderPasskeys', () => ({
  nativeRiderPasskeys: { available: () => mockAvailable(), authorize: (...args: unknown[]) => mockAuthorize(...args) },
}));
const saved = { id: 'example-key', createdAt: '2026-11-02T12:00:00.000Z', lastUsedAt: null };

function fixture() {
  return {
    listPasskeys: jest.fn().mockResolvedValue({ passkeys: [] }),
    reauthenticate: jest.fn().mockResolvedValue({ reauthenticated: true }),
    beginPasskeyEnrollment: jest.fn().mockResolvedValue({ options: { challenge: 'abc', rp: { id: 'riders.example.test' } } }),
    completePasskeyEnrollment: jest.fn().mockResolvedValue({ registered: true }),
    removePasskey: jest.fn().mockResolvedValue({ removed: true }),
  };
}
beforeEach(() => { mockAvailable.mockReset().mockReturnValue(true); mockAuthorize.mockReset(); });

test('passkey management remains hidden when absent from the signed configuration or backend', async () => {
  const client = fixture();
  mockAvailable.mockReturnValue(false);
  const first = await render(<RiderPasskeySettings client={client} />);
  expect(client.listPasskeys).not.toHaveBeenCalled();
  await first.unmount();
  mockAvailable.mockReturnValue(true);
  client.listPasskeys.mockRejectedValueOnce(new ApiError(404, {}));
  await render(<RiderPasskeySettings client={client} />);
  expect(screen.queryByText('Add a passkey')).toBeNull();
});

test('enrolls after password confirmation and reloads the account list', async () => {
  const client = fixture();
  client.listPasskeys.mockResolvedValueOnce({ passkeys: [] }).mockResolvedValueOnce({ passkeys: [saved] });
  mockAuthorize.mockResolvedValue({ id: 'example-key' });
  await render(<RiderPasskeySettings client={client} />);
  await fireEvent.press(await screen.findByText('Add a passkey'));
  await fireEvent.changeText(screen.getByLabelText('Rider Comms password'), 'fixture password');
  await fireEvent.press(screen.getByText('Create passkey'));
  expect(client.reauthenticate).toHaveBeenCalledWith('fixture password', expect.anything());
  expect(mockAuthorize).toHaveBeenCalledWith(expect.objectContaining({ challenge: 'abc' }), 'register');
  expect(client.completePasskeyEnrollment).toHaveBeenCalledWith({ id: 'example-key' }, expect.anything());
  expect(await screen.findByText(/Remove passkey 1/)).toBeTruthy();
});

test('requires confirmation to remove and preserves the passkey after wrong password', async () => {
  const client = fixture();
  client.listPasskeys.mockResolvedValue({ passkeys: [saved] });
  client.reauthenticate.mockRejectedValueOnce(new ApiError(401, { error: 'invalid_credentials' }));
  await render(<RiderPasskeySettings client={client} />);
  await fireEvent.press(await screen.findByText(/Remove passkey 1/));
  expect(client.removePasskey).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('Rider Comms password'), 'wrong fixture');
  await fireEvent(screen.getByLabelText('Rider Comms password'), 'submitEditing');
  expect(await screen.findByText('Incorrect password. Try again.')).toBeTruthy();
  expect(client.removePasskey).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('Rider Comms password'), 'correct fixture');
  await fireEvent(screen.getByLabelText('Rider Comms password'), 'submitEditing');
  await waitFor(() => expect(client.removePasskey).toHaveBeenCalledWith('example-key', expect.anything()));
  expect(await screen.findByText('No passkeys added')).toBeTruthy();
});

test('a cancelled prompt and a closed form do not mutate the account', async () => {
  const client = fixture();
  mockAuthorize.mockResolvedValue(null);
  await render(<RiderPasskeySettings client={client} />);
  await fireEvent.press(await screen.findByText('Add a passkey'));
  await fireEvent.changeText(screen.getByLabelText('Rider Comms password'), 'fixture');
  await fireEvent.press(screen.getByText('Create passkey'));
  expect(mockAuthorize).toHaveBeenCalledTimes(1);
  expect(client.completePasskeyEnrollment).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByText('Cancel'));
  expect(screen.queryByLabelText('Rider Comms password')).toBeNull();
});

test('stale completion after leaving settings cannot register a credential', async () => {
  const client = fixture();
  let complete: (value: object) => void = () => undefined;
  mockAuthorize.mockImplementation(() => new Promise(resolve => { complete = resolve; }));
  const view = await render(<RiderPasskeySettings client={client} />);
  await fireEvent.press(await screen.findByText('Add a passkey'));
  await fireEvent.changeText(screen.getByLabelText('Rider Comms password'), 'fixture');
  await fireEvent.press(screen.getByText('Create passkey'));
  expect(mockAuthorize).toHaveBeenCalledTimes(1);
  await view.unmount();
  complete({ id: 'late-fixture' });
  await Promise.resolve();
  expect(client.completePasskeyEnrollment).not.toHaveBeenCalled();
});

test('an unfinished password confirmation cannot change passkeys after leaving Settings', async () => {
  const client = fixture();
  let confirm: (value: object) => void = () => undefined;
  client.reauthenticate.mockImplementation(() => new Promise(resolve => { confirm = resolve; }));
  const view = await render(<RiderPasskeySettings client={client} />);
  await fireEvent.press(await screen.findByText('Add a passkey'));
  await fireEvent.changeText(screen.getByLabelText('Rider Comms password'), 'fixture');
  await fireEvent.press(screen.getByText('Create passkey'));
  await view.unmount();
  confirm({ reauthenticated: true });
  await Promise.resolve();
  expect(client.beginPasskeyEnrollment).not.toHaveBeenCalled();
});

test('an enrollment challenge that completes after leaving Settings cannot show the system prompt', async () => {
  const client = fixture();
  let challenge: (value: object) => void = () => undefined;
  client.beginPasskeyEnrollment.mockImplementation(() => new Promise(resolve => { challenge = resolve; }));
  const view = await render(<RiderPasskeySettings client={client} />);
  await fireEvent.press(await screen.findByText('Add a passkey'));
  await fireEvent.changeText(screen.getByLabelText('Rider Comms password'), 'fixture');
  await fireEvent.press(screen.getByText('Create passkey'));
  await waitFor(() => expect(client.beginPasskeyEnrollment).toHaveBeenCalled());
  await view.unmount();
  challenge({ options: { challenge: 'late-fixture' } });
  await Promise.resolve();
  expect(mockAuthorize).not.toHaveBeenCalled();
});

test('a failed write that may have committed tells the rider to reload instead of retrying silently', async () => {
  const client = fixture();
  mockAuthorize.mockResolvedValue({ id: 'fixture' });
  client.completePasskeyEnrollment.mockRejectedValueOnce(new Error('fixture timeout'));
  await render(<RiderPasskeySettings client={client} />);
  await fireEvent.press(await screen.findByText('Add a passkey'));
  await fireEvent.changeText(screen.getByLabelText('Rider Comms password'), 'fixture');
  await fireEvent.press(screen.getByText('Create passkey'));
  expect(await screen.findByText('Couldn’t confirm the change. Reopen Account and login to check your passkeys.')).toBeTruthy();
  expect(client.completePasskeyEnrollment).toHaveBeenCalledTimes(1);
});

test('an aborted failed removal has no alert or second mutation', async () => {
  const client = fixture();
  client.listPasskeys.mockResolvedValue({ passkeys: [saved] });
  let failed: (error: Error) => void = () => undefined;
  client.removePasskey.mockImplementation(() => new Promise((_resolve, reject) => { failed = reject; }));
  const view = await render(<RiderPasskeySettings client={client} />);
  await fireEvent.press(await screen.findByText(/Remove passkey 1/));
  await fireEvent.changeText(screen.getByLabelText('Rider Comms password'), 'fixture');
  await fireEvent(screen.getByLabelText('Rider Comms password'), 'submitEditing');
  await waitFor(() => expect(client.removePasskey).toHaveBeenCalledTimes(1));
  await view.unmount();
  failed(new Error('fixture cancelled'));
  await Promise.resolve();
  expect(client.removePasskey).toHaveBeenCalledTimes(1);
});
