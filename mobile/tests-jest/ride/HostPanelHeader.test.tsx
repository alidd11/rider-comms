import * as React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { HostPanel } from '../../src/ride/HostPanel';
import type { ActiveRide } from '../../src/ride/RideContext';
import { MIN_TOUCH_TARGET, spacing } from '../../src/theme';

let mockRide: ActiveRide | null = null;
const mockTopInset = 59;
const mockClient = {};
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: mockTopInset, bottom: 0 }) }));
jest.mock('../../src/auth/AuthContext', () => ({ useAuth: () => ({ client: mockClient }) }));
jest.mock('../../src/ride/RideContext', () => ({
  useRide: () => ({ activeRide: mockRide, roster: [], shareRideLocation: false }),
}));
jest.mock('../../src/ride/RecentRides', () => ({ RecentRides: () => null }));
jest.mock('../../src/ride/RideRoster', () => ({ RideRoster: () => null }));
jest.mock('../../src/safety/MovementSafetyContext', () => ({ useMovementSafety: () => ({ lockedForSafety: false }) }));

test('the Ride header keeps its heading and full-size back target in one safe-area row before and after joining', async () => {
  const back = jest.fn();
  const app = await render(<HostPanel onBack={back} backToMenu />);
  async function inspect(backLabel: string) {
    const row = screen.getByTestId('ride-header');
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
