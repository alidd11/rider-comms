import * as React from 'react';
import { StyleSheet } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ApiError } from '../../src/api/client';
import { CreateRideScreen } from '../../src/screens/CreateRideScreen';

const mockCreateRide = jest.fn();
const mockStartRide = jest.fn();
const mockPreflight = jest.fn();
let mockLockedForSafety = false;
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 34 }) }));
jest.mock('../../src/auth/AuthContext', () => ({ useAuth: () => ({ client: { createRide: mockCreateRide } }) }));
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
  await renderCreate();
  expect(screen.queryByRole('button', { name: 'Create ride' })).toBeNull();
  expect(mockCreateRide).not.toHaveBeenCalled();
});

test('shows a retryable host message after an unexpected failure', async () => {
  mockCreateRide.mockRejectedValueOnce(new Error('Network not responding'));
  await renderCreate();
  await fireEvent.press(screen.getByRole('button', { name: 'Create ride' }));
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Create ride', disabled: false })).toBeTruthy();
});
