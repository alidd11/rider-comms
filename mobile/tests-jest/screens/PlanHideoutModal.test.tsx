import { ApiError } from '../../src/api/client';
import * as React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as Location from 'expo-location';
import { PlanHideoutModal } from '../../src/screens/PlanHideoutModal';

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

jest.mock('react-native-maps', () => {
  const ReactActual = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const MapView = ReactActual.forwardRef((props: Record<string, unknown>, ref) => {
    ReactActual.useImperativeHandle(ref, () => ({ animateToRegion: jest.fn() }));
    return ReactActual.createElement(View, { ...props, testID: 'hideout-map' });
  });
  const Marker = (props: Record<string, unknown>) => ReactActual.createElement(View, { ...props, testID: 'hideout-pin' });
  return { __esModule: true, default: MapView, Marker };
});

jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getLastKnownPositionAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));

const location = Location as jest.Mocked<typeof Location>;
const SAFE_AREA_METRICS = {
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
  frame: { x: 0, y: 0, width: 320, height: 640 },
};

function permission(granted: boolean) {
  return { granted, status: granted ? 'granted' : 'denied', canAskAgain: true, expires: 'never' } as never;
}

async function renderModal(onCreate = jest.fn(async () => undefined)) {
  const onClose = jest.fn();
  await render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <PlanHideoutModal visible onClose={onClose} onCreate={onCreate} />
    </SafeAreaProvider>,
  );
  await act(async () => {});
  return { onCreate, onClose };
}

const saveButton = () => screen.getByRole('button', { name: 'Share meeting point' });

beforeEach(() => {
  jest.resetAllMocks();
  location.getForegroundPermissionsAsync.mockResolvedValue(permission(false));
  location.requestForegroundPermissionsAsync.mockResolvedValue(permission(false));
  location.getLastKnownPositionAsync.mockResolvedValue({ coords: { latitude: 51.5, longitude: -0.12 } } as never);
  location.getCurrentPositionAsync.mockResolvedValue({ coords: { latitude: 52.5, longitude: -0.22 } } as never);
});

