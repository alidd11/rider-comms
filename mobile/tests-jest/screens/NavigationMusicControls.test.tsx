import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { MusicSnapshot } from '../../src/audio/musicPlayback';
import { NavigationMusicControls } from '../../src/screens/NavigationMusicControls';
import { NavigationTripSummary } from '../../src/screens/NavigationOverlay';

const mockRemove = jest.fn();
const mockAuthorize = jest.fn();
const mockSnapshot = jest.fn();
const mockControl = jest.fn();
let mockListener: ((state: MusicSnapshot) => void) | undefined;
const mockBridge = {
  snapshot: mockSnapshot, authorize: mockAuthorize, control: mockControl,
  addListener: jest.fn((_event, listener) => { mockListener = listener; return { remove: mockRemove }; }),
};
let mockAvailable = true;
jest.mock('../../src/screens/useInAppNavigation', () => ({ ROUTE_UPDATED_NOTICE: 'Route updated.' }));
jest.mock('../../src/audio/musicPlayback', () => ({ iosMusicPlayer: () => mockAvailable ? mockBridge : null }));

beforeEach(() => {
  jest.clearAllMocks();
  mockAvailable = true;
  mockSnapshot.mockResolvedValue({ status: 'unrequested' });
  mockAuthorize.mockResolvedValue({ status: 'ready', title: 'Track one', artist: 'Artist', playing: true });
});

test('waits for explicit permission, then passes playback instructions to the phone', async () => {
  mockControl.mockResolvedValue({ status: 'ready', title: 'Track two', artist: 'Artist', playing: true });
  const view = await render(<NavigationMusicControls />);
  expect(mockSnapshot).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Apple Music' }));
  expect(mockAuthorize).not.toHaveBeenCalled();
  await fireEvent.press(await screen.findByRole('button', { name: 'Allow music controls' }));
  expect(await screen.findByText('Track one')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Next track' }));
  expect(mockControl).toHaveBeenCalledWith('next');
  expect(await screen.findByText('Track two')).toBeTruthy();
  await act(() => mockListener?.({ status: 'ready', title: 'Track two', artist: 'Artist', playing: false }));
  await fireEvent.press(screen.getByRole('button', { name: 'Play music' }));
  expect(mockControl).toHaveBeenCalledWith('play');
  await view.unmount();
  expect(mockRemove).toHaveBeenCalledTimes(1);
});

test('no Music button on builds without the native module', async () => {
  mockAvailable = false;
  await render(<NavigationMusicControls />);
  expect(screen.queryByText('Apple Music')).toBeNull();
});

test('explains an empty queue or denied permission without starting music', async () => {
  mockSnapshot.mockResolvedValueOnce({ status: 'empty' }).mockResolvedValueOnce({ status: 'denied' });
  await render(<NavigationMusicControls />);
  await fireEvent.press(screen.getByRole('button', { name: 'Apple Music' }));
  expect(await screen.findByText(/Start a track/)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Apple Music' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Apple Music' }));
  expect(await screen.findByText(/Music access is off/)).toBeTruthy();
  expect(mockControl).not.toHaveBeenCalled();
});

test('offers a retry if Apple Music cannot be read', async () => {
  mockSnapshot.mockRejectedValueOnce(new Error('media unavailable')).mockResolvedValueOnce({ status: 'empty' });
  await render(<NavigationMusicControls />);
  await fireEvent.press(screen.getByRole('button', { name: 'Apple Music' }));
  await fireEvent.press(await screen.findByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(screen.getByText(/Start a track/)).toBeTruthy());
});

test('trip details hide Apple Music and end observation when parked eligibility is lost', async () => {
  const summary = { bottomPadding: 8, arrivalLabel: '12:00', remainingSeconds: 120, remainingMeters: 1000, unitSystem: 'mi' as const, onHeight: jest.fn(), onEnd: jest.fn() };
  const details = { upcomingSteps: [], destinationLabel: 'Destination', onAddStop: jest.fn(), onShareEta: jest.fn() };
  const app = await render(<NavigationTripSummary {...summary} tripDetails={{ ...details, allowMusicControls: true }} />);
  expect(screen.queryByText('Apple Music')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Show trip details' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Apple Music' }));
  expect(await screen.findByText('Allow music controls')).toBeTruthy();
  await app.rerender(<NavigationTripSummary {...summary} tripDetails={{ ...details, allowMusicControls: false }} />);
  expect(screen.queryByText('Apple Music')).toBeNull();
  expect(mockRemove).toHaveBeenCalledTimes(1);
  expect(mockAuthorize).not.toHaveBeenCalled();
});
