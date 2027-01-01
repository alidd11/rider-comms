import * as React from 'react';
import { Pressable, Text } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ProximityVoice } from '../../src/voice/ProximityVoice';
import { VoiceMuteProvider, useVoiceMute } from '../../src/voice/VoiceMuteContext';

const mockClient = { getChannelVoiceToken: jest.fn(async () => ({ connections: [] })) };
let mockActiveRide: { rideId: string } | null = null;

jest.mock('../../src/auth/AuthContext', () => ({ useAuth: () => ({ client: mockClient, riderId: 'me' }) }));
jest.mock('../../src/ride/RideContext', () => ({ useRide: () => ({ activeRide: mockActiveRide }) }));
jest.mock('../../src/safety/MovementSafetyContext', () => ({ useMovementSafety: () => ({ movementState: 'stationary', canReportWhileStopped: () => true, setNearbyMotionTracking: jest.fn() }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('../../src/audio/audioSession', () => ({
  acquireVoiceAudioSession: jest.fn(async () => {}),
  releaseVoiceAudioSession: jest.fn(async () => {}),
}));
jest.mock('../../src/audio/useVoiceActivity', () => ({ useVoiceActivity: () => false }));
jest.mock('../../src/voice/ActiveSpeakerBridge', () => ({ ActiveSpeakerBridge: () => null }));
jest.mock('../../src/audio/LiveKitAudioPriorityBridge', () => ({ LiveKitAudioPriorityBridge: () => null }));
jest.mock('../../src/voice/VoicePeopleSheet', () => ({ VoicePeopleSheet: () => null }));
jest.mock('@livekit/react-native', () => ({
  LiveKitRoom: () => null,
  useConnectionState: () => 'disconnected',
  useRemoteParticipants: () => [],
}));

function SharedMuteControl(): React.JSX.Element {
  const { muted, toggleMuted } = useVoiceMute();
  return <Pressable accessibilityRole="button" onPress={toggleMuted}><Text>{muted ? 'Microphone muted' : 'Microphone available'}</Text></Pressable>;
}

function VoiceHarness({ enabled }: { enabled: boolean }): React.JSX.Element {
  return <VoiceMuteProvider><SharedMuteControl /><ProximityVoice enabled={enabled} showHeaderDetails={false} /></VoiceMuteProvider>;
}

test.each(['leave Nearby', 'enter a private ride'] as const)('keeps the shared microphone muted when riders %s', async (transition) => {
  mockActiveRide = null;
  const app = await render(<VoiceHarness enabled />);
  await fireEvent.press(screen.getByRole('button', { name: 'Microphone available' }));
  expect(screen.getByText('Microphone muted')).toBeTruthy();
  if (transition === 'enter a private ride') mockActiveRide = { rideId: 'test-ride' };
  await app.rerender(<VoiceHarness enabled={transition !== 'leave Nearby'} />);
  expect(screen.getByText('Microphone muted')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Microphone muted' }));
  expect(screen.getByText('Microphone available')).toBeTruthy();
});

function OpenMicProbe() {
  const { openMicSource, reportConnected, setOpenMic, toggleMuted } = useVoiceMute();
  return <>
    <Text>{openMicSource ?? 'speech'}</Text>
    <Pressable accessibilityRole="button" onPress={() => reportConnected('proximity', true)}><Text>Connect</Text></Pressable>
    <Pressable accessibilityRole="button" onPress={() => reportConnected('proximity', false)}><Text>Disconnect</Text></Pressable>
    <Pressable accessibilityRole="button" onPress={() => setOpenMic('proximity', true)}><Text>Open</Text></Pressable>
    <Pressable accessibilityRole="button" onPress={toggleMuted}><Text>Mute</Text></Pressable>
  </>;
}

test('Open mic needs an explicit connected session, resets on mute and disconnect, and does not migrate', async () => {
  await render(<VoiceMuteProvider><OpenMicProbe /></VoiceMuteProvider>);
  const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
  await press('Open');
  expect(screen.getByText('speech')).toBeTruthy();
  await press('Connect');
  await press('Open');
  expect(screen.getByText('proximity')).toBeTruthy();
  await press('Mute');
  await press('Open');
  expect(screen.getByText('speech')).toBeTruthy();
  await press('Mute');
  await press('Open');
  expect(screen.getByText('proximity')).toBeTruthy();
  await press('Disconnect');
  await press('Connect');
  expect(screen.getByText('speech')).toBeTruthy();
});
