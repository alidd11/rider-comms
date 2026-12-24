import type { PlacesClient } from './places';
import { ApiError } from './client.ts';
import { IOS_PETROL_SEARCH_RADIUS_METERS } from './places.ts';
import type { PlaceSummary, RiderCommsClient } from './client.ts';
import { distanceToPathMeters, lookAheadCoordinateOnPath, remainingDistanceOnPathMeters } from './directions.ts';
import type { InAppNavigationRoute, NavigationRouteStep, RouteCoordinate } from './directions';

export type NativeMapsProvider = PlacesClient & Pick<RiderCommsClient, 'getDrivingRoute' | 'getCyclingRoute' | 'searchAlongRoute'>;
type AppleRouteLeg = {
  name: string;
  coordinates: RouteCoordinate[];
  distance: number;
  expectedTravelTime: number;
  hasHighways?: boolean;
  steps: Omit<NavigationRouteStep, 'durationSeconds'>[];
};
type MapKitResult = Omit<PlaceSummary, 'id'>;
export interface MapKitPlaceBridge {
  savedPlace(identifier: string): Promise<MapKitResult>;
  drivingLeg(origin: [number, number], destination: [number, number], highways: boolean, tolls: boolean, alternatives: boolean): Promise<AppleRouteLeg[]>;
  routeLeg?(origin: [number, number], destination: [number, number], highways: boolean, tolls: boolean, alternatives: boolean, mode: 'drive' | 'cycle'): Promise<
    { status: 'ok'; legs: AppleRouteLeg[] } | { status: 'noMotorwayFreeRoute' | 'motorwayVerificationUnavailable' | 'noRoute' }
  >;
  searchRouteProbe?(query: string, latitude: number, longitude: number, radius: number): Promise<
    { status: 'ok'; places: MapKitResult[] } | { status: 'retryable' }
  >;
  search(query: string, categories: string[], latitude: number | null, longitude: number | null, radius: number): Promise<MapKitResult[]>;
}

const PETROL_CATEGORY = 'MKPOICategoryGasStation';
const isPetrolQuery = (query: string): boolean => /^petrol station$/i.test(query.trim());
// These labels explicitly describe a charging point, not a mixed-use forecourt.
const describesChargingPoint = (name: string): boolean => !/\b(?:petrol|fuel|filling station|service station)\b/i.test(name)
  && /\b(?:ev|electric(?: vehicle)?)\s+(?:(?:rapid|fast)\s+)?charg(?:ing|e|er)\b/i.test(name);

const CATEGORY: Readonly<Record<string, string>> = {
  gas_station: PETROL_CATEGORY,
  electric_vehicle_charging_station: 'MKPOICategoryEVCharger',
  parking: 'MKPOICategoryParking',
  restaurant: 'MKPOICategoryRestaurant',
  cafe: 'MKPOICategoryCafe',
  coffee_shop: 'MKPOICategoryCafe',
};

async function appleSearch(
  bridge: MapKitPlaceBridge | null, query: string, categories: string[], near: RouteCoordinate | null, radius: number,
): Promise<PlaceSummary[]> {
  if (!bridge) throw new ApiError(503, { error: 'apple_maps_unavailable' });
  const places = await bridge.search(query, categories, near?.lat ?? null, near?.lon ?? null, radius);
  return withMapKitPlaceIds(places);
}

// MapKit's region biases typed search but can return unrelated places.
// Use the name and address together so partials and remote addresses work.
function relevantTypedPlace(query: string, place: MapKitResult): boolean {
  const words = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '')
    .toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const queryWords = words(query);
  const terms = queryWords.filter((word) => word.length >= 4 && /\p{L}/u.test(word));
  if (!terms.length) return true;
  const resultWords = words(`${place.name} ${place.address}`);
  const compactQuery = queryWords.join('');
  // UK postcodes can be typed with or without the space.
  if (/^[a-z]{1,2}\d[a-z\d]?\d[a-z]{2}$/.test(compactQuery)) {
    return resultWords.join('').includes(compactQuery);
  }
  // Allow a single character difference on longer words to retain common
  // misspellings. A generous pass for partials keeps typing responsive.
  return terms.some((term) => resultWords.some((word) => {
    if (word.startsWith(term) || (word.length >= 4 && term.startsWith(word))) return true;
    if (term.length < 5 || Math.abs(term.length - word.length) > 1) return false;
    let i = 0;
    let j = 0;
    let differences = 0;
    while (i < term.length && j < word.length) {
      if (term[i] === word[j]) { i++; j++; continue; }
      if (++differences > 1) return false;
      if (term.length >= word.length) i++;
      if (word.length >= term.length) j++;
    }
    return differences + term.length - i + word.length - j <= 1;
  }));
}

