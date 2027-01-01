import * as React from 'react';
import { Pressable, Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ApiError } from '../../src/api/client';
import { useAccountConfirmation } from '../../src/screens/useAccountConfirmation';

const mockDelete = jest.fn();
const mockAuthorize = jest.fn();
const mockExportFile = jest.fn();
const mockPreview = jest.fn();
const mockGetMe = jest.fn();
const mockClient = {
  getMe: mockGetMe,
  reauthenticate: jest.fn(),
  issueAppleStepUp: jest.fn(),
  completeAppleStepUp: jest.fn(),
  exportAccountData: jest.fn(),
};
jest.mock('../../src/auth/nativeAppleAuthorization', () => ({
  nativeAppleAuthorization: { available: async () => true, authorize: (...args: unknown[]) => mockAuthorize(...args) },
}));
jest.mock('../../src/security/accountExportFiles', () => ({
  createTemporaryAccountExport: (...args: unknown[]) => mockExportFile(...args),
}));

function Harness({ client = mockClient }: { client?: typeof mockClient }) {
  const { startSensitiveAction, renderConfirmation } = useAccountConfirmation(client, mockDelete);
  return <>
    <Pressable onPress={() => startSensitiveAction('delete')}><Text>Test delete trigger</Text></Pressable>
    <Pressable onPress={() => startSensitiveAction('export')}><Text>Test export trigger</Text></Pressable>
    {renderConfirmation()}
  </>;
}

async function startAction(label: string) {
  await render(<Harness />);
  await fireEvent.press(screen.getByText(label === 'Delete account' ? 'Test delete trigger' : 'Test export trigger'));
  await act(async () => {});
}
beforeEach(() => {
  jest.clearAllMocks();
  mockClient.reauthenticate.mockResolvedValue({ reauthenticated: true });
  mockClient.issueAppleStepUp.mockResolvedValue({ challengeId: 'x'.repeat(43), nonce: 'y'.repeat(43) });
  mockClient.completeAppleStepUp.mockResolvedValue({ reauthenticated: true });
  mockAuthorize.mockResolvedValue({ state: 'x'.repeat(43), identityToken: 'fixture-id', authorizationCode: 'fixture-code' });
  mockPreview.mockResolvedValue(undefined);
  mockExportFile.mockResolvedValue({ preview: mockPreview, canPreview: async () => true, delete: jest.fn() });
  mockClient.exportAccountData.mockResolvedValue({ sample: true });
});
afterEach(() => jest.restoreAllMocks());

test('Apple deletion confirms the Apple identity and does not prompt for a password', async () => {
  mockGetMe.mockResolvedValue({ confirmationMethod: 'apple' });
  await startAction('Delete account');
  expect(screen.queryByLabelText('Account password for deletion')).toBeNull();
  await fireEvent.press(screen.getByText('Continue with Apple'));
  expect(mockAuthorize).toHaveBeenCalledWith({ nonce: 'y'.repeat(43), state: 'x'.repeat(43), requestEmail: false });
  expect(mockClient.completeAppleStepUp).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'step_up' }), expect.anything());
  expect(mockDelete).toHaveBeenCalledTimes(1);
  expect(mockClient.reauthenticate).not.toHaveBeenCalled();
});

test('an older server still uses password confirmation before export', async () => {
  mockGetMe.mockResolvedValue({});
  await startAction('Download my data');
  await fireEvent.changeText(screen.getByLabelText('Account password for data download'), 'fixture-password');
  await fireEvent.press(screen.getByRole('button', { name: 'Download my data' }));
  expect(mockClient.reauthenticate).toHaveBeenCalledWith('fixture-password');
  expect(mockClient.exportAccountData).toHaveBeenCalled();
  expect(mockPreview).toHaveBeenCalledWith(expect.objectContaining({ mimeType: 'application/json' }));
  expect(mockAuthorize).not.toHaveBeenCalled();
});

test('cancelling the Apple sheet leaves the account intact', async () => {
  mockGetMe.mockResolvedValue({ confirmationMethod: 'apple' });
  mockAuthorize.mockRejectedValue({ code: 'ERR_REQUEST_CANCELED' });
  await startAction('Delete account');
  await fireEvent.press(screen.getByText('Continue with Apple'));
  expect(mockDelete).not.toHaveBeenCalled();
  expect(mockClient.completeAppleStepUp).not.toHaveBeenCalled();
});

test('can cancel when the app cannot determine a safe confirmation method', async () => {
  mockGetMe.mockResolvedValue({ confirmationMethod: null });
  await startAction('Delete account');
  expect(screen.getByText(/Couldn’t check your sign-in method/)).toBeTruthy();
  await fireEvent.press(screen.getByText('Cancel'));
  expect(screen.queryByText(/Couldn’t check your sign-in method/)).toBeNull();
  expect(mockDelete).not.toHaveBeenCalled();
});

