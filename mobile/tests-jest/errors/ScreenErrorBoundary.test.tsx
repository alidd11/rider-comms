import { colors } from '../../src/theme';
import * as React from 'react';
import { Text } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { withScreenBoundary } from '../../src/errors/ScreenErrorBoundary';
import { resetErrorReportingForTests } from '../../src/errors/errorReporting';

const mockNavigation = { canGoBack: jest.fn(() => true), goBack: jest.fn(), navigate: jest.fn() };
jest.mock('@react-navigation/native', () => ({ useNavigation: () => mockNavigation }));

let shouldThrow = true;
function Flaky(): React.JSX.Element {
  if (shouldThrow) throw new Error('settings render failed');
  return <Text>Settings loaded</Text>;
}
const Bounded = withScreenBoundary('settings', Flaky);

let originalFetch: typeof fetch;
let consoleError: jest.SpyInstance;
beforeEach(() => {
  resetErrorReportingForTests();
  shouldThrow = true;
  mockNavigation.canGoBack.mockReturnValue(true);
  mockNavigation.goBack.mockClear();
  mockNavigation.navigate.mockClear();
  originalFetch = globalThis.fetch;
  globalThis.fetch = jest.fn(async () => ({ ok: true, status: 202 }) as Response) as unknown as typeof fetch;
  consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  consoleError.mockRestore();
});

test('a crashing screen shows its own fallback and reports it as non-fatal with the section', async () => {
  await render(<Bounded />);
  expect(screen.getByText('This page didn’t load')).toBeTruthy();
  expect(screen.getByText(/Your ride, voice and navigation are still running/)).toBeTruthy();
  const fetchMock = globalThis.fetch as unknown as jest.Mock;
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const body = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body));
  expect(body).toEqual(expect.objectContaining({ message: 'Error', stack: '', platform: 'ios', fatal: false, context: 'render:settings' }));
});

test('Try again remounts the screen', async () => {
  await render(<Bounded />);
  shouldThrow = false;
  await fireEvent.press(screen.getByText('Try again'));
  expect(screen.getByText('Settings loaded')).toBeTruthy();
});

test('Back to the map goes back when it can, and to the map when it cannot', async () => {
  await render(<Bounded />);
  expect(screen.getByText('Back to the map')).toHaveStyle({ color: colors.accentInk });
  await fireEvent.press(screen.getByText('Back to the map'));
  expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);

  mockNavigation.canGoBack.mockReturnValue(false);
  await fireEvent.press(screen.getByText('Back to the map'));
  expect(mockNavigation.navigate).toHaveBeenCalledWith('Tabs');
});

test('a healthy screen renders untouched', async () => {
  shouldThrow = false;
  await render(<Bounded />);
  expect(screen.getByText('Settings loaded')).toBeTruthy();
  expect(globalThis.fetch).not.toHaveBeenCalled();
});
