import * as React from 'react';
import { Platform, StyleSheet } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StopsOnTheWaySheet } from '../../src/screens/StopsOnTheWaySheet';
import { styles as placeSearchStyles } from '../../src/screens/PlaceSearchBar.styles';

import { mapSheetSurface } from '../../src/screens/mapSheetSurface';

const SAFE_AREA_METRICS = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };

const shell = { id: 's', name: 'Shell', address: 'A3, Guildford', lat: 51.2, lon: -0.6, travelSeconds: 1400 };
const bp = { id: 'b', name: 'BP', address: '', lat: 51.3, lon: -0.5 };

function sheet(findStops: jest.Mock, onChoose = jest.fn(), onClose = jest.fn(), visible = true) {
  return (
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <StopsOnTheWaySheet visible={visible} onClose={onClose} findStops={findStops} onChoose={onChoose} />
    </SafeAreaProvider>
  );
}

test('lists petrol on the way with what each adds, and a tap chooses it', async () => {
  const findStops = jest.fn(async () => [
    { place: shell, text: '+3 min', detourSeconds: 180 },
    { place: bp, text: '', detourSeconds: null },
  ]);
  const onChoose = jest.fn();
  const view = await render(sheet(findStops, onChoose));
  expect(findStops).toHaveBeenCalledWith('petrol station');
  expect(await view.findByText('+3 min')).toBeTruthy();
  const shellAction = view.getByRole('button', { name: 'Add stop, Shell, A3, Guildford, +3 min' });
  const bpAction = view.getByRole('button', { name: 'Add stop, BP, Detour estimate unavailable' });
  expect(within(shellAction).getByText('Add stop')).toBeTruthy();
  expect(within(bpAction).getByText('Detour estimate unavailable')).toBeTruthy();
  await fireEvent.press(shellAction);
  expect(onChoose).toHaveBeenCalledWith(shell);
});