test('never prompts for location on open, and saves a tapped spot', async () => {
  const { onCreate, onClose } = await renderModal();
  expect(location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(screen.getByText('Tap the map to choose a spot.')).toBeTruthy();

  await fireEvent.changeText(screen.getByPlaceholderText(/Name/), '  Café stop ');
  expect(screen.queryByTestId('hideout-pin')).toBeNull();
  await fireEvent(screen.getByTestId('hideout-map'), 'press', { nativeEvent: { coordinate: { latitude: 52.1, longitude: -1.2 } } });
  expect(screen.getByTestId('hideout-pin')).toBeTruthy();
  expect(screen.getByText('Drag the pin or tap the map to move it.')).toBeTruthy();

  await fireEvent.press(saveButton());
  expect(onCreate).toHaveBeenCalledWith('Café stop', 52.1, -1.2);
  expect(onClose).toHaveBeenCalled();
});

test('cache can centre the map but cannot select or share a point', async () => {
  location.getForegroundPermissionsAsync.mockResolvedValue(permission(true));
  const { onCreate } = await renderModal();
  expect(location.getLastKnownPositionAsync).toHaveBeenCalledTimes(1);
  expect(location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(location.getCurrentPositionAsync).not.toHaveBeenCalled();
  expect(screen.queryByTestId('hideout-pin')).toBeNull();
  await fireEvent.changeText(screen.getByPlaceholderText(/Name/), 'Home');
  expect(saveButton()).toBeDisabled();
  expect(onCreate).not.toHaveBeenCalled();
});

test('explicit location selection waits for a fresh fix and requires a separate Share tap', async () => {
  location.requestForegroundPermissionsAsync.mockResolvedValue(permission(true));
  const { onCreate } = await renderModal();
  await fireEvent.press(screen.getByLabelText('Use my current location'));
  await fireEvent.changeText(screen.getByPlaceholderText(/Name/), 'Named spot');
  expect(location.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
  expect(location.getLastKnownPositionAsync).not.toHaveBeenCalled();
  expect(onCreate).not.toHaveBeenCalled();
  await fireEvent.press(saveButton());
  expect(onCreate).toHaveBeenCalledWith('Named spot', 52.5, -0.22);
});

test('“My location” asks for permission and explains a refusal', async () => {
  await renderModal();
  await fireEvent.press(screen.getByLabelText('Use my current location'));
  await act(async () => {});
  expect(location.requestForegroundPermissionsAsync).toHaveBeenCalled();
  expect(screen.getByText(/Allow location access in Settings/)).toBeTruthy();
});

test('a refusal stays on screen in plain words, and no answer points at the connection', async () => {
  const { onClose } = await renderModal(jest.fn(async () => { throw new ApiError(400, { error: 'objectionable_content' }); }));
  await fireEvent.changeText(screen.getByPlaceholderText(/Name/), 'Spot');
  await fireEvent(screen.getByTestId('hideout-map'), 'press', { nativeEvent: { coordinate: { latitude: 52, longitude: -1 } } });
  await fireEvent.press(saveButton());
  expect(screen.getByText('That isn’t allowed here. Try different wording.')).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
});

test('“My location” explains when the position can’t be found, and the pin can be dragged', async () => {
  location.requestForegroundPermissionsAsync.mockResolvedValue(permission(true));
  location.getCurrentPositionAsync.mockRejectedValueOnce(new Error('no fix'));
  const { onCreate, onClose } = await renderModal();
  await fireEvent.press(screen.getByLabelText('Use my current location'));
  await act(async () => {});
  expect(screen.getByText(/Couldn’t find your location/)).toBeTruthy();

  // Taps inside the sheet don't close it.
  const stopPropagation = jest.fn();
  await fireEvent.press(screen.getByText('Tap the map to choose a spot.'), { stopPropagation });
  expect(stopPropagation).toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();

  await fireEvent(screen.getByTestId('hideout-map'), 'press', { nativeEvent: { coordinate: { latitude: 52, longitude: -1 } } });
  await fireEvent(screen.getByTestId('hideout-pin'), 'dragEnd', { nativeEvent: { coordinate: { latitude: 53, longitude: -2 } } });
  await fireEvent.changeText(screen.getByPlaceholderText(/Name/), 'Moved');
  await fireEvent.press(saveButton());
  expect(onCreate).toHaveBeenCalledWith('Moved', 53, -2);
});


test('a manual pin wins over a pending fresh fix', async () => {
  location.requestForegroundPermissionsAsync.mockResolvedValue(permission(true));
  let finish!: (value: Location.LocationObject) => void;
  location.getCurrentPositionAsync.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  const { onCreate } = await renderModal();
  await fireEvent.press(screen.getByLabelText('Use my current location'));
  await fireEvent(screen.getByTestId('hideout-map'), 'press', { nativeEvent: { coordinate: { latitude: 54, longitude: -2 } } });
  await act(async () => { finish({ coords: { latitude: 52.5, longitude: -0.22 } } as Location.LocationObject); });
  await fireEvent.changeText(screen.getByPlaceholderText(/Name/), 'Manual point');
  await fireEvent.press(saveButton());
  expect(onCreate).toHaveBeenCalledWith('Manual point', 54, -2);
});

test('closing and reopening clears old drafts and ignores an earlier location response', async () => {
  location.requestForegroundPermissionsAsync.mockResolvedValue(permission(true));
  let finish!: (value: Location.LocationObject) => void;
  location.getCurrentPositionAsync.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  const onClose = jest.fn();
  const onCreate = jest.fn(async () => undefined);
  const view = (visible: boolean) => <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}><PlanHideoutModal visible={visible} onClose={onClose} onCreate={onCreate} /></SafeAreaProvider>;
  const modal = await render(view(true));
  await fireEvent.changeText(screen.getByPlaceholderText(/Name/), 'Old draft');
  await fireEvent.press(screen.getByLabelText('Use my current location'));
  await fireEvent.press(screen.getByLabelText('Close meeting point planner'));
  await modal.rerender(view(false));
  await modal.rerender(view(true));
  await act(async () => { finish({ coords: { latitude: 52.5, longitude: -0.22 } } as Location.LocationObject); });
  expect(screen.getByLabelText('Meeting point name').props.value).toBe('');
  expect(screen.queryByTestId('hideout-pin')).toBeNull();
  expect(saveButton()).toBeDisabled();
});

test('the explicit Share action starts at most one request even with same-render taps', async () => {
  let finish!: () => void;
  const onCreate = jest.fn().mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
  const { onClose } = await renderModal(onCreate);
  await fireEvent.changeText(screen.getByPlaceholderText(/Name/), 'Coffee stop');
  await fireEvent(screen.getByTestId('hideout-map'), 'press', { nativeEvent: { coordinate: { latitude: 54, longitude: -2 } } });
  let fiber = saveButton().unstable_fiber;
  while (fiber && typeof fiber.memoizedProps?.onPress !== 'function') fiber = fiber.return;
  const press = fiber?.memoizedProps?.onPress;
  expect(press).toBeInstanceOf(Function);
  await act(async () => { void press(); void press(); });
  expect(onCreate).toHaveBeenCalledTimes(1);
  expect(saveButton()).toBeDisabled();
  await act(async () => { finish(); });
  expect(onClose).toHaveBeenCalledTimes(1);
});
