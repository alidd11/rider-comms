import { act, renderHook } from '@testing-library/react-native';
import { createVoiceTransmitController, useVoiceActivity } from '../../src/audio/useVoiceActivity';
import type { LocalAudioTrack } from 'livekit-client';
import { Platform } from 'react-native';
import { audioEngine } from '../../src/audio/audioEngine';
import { reportPrivateDiagnostic } from '../../src/errors/privateDiagnostics';

const mockUseConnectionState = jest.fn();
const mockUseLocalParticipant = jest.fn();
const mockUseTrackVolume = jest.fn();
const mockUseRemoteParticipants = jest.fn();
type NativeSpeechEvent = { event: 'started' | 'ended' };
const mockSpeechListeners = new Set<(event: NativeSpeechEvent) => void>();
const mockAddSpeechListener = jest.fn((fn: (event: NativeSpeechEvent) => void) => mockSpeechListeners.add(fn));
const mockRemoveSpeechListener = jest.fn((fn: (event: NativeSpeechEvent) => void) => mockSpeechListeners.delete(fn));

jest.mock('../../src/errors/privateDiagnostics', () => ({ reportPrivateDiagnostic: jest.fn() }));

jest.mock('@livekit/react-native', () => ({
  useConnectionState: () => mockUseConnectionState(),
  useLocalParticipant: () => mockUseLocalParticipant(),
  useRemoteParticipants: () => mockUseRemoteParticipants(),
  useTrackVolume: (...args: unknown[]) => mockUseTrackVolume(...args),
  audioDeviceModuleEvents: {
    addSpeechActivityListener: (fn: (event: NativeSpeechEvent) => void) => mockAddSpeechListener(fn),
    removeSpeechActivityListener: (fn: (event: NativeSpeechEvent) => void) => mockRemoveSpeechListener(fn),
  },
}));

const mockCreateLocalAudioTrack = jest.fn();

jest.mock('livekit-client', () => ({
  ConnectionState: { Connected: 'connected', Disconnected: 'disconnected' },
  Track: { Source: { Microphone: 'microphone' } },
  createLocalAudioTrack: (...args: unknown[]) => mockCreateLocalAudioTrack(...args),
}));

const CONNECTED = 'connected';
const DISCONNECTED = 'disconnected';

function fakeTrack(overrides: Partial<{ mute: jest.Mock; unmute: jest.Mock; stop: jest.Mock }> = {}) {
  return {
    mute: jest.fn(async () => undefined),
    unmute: jest.fn(async () => undefined),
    stop: jest.fn(),
    ...overrides,
  };
}

function setParticipant(microphoneTrack: { track: ReturnType<typeof fakeTrack> } | undefined, publishTrack = jest.fn(async (): Promise<void> => undefined), getTrackPublication = jest.fn(), unpublishTrack = jest.fn(async (): Promise<void> => undefined)) {
  mockUseLocalParticipant.mockReturnValue({
    localParticipant: { publishTrack, getTrackPublication, unpublishTrack },
    microphoneTrack,
  });
  return publishTrack;
}

interface Props {
  enabled: boolean;
  onError?: (message: string) => void;
  openMic?: boolean;
}

async function renderVoiceActivity(initialProps: Props) {
  return renderHook((props: Props) => useVoiceActivity(props.enabled, props.onError, undefined, props.openMic), { initialProps });
}

beforeEach(() => {
  jest.useFakeTimers();
  mockSpeechListeners.clear();
  mockAddSpeechListener.mockClear();
  mockRemoveSpeechListener.mockClear();
  mockUseConnectionState.mockReturnValue(CONNECTED);
  mockUseTrackVolume.mockReturnValue(0);
  mockUseRemoteParticipants.mockReturnValue([]);
  mockCreateLocalAudioTrack.mockReset();
  setParticipant(undefined);
});

afterEach(() => {
  jest.useRealTimers();
});

