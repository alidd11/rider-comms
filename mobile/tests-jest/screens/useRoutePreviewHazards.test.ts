import { act, renderHook } from '@testing-library/react-native';
import type { HazardReport } from '@rider-comms/shared';
import { useRoutePreviewHazards } from '../../src/screens/useRoutePreviewHazards';

const route = (lat: number) => ({ coordinates: [{ lat, lon: 0 }, { lat: lat + 0.001, lon: 0 }] });
const report = (id: string) => ({ id } as HazardReport);

function deferred() {
  let resolve!: (value: { hazards: HazardReport[] }) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<{ hazards: HazardReport[] }>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test('shows available hazards immediately and retains them if another way fails', async () => {
  const first = deferred(), second = deferred(), third = deferred();
  const client = { getHazardsAlongRoute: jest.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise).mockReturnValueOnce(third.promise) };
  const routes = [route(51), route(52), route(53)];
  const { result } = await renderHook(() => useRoutePreviewHazards(client, routes));
  await act(async () => first.resolve({ hazards: [report('one')] }));
  expect(result.current).toEqual([report('one')]);
  await act(async () => second.reject(new Error('unavailable')));
  expect(result.current).toEqual([report('one')]);
  await act(async () => third.resolve({ hazards: [report('three')] }));
  expect(result.current).toEqual([report('one'), report('three')]);
});

test('clears the old route immediately and ignores late reports for a replaced preview', async () => {
  const first = deferred(), second = deferred(), replacement = deferred();
  const client = { getHazardsAlongRoute: jest.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise).mockReturnValueOnce(replacement.promise) };
  type Props = { routes: ReturnType<typeof route>[] | undefined };
  const { result, rerender } = await renderHook(
    ({ routes }: Props) => useRoutePreviewHazards(client, routes),
    { initialProps: { routes: [route(51), route(52)] } as Props },
  );
  await act(async () => first.resolve({ hazards: [report('old')] }));
  expect(result.current).toEqual([report('old')]);
  await rerender({ routes: [route(53)] });
  expect(result.current).toEqual([]);
  await act(async () => second.resolve({ hazards: [report('late')] }));
  expect(result.current).toEqual([]);
  await act(async () => replacement.resolve({ hazards: [report('new')] }));
  expect(result.current).toEqual([report('new')]);
  await rerender({ routes: undefined });
  expect(result.current).toEqual([]);
});
