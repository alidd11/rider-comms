import { createMapKitPlaces } from '../../src/api/mapkitPlaces';
import type { MapKitPlaceBridge } from '../../src/api/mapkitPlaces';

const a = { lat: 51.5, lon: -0.1 };
const b = { lat: 51.5, lon: -0.08 };
const via = { lat: 51.5, lon: -0.09 };
const place = { ...via, name: 'Fuel', address: 'London' };
const leg = {
  name: 'Route A', coordinates: [a, b], distance: 1_000, expectedTravelTime: 120,
  steps: [{ instruction: 'Continue', distanceMeters: 750, start: a, end: via, coordinates: [a, via] },
    { instruction: 'Turn', distanceMeters: 250, start: via, end: b, coordinates: [via, b] }],
};

function fixture() {
  return {
    search: jest.fn<ReturnType<MapKitPlaceBridge['search']>, Parameters<MapKitPlaceBridge['search']>>().mockResolvedValue([place]),
    drivingLeg: jest.fn<ReturnType<MapKitPlaceBridge['drivingLeg']>, Parameters<MapKitPlaceBridge['drivingLeg']>>().mockResolvedValue([leg]),
    savedPlace: jest.fn<ReturnType<MapKitPlaceBridge['savedPlace']>, Parameters<MapKitPlaceBridge['savedPlace']>>().mockResolvedValue(place),
  };
}

test('maps Apple results, deduplicates pins and only resolves the active search', async () => {
  const bridge = fixture();
  const api = createMapKitPlaces(bridge);
  bridge.search.mockResolvedValue([place, place]);
  const { suggestions } = await api.suggestPlaces('fuel', a, 'first');
  expect(bridge.search).toHaveBeenLastCalledWith('fuel', [], a.lat, a.lon, 15_000);
  expect(suggestions).toEqual([{ id: expect.any(String), name: 'Fuel', address: 'London', mapCoordinate: via }]);
  const { id } = suggestions[0]!;
  await expect(api.placeDetails(id, 'different')).rejects.toThrow('place_not_available');
  await expect(api.placeDetails(id, 'first')).resolves.toEqual({ place: { ...place, id } });
  await expect(api.placeDetails(id, 'first')).rejects.toThrow('place_not_available');
  await expect(api.searchPlaces('fuel', a)).resolves.toEqual({ places: [{ ...place, id }] });
});

test('expires old suggestions and discards results from older requests', async () => {
  const bridge = fixture();
  const api = createMapKitPlaces(bridge);
  const now = jest.spyOn(Date, 'now').mockReturnValue(1_000);
  try {
    let resolveOld!: (results: typeof place[]) => void;
    bridge.search.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }));
    const old = api.suggestPlaces('old', a, 'old');
    const { suggestions } = await api.suggestPlaces('new', a, 'new');
    resolveOld([{ ...place, name: 'Old' }]);
    await expect(old).resolves.toEqual({ suggestions: [] });
    now.mockReturnValue(121_000);
    await expect(api.placeDetails(suggestions[0]!.id, 'new')).rejects.toThrow('place_not_available');
  } finally {
    now.mockRestore();
  }
});

test('translates known categories and uses a text query for repair', async () => {
  const bridge = fixture();
  const api = createMapKitPlaces(bridge);
  await expect(api.searchNearbyPlaces(['unknown'], a)).resolves.toEqual({ places: [] });
  expect(bridge.search).not.toHaveBeenCalled();
  await api.searchNearbyPlaces(['cafe', 'coffee_shop', 'gas_station'], a);
  expect(bridge.search).toHaveBeenLastCalledWith('', ['MKPOICategoryCafe', 'MKPOICategoryGasStation'], a.lat, a.lon, 5_000);
  await api.searchNearbyPlaces(['car_repair'], a);
  expect(bridge.search).toHaveBeenLastCalledWith('vehicle repair', [], a.lat, a.lon, 5_000);
});

test('filters off-route stops and keeps short or missing paths safe', async () => {
  const bridge = fixture();
  const api = createMapKitPlaces(bridge);
  await expect(api.searchAlongRoute('fuel', [])).resolves.toEqual({ places: [] });
  await expect(api.searchAlongRoute('fuel', [a])).resolves.toEqual({ places: [] });
  expect(bridge.search).not.toHaveBeenCalled();
  bridge.search.mockResolvedValue([place, place, { ...place, lat: 52 }]);
  await expect(api.searchAlongRoute('fuel', [a, b])).resolves.toEqual({
    places: [{ ...place, id: expect.any(String) }],
  });
  expect(bridge.search).toHaveBeenCalledWith('fuel', [], a.lat, a.lon, 4_000);
});

test('maps Apple alternatives and combines routes via stops without alternatives', async () => {
  const bridge = fixture();
  const routeLeg = jest.fn<ReturnType<NonNullable<MapKitPlaceBridge['routeLeg']>>, Parameters<NonNullable<MapKitPlaceBridge['routeLeg']>>>();
  routeLeg.mockResolvedValueOnce({ status: 'ok', legs: [
    { ...leg, hasHighways: false },
    { ...leg, hasHighways: false, name: 'Route B', steps: [{ ...leg.steps[0]!, distanceMeters: 0 }] },
  ] });
  const route = await createMapKitPlaces({ ...bridge, routeLeg }).getDrivingRoute(a, b, { highways: true, tolls: true, ferries: false });
  expect(routeLeg).toHaveBeenCalledWith([a.lat, a.lon], [b.lat, b.lon], true, true, true, 'drive');
  expect(route.steps.map(step => step.durationSeconds)).toEqual([90, 30]);
  expect(route.alternatives?.[0]).toMatchObject({ summary: 'Route B', steps: [{ durationSeconds: 0 }] });
  bridge.drivingLeg.mockClear();
  const result = await createMapKitPlaces(bridge).getDrivingRoute(a, b, undefined, via, []);
  expect(bridge.drivingLeg.mock.calls).toEqual([
    [[a.lat, a.lon], [via.lat, via.lon], false, false, false],
    [[via.lat, via.lon], [b.lat, b.lon], false, false, false],
  ]);
  expect(result).toMatchObject({ distanceMeters: 2_000, durationSeconds: 240 });
  expect(result.alternatives).toBeUndefined();
});