test('creates, mutes, and publishes a fresh microphone track when connected with none published yet', async () => {
  const track = fakeTrack();
  mockCreateLocalAudioTrack.mockResolvedValue(track);
  const publishTrack = setParticipant(undefined);

  await renderVoiceActivity({ enabled: true });
  await act(async () => {});

  expect(mockCreateLocalAudioTrack).toHaveBeenCalled();
  expect(track.mute).toHaveBeenCalled();
  expect(publishTrack).toHaveBeenCalledWith(track);
});

test('doesn’t create a track when one is already published', async () => {
  setParticipant({ track: fakeTrack() });

  await renderVoiceActivity({ enabled: true });
  await act(async () => {});

  expect(mockCreateLocalAudioTrack).not.toHaveBeenCalled();
});

test('doesn’t create a track while disconnected', async () => {
  mockUseConnectionState.mockReturnValue(DISCONNECTED);

  await renderVoiceActivity({ enabled: true });
  await act(async () => {});

  expect(mockCreateLocalAudioTrack).not.toHaveBeenCalled();
});

test('surfaces a specific error and stops the track when publishing setup fails', async () => {
  const track = fakeTrack({ mute: jest.fn(async () => { throw new Error('mute failed'); }) });
  mockCreateLocalAudioTrack.mockResolvedValue(track);
  const onError = jest.fn();

  await renderVoiceActivity({ enabled: true, onError });
  await act(async () => {});

  expect(onError).toHaveBeenCalledWith('Couldn’t open the microphone. Check your headset or Bluetooth connection and try again.');
  expect(track.stop).toHaveBeenCalled();
});

/** The gate listens for 600 ms before it can open; let it learn a quiet room. */
async function warmUp() {
  await act(async () => {
    jest.advanceTimersByTime(800);
  });
}

async function openMic(rerender: (props: Props) => Promise<void> | void, props: Props = { enabled: true }) {
  await warmUp();
  mockUseTrackVolume.mockReturnValue(0.05);
  await rerender(props);
  await act(async () => {
    jest.advanceTimersByTime(120);
  });
}

test('opens the mic once speech holds above the learnt noise floor', async () => {
  const track = fakeTrack();
  setParticipant({ track });
  const { result, rerender } = await renderVoiceActivity({ enabled: true });
  expect(result.current).toBe(false);

  await openMic(rerender);

  expect(result.current).toBe(true);
  expect(track.unmute).toHaveBeenCalled();
});

test('reports speaking only after the actual transmit operation resolves', async () => {
  let confirm!: () => void;
  const track = fakeTrack({ unmute: jest.fn(() => new Promise<void>(resolve => { confirm = resolve; })) });
  setParticipant({ track });
  const { result, rerender } = await renderVoiceActivity({ enabled: true });
  await openMic(rerender);
  expect(track.unmute).toHaveBeenCalledTimes(1);
  expect(result.current).toBe(false);
  await act(async () => { confirm(); });
  expect(result.current).toBe(true);
  await rerender({ enabled: false });
  expect(result.current).toBe(false);
});

test('doesn’t open the mic for a bump shorter than the attack hold', async () => {
  const track = fakeTrack();
  setParticipant({ track });
  const { result, rerender } = await renderVoiceActivity({ enabled: true });
  await warmUp();

  mockUseTrackVolume.mockReturnValue(0.05);
  await rerender({ enabled: true });
  mockUseTrackVolume.mockReturnValue(0);
  await rerender({ enabled: true });

  await act(async () => {
    jest.advanceTimersByTime(200);
  });

  expect(result.current).toBe(false);
  expect(track.unmute).not.toHaveBeenCalled();
});

test('stays closed through steady wind or engine noise', async () => {
  const track = fakeTrack();
  setParticipant({ track });
  mockUseTrackVolume.mockReturnValue(0.045);
  const { result } = await renderVoiceActivity({ enabled: true });

  await act(async () => {
    jest.advanceTimersByTime(6000);
  });

  expect(result.current).toBe(false);
  expect(track.unmute).not.toHaveBeenCalled();
});

