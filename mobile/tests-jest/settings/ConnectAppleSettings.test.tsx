import * as React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { ApiError } from '../../src/api/client';
import { nativeAppleAuthorization } from '../../src/auth/nativeAppleAuthorization';
import { ConnectAppleSettings } from '../../src/screens/ConnectAppleSettings';

jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (callback: () => void) => jest.requireActual<typeof React>('react').useEffect(callback, [callback]),
}));
jest.mock('../../src/auth/nativeAppleAuthorization', () => ({
  nativeAppleAuthorization: { available: jest.fn(), authorize: jest.fn() },
}));

const authorize = jest.mocked(nativeAppleAuthorization.authorize);
const available = jest.mocked(nativeAppleAuthorization.available);
const challengeId = 'a'.repeat(43);
const nonce = 'b'.repeat(43);
const proof = { state: challengeId, identityToken: 'test-id', authorizationCode: 'test-code' };

function mockClient(status: 'ready' | 'connected' | 'unavailable' = 'ready') {
  return {
    appleLinkStatus: jest.fn().mockResolvedValue({ status }),
    reauthenticate: jest.fn().mockResolvedValue({ reauthenticated: true }),
    issueAppleLink: jest.fn().mockResolvedValue({ challengeId, nonce }),
    completeAppleLink: jest.fn().mockResolvedValue({ connected: true }),
  };
}
beforeEach(() => {
  jest.clearAllMocks();
  available.mockResolvedValue(true);
  authorize.mockResolvedValue(proof);
});

async function submit(client = mockClient()) {
  const component = await render(<ConnectAppleSettings client={client} />);
  await fireEvent.press(await component.findByRole('button', { name: 'Connect Apple' }));
  await fireEvent.changeText(component.getByLabelText('Rider Comms password'), 'test-password');
  await fireEvent.press(component.getByRole('button', { name: 'Continue with Apple' }));
  return component;
}

test('requires explicit tap and password, then links without asking Apple for email', async () => {
  const client = mockClient();
  const component = await submit(client);
  await component.findByText('Sign in with Apple connected');
  expect(client.reauthenticate).toHaveBeenCalledWith('test-password', expect.anything());
  expect(client.reauthenticate.mock.invocationCallOrder[0]).toBeLessThan(client.issueAppleLink.mock.invocationCallOrder[0]!);
  expect(authorize).toHaveBeenCalledWith({ nonce, state: challengeId, requestEmail: false });
  expect(client.completeAppleLink).toHaveBeenCalledTimes(1);
  expect(component.queryByRole('button', { name: 'Connect Apple' })).toBeNull();
});

test('already connected is read-only, and server-denied state exposes no action', async () => {
  const component = await render(<ConnectAppleSettings client={mockClient('connected')} />);
  await component.findByText('Sign in with Apple connected');
  expect(component.queryByRole('button', { name: 'Connect Apple' })).toBeNull();
  const unavailable = mockClient('unavailable');
  await component.rerender(<ConnectAppleSettings client={unavailable} />);
  await waitFor(() => expect(unavailable.appleLinkStatus).toHaveBeenCalled());
  expect(component.queryByText('Sign in with Apple connected')).toBeNull();
  expect(component.queryByRole('button', { name: 'Connect Apple' })).toBeNull();
});

test('wrong password never opens the Apple sheet or issues a challenge', async () => {
  const client = mockClient();
  client.reauthenticate.mockRejectedValue(new ApiError(401, { error: 'invalid_credentials' }));
  const component = await submit(client);
  await component.findByText('Incorrect password. Try again.');
  expect(client.issueAppleLink).not.toHaveBeenCalled();
  expect(authorize).not.toHaveBeenCalled();
});

test('Apple cancellation is quiet, clears the password, and does not redeem', async () => {
  const client = mockClient();
  authorize.mockRejectedValueOnce({ code: 'ERR_REQUEST_CANCELED' });
  const component = await submit(client);
  await component.findByRole('button', { name: 'Continue with Apple' });
  expect(component.getByLabelText('Rider Comms password').props.value).toBe('');
  expect(component.queryByRole('alert')).toBeNull();
  expect(client.completeAppleLink).not.toHaveBeenCalled();
});

test('an old session cannot submit a native sheet result after the account changes', async () => {
  const client = mockClient();
  let resolve!: (value: typeof proof) => void;
  authorize.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
  const component = await submit(client);
  await waitFor(() => expect(authorize).toHaveBeenCalled());
  await component.rerender(<ConnectAppleSettings client={mockClient('unavailable')} />);
  await act(async () => { resolve(proof); });
  expect(client.completeAppleLink).not.toHaveBeenCalled();
  expect(component.queryByText('Sign in with Apple connected')).toBeNull();
});

test('closing the password sheet clears the password and reopening submits only the new input', async () => {
  const client = mockClient();
  const component = await render(<ConnectAppleSettings client={client} />);
  await fireEvent.press(await component.findByRole('button', { name: 'Connect Apple' }));
  await fireEvent.changeText(component.getByLabelText('Rider Comms password'), 'discarded-fixture');
  await fireEvent.press(component.getByRole('button', { name: 'Cancel' }));
  expect(component.queryByLabelText('Rider Comms password')).toBeNull();
  expect(client.reauthenticate).not.toHaveBeenCalled();
  await fireEvent.press(component.getByRole('button', { name: 'Connect Apple' }));
  expect(component.getByLabelText('Rider Comms password').props.value).toBe('');
  await fireEvent.changeText(component.getByLabelText('Rider Comms password'), 'new-fixture');
  await fireEvent(component.getByLabelText('Rider Comms password'), 'submitEditing');
  await component.findByText('Sign in with Apple connected');
  expect(client.reauthenticate).toHaveBeenCalledWith('new-fixture', expect.anything());
  expect(client.completeAppleLink).toHaveBeenCalledTimes(1);
});