function withMapKitPlaceIds(places: MapKitResult[]): PlaceSummary[] {
  const unique = new Map<string, PlaceSummary>();
  for (const place of places) {
    const id = `apple:${place.lat}:${place.lon}:${place.name}`;
    unique.set(id, { ...place, id });
  }
  return [...unique.values()];
}

/** Apple results are retained only in the current search session. */
export function createMapKitPlaces(bridge: MapKitPlaceBridge | null): NativeMapsProvider {
  let latestRequest = 0;
  let selection: { token: string; results: Map<string, PlaceSummary>; expiresAt: number } | undefined;
  const calculateRoute = async (
    mode: 'drive' | 'cycle', origin: RouteCoordinate, destination: RouteCoordinate,
    avoid?: { highways: boolean; tolls: boolean; ferries?: boolean }, via?: RouteCoordinate | null,
    waypoints?: readonly RouteCoordinate[],
  ): Promise<InAppNavigationRoute> => {
    if (!bridge) throw new ApiError(503, { error: 'apple_maps_unavailable' });
    // MapKit does not expose a ferry avoidance control. Never promise that
    // this route meets a rider's avoid-ferries choice or fall back to Google.
    if (avoid?.ferries) throw new ApiError(422, { error: 'apple_ferry_avoidance_unavailable' });
    if (!bridge.routeLeg && mode === 'cycle') throw new ApiError(503, { error: 'apple_cycling_unavailable' });
    if (!bridge.routeLeg && avoid?.highways) throw new ApiError(422, { error: 'apple_motorway_verification_unavailable' });
    const stops = [...(via ? [via] : []), ...(waypoints ?? []), destination];
    const legs: InAppNavigationRoute[] = [];
    let cursor = origin;
    const tuple = ({ lat, lon }: RouteCoordinate): [number, number] => [lat, lon];
    for (const stop of stops) {
      let choices: AppleRouteLeg[];
      if (bridge.routeLeg) {
        const result = await bridge.routeLeg(tuple(cursor), tuple(stop), !!avoid?.highways, !!avoid?.tolls, stops.length === 1, mode);
        if (result.status === 'motorwayVerificationUnavailable') throw new ApiError(422, { error: 'apple_motorway_verification_unavailable' });
        if (result.status === 'noMotorwayFreeRoute') throw new ApiError(422, { error: 'apple_no_motorway_free_route' });
        choices = result.status === 'ok' ? result.legs : [];
        if (mode === 'drive' && avoid?.highways && choices.length) {
          const verified = choices.filter((leg) => leg.hasHighways === false);
          if (!verified.length && choices.some((leg) => typeof leg.hasHighways !== 'boolean')) {
            throw new ApiError(422, { error: 'apple_motorway_verification_unavailable' });
          }
          choices = verified;
        }
      } else {
        choices = await bridge.drivingLeg(tuple(cursor), tuple(stop), false, !!avoid?.tolls, stops.length === 1);
      }
      const [first, ...rest] = choices;
      if (!first) throw new ApiError(503, { error: mode === 'cycle' ? 'apple_no_cycling_route'
        : avoid?.highways ? 'apple_no_motorway_free_route' : 'apple_route_unavailable' });
      const route = appleRoute(first);
      if (stops.length === 1) return { ...route, alternatives: rest.map(appleRoute) };
      legs.push(route);
      cursor = stop;
    }
    return {
      coordinates: legs.flatMap((leg) => leg.coordinates),
      steps: legs.flatMap((leg) => leg.steps),
      distanceMeters: legs.reduce((sum, leg) => sum + leg.distanceMeters, 0),
      durationSeconds: legs.reduce((sum, leg) => sum + leg.durationSeconds, 0),
    };
  };
  return {
    getDrivingRoute: (origin, destination, avoid, via, waypoints) => calculateRoute('drive', origin, destination, avoid, via, waypoints),
    getCyclingRoute: (origin, destination, via, waypoints) => calculateRoute('cycle', origin, destination, undefined, via, waypoints),
    async searchAlongRoute(query, path) {
      const start = path[0];
      if (!start || path.length < 2) return { places: [] };
      const length = remainingDistanceOnPathMeters(start, path);
      const probes = [0, 6_000, 12_000].filter((offset) => offset < length || offset === 0);
      if (!bridge) throw new ApiError(503, { error: 'apple_maps_unavailable' });
      const native = bridge;
      const points = probes.map((offset) => lookAheadCoordinateOnPath(start, path, offset));
      const petrol = isPetrolQuery(query);
      const searchProbe = async (point: RouteCoordinate) => {
        if (native.searchRouteProbe) {
          return native.searchRouteProbe(query, point.lat, point.lon, 4_000);
        }
        return { status: 'ok' as const, places: await native.search(query, petrol ? [PETROL_CATEGORY] : [], point.lat, point.lon, 4_000) };
      };
      const finished = await Promise.allSettled(points.map(searchProbe));
      const collect = () => {
        const successful = finished.flatMap((outcome) =>
          outcome.status === 'fulfilled' && outcome.value.status === 'ok' ? [outcome.value.places] : [],
        );
        return {
          hadSuccess: successful.length > 0,
          places: withMapKitPlaceIds(successful.flat()).filter((place) => (!petrol || !describesChargingPoint(place.name)) && distanceToPathMeters(place, path) <= 1_500).slice(0, 12),
        };
      };
      let outcome = collect();
      const retry = finished.findIndex((result) => result.status === 'fulfilled' && result.value.status === 'retryable');
      if (!outcome.places.length && retry !== -1) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        [finished[retry]] = await Promise.allSettled([searchProbe(points[retry]!)]);
        outcome = collect();
      }
      if (!outcome.hadSuccess) throw new ApiError(503, { error: 'apple_route_stop_search_unavailable' });
      return { places: outcome.places };
    },
    async searchPlaces(query, near) {
      return { places: await appleSearch(bridge, query, [], near, 15_000) };
    },
    async searchNearbyPlaces(types, near) {
      const categories = [...new Set(types.map((type) => CATEGORY[type]).filter(Boolean))];
      // Repair currently has no equivalent in the supported category set.
      if (!categories.length && types.includes('car_repair')) {
        return { places: await appleSearch(bridge, 'vehicle repair', [], near, 5_000) };
      }
      if (!categories.length) return { places: [] };
      const petrol = categories.length === 1 && categories[0] === PETROL_CATEGORY;
      const places = await appleSearch(bridge, '', categories, near, petrol ? IOS_PETROL_SEARCH_RADIUS_METERS : 5_000);
      return { places: petrol ? places.filter((place) => !describesChargingPoint(place.name)) : places };
    },
    async suggestPlaces(query, near, token) {
      const request = ++latestRequest;
      selection = undefined;
      const matches = await appleSearch(bridge, query, [], near, 15_000);
      if (request !== latestRequest) return { suggestions: [] };
      const places = matches.filter((place) => relevantTypedPlace(query, place));
      const available = places.length ? places : matches;
      selection = { token, expiresAt: Date.now() + 120_000, results: new Map(available.map((place) => [place.id, place])) };
      const suggestions = available.map(({ id, name, address, lat, lon }) => ({ id, name, address, mapCoordinate: { lat, lon } }));
      return places.length || !suggestions.length ? { suggestions } : { suggestions: [], unconfirmed: suggestions };
    },
    async placeDetails(id, token) {
      if (selection && selection.expiresAt <= Date.now()) selection = undefined;
      const place = selection?.token === token ? selection.results.get(id) : undefined;
      if (!place) throw new ApiError(404, { error: 'place_not_available' });
      selection = undefined;
      return { place };
    },
  };
}


