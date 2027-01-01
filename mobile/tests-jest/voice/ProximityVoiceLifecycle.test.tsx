import * as React from 'react';
import { Pressable, Text, Platform } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ProximityVoiceResponse } from '../../src/api/client';
import { ConnectionState, DisconnectReason } from 'livekit-client';
import { ProximityVoice } from '../../src/voice/ProximityVoice';
import { NavigationNightContext } from '../../src/navigationTone';
import { colors, darkColors } from '../../src/theme';
import { VoiceMuteProvider } from '../../src/voice/VoiceMuteContext';

type Room = {
  token: string;
  connect: boolean;
  children: React.ReactNode;
  onConnected: () => void;
  onDisconnected: (reason?: DisconnectReason) => void;
  onError: () => void;
  onMediaDeviceFailure: () => void;
};
type Sheet = {
  visible: boolean;
  voiceStatus?: React.ReactNode;
  nearbySummary?: React.ReactNode;
  reportOnly?: boolean;
  peers: ReadonlyMap<string, string>;
  canReport?: (id: string) => boolean;
  mutedPeers: ReadonlySet<string>;
  statusOf: (id: string) => string;
  onToggleMute: (id: string) => void;
  onBlocked: (id: string) => void;
  onClose: () => void;
};
const mockRooms = new Map<string, Room>();
const mockConnectionSetup = jest.fn();
const mockListenerSetup = jest.fn();
const mockSpeakers = new Map<string, (ids: string[]) => void>();
const mockRoomToken = React.createContext('');
let mockParticipants: Record<string, { identity: string }[]> = {};
let mockSpeaking = false;
let mockTransportState = ConnectionState.Connected;
const mockSetNearbyMotionTracking = jest.fn();
let mockMovement: 'stationary' | 'moving' | 'unknown' = 'stationary';
let mockFreshStop = true;
let mockSheet: Sheet | null = null;
let mockRenderSummary = false;
let mockMicrophoneFailure: ((message: string) => void) | null = null;
const mockAcquire = jest.fn<Promise<void>, []>();
const mockRelease = jest.fn<Promise<void>, []>();
const mockClient = {
  getChannelVoiceToken: jest.fn<Promise<ProximityVoiceResponse>, []>(),
  getPublicProfile: jest.fn<Promise<{ displayName: string; handle: string }>, [string]>(),
};

