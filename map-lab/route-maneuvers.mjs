// Offline research only: bind Valhalla manoeuvres to the same geometry as the
// existing display-only route adapter. No rider position or guidance release.
import { fromValhallaTrip, decodeValhallaPolyline6 } from './route-adapters.mjs';

const MAX_MANEUVERS = 2000;
const validMetric = value => Number.isFinite(value) && value >= 0;
const validInstruction = value => typeof value === 'string' && value.trim().length > 0
  && value.length <= 2048 && ![...value].some(c => c.charCodeAt(0) < 32);

export function reviewValhallaManeuvers(response) {
  const feature = fromValhallaTrip(response);
  const trip = response.trip;
  const maneuvers = [];
  let offset = 0;
  for (const [legIndex, leg] of trip.legs.entries()) {
    const points = decodeValhallaPolyline6(leg.shape);
    if (!Array.isArray(leg.maneuvers) || !leg.maneuvers.length
      || maneuvers.length + leg.maneuvers.length > MAX_MANEUVERS) {
      throw new Error('Missing or oversized Valhalla maneuver list');
    }
    let previous = 0;
    for (const maneuver of leg.maneuvers) {
      if (!maneuver || !Number.isInteger(maneuver.type) || maneuver.type < 0
        || !validInstruction(maneuver.instruction)
        || !validMetric(maneuver.length) || !validMetric(maneuver.time)
        || !Number.isInteger(maneuver.begin_shape_index) || !Number.isInteger(maneuver.end_shape_index)
        || maneuver.begin_shape_index !== previous
        || maneuver.end_shape_index < previous || maneuver.end_shape_index >= points.length) {
        throw new Error('Invalid or disconnected Valhalla maneuver');
      }
      maneuvers.push({
        legIndex, type: maneuver.type,
        beginShapeIndex: offset + maneuver.begin_shape_index,
        endShapeIndex: offset + maneuver.end_shape_index,
        // Treat this provider text as plain text, never HTML or SSML.
        instruction: maneuver.instruction,
        distanceMeters: maneuver.length * (trip.units === 'miles' ? 1609.344 : 1000),
        durationSeconds: maneuver.time,
      });
      previous = maneuver.end_shape_index;
    }
    if (previous !== points.length - 1) throw new Error('Valhalla maneuvers do not cover leg shape');
    offset += points.length - 1;
  }
  if (offset !== feature.geometry.coordinates.length - 1) throw new Error('Maneuver geometry mismatch');
  return { feature, maneuvers, maneuverShapeCoverageVerified: true,
    navigationReady: false, legalRoadAccessVerified: false };
}
