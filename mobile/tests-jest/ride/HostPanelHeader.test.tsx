import * as React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';
import { HostPanel } from '../../src/ride/HostPanel';
import type { ActiveRide } from '../../src/ride/RideContext';
import { MIN_TOUCH_TARGET, spacing } from '../../src/theme';

let mockRide: ActiveRide | null = null;
const mockTopInset = 59;
const mockClient = { joinRide: jest.fn() };
const mockStartRide = jest.fn();
const mockNavigate = jest.fn();
const mockSetSharedRideRoute = jest.fn(async (_route: null) => true);
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: mockTopInset, bottom: 0 }) }));
jest.mock('../../src/auth/AuthContext', () => ({ useAuth: () => ({ client: mockClient }) }));
jest.mock('../../src/ride/RideContext', () => ({
  useRide: () => ({ activeRide: mockRide, roster: [], shareRideLocation: false, startRide: mockStartRide, setSharedRideRoute: mockSetSharedRideRoute }),
}));
jest.mock('../../src/ride/RecentRides', () => ({ RecentRides: () => null }));
jest.mock('../../src/ride/RideRoster', () => ({ RideRoster: () => null }));
jest.mock('../../src/safety/MovementSafetyContext', () => ({ useMovementSafety: () => ({ lockedForSafety: false }) }));

test('the Ride header keeps its heading and full-size back target in one safe-area row before and after joining', async () => {
  const back = jest.fn();
  const app = await render(<HostPanel onBack={back} backToMenu />);
  async function inspect(backLabel: string) {
    const row = screen.getByTestId('ride-header');
    expect(screen.getByTestId('ride-content-scroll')).not.toContainElement(row);
    const title = within(row).getByRole('header', { name: 'Ride' });
    const backButton = within(row).getByRole('button', { name: backLabel });
    expect(StyleSheet.flatten(row.props.style)).toMatchObject({
      alignItems: 'center', flexDirection: 'row', marginTop: mockTopInset + spacing.lg, minHeight: MIN_TOUCH_TARGET,
    });
    expect(StyleSheet.flatten(title.props.style)?.marginBottom ?? 0).toBe(0);
    expect(StyleSheet.flatten(backButton.props.style)).toMatchObject({ width: MIN_TOUCH_TARGET, height: MIN_TOUCH_TARGET });
    expect(screen.getAllByRole('header', { name: 'Ride' })).toHaveLength(1);
    await fireEvent.press(backButton);
  }
  await inspect('Back to menu');

  mockRide = { rideId: 'ride-one', isHost: false, code: 'ABC234' };
  await app.rerender(<HostPanel onBack={back} />);
  await inspect('Back to map');
  expect(screen.getByText('Ride live')).toBeTruthy();
  expect(screen.getByLabelText('Share my location with this ride')).toBeTruthy();
  expect(back).toHaveBeenCalledTimes(2);

  await app.rerender(<HostPanel />);
  expect(screen.queryByTestId('ride-back')).toBeNull();
  expect(within(screen.getByTestId('ride-header')).getByRole('header', { name: 'Ride' })).toBeTruthy();
});

test('keyboard and Join button cannot submit the same invite twice before render', async () => {
  mockRide = null;
  let resolveJoin!: (ride: { rideId: string }) => void;
  mockClient.joinRide.mockImplementationOnce(() => new Promise((resolve) => { resolveJoin = resolve; }));
  await render(<HostPanel />);
  const input = screen.getByLabelText('Ride invite code');
  await fireEvent.changeText(input, 'ABC234');
  // Invoke the same rendered handlers before React commits the busy UI.
  let fiber = screen.getByRole('button', { name: "Join ride" }).unstable_fiber;
  while (fiber && typeof fiber.memoizedProps?.onPress !== 'function') fiber = fiber.return;
  const press = fiber?.memoizedProps?.onPress;
  expect(press).toBeInstanceOf(Function);
  await act(async () => { void screen.getByLabelText('Ride invite code').props.onSubmitEditing(); void press(); });
  expect(mockClient.joinRide).toHaveBeenCalledTimes(1);
  await act(async () => { resolveJoin({ rideId: 'joined' }); });
  expect(mockStartRide).toHaveBeenCalledWith({ rideId: 'joined', code: 'ABC234', isHost: false }, false);
});

test('iPhone setup and host lobby share scroll geometry while keeping role-specific actions', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  mockRide = null;
  try {
    const view = await render(<HostPanel onBack={jest.fn()} />);
    const getScroll = () => screen.getByTestId('ride-content-scroll');
    const content = StyleSheet.flatten(getScroll().props.contentContainerStyle);
    expect(screen.queryByText('Start or join a ride')).toBeNull();
    expect(screen.getByRole('header', { name: 'Host a ride' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Join ride' })).toBeTruthy();
    mockRide = { rideId: 'ride-one', isHost: true, code: 'ABC234' };
    await view.rerender(<HostPanel onBack={jest.fn()} />);
    expect(StyleSheet.flatten(getScroll().props.contentContainerStyle)).toEqual(content);
    expect(screen.getByRole('button', { name: 'Share invite' })).toBeTruthy();
    expect(screen.getByLabelText('Share my location with this ride')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Join ride' })).toBeNull();
  } finally {
    mockRide = null;
    platform.restore();
  }
});

test('joining on iPhone offers an explicit unchecked location choice', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  try {
    mockRide = null;
    mockClient.joinRide.mockResolvedValueOnce({ rideId: 'opt-in' });
    await render(<HostPanel />);
    await fireEvent.changeText(screen.getByLabelText('Ride invite code'), 'ABC234');
    const share = screen.getByLabelText('Share my live location with this ride');
    expect(share).toHaveProp('value', false);
    await fireEvent(share, 'valueChange', true);
    await fireEvent.press(screen.getByRole('button', { name: 'Join ride' }));
    expect(mockStartRide).toHaveBeenLastCalledWith({ rideId: 'opt-in', code: 'ABC234', isHost: false }, true);
  } finally {
    platform.restore();
  }
});

test('an iPhone guest can see a shared path on the map and only the host can clear it', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  try {
    const sharedRoute = { points: [{ lat: 51.49, lon: -0.1 }, { lat: 51.5, lon: -0.1 }],
      destination: { lat: 51.5, lon: -0.1, label: 'Fixture Road' }, setAt: 1 };
    mockRide = { rideId: 'shared-ride', isHost: false, code: 'ABC234', sharedRoute };
    const view = await render(<HostPanel />);
    expect(screen.getByRole('header', { name: 'Shared route' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Clear shared route' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'View route on map' }));
    expect(mockNavigate).toHaveBeenCalledWith('Tabs', { screen: 'Map', params: {
      segment: 'public', at: expect.any(Number), ...sharedRoute.destination,
    } });
    mockRide = { ...mockRide, isHost: true };
    await view.rerender(<HostPanel />);
    await fireEvent.press(screen.getByRole('button', { name: 'Clear shared route' }));
    expect(mockSetSharedRideRoute).toHaveBeenCalledWith(null);
  } finally {
    mockRide = null;
    platform.restore();
  }
});
