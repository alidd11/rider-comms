import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, Linking, StyleSheet } from 'react-native';
import { colors } from '../../src/theme';
import type { MusicSnapshot } from '../../src/audio/musicPlayback';
import { NavigationMusicControls } from '../../src/screens/NavigationMusicControls';
import { NavigationSpeedBadge } from '../../src/screens/NavigationOverlay';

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
jest.mock('expo-location', () => ({ getForegroundPermissionsAsync: jest.fn(), watchPositionAsync: jest.fn(), Accuracy: { High: 4 } }));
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
  const view = await render(<NavigationMusicControls verifyParked={false} />);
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
  await render(<NavigationMusicControls verifyParked={false} />);
  expect(screen.queryByRole('button', { name: 'Apple Music' })).toBeNull();
});

test('explains an empty queue or denied permission without starting music', async () => {
  mockSnapshot.mockResolvedValueOnce({ status: 'empty' }).mockResolvedValueOnce({ status: 'denied' });
  await render(<NavigationMusicControls verifyParked={false} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Apple Music' }));
  expect(await screen.findByText(/Nothing is playing/)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Apple Music' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Apple Music' }));
  expect(await screen.findByText(/Music access is off/)).toBeTruthy();
  expect(mockControl).not.toHaveBeenCalled();
});

