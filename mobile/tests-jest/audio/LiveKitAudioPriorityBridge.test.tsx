import * as React from 'react';
import { act, render } from '@testing-library/react-native';
import { VOICE_PLAYBACK_BOOST } from '@rider-comms/shared';
import { LiveKitAudioPriorityBridge } from '../../src/audio/LiveKitAudioPriorityBridge';

let mockConnection = 'connected';
let mockParticipants: unknown[] = [];
let mockSpeakers: unknown[] = [];
let mockGain = 1;
let mockGainListener: (() => void) | undefined;
const mockRemoveGainListener = jest.fn();
const mockChatActive = jest.fn();
const mockClearChat = jest.fn();
jest.mock('@livekit/react-native', () => ({
  useConnectionState: () => mockConnection,
  useRemoteParticipants: () => mockParticipants,
  useSpeakingParticipants: () => mockSpeakers,
}));
jest.mock('livekit-client', () => ({
  ConnectionState: { Connected: 'connected' },
  Track: { Source: { Microphone: 'microphone' } },
  TrackPublication: { PermissionStatus: { Allowed: 'allowed' } },
}));
jest.mock('../../src/audio/audioEngine', () => ({
  audioEngine: {
    getIncomingChatPlaybackGain: () => mockGain,
    onGainsChanged: (listener: () => void) => { mockGainListener = listener; return () => mockRemoveGainListener(); },
    setChatSourceActive: (...args: unknown[]) => mockChatActive(...args),
    clearChatSource: (...args: unknown[]) => mockClearChat(...args),
  },
}));
function publication(overrides = {}) {
  return { source: 'microphone', isDesired: true, isSubscribed: false, permissionStatus: 'allowed', setSubscribed: jest.fn(), ...overrides };
}

beforeEach(() => { jest.useFakeTimers(); mockConnection = 'connected'; mockParticipants = []; mockSpeakers = []; mockGain = 1; mockChatActive.mockClear(); mockClearChat.mockClear(); mockRemoveGainListener.mockClear(); });
afterEach(() => { jest.useRealTimers(); });

test('retries only desired permitted microphone publications, up to three times, never while disconnected', async () => {
  const pending = publication();
  const denied = publication({ permissionStatus: 'not_allowed' });
  const muted = publication({ isDesired: false });
  const other = publication({ source: 'screen_share_audio' });
  const participant = { audioTrackPublications: new Map([['a', pending], ['b', denied], ['c', muted], ['d', other]]), setVolume: jest.fn() };
  mockParticipants = [participant];
  const app = await render(<LiveKitAudioPriorityBridge sourceId="voice" />);
  await act(async () => { jest.advanceTimersByTime(10_000); });
  expect(pending.setSubscribed).toHaveBeenCalledTimes(3);
  for (const item of [denied, muted, other]) expect(item.setSubscribed).not.toHaveBeenCalled();
  mockConnection = 'disconnected';
  await app.rerender(<LiveKitAudioPriorityBridge sourceId="voice" />);
  await act(async () => { jest.advanceTimersByTime(10_000); });
  expect(pending.setSubscribed).toHaveBeenCalledTimes(3);
});

