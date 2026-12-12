import * as React from 'react';
import { Platform } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationNightContext } from '../../src/navigationTone';
import { colors, darkColors } from '../../src/theme';
import { RidingHud } from '../../src/screens/RidingHud';
import { VoicePeopleSheet } from '../../src/voice/VoicePeopleSheet';

jest.mock('../../src/safety/MovementSafetyContext', () => ({ useMovementSpeed: () => 25 / 2.23694 }));

const metrics = {
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
  frame: { x: 0, y: 0, width: 390, height: 844 },
};
const report = jest.fn(async () => ({ received: true as const }));
const block = jest.fn(async () => ({}));
const nothing = () => {};
function mapChrome(night: boolean) {
  return <SafeAreaProvider initialMetrics={metrics}>
    <NavigationNightContext.Provider value={night}>
      <RidingHud top={10} bottom={20} inRide rosterCount={2} unitSystem="mi" voiceConnected voiceMuted={false} onToggleMute={nothing} onReport={nothing} />
      <VoicePeopleSheet visible client={{ reportRider: report, blockRider: block }} peers={new Map()}
        mutedPeers={new Set()} statusOf={() => ''} onClose={nothing} onToggleMute={nothing} onBlocked={nothing} />
    </NavigationNightContext.Provider>
  </SafeAreaProvider>;
}

afterEach(() => jest.restoreAllMocks());

test('iPhone map night changes HUD and Nearby sheet together, then restores adaptive colours at day', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const app = await render(mapChrome(false));
  const hud = () => screen.getByLabelText('Current speed 25 miles per hour');
  const sheetTitle = () => screen.getByRole('header', { name: 'Nearby riders' });
  expect(hud()).toHaveStyle({ backgroundColor: colors.surfaceRaised });
  expect(sheetTitle()).toHaveStyle({ color: colors.textPrimary });
  await app.rerender(mapChrome(true));
  expect(hud()).toHaveStyle({ backgroundColor: darkColors.surfaceRaised });
  expect(sheetTitle()).toHaveStyle({ color: darkColors.textPrimary });
  await app.rerender(mapChrome(false));
  expect(hud()).toHaveStyle({ backgroundColor: colors.surfaceRaised });
  expect(sheetTitle()).toHaveStyle({ color: colors.textPrimary });
});

test('Android HUD and Nearby sheet retain system-adaptive colours', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  await render(mapChrome(true));
  expect(screen.getByLabelText('Current speed 25 miles per hour')).toHaveStyle({ backgroundColor: colors.surfaceRaised });
  expect(screen.getByRole('header', { name: 'Nearby riders' })).toHaveStyle({ color: colors.textPrimary });
});