test('rejects fluctuating background and a single loud sample while retaining quiet speech and explicit mute', async () => {
  const track = fakeTrack();
  setParticipant({ track });
  mockUseTrackVolume.mockReturnValue(0.048);
  const { result, rerender } = await renderVoiceActivity({ enabled: true });
  const sample = async (level: number, ms = 40, enabled = true) => {
    mockUseTrackVolume.mockReturnValue(level);
    await rerender({ enabled });
    await act(async () => { jest.advanceTimersByTime(ms); });
  };

  await warmUp();
  for (const level of [0.051, 0.042, 0.06, 0.24, 0.047, 0.055, 0.049]) await sample(level);
  expect(track.unmute).not.toHaveBeenCalled();
  expect(result.current).toBe(false);

  await sample(0.003, 1_350);
  await sample(0.004, 600);
  await sample(0.04, 40);
  await sample(0.041, 80);
  expect(result.current).toBe(true);
  expect(track.unmute).toHaveBeenCalledTimes(1);

  await sample(0.24, 120, false);
  expect(result.current).toBe(false);
  expect(track.unmute).toHaveBeenCalledTimes(1);
});

test('keeps the mic open through the release hangtime, then closes it once volume stays low', async () => {
  const track = fakeTrack();
  setParticipant({ track });
  const { result, rerender } = await renderVoiceActivity({ enabled: true });
  await openMic(rerender);
  expect(result.current).toBe(true);

  mockUseTrackVolume.mockReturnValue(0);
  await rerender({ enabled: true });

  await act(async () => {
    jest.advanceTimersByTime(800);
  });
  expect(result.current).toBe(true);

  await act(async () => {
    jest.advanceTimersByTime(200);
  });
  expect(result.current).toBe(false);
  expect(track.mute).toHaveBeenCalledTimes(2); // once before publish, once on release
});

test('cancels the release hangtime and stays open if volume rises again in time', async () => {
  const track = fakeTrack();
  setParticipant({ track });
  const { result, rerender } = await renderVoiceActivity({ enabled: true });
  await openMic(rerender);
  expect(result.current).toBe(true);

  mockUseTrackVolume.mockReturnValue(0);
  await rerender({ enabled: true });
  await act(async () => {
    jest.advanceTimersByTime(400);
  });

  mockUseTrackVolume.mockReturnValue(0.05);
  await rerender({ enabled: true });
  await act(async () => {
    jest.advanceTimersByTime(650);
  });

  expect(result.current).toBe(true);
});

test('disabling immediately silences and stops sampling regardless of volume', async () => {
  const track = fakeTrack();
  setParticipant({ track });
  const { result, rerender } = await renderVoiceActivity({ enabled: true });
  await openMic(rerender);
  expect(result.current).toBe(true);

  await rerender({ enabled: false });

  expect(result.current).toBe(false);
  await act(async () => {
    jest.advanceTimersByTime(10_000);
  });
  expect(result.current).toBe(false);
});

test('surfaces a specific error when unmuting the track fails', async () => {
  const track = fakeTrack({ unmute: jest.fn(async () => { throw new Error('unmute failed'); }) });
  setParticipant({ track });
  const onError = jest.fn();
  const { rerender } = await renderVoiceActivity({ enabled: true, onError });

  await openMic(rerender, { enabled: true, onError });

  expect(onError).toHaveBeenCalledWith('Couldn’t open the microphone. Check your headset or Bluetooth connection and try again.');
});

test('closes the mic when the level freezes on a loud value (analyser stopped)', async () => {
  const track = fakeTrack();
  setParticipant({ track });
  const { result, rerender } = await renderVoiceActivity({ enabled: true });
  await warmUp();
  mockUseTrackVolume.mockReturnValue(0.15);
  await rerender({ enabled: true });
  await act(async () => {
    jest.advanceTimersByTime(120);
  });
  expect(result.current).toBe(true);

  // No further level updates arrive: the value stays frozen at 0.15.
  await act(async () => {
    jest.advanceTimersByTime(1500 + 900 + 200);
  });
  expect(result.current).toBe(false);
});