test('offers a retry if Apple Music cannot be read', async () => {
  mockSnapshot.mockRejectedValueOnce(new Error('media unavailable')).mockResolvedValueOnce({ status: 'empty' });
  await render(<NavigationMusicControls verifyParked={false} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Apple Music' }));
  await fireEvent.press(await screen.findByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(screen.getByText(/Nothing is playing/)).toBeTruthy());
});

test('map dock exposes Apple Music directly and closes controls when parked eligibility is lost', async () => {
  const controls = { bottom: 80, top: 140, navigationSpeedMps: 0, unitSystem: 'mi' as const };
  const app = await render(<NavigationSpeedBadge {...controls} musicControl={<NavigationMusicControls verifyParked={false} />} />);
  const music = () => screen.getByRole('button', { name: 'Apple Music' });
  expect(music()).toBeEnabled();
  expect(mockSnapshot).not.toHaveBeenCalled();
  await fireEvent.press(music());
  expect(await screen.findByRole('button', { name: 'Allow music controls' })).toBeTruthy();
  await app.rerender(<NavigationSpeedBadge {...controls} musicControl={<NavigationMusicControls verifyParked={false} canControl={false} />} />);
  expect(music()).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Allow music controls' })).toBeNull();
  expect(mockRemove).toHaveBeenCalledTimes(1);
  expect(mockAuthorize).not.toHaveBeenCalled();
  await app.rerender(<NavigationSpeedBadge {...controls} musicControl={<NavigationMusicControls verifyParked={false} />} />);
  expect(music()).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Allow music controls' })).toBeNull();
});


test('starts an explicitly selected library playlist without leaving the map', async () => {
  mockSnapshot.mockResolvedValue({ status: 'empty' });
  mockLibrary.mockResolvedValue([{ id: '123', title: 'Weekend ride' }]);
  await render(<NavigationMusicControls verifyParked={false} />);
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
  await render(<NavigationMusicControls verifyParked={false} />);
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
  await render(<NavigationMusicControls verifyParked={false} />);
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
  const app = await render(<NavigationMusicControls verifyParked={false} />);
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

describe('foreground parked check on the map', () => {
  const Location = jest.requireMock('expo-location');
  let sample: (sample: { coords: { speed: number | null; accuracy: number }; timestamp: number }) => void;
  const stop = jest.fn();
  const tick = async (ms: number, speed: number | null = 0, accuracy = 8, offset = 0) => {
    await act(() => {
      jest.advanceTimersByTime(ms);
      sample({ coords: { speed, accuracy }, timestamp: Date.now() + offset });
    });
  };

  beforeEach(() => {
    jest.useFakeTimers();
    AppState.currentState = 'active';
    (AppState.addEventListener as jest.Mock).mockReturnValue({ remove: jest.fn() });
    Location.getForegroundPermissionsAsync.mockResolvedValue({ granted: true });
    Location.watchPositionAsync.mockImplementation(async (_options: unknown, callback: typeof sample) => {
      sample = callback;
      return { remove: stop };
    });
  });
  afterEach(() => { jest.useRealTimers(); });

  const button = (name: string) => screen.getByRole('button', { name });
  const open = async () => { await fireEvent.press(button('Apple Music')); };
  const browse = async () => { await fireEvent.press(button('Library playlists')); };
  const confirmParked = async () => { await tick(0); await tick(3_000); await tick(3_000); };

  test('first tap opens active guidance playback with unknown speed and no location access', async () => {
    mockSnapshot.mockResolvedValue({ status: 'ready', title: 'Road track', artist: 'Artist', playing: true });
    Location.getForegroundPermissionsAsync.mockResolvedValue({ granted: false });
    await render(<NavigationMusicControls verifyParked playbackOnly topDock={{ stripeTop: 128, button: { bottom: 112 } }} />);
    await open();
    expect(await screen.findByRole('button', { name: 'Pause music' })).toBeEnabled();
    expect(screen.getByTestId('music-stripe-playback')).toBeTruthy();
    expect(screen.queryByText(/Checking that you’re parked/)).toBeNull();
    expect(Location.getForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(Location.watchPositionAsync).not.toHaveBeenCalled();
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockControl).not.toHaveBeenCalled();
    expect(mockLibrary).not.toHaveBeenCalled();
    expect(mockPlaylist).not.toHaveBeenCalled();
  });

  test('active guidance exposes only current-queue playback buttons', async () => {
    mockSnapshot.mockResolvedValue({ status: 'ready', title: 'Ride track', artist: '', playing: true });
    await render(<NavigationMusicControls playbackOnly topDock={{ stripeTop: 128, button: { bottom: 112 } }} />);
    await open();
    const playback = screen.getByTestId('music-stripe-playback');
    expect(playback).toBeTruthy();
    expect(button('Previous track')).toBeEnabled();
    expect(button('Pause music')).toBeEnabled();
    expect(button('Next track')).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Library playlists' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open Apple Music' })).toBeNull();
    expect(Location.watchPositionAsync).not.toHaveBeenCalled();
    expect(mockControl).not.toHaveBeenCalled();
  });

  test.each([
    [{ status: 'unrequested' }, 'Set up Apple Music before starting navigation.', true],
    [{ status: 'denied' }, 'Apple Music access is off.', false],
    [{ status: 'empty' }, 'Nothing is playing in Apple Music.', true],
  ] as const)('unavailable active guidance status %j uses only the shared banner', async (snapshot, message, warning) => {
    mockSnapshot.mockResolvedValue(snapshot);
    const header = jest.fn();
    await render(<NavigationMusicControls playbackOnly onHeaderIssue={header} topDock={{ stripeTop: 128, button: { bottom: 112 } }} />);
    await open();
    expect(header).toHaveBeenLastCalledWith(...(warning ? [message, true] : [message]));
    expect(screen.queryByTestId('music-top-stripe')).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(Location.watchPositionAsync).not.toHaveBeenCalled();
  });

  test('starting guidance discards an open parked browsing session and does not reopen it later', async () => {
    mockSnapshot.mockResolvedValue({ status: 'ready', title: 'Ride track', artist: '', playing: false });
    const dock = { stripeTop: 128, button: { bottom: 112 } };
    const view = await render(<NavigationMusicControls topDock={dock} />);
    await open();
    await browse();
    await confirmParked();
    expect(button('Open Apple Music')).toBeEnabled();
    await view.rerender(<NavigationMusicControls playbackOnly topDock={dock} />);
    expect(button('Play music')).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Library playlists' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open Apple Music' })).toBeNull();
    expect(stop).toHaveBeenCalled();
    await view.rerender(<NavigationMusicControls topDock={dock} />);
    expect(button('Library playlists')).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Open Apple Music' })).toBeNull();
    expect(mockLibrary).toHaveBeenCalledTimes(1);
  });

  test('publishes parking progress and blocking through the shared header without text inside the stripe', async () => {
    mockSnapshot.mockResolvedValue({ status: 'ready', title: 'Road track', artist: '', playing: true });
    const header = jest.fn();
    await render(<NavigationMusicControls verifyParked onHeaderIssue={header} topDock={{ stripeTop: 128, button: { bottom: 112 } }} />);
    await open();
    expect(header).toHaveBeenLastCalledWith(null);
    await browse();
    expect(header).toHaveBeenLastCalledWith('Checking that you’re parked…', true);
    expect(screen.queryByText(/Checking that you’re parked/)).toBeNull();
    const rim = () => screen.getByTestId('map-music-glow-rim', { includeHiddenElements: true });
    expect(StyleSheet.flatten(rim().props.style).borderColor).toBe(colors.warning);
    await tick(1_000, 1);
    expect(header).toHaveBeenLastCalledWith('Park before continuing.');
    expect(screen.queryByText('Park before continuing.')).toBeNull();
    expect(StyleSheet.flatten(rim().props.style).borderColor).toBe(colors.danger);
    expect(button('Pause music')).toBeEnabled();
    await browse();
    expect(header).toHaveBeenLastCalledWith(null);
    expect(StyleSheet.flatten(rim().props.style).borderColor).toBe(colors.success);
  });

  test('library requires fresh stationary proof and loses access on motion', async () => {
    mockSnapshot.mockResolvedValue({ status: 'ready', title: 'Road track', artist: '', playing: true });
    mockLibrary.mockResolvedValue([{ id: 'id', title: 'Sunday ride' }]);
    await render(<NavigationMusicControls verifyParked />);
    await open();
    await browse();
    expect(screen.getByText(/Checking that you’re parked/)).toBeTruthy();
    expect(button('Pause music')).toBeEnabled();
    await tick(0, 0, 8, -100);
    await tick(1_000, null);
    await tick(1_000, 0, 51);
    await tick(1_000, 0);
    expect(mockLibrary).not.toHaveBeenCalled();
    await tick(3_000);
    await tick(3_000);
    expect(await screen.findByRole('button', { name: 'Play Sunday ride' })).toBeEnabled();
    expect(mockPlaylist).not.toHaveBeenCalled();
    await tick(1_000, 0.51);
    expect(screen.queryByRole('button', { name: 'Play Sunday ride' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open Apple Music' })).toBeNull();
    expect(button('Pause music')).toBeEnabled();
    expect(stop).toHaveBeenCalled();
  });

  test('removes advanced actions when the fix goes stale without dismissing playback', async () => {
    mockSnapshot.mockResolvedValue({ status: 'ready', title: 'Road track', artist: '', playing: true });
    await render(<NavigationMusicControls verifyParked />);
    await open();
    await browse();
    await confirmParked();
    expect(button('Open Apple Music')).toBeEnabled();
    await act(() => { jest.advanceTimersByTime(5_000); });
    expect(screen.getByText(/Can’t confirm you’re parked/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open Apple Music' })).toBeNull();
    expect(button('Pause music')).toBeEnabled();
  });

  test('missing location permission blocks browsing, not the MusicKit snapshot', async () => {
    mockSnapshot.mockResolvedValue({ status: 'empty' });
    Location.getForegroundPermissionsAsync.mockResolvedValue({ granted: false });
    await render(<NavigationMusicControls verifyParked />);
    await open();
    expect(screen.getByText(/Nothing is playing/)).toBeTruthy();
    await browse();
    expect(screen.getByText(/Allow location in iPhone Settings/)).toBeTruthy();
    expect(Location.watchPositionAsync).not.toHaveBeenCalled();
    expect(mockLibrary).not.toHaveBeenCalled();
  });

  test('reports watcher failure without requesting MusicKit authorization', async () => {
    Location.watchPositionAsync.mockRejectedValueOnce(new Error('unavailable'));
    await render(<NavigationMusicControls verifyParked />);
    await open();
    await fireEvent.press(button('Allow music controls'));
    expect(screen.getByText(/Can’t confirm you’re parked/)).toBeTruthy();
    expect(mockAuthorize).not.toHaveBeenCalled();
  });

  test('waits for parked confirmation and a second explicit tap before requesting MusicKit authorization', async () => {
    await render(<NavigationMusicControls verifyParked />);
    await open();
    expect(mockAuthorize).not.toHaveBeenCalled();
    await fireEvent.press(button('Allow music controls'));
    expect(mockAuthorize).not.toHaveBeenCalled();
    await confirmParked();
    expect(mockAuthorize).not.toHaveBeenCalled();
    await fireEvent.press(button('Allow music controls'));
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
  });

  test('backgrounding cancels advanced access even if watcher startup is still pending', async () => {
    const callbacks: Parameters<typeof AppState.addEventListener>[1][] = [];
    const listener = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, callback) => {
      callbacks.push(callback);
      return { remove: jest.fn() };
    });
    mockSnapshot.mockResolvedValue({ status: 'empty' });
    let resolveWatch: ((value: { remove: jest.Mock }) => void) | undefined;
    const remove = jest.fn();
    Location.watchPositionAsync.mockImplementationOnce(() => new Promise(resolve => { resolveWatch = resolve; }));
    await render(<NavigationMusicControls verifyParked />);
    await open();
    await browse();
    await act(() => callbacks.forEach(callback => callback('background')));
    await act(() => resolveWatch?.({ remove }));
    expect(screen.queryByText(/Checking that you’re parked/)).toBeNull();
    expect(remove).toHaveBeenCalledTimes(1);
    expect(mockLibrary).not.toHaveBeenCalled();
    listener.mockRestore();
  });

  test('a Ride Safe lock closes playback and revokes an active parked library session', async () => {
    mockSnapshot.mockResolvedValue({ status: 'empty' });
    const view = await render(<NavigationMusicControls verifyParked />);
    await open();
    await browse();
    await confirmParked();
    expect(button('Open Apple Music')).toBeEnabled();
    await view.rerender(<NavigationMusicControls verifyParked canControl={false} />);
    expect(button('Apple Music')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Open Apple Music' })).toBeNull();
    expect(stop).toHaveBeenCalled();
  });

  test('does not start a location watch while the app is inactive', async () => {
    AppState.currentState = 'background';
    mockSnapshot.mockResolvedValue({ status: 'empty' });
    await render(<NavigationMusicControls verifyParked />);
    await open();
    await browse();
    expect(screen.getByText(/Can’t confirm you’re parked/)).toBeTruthy();
    expect(Location.getForegroundPermissionsAsync).not.toHaveBeenCalled();
  });

});
test('a late initial read cannot replace playback that arrived from iOS while opening', async () => {
  let resolve!: (state: MusicSnapshot) => void;
  mockSnapshot.mockImplementationOnce(() => new Promise<MusicSnapshot>(done => { resolve = done; }));
  await render(<NavigationMusicControls verifyParked={false} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Apple Music' }));
  await waitFor(() => expect(mockSnapshot).toHaveBeenCalledTimes(1));
  await act(() => mockListener?.({ status: 'ready', title: 'Current track', artist: '', playing: true }));
  expect(screen.getByText('Current track')).toBeTruthy();
  await act(() => resolve({ status: 'empty' }));
  expect(screen.getByText('Current track')).toBeTruthy();
  expect(screen.queryByText(/Nothing is playing/)).toBeNull();
});

test('fresh playback recovers a read error without closing or reopening Music', async () => {
  mockSnapshot.mockRejectedValueOnce(new Error('media unavailable'));
  await render(<NavigationMusicControls verifyParked={false} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Apple Music' }));
  expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
  await act(() => mockListener?.({ status: 'ready', title: 'Recovered track', artist: '', playing: true }));
  expect(screen.getByText('Recovered track')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
});

test('an obsolete read failure cannot mask playback already received from iOS', async () => {
  let reject!: (error: Error) => void;
  mockSnapshot.mockImplementationOnce(() => new Promise<MusicSnapshot>((_resolve, fail) => { reject = fail; }));
  await render(<NavigationMusicControls verifyParked={false} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Apple Music' }));
  await waitFor(() => expect(mockSnapshot).toHaveBeenCalledTimes(1));
  await act(() => mockListener?.({ status: 'ready', title: 'Live track', artist: '', playing: true }));
  await act(() => reject(new Error('obsolete read')));
  expect(screen.getByText('Live track')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
});

test('a result from a closed Music panel cannot update a newly opened panel', async () => {
  let resolve!: (state: MusicSnapshot) => void;
  mockSnapshot.mockImplementationOnce(() => new Promise<MusicSnapshot>(done => { resolve = done; }));
  mockSnapshot.mockResolvedValueOnce({ status: 'ready', title: 'Reopened track', artist: '', playing: false });
  await render(<NavigationMusicControls verifyParked={false} />);
  const button = () => screen.getByRole('button', { name: 'Apple Music' });
  await fireEvent.press(button());
  await waitFor(() => expect(mockSnapshot).toHaveBeenCalledTimes(1));
  const oldListener = mockListener;
  await fireEvent.press(button());
  await fireEvent.press(button());
  expect(await screen.findByText('Reopened track')).toBeTruthy();
  await act(() => {
    resolve({ status: 'empty' });
    oldListener?.({ status: 'ready', title: 'Closed panel track', artist: '', playing: true });
  });
  expect(screen.getByText('Reopened track')).toBeTruthy();
  expect(screen.queryByText('Closed panel track')).toBeNull();
});

test('only the Music button glows and the browsing header owns read errors without duplicate text', async () => {
  let reject!: (error: Error) => void;
  mockSnapshot.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
  const header = jest.fn();
  await render(<NavigationMusicControls verifyParked={false} onHeaderIssue={header} />);
  const rim = () => screen.getByTestId('map-music-glow-rim', { includeHiddenElements: true });
  const button = () => screen.getByRole('button', { name: 'Apple Music' });
  expect(screen.queryByTestId('map-music-glow', { includeHiddenElements: true })).toBeNull();
  await fireEvent.press(button());
  expect(StyleSheet.flatten(rim().props.style).borderColor).toBe(colors.warning);
  await act(() => reject(new Error('Music failed')));
  expect(StyleSheet.flatten(rim().props.style).borderColor).toBe(colors.danger);
  expect(header).toHaveBeenLastCalledWith('Couldn’t read Apple Music.');
  expect(screen.queryByText('Couldn’t read Apple Music.')).toBeNull();
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  await act(() => mockListener?.({ status: 'ready', title: 'Current song', artist: '', playing: true }));
  expect(StyleSheet.flatten(rim().props.style).borderColor).toBe(colors.success);
  expect(header).toHaveBeenLastCalledWith(null);
  await fireEvent.press(button());
  expect(screen.queryByTestId('map-music-glow', { includeHiddenElements: true })).toBeNull();
});

test('opens one edge-to-edge stripe below its header and keeps the original launcher to collapse it', async () => {
  mockSnapshot.mockResolvedValue({ status: 'ready', title: 'Road song', artist: 'Rider', playing: true });
  const resize = jest.fn();
  await render(<NavigationMusicControls verifyParked={false} topDock={{
    stripeTop: 128, button: { right: 14, bottom: 112 }, safeLeft: 27, safeRight: 9, onHeight: resize,
  }} />);
  const launcher = () => screen.getByRole('button', { name: 'Apple Music' });
  expect(screen.getByTestId('music-top-dock').props.pointerEvents).toBe('box-none');
  expect(StyleSheet.flatten(screen.getByTestId('music-dock-button').props.style)).toMatchObject({ bottom: 112, right: 14 });
  expect(screen.queryByTestId('music-top-stripe')).toBeNull();
  await fireEvent.press(launcher());
  const stripe = await screen.findByTestId('music-top-stripe');
  expect(StyleSheet.flatten(stripe.props.style)).toMatchObject({ top: 128, left: 0, right: 0, paddingLeft: 27 });
  expect(StyleSheet.flatten(screen.getByTestId('music-stripe-playback').props.style).flexDirection).toBe('row');
  expect(screen.queryByRole('header', { name: 'Apple Music' })).toBeNull();
  expect(screen.getByText('Road song')).toBeTruthy();
  expect(screen.getByText('Rider')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Previous track' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Pause music' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Next track' })).toBeTruthy();
  await fireEvent(stripe, 'layout', { nativeEvent: { layout: { height: 55.2 } } });
  expect(resize).toHaveBeenLastCalledWith(56);
  await fireEvent.press(launcher());
  expect(screen.queryByTestId('music-top-stripe')).toBeNull();
  expect(resize).toHaveBeenLastCalledWith(0);
});

test('keeps playlists and Open Apple Music behind the parked stripe’s compact library control', async () => {
  mockSnapshot.mockResolvedValue({ status: 'empty' });
  mockLibrary.mockResolvedValue([{ id: 'id', title: 'Sunday ride' }]);
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValueOnce(undefined);
  await render(<NavigationMusicControls verifyParked={false} topDock={{ stripeTop: 160, button: { top: 260 } }} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Apple Music' }));
  expect(await screen.findByText('Nothing playing')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Open Apple Music' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Library playlists' }));
  expect(await screen.findByRole('button', { name: 'Play Sunday ride' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Open Apple Music' }));
  expect(open).toHaveBeenCalledWith('https://music.apple.com/');
  expect(mockPlaylist).not.toHaveBeenCalled();
  open.mockRestore();
});
