import * as React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Linking, Platform, Text } from 'react-native';
import { createNavigatorFactory, StackRouter, useNavigationBuilder } from '@react-navigation/native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppNavigationContainer, OnboardingGate } from '../../src/navigation/AppNavigationEntry';
import { ANDROID_LAUNCH_URL_DEADLINE_MS, IOS_LAUNCH_URL_DEADLINE_MS, STARTUP_STORAGE_DEADLINE_MS } from '../../src/navigation/startupDeadline';
import { ONBOARDING_COMPLETED_KEY } from '../../src/screens/OnboardingScreen';

jest.mock('../../src/auth/AuthContext', () => {
  const { Text: SplashText } = jest.requireActual<typeof import('react-native')>('react-native');
  return { AuthSplash: ({ testID }: { testID?: string }) => <SplashText testID={testID}>Loading Rider Comms</SplashText> };
});

function FixtureNavigator({ children }: { children: React.ReactNode }) {
  const { state, descriptors, NavigationContent } = useNavigationBuilder(StackRouter, { children });
  return <NavigationContent>{descriptors[state.routes[state.index]!.key]!.render()}</NavigationContent>;
}

const Root = createNavigatorFactory(FixtureNavigator)();
const Tabs = createNavigatorFactory(FixtureNavigator)();
const metrics = {
  insets: { top: 0, left: 0, right: 0, bottom: 34 },
  frame: { x: 0, y: 0, width: 390, height: 844 },
};

function MapFixture({ route }: { route: { params?: { label?: string } } }) {
  return <Text testID="drawer-home">{route.params?.label ?? 'Home'}</Text>;
}

function TabFixture() {
  return <Tabs.Navigator><Tabs.Screen name="Map" component={MapFixture} /></Tabs.Navigator>;
}

function Fixture() {
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <OnboardingGate>
        <AppNavigationContainer>
          <Root.Navigator><Root.Screen name="Tabs" component={TabFixture} /></Root.Navigator>
        </AppNavigationContainer>
      </OnboardingGate>
    </SafeAreaProvider>
  );
}

beforeEach(async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  await AsyncStorage.clear();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('iPhone Continue displays the first Map route when the native launch URL never settles', async () => {
  jest.useFakeTimers();
  jest.spyOn(Linking, 'getInitialURL').mockImplementation(() => new Promise(() => {}));
  await render(<Fixture />);
  for (const id of ['onboarding-get-started', 'onboarding-map-next', 'onboarding-ride-next', 'onboarding-continue']) {
    await fireEvent.press(screen.getByTestId(id));
  }
  expect(screen.queryByTestId('onboarding-location-title')).toBeNull();
  expect(screen.getByTestId('startup-navigation-splash')).toBeTruthy();
  await act(async () => { await jest.advanceTimersByTimeAsync(IOS_LAUNCH_URL_DEADLINE_MS); });
  expect(screen.getByTestId('drawer-home')).toHaveTextContent('Home');
  expect(screen.queryByText('Loading Rider Comms')).toBeNull();
});

test('a completed iPhone tour stays completed on a new app mount', async () => {
  jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null);
  const first = await render(<Fixture />);
  for (const id of ['onboarding-get-started', 'onboarding-map-next', 'onboarding-ride-next', 'onboarding-continue']) {
    await fireEvent.press(screen.getByTestId(id));
  }
  expect(await screen.findByTestId('drawer-home')).toHaveTextContent('Home');
  expect(screen.queryByTestId('onboarding-location-title')).toBeNull();
  expect(await AsyncStorage.getItem(ONBOARDING_COMPLETED_KEY)).toBe('true');
  await first.unmount();
  await render(<Fixture />);
  expect(await screen.findByTestId('drawer-home')).toHaveTextContent('Home');
  expect(screen.queryByTestId('onboarding-get-started')).toBeNull();
  expect(screen.queryByTestId('onboarding-location-title')).toBeNull();
});

test('iPhone writes only opt-in startup phases', async () => {
  const flag = process.env.TEST_IOS_STARTUP_EXPECTED === '1';
  const info = jest.spyOn(console, 'info').mockImplementation(() => {});
  jest.useFakeTimers();
  jest.spyOn(Linking, 'getInitialURL').mockImplementation(() => new Promise(() => {}));
  await render(<Fixture />);
  for (const id of ['onboarding-get-started', 'onboarding-map-next', 'onboarding-ride-next', 'onboarding-continue']) {
    await fireEvent.press(screen.getByTestId(id));
  }
  await act(async () => { await jest.advanceTimersByTimeAsync(IOS_LAUNCH_URL_DEADLINE_MS); });
  expect(screen.getByTestId('drawer-home')).toBeTruthy();
  const phases = flag ? ['onboarding-done', 'link-started', 'link-timeout', 'navigation-ready'] : [];
  expect(info.mock.calls.filter(([line]) => typeof line === 'string' && line.startsWith('[RiderComms startup] ')))
    .toEqual(phases.map((phase) => [expect.stringMatching(new RegExp(`^\\[RiderComms startup\\] ${phase} [0-9]{13}$`))]));
});

test('iPhone shows Map when the native launch URL lookup rejects', async () => {
  await AsyncStorage.setItem(ONBOARDING_COMPLETED_KEY, 'true');
  jest.spyOn(Linking, 'getInitialURL').mockRejectedValue(new Error('Native linking unavailable'));
  await render(<Fixture />);
  expect(await screen.findByTestId('drawer-home')).toHaveTextContent('Home');
  expect(screen.queryByTestId('startup-navigation-splash')).toBeNull();
});

