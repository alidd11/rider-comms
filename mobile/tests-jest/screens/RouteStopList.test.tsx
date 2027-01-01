import { fireEvent, render, screen } from '@testing-library/react-native';
import { RouteStopList } from '../../src/screens/RouteStopList';
import { RouteStopPins } from '../../src/screens/RouteStopPins';

jest.mock('react-native-maps', () => ({ Marker: jest.requireActual<typeof import('react-native')>('react-native').View }));

test('labels stops in the displayed order and exposes only valid edits', async () => {
  const onMove = jest.fn();
  const onRemove = jest.fn();
  const stops = [
    { lat: 51.5, lon: -0.1, label: 'Fuel' },
    { lat: 51.6, lon: -0.2, label: 'Coffee' },
  ];
  const ui = await render(<RouteStopList stops={stops} busy={false} onMove={onMove} onRemove={onRemove} />);
  expect(screen.getByLabelText('Stop 1: Fuel')).toBeTruthy();
  expect(screen.getByLabelText('Stop 2: Coffee')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Move Fuel earlier' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Move Coffee later' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Move Fuel later' }));
  expect(onMove).toHaveBeenCalledWith(0, 1);
  await fireEvent.press(screen.getByRole('button', { name: 'Move Coffee earlier' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Remove Fuel' }));
  expect(onMove).toHaveBeenCalledWith(1, -1);
  expect(onRemove).toHaveBeenCalledWith(0);
  await ui.rerender(<RouteStopList stops={[...stops].reverse()} busy onMove={onMove} onRemove={onRemove} />);
  expect(screen.getByLabelText('Stop 1: Coffee')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Remove Fuel' })).toBeDisabled();
});

test('draws numbered map pins at each coordinate with the current stop order', async () => {
  const a = { lat: 51.5, lon: -0.1, label: 'Fuel' };
  const b = { lat: 51.6, lon: -0.2, label: 'Coffee' };
  const ui = await render(<RouteStopPins stops={[a, b]} />);
  expect(screen.getByTestId('navigation-route-stop-pin-1').props).toMatchObject({
    coordinate: { latitude: a.lat, longitude: a.lon }, title: 'Stop 1: Fuel', zIndex: 11,
  });
  expect(screen.getByTestId('navigation-route-stop-pin-2').props).toMatchObject({
    coordinate: { latitude: b.lat, longitude: b.lon }, title: 'Stop 2: Coffee',
  });
  await ui.rerender(<RouteStopPins stops={[b, a]} />);
  expect(screen.getByTestId('navigation-route-stop-pin-1').props.title).toBe('Stop 1: Coffee');
  await ui.rerender(<RouteStopPins stops={[b]} />);
  expect(screen.queryByTestId('navigation-route-stop-pin-2')).toBeNull();
});

test('keeps the named start and original curated pin numbers after passing earlier checkpoints', async () => {
  const start = { lat: 51.5, lon: -0.1, label: 'Ride start', badge: 'S' as const };
  const stop = { lat: 51.6, lon: -0.2, label: 'Viewpoint', badge: 3 };
  const ui = await render(<RouteStopPins stops={[start, stop]} testIdPrefix="curated-route-stop-pin" />);
  expect(screen.getByTestId('curated-route-stop-pin-S').props.title).toBe('Start: Ride start');
  expect(screen.getByTestId('curated-route-stop-pin-3').props.title).toBe('Stop 3: Viewpoint');
  await ui.rerender(<RouteStopPins stops={[stop]} testIdPrefix="curated-route-stop-pin" />);
  expect(screen.queryByTestId('curated-route-stop-pin-S')).toBeNull();
  expect(screen.getByTestId('curated-route-stop-pin-3').props.title).toBe('Stop 3: Viewpoint');
});
