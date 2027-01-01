import * as React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { Platform } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { OnboardingScreen, ONBOARDING_COMPLETED_KEY } from '../../src/screens/OnboardingScreen';

jest.mock('expo-location', () => ({
  requestForegroundPermissionsAsync: jest.fn(),
  getForegroundPermissionsAsync: jest.fn(),
}));

const SAFE_AREA_METRICS = {
  insets: { top: 0, left: 0, right: 0, bottom: 34 },
  frame: { x: 0, y: 0, width: 390, height: 844 },
};
const askPermission = Location.requestForegroundPermissionsAsync as jest.Mock;
const readPermission = Location.getForegroundPermissionsAsync as jest.Mock;

async function openLocationStep(onDone: jest.Mock) {
  await render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <OnboardingScreen onDone={onDone} />
    </SafeAreaProvider>,
  );
  await fireEvent.press(screen.getByTestId('onboarding-get-started'));
  expect(screen.getByTestId('onboarding-continue')).toBeTruthy();
}

afterEach(() => jest.restoreAllMocks());

beforeEach(async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  askPermission.mockReset();
  readPermission.mockReset();
  readPermission.mockResolvedValue({ status: 'undetermined', granted: false });
  await AsyncStorage.clear();
});

it('keeps the Android onboarding permission request on explicit Continue', async () => {
  askPermission.mockResolvedValue({ status: 'granted' });
  const onDone = jest.fn();
  await openLocationStep(onDone);
  expect(askPermission).not.toHaveBeenCalled();
  await act(async () => {
    fireEvent.press(screen.getByTestId('onboarding-continue'));
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(askPermission).toHaveBeenCalledTimes(1);
  expect(onDone).toHaveBeenCalledTimes(1);
  expect(await AsyncStorage.getItem(ONBOARDING_COMPLETED_KEY)).toBe('true');
});

it('does not advance during a location prompt that takes over ten seconds', async () => {
  const onDone = jest.fn();
  await openLocationStep(onDone);
  jest.useFakeTimers();
  try {
    askPermission.mockImplementation(() => new Promise(resolve => {
      setTimeout(() => resolve({ status: 'granted' }), 10_500);
    }));
    await act(async () => {
      fireEvent.press(screen.getByTestId('onboarding-continue'));
      fireEvent.press(screen.getByTestId('onboarding-continue'));
      await Promise.resolve();
    });
    expect(askPermission).toHaveBeenCalledTimes(1);
    await act(async () => { await jest.advanceTimersByTimeAsync(10_000); });
    expect(onDone).not.toHaveBeenCalled();
    expect(readPermission).toHaveBeenCalled();
    await act(async () => { await jest.advanceTimersByTimeAsync(500); });
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(await AsyncStorage.getItem(ONBOARDING_COMPLETED_KEY)).toBe('true');
  } finally {
    jest.useRealTimers();
  }
});


it('explains locked-screen directions and opt-in sharing before asking, and lets riders continue without permission', async () => {
  askPermission.mockResolvedValue({ status: 'denied', granted: false });
  const onDone = jest.fn();
  await openLocationStep(onDone);
  expect(screen.getByText(/active route, even with the\s+screen locked/i)).toBeTruthy();
  expect(screen.getByText(/only if you turn sharing on.*Go Live in Nearby/i)).toBeTruthy();
  expect(askPermission).not.toHaveBeenCalled();
  await act(async () => {
    fireEvent.press(screen.getByTestId('onboarding-continue'));
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(askPermission).toHaveBeenCalledTimes(1);
  expect(onDone).toHaveBeenCalledTimes(1);
});

it('walks iPhone riders through map, group ride and sharing without asking for location', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const onDone = jest.fn();
  await render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <OnboardingScreen onDone={onDone} />
    </SafeAreaProvider>,
  );
  expect(screen.getByText('Step 1 of 4')).toBeTruthy();
  expect(screen.queryByTestId('onboarding-continue')).toBeNull();

  await fireEvent.press(screen.getByTestId('onboarding-get-started'));
  expect(screen.getByRole('header', { name: 'Search and directions' })).toBeTruthy();
  expect(screen.getByText('Where to?')).toBeTruthy();
  expect(screen.getByText('Step 2 of 4')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('onboarding-map-next'));
  expect(screen.getByRole('header', { name: 'Group rides and voice' })).toBeTruthy();
  expect(screen.getByText('Group Ride')).toBeTruthy();
  expect(screen.getByText(/host a private ride or join with a code/i)).toBeTruthy();
  expect(screen.getByText('Nearby Voice')).toBeTruthy();
  expect(screen.getByText(/start directions, then tap nearby to join/i)).toBeTruthy();
  expect(screen.getByText(/stays off until you join and ends when your route ends/i)).toBeTruthy();
  expect(screen.getByText('Step 3 of 4')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('onboarding-ride-next'));
  expect(screen.getByRole('header', { name: 'Your location' })).toBeTruthy();
  expect(screen.getByText(/first use a feature that needs your location/i)).toBeTruthy();
  expect(screen.getByText('Step 4 of 4')).toBeTruthy();
  expect(onDone).not.toHaveBeenCalled();

  await act(async () => {
    fireEvent.press(screen.getByTestId('onboarding-continue'));
    fireEvent.press(screen.getByTestId('onboarding-continue'));
  });
  expect(askPermission).not.toHaveBeenCalled();
  expect(readPermission).not.toHaveBeenCalled();
  expect(onDone).toHaveBeenCalledTimes(1);
  expect(await AsyncStorage.getItem(ONBOARDING_COMPLETED_KEY)).toBe('true');
});


it('ignores a delayed press from an iPhone tour page after that page has changed', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const onDone = jest.fn();
  await render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <OnboardingScreen onDone={onDone} />
    </SafeAreaProvider>,
  );
  // Capture the accessibility click callback from the native control, just
  // as an already queued event can arrive after React replaces that control.
  const buttonHandler = (testID: string): (() => void) => {
    const onClick = screen.getByTestId(testID).props.onClick as (event: object) => void;
    return () => onClick({ nativeEvent: {}, currentTarget: testID, target: testID });
  };
  const getStarted = buttonHandler('onboarding-get-started');
  await act(async () => { getStarted(); });
  const goFromMap = buttonHandler('onboarding-map-next');
  await act(async () => { goFromMap(); });
  expect(screen.getByText('Step 3 of 4')).toBeTruthy();
  await act(async () => { goFromMap(); getStarted(); });
  expect(screen.getByRole('header', { name: 'Group rides and voice' })).toBeTruthy();
  expect(screen.queryByTestId('onboarding-map-next')).toBeNull();
  expect(screen.queryByTestId('onboarding-continue')).toBeNull();
  await fireEvent.press(screen.getByTestId('onboarding-ride-next'));
  expect(screen.getByText('Step 4 of 4')).toBeTruthy();
  expect(onDone).not.toHaveBeenCalled();
});

