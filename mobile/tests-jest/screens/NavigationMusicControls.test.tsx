import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, Linking } from 'react-native';
import type { MusicSnapshot } from '../../src/audio/musicPlayback';
import { NavigationMusicControls } from '../../src/screens/NavigationMusicControls';
import { NavigationControls } from '../../src/screens/NavigationOverlay';

const mockRemove = jest.fn();
const mockAuthorize = jest.fn();
const mockSnapshot = jest.fn();
const mockControl = jest.fn();
const mockLibrary = jest.fn();
const mockPlaylist = jest.fn();
let mockListener: ((state: MusicSnapshot) => void) | undefined;
const mockBridge = {
  snapshot: mockSnapshot, authorize: mockAuthorize, control: mockControl,
  libraryPlaylists: mockLibrary, playPlaylist: mockPlaylist,
  addListener: jest.fn((_event, listener) => { mockListener = listener; return { remove: mockRemove }; }),
};
let mockAvailable = true;
jest.mock('../../src/screens/useInAppNavigation', () => ({ ROUTE_UPDATED_NOTICE: 'Route updated.' }));
jest.mock('../../src/audio/musicPlayback', () => ({ iosMusicPlayer: () => mockAvailable ? mockBridge : null }));

beforeEach(() => {
  jest.clearAllMocks();
  mockAvailable = true;
  mockLibrary.mockResolvedValue([]);
  mockPlaylist.mockResolvedValue({ status: 'ready', title: 'Road track', artist: 'Artist', playing: true });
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
  expect(screen.queryByRole('button', { name: 'Apple Music' })).toBeNull();
});

test('explains an empty queue or denied permission without starting music', async () => {
  mockSnapshot.mockResolvedValueOnce({ status: 'empty' }).mockResolvedValueOnce({ status: 'denied' });
  await render(<NavigationMusicControls />);
  await fireEvent.press(screen.getByRole('button', { name: 'Apple Music' }));
  expect(await screen.findByText(/Nothing is playing/)).toBeTruthy();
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
  await waitFor(() => expect(screen.getByText(/Nothing is playing/)).toBeTruthy());
});

test('map dock exposes Apple Music directly and closes controls when parked eligibility is lost', async () => {
  const controls = { bottom: 80, canReport: true, muted: false, following: true, onReport: jest.fn(), onToggleMute: jest.fn(), onOverviewOrFollow: jest.fn() };
  const app = await render(<NavigationControls {...controls} musicControl={<NavigationMusicControls />} />);
  const music = () => screen.getByRole('button', { name: 'Apple Music' });
  expect(music()).toBeEnabled();
  expect(mockSnapshot).not.toHaveBeenCalled();
  await fireEvent.press(music());
  expect(await screen.findByRole('button', { name: 'Allow music controls' })).toBeTruthy();
  await app.rerender(<NavigationControls {...controls} musicControl={<NavigationMusicControls canControl={false} />} />);
  expect(music()).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Allow music controls' })).toBeNull();
  expect(mockRemove).toHaveBeenCalledTimes(1);
  expect(mockAuthorize).not.toHaveBeenCalled();
  await app.rerender(<NavigationControls {...controls} musicControl={<NavigationMusicControls />} />);
  expect(music()).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Allow music controls' })).toBeNull();
});


test('starts an explicitly selected library playlist without leaving the map', async () => {
  mockSnapshot.mockResolvedValue({ status: 'empty' });
  mockLibrary.mockResolvedValue([{ id: '123', title: 'Weekend ride' }]);
  await render(<NavigationMusicControls />);
  await fireEvent.press(screen.getByRole('button', { name: 'Apple Music' }));
  expect(mockLibrary).not.toHaveBeenCalled();
  await fireEvent.press(await screen.findByRole('button', { name: 'Library playlists' }));
  expect(mockPlaylist).not.toHaveBeenCalled();
  await fireEvent.press(await screen.findByRole('button', { name: 'Play Weekend ride' }));
  expect(mockPlaylist).toHaveBeenCalledWith('123');
  expect(await screen.findByRole('button', { name: 'Pause music' })).toBeEnabled();
  expect(screen.getByText('Road track')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Play Weekend ride' })).toBeNull();
});

test('offers the Music app for an empty library, and lets the rider close the library list', async () => {
  mockSnapshot.mockResolvedValue({ status: 'empty' });
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValueOnce(undefined);
  await render(<NavigationMusicControls />);
  await fireEvent.press(screen.getByRole('button', { name: 'Apple Music' }));
  const library = () => screen.getByRole('button', { name: 'Library playlists' });
  await fireEvent.press(await screen.findByRole('button', { name: 'Library playlists' }));
  expect(await screen.findByText('No library playlists found.')).toBeTruthy();
  await fireEvent.press(library());
  expect(screen.queryByText('No library playlists found.')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Open Apple Music' }));
  expect(open).toHaveBeenCalledWith('https://music.apple.com/');
  open.mockRestore();
});

test('keeps current playback visible when loading or starting a playlist fails', async () => {
  mockSnapshot.mockResolvedValue({ status: 'ready', title: 'Current song', artist: '', playing: true });
  mockLibrary.mockRejectedValueOnce(new Error('not available')).mockResolvedValueOnce([{ id: '9', title: 'Not available' }]);
  mockPlaylist.mockRejectedValueOnce(new Error('removed from library'));
  await render(<NavigationMusicControls />);
  await fireEvent.press(screen.getByRole('button', { name: 'Apple Music' }));
  await fireEvent.press(await screen.findByRole('button', { name: 'Library playlists' }));
  expect(await screen.findByText('Couldn’t load your playlists.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Library playlists' }));
  await fireEvent.press(await screen.findByRole('button', { name: 'Play Not available' }));
  expect(await screen.findByText('Couldn’t play this playlist.')).toBeTruthy();
  expect(screen.getByText('Current song')).toBeTruthy();
});

test('refreshes Music access and playback when coming back from Settings', async () => {
  let onChange: Parameters<typeof AppState.addEventListener>[1] | undefined;
  const foregroundRemove = jest.fn();
  const appState = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    onChange = listener;
    return { remove: foregroundRemove };
  });
  const settings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
  mockSnapshot.mockResolvedValueOnce({ status: 'denied' }).mockResolvedValueOnce({ status: 'empty' });
  const app = await render(<NavigationMusicControls />);
  await fireEvent.press(screen.getByRole('button', { name: 'Apple Music' }));
  await fireEvent.press(await screen.findByRole('button', { name: 'Open Settings' }));
  expect(settings).toHaveBeenCalledTimes(1);
  await act(() => onChange?.('background'));
  expect(mockSnapshot).toHaveBeenCalledTimes(1);
  await act(() => onChange?.('active'));
  expect(await screen.findByText(/Nothing is playing/)).toBeTruthy();
  await app.unmount();
  expect(foregroundRemove).toHaveBeenCalledTimes(1);
  settings.mockRestore();
  appState.mockRestore();
});
