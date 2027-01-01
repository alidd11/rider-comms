import { createLocalAudioTrack } from 'livekit-client';
import { microphoneErrorMessage, preflightVoiceMicrophone } from '../../src/audio/microphone';

jest.mock('livekit-client', () => ({ createLocalAudioTrack: jest.fn() }));
const capture = jest.mocked(createLocalAudioTrack);

test('permission preflight promptly stops its temporary capture and does not create another one', async () => {
  const stop = jest.fn();
  capture.mockResolvedValueOnce({ stop } as unknown as Awaited<ReturnType<typeof createLocalAudioTrack>>);
  await preflightVoiceMicrophone();
  expect(capture).toHaveBeenCalledTimes(1);
  expect(stop).toHaveBeenCalledTimes(1);
});

test('permission denial, missing device and unknown errors use actionable, privacy-safe messages', async () => {
  const denied = new Error('Permission denied for raw-device-id');
  capture.mockRejectedValueOnce(denied);
  await expect(preflightVoiceMicrophone()).rejects.toBe(denied);
  expect(microphoneErrorMessage(denied)).toBe('Microphone access is blocked. Allow Rider Comms to use the microphone, then try again.');
  expect(microphoneErrorMessage(new Error('device notfound raw-device-id'))).toBe('No microphone is available. Check your helmet/headset connection and try again.');
  expect(microphoneErrorMessage(new Error('raw-identifier'))).toBe('Couldn’t open the microphone. Check your headset or Bluetooth connection and try again.');
});
