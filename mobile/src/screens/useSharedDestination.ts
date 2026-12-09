import * as React from 'react';
import { navigationTargetFromValues, type NavigationTarget } from '../navigationLinks';

type SharedDestinationParams = { lat?: number; lon?: number; label?: string; at?: number };

/** Treat a shared pin as a one-time selection, not as permanent Map tab state. */
export function useSharedDestination(
  { lat, lon, label, at }: SharedDestinationParams,
  blocked: boolean,
  clearParams: () => void,
  open: (target: NavigationTarget) => void,
): void {
  const pending = React.useRef<NavigationTarget | null>(null);
  React.useEffect(() => {
    if (lat === undefined && lon === undefined && label === undefined) return;
    const target = navigationTargetFromValues(lat, lon, label);
    if (target) pending.current = target;
    clearParams();
  }, [lat, lon, label, at, clearParams]);
  React.useEffect(() => {
    if (blocked || !pending.current) return;
    const target = pending.current;
    pending.current = null;
    open(target);
  }, [blocked, open, lat, lon, label, at]);
}