test('an unsuccessful Apple confirmation never calls deletion', async () => {
  mockGetMe.mockResolvedValue({ confirmationMethod: 'apple' });
  mockClient.completeAppleStepUp.mockRejectedValueOnce(new Error('fixture rejection'));
  await startAction('Delete account');
  await fireEvent.press(screen.getByText('Continue with Apple'));
  expect(screen.getByRole('alert')).toHaveTextContent(/Couldn’t confirm with Apple/);
  expect(mockDelete).not.toHaveBeenCalled();
});

test('a password rejection does not export data', async () => {
  mockGetMe.mockResolvedValue({ confirmationMethod: 'password' });
  mockClient.reauthenticate.mockRejectedValueOnce(new ApiError(401, { error: 'invalid_credentials' }));
  await startAction('Download my data');
  await fireEvent.changeText(screen.getByLabelText('Account password for data download'), 'wrong-fixture');
  await fireEvent.press(screen.getByRole('button', { name: 'Download my data' }));
  expect(screen.getByRole('alert')).toHaveTextContent(/Incorrect password/);
  expect(mockClient.exportAccountData).not.toHaveBeenCalled();
});

test('removes an unviewable export instead of leaving the private file behind', async () => {
  mockGetMe.mockResolvedValue({ confirmationMethod: 'apple' });
  const remove = jest.fn();
  mockExportFile.mockResolvedValueOnce({ canPreview: async () => false, preview: mockPreview, delete: remove });
  await startAction('Download my data');
  await fireEvent.press(screen.getByText('Continue with Apple'));
  expect(screen.getByRole('alert')).toHaveTextContent(/Couldn’t open your account-data file/);
  expect(remove).toHaveBeenCalledTimes(1);
  expect(mockPreview).not.toHaveBeenCalled();
});

test('an unreachable account endpoint fails closed', async () => {
  mockGetMe.mockRejectedValueOnce(new Error('fixture connection issue'));
  await startAction('Delete account');
  expect(screen.getByText(/Couldn’t check your sign-in method/)).toBeTruthy();
  expect(screen.queryByText('Continue with Apple')).toBeNull();
  expect(mockDelete).not.toHaveBeenCalled();
});

test('an account client refresh closes a pending Apple confirmation and ignores its late result', async () => {
  mockGetMe.mockResolvedValue({ confirmationMethod: 'apple' });
  let finishOldApple!: (proof: { state: string; identityToken: string; authorizationCode: string }) => void;
  mockAuthorize.mockImplementationOnce(() => new Promise((resolve) => { finishOldApple = resolve; }));
  const view = await render(<Harness />);
  await fireEvent.press(screen.getByText('Test delete trigger'));
  await fireEvent.press(screen.getByText('Continue with Apple'));
  expect(screen.getByText('Confirming…')).toBeTruthy();
  expect(mockAuthorize).toHaveBeenCalledTimes(1);

  let finishPassword!: (confirmation: { reauthenticated: true }) => void;
  const refreshed = {
    ...mockClient,
    getMe: jest.fn().mockResolvedValue({ confirmationMethod: 'password' }),
    reauthenticate: jest.fn(() => new Promise((resolve) => { finishPassword = resolve; })),
  };
  await view.rerender(<Harness client={refreshed} />);
  expect(screen.queryByText('Confirming…')).toBeNull();
  await fireEvent.press(screen.getByText('Test delete trigger'));
  await fireEvent.changeText(screen.getByLabelText('Account password for deletion'), 'fixture-password');
  await fireEvent.press(screen.getByText('Delete account permanently'));

  await act(async () => { finishOldApple({ state: 'x'.repeat(43), identityToken: 'fixture-id', authorizationCode: 'fixture-code' }); });
  expect(mockClient.completeAppleStepUp).not.toHaveBeenCalled();
  expect(mockDelete).not.toHaveBeenCalled();
  expect(screen.getByText('Confirming…')).toBeTruthy();
  await act(async () => { finishPassword({ reauthenticated: true }); });
  expect(mockDelete).toHaveBeenCalledTimes(1);
});

test('a changed account session removes an export created before late preview capability resolves', async () => {
  mockGetMe.mockResolvedValue({ confirmationMethod: 'password' });
  let resolvePreview!: (value: boolean) => void;
  const remove = jest.fn();
  const previewCapability = jest.fn(() => new Promise<boolean>((resolve) => { resolvePreview = resolve; }));
  mockExportFile.mockResolvedValueOnce({ canPreview: previewCapability, preview: mockPreview, delete: remove });
  const view = await render(<Harness />);
  await fireEvent.press(screen.getByText('Test export trigger'));
  await fireEvent.changeText(screen.getByLabelText('Account password for data download'), 'fixture-password');
  await fireEvent.press(screen.getByRole('button', { name: 'Download my data' }));
  expect(previewCapability).toHaveBeenCalledTimes(1);
  await view.rerender(<Harness client={{ ...mockClient, getMe: jest.fn().mockResolvedValue({ confirmationMethod: 'password' }) }} />);
  await act(async () => { resolvePreview(true); });
  expect(remove).toHaveBeenCalledTimes(1);
  expect(mockPreview).not.toHaveBeenCalled();
});