test('stops a microphone track that finished creating after the screen closed', async () => {
  let resolveTrack!: (track: ReturnType<typeof fakeTrack>) => void;
  mockCreateLocalAudioTrack.mockReturnValue(new Promise((resolve) => { resolveTrack = resolve; }));
  const publishTrack = setParticipant(undefined);
  const track = fakeTrack();

  const { unmount } = await renderVoiceActivity({ enabled: true });
  await unmount();
  await act(async () => { resolveTrack(track); });

  expect(track.stop).toHaveBeenCalled();
  expect(publishTrack).not.toHaveBeenCalled();
});


function controllerFor(track: ReturnType<typeof fakeTrack>, onError = jest.fn()) {
  return createVoiceTransmitController(track as unknown as LocalAudioTrack, onError);
}

test('orders a manual close after an already pending native unmute', async () => {
  let finishUnmute!: () => void;
  const track = fakeTrack({
    unmute: jest.fn(() => new Promise<void>((resolve) => { finishUnmute = resolve; })),
  });
  const controller = controllerFor(track);
  controller.setOpen(true);
  expect(track.unmute).toHaveBeenCalledTimes(1);
  controller.setOpen(false);
  controller.close();
  controller.setOpen(true); // a disposed room cannot reopen
  expect(track.mute).not.toHaveBeenCalled();
  await act(async () => { finishUnmute(); });
  expect(track.mute).toHaveBeenCalledTimes(1);
  expect(track.unmute).toHaveBeenCalledTimes(1);
});

test('coalesces redundant gate requests while the native operation is pending', async () => {
  let finishMute!: () => void;
  const track = fakeTrack({
    mute: jest.fn(() => new Promise<void>((resolve) => { finishMute = resolve; })),
  });
  const controller = controllerFor(track);
  controller.setOpen(false);
  controller.setOpen(true);
  controller.setOpen(false);
  await act(async () => { finishMute(); });
  expect(track.mute).toHaveBeenCalledTimes(1);
  expect(track.unmute).not.toHaveBeenCalled();
});

test('stops capture and refuses future transmission if a native mute fails', async () => {
  const error = new Error('mute failed');
  const track = fakeTrack({ mute: jest.fn(async () => { throw error; }) });
  const onError = jest.fn();
  const controller = controllerFor(track, onError);
  await act(async () => { controller.setOpen(false); });
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(onError).toHaveBeenCalledWith(error);
  expect(controller.failed).toBe(true);
  controller.setOpen(true);
  expect(track.unmute).not.toHaveBeenCalled();
});

test('closes the microphone on disconnect and re-arms the speech gate on reconnect', async () => {
  const track = fakeTrack();
  setParticipant({ track });
  const { result, rerender } = await renderVoiceActivity({ enabled: true });
  await openMic(rerender);
  expect(result.current).toBe(true);
  mockUseConnectionState.mockReturnValue(DISCONNECTED);
  await rerender({ enabled: true });
  expect(result.current).toBe(false);
  expect(track.mute).toHaveBeenCalledTimes(2);
  mockUseConnectionState.mockReturnValue(CONNECTED);
  await rerender({ enabled: true });
  expect(result.current).toBe(false);
  await act(async () => { jest.advanceTimersByTime(200); });
  expect(track.unmute).toHaveBeenCalledTimes(1);
});

test('does not carry an open speech decision over to a replacement microphone', async () => {
  const previousTrack = fakeTrack();
  const nextTrack = fakeTrack();
  setParticipant({ track: previousTrack });
  const { result, rerender } = await renderVoiceActivity({ enabled: true });
  await openMic(rerender);
  expect(result.current).toBe(true);
  setParticipant({ track: nextTrack });
  await rerender({ enabled: true });
  expect(result.current).toBe(false);
  expect(previousTrack.mute).toHaveBeenCalledTimes(2);
  expect(nextTrack.mute).toHaveBeenCalled();
  expect(nextTrack.unmute).not.toHaveBeenCalled();
});

