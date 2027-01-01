import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, Platform } from 'react-native';
import type { RiderProfile } from '@rider-comms/shared';
import { NearbyRangeSettings } from '../../src/screens/NearbyRangeSettings';

const mockGetProfile = jest.fn();
const mockUpdateProfile = jest.fn();
const mockClient = { getProfile: mockGetProfile, updateProfile: mockUpdateProfile };
const mockSafety = { movementState: 'stationary', speedMps: 0 };
let mockRiderId = 'rider';
let mockFocused = true;
jest.mock('../../src/auth/AuthContext', () => ({ useAuth: () => ({ client: mockClient, riderId: mockRiderId }) }));
jest.mock('../../src/safety/MovementSafetyContext', () => ({ useMovementSafety: () => mockSafety, useMovementSpeed: () => mockSafety.speedMps }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockFocused }));
jest.mock('@expo/vector-icons/Ionicons', () => () => null);

beforeEach(() => {
  jest.resetAllMocks();
  jest.replaceProperty(Platform, 'OS', 'ios');
  mockRiderId = 'rider';
  mockFocused = true;
  Object.assign(mockSafety, { movementState: 'stationary', speedMps: 0 });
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
  expect(screen.getByLabelText('Current range, 1 mile')).toBeTruthy();
  expect(screen.getByLabelText('Plan limit, 1 mile')).toBeTruthy();
  expect(screen.getByText('Selected')).toBeTruthy();
  await fireEvent.press(half);
  expect(mockUpdateProfile).toHaveBeenCalledWith('rider', { nearbyRangeMiles: 0.5 });
  expect(screen.getByText('Saving range…')).toBeTruthy();
  expect(screen.getByRole('radio', { name: '1 mile, plan maximum', selected: true })).toBeTruthy();
  await act(async () => confirm({ zoneTier: 'free', unitSystem: 'mi', nearbyRangeMiles: 0.5 }));
  expect(screen.getByRole('radio', { name: '½ mile', selected: true })).toBeTruthy();
  expect(screen.getByLabelText('Current range, ½ mile')).toBeTruthy();
  expect(screen.getByLabelText('Plan limit, 1 mile')).toBeTruthy();
});

test('iPhone can save from a focused page without GPS proof, but cannot save in the background', async () => {
  mockUpdateProfile.mockResolvedValue({ zoneTier: 'free', unitSystem: 'mi', nearbyRangeMiles: 0.5 });
  Object.assign(mockSafety, { movementState: 'unknown', speedMps: null });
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

test('a failed refocus refresh labels the last confirmed range and prevents choosing against stale plan data', async () => {
  const app = await render(<NearbyRangeSettings />);
  expect(screen.getByLabelText('Current range, 1 mile')).toBeTruthy();
  mockFocused = false;
  await app.rerender(<NearbyRangeSettings />);
  let reject!: (error: Error) => void;
  mockGetProfile.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
  mockFocused = true;
  await app.rerender(<NearbyRangeSettings />);
  expect(screen.getByText('Checking your range…')).toBeTruthy();
  expect(screen.getByLabelText('Last confirmed range, 1 mile')).toBeTruthy();
  expect(screen.getByRole('radio', { name: '½ mile' })).toBeDisabled();
  await act(async () => reject(new Error('offline')));
  expect(screen.getByText(/Couldn’t refresh your range/)).toBeTruthy();
  expect(screen.getByLabelText('Last confirmed plan limit, 1 mile')).toBeTruthy();
  expect(screen.getByRole('radio', { name: '½ mile' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: 'Retry loading range' }));
  expect(screen.getByLabelText('Current range, 1 mile')).toBeTruthy();
  expect(screen.getByRole('radio', { name: '½ mile' })).not.toBeDisabled();
  expect(mockUpdateProfile).not.toHaveBeenCalled();
});

test('selected badges remain accessible on narrow large-text layouts', async () => {
  const rn = jest.requireActual<typeof import('react-native')>('react-native');
  const dimensions = jest.spyOn(rn, 'useWindowDimensions').mockReturnValue({ width: 320, height: 560, scale: 2, fontScale: 1.8 });
  try {
    await render(<NearbyRangeSettings />);
    const selected = screen.getByRole('radio', { name: '1 mile, plan maximum', selected: true });
    expect(selected.props.accessibilityState.checked).toBe(true);
    expect(selected).toHaveStyle({ minHeight: 48, flexWrap: 'wrap' });
    expect(screen.getByLabelText('Plan limit, 1 mile')).toBeTruthy();
  } finally { dimensions.mockRestore(); }
});