test('a late file creation is cleaned before any preview checks in a changed session', async () => {
  mockGetMe.mockResolvedValue({ confirmationMethod: 'password' });
  const remove = jest.fn();
  const previewCapability = jest.fn().mockResolvedValue(true);
  const exportFile = { canPreview: previewCapability, preview: mockPreview, delete: remove };
  let finishCreation!: (value: typeof exportFile) => void;
  mockExportFile.mockImplementationOnce(() => new Promise<typeof exportFile>(resolve => { finishCreation = resolve; }));

  const view = await render(<Harness />);
  await fireEvent.press(screen.getByText('Test export trigger'));
  await fireEvent.changeText(screen.getByLabelText('Account password for data download'), 'fixture-password');
  await fireEvent.press(screen.getByRole('button', { name: 'Download my data' }));
  expect(mockExportFile).toHaveBeenCalledTimes(1);

  await view.rerender(<Harness client={{ ...mockClient, getMe: jest.fn().mockResolvedValue({ confirmationMethod: 'password' }) }} />);
  await act(async () => { finishCreation(exportFile); });
  expect(previewCapability).not.toHaveBeenCalled();
  expect(mockPreview).not.toHaveBeenCalled();
  expect(remove).toHaveBeenCalledTimes(1);
});

test('a changed session retires an export during the final preview check', async () => {
  mockGetMe.mockResolvedValue({ confirmationMethod: 'password' });
  let finishCapability!: (value: boolean) => void;
  const remove = jest.fn();
  const previewCapability = jest.fn()
    .mockResolvedValueOnce(true)
    .mockImplementationOnce(() => new Promise<boolean>(resolve => { finishCapability = resolve; }));
  mockExportFile.mockResolvedValueOnce({ canPreview: previewCapability, preview: mockPreview, delete: remove });

  const view = await render(<Harness />);
  await fireEvent.press(screen.getByText('Test export trigger'));
  await fireEvent.changeText(screen.getByLabelText('Account password for data download'), 'fixture-password');
  await fireEvent.press(screen.getByRole('button', { name: 'Download my data' }));
  expect(previewCapability).toHaveBeenCalledTimes(2);

  const renewed = { ...mockClient, getMe: jest.fn().mockResolvedValue({ confirmationMethod: 'password' }) };
  await view.rerender(<Harness client={renewed} />);
  await fireEvent.press(screen.getByText('Test delete trigger'));
  expect(screen.getByLabelText('Account password for deletion')).toBeTruthy();
  await act(async () => { finishCapability(true); });
  expect(mockPreview).not.toHaveBeenCalled();
  expect(remove).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText('Account password for deletion')).toBeTruthy();
});

test('an already-opened preview completing late cannot dismiss a renewed account confirmation', async () => {
  mockGetMe.mockResolvedValue({ confirmationMethod: 'password' });
  let finishPreview!: () => void;
  mockPreview.mockImplementationOnce(() => new Promise<void>(resolve => { finishPreview = resolve; }));
  const view = await render(<Harness />);
  await fireEvent.press(screen.getByText('Test export trigger'));
  await fireEvent.changeText(screen.getByLabelText('Account password for data download'), 'fixture-password');
  await fireEvent.press(screen.getByRole('button', { name: 'Download my data' }));
  expect(mockPreview).toHaveBeenCalledTimes(1);

  const renewed = { ...mockClient, getMe: jest.fn().mockResolvedValue({ confirmationMethod: 'password' }) };
  await view.rerender(<Harness client={renewed} />);
  await fireEvent.press(screen.getByText('Test delete trigger'));
  expect(screen.getByLabelText('Account password for deletion')).toBeTruthy();
  await act(async () => { finishPreview(); });
  expect(screen.getByLabelText('Account password for deletion')).toBeTruthy();
  expect(mockDelete).not.toHaveBeenCalled();
});

test('a malformed overlong input event cannot send a confirmation request', async () => {
  mockGetMe.mockResolvedValue({ confirmationMethod: 'password' });
  await startAction('Download my data');
  // The native length clamp is also enforced in the action handler: an
  // unexpected input event must not send a value outside that contract.
  await fireEvent.changeText(screen.getByLabelText('Account password for data download'), 'x'.repeat(129));
  await fireEvent.press(screen.getByRole('button', { name: 'Download my data' }));
  expect(mockClient.reauthenticate).not.toHaveBeenCalled();
  expect(mockClient.exportAccountData).not.toHaveBeenCalled();
});
