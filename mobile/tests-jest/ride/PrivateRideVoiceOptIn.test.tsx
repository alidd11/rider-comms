import * as React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, AppState, Platform, Share, StyleSheet, type AppStateStatus } from 'react-native';
import { ApiError } from '../../src/api/client';
import { DisconnectReason } from 'livekit-client';
import { parseRideInviteLink } from '../../src/ride/rideInvite';
import { HostPanel } from '../../src/ride/HostPanel';
import { RideBar } from '../../src/ride/RideBar';
import { NavigationNightContext } from '../../src/navigationTone';
import { colors, darkColors } from '../../src/theme';
import type { ActiveRide } from '../../src/ride/RideContext';

let mockRide: ActiveRide | null;
let mockMuted = false;
let mockSharing = false;
let mockOffline = false;
let mockRoster: string[] = [];
const mockNavigation = jest.fn();
const mockClipboard = jest.fn(async () => undefined);
const mockLeave = jest.fn<Promise<boolean>, []>();
const mockSetSharing = jest.fn(async () => false);
const mockSpeakers = jest.fn();
let mockTransportState = 'connected';
const mockRoom = jest.fn();
type RoomProps = {
  children: React.ReactNode; token?: string; connect: boolean;
  onConnected: () => void; onDisconnected: (reason?: DisconnectReason) => void; onError: (error: Error) => void; onMediaDeviceFailure: () => void;
};
const mockConnectionSetup = jest.fn();
const mockListenerSetup = jest.fn();
const mockRoute = React.createContext({ name: 'Map', focused: true });
const mockUseContext = React.useContext;
let mockOptIn: boolean;
const mockEnable = jest.fn(() => { mockOptIn = true; });
const mockStartRide = jest.fn(async (ride: ActiveRide) => { mockRide = ride; });
const mockPreflight = jest.fn<Promise<void>, []>();
const mockAudio = jest.fn(async () => undefined);
const mockRelease = jest.fn(async () => undefined);
const mockVox = jest.fn(() => false);
const mockClient = {
  getPublicProfile: jest.fn(async (id: string) => ({ displayName: id === 'rider-one' ? 'Maya' : '', handle: '@rider-two' })),
  joinRide: jest.fn(async () => ({ rideId: 'ride-one' })),
  getRideVoiceToken: jest.fn(async () => ({ token: 'local-test-token', url: 'wss://local.invalid' })),
};
const mockSetMuted = jest.fn();
const mockSetOpenMic = jest.fn();
let mockOpenMicSource: 'ride' | null = null;
const mockReportConnected = jest.fn();
const mockUnsubscribe = () => {};
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigation }), useRoute: () => mockUseContext(mockRoute), useIsFocused: () => mockUseContext(mockRoute).focused }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('../../src/ride/RideContext', () => ({
  useRide: () => ({ activeRide: mockRide && { ...mockRide, guestVoiceEnabled: mockOptIn }, enableGuestRideVoice: mockEnable, startRide: mockStartRide, roster: mockRoster, shareRideLocation: mockSharing, rideLocationsUnreachable: mockOffline, setRideLocationSharing: mockSetSharing, leaveRide: mockLeave }),
}));
jest.mock('../../src/auth/AuthContext', () => ({ useAuth: () => ({ client: mockClient, riderId: 'local-rider' }) }));
jest.mock('../../src/ride/RecentRides', () => ({ RecentRides: () => null }));
jest.mock('../../src/audio/microphone', () => ({
  preflightVoiceMicrophone: () => mockPreflight(),
  microphoneErrorMessage: () => 'Microphone access is blocked.',
}));
jest.mock('../../src/audio/audioSession', () => ({
  acquireVoiceAudioSession: () => mockAudio(),
  releaseVoiceAudioSession: () => mockRelease(),
}));
jest.mock('../../src/audio/useVoiceActivity', () => ({ useVoiceActivity: (enabled: boolean) => (mockVox as jest.Mock)(enabled) }));
jest.mock('../../src/audio/audioEngine', () => ({
  audioEngine: { getGains: () => ({ nav: 1, chat: 1 }), onGainsChanged: () => mockUnsubscribe },
}));
jest.mock('../../src/voice/VoiceMuteContext', () => ({
  useVoiceMute: () => ({ muted: mockMuted, setMuted: mockSetMuted, reportConnected: mockReportConnected, setOpenMic: mockSetOpenMic, openMicSource: mockOpenMicSource }),
}));
jest.mock('@livekit/react-native', () => ({
  useConnectionState: () => mockTransportState,
  LiveKitRoom: (props: RoomProps) => {
    mockRoom(props);
    const { connect, token, onError, onConnected, onDisconnected, onMediaDeviceFailure } = props;
    jest.requireActual<typeof React>('react').useEffect(() => {
      if (connect) mockConnectionSetup(token);
    }, [connect, token, onError]);
    jest.requireActual<typeof React>('react').useEffect(() => {
      if (token) mockListenerSetup(token);
    }, [token, onError, onConnected, onDisconnected, onMediaDeviceFailure]);
    return props.children;
  },
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: () => mockClipboard() }));
jest.mock('../../src/haptics', () => ({ haptics: { success: jest.fn() } }));
jest.mock('../../src/audio/LiveKitAudioPriorityBridge', () => ({ LiveKitAudioPriorityBridge: () => null }));
jest.mock('../../src/voice/ActiveSpeakerBridge', () => ({ ActiveSpeakerBridge: (props: unknown) => { mockSpeakers(props); return null; } }));

