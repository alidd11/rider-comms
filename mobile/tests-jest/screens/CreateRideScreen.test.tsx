import * as React from 'react';
import { Alert, AppState, Platform, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ApiError } from '../../src/api/client';
import { CreateRideScreen } from '../../src/screens/CreateRideScreen';

const mockCreateRide = jest.fn();
const mockGetRideHostAllowance = jest.fn();
const mockRideClient = { createRide: mockCreateRide, getRideHostAllowance: mockGetRideHostAllowance };
const mockStartRide = jest.fn();
const mockPreflight = jest.fn();
let mockLockedForSafety = false;
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, left: 12, right: 14, bottom: 34 }) }));
jest.mock('../../src/auth/AuthContext', () => ({ useAuth: () => ({ client: mockRideClient }) }));
jest.mock('../../src/ride/RideContext', () => ({ useRide: () => ({ startRide: mockStartRide }) }));
jest.mock('../../src/safety/MovementSafetyContext', () => ({ useMovementSafety: () => ({ lockedForSafety: mockLockedForSafety }) }));
jest.mock('../../src/safety/RideSafeSurface', () => ({ RideSafeSurface: () => null }));
jest.mock('../../src/audio/microphone', () => ({
  preflightVoiceMicrophone: () => mockPreflight(),
  microphoneErrorMessage: () => 'Microphone unavailable',
}));

async function renderCreate() {
  const goBack = jest.fn();
  await render(<CreateRideScreen {...{ navigation: { goBack } } as unknown as React.ComponentProps<typeof CreateRideScreen>} />);
  return goBack;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockLockedForSafety = false;
  mockPreflight.mockResolvedValue(undefined);
  mockGetRideHostAllowance.mockResolvedValue({ mode: 'limited', remaining: 2, limit: 2, resetsOn: '2026-06-01' });
  mockCreateRide.mockResolvedValue({ rideId: 'hosted', code: 'ABC234' });
});

test('hosting scrolls on short screens and ignores two immediate submissions', async () => {
  const goBack = await renderCreate();
  const scroll = screen.getByTestId('host-ride-scroll');
  expect(StyleSheet.flatten(scroll.props.contentContainerStyle)).toMatchObject({ flexGrow: 1, paddingBottom: 58 });
  // Invoke the same rendered handlers before React commits the busy UI.
  let fiber = screen.getByRole('button', { name: "Create ride" }).unstable_fiber;
  while (fiber && typeof fiber.memoizedProps?.onPress !== 'function') fiber = fiber.return;
  const press = fiber?.memoizedProps?.onPress;
  expect(press).toBeInstanceOf(Function);
  await act(async () => { void press(); void press(); });
  expect(mockPreflight).toHaveBeenCalledTimes(1);
  expect(mockCreateRide).toHaveBeenCalledTimes(1);
  expect(mockStartRide).toHaveBeenCalledWith({ rideId: 'hosted', code: 'ABC234', isHost: true }, false);
  expect(goBack).toHaveBeenCalledTimes(1);
});

test('an unspecified host refusal does not tell the rider they could not join', async () => {
  mockCreateRide.mockRejectedValueOnce(new ApiError(403, { error: 'forbidden' }));
  const goBack = await renderCreate();
  await fireEvent.press(screen.getByRole('button', { name: 'Create ride' }));
  expect(screen.getByText('You can’t start a ride right now.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Create ride', disabled: false })).toBeTruthy();
  expect(goBack).not.toHaveBeenCalled();
});

test('a failed microphone check keeps the host form available without creating a ride', async () => {
  mockPreflight.mockRejectedValueOnce(new Error('Denied'));
  await renderCreate();
  await fireEvent.press(screen.getByRole('button', { name: 'Create ride' }));
  expect(screen.getByText('Microphone unavailable')).toBeTruthy();
  expect(mockCreateRide).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Create ride', disabled: false })).toBeTruthy();
});

test('moving riders cannot open the host form', async () => {
  mockLockedForSafety = true;
  const goBack = await renderCreate();
  expect(screen.queryByRole('button', { name: 'Create ride' })).toBeNull();
  expect(screen.queryByTestId('host-ride-action')).toBeNull();
  expect(mockCreateRide).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Go back' }));
  expect(goBack).toHaveBeenCalledTimes(1);
});

test('shows a retryable host message after an unexpected failure', async () => {
  mockCreateRide.mockRejectedValueOnce(new Error('Network not responding'));
  await renderCreate();
  await fireEvent.press(screen.getByRole('button', { name: 'Create ride' }));
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Create ride', disabled: false })).toBeTruthy();
});

test('the Free hosting limit explains the reset and that invites still work', async () => {
  mockCreateRide.mockRejectedValueOnce(new ApiError(403, { error: 'free_ride_host_limit_reached' }));
  const goBack = await renderCreate();
  await fireEvent.press(screen.getByRole('button', { name: 'Create ride' }));
  expect(screen.getByRole('alert')).toHaveTextContent(/You’ve hosted 2 group rides this month. You can still join a friend’s ride. Hosting resets on the 1st \(UK time\)\./);
  expect(mockStartRide).not.toHaveBeenCalled();
  expect(goBack).not.toHaveBeenCalled();
});


test('shows the remaining Free rides and the server’s UK reset date', async () => {
  mockGetRideHostAllowance.mockResolvedValueOnce({ mode: 'limited', remaining: 1, limit: 2, resetsOn: '2026-06-01' });
  await renderCreate();
  expect(await screen.findByText('1 of 2 Free rides left to host. Resets 1 June 2026 (UK time). You can still join with a code.')).toBeTruthy();
});