test.each([
  ['ridercomms://navigate?lat=51.5&lon=-0.1&label=Cafe', 'Cafe'],
  ['ridercomms://navigate?lat=91&lon=-0.1&label=Invalid', 'Home'],
])('an iPhone launch link keeps the navigation validation rules (%s)', async (url, destination) => {
  await AsyncStorage.setItem(ONBOARDING_COMPLETED_KEY, 'true');
  jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(url);
  await render(<Fixture />);
  expect(await screen.findByTestId('drawer-home')).toHaveTextContent(destination);
});

test.each(['ios', 'android'] as const)('%s ignores a retired Pages URL passed to navigation at startup', async (platform) => {
  jest.replaceProperty(Platform, 'OS', platform);
  await AsyncStorage.setItem(ONBOARDING_COMPLETED_KEY, 'true');
  jest.spyOn(Linking, 'getInitialURL')
    .mockResolvedValue('https://alidd11.github.io/rider-comms/navigate?lat=51.5&lon=-0.1&label=Legacy');
  await render(<Fixture />);
  expect(await screen.findByTestId('drawer-home')).toHaveTextContent('Home');
});

test('iPhone still opens a valid navigation link received while Map is showing', async () => {
  let openLink: (event: { url: string }) => void = () => {};
  await AsyncStorage.setItem(ONBOARDING_COMPLETED_KEY, 'true');
  jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null);
  jest.spyOn(Linking, 'addEventListener').mockImplementation((_type, listener) => {
    openLink = listener;
    return { remove: jest.fn() } as ReturnType<typeof Linking.addEventListener>;
  });
  await render(<Fixture />);
  expect(await screen.findByTestId('drawer-home')).toHaveTextContent('Home');
  await act(async () => { openLink({ url: 'ridercomms://untrusted/navigate?lat=51.5&lon=-0.1&label=Invalid' }); });
  expect(screen.getByTestId('drawer-home')).toHaveTextContent('Home');
  await act(async () => { openLink({ url: 'https://alidd11.github.io/rider-comms/navigate?lat=51.5&lon=-0.1&label=Legacy' }); });
  expect(screen.getByTestId('drawer-home')).toHaveTextContent('Home');
  await act(async () => { openLink({ url: 'ridercomms://navigate?lat=51.5&lon=-0.1&label=Cafe' }); });
  expect(screen.getByTestId('drawer-home')).toHaveTextContent('Cafe');
});

test('Android retains its existing launch-link lookup when the URL takes more than 150 ms', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  await AsyncStorage.setItem(ONBOARDING_COMPLETED_KEY, 'true');
  jest.useFakeTimers();
  const url = 'ridercomms://navigate?lat=51.5&lon=-0.1&label=Cafe';
  jest.spyOn(Linking, 'getInitialURL').mockImplementation(() => new Promise((resolve) => {
    setTimeout(() => resolve(url), 250);
  }));
  await render(<Fixture />);
  await act(async () => { await jest.advanceTimersByTimeAsync(150); });
  expect(screen.queryByTestId('drawer-home')).toBeNull();
  await act(async () => { await jest.advanceTimersByTimeAsync(100); });
  expect(screen.getByTestId('drawer-home')).toHaveTextContent('Cafe');
});

test('a stalled setup read offers retry without silently rerunning onboarding', async () => {
  jest.useFakeTimers();
  let late: (value: string | null) => void = () => {};
  jest.spyOn(AsyncStorage, 'getItem').mockImplementationOnce(() => new Promise(resolve => { late = resolve; }))
    .mockResolvedValueOnce('true');
  jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null);
  await render(<Fixture />);
  await act(async () => { await jest.advanceTimersByTimeAsync(STARTUP_STORAGE_DEADLINE_MS); });
  expect(screen.queryByTestId('onboarding-get-started')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Retry setup' }));
  await act(async () => { late(null); });
  expect(screen.getByTestId('drawer-home')).toHaveTextContent('Home');
});

test('Android opens Map when the native launch URL never settles', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  await AsyncStorage.setItem(ONBOARDING_COMPLETED_KEY, 'true');
  jest.useFakeTimers();
  jest.spyOn(Linking, 'getInitialURL').mockImplementation(() => new Promise(() => {}));
  await render(<Fixture />);
  expect(screen.getByText('Loading Rider Comms')).toBeTruthy();
  await act(async () => { await jest.advanceTimersByTimeAsync(ANDROID_LAUNCH_URL_DEADLINE_MS); });
  expect(screen.getByTestId('drawer-home')).toHaveTextContent('Home');
});

test('enabled iPhone startup diagnostics emit only the named startup phases', async () => {
  const previous = process.env.EXPO_PUBLIC_TRACE_IOS_STARTUP;
  process.env.EXPO_PUBLIC_TRACE_IOS_STARTUP = '1';
  try {
    const info = jest.spyOn(console, 'info').mockImplementation(() => {});
    await AsyncStorage.setItem(ONBOARDING_COMPLETED_KEY, 'true');
    jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null);
    await render(<Fixture />);
    expect(await screen.findByTestId('drawer-home')).toBeTruthy();
    const phases = info.mock.calls.map(([line]) => String(line)).filter(line => line.startsWith('[RiderComms startup] '));
    expect(phases).toEqual(expect.arrayContaining([expect.stringMatching(/^\[RiderComms startup\] navigation-ready [0-9]{13}$/)]));
    expect(phases.every(line => /^\[RiderComms startup\] (?:link-started|link-resolved|link-timeout|navigation-ready|onboarding-done) [0-9]{13}$/.test(line))).toBe(true);
  } finally {
    if (previous === undefined) delete process.env.EXPO_PUBLIC_TRACE_IOS_STARTUP;
    else process.env.EXPO_PUBLIC_TRACE_IOS_STARTUP = previous;
  }
});
