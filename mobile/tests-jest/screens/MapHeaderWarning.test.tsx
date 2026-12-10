import * as React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { colors, lightColors, darkColors } from '../../src/theme';
import { MapHeaderWarning, selectMapNoticeTone } from '../../src/screens/MapHeaderWarning';

test('shows a single wrap-capable map alert between the header buttons without capturing map gestures', async () => {
  const dismiss = jest.fn();
  const onHeight = jest.fn();
  const warning = 'Couldn’t reach Rider Comms. Trying again shortly.';
  const view = await render(<MapHeaderWarning message={warning} top={67} action="dismiss" onAction={dismiss} onHeight={onHeight} />);
  const glow = view.getByTestId('map-warning-glow', { includeHiddenElements: true });
  const card = view.getByTestId('map-header-warning');
  expect(glow.props.pointerEvents).toBe('none');
  expect(glow.props.accessibilityElementsHidden).toBe(true);
  expect(StyleSheet.flatten(glow.props.style)).toMatchObject({ top: 0, left: 0, bottom: 0, right: 0 });
  const style = StyleSheet.flatten(card.props.style);
  expect(style).toMatchObject({ top: 67, backgroundColor: lightColors.guidance, borderRadius: 18 });
  expect(StyleSheet.flatten((glow.children[2] as typeof glow).props.style).borderColor).toBe(colors.danger);
  expect(StyleSheet.flatten(view.getByRole('alert').props.style).color).toBe('#FFFFFF');
  expect(style.left).toBeGreaterThan(50);
  expect(style.right).toBe(style.left);
  expect(view.getByRole('alert').props.children).toBe(warning);
  expect(view.getByRole('alert').props.numberOfLines).toBeUndefined();
  await fireEvent(card, 'layout', { nativeEvent: { layout: { height: 72.2 } } });
  expect(onHeight).toHaveBeenCalledWith(73);
  await fireEvent.press(view.getByRole('button', { name: 'Dismiss map message' }));
  expect(dismiss).toHaveBeenCalledTimes(1);
  await view.unmount();
  expect(onHeight).toHaveBeenLastCalledWith(0);
});

test('partial Voice outages are less urgent and still offer retry', async () => {
  const retry = jest.fn();
  const view = await render(<MapHeaderWarning message="Some riders are reconnecting." top={67} action="retry" onAction={retry} onHeight={() => {}} warning night />);
  expect(StyleSheet.flatten(view.getByTestId('map-header-warning').props.style).backgroundColor).toBe(darkColors.guidance);
  const glow = view.getByTestId('map-warning-glow', { includeHiddenElements: true });
  expect(StyleSheet.flatten((glow.children[2] as typeof glow).props.style).borderColor).toBe(darkColors.warning);
  expect(view.getByRole('alert').props.accessibilityLiveRegion).toBe('polite');
  expect(view.queryByLabelText('Dismiss map message')).toBeNull();
  await fireEvent.press(view.getByRole('button', { name: 'Retry Nearby Voice' }));
  expect(retry).toHaveBeenCalledTimes(1);
});

test('a single edge selects red before amber before green and clears when no notice exists', () => {
  expect(selectMapNoticeTone('positive', 'warning', 'error')).toBe('error');
  expect(selectMapNoticeTone('positive', null, 'warning')).toBe('warning');
  expect(selectMapNoticeTone(null, 'positive', null)).toBe('positive');
  expect(selectMapNoticeTone(null, null)).toBeNull();
});

test('omits the local edge when the screen owns the shared glow but keeps the action', async () => {
  const view = await render(<MapHeaderWarning message="Reconnecting" top={67} action="retry" onAction={() => {}} onHeight={() => {}} warning showGlow={false} />);
  expect(view.queryByTestId('map-warning-glow', { includeHiddenElements: true })).toBeNull();
  expect(view.getByRole('button', { name: 'Retry Nearby Voice' })).toBeTruthy();
});

test('a fused warning shares the iOS navigation footprint without taking over the avatar or map taps', async () => {
  const dismiss = jest.fn();
  const resize = jest.fn();
  const { getByTestId, getByRole } = await render(
    <MapHeaderWarning message="Location not available. Try again with a clearer GPS signal." top={69}
      action="dismiss" onAction={dismiss} onHeight={resize} fused />,
  );
  const surface = getByTestId('map-header-warning-surface');
  const backdrop = getByTestId('map-header-warning-backdrop', { includeHiddenElements: true });
  const row = getByTestId('map-header-warning');
  expect(StyleSheet.flatten(surface.props.style)).toMatchObject({ top: 0, left: 0, right: 0, paddingTop: 69 });
  expect(surface.props.pointerEvents).toBe('box-none');
  expect(backdrop.props.pointerEvents).toBe('none');
  expect(row.props.pointerEvents).toBe('box-none');
  expect(StyleSheet.flatten(row.props.style).marginHorizontal).toBeGreaterThan(50);
  expect(getByRole('alert').props.numberOfLines).toBeUndefined();
  await fireEvent(row, 'layout', { nativeEvent: { layout: { height: 82.1 } } });
  expect(resize).toHaveBeenCalledWith(83); // Safe-area padding is not counted twice.
  await fireEvent.press(getByRole('button', { name: 'Dismiss map message' }));
  expect(dismiss).toHaveBeenCalledTimes(1);
});

test('the Nearby route requirement offers a real route search action', async () => {
  const openSearch = jest.fn();
  const view = await render(<MapHeaderWarning fused warning message="Start a route to use Nearby Voice."
    top={67} action="search" onAction={openSearch} onHeight={() => {}} />);
  expect(view.getByRole('alert').props.children).toBe('Start a route to use Nearby Voice.');
  await fireEvent.press(view.getByRole('button', { name: 'Find a route' }));
  expect(openSearch).toHaveBeenCalledTimes(1);
});