test('retries microphone publication after reconnect interrupts its pending creation', async () => {
  let finishOldTrack!: (track: ReturnType<typeof fakeTrack>) => void;
  const oldTrack = fakeTrack();
  const newTrack = fakeTrack();
  mockCreateLocalAudioTrack
    .mockImplementationOnce(() => new Promise((resolve) => { finishOldTrack = resolve; }))
    .mockResolvedValueOnce(newTrack);
  const publishTrack = setParticipant(undefined);
  const { rerender } = await renderVoiceActivity({ enabled: true });
  expect(mockCreateLocalAudioTrack).toHaveBeenCalledTimes(1);

  mockUseConnectionState.mockReturnValue(DISCONNECTED);
  await rerender({ enabled: true });
  mockUseConnectionState.mockReturnValue(CONNECTED);
  await rerender({ enabled: true });
  expect(mockCreateLocalAudioTrack).toHaveBeenCalledTimes(1);

  await act(async () => { finishOldTrack(oldTrack); });

  expect(oldTrack.stop).toHaveBeenCalledTimes(1);
  expect(publishTrack).toHaveBeenCalledTimes(1);
  expect(publishTrack).toHaveBeenCalledWith(newTrack);
  expect(newTrack.mute.mock.invocationCallOrder[0]).toBeLessThan(publishTrack.mock.invocationCallOrder[0]);
  expect(newTrack.unmute).not.toHaveBeenCalled();
});


test('does not replace a muted microphone that finished publishing across reconnect', async () => {
  let finishPublish!: () => void;
  const track = fakeTrack();
  mockCreateLocalAudioTrack.mockResolvedValue(track);
  const publishTrack = jest.fn(() => new Promise<void>((resolve) => { finishPublish = resolve; }));
  const getTrackPublication = jest.fn();
  setParticipant(undefined, publishTrack, getTrackPublication);
  const { rerender } = await renderVoiceActivity({ enabled: true });
  expect(publishTrack).toHaveBeenCalledTimes(1);

  mockUseConnectionState.mockReturnValue(DISCONNECTED);
  await rerender({ enabled: true });
  mockUseConnectionState.mockReturnValue(CONNECTED);
  await rerender({ enabled: true });
  await act(async () => {
    getTrackPublication.mockReturnValue({ track });
    finishPublish();
  });

  expect(mockCreateLocalAudioTrack).toHaveBeenCalledTimes(1);
  expect(publishTrack).toHaveBeenCalledTimes(1);
  expect(track.unmute).not.toHaveBeenCalled();
});

test('iPhone diagnostics distinguish a missing mic publication from disabled subscribed playback and cap repeat reports', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  const gain = jest.spyOn(audioEngine, 'getIncomingChatPlaybackGain').mockReturnValue(0);
  const info = jest.spyOn(console, 'info').mockImplementation(() => {});
  const report = jest.mocked(reportPrivateDiagnostic);
  report.mockClear();
  mockUseRemoteParticipants.mockReturnValue([
    { audioTrackPublications: new Map([['synthetic', { isSubscribed: true }]]) },
  ]);
  mockCreateLocalAudioTrack.mockImplementation(() => new Promise(() => {}));
  try {
    const { result, unmount } = await renderHook(() => useVoiceActivity(true, undefined, 'group'));
    await act(async () => { jest.advanceTimersByTime(8_000); });
    expect(report.mock.calls).toEqual([
      ['voice-microphone-unpublished', 'group'],
      ['voice-playback-disabled', 'group'],
    ]);
    await act(async () => { jest.advanceTimersByTime(4 * 35_000); });
    expect(report).toHaveBeenCalledTimes(8);
    expect(result.current).toBe(false);
    await unmount();
    await act(async () => { jest.advanceTimersByTime(35_000); });
    expect(report).toHaveBeenCalledTimes(8);
  } finally {
    info.mockRestore();
    gain.mockRestore();
    platform.restore();
  }
});

