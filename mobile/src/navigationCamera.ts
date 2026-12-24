// Keep this compatibility entry point so existing native imports stay stable.
// The pure zoom/pitch/heading math now lives in the shared package (it takes
// plain numbers, no platform-specific coordinate shape). combineNavigationCameraPaths
// stays here because it operates on this app's {lat, lon} route-coordinate
// shape, which the PWA's {lat, lng} Google Maps LatLng literal does not share.
export {
  navigationCameraAltitudeMeters,
  navigationCameraProfile,
  navigationCentreAheadMeters,
  navigationMetresPerPoint,
  navigationRiderScreenOffset,
  nextNavigationCameraCorrection,
  offsetAlongHeading,
  stabilizeNavigationHeading,
} from '@rider-comms/shared';

export type {
  NavigationCameraProfile,
  NavigationCameraProfileInput,
  NavigationCentreInput,
  NavigationCameraFitSample,
} from '@rider-comms/shared';

export interface NavigationCameraCoordinate {
  lat: number;
  lon: number;
}

export function combineNavigationCameraPaths(
  ...paths: ReadonlyArray<readonly NavigationCameraCoordinate[] | undefined>
): NavigationCameraCoordinate[] {
  const combined: NavigationCameraCoordinate[] = [];
  for (const path of paths) {
    if (!path) continue;
    for (const coordinate of path) {
      const previous = combined[combined.length - 1];
      if (
        previous
        && Math.abs(previous.lat - coordinate.lat) < 1e-7
        && Math.abs(previous.lon - coordinate.lon) < 1e-7
      ) {
        continue;
      }
      combined.push(coordinate);
    }
  }
  return combined;
}

/** Nominal compact trip dock height, before the bottom safe-area padding. */
export const NAVIGATION_SUMMARY_BASE_HEIGHT = 104;

/** Preserve a similar visible ground span when the iPhone trip dock expands.
 * This is a bounded framing adjustment, not a route or location change.
 * It operates on actual measured occlusions, so it is independent of turn
 * distance and cannot pump the scale at every maneuver. */
export function navigationCameraZoomForDock({ zoom, viewportHeight, topOcclusion, bottomOcclusion, collapsedDockHeight }: {
  zoom: number;
  viewportHeight: number;
  topOcclusion: number;
  bottomOcclusion: number;
  collapsedDockHeight: number;
}): number {
  if (![zoom, viewportHeight, topOcclusion, bottomOcclusion, collapsedDockHeight].every(Number.isFinite)
    || viewportHeight <= 0 || bottomOcclusion <= collapsedDockHeight) return zoom;
  const top = Math.max(0, topOcclusion);
  const collapsedClear = viewportHeight - top - Math.max(0, collapsedDockHeight);
  const minimumClear = viewportHeight * 0.2;
  if (collapsedClear <= minimumClear) return zoom;
  const clear = Math.max(minimumClear, viewportHeight - top - bottomOcclusion);
  // Limit the adjustment to less than one zoom step even on small screens.
  const reduction = Math.min(0.9, Math.max(0, Math.log2(collapsedClear / clear)));
  return zoom - reduction;
}