beforeEach(() => {
  jest.clearAllMocks();
  (AppState.addEventListener as jest.Mock).mockImplementation(() => ({ remove: () => {} }));
  mockRide = null;
  mockTransportState = 'connected';
  mockMuted = false;
  mockOpenMicSource = null;
  mockSharing = false;
  mockOffline = false;
  mockRoster = [];
  mockOptIn = false;
  mockPreflight.mockResolvedValue(undefined);
  mockLeave.mockReset().mockResolvedValue(true);
});

test('Group Ride reuses its transport and its listeners across unrelated displays, then connects the next ride', async () => {
  mockRide = { rideId: 'ride-one', isHost: true };
  const app = await render(<RideBar />);
  await waitFor(() => expect(mockConnectionSetup.mock.calls).toEqual([['local-test-token']]));
  expect(mockListenerSetup.mock.calls).toEqual([['local-test-token']]);
  const original = mockRoom.mock.lastCall![0] as RoomProps;
  await act(async () => original.onConnected());
  await app.rerender(<RideBar controlsVisible={false} />);
  mockMuted = true;
  await app.rerender(<RideBar />);
  expect(mockConnectionSetup.mock.calls).toEqual([['local-test-token']]);
  expect(mockListenerSetup.mock.calls).toEqual([['local-test-token']]);

  mockClient.getRideVoiceToken.mockResolvedValueOnce({ token: 'next-test-token', url: 'wss://local.invalid' });
  mockRide = { rideId: 'ride-two', isHost: true };
  await app.rerender(<RideBar />);
  await waitFor(() => expect(mockConnectionSetup.mock.calls).toEqual([['local-test-token'], ['next-test-token']]));
  expect(mockListenerSetup.mock.calls).toEqual([['local-test-token'], ['next-test-token']]);
  const current = mockRoom.mock.lastCall![0] as RoomProps;
  expect(current.onError).not.toBe(original.onError);
  await act(async () => original.onError(new Error('stale transport')));
  expect(mockRoom.mock.lastCall![0]).toMatchObject({ token: 'next-test-token', connect: true });
});

test('joining with a valid invite leaves mic, voice credentials and routing untouched', async () => {
  mockPreflight.mockRejectedValue(new Error('permission denied'));
  const app = await render(<><HostPanel inviteCode="ABC234" /><RideBar /></>);
  await fireEvent.press(screen.getByRole('button', { name: 'Join ride' }));
  expect(mockClient.joinRide).toHaveBeenCalledWith('ABC234');
  expect(mockStartRide).toHaveBeenCalledWith({ rideId: 'ride-one', code: 'ABC234', isHost: false }, false);
  await app.rerender(<RideBar />);
  expect(screen.getByLabelText('Open ride controls').props.accessibilityValue.text).toBe('Voice off');
  expect(screen.getByText('Voice off').props.numberOfLines).toBe(1);
  await fireEvent.press(screen.getByLabelText('Open ride controls'));
  expect(screen.getByText('Voice off')).toBeTruthy();
  expect(mockPreflight).not.toHaveBeenCalled();
  expect(mockClient.getRideVoiceToken).not.toHaveBeenCalled();
  expect(mockAudio).not.toHaveBeenCalled();
  expect(mockVox).not.toHaveBeenCalled();
});

test('denial preserves the ride; explicit retry enables voice only for that ride', async () => {
  mockRide = { rideId: 'ride-one', isHost: false };
  mockPreflight.mockRejectedValueOnce(new Error('permission denied'));
  const app = await render(<RideBar />);
  await fireEvent.press(screen.getByLabelText('Open ride controls'));
  await fireEvent.press(screen.getByLabelText('Turn on ride voice'));
  expect(screen.getByText('Microphone access is blocked.')).toBeTruthy();
  expect(mockClient.getRideVoiceToken).not.toHaveBeenCalled();
  expect(mockAudio).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByLabelText('Turn on ride voice'));
  expect(mockPreflight).toHaveBeenCalledTimes(2);
  expect(mockEnable).toHaveBeenCalledWith('ride-one');
  await app.rerender(<RideBar />);
  expect(mockClient.getRideVoiceToken).toHaveBeenCalledWith('ride-one');
  expect(mockAudio).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(mockVox).toHaveBeenCalledWith(true));
  mockOptIn = false;
  mockRide = { rideId: 'ride-two', isHost: false };
  await app.rerender(<RideBar />);
  await fireEvent.press(screen.getByLabelText('Open ride controls'));
  expect(screen.getByText('Voice off')).toBeTruthy();
  expect(mockClient.getRideVoiceToken).toHaveBeenCalledTimes(1);
});

test('a pending permission cannot start voice after ride controls are hidden', async () => {
  let grant!: () => void;
  mockPreflight.mockImplementationOnce(() => new Promise<void>((resolve) => { grant = resolve; }));
  mockRide = { rideId: 'ride-one', isHost: false };
  const app = await render(<RideBar />);
  await fireEvent.press(screen.getByLabelText('Open ride controls'));
  await fireEvent.press(screen.getByLabelText('Turn on ride voice'));
  await app.rerender(<RideBar controlsVisible={false} />);
  await act(async () => grant());
  expect(screen.queryByLabelText('Turn on ride voice')).toBeNull();
  expect(mockClient.getRideVoiceToken).not.toHaveBeenCalled();
  expect(mockAudio).not.toHaveBeenCalled();
});