test('iPhone reports a silent published mic only while listening for speech', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  const info = jest.spyOn(console, 'info').mockImplementation(() => {});
  const report = jest.mocked(reportPrivateDiagnostic);
  report.mockClear();
  const track = fakeTrack();
  setParticipant({ track });
  try {
    const { rerender } = await renderHook((enabled: boolean) => useVoiceActivity(enabled, undefined, 'nearby'), {
      initialProps: false,
    });
    await act(async () => { jest.advanceTimersByTime(8_000); });
    expect(report).not.toHaveBeenCalled();
    await rerender(true);
    // The earlier muted health sample suppresses another sample within 25 seconds.
    await act(async () => { jest.advanceTimersByTime(8_000); });
    expect(report).not.toHaveBeenCalled();
    await act(async () => { jest.advanceTimersByTime(27_000); });
    expect(report.mock.calls).toEqual([['voice-input-unavailable', 'nearby']]);
    expect(track.unmute).not.toHaveBeenCalled();
  } finally {
    info.mockRestore();
    platform.restore();
  }
});

test('open mic does not report a failed speech meter it deliberately bypasses', async () => {
  jest.setSystemTime(Date.now() + 100_000);
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  const info = jest.spyOn(console, 'info').mockImplementation(() => {});
  const report = jest.mocked(reportPrivateDiagnostic);
  report.mockClear();
  const track = fakeTrack();
  setParticipant({ track });
  try {
    await renderHook(() => useVoiceActivity(true, undefined, 'nearby', true));
    await act(async () => { jest.advanceTimersByTime(35_000); });
    expect(track.unmute).toHaveBeenCalled();
    expect(report).not.toHaveBeenCalledWith('voice-input-unavailable', 'nearby');
    expect(info).toHaveBeenCalledWith('Rider Comms voice check', expect.objectContaining({
      voiceActivation: 'open-mic',
      captureSignal: null,
      transmitOpened: true,
    }));
  } finally {
    info.mockRestore();
    platform.restore();
  }
});

test('iOS native speech wakes the muted microphone even when its volume meter remains zero, then fails closed', async () => {
  const oldPlatform = Platform.OS;
  Platform.OS = 'ios';
  try {
    const track = fakeTrack();
    setParticipant({ track });
    const { result, unmount } = await renderVoiceActivity({ enabled: true });
    await warmUp();
    expect(track.unmute).not.toHaveBeenCalled();
    await act(async () => {
      for (const listener of mockSpeechListeners) listener({ event: 'started' });
      jest.advanceTimersByTime(80);
    });
    expect(result.current).toBe(true);
    expect(track.unmute).toHaveBeenCalledTimes(1);
    await act(async () => { jest.advanceTimersByTime(550); });
    expect(result.current).toBe(false);
    expect(track.mute).toHaveBeenCalledTimes(2);
    // Repeated native starts cannot leave a silent track permanently open.
    await act(async () => {
      for (const listener of mockSpeechListeners) listener({ event: 'started' });
      jest.advanceTimersByTime(80);
    });
    expect(track.unmute).toHaveBeenCalledTimes(1);
    await act(async () => { unmount(); });
    expect(mockSpeechListeners.size).toBe(0);
  } finally { Platform.OS = oldPlatform; }
});

test('native wake is cancelled by manual mute and stale room listeners cannot transmit', async () => {
  const oldPlatform = Platform.OS;
  Platform.OS = 'ios';
  try {
    const track = fakeTrack();
    setParticipant({ track });
    const { result, rerender } = await renderVoiceActivity({ enabled: true });
    await warmUp();
    const staleListener = [...mockSpeechListeners][0]!;
    await act(async () => {
      staleListener({ event: 'started' });
      jest.advanceTimersByTime(80);
    });
    expect(result.current).toBe(true);
    await rerender({ enabled: false });
    expect(result.current).toBe(false);
    expect(mockSpeechListeners.size).toBe(0);
    await act(async () => {
      staleListener({ event: 'started' });
      jest.advanceTimersByTime(3_000);
    });
    expect(track.unmute).toHaveBeenCalledTimes(1);
    expect(result.current).toBe(false);
  } finally { Platform.OS = oldPlatform; }
});