test('switches to cafés, says when nothing is found or the search fails, and closes', async () => {
  const findStops = jest.fn(async (query: string) => {
    if (query === 'cafe') return [];
    throw new Error('no signal');
  });
  const onClose = jest.fn();
  const view = await render(sheet(findStops, jest.fn(), onClose));
  expect(await view.findByText('Couldn’t search along the route.')).toBeTruthy();
  await fireEvent.press(view.getByRole('radio', { name: 'Cafés' }));
  expect(findStops).toHaveBeenLastCalledWith('cafe');
  expect(await view.findByText('No cafés found along the rest of the route.')).toBeTruthy();
  expect(view.getByRole('radio', { name: 'Cafés' }).props.accessibilityState).toEqual({ selected: true });
  const close = view.getByRole('button', { name: 'Close' });
  expect(within(close).getByText('Close')).toBeTruthy();
  expect(StyleSheet.flatten(close.props.style)).toMatchObject({ minHeight: 48, minWidth: 48 });
  await fireEvent.press(close);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('a closed sheet doesn\'t search, and a late answer after closing is ignored', async () => {
  let answer: (value: never[]) => void = () => {};
  const findStops = jest.fn(() => new Promise<never[]>((resolve) => { answer = resolve; }));
  const view = await render(sheet(findStops, jest.fn(), jest.fn(), false));
  expect(findStops).not.toHaveBeenCalled();
  await view.rerender(sheet(findStops));
  await view.rerender(sheet(findStops, jest.fn(), jest.fn(), false));
  await act(async () => { answer([]); });
  expect(view.queryByText(/No petrol/)).toBeNull();
});

test('keeps the stop list bounded and scrollable, while preserving an actual zero-detour label', async () => {
  const findStops = jest.fn(async () => Array.from({ length: 12 }, (_, index) => ({
    place: { ...bp, id: String(index), name: `Station ${index + 1}` },
    text: 'On the way',
    detourSeconds: 0,
  })));
  const view = await render(sheet(findStops));
  const panel = view.getByTestId('stops-on-the-way');
  expect(StyleSheet.flatten(panel.props.style)?.maxHeight).toBe('70%');
  const list = await view.findByTestId('stops-results');
  expect(StyleSheet.flatten(list.props.style)?.flexShrink).toBe(1);
  expect(within(list).getAllByRole('button', { name: /^Add stop/ })).toHaveLength(12);
  expect(view.getByRole('button', { name: 'Add stop, Station 1, On the way' })).toBeTruthy();
  expect(view.queryByText('Detour estimate unavailable')).toBeNull();
});

test('retries the selected category from the error panel without closing it', async () => {
  const findStops = jest.fn<Promise<{ place: typeof bp; text: string; detourSeconds: null }[]>, [string]>()
    .mockRejectedValueOnce(new Error('temporarily unavailable'))
    .mockResolvedValueOnce([{ place: bp, text: '', detourSeconds: null }]);
  const view = await render(sheet(findStops));
  await fireEvent.press(await view.findByRole('button', { name: 'Try again' }));
  expect(findStops.mock.calls).toEqual([['petrol station'], ['petrol station']]);
  expect(await view.findByRole('button', { name: /Add stop, BP/ })).toBeTruthy();
  expect(view.queryByRole('button', { name: 'Try again' })).toBeNull();
});

test('searches an exact place separately from categories and never invents a detour', async () => {
  const findStops = jest.fn(async () => []);
  const findPlaceStops = jest.fn(async () => [bp]);
  const onChoose = jest.fn();
  const view = await render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <StopsOnTheWaySheet visible onClose={jest.fn()} findStops={findStops} onChoose={onChoose} findPlaceStops={findPlaceStops} />
    </SafeAreaProvider>,
  );
  const field = view.getByLabelText('Search for a stop');
  expect(StyleSheet.flatten(field.props.style)).toEqual(StyleSheet.flatten(placeSearchStyles.input));
  expect(field.props.clearButtonMode).toBe('while-editing');
  expect(field.props.autoCorrect).toBe(false);
  await fireEvent.changeText(field, 'GU1 4UT');
  expect(findPlaceStops).not.toHaveBeenCalled();
  await fireEvent.press(view.getByRole('button', { name: 'Search' }));
  expect(findPlaceStops).toHaveBeenCalledWith('GU1 4UT');
  expect(findStops).toHaveBeenCalledTimes(1);
  const add = await view.findByRole('button', { name: 'Add stop, BP, Detour estimate unavailable' });
  await fireEvent.press(add);
  await fireEvent.press(add);
  expect(onChoose).toHaveBeenCalledTimes(1);
  expect(onChoose).toHaveBeenCalledWith(bp);
});

test('ignores a late typed search response after switching to a category', async () => {
  let finish: (places: (typeof shell)[]) => void = () => {};
  const findPlaceStops = jest.fn(() => new Promise<(typeof shell)[]>((resolve) => { finish = resolve; }));
  const findStops = jest.fn(async () => []);
  const view = await render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <StopsOnTheWaySheet visible onClose={jest.fn()} findStops={findStops} onChoose={jest.fn()} findPlaceStops={findPlaceStops} />
    </SafeAreaProvider>,
  );
  await fireEvent.changeText(view.getByLabelText('Search for a stop'), 'Shell');
  await fireEvent.press(view.getByRole('button', { name: 'Search' }));
  await fireEvent.press(view.getByRole('radio', { name: 'Cafés' }));
  await act(async () => { finish([shell]); });
  expect(view.queryByText('Shell')).toBeNull();
  expect(await view.findByText('No cafés found along the rest of the route.')).toBeTruthy();
});

