import * as React from 'react';
import { Linking, Platform } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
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
