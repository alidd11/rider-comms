import * as React from 'react';
import { AccessibilityInfo, Platform, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import { AboutPage } from '../../src/screens/AboutPage';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '1.0.0', ios: { buildNumber: '1' } }, platform: { ios: { buildNumber: null } } } }));
jest.mock('../../src/settings/SettingsContext', () => ({ useSettings: () => ({ displayName: 'Alex Rider', handle: '@alex_rides' }) }));

const setString = Clipboard.setStringAsync as jest.Mock;
afterEach(() => { setString.mockReset(); jest.restoreAllMocks(); });

test('About shows the real version and copies the details support needs', async () => {
  setString.mockResolvedValue(true);
  await render(<AboutPage title="About" />);
  const platform = Platform.OS === 'ios' ? 'iOS' : 'Android';
  expect(screen.getByText(`Version 1.0.0 · ${platform}`)).toBeTruthy();
  expect(screen.getByText('Copies your app version, OS version and rider handle. Nothing is sent.')).toBeTruthy();
  const copyButton = screen.getByRole('button', { name: 'Copy app details' });
  expect(StyleSheet.flatten(copyButton.props.style)).toMatchObject({ flexDirection: 'row' });
  await act(async () => { fireEvent.press(copyButton); });
  expect(setString).toHaveBeenCalledWith(`Rider Comms 1.0.0 · ${platform} ${String(Platform.Version)}\nRider: @alex_rides`);
  expect(screen.getByText('App details copied.')).toBeTruthy();
});

test.each(['rejected', 'unavailable'])('says so when the clipboard is %s', async (mode) => {
  if (mode === 'rejected') setString.mockRejectedValue(new Error('no clipboard'));
  else setString.mockResolvedValue(false);
  await render(<AboutPage />);
  await act(async () => { fireEvent.press(screen.getByTestId('copy-app-details')); });
  expect(screen.getByText('Couldn’t copy the app details. Try again.')).toBeTruthy();
  expect(screen.queryByText('App details copied.')).toBeNull();
  setString.mockResolvedValueOnce(true);
  await fireEvent.press(screen.getByRole('button', { name: 'Copy app details' }));
  expect(screen.getByText('App details copied.')).toBeTruthy();
  expect(screen.queryByText('Couldn’t copy the app details. Try again.')).toBeNull();
});

test('iOS shows and copies the installed TestFlight build, not the manifest build', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
  jest.replaceProperty(Constants.platform!.ios!, 'buildNumber', '3');
  setString.mockResolvedValue(true);
  await render(<AboutPage />);
  expect(screen.getByText('Version 1.0.0 (3) · iOS')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Copy app details' })); });
  expect(setString).toHaveBeenCalledWith(`Rider Comms 1.0.0 (3) · iOS ${String(Platform.Version)}\nRider: @alex_rides`);
  expect(announce).toHaveBeenCalledWith('App details copied.');
});


test('the copy action blocks repeated taps while the clipboard is pending', async () => {
  let finish!: (value: boolean) => void;
  setString.mockReturnValue(new Promise<boolean>((resolve) => { finish = resolve; }));
  await render(<AboutPage />);
  const button = screen.getByRole('button', { name: 'Copy app details' });
  let fiber = button.unstable_fiber;
  while (fiber && typeof fiber.memoizedProps?.onPress !== 'function') fiber = fiber.return;
  const press = fiber?.memoizedProps?.onPress;
  expect(press).toBeInstanceOf(Function);
  await act(async () => { press(); press(); });
  expect(setString).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Copy app details', busy: true, disabled: true })).toBeTruthy();
  if (Platform.OS === 'ios') expect(screen.queryByText('Copying…')).toBeNull();
  else expect(screen.getByText('Copying…')).toBeTruthy();
  await act(async () => { finish(true); });
  expect(screen.getByRole('button', { name: 'Copy app details', busy: false, disabled: false })).toBeTruthy();
  expect(screen.getByText('App details copied.')).toBeTruthy();
});