test('marks an existing stop as on-route rather than allowing a silent duplicate', async () => {
  const findStops = jest.fn(async () => [{ place: shell, text: 'On the way', detourSeconds: 0 }]);
  const onChoose = jest.fn();
  const view = await render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <StopsOnTheWaySheet visible onClose={jest.fn()} findStops={findStops} onChoose={onChoose} includedStops={[shell]} />
    </SafeAreaProvider>,
  );
  const action = await view.findByRole('button', { name: /Already on route, Shell/ });
  expect(action).toBeDisabled();
  expect(within(action).getByText('On route')).toBeTruthy();
  await fireEvent.press(action);
  expect(onChoose).not.toHaveBeenCalled();
});

test('iPhone waits for the route, keeps the typed result on failure and retries the same stop', async () => {
  let settle: (value: boolean) => void = () => {};
  const confirm = jest.fn<Promise<boolean>, [typeof bp]>()
    .mockImplementationOnce(() => new Promise((resolve) => { settle = resolve; }))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(true);
  const close = jest.fn();
  const choose = jest.fn();
  const findPlaceStops = jest.fn(async () => [bp]);
  const view = await render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <StopsOnTheWaySheet visible onClose={close} findStops={jest.fn(async () => [])} onChoose={choose} onConfirmStop={confirm} findPlaceStops={findPlaceStops} />
    </SafeAreaProvider>,
  );
  await fireEvent.changeText(view.getByLabelText('Search for a stop'), 'GU1 4UT');
  await fireEvent.press(view.getByRole('button', { name: 'Search' }));
  const add = await view.findByRole('button', { name: 'Add stop, BP' });
  expect(view.queryByText('Detour estimate unavailable')).toBeNull();
  await fireEvent.press(add);
  expect(view.getByText('Updating your route…')).toBeTruthy();
  expect(view.getByRole('button', { name: 'Adding stop, BP' })).toBeDisabled();
  expect(close).not.toHaveBeenCalled();
  await act(async () => { settle(false); });
  expect(view.getByText(/Your route is unchanged/)).toBeTruthy();
  expect(view.getByLabelText('Search for a stop').props.value).toBe('GU1 4UT');
  await fireEvent.press(view.getByRole('button', { name: 'Add stop, BP' }));
  expect(view.getByText(/Your route is unchanged/)).toBeTruthy();
  expect(close).not.toHaveBeenCalled();
  await fireEvent.press(view.getByRole('button', { name: 'Add stop, BP' }));
  expect(close).toHaveBeenCalledTimes(1);
  expect(confirm.mock.calls).toEqual([[bp], [bp], [bp]]);
  expect(findPlaceStops.mock.calls).toEqual([['GU1 4UT']]);
  expect(choose).not.toHaveBeenCalled();
});

test('a late add cannot close or show an obsolete result after the sheet was dismissed', async () => {
  let settle: (value: boolean) => void = () => {};
  const confirm = jest.fn(() => new Promise<boolean>((resolve) => { settle = resolve; }));
  const close = jest.fn();
  const findStops = jest.fn(async () => [{ place: shell, text: '+3 min', detourSeconds: 180 }]);
  const renderSheet = (visible: boolean) => (
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <StopsOnTheWaySheet visible={visible} onClose={close} findStops={findStops} onChoose={jest.fn()} onConfirmStop={confirm} />
    </SafeAreaProvider>
  );
  const view = await render(renderSheet(true));
  await fireEvent.press(await view.findByRole('button', { name: /Add stop, Shell/ }));
  await view.rerender(renderSheet(false));
  await act(async () => { settle(true); });
  expect(close).not.toHaveBeenCalled();
});

test('iPhone uses the same panel surface as Discover', async () => {
  const savedPlatform = Platform.OS;
  Platform.OS = 'ios';
  try {
    const view = await render(sheet(jest.fn().mockResolvedValue([])));
    const surface = view.getByTestId('stops-on-the-way');
    expect(StyleSheet.flatten(surface.props.style)).toMatchObject({
      ...StyleSheet.flatten(mapSheetSurface.shape),
      ...StyleSheet.flatten(mapSheetSurface.fill),
    });
    await view.unmount();
  } finally {
    Platform.OS = savedPlatform;
  }
});
