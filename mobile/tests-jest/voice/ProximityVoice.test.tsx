import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { ProximityVoice } from '../../src/voice/ProximityVoice';

const mockClient = { getChannelVoiceToken: jest.fn() };
const mockReportConnected = jest.fn();
const mockSetMuted = jest.fn();

jest.mock('@livekit/react-native', () => ({}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0 }) }));
jest.mock('../../src/auth/AuthContext', () => ({ useAuth: () => ({ client: mockClient }) }));
jest.mock('../../src/ride/RideContext', () => ({ useRide: () => ({ activeRide: null }) }));
jest.mock('../../src/safety/MovementSafetyContext', () => ({ useMovementSafety: () => ({ lockedForSafety: false }) }));
jest.mock('../../src/voice/VoiceMuteContext', () => ({
  useVoiceMute: () => ({ muted: false, setMuted: mockSetMuted, reportConnected: mockReportConnected }),
}));
jest.mock('../../src/voice/VoicePeopleSheet', () => ({ VoicePeopleSheet: () => null }));
jest.mock('../../src/components/NearbyRidersIcon', () => ({ NearbyRidersIcon: () => null }));
jest.mock('../../src/audio/audioSession', () => ({}));
jest.mock('../../src/audio/LiveKitAudioPriorityBridge', () => ({ LiveKitAudioPriorityBridge: () => null }));
jest.mock('../../src/audio/useVoiceActivity', () => ({ useVoiceActivity: () => false }));
jest.mock('../../src/voice/ActiveSpeakerBridge', () => ({ ActiveSpeakerBridge: () => null }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

beforeEach(() => {
  mockClient.getChannelVoiceToken.mockReset().mockResolvedValue({ connections: [] });
});

test('hides the idle Nearby Voice banner without removing the map summary or stopping voice checks', async () => {
  await render(<ProximityVoice enabled summary={<Text>Map summary</Text>} />);
  expect(mockClient.getChannelVoiceToken).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Map summary')).toBeTruthy();
  expect(screen.queryByText(/waiting for riders/i)).toBeNull();
});

test('keeps the actionable retry control and hides the idle banner after recovery', async () => {
  mockClient.getChannelVoiceToken.mockRejectedValueOnce(new Error('network unavailable'));
  await render(<ProximityVoice enabled />);
  await fireEvent.press(await screen.findByRole('button', { name: /nearby voice unavailable.*retry/i }));
  expect(mockClient.getChannelVoiceToken).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('button', { name: /nearby voice/i })).toBeNull();
});

test('still explains when Nearby Voice is paused', async () => {
  mockClient.getChannelVoiceToken.mockResolvedValue({ connections: [], paused: true });
  await render(<ProximityVoice enabled />);
  expect(await screen.findByText('Nearby Voice is paused right now')).toBeTruthy();
});