test('shows a live loading status without inventing a remaining count', async () => {
  let complete!: (value: unknown) => void;
  mockGetRideHostAllowance.mockReturnValueOnce(new Promise((resolve) => { complete = resolve; }));
  await renderCreate();
  expect(screen.getByText('Checking hosting allowance…')).toBeTruthy();
  expect(screen.queryByText(/Free rides left/)).toBeNull();
  await act(async () => complete({ mode: 'unlimited' }));
  expect(await screen.findByText('Your plan has no monthly hosting cap.')).toBeTruthy();
});

test('rechecks an exhausted allowance without POST or microphone access and keeps joining reachable', async () => {
  mockGetRideHostAllowance.mockResolvedValueOnce({ mode: 'limited', remaining: 0, limit: 2, resetsOn: '2026-06-01' });
  const goBack = await renderCreate();
  expect(await screen.findByText(/0 of 2 Free rides left/)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Check allowance' }));
  expect(mockCreateRide).not.toHaveBeenCalled();
  expect(mockPreflight).not.toHaveBeenCalled();
  expect(await screen.findByText(/2 of 2 Free rides left/)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Back to Join a ride' }));
  expect(goBack).toHaveBeenCalledTimes(1);
});

test('keeps hosting and Join accessible offline without guessing the allowance', async () => {
  mockGetRideHostAllowance.mockRejectedValueOnce(new ApiError(404, { error: 'not_found' }));
  await renderCreate();
  expect(await screen.findByText(/Couldn’t check hosting allowance/)).toBeTruthy();
  expect(screen.queryByText(/Free rides left/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Create ride' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Back to Join a ride' })).toBeEnabled();
  await fireEvent.press(screen.getByRole('button', { name: 'Check again' }));
  expect(await screen.findByText(/2 of 2 Free rides left/)).toBeTruthy();
});

test.each([null, {}, { mode: 'limited' }, { mode: 'limited', limit: 2.5, remaining: 0, resetsOn: '2026-06-01' },
  { mode: 'limited', limit: 0, remaining: 0, resetsOn: '2026-06-01' }, { mode: 'limited', limit: 2, remaining: '0', resetsOn: '2026-06-01' },
  { mode: 'limited', limit: 2, remaining: 2.5, resetsOn: '2026-06-01' }, { mode: 'limited', limit: 2, remaining: -1, resetsOn: '2026-06-01' },
  { mode: 'limited', limit: 2, remaining: 3, resetsOn: null }, { mode: 'limited', limit: 2, remaining: 1, resetsOn: undefined },
  { mode: 'limited', limit: 2, remaining: 1, resetsOn: '2026-06-10' }, { mode: 'limited', limit: 2, remaining: 1, resetsOn: '2026-13-01' },
])('does not display an invented hosting balance for invalid data (%j)', async (snapshot) => {
  mockGetRideHostAllowance.mockResolvedValueOnce(snapshot);
  await renderCreate();
  expect(await screen.findByText(/Couldn’t check hosting allowance/)).toBeTruthy();
});

test('keeps a sticky host header and puts the verified allowance on the same surface as Create', async () => {
  const goBack = await renderCreate();
  const header = screen.getByTestId('host-ride-header');
  const scroll = screen.getByTestId('host-ride-scroll');
  expect(header).toHaveStyle({ paddingTop: 75 });
  expect(header).toContainElement(screen.getByRole('header', { name: 'Host a ride' }));
  expect(scroll).not.toContainElement(header);
  const action = screen.getByTestId('host-ride-action');
  expect(action).toContainElement(screen.getByRole('header', { name: 'Hosting allowance' }));
  expect(action).toContainElement(screen.getByText(/2 of 2 Free rides left/));
  expect(action).toContainElement(screen.getByRole('button', { name: 'Create ride' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Go back' }));
  expect(goBack).toHaveBeenCalledTimes(1);
});

test('foreground refresh discards an old allowance response instead of showing a guessed balance', async () => {
  let settle!: (value: unknown) => void;
  mockGetRideHostAllowance.mockReturnValueOnce(new Promise((resolve) => { settle = resolve; }));
  await renderCreate();
  expect(screen.getByText('Checking hosting allowance…')).toBeTruthy();
  const oldRequest = mockGetRideHostAllowance.mock.calls[0]![0] as AbortSignal;
  const calls = (AppState.addEventListener as jest.Mock).mock.calls;
  const foreground = calls[calls.length - 1]![1] as (state: string) => void;
  await act(() => foreground('active'));
  expect(oldRequest.aborted).toBe(true);
  expect(await screen.findByText(/2 of 2 Free rides left/)).toBeTruthy();
  await act(() => settle({ mode: 'limited', remaining: 0, limit: 2, resetsOn: '2026-06-01' }));
  expect(screen.queryByText(/0 of 2 Free rides left/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Create ride' })).toBeEnabled();
});

test('iPhone hosting preserves the optional choice and reports a ride that started without sharing', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    mockStartRide.mockResolvedValueOnce(false);
    const back = await renderCreate();
    const share = screen.getByLabelText('Share my live location with this ride');
    expect(share).toHaveProp('value', false);
    await fireEvent(share, 'valueChange', true);
    await fireEvent.press(screen.getByRole('button', { name: 'Create ride' }));
    expect(mockStartRide).toHaveBeenCalledWith({ rideId: 'hosted', code: 'ABC234', isHost: true }, true);
    expect(back).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledWith('Location not shared', expect.any(String));
  } finally {
    platform.restore();
    alert.mockRestore();
  }
});
