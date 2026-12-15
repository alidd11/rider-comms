import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, Platform } from 'react-native';
import type { RiderProfile } from '@rider-comms/shared';
import { NearbyRangeSettings } from '../../src/screens/NearbyRangeSettings';

const mockGetProfile = jest.fn();
const mockUpdateProfile = jest.fn();
const mockClient = { getProfile: mockGetProfile, updateProfile: mockUpdateProfile };
const mockSafety = { lockedForSafety: false, movementState: 'stationary', speedMps: 0 };
let mockRiderId = 'rider';
jest.mock('../../src/auth/AuthContext', () => ({ useAuth: () => ({ client: mockClient, riderId: mockRiderId }) }));
jest.mock('../../src/safety/MovementSafetyContext', () => ({ useMovementSafety: () => mockSafety, useMovementSpeed: () => mockSafety.speedMps }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));

beforeEach(() => {
  jest.resetAllMocks();
  jest.replaceProperty(Platform, 'OS', 'ios');
  mockRiderId = 'rider';
  Object.assign(mockSafety, { lockedForSafety: false, movementState: 'stationary', speedMps: 0 });
  mockGetProfile.mockResolvedValue({ zoneTier: 'free', unitSystem: 'mi', nearbyRangeMiles: null });
});
afterEach(() => jest.restoreAllMocks());

test('hides migration-dependent UI on an older server and on Android', async () => {
  mockGetProfile.mockResolvedValueOnce({ zoneTier: 'free', unitSystem: 'mi' });
  const app = await render(<NearbyRangeSettings />);
  expect(mockGetProfile).toHaveBeenCalledWith('rider');
  expect(screen.queryByText('Nearby Voice range')).toBeNull();
  jest.replaceProperty(Platform, 'OS', 'android');
  await app.rerender(<NearbyRangeSettings />);
  expect(mockGetProfile).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('Nearby Voice range')).toBeNull();
});

test('does not show the narrower choice until the server confirms the save', async () => {
  let confirm!: (profile: Partial<RiderProfile>) => void;
  mockUpdateProfile.mockImplementation(() => new Promise(resolve => { confirm = resolve; }));
  await render(<NearbyRangeSettings />);
  const half = await screen.findByRole('radio', { name: '½ mile' });
  expect(screen.getByRole('radio', { name: '1 mile, plan maximum', selected: true })).toBeTruthy();
  expect(screen.queryByRole('radio', { name: '3 miles' })).toBeNull();
  await fireEvent.press(half);
  expect(mockUpdateProfile).toHaveBeenCalledWith('rider', { nearbyRangeMiles: 0.5 });
  expect(screen.getByText('Saving range…')).toBeTruthy();
  expect(screen.getByRole('radio', { name: '1 mile, plan maximum', selected: true })).toBeTruthy();
  await act(async () => confirm({ zoneTier: 'free', unitSystem: 'mi', nearbyRangeMiles: 0.5 }));
  expect(screen.getByRole('radio', { name: '½ mile', selected: true })).toBeTruthy();
});

test('iPhone can save from a focused page without GPS proof, but cannot save in the background', async () => {
  mockUpdateProfile.mockResolvedValue({ zoneTier: 'free', unitSystem: 'mi', nearbyRangeMiles: 0.5 });
  Object.assign(mockSafety, { lockedForSafety: false, movementState: 'unknown', speedMps: null });
  await render(<NearbyRangeSettings />);
  const choose = async () => fireEvent.press(await screen.findByRole('radio', { name: '½ mile' }));
  AppState.currentState = 'background';
  try {
    await choose();
    expect(mockUpdateProfile).not.toHaveBeenCalled();
    AppState.currentState = 'active';
    await choose();
    expect(mockUpdateProfile).toHaveBeenCalledWith('rider', { nearbyRangeMiles: 0.5 });
  } finally { AppState.currentState = 'active'; }
});

test('reopens and retries a failed read; a failed save keeps the prior range', async () => {
  mockGetProfile.mockRejectedValueOnce(new Error('offline'));
  mockUpdateProfile.mockResolvedValue({ zoneTier: 'free', unitSystem: 'mi' });
  await render(<NearbyRangeSettings />);
  await fireEvent.press(await screen.findByRole('button', { name: 'Retry loading range' }));
  await fireEvent.press(await screen.findByRole('radio', { name: '½ mile' }));
  expect(await screen.findByText(/Couldn’t save your range/)).toBeTruthy();
  expect(screen.getByRole('radio', { name: '1 mile, plan maximum', selected: true })).toBeTruthy();
});

test('formats the confirmed account choice in kilometres and reloads after changing accounts', async () => {
  mockGetProfile.mockResolvedValueOnce({ zoneTier: 'premium', unitSystem: 'km', nearbyRangeMiles: 3 });
  const app = await render(<NearbyRangeSettings />);
  expect(await screen.findByRole('radio', { name: '4.8 km', selected: true })).toBeTruthy();
  mockRiderId = 'other';
  await app.rerender(<NearbyRangeSettings />);
  expect(mockGetProfile).toHaveBeenLastCalledWith('other');
  expect(await screen.findByRole('radio', { name: '1 mile, plan maximum', selected: true })).toBeTruthy();
});