test('fresh real capture samples sustain VOX beyond a native speech wake', async () => {
  const oldPlatform = Platform.OS;
  Platform.OS = 'ios';
  try {
    const track = fakeTrack();
    setParticipant({ track });
    const { result, rerender } = await renderVoiceActivity({ enabled: true });
    await warmUp();
    await act(async () => {
      for (const listener of mockSpeechListeners) listener({ event: 'started' });
      jest.advanceTimersByTime(80);
    });
    mockUseTrackVolume.mockReturnValue(0.07);
    await rerender({ enabled: true });
    await act(async () => { jest.advanceTimersByTime(120); });
    mockUseTrackVolume.mockReturnValue(0.08);
    await rerender({ enabled: true });
    await act(async () => { jest.advanceTimersByTime(500); });
    expect(result.current).toBe(true);
    expect(track.unmute).toHaveBeenCalledTimes(1);
  } finally { Platform.OS = oldPlatform; }
});

test('native speech events are ignored on Android and during warmup', async () => {
  const oldPlatform = Platform.OS;
  Platform.OS = 'ios';
  try {
    const track = fakeTrack();
    setParticipant({ track });
    const hook = await renderVoiceActivity({ enabled: true });
    await act(async () => {
      for (const listener of mockSpeechListeners) listener({ event: 'started' });
      jest.advanceTimersByTime(800);
    });
    expect(hook.result.current).toBe(false);
    expect(track.unmute).not.toHaveBeenCalled();
    await act(async () => { hook.unmount(); });
    Platform.OS = 'android';
    const androidTrack = fakeTrack();
    setParticipant({ track: androidTrack });
    const androidHook = await renderVoiceActivity({ enabled: true });
    await warmUp();
    expect(mockSpeechListeners.size).toBe(0);
    expect(androidHook.result.current).toBe(false);
    await act(async () => { androidHook.unmount(); });
  } finally { Platform.OS = oldPlatform; }
});

test('native speech end and transport disconnect close the bounded wake', async () => {
  const oldPlatform = Platform.OS;
  Platform.OS = 'ios';
  try {
    const track = fakeTrack();
    setParticipant({ track });
    const { result, rerender } = await renderVoiceActivity({ enabled: true });
    await warmUp();
    const stale = [...mockSpeechListeners][0]!;
    await act(async () => {
      stale({ event: 'started' });
      jest.advanceTimersByTime(80);
    });
    expect(result.current).toBe(true);
    await act(async () => {
      stale({ event: 'ended' });
      jest.advanceTimersByTime(80);
    });
    expect(result.current).toBe(false);
    await act(async () => {
      jest.advanceTimersByTime(2_000);
      stale({ event: 'started' });
      jest.advanceTimersByTime(80);
    });
    expect(result.current).toBe(true);
    mockUseConnectionState.mockReturnValue(DISCONNECTED);
    await rerender({ enabled: true });
    expect(result.current).toBe(false);
    expect(mockSpeechListeners.size).toBe(0);
    await act(async () => {
      stale({ event: 'started' });
      jest.advanceTimersByTime(3_000);
    });
    expect(track.unmute).toHaveBeenCalledTimes(2);
  } finally { Platform.OS = oldPlatform; }
});

test('explicit open mic bypasses an unavailable meter but manual mute always closes it', async () => {
  const track = fakeTrack();
  setParticipant({ track });
  const { result, rerender } = await renderVoiceActivity({ enabled: true, openMic: true });
  await act(async () => {});
  expect(track.unmute).toHaveBeenCalledTimes(1);
  expect(result.current).toBe(true);
  await rerender({ enabled: false, openMic: true });
  await act(async () => {});
  expect(track.mute).toHaveBeenCalled();
  expect(result.current).toBe(false);
});

