import * as React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { HostPanel } from '../../src/ride/HostPanel';
import { RideBar } from '../../src/ride/RideBar';
import type { ActiveRide } from '../../src/ride/RideContext';

let mockRide: ActiveRide | null;
let mockLocked: boolean;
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
  joinRide: jest.fn(async () => ({ rideId: 'ride-one' })),
  getRideVoiceToken: jest.fn(async () => ({ token: 'local-test-token', url: 'wss://local.invalid' })),
};
const mockSetMuted = jest.fn();
const mockReportConnected = jest.fn();
const mockUnsubscribe = () => {};
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }), useRoute: () => mockUseContext(mockRoute), useIsFocused: () => mockUseContext(mockRoute).focused }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('../../src/ride/RideContext', () => ({
  useRide: () => ({ activeRide: mockRide && { ...mockRide, guestVoiceEnabled: mockOptIn }, enableGuestRideVoice: mockEnable, startRide: mockStartRide, roster: [], shareRideLocation: false }),
}));
jest.mock('../../src/auth/AuthContext', () => ({ useAuth: () => ({ client: mockClient, riderId: 'local-rider' }) }));
jest.mock('../../src/ride/RecentRides', () => ({ RecentRides: () => null }));
jest.mock('../../src/safety/MovementSafetyContext', () => ({ useMovementSafety: () => ({ lockedForSafety: mockLocked }) }));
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
  useVoiceMute: () => ({ muted: false, setMuted: mockSetMuted, reportConnected: mockReportConnected }),
}));
jest.mock('@livekit/react-native', () => ({ LiveKitRoom: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('../../src/audio/LiveKitAudioPriorityBridge', () => ({ LiveKitAudioPriorityBridge: () => null }));
jest.mock('../../src/voice/ActiveSpeakerBridge', () => ({ ActiveSpeakerBridge: () => null }));

beforeEach(() => {
  jest.clearAllMocks();
  mockRide = null;
  mockLocked = false;
  mockOptIn = false;
  mockPreflight.mockResolvedValue(undefined);
});

test('joining with a valid invite leaves mic, voice credentials and routing untouched', async () => {
  mockPreflight.mockRejectedValue(new Error('permission denied'));
  const app = await render(<><HostPanel inviteCode="ABC234" /><RideBar /></>);
  await fireEvent.press(screen.getByRole('button', { name: 'Join ride' }));
  expect(mockClient.joinRide).toHaveBeenCalledWith('ABC234');
  expect(mockStartRide).toHaveBeenCalledWith({ rideId: 'ride-one', code: 'ABC234', isHost: false }, false);
  await app.rerender(<RideBar />);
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

test('a pending permission cannot start voice after Ride Safe locks the controls', async () => {
  let grant!: () => void;
  mockPreflight.mockImplementationOnce(() => new Promise<void>((resolve) => { grant = resolve; }));
  mockRide = { rideId: 'ride-one', isHost: false };
  const app = await render(<RideBar />);
  await fireEvent.press(screen.getByLabelText('Open ride controls'));
  await fireEvent.press(screen.getByLabelText('Turn on ride voice'));
  mockLocked = true;
  await app.rerender(<RideBar />);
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
