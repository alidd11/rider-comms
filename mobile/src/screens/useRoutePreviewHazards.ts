import { useEffect, useMemo, useState } from 'react';
import type { HazardReport } from '@rider-comms/shared';
import type { RouteCoordinate } from '../api/directions';
import { simplifyRoutePath } from '../navigationRoadEvents';

type Route = { coordinates: readonly RouteCoordinate[] };
type HazardClient = { getHazardsAlongRoute(path: readonly RouteCoordinate[]): Promise<{ hazards: HazardReport[] }> };

const EMPTY: readonly HazardReport[] = [];

export function useRoutePreviewHazards(client: HazardClient, routes: readonly Route[] | undefined): readonly HazardReport[] {
  const request = useMemo(() => ({ client, routes }), [client, routes]);
  const [result, setResult] = useState<{ request: typeof request; hazards: readonly HazardReport[] }>();

  useEffect(() => {
    let current = true;
    for (const route of request.routes ?? []) {
      void (async () => {
        try {
          const { hazards } = await request.client.getHazardsAlongRoute(simplifyRoutePath(route.coordinates));
          if (current && hazards.length > 0) {
            setResult((previous) => ({
              request,
              hazards: previous?.request === request ? [...previous.hazards, ...hazards] : hazards,
            }));
          }
        } catch {
          // The other ways and reports around the rider remain available.
        }
      })();
    }
    return () => { current = false; };
  }, [request]);

  return result?.request === request ? result.hazards : EMPTY;
}