test('host voice startup retains its existing path', async () => {
  mockRide = { rideId: 'host-ride', isHost: true };
  await render(<RideBar />);
  expect(mockClient.getRideVoiceToken).toHaveBeenCalledWith('host-ride');
  expect(mockAudio).toHaveBeenCalledTimes(1);
  expect(mockPreflight).not.toHaveBeenCalled();
});

test('switching focus and backgrounding the app preserves the single Map connection', async () => {
  mockRide = { rideId: 'ride-one', isHost: false };
  mockOptIn = true;
  const listeners = new Set<(state: AppStateStatus) => void>();
  const appState = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
    listeners.add(handler);
    return { remove: () => { listeners.delete(handler); } };
  });
  try {
    const surfaces = (friendsFocused: boolean) => (
      <>
        <mockRoute.Provider value={{ name: 'Map', focused: !friendsFocused }}><RideBar /></mockRoute.Provider>
        <mockRoute.Provider value={{ name: 'Friends', focused: friendsFocused }}>
          {friendsFocused && <RideBar />}
        </mockRoute.Provider>
      </>
    );
    const app = await render(surfaces(false));
    await waitFor(() => expect(mockVox).toHaveBeenCalledWith(true));
    await app.rerender(surfaces(true));
    await act(async () => {
      for (const state of ['background', 'active'] as const) {
        for (const listener of listeners) listener(state);
      }
    });
    expect(mockClient.getRideVoiceToken).toHaveBeenCalledTimes(1);
    expect(mockAudio).toHaveBeenCalledTimes(1);
    expect(mockRelease).not.toHaveBeenCalled();
  } finally {
    appState.mockRestore();
  }
});

test.each([
  [429, {}, 'Too many attempts. Wait a moment and try again.'],
  [404, {}, 'active ride'],
  [409, {}, '20 riders max'],
  [403, { error: 'email_verification_required' }, 'Verify your email first'],
  [403, { error: 'terms_acceptance_required' }, 'Accept the latest Terms'],
  [403, {}, 'You can’t join this ride.'],
  [502, {}, 'Check your connection'],
] as const)('join error %s leaves a retryable form and never enables microphone', async (status, body, message) => {
  mockClient.joinRide.mockRejectedValueOnce(new ApiError(status, body));
  await render(<HostPanel inviteCode="ABC234" />);
  const input = screen.getByLabelText('Ride invite code');
  await fireEvent(input, 'submitEditing');
  expect(screen.getByText(new RegExp(message.replace(/[.]/g, '\\.')))).toBeTruthy();
  expect(input.props.value).toBe('ABC234');
  expect(mockStartRide).not.toHaveBeenCalled();
  expect(mockPreflight).not.toHaveBeenCalled();
  await fireEvent.changeText(input, 'ab 9');
  expect(screen.getByLabelText('Ride invite code').props.value).toBe('AB9');
  expect(screen.queryByRole('alert')).toBeNull();
  await fireEvent(input, 'submitEditing');
  expect(mockClient.joinRide).toHaveBeenCalledTimes(1);
});

test('the active ticket keeps location consent independent of voice and copy/share', async () => {
  const share = jest.spyOn(Share, 'share').mockRejectedValue(new Error('cancelled'));
  const back = jest.fn();
  try {
    mockRide = { rideId: 'ride-one', isHost: false, code: 'ABC234' };
    const app = await render(<HostPanel backToMenu onBack={back} />);
    await fireEvent.press(screen.getByLabelText('Back to menu'));
    expect(back).toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('Copy ride code'));
    await fireEvent.press(screen.getByLabelText('Ride code copied'));
    expect(mockClipboard).toHaveBeenCalledTimes(2);
    await fireEvent.press(screen.getByLabelText('Share invite'));
    expect(share).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('ABC234') }));
    await fireEvent(screen.getByLabelText('Share my location with this ride'), 'valueChange', true);
    expect(mockSetSharing).toHaveBeenCalledWith(true);
    expect(screen.getByText('Couldn’t change location sharing. Try again.')).toBeTruthy();
    mockSharing = true;
    await app.rerender(<HostPanel />);
    expect(screen.getByLabelText('Share invite').props.accessibilityState.disabled).toBe(false);
    expect(screen.getByText(/Riders in this ride can see where you are/)).toBeTruthy();
    expect(mockPreflight).not.toHaveBeenCalled();
    await app.unmount();
  } finally { share.mockRestore(); }
});

function roomEvent(name: string, ...args: unknown[]) {
  const props = mockRoom.mock.lastCall?.[0];
  return act(async () => props[name](...args));
}

