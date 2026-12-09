import type { CuratedRoute } from './curatedRoutes';

type VehicleRouteGuide = Pick<CuratedRoute, 'name' | 'region' | 'road' | 'roadType' | 'difficulty' | 'description' |
  'distanceMiles' | 'estimatedDurationMinutes' | 'routeSourceUrl' | 'conditionsUrl'> & {
    vehicle: 'pedal_bike' | 'moped';
    accessNote: string;
  };

// Planning only. Keeping these out of CURATED_ROUTES makes them unavailable
// to the standard driving provider, including requests by direct route ID.
export const VEHICLE_ROUTE_GUIDES: readonly VehicleRouteGuide[] = [
  {
    vehicle: 'pedal_bike',
    name: 'Bristol and Bath Railway Path',
    region: 'Bristol and Bath',
    road: 'National Cycle Network Route 4',
    roadType: 'mixed',
    difficulty: 'easy',
    distanceMiles: 13.9,
    estimatedDurationMinutes: 75,
    description: 'Follow the old railway between Bristol and Bath, passing Warmley, Bitton and Saltford.',
    accessNote: 'Share the path with people walking and wheeling. Check for diversions and take extra care where the route meets roads in Bath.',
    routeSourceUrl: 'https://www.walkwheelcycletrust.org.uk/bbrp/',
    conditionsUrl: 'https://engage.zencity.io/south-gloucestershire-council/en-GB/projects/bristolbathrailwaypath',
  },
  {
    vehicle: 'moped',
    name: 'A7: Selkirk to Hawick',
    region: 'Scottish Borders',
    road: 'A7 via Ashkirk',
    roadType: 'rural',
    difficulty: 'moderate',
    distanceMiles: 9,
    estimatedDurationMinutes: 30,
    description: 'A signed A-road section of the Borders Historic Route, from Selkirk to the north edge of Hawick.',
    accessNote: 'Expect faster traffic between towns. Check restrictions on your approach and any diversion, and don’t use motorways.',
    routeSourceUrl: 'https://www.visitscotland.com/planning/travel-in-scotland/driving-road-trips/borders-historic-route',
    conditionsUrl: 'https://www.traffic.gov.scot/traffic-information/roadworks',
  },
];