test('pending microphone gets provider-cached ducked volume without redundant writes; only remote speakers affect priority', async () => {
  const pending = { ...publication(), track: undefined as object | undefined };
  // Match the installed SDK contract: RemoteParticipant.setVolume caches
  // the desired volume, and addSubscribedMediaTrack applies that value.
  let cachedVolume = 1;
  const participant = { sid: 'remote', audioTrackPublications: new Map([['a', pending]]), setVolume: jest.fn((gain: number) => { cachedVolume = gain; }) };
  mockParticipants = [participant];
  mockSpeakers = [{ sid: 'local' }];
  const app = await render(<LiveKitAudioPriorityBridge sourceId="voice" />);
  expect(mockChatActive).toHaveBeenLastCalledWith('voice', false);
  expect(participant.setVolume).toHaveBeenLastCalledWith(VOICE_PLAYBACK_BOOST);
  mockGain = 0.25;
  await act(async () => mockGainListener?.());
  expect(participant.setVolume.mock.calls).toEqual([[VOICE_PLAYBACK_BOOST], [0.25 * VOICE_PLAYBACK_BOOST]]);
  participant.setVolume.mockClear();
  pending.isSubscribed = true;
  pending.track = { volume: cachedVolume };
  await act(async () => { jest.advanceTimersByTime(4_500); });
  expect(participant.setVolume).not.toHaveBeenCalled();
  expect(pending.track).toEqual({ volume: 0.25 * VOICE_PLAYBACK_BOOST });
  expect(pending.setSubscribed).not.toHaveBeenCalled();
  mockSpeakers = [{ sid: 'local' }, { sid: 'remote' }];
  await app.rerender(<LiveKitAudioPriorityBridge sourceId="voice" />);
  expect(mockChatActive).toHaveBeenLastCalledWith('voice', true);
  await app.unmount();
  expect(participant.setVolume).toHaveBeenLastCalledWith(1);
  expect(mockRemoveGainListener).toHaveBeenCalledTimes(1);
  expect(mockClearChat).toHaveBeenLastCalledWith('voice');
});


test('SDK participant updates never reset surviving volume; removed participants and unmount release it', async () => {
  const first = { sid: 'first', audioTrackPublications: new Map(), setVolume: jest.fn() };
  const second = { sid: 'second', audioTrackPublications: new Map(), setVolume: jest.fn() };
  mockParticipants = [first];
  const app = await render(<LiveKitAudioPriorityBridge sourceId="voice" />);
  expect(first.setVolume.mock.calls).toEqual([[VOICE_PLAYBACK_BOOST]]);
  mockParticipants = [first, second];
  await app.rerender(<LiveKitAudioPriorityBridge sourceId="voice" />);
  expect(first.setVolume.mock.calls).toEqual([[VOICE_PLAYBACK_BOOST]]);
  expect(second.setVolume.mock.calls).toEqual([[VOICE_PLAYBACK_BOOST]]);
  mockGain = 0.25;
  await act(async () => mockGainListener?.());
  expect(first.setVolume.mock.calls).toEqual([[VOICE_PLAYBACK_BOOST], [0.25 * VOICE_PLAYBACK_BOOST]]);
  expect(second.setVolume.mock.calls).toEqual([[VOICE_PLAYBACK_BOOST], [0.25 * VOICE_PLAYBACK_BOOST]]);
  mockParticipants = [second];
  await app.rerender(<LiveKitAudioPriorityBridge sourceId="voice" />);
  expect(first.setVolume).toHaveBeenLastCalledWith(1);
  expect(second.setVolume.mock.calls).toEqual([[VOICE_PLAYBACK_BOOST], [0.25 * VOICE_PLAYBACK_BOOST]]);
  await app.unmount();
  expect(first.setVolume).toHaveBeenCalledTimes(3);
  expect(second.setVolume.mock.calls).toEqual([[VOICE_PLAYBACK_BOOST], [0.25 * VOICE_PLAYBACK_BOOST], [1]]);
});

test('navigation gain changes and SDK reconnect do not restart or add subscription attempts', async () => {
  const pending = publication();
  mockParticipants = [{ sid: 'remote', audioTrackPublications: new Map([['a', pending]]), setVolume: jest.fn() }];
  const app = await render(<LiveKitAudioPriorityBridge sourceId="voice" />);
  await act(async () => { jest.advanceTimersByTime(1000); });
  mockGain = 0.25;
  await act(async () => mockGainListener?.());
  await act(async () => { jest.advanceTimersByTime(500); });
  expect(pending.setSubscribed).toHaveBeenCalledTimes(1);
  mockConnection = 'reconnecting';
  await app.rerender(<LiveKitAudioPriorityBridge sourceId="voice" />);
  await act(async () => { jest.advanceTimersByTime(10_000); });
  expect(pending.setSubscribed).toHaveBeenCalledTimes(1);
  mockConnection = 'connected';
  await app.rerender(<LiveKitAudioPriorityBridge sourceId="voice" />);
  await act(async () => { jest.advanceTimersByTime(10_000); });
  expect(pending.setSubscribed).toHaveBeenCalledTimes(3);
});