test('connected ride announces remote speakers and preserves existing mute and mixer controls', async () => {
  mockRide = { rideId: 'ride-one', isHost: false, code: 'ABC234' };
  mockOptIn = true;
  mockMuted = true;
  mockSharing = true;
  mockRoster = ['local-rider', 'rider-one', 'rider-two', 'rider-three'];
  mockClient.getPublicProfile.mockRejectedValueOnce(new Error('no profile'));
  const app = await render(<RideBar />);
  await waitFor(() => expect(mockRoom.mock.lastCall?.[0].connect).toBe(true));
  expect(mockVox).not.toHaveBeenCalledWith(true);
  expect(mockSetMuted).not.toHaveBeenCalled();
  await roomEvent('onConnected');
  const emit = (ids: string[]) => act(async () => mockSpeakers.mock.lastCall?.[0].onSpeakerIdsChange(ids));
  await emit(['local-rider', 'rider-two']);
  expect(screen.getByText('Mic muted · @rider-two speaking')).toBeTruthy();
  await emit(['rider-two', 'rider-three']);
  expect(screen.getByText('Mic muted · @rider-two + 1 speaking')).toBeTruthy();
  await emit(['rider-two', 'rider-three']);
  expect(screen.getByText('Live')).toBeTruthy();
  mockOffline = true;
  await app.rerender(<RideBar />);
  expect(screen.getByText('Offline')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Open ride controls'));
  await fireEvent.press(screen.getByLabelText('Unmute your microphone'));
  expect(mockSetMuted).toHaveBeenCalledWith(expect.any(Function));
  const share = jest.spyOn(Share, 'share').mockRejectedValue(new Error('dismissed'));
  try {
    await fireEvent.press(screen.getByLabelText('Copy ride code'));
    await fireEvent.press(screen.getByLabelText('Copy ride code'));
    await fireEvent.press(screen.getByLabelText('Share ride code'));
    expect(share).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('ABC234') }));
    expect(screen.getByText('Copied to clipboard')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Collapse ride controls'));
    expect(screen.queryByLabelText('Collapse ride controls')).toBeNull();
    await app.rerender(<RideBar />);
    await fireEvent.press(screen.getByLabelText('Open ride controls'));
    expect(screen.getByLabelText(/group positions are out of date/i)).toBeTruthy();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    try {
      await fireEvent.press(screen.getByLabelText('Leave ride'));
      await act(async () => alert.mock.lastCall?.[2]?.find(({ text }) => text === 'Leave ride')?.onPress?.());
      expect(mockLeave).toHaveBeenCalledTimes(1);
    } finally { alert.mockRestore(); }
  } finally { share.mockRestore(); }
});

test('routing failure needs a deliberate audio retry; media failure cancels stale reconnect timers', async () => {
  mockRide = { rideId: 'ride-one', isHost: false };
  mockOptIn = true;
  mockAudio.mockRejectedValueOnce(new Error('routing'));
  const app = await render(<RideBar />);
  await fireEvent.press(screen.getByLabelText('Open ride controls'));
  expect(screen.getByText(/Audio routing is unavailable/)).toBeTruthy();
  expect(mockAudio).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByLabelText('Retry voice connection'));
  await waitFor(() => expect(mockAudio).toHaveBeenCalledTimes(2));
  await roomEvent('onConnected');
  await roomEvent('onDisconnected');
  expect(screen.getByText('Voice disconnected')).toBeTruthy();
  await roomEvent('onError', new Error('dropped'));
  expect(screen.getByText(/Voice connection dropped/)).toBeTruthy();
  await roomEvent('onMediaDeviceFailure');
  expect(screen.getByText(/device became unavailable/)).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Retry voice connection'));
  expect(mockAudio).toHaveBeenCalledTimes(2);
  expect(mockClient.getRideVoiceToken).toHaveBeenCalledTimes(3);
  await app.unmount();
});

test('a recovered room cancels its pending retry without unmuting', async () => {
  mockRide = { rideId: 'ride-one', isHost: false };
  mockOptIn = true;
  mockMuted = true;
  const resumeListeners: ((state: AppStateStatus) => void)[] = [];
  (AppState.addEventListener as jest.Mock).mockImplementation((_event, handler) => {
    resumeListeners.push(handler);
    return { remove: () => {} };
  });

  const app = await render(<RideBar />);
  await waitFor(() => expect(mockRoom.mock.lastCall?.[0].connect).toBe(true));
  await roomEvent('onError', new Error('dropped'));
  await roomEvent('onConnected');
  await act(async () => resumeListeners.forEach((listener) => listener('active')));

  expect(mockClient.getRideVoiceToken).toHaveBeenCalledTimes(1);
  expect(mockSetMuted).not.toHaveBeenCalled();
  expect(mockVox).not.toHaveBeenCalledWith(true);
  await app.unmount();
});

test('retryable token failure retries on reconnect to foreground; email refusal needs rider action', async () => {
  mockRide = { rideId: 'ride-one', isHost: false };
  mockOptIn = true;
  mockClient.getRideVoiceToken
    .mockRejectedValueOnce(new Error('network'))
    .mockRejectedValueOnce(new ApiError(403, { error: 'email_verification_required' }));
  const listeners: ((state: AppStateStatus) => void)[] = [];
  const appState = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
    listeners.push(handler);
    return { remove: () => {} };
  });
  try {
    await render(<RideBar />);
    await fireEvent.press(screen.getByLabelText('Open ride controls'));
    expect(mockClient.getRideVoiceToken).toHaveBeenCalledTimes(1);
    await act(async () => listeners.forEach((listener) => listener('active')));
    expect(screen.getByText('Verify your email before using ride voice.')).toBeTruthy();
    await act(async () => listeners.forEach((listener) => listener('active')));
    expect(mockClient.getRideVoiceToken).toHaveBeenCalledTimes(2);
  } finally { appState.mockRestore(); }
});