test('a microphone which publishes after the voice owner unmounts is stopped', async () => {
  let finishPublish!: () => void;
  const track = fakeTrack();
  mockCreateLocalAudioTrack.mockResolvedValue(track);
  const publishTrack = jest.fn(() => new Promise<void>((resolve) => { finishPublish = resolve; }));
  setParticipant(undefined, publishTrack);
  const app = await renderVoiceActivity({ enabled: true });
  expect(publishTrack).toHaveBeenCalledTimes(1);
  await app.unmount();
  await act(async () => { finishPublish(); });
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(track.unmute).not.toHaveBeenCalled();
});

test('retires the exact microphone publication if publishing completes before reconnect', async () => {
  let finishPublish!: () => void;
  const staleTrack = fakeTrack();
  const freshTrack = fakeTrack();
  mockCreateLocalAudioTrack.mockResolvedValueOnce(staleTrack).mockResolvedValueOnce(freshTrack);
  const publishTrack = jest.fn()
    .mockImplementationOnce(() => new Promise<void>((resolve) => { finishPublish = resolve; }))
    .mockResolvedValue(undefined);
  const getTrackPublication = jest.fn();
  const unpublishTrack = jest.fn(async () => { getTrackPublication.mockReturnValue(undefined); });
  setParticipant(undefined, publishTrack, getTrackPublication, unpublishTrack);
  const { rerender } = await renderVoiceActivity({ enabled: true });
  expect(publishTrack).toHaveBeenCalledTimes(1);

  mockUseConnectionState.mockReturnValue(DISCONNECTED);
  await rerender({ enabled: true });
  await act(async () => {
    getTrackPublication.mockReturnValue({ track: staleTrack });
    finishPublish();
  });
  expect(staleTrack.stop).toHaveBeenCalledTimes(1);
  expect(unpublishTrack).toHaveBeenCalledWith(staleTrack, false);
  expect(staleTrack.unmute).not.toHaveBeenCalled();

  mockUseConnectionState.mockReturnValue(CONNECTED);
  await rerender({ enabled: true });
  await act(async () => {});
  expect(publishTrack).toHaveBeenCalledTimes(2);
  expect(publishTrack).toHaveBeenLastCalledWith(freshTrack);
  expect(freshTrack.mute).toHaveBeenCalled();
  expect(freshTrack.unmute).not.toHaveBeenCalled();
});

test('retries removal of a stopped microphone on reconnect if disconnect blocked unpublish', async () => {
  let finishPublish!: () => void;
  const staleTrack = fakeTrack();
  const freshTrack = fakeTrack();
  mockCreateLocalAudioTrack.mockResolvedValueOnce(staleTrack).mockResolvedValueOnce(freshTrack);
  const publishTrack = jest.fn()
    .mockImplementationOnce(() => new Promise<void>((resolve) => { finishPublish = resolve; }))
    .mockResolvedValue(undefined);
  const getTrackPublication = jest.fn();
  const unpublishTrack = jest.fn()
    .mockRejectedValueOnce(new Error('transport closed'))
    .mockImplementationOnce(async () => { getTrackPublication.mockReturnValue(undefined); });
  setParticipant(undefined, publishTrack, getTrackPublication, unpublishTrack);
  const { rerender } = await renderVoiceActivity({ enabled: true });
  mockUseConnectionState.mockReturnValue(DISCONNECTED);
  await rerender({ enabled: true });
  await act(async () => {
    getTrackPublication.mockReturnValue({ track: staleTrack });
    finishPublish();
  });
  expect(staleTrack.stop).toHaveBeenCalledTimes(1);
  expect(unpublishTrack).toHaveBeenCalledTimes(1);

  mockUseConnectionState.mockReturnValue(CONNECTED);
  await rerender({ enabled: true });
  await act(async () => {});
  expect(unpublishTrack).toHaveBeenCalledTimes(2);
  expect(unpublishTrack).toHaveBeenLastCalledWith(staleTrack, false);
  expect(publishTrack).toHaveBeenLastCalledWith(freshTrack);
  expect(freshTrack.mute).toHaveBeenCalled();
  expect(staleTrack.unmute).not.toHaveBeenCalled();
});