jest.mock('../../src/auth/AuthContext', () => ({ useAuth: () => ({ client: mockClient, riderId: 'self' }) }));
jest.mock('../../src/ride/RideContext', () => ({ useRide: () => ({ activeRide: null }) }));
jest.mock('../../src/safety/MovementSafetyContext', () => ({
  useMovementSafety: () => ({ movementState: mockMovement, canReportWhileStopped: () => mockFreshStop, setNearbyMotionTracking: mockSetNearbyMotionTracking }),
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('../../src/audio/audioSession', () => ({
  acquireVoiceAudioSession: () => mockAcquire(), releaseVoiceAudioSession: () => mockRelease(),
}));
jest.mock('../../src/audio/useVoiceActivity', () => ({ useVoiceActivity: (_enabled: boolean, onError: (message: string) => void) => {
  mockMicrophoneFailure = onError;
  return mockSpeaking;
} }));
jest.mock('../../src/voice/ActiveSpeakerBridge', () => ({
  ActiveSpeakerBridge: ({ onSpeakerIdsChange }: { onSpeakerIdsChange: (ids: string[]) => void }) => {
    const token = jest.requireActual('react').useContext(mockRoomToken) as string;
    mockSpeakers.set(token, onSpeakerIdsChange);
    return null;
  },
}));
jest.mock('../../src/audio/LiveKitAudioPriorityBridge', () => ({ LiveKitAudioPriorityBridge: () => null }));
jest.mock('../../src/voice/VoicePeopleSheet', () => ({ VoicePeopleSheet: (props: Sheet) => {
  mockSheet = props;
  return mockRenderSummary && props.visible ? props.nearbySummary : null;
} }));
jest.mock('@livekit/react-native', () => ({
  LiveKitRoom: (props: Room) => {
    mockRooms.set(props.token, props);
    const { connect, token, onError, onConnected, onDisconnected, onMediaDeviceFailure } = props;
    // Mirror the callback dependencies of native LiveKit's useLiveKitRoom.
    jest.requireActual<typeof React>('react').useEffect(() => {
      if (connect) mockConnectionSetup(token);
    }, [connect, token, onError]);
    jest.requireActual<typeof React>('react').useEffect(() => {
      mockListenerSetup(token);
    }, [token, onError, onConnected, onDisconnected, onMediaDeviceFailure]);
    return <mockRoomToken.Provider value={props.token}>{props.children}</mockRoomToken.Provider>;
  },
  useConnectionState: () => mockTransportState,
  useRemoteParticipants: () => {
    const token = jest.requireActual('react').useContext(mockRoomToken) as string;
    return mockParticipants[token] ?? [];
  },
}));

const fixture = (ids: string[], rev = '', paused = false): ProximityVoiceResponse => ({
  refreshAfterMs: 30_000, authorizationLeaseMs: 60_000, paused,
  connections: ids.map(peerId => ({ peerId, url: 'wss://example.invalid', token: peerId + rev })),
});
function tree(overrides: Partial<React.ComponentProps<typeof ProximityVoice>> = {}): React.JSX.Element {
  return <VoiceMuteProvider><ProximityVoice enabled showHeaderDetails={false} {...overrides} /></VoiceMuteProvider>;
}
const flush = () => act(async () => {});
async function roomConnected(id: string) {
  await act(async () => { mockRooms.get(id)!.onConnected(); });
}
async function showPeople() {
  await fireEvent.press(screen.getByRole('button', { name: 'Nearby riders and voice controls' }));
  expect(mockSheet?.visible).toBe(true);
}
beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  mockFreshStop = true;
  mockRooms.clear();
  mockTransportState = ConnectionState.Connected;
  mockConnectionSetup.mockClear();
  mockListenerSetup.mockClear();
  mockSpeakers.clear();
  mockParticipants = {};
  mockSpeaking = false;
  mockMovement = 'stationary';
  mockSheet = null;
  mockRenderSummary = false;
  mockClient.getChannelVoiceToken.mockReset().mockResolvedValue(fixture([]));
  mockClient.getPublicProfile.mockReset().mockImplementation(async id => ({ displayName: 'Rider ' + id, handle: id }));
  mockAcquire.mockReset().mockResolvedValue(undefined);
  mockRelease.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('Nearby reuses its transport and listeners across playback and screen updates, then accepts a new session', async () => {
  mockClient.getChannelVoiceToken.mockResolvedValue(fixture(['A']));
  const view = await render(tree());
  await flush();
  await roomConnected('A');
  const original = mockRooms.get('A')!;
  expect(mockConnectionSetup.mock.calls).toEqual([['A']]);
  expect(mockListenerSetup.mock.calls).toEqual([['A']]);

  mockParticipants.A = [{ identity: 'A' }];
  await view.rerender(tree({ showHeaderDetails: true }));
  await act(async () => { mockSpeakers.get('A')!(['A']); });
  await view.rerender(tree());
  expect(mockConnectionSetup.mock.calls).toEqual([['A']]);
  expect(mockListenerSetup.mock.calls).toEqual([['A']]);

  await view.rerender(tree({ enabled: false }));
  mockClient.getChannelVoiceToken.mockResolvedValue(fixture(['A'], '-new'));
  await view.rerender(tree());
  await flush();
  await roomConnected('A-new');
  const current = mockRooms.get('A-new')!;
  expect(mockConnectionSetup.mock.calls).toEqual([['A'], ['A-new']]);
  expect(mockListenerSetup.mock.calls).toEqual([['A'], ['A-new']]);
  expect(current.onError).not.toBe(original.onError);
  await act(async () => original.onError());
  expect(mockRooms.get('A-new')?.connect).toBe(true);
  expect(mockClient.getChannelVoiceToken).toHaveBeenCalledTimes(2);
});

test('separates a connected transport from a rider who can be heard, shows speakers, and mutes the local microphone', async () => {
  expect(ConnectionState.Connected).toBe('connected');
  mockClient.getChannelVoiceToken.mockResolvedValue(fixture(['A']));
  const view = await render(tree());
  await flush();
  await roomConnected('A');
  expect(mockRooms.get('A')?.connect).toBe(true);
  expect(screen.getByRole('button', { name: /connecting|waiting|mute microphone/i })).toBeTruthy();
  mockParticipants.A = [{ identity: 'A' }];
  mockSpeaking = true;
  await view.rerender(tree());
  await act(async () => { mockSpeakers.get('A')!(['A']); });
  expect(screen.getByLabelText(/Rider A.*speaking/i)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: /tap to mute microphone/i }));
  expect(screen.getByRole('button', { name: /tap to unmute microphone/i })).toBeTruthy();
  await act(async () => { mockSpeakers.get('A')!([]); });
  expect(screen.queryByLabelText(/Rider A.*speaking/i)).toBeNull();
  mockParticipants.A = [];
  await view.rerender(tree());
  await view.unmount();
  expect(mockRelease).toHaveBeenCalled();
});

test('iPhone keeps recent confirmed voice riders reportable after leaving', async () => {
  mockClient.getChannelVoiceToken.mockResolvedValue(fixture(['A', 'B']));
  mockClient.getPublicProfile.mockRejectedValueOnce(new Error('offline'));
  mockParticipants.A = [{ identity: 'A' }];
  const view = await render(tree({ showHeaderDetails: true }));
  await flush();
  await roomConnected('A');
  await showPeople();
  expect(mockSheet?.peers.get('A')).toBe('Nearby rider');
  expect(mockSheet?.statusOf('A')).toBe('On voice');
  expect(mockSheet?.canReport?.('B')).toBe(false);
  expect(mockSheet?.canReport?.('A')).toBe(true);
  await act(async () => { mockSheet?.onClose(); });
  await view.rerender(tree({ enabled: false, showHeaderDetails: true }));
  await fireEvent.press(screen.getByRole('button', { name: 'Report a nearby rider' }));
  expect(mockSheet?.reportOnly).toBe(true);
  expect([...mockSheet!.peers.keys()]).toEqual(['A']);
  expect(mockSheet?.statusOf('A')).toBe('');
  await act(async () => mockSheet?.onClose());
  mockMovement = 'moving';
  await view.rerender(tree({ enabled: false, showHeaderDetails: true }));
  expect(screen.getByRole('button', { name: 'Report a nearby rider' })).toBeTruthy();
});

test('muting drops only that pair; unmuting requests a fresh credential and ignores stale callbacks', async () => {
  mockClient.getChannelVoiceToken.mockResolvedValueOnce(fixture(['A', 'B'])).mockResolvedValue(fixture(['A', 'B'], '2'));
  const view = await render(tree({ showHeaderDetails: true }));
  await flush();
  await showPeople();
  const stale = mockRooms.get('A')!;
  await act(async () => { mockSheet?.onToggleMute('A'); });
  expect(mockSheet?.mutedPeers.has('A')).toBe(true);
  await act(async () => { stale.onConnected(); stale.onError(); stale.onDisconnected(); });
  expect(mockClient.getChannelVoiceToken).toHaveBeenCalledTimes(1);
  await act(async () => { mockSheet?.onToggleMute('A'); });
  expect(mockRooms.get('A2')?.connect).toBe(true);
  expect(mockRooms.has('B2')).toBe(false);
  await act(async () => { mockSheet?.onBlocked('B'); });
  expect(mockSheet?.mutedPeers.has('B')).toBe(true);
  await view.unmount();
});

test('ignores retired room callbacks when unmuting receives the same authorised token', async () => {
  mockClient.getChannelVoiceToken.mockResolvedValue(fixture(['A', 'B']));
  mockParticipants.A = [{ identity: 'A' }];
  mockParticipants.B = [{ identity: 'B' }];
  const view = await render(tree({ showHeaderDetails: true }));
  await flush();
  await roomConnected('A');
  await roomConnected('B');
  await showPeople();
  const retired = mockRooms.get('A')!;
  await act(async () => { mockSheet?.onToggleMute('A'); });
  expect(mockSheet?.mutedPeers.has('A')).toBe(true);
  await act(async () => { mockSheet?.onToggleMute('A'); });
  await flush();
  const replacement = mockRooms.get('A')!;
  expect(replacement.onError).not.toBe(retired.onError);
  expect(replacement.connect).toBe(true);
  await roomConnected('A');
  await view.rerender(tree());
  await fireEvent.press(screen.getByRole('button', { name: /tap to mute microphone/i }));
  const calls = mockClient.getChannelVoiceToken.mock.calls.length;
  await act(async () => { retired.onConnected(); retired.onMediaDeviceFailure(); retired.onError(); retired.onDisconnected(); });
  expect(mockClient.getChannelVoiceToken).toHaveBeenCalledTimes(calls);
  expect(mockRooms.get('A')?.onError).toBe(replacement.onError);
  expect(mockSheet?.statusOf('A')).toBe('On voice');
  expect(mockSheet?.statusOf('B')).toBe('On voice');
  expect(screen.getByRole('button', { name: /tap to unmute microphone/i })).toBeTruthy();
  expect(mockRelease).not.toHaveBeenCalled();
  await act(async () => { replacement.onError(); replacement.onDisconnected(); });
  expect(mockClient.getChannelVoiceToken).toHaveBeenCalledTimes(calls + 1);
  expect(mockSheet?.statusOf('B')).toBe('On voice');
  expect(mockRelease).not.toHaveBeenCalled();
  await view.unmount();
});

test('displays a shared header issue and retries a failed audio session without losing mute controls', async () => {
  mockAcquire.mockRejectedValueOnce(new Error('audio route unavailable'));
  mockClient.getChannelVoiceToken.mockResolvedValue(fixture(['A']));
  const tone = jest.fn();
  const issue: React.ComponentProps<typeof ProximityVoice>['renderHeaderIssue'] = ({ message, onRetry }) =>
    <Pressable accessibilityRole="button" accessibilityLabel="Retry Nearby" onPress={onRetry}><Text>{message}</Text></Pressable>;
  const view = await render(tree({ showHeaderDetails: true, renderHeaderIssue: issue, onHeaderIssueTone: tone }));
  await flush();
  expect(tone).toHaveBeenLastCalledWith('error');
  await fireEvent.press(screen.getByRole('button', { name: 'Retry Nearby' }));
  expect(mockRooms.get('A')?.connect).toBe(true);
  await act(async () => { mockRooms.get('A')!.onMediaDeviceFailure(); });
  expect(tone).toHaveBeenLastCalledWith('error');
  await fireEvent.press(screen.getByRole('button', { name: 'Retry Nearby' }));
  await act(async () => { mockMicrophoneFailure?.(''); });
  expect(tone).toHaveBeenLastCalledWith('error');
  await view.unmount();
  expect(tone).toHaveBeenLastCalledWith(null);
});

test('active guidance sends one failed audio status to the shared banner and preserves retry', async () => {
  mockAcquire.mockRejectedValueOnce(new Error('audio route unavailable'));
  mockClient.getChannelVoiceToken.mockResolvedValue(fixture(['A']));
  const issue: React.ComponentProps<typeof ProximityVoice>['renderHeaderIssue'] = ({ message, onRetry }) =>
    <Pressable accessibilityRole="button" accessibilityLabel="Retry from navigation banner" onPress={onRetry}><Text>{message}</Text></Pressable>;
  const view = await render(tree({ showHeaderDetails: false, renderHeaderIssue: issue }));
  await flush();
  expect(screen.getAllByRole('button')).toHaveLength(1);
  expect(screen.queryByRole('button', { name: /unavailable.*retry/i })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Retry from navigation banner' }));
  expect(mockRooms.get('A')?.connect).toBe(true);
  expect(screen.queryByRole('button', { name: 'Retry from navigation banner' })).toBeNull();
  await view.unmount();
});

test('distinguishes a server pause from a failed request and recovery', async () => {
  mockClient.getChannelVoiceToken.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(fixture([], '', true));
  const view = await render(tree());
  await flush();
  await fireEvent.press(screen.getByRole('button', { name: /unavailable.*retry/i }));
  expect(screen.getByText('Nearby Voice is paused right now')).toBeTruthy();
  await view.unmount();
});

test('preserves the healthy pair during a partial failure and slows rapid repeated reconnects', async () => {
  jest.useFakeTimers();
  mockParticipants.A = [{ identity: 'A' }];
  let allowReplacement!: (reply: ProximityVoiceResponse) => void;
  const pending = new Promise<ProximityVoiceResponse>(resolve => { allowReplacement = resolve; });
  mockClient.getChannelVoiceToken
    .mockResolvedValueOnce(fixture(['A', 'B']))
    .mockImplementationOnce(() => pending);
  const view = await render(tree());
  await flush();
  await roomConnected('A');
  await roomConnected('B');
  const first = mockRooms.get('B')!;
  await act(async () => { first.onError(); });
  expect(screen.getByRole('button', { name: /1 available.*retry disconnected riders/i })).toBeTruthy();
  expect(mockClient.getChannelVoiceToken).toHaveBeenCalledTimes(2);
  mockClient.getChannelVoiceToken.mockResolvedValue(fixture(['A', 'B'], '2'));
  await fireEvent.press(screen.getByRole('button', { name: /retry disconnected riders/i }));
  expect(mockRooms.get('B2')?.connect).toBe(true);
  expect(mockRooms.has('A2')).toBe(false);
  await act(async () => { allowReplacement(fixture(['C'])); });
  expect(mockRooms.has('C')).toBe(false);
  await roomConnected('B2');

  mockClient.getChannelVoiceToken.mockResolvedValue(fixture(['A', 'B'], '3'));
  const calls = mockClient.getChannelVoiceToken.mock.calls.length;
  await act(async () => { mockRooms.get('B2')!.onDisconnected(); });
  expect(mockClient.getChannelVoiceToken).toHaveBeenCalledTimes(calls);
  await act(async () => { await jest.advanceTimersByTimeAsync(5_000); });
  expect(mockClient.getChannelVoiceToken).toHaveBeenCalledTimes(calls + 1);
  expect(mockRooms.get('B3')?.connect).toBe(true);
  expect(mockRooms.has('A3')).toBe(false);
  await view.unmount();
});

test('an expired server lease removes the pair before recovery, even if a refresh is hung', async () => {
  jest.useFakeTimers();
  mockParticipants.A = [{ identity: 'A' }];
  mockClient.getChannelVoiceToken
    .mockResolvedValueOnce(fixture(['A']))
    .mockImplementationOnce(() => new Promise(() => {}));
  const view = await render(tree());
  await flush();
  await roomConnected('A');
  const old = mockRooms.get('A')!;
  await act(async () => { await jest.advanceTimersByTimeAsync(60_000); });
  expect(screen.getByRole('button', { name: /reconnecting.*retry/i })).toBeTruthy();
  await act(async () => { old.onConnected(); old.onError(); });
  expect(screen.getByRole('button', { name: /reconnecting.*retry/i })).toBeTruthy();
  mockClient.getChannelVoiceToken.mockResolvedValue(fixture(['A'], 'fresh'));
  await fireEvent.press(screen.getByRole('button', { name: /reconnecting.*retry/i }));
  expect(mockRooms.get('Afresh')?.connect).toBe(true);
  await view.unmount();
});

test('Trip details opens the report controls without covering the map header and keeps controls available to a moving iPhone', async () => {
  mockClient.getChannelVoiceToken.mockResolvedValue(fixture(['A']));
  mockParticipants.A = [{ identity: 'A' }];
  const close = jest.fn();
  const view = await render(tree({ showTripPeople: true, onCloseTripPeople: close }));
  await flush();
  await roomConnected('A');
  expect(mockSheet?.visible).toBe(true);
  expect(mockSheet?.canReport?.('A')).toBe(true);
  // The sheet owns healthy voice status while open, so the dimmed map does not show a duplicate.
  expect(mockSheet?.voiceStatus).toBeTruthy();
  expect(screen.queryByRole('button', { name: /tap to mute microphone/i })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Nearby riders and voice controls' })).toBeNull();
  const report = mockSheet!.canReport!;
  await act(async () => { mockSheet?.onClose(); });
  expect(close).toHaveBeenCalledTimes(1);
  mockMovement = 'moving';
  await view.rerender(tree({ showTripPeople: true, onCloseTripPeople: close }));
  expect(mockSheet?.visible).toBe(true);
  expect(mockSheet?.canReport?.('A')).toBe(true);
  expect(report('A')).toBe(true);
});

test('the Nearby Voice map control tracks iPhone night appearance without remounting voice', async () => {
  function withNight(night: boolean) {
    return <NavigationNightContext.Provider value={night}>{tree({ showHeaderDetails: true })}</NavigationNightContext.Provider>;
  }
  const app = await render(withNight(false));
  await flush();
  const details = () => screen.getByRole('button', { name: 'Nearby riders and voice controls' });
  expect(details()).toHaveStyle({ backgroundColor: colors.surface });
  const tokenRequests = mockClient.getChannelVoiceToken.mock.calls.length;
  await app.rerender(withNight(true));
  expect(details()).toHaveStyle({ backgroundColor: darkColors.surface });
  expect(mockClient.getChannelVoiceToken).toHaveBeenCalledTimes(tokenRequests);
});

test('iPhone keeps the same Nearby pair and badge during SDK-only reconnection', async () => {
  mockClient.getChannelVoiceToken.mockResolvedValue(fixture(['A']));
  mockParticipants.A = [{ identity: 'A' }];
  const view = await render(tree({ showHeaderDetails: true }));
  await flush();
  await roomConnected('A');
  await showPeople();
  expect(mockSheet?.statusOf('A')).toBe('On voice');
  const tokenCalls = mockClient.getChannelVoiceToken.mock.calls.length;

  mockTransportState = ConnectionState.SignalReconnecting;
  mockParticipants.A = [];
  await view.rerender(tree({ showHeaderDetails: true }));
  expect(mockSheet?.statusOf('A')).toBe('On voice');
  expect(mockClient.getChannelVoiceToken).toHaveBeenCalledTimes(tokenCalls);
  expect(mockConnectionSetup).toHaveBeenCalledTimes(1);
  expect(mockRelease).not.toHaveBeenCalled();

  mockTransportState = ConnectionState.Connected;
  mockParticipants.A = [{ identity: 'A' }];
  await view.rerender(tree({ showHeaderDetails: true }));
  expect(mockSheet?.statusOf('A')).toBe('On voice');
  expect(mockConnectionSetup).toHaveBeenCalledTimes(1);
});

test('Android driver movement disables Nearby reports without closing mute or block controls', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  mockClient.getChannelVoiceToken.mockResolvedValue(fixture(['A']));
  mockParticipants.A = [{ identity: 'A' }];
  const view = await render(tree({ showHeaderDetails: true }));
  await flush();
  await roomConnected('A');
  await showPeople();
  expect(mockSetNearbyMotionTracking).toHaveBeenCalledWith(true);
  const guard = mockSheet!.canReport!;
  mockFreshStop = false;
  expect(guard('A')).toBe(false); // Fresh moving fix arrives before React renders.
  mockFreshStop = true;
  expect(guard('A')).toBe(true);
  mockMovement = 'moving';
  await view.rerender(tree({ showHeaderDetails: true }));
  expect(mockSheet?.visible).toBe(true);
  expect(guard('A')).toBe(false); // An already-open report must recheck.
  expect(mockSheet?.onToggleMute).toBeDefined();
  expect(mockSheet?.onBlocked).toBeDefined();
  mockMovement = 'unknown';
  await view.rerender(tree({ showHeaderDetails: true }));
  expect(guard('A')).toBe(false);
  await view.rerender(tree({ enabled: false, showHeaderDetails: true }));
  expect(mockSetNearbyMotionTracking).toHaveBeenCalledWith(false);
});

test('duplicate-identity pair remains disconnected through routine refresh while other riders stay connected', async () => {
  jest.useFakeTimers();
  mockParticipants.A = [{ identity: 'A' }];
  mockClient.getChannelVoiceToken.mockResolvedValue(fixture(['A', 'B']));
  const view = await render(tree());
  await flush();
  await roomConnected('A');
  await roomConnected('B');
  const previous = mockRooms.get('B')!;
  await act(async () => { previous.onDisconnected(DisconnectReason.DUPLICATE_IDENTITY); });
  expect(screen.getByRole('button', { name: /connection elsewhere.*retry disconnected riders/i })).toBeTruthy();
  expect(mockClient.getChannelVoiceToken).toHaveBeenCalledTimes(1);
  mockClient.getChannelVoiceToken.mockResolvedValue(fixture(['A', 'B'], '2'));
  await act(async () => { jest.advanceTimersByTime(30_000); });
  expect(mockRooms.has('B2')).toBe(false);
  expect(mockRooms.has('A2')).toBe(false);
  expect(mockRooms.get('A')?.connect).toBe(true);
  expect(screen.getByRole('button', { name: /connection elsewhere.*retry disconnected riders/i })).toBeTruthy();
  await act(async () => { previous.onConnected(); previous.onError(); });
  expect(mockRooms.has('B2')).toBe(false);
  mockClient.getChannelVoiceToken.mockResolvedValue(fixture(['A', 'B'], '3'));
  await fireEvent.press(screen.getByRole('button', { name: /retry disconnected riders/i }));
  await flush();
  expect(mockRooms.get('B3')?.connect).toBe(true);
  expect(mockRooms.has('A3')).toBe(false);
  await view.unmount();
});

test('connected Nearby rider can explicitly select Open mic, but authorization revocation disables the old room and clears consent', async () => {
  jest.useFakeTimers();
  mockRenderSummary = true;
  mockParticipants.A = [{ identity: 'A' }];
  mockClient.getChannelVoiceToken.mockResolvedValueOnce(fixture(['A'])).mockResolvedValueOnce(fixture([]));
  const app = await render(tree({ showHeaderDetails: true }));
  await flush();
  await roomConnected('A');
  await showPeople();
  const openMic = () => screen.getByRole('switch', { name: 'Open mic' });
  expect(openMic().props.accessibilityState.checked).toBe(false);
  await fireEvent.press(openMic());
  expect(openMic().props.accessibilityState.checked).toBe(true);
  const oldRoom = mockRooms.get('A')!;
  await act(async () => { await jest.advanceTimersByTimeAsync(30_000); });
  expect(mockClient.getChannelVoiceToken).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('switch', { name: 'Open mic' })).toBeNull();
  await act(async () => oldRoom.onConnected());
  expect(screen.queryByRole('switch', { name: 'Open mic' })).toBeNull();
  await app.unmount();
});
