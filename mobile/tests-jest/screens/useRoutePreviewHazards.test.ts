import { act, renderHook } from '@testing-library/react-native';
import { ApiError } from '../../src/api/client';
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

test.each(['late success', 'abort', 'HTTP 500'] as const)('leaving the preview to start guidance ignores an in-flight corridor %s', async (outcome) => {
  const pending = deferred();
  const client = { getHazardsAlongRoute: jest.fn().mockReturnValue(pending.promise) };
  const routes = [route(51)];
  const { result, rerender } = await renderHook(
    ({ preview }: { preview?: typeof routes }) => useRoutePreviewHazards(client, preview),
    { initialProps: { preview: routes } as { preview?: typeof routes } },
  );
  expect(client.getHazardsAlongRoute).toHaveBeenCalledWith(routes[0]!.coordinates);
  await rerender({ preview: undefined });
  await act(async () => {
    if (outcome === 'late success') pending.resolve({ hazards: [report('old-corridor')] });
    else pending.reject(outcome === 'HTTP 500' ? new ApiError(500, null) : Object.assign(new Error('aborted'), { name: 'AbortError' }));
  });
  expect(result.current).toEqual([]);
  expect(client.getHazardsAlongRoute).toHaveBeenCalledTimes(1);
});