test('reports unavailable routes without trying a different provider', async () => {
  const bridge = fixture();
  const api = createMapKitPlaces(bridge);
  await expect(createMapKitPlaces(null).searchPlaces('fuel', a)).rejects.toThrow('apple_maps_unavailable');
  await expect(createMapKitPlaces(null).getDrivingRoute(a, b)).rejects.toThrow('apple_maps_unavailable');
  await expect(api.getDrivingRoute(a, b, { ferries: true, highways: false, tolls: false })).rejects.toThrow('apple_ferry_avoidance_unavailable');
  expect(bridge.drivingLeg).not.toHaveBeenCalled();
  bridge.drivingLeg.mockResolvedValue([]);
  await expect(api.getDrivingRoute(a, b)).rejects.toThrow('apple_route_unavailable');
});

test('puts unrelated Apple suggestions behind explicit confirmation and keeps remote address matches', async () => {
  const bridge = fixture();
  const api = createMapKitPlaces(bridge);
  bridge.search.mockResolvedValueOnce([{ ...place, name: 'Flugplatz Worms', address: 'Worms, Germany' }]);
  const unrelated = await api.suggestPlaces('Zqvzq', a, 'unrelated');
  expect(unrelated.suggestions).toEqual([]);
  expect(unrelated.unconfirmed).toEqual([expect.objectContaining({ name: 'Flugplatz Worms' })]);

  bridge.search.mockResolvedValue([{ ...place, name: 'British Museum', address: 'Great Russell Street, London WC1B 3DG' }]);
  for (const query of ['Brit', 'Musum', 'Museumm', 'Great Russell St', 'WC1B3DG']) {
    const matches = await api.suggestPlaces(query, { lat: 55.95, lon: -3.19 }, query);
    expect(matches.suggestions).toEqual([expect.objectContaining({ name: 'British Museum' })]);
    expect(matches.unconfirmed).toBeUndefined();
  }
  const wrongPostcode = await api.suggestPlaces('WC1B 9ZZ', a, 'wrong-postcode');
  expect(wrongPostcode.suggestions).toEqual([]);
  expect(wrongPostcode.unconfirmed).toHaveLength(1);
});

test('retries one native petrol probe and excludes charging-only stops', async () => {
  const bridge = fixture();
  const searchRouteProbe = jest.fn<ReturnType<NonNullable<MapKitPlaceBridge['searchRouteProbe']>>, Parameters<NonNullable<MapKitPlaceBridge['searchRouteProbe']>>>()
    .mockResolvedValueOnce({ status: 'retryable' })
    .mockResolvedValueOnce({ status: 'ok', places: [{ ...place, name: 'EV rapid charging' }, place] });
  const api = createMapKitPlaces({ ...bridge, searchRouteProbe });
  jest.useFakeTimers();
  try {
    const search = api.searchAlongRoute('petrol station', [a, b]);
    await jest.advanceTimersByTimeAsync(350);
    await expect(search).resolves.toEqual({ places: [expect.objectContaining({ name: 'Fuel' })] });
    expect(searchRouteProbe.mock.calls).toEqual(Array.from({ length: 2 }, () => ['petrol station', a.lat, a.lon, 4_000]));
    expect(bridge.search).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

test('distinguishes an unavailable native stop search from a successful empty result', async () => {
  const bridge = fixture();
  const api = createMapKitPlaces(bridge);
  bridge.search.mockRejectedValueOnce(new Error('Native search unavailable')).mockResolvedValueOnce([]);
  await expect(api.searchAlongRoute('fuel', [a, b])).rejects.toThrow('apple_route_stop_search_unavailable');
  await expect(api.searchAlongRoute('fuel', [a, b])).resolves.toEqual({ places: [] });
});

test('requires native motorway verification even when a leg is returned, and requests cycling explicitly', async () => {
  const bridge = fixture();
  const routeLeg = jest.fn<ReturnType<NonNullable<MapKitPlaceBridge['routeLeg']>>, Parameters<NonNullable<MapKitPlaceBridge['routeLeg']>>>()
    .mockResolvedValue({ status: 'ok', legs: [leg] });
  const api = createMapKitPlaces({ ...bridge, routeLeg });
  await expect(api.getDrivingRoute(a, b, { highways: true, tolls: false })).rejects.toThrow('apple_motorway_verification_unavailable');
  await expect(api.getCyclingRoute(a, b)).resolves.toMatchObject({ distanceMeters: 1_000 });
  expect(routeLeg).toHaveBeenLastCalledWith([a.lat, a.lon], [b.lat, b.lon], false, false, true, 'cycle');
  expect(bridge.drivingLeg).not.toHaveBeenCalled();
});