test('the invite form handles pasted links and messages, missing or wrong targets, and host navigation', async () => {
  await render(<HostPanel />);
  const input = screen.getByLabelText('Ride invite code');
  // Narrow layouts use a real inline text field; segmented layouts may
  // also focus the same field by tapping the slot group.
  const slots = screen.queryByLabelText('Invite code, 0 of 6 characters entered');
  if (slots) await fireEvent.press(slots);
  else expect(input).toHaveProp('placeholder', '6-character code');
  await fireEvent(input, 'focus');
  await fireEvent.changeText(input, 'Join me: ridercomms://join?code=abc234');
  expect(input.props.value).toBe('ABC234');
  expect(parseRideInviteLink('ridercomms://wrong?code=abc234')).toBeNull();
  expect(parseRideInviteLink('ridercomms://join?code=abc')).toBeNull();
  expect(parseRideInviteLink('ridercomms://%')).toBeNull();
  expect(parseRideInviteLink('https://example.invalid/join?code=abc234')).toBeNull();
  await fireEvent.changeText(input, 'https://example.invalid invite: DEF 234');
  expect(input.props.value).toBe('DEF234');
  await fireEvent.changeText(input, 'abcdefghi');
  expect(input.props.value).toBe('ABCDEF');
  await fireEvent(input, 'blur');
  await fireEvent.press(screen.getByRole('button', { name: 'Start a ride' }));
  expect(mockNavigation).toHaveBeenCalledWith('CreateRide');
  expect(mockPreflight).not.toHaveBeenCalled();
});

test('read-only ride voice status distinguishes connection, failure and mute without introducing new controls', async () => {
  mockRide = { rideId: 'ride-one', isHost: false, code: 'ABC234' };
  mockOptIn = true;
  const app = await render(<RideBar />);
  const status = () => screen.getByLabelText('Open ride controls').props.accessibilityValue.text;
  expect(status()).toBe('Connecting voice');
  await fireEvent.press(screen.getByLabelText('Open ride controls'));
  expect(screen.getByText('Mute microphone')).toBeTruthy();
  expect(screen.queryByText('Listening hands-free')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Collapse ride controls'));
  await roomEvent('onConnected');
  expect(status()).toBe('Voice connected');
  await fireEvent.press(screen.getByLabelText('Open ride controls'));
  expect(screen.getByRole('button', { name: 'Mute your microphone' })).toHaveTextContent(/Mute microphone$/);
  await fireEvent.press(screen.getByLabelText('Collapse ride controls'));
  const emitSpeakers = (ids: string[]) => act(async () => mockSpeakers.mock.lastCall?.[0].onSpeakerIdsChange(ids));
  await emitSpeakers(['remote-rider']);
  expect(screen.getByText('Rider speaking')).toBeTruthy();
  expect(status()).toBe('Rider speaking');
  await emitSpeakers([]);

  mockVox.mockReturnValue(true);
  try {
    await app.rerender(<RideBar />);
    expect(status()).toBe('You speaking');
    mockMuted = true;
    await app.rerender(<RideBar />);
    expect(status()).toBe('Mic muted');
    expect(screen.queryByText('You speaking')).toBeNull();
    expect(mockSetMuted).not.toHaveBeenCalled();
    expect(mockPreflight).not.toHaveBeenCalled();

    await app.rerender(<RideBar />);
    expect(screen.getByText('Mic muted').props.numberOfLines).toBe(1);
    expect(screen.getByLabelText('Open ride controls')).toBeTruthy();
    expect(screen.queryByLabelText('Unmute your microphone')).toBeNull();

    await roomEvent('onDisconnected');
    expect(screen.getByText('Voice disconnected')).toBeTruthy();
    await roomEvent('onMediaDeviceFailure');
    expect(screen.getByText('Voice unavailable')).toBeTruthy();
  } finally {
    mockVox.mockReturnValue(false);
  }
});


test('host controls explain that ending affects everyone and retry without closing on failure', async () => {
  mockRide = { rideId: 'ride-one', isHost: true };
  let resolveRequest!: (success: boolean) => void;
  mockLeave.mockReturnValueOnce(new Promise(resolve => { resolveRequest = resolve; }));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    await render(<RideBar />);
    await fireEvent.press(screen.getByLabelText('Open ride controls'));
    await fireEvent.press(screen.getByLabelText('End ride'));
    const [title, description, buttons] = alert.mock.lastCall!;
    expect([title, description]).toEqual(['End ride?', 'This ends the ride for everyone.']);
    const confirm = buttons?.find(({ text }) => text === 'End ride')?.onPress;
    expect(confirm).toBeDefined();
    await act(async () => { confirm?.(); confirm?.(); });
    expect(mockLeave).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Ending ride…').props.accessibilityState).toEqual({ disabled: true, busy: true });
    await act(async () => { resolveRequest(false); });
    expect(alert).toHaveBeenLastCalledWith('Couldn’t end ride', 'Check your connection and try again.');
    expect(screen.getByLabelText('Collapse ride controls')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('End ride'));
    await act(async () => { alert.mock.lastCall?.[2]?.find(({ text }) => text === 'End ride')?.onPress?.(); });
    expect(mockLeave).toHaveBeenCalledTimes(2);
    expect(screen.queryByLabelText('Collapse ride controls')).toBeNull();
  } finally {
    alert.mockRestore();
  }
});

test('mounting another tab must not create a second host voice owner', async () => {
  mockRide = { rideId: 'local-host-ride', isHost: true };
  const surfaces = (friendsFocused: boolean) => (
    <>
      <mockRoute.Provider value={{ name: 'Map', focused: !friendsFocused }}><RideBar /></mockRoute.Provider>
      <mockRoute.Provider value={{ name: 'Friends', focused: friendsFocused }}>
        {friendsFocused && <RideBar />}
      </mockRoute.Provider>
    </>
  );
  const app = await render(surfaces(false));
  await waitFor(() => expect(mockVox).toHaveBeenCalledWith(true));
  await app.rerender(surfaces(true));
  expect(mockClient.getRideVoiceToken).toHaveBeenCalledTimes(1);
  expect(mockAudio).toHaveBeenCalledTimes(1);
});