/** MapKit gives us instruction text but no structured turn field. Only
 * display a directional glyph for these explicit, unambiguous commands. */
export function appleInstructionManeuver(instruction: string): 'turn-left' | 'turn-right' | 'straight' | undefined {
  const text = instruction.trim();
  const turn = /^turn (left|right)(?:[.!]?$|\s+(?:onto|on|at|into)\s)/i.exec(text)?.[1]?.toLowerCase();
  if (turn === 'left') return 'turn-left';
  if (turn === 'right') return 'turn-right';
  if (/^continue straight(?:[.!]?$|\s+(?:onto|on|at|into)\s)/i.test(text)) return 'straight';
  return undefined;
}

function appleRoute(leg: AppleRouteLeg): InAppNavigationRoute {
  const stepMeters = leg.steps.reduce((total, step) => total + step.distanceMeters, 0);
  return {
    coordinates: leg.coordinates,
    summary: leg.name,
    steps: leg.steps.map((step) => ({
      ...step,
      maneuver: step.maneuver ?? appleInstructionManeuver(step.instruction),
      // MapKit supplies a whole-route ETA, not per-step travel times.
      durationSeconds: stepMeters > 0 ? leg.expectedTravelTime * step.distanceMeters / stepMeters : 0,
    })),
    distanceMeters: leg.distance,
    durationSeconds: leg.expectedTravelTime,
  };
}
