import * as React from 'react';
import * as Clipboard from 'expo-clipboard';
import { Alert, Linking, Platform } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ContactSupportButton } from '../../src/screens/ContactSupportButton';
import { LegalScreen } from '../../src/screens/LegalScreen';

let mockLocked = false;
jest.mock('../../src/safety/MovementSafetyContext', () => ({
  useMovementSafety: () => ({ lockedForSafety: mockLocked }),
}));
jest.mock('../../src/safety/RideSafeSurface', () => ({
  RideSafeSurface: () => { const { Text } = jest.requireActual('react-native'); return <Text>Ride Safe</Text>; },
}));

const URL = 'https://btslabs.co.uk/support/';
const METRICS = { insets: { top: 47, left: 0, right: 0, bottom: 34 }, frame: { x: 0, y: 0, width: 390, height: 844 } };
function legalScreen(goBack = jest.fn()) {
  return <SafeAreaProvider initialMetrics={METRICS}>
    <LegalScreen navigation={{ goBack } as never} route={{ name: 'Legal', key: 'legal' }} />
  </SafeAreaProvider>;
}

afterEach(() => { mockLocked = false; jest.restoreAllMocks(); });

test('Help & Support opens the public BTS Labs page', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await render(<ContactSupportButton label="Contact support" />);
  await fireEvent.press(screen.getByRole('button', { name: 'Contact support' }));
  expect(open).toHaveBeenCalledWith(URL);
});

test('the actual Privacy, safety & terms link opens the same page on iOS', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const goBack = jest.fn();
  await render(legalScreen(goBack));
  await fireEvent.press(screen.getByRole('link', { name: 'Contact support' }));
  expect(open).toHaveBeenCalledWith(URL);
  await fireEvent.press(screen.getByRole('button', { name: 'Go back' }));
  expect(goBack).toHaveBeenCalledTimes(1);
});

test('the legal support link is still hidden while Ride Safe is locked', async () => {
  mockLocked = true;
  await render(legalScreen());
  expect(screen.getByText('Ride Safe')).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'Contact support' })).toBeNull();
});


test('a failed support tap offers a retry instead of doing nothing', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValueOnce(undefined);
  open.mockClear();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await render(<ContactSupportButton label="Contact support" />);
  await fireEvent.press(screen.getByRole('button', { name: 'Contact support' }));
  expect(alert).toHaveBeenCalledWith('Couldn’t open link', expect.any(String), expect.any(Array));
  await act(async () => alert.mock.calls[0]?.[2]?.find((button) => button.text === 'Try again')?.onPress?.());
  expect(open).toHaveBeenCalledTimes(2);
  expect(open).toHaveBeenLastCalledWith(URL);
});


test.each(['copied', 'denied', 'failed'])('legal link copy gives feedback when clipboard is %s', async (state) => {
  jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('Unavailable'));
  const copy = jest.spyOn(Clipboard, 'setStringAsync');
  if (state === 'failed') copy.mockRejectedValue(new Error('Unavailable'));
  else copy.mockResolvedValue(state === 'copied');
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await render(legalScreen());
  await fireEvent.press(screen.getByRole('link', { name: 'Privacy Policy' }));
  await act(async () => alert.mock.calls[0]?.[2]?.find((button) => button.text === 'Copy link')?.onPress?.());
  expect(copy).toHaveBeenCalledWith('https://btslabs.co.uk/privacy/');
  expect(alert).toHaveBeenLastCalledWith(
    state === 'copied' ? 'Link copied' : 'Couldn’t copy link',
    state === 'copied' ? expect.any(String) : 'https://btslabs.co.uk/privacy/',
  );
});