test('retry voice never cancels an explicit local mute', async () => {
  mockMuted = true;
  mockRide = { rideId: 'local-guest-ride', isHost: false };
  mockOptIn = true;
  mockAudio.mockRejectedValueOnce(new Error('routing'));
  await render(<RideBar />);
  await fireEvent.press(screen.getByLabelText('Open ride controls'));
  await fireEvent.press(screen.getByLabelText('Retry voice connection'));
  expect(mockSetMuted).not.toHaveBeenCalledWith(false);
  await roomEvent('onConnected');
  expect(screen.getByLabelText('Unmute your microphone')).toBeTruthy();
  expect(mockVox).not.toHaveBeenCalledWith(true);
});

test('late events from an old room cannot break a replacement group voice connection', async () => {
  mockRide = { rideId: 'ride-one', isHost: false };
  mockOptIn = true;
  const view = await render(<RideBar />);
  await waitFor(() => expect(mockRoom.mock.lastCall?.[0].connect).toBe(true));
  const previous = mockRoom.mock.lastCall?.[0];
  await roomEvent('onConnected');
  await roomEvent('onError', new Error('network dropped'));
  await fireEvent.press(screen.getByLabelText('Open ride controls'));
  await fireEvent.press(screen.getByLabelText('Retry voice connection'));
  await waitFor(() => expect(mockClient.getRideVoiceToken).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(mockRoom.mock.lastCall?.[0].connect).toBe(true));
  await roomEvent('onConnected');
  await act(async () => {
    previous.onDisconnected();
    previous.onError(new Error('old room'));
    previous.onMediaDeviceFailure();
  });
  expect(screen.getAllByText('Voice connected').length).toBeGreaterThan(0);
  expect(screen.queryByText('Voice unavailable')).toBeNull();
  expect(mockSetMuted).not.toHaveBeenCalled();
  await view.unmount();
});

test('the Host panel retains the sole invite and consent surface beside a compact voice mixer', async () => {
  mockRide = { rideId: 'ride-one', isHost: false, code: 'ABC234' };
  await render(<><HostPanel /><RideBar rideDetailsVisible /></>);
  await fireEvent.press(screen.getByLabelText('Open ride voice controls'));
  expect(screen.getByTestId('compact-ride-voice-sheet')).toHaveStyle({ maxHeight: '85%' });
  expect(screen.getAllByLabelText('Copy ride code')).toHaveLength(1);
  expect(screen.getByLabelText('Share invite')).toBeTruthy();
  expect(screen.queryByLabelText('Share ride code')).toBeNull();
  expect(screen.getByLabelText('Share my location with this ride')).toBeTruthy();
  expect(screen.queryByLabelText('Share my live location with this ride')).toBeNull();
  expect(screen.getByText('Directions play over voice chat')).toBeTruthy();
  expect(screen.getByLabelText('Turn on ride voice')).toBeTruthy();
  expect(screen.getByLabelText('Leave ride')).toBeTruthy();
});

test.each(['ios', 'android'] as const)('the %s standalone map drawer retains the invite', async (os) => {
  const platform = jest.replaceProperty(Platform, 'OS', os);
  try {
    mockRide = { rideId: 'ride-one', isHost: false, code: 'ABC234' };
    mockSharing = true;
    await render(<RideBar rideDetailsVisible={false} />);
    await fireEvent.press(screen.getByLabelText('Open ride controls'));
    expect(screen.getByTestId('full-ride-controls-sheet')).toBeTruthy();
    expect(screen.getByLabelText('Copy ride code')).toBeTruthy();
    expect(screen.getByLabelText('Share ride code')).toBeTruthy();
    if (os === 'ios') {
      expect(screen.queryByLabelText('Share my live location with this ride')).toBeNull();
    } else {
      await fireEvent.press(screen.getByLabelText('Share my live location with this ride'));
      expect(mockSetSharing).toHaveBeenCalledWith(false);
      expect(screen.getByText(/Couldn’t update ride location sharing/)).toBeTruthy();
    }
  } finally {
    platform.restore();
  }
});



test('uses map night colours only while the ride controls are over the night map', async () => {
  mockRide = { rideId: 'ride-one', isHost: false };
  const app = await render(<NavigationNightContext.Provider value><RideBar /></NavigationNightContext.Provider>);
  expect(StyleSheet.flatten(screen.getByLabelText('Open ride controls').props.style).backgroundColor)
    .toBe(darkColors.surfaceRaised);
  await app.rerender(<NavigationNightContext.Provider value={false}><RideBar /></NavigationNightContext.Provider>);
  expect(StyleSheet.flatten(screen.getByLabelText('Open ride controls').props.style).backgroundColor)
    .toBe(colors.surfaceRaised);
});

test('iPhone map group tile opens existing private controls without opting in the guest', async () => {
  mockRide = { rideId: 'ride-one', isHost: false };
  const tile = { position: 'absolute', left: 8, bottom: 80 } as const;
  const app = await render(<RideBar controlsVisible={false} mapVoiceTile={tile} />);
  const control = () => screen.getByRole('button', { name: 'Group ride microphone' });
  expect(control().props.accessibilityValue.text).toBe('Voice off');
  expect(screen.queryByLabelText('Open ride controls')).toBeNull();
  await fireEvent.press(control());
  expect(screen.getByTestId('full-ride-controls-sheet')).toBeTruthy();
  expect(mockPreflight).not.toHaveBeenCalled();
  expect(mockEnable).not.toHaveBeenCalled();
  expect(mockClient.getRideVoiceToken).not.toHaveBeenCalled();

  await app.rerender(<RideBar controlsVisible={false} mapVoiceTile={tile} />);
  expect(control().props.accessibilityState.disabled).toBe(false);
  expect(screen.getByTestId('full-ride-controls-sheet')).toBeTruthy();
});

