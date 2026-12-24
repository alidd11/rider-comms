import type { NavigationPathIndex, PuckCoordinate } from '@rider-comms/shared';

export type NavigationPuckGlide = (progress: number) => PuckCoordinate;

/** Sample only the already-matched geometry. Lookup is logarithmic even if
 * the full trip's point index is long; the marker asks at most every 50ms. */
export function makeNavigationPuckGlide(
  index: NavigationPathIndex,
  fromMeters: number,
  toMeters: number,
): NavigationPuckGlide | undefined {
  const { points, cumulative, totalMeters } = index;
  const end = Math.min(totalMeters, toMeters);
  if (points.length < 2 || end <= fromMeters) return undefined;
  return (progress) => {
    const distance = fromMeters + (end - fromMeters) * progress;
    let low = 1;
    let high = points.length - 1;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (cumulative[middle]! < distance) low = middle + 1;
      else high = middle;
    }
    const start = points[low - 1]!;
    const finish = points[low]!;
    const startDistance = cumulative[low - 1]!;
    const length = cumulative[low]! - startDistance;
    const fraction = length > 0 ? (distance - startDistance) / length : 0;
    return {
      lat: start.lat + (finish.lat - start.lat) * fraction,
      lon: start.lon + (finish.lon - start.lon) * fraction,
    };
  };
}
