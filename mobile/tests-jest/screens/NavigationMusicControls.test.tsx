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

  const open = async () => {
    await fireEvent.press(screen.getByRole('button', { name: 'Apple Music' }));
    await act(async () => {});
  };
  const confirmParked = async () => { await tick(0); await tick(3_000); await tick(3_000); };

  test('checks only on tap, ignores invalid fixes, blocks immediately on movement, and retries without stale access', async () => {
    await render(<NavigationMusicControls verifyParked />);
    expect(Location.watchPositionAsync).not.toHaveBeenCalled();
    await open();
    expect(screen.getByText(/Checking that you’re parked/)).toBeTruthy();
    await tick(0, 0, 8, -100);
    await tick(1_000, null);
    await tick(1_000, 0, 51);
    await tick(1_000, 0);
    expect(mockSnapshot).not.toHaveBeenCalled();
    await tick(3_000);
    await tick(3_000);
    expect(screen.getByText('Allow music controls')).toBeTruthy();
    await tick(1_000, 0.51);
    expect(screen.queryByText('Allow music controls')).toBeNull();
    expect(screen.getByText('Park before using music controls.')).toBeTruthy();
    expect(stop).toHaveBeenCalled();
    await open();
    await open();
    expect(screen.queryByText('Allow music controls')).toBeNull();
  });

  test('withdraws playback controls after the last fix becomes stale', async () => {
    await render(<NavigationMusicControls verifyParked />);
    await open();
    await confirmParked();
    expect(mockSnapshot).toHaveBeenCalledTimes(1);
    await act(() => { jest.advanceTimersByTime(5_000); });
    expect(screen.getByText(/Can’t confirm you’re parked/)).toBeTruthy();
    expect(screen.queryByText('Allow music controls')).toBeNull();
  });

  test('explains missing location permission and never opens Music', async () => {
    Location.getForegroundPermissionsAsync.mockResolvedValue({ granted: false });
    await render(<NavigationMusicControls verifyParked />);
    await open();
    expect(screen.getByText(/Allow location in iPhone Settings/)).toBeTruthy();
    expect(Location.watchPositionAsync).not.toHaveBeenCalled();
    expect(mockSnapshot).not.toHaveBeenCalled();
  });

  test('reports monitoring unavailable on native watcher failure', async () => {
    Location.watchPositionAsync.mockRejectedValueOnce(new Error('unavailable'));
    await render(<NavigationMusicControls verifyParked />);
    await open();
    expect(screen.getByText(/Can’t confirm you’re parked/)).toBeTruthy();
    expect(mockSnapshot).not.toHaveBeenCalled();
  });

  test('backgrounding immediately closes the panel even if watcher startup is still pending', async () => {
    let onState: Parameters<typeof AppState.addEventListener>[1] | undefined;
    const listener = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, callback) => {
      onState = callback;
      return { remove: jest.fn() };
    });
    let resolveWatch: ((value: { remove: jest.Mock }) => void) | undefined;
    const remove = jest.fn();
    Location.watchPositionAsync.mockImplementationOnce(() => new Promise(resolve => { resolveWatch = resolve; }));
    await render(<NavigationMusicControls verifyParked />);
    await open();
    await act(() => onState?.('active'));
    await act(() => onState?.('background'));
    await act(() => resolveWatch?.({ remove }));
    expect(screen.queryByText(/Checking that you’re parked/)).toBeNull();
    expect(remove).toHaveBeenCalledTimes(1);
    expect(mockSnapshot).not.toHaveBeenCalled();
    listener.mockRestore();
  });

  test('times out a silent watcher and caps a continuously used session', async () => {
    await render(<NavigationMusicControls />);
    await open();
    await act(() => { jest.advanceTimersByTime(20_000); });
    expect(screen.getByText(/Can’t confirm you’re parked/)).toBeTruthy();
    expect(stop).toHaveBeenCalledTimes(1);
    await open();
    await open();
    await confirmParked();
    for (let step = 0; step < 28; step += 1) await tick(4_000);
    expect(screen.getByText('Allow music controls')).toBeTruthy();
    await act(() => { jest.advanceTimersByTime(2_000); });
    expect(screen.getByText(/Can’t confirm you’re parked/)).toBeTruthy();
    expect(stop).toHaveBeenCalledTimes(2);
  });

  test('does not start a location watch while the app is inactive', async () => {
    AppState.currentState = 'background';
    await render(<NavigationMusicControls verifyParked />);
    await open();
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