test('iPhone Group Ride reports SDK reconnecting without replacing the room or changing mute intent', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  try {
    mockRide = { rideId: 'ride-one', isHost: true };
    mockMuted = true;
    const view = await render(<RideBar />);
    await waitFor(() => expect(mockRoom.mock.lastCall?.[0].connect).toBe(true));
    expect(mockReportConnected).toHaveBeenLastCalledWith('ride', false);
    await roomEvent('onConnected');
    expect(mockReportConnected).toHaveBeenLastCalledWith('ride', true);
    const roomCount = mockConnectionSetup.mock.calls.length;
    mockTransportState = 'reconnecting';
    await view.rerender(<RideBar />);
    expect(screen.getByText('Reconnecting voice · Mic muted')).toBeTruthy();
    expect(mockReportConnected).toHaveBeenLastCalledWith('ride', false);
    expect(mockConnectionSetup).toHaveBeenCalledTimes(roomCount);
    expect(mockSetMuted).not.toHaveBeenCalled();
    expect(mockRelease).not.toHaveBeenCalled();
    mockTransportState = 'connected';
    await view.rerender(<RideBar />);
    expect(screen.getByText('Mic muted')).toBeTruthy();
    expect(mockReportConnected).toHaveBeenLastCalledWith('ride', true);
    expect(mockConnectionSetup).toHaveBeenCalledTimes(roomCount);
  } finally { platform.restore(); }
});


test('iPhone view-only riders see stale group positions and recovery without a Live sharing badge', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  try {
    mockRide = { rideId: 'ride-one', isHost: false };
    mockOffline = true;
    const app = await render(<><HostPanel /><RideBar rideDetailsVisible /></>);
    expect(screen.getByLabelText('Can’t reach Rider Comms. Group positions are out of date.')).toBeTruthy();
    expect(screen.getByText('Can’t reach Rider Comms. Group positions are out of date.')).toBeTruthy();
    expect(screen.queryByText('Live')).toBeNull();
    mockOffline = false;
    await app.rerender(<><HostPanel /><RideBar rideDetailsVisible /></>);
    expect(screen.queryByText('Offline')).toBeNull();
    expect(screen.queryByText('Can’t reach Rider Comms. Group positions are out of date.')).toBeNull();
    expect(screen.queryByText('Live')).toBeNull();
  } finally {
    platform.restore();
  }
});

test('duplicate identity disconnect releases the room and never automatically fights the competing connection', async () => {
  jest.useFakeTimers();
  try {
    mockRide = { rideId: 'ride-one', isHost: true };
    mockMuted = true;
    const view = await render(<RideBar />);
    await waitFor(() => expect(mockRoom.mock.lastCall?.[0].connect).toBe(true));
    const previous = mockRoom.mock.lastCall?.[0] as RoomProps;
    await roomEvent('onConnected');
    await fireEvent.press(screen.getByLabelText('Open ride controls'));
    await act(async () => { previous.onDisconnected(DisconnectReason.DUPLICATE_IDENTITY); });
    expect(screen.getByText(/Voice is connected elsewhere/)).toBeTruthy();
    expect(mockRoom.mock.lastCall?.[0].connect).toBe(false);
    expect(mockRelease).toHaveBeenCalled();
    await act(async () => {
      previous.onError(new Error('late duplicate error'));
      previous.onConnected();
      jest.advanceTimersByTime(60_000);
    });
    expect(mockClient.getRideVoiceToken).toHaveBeenCalledTimes(1);
    expect(mockRoom.mock.lastCall?.[0].connect).toBe(false);
    expect(mockSetMuted).not.toHaveBeenCalled();
    mockClient.getRideVoiceToken.mockResolvedValueOnce({ token: 'deliberate-new-token', url: 'wss://local.invalid' });
    await fireEvent.press(screen.getByLabelText('Retry voice connection'));
    await waitFor(() => expect(mockRoom.mock.lastCall?.[0]).toMatchObject({ token: 'deliberate-new-token', connect: true }));
    expect(mockClient.getRideVoiceToken).toHaveBeenCalledTimes(2);
    expect(mockSetMuted).not.toHaveBeenCalled();
    expect(mockVox).not.toHaveBeenCalledWith(true);
    await view.unmount();
  } finally { jest.useRealTimers(); }
});

test('retry never renders the previous credential as connectable while awaiting fresh authorization', async () => {
  mockRide = { rideId: 'ride-one', isHost: true };
  const view = await render(<RideBar />);
  await waitFor(() => expect(mockRoom.mock.lastCall?.[0].connect).toBe(true));
  await roomEvent('onConnected');
  await roomEvent('onError', new Error('network dropped'));
  await fireEvent.press(screen.getByLabelText('Open ride controls'));
  let complete!: (result: { token: string; url: string }) => void;
  mockClient.getRideVoiceToken.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
  mockRoom.mockClear();
  await fireEvent.press(screen.getByLabelText('Retry voice connection'));
  expect(mockClient.getRideVoiceToken).toHaveBeenCalledTimes(2);
  expect(mockRoom.mock.calls.some(([props]) => props.connect && props.token === 'local-test-token')).toBe(false);
  await act(async () => { complete({ token: 'fresh-token', url: 'wss://local.invalid' }); });
  await waitFor(() => expect(mockRoom.mock.lastCall?.[0]).toMatchObject({ token: 'fresh-token', connect: true }));
  await view.unmount();
});

