import { renderHook } from '@testing-library/react-native';
import { useSharedDestination } from '../../src/screens/useSharedDestination';

type Inputs = Parameters<typeof useSharedDestination>[0] & { blocked: boolean };
const meeting = { lat: 51.52, lon: -0.12, label: 'West gate', at: 1 };

async function setup(initialProps: Inputs) {
  const clear = jest.fn();
  const open = jest.fn();
  const view = await renderHook(({ blocked, ...params }: Inputs) =>
    useSharedDestination(params, blocked, clear, open), { initialProps });
  return { ...view, clear, open };
}

test('opens a meeting pin once; opening Group Ride or the Map cannot replay it', async () => {
  const view = await setup({ blocked: false, ...meeting });
  expect(view.clear).toHaveBeenCalledTimes(1);
  expect(view.open.mock.calls).toEqual([[{ lat: 51.52, lon: -0.12, label: 'West gate' }]]);
  await view.rerender({ blocked: false, at: 1 });
  await view.rerender({ blocked: false, at: 2 });
  await view.rerender({ blocked: false, at: 3 });
  expect(view.open).toHaveBeenCalledTimes(1);
  expect(view.clear).toHaveBeenCalledTimes(1);
});

test('waits through guidance and arrival until the map can show the pending pin', async () => {
  const view = await setup({ blocked: true, ...meeting });
  expect(view.clear).toHaveBeenCalledTimes(1);
  expect(view.open).not.toHaveBeenCalled();
  await view.rerender({ blocked: true, at: 1 });
  await view.rerender({ blocked: false, at: 1 });
  expect(view.open.mock.calls).toEqual([[{ lat: 51.52, lon: -0.12, label: 'West gate' }]]);
  await view.rerender({ blocked: true, at: 1 });
  await view.rerender({ blocked: false, at: 1 });
  expect(view.open).toHaveBeenCalledTimes(1);
});

test('uses the newer pin if it arrives as the route ends', async () => {
  const view = await setup({ blocked: true, ...meeting });
  await view.rerender({ blocked: true, at: 1 });
  await view.rerender({ blocked: false, lat: 51.51, lon: -0.11, at: 2 });
  expect(view.open.mock.calls).toEqual([[{ lat: 51.51, lon: -0.11 }]]);
});

test('clears invalid partial params without replacing a valid pending pin', async () => {
  const view = await setup({ blocked: true, ...meeting });
  await view.rerender({ blocked: true, at: 1 });
  await view.rerender({ blocked: true, lat: 99, at: 2 });
  await view.rerender({ blocked: false, at: 2 });
  expect(view.clear).toHaveBeenCalledTimes(2);
  expect(view.open.mock.calls).toEqual([[{ lat: 51.52, lon: -0.12, label: 'West gate' }]]);
});