it('ignores queued Open map presses after Back and after revisiting the final iPhone page', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const onDone = jest.fn();
  await render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <OnboardingScreen onDone={onDone} />
    </SafeAreaProvider>,
  );
  for (const id of ['onboarding-get-started', 'onboarding-map-next', 'onboarding-ride-next']) {
    await fireEvent.press(screen.getByTestId(id));
  }
  // Model a press already accepted by the control and queued before React
  // retires it: capture the owner callback rather than the host wrapper
  // (which itself may discard late events when unmounted).
  function capturedPress(action: ReturnType<typeof screen.getByRole>): () => void {
    let fiber = action.unstable_fiber;
    while (fiber) {
      const handler = fiber.memoizedProps?.onPress;
      if (typeof handler === 'function') return handler;
      if (typeof fiber.return?.type === 'string') break;
      fiber = fiber.return;
    }
    throw new Error('Could not capture onboarding action');
  }
  const queuedOpenMap = capturedPress(screen.getByRole('button', { name: 'Open map' }));

  await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByRole('header', { name: 'Group rides and voice' })).toBeTruthy();
  await act(async () => { queuedOpenMap(); });
  expect(onDone).not.toHaveBeenCalled();
  expect(await AsyncStorage.getItem(ONBOARDING_COMPLETED_KEY)).toBeNull();

  await fireEvent.press(screen.getByTestId('onboarding-ride-next'));
  expect(screen.getByRole('header', { name: 'Your location' })).toBeTruthy();
  await act(async () => { queuedOpenMap(); });
  expect(onDone).not.toHaveBeenCalled();
  expect(await AsyncStorage.getItem(ONBOARDING_COMPLETED_KEY)).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: 'Open map' }));
  expect(onDone).toHaveBeenCalledTimes(1);
  expect(await AsyncStorage.getItem(ONBOARDING_COMPLETED_KEY)).toBe('true');
  expect(askPermission).not.toHaveBeenCalled();
  expect(readPermission).not.toHaveBeenCalled();
});

it('keeps iPhone actions outside the scrolling copy and lets riders revisit each page', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const onDone = jest.fn();
  await render(
    <SafeAreaProvider initialMetrics={{ ...SAFE_AREA_METRICS, frame: { x: 0, y: 0, width: 320, height: 568 } }}>
      <OnboardingScreen onDone={onDone} />
    </SafeAreaProvider>,
  );

  const checkPage = (page: string, primary: string) => {
    const content = screen.getByTestId('onboarding-' + page + '-content');
    const controls = screen.getByTestId('onboarding-tour-actions');
    expect(within(content).getByTestId('onboarding-' + page + '-title')).toBeTruthy();
    expect(within(content).queryByTestId(primary)).toBeNull();
    expect(within(controls).getByTestId(primary)).toBeTruthy();
  };
  const press = async (id: string) => { await fireEvent.press(screen.getByTestId(id)); };
  const back = async () => { await fireEvent.press(screen.getByRole('button', { name: 'Back' })); };
  checkPage('welcome', 'onboarding-get-started');
  expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  await press('onboarding-get-started');
  checkPage('map', 'onboarding-map-next');
  await back();
  checkPage('welcome', 'onboarding-get-started');
  await press('onboarding-get-started');
  await press('onboarding-map-next');
  checkPage('ride', 'onboarding-ride-next');
  await press('onboarding-ride-next');
  checkPage('location', 'onboarding-continue');
  expect(screen.getByText(/still open the map and search/i)).toBeTruthy();
  await back();
  checkPage('ride', 'onboarding-ride-next');
  await back();
  checkPage('map', 'onboarding-map-next');
  expect(onDone).not.toHaveBeenCalled();
  expect(askPermission).not.toHaveBeenCalled();
  expect(await AsyncStorage.getItem(ONBOARDING_COMPLETED_KEY)).toBeNull();
});