test('map group microphone long press and accessibility actions open controls, Open mic remains explicit, closing the sheet does not unmute', async () => {
  mockRide = { rideId: 'ride-one', isHost: true };
  const tile = { position: 'absolute', left: 8, bottom: 80 } as const;
  const app = await render(<RideBar controlsVisible={false} mapVoiceTile={tile} />);
  await waitFor(() => expect(mockRoom.mock.lastCall?.[0].connect).toBe(true));
  await roomEvent('onConnected');
  const control = () => screen.getByRole('button', { name: 'Group ride microphone' });
  await fireEvent(control(), 'longPress');
  expect(screen.getByTestId('full-ride-controls-sheet')).toBeTruthy();
  const openMic = () => screen.getByRole('switch', { name: 'Open mic' });
  expect(openMic().props.accessibilityState.checked).toBe(false);
  await fireEvent.press(openMic());
  expect(mockSetOpenMic).toHaveBeenCalledWith('ride', true);
  mockOpenMicSource = 'ride';
  await app.rerender(<RideBar controlsVisible={false} mapVoiceTile={tile} />);
  expect(openMic().props.accessibilityState.checked).toBe(true);
  await fireEvent(screen.getByTestId('full-ride-controls-sheet'), 'requestClose');
  expect(screen.queryByTestId('full-ride-controls-sheet')).toBeNull();
  await fireEvent(control(), 'accessibilityAction', { nativeEvent: { actionName: 'longpress' } });
  expect(screen.getByTestId('full-ride-controls-sheet')).toBeTruthy();
  expect(mockSetMuted).not.toHaveBeenCalled();
  await app.unmount();
});

test('temporary disconnected group voice automatically requests fresh credentials after its bounded delay without changing mute', async () => {
  jest.useFakeTimers();
  try {
    mockRide = { rideId: 'ride-one', isHost: true };
    mockMuted = true;
    const app = await render(<RideBar />);
    await waitFor(() => expect(mockRoom.mock.lastCall?.[0].connect).toBe(true));
    await roomEvent('onConnected');
    await roomEvent('onDisconnected');
    mockClient.getRideVoiceToken.mockResolvedValueOnce({ token: 'auto-retry-token', url: 'wss://local.invalid' });
    await act(async () => { await jest.advanceTimersByTimeAsync(60_000); });
    expect(mockClient.getRideVoiceToken).toHaveBeenCalledTimes(2);
    expect(mockRoom.mock.lastCall?.[0]).toMatchObject({ token: 'auto-retry-token', connect: true });
    expect(mockSetMuted).not.toHaveBeenCalled();
    await app.unmount();
  } finally { jest.useRealTimers(); }
});


test('group voice reports only confirmed current-room readiness and cannot re-arm Open mic from a stale attempt', async () => {
  mockRide = { rideId: 'ride-one', isHost: true };
  const app = await render(<RideBar />);
  const value = () => screen.getByLabelText('Open ride controls').props.accessibilityValue.text;
  await waitFor(() => expect(mockRoom.mock.lastCall?.[0].connect).toBe(true));
  const previous = mockRoom.mock.lastCall?.[0] as RoomProps;
  expect(value()).toBe('Connecting voice');
  expect(mockReportConnected).toHaveBeenLastCalledWith('ride', false);
  await fireEvent.press(screen.getByLabelText('Open ride controls'));
  expect(screen.queryByRole('switch', { name: 'Open mic' })).toBeNull();
  await act(async () => previous.onConnected());
  expect(mockReportConnected).toHaveBeenLastCalledWith('ride', true);
  expect(screen.getByRole('switch', { name: 'Open mic' })).toBeTruthy();
  await act(async () => previous.onError(new Error('network dropped')));
  expect(mockReportConnected).toHaveBeenLastCalledWith('ride', false);
  expect(mockSetOpenMic).toHaveBeenCalledWith('ride', false);
  expect(screen.queryByRole('switch', { name: 'Open mic' })).toBeNull();
  mockClient.getRideVoiceToken.mockResolvedValueOnce({ token: 'fresh-token', url: 'wss://local.invalid' });
  await fireEvent.press(screen.getByLabelText('Retry voice connection'));
  await waitFor(() => expect(mockRoom.mock.lastCall?.[0]).toMatchObject({ token: 'fresh-token', connect: true }));
  expect(screen.getAllByText('Connecting voice').length).toBeGreaterThan(0);
  expect(mockReportConnected).toHaveBeenLastCalledWith('ride', false);
  await act(async () => previous.onConnected());
  expect(mockReportConnected).toHaveBeenLastCalledWith('ride', false);
  expect(screen.queryByRole('switch', { name: 'Open mic' })).toBeNull();
  await roomEvent('onConnected');
  expect(mockReportConnected).toHaveBeenLastCalledWith('ride', true);
  await roomEvent('onDisconnected');
  expect(mockReportConnected).toHaveBeenLastCalledWith('ride', false);
  expect(screen.queryByRole('switch', { name: 'Open mic' })).toBeNull();
  expect(mockSetMuted).not.toHaveBeenCalled();
  await app.unmount();
});
