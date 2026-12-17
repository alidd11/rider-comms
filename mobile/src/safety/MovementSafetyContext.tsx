import * as React from 'react';
import { AppState, Linking } from 'react-native';
import * as Location from 'expo-location';
import {
  MovementStateTracker,
  type MovementState,
} from '@rider-comms/shared';
import { toMovementFix } from './movementAdapter';

type MovementSafetyValue = {
  movementState: MovementState;
  canReportWhileStopped: () => boolean;
  locationAccess: 'checking' | 'promptable' | 'granted' | 'blocked' | 'services_disabled' | 'unavailable';
  trackingError: string | null;
  refreshTracking: () => Promise<void>;
  setNearbyMotionTracking: (enabled: boolean) => void;
  requestLocationAccess: () => Promise<void>;
  openLocationSettings: () => Promise<void>;
};

const MovementSafetyContext = React.createContext<MovementSafetyValue>({
  movementState: 'unknown',
  canReportWhileStopped: () => false,
  locationAccess: 'checking',
  trackingError: null,
  refreshTracking: async () => {},
  setNearbyMotionTracking: () => {},
  requestLocationAccess: async () => {},
  openLocationSettings: async () => {},
});


export function MovementSafetyProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [tracker] = React.useState(() => new MovementStateTracker());
  const [nearbyMotionTracking, setNearbyMotionTracking] = React.useState(false);
  const [movementState, setMovementState] = React.useState<MovementState>('unknown');
  const [locationAccess, setLocationAccess] = React.useState<MovementSafetyValue['locationAccess']>('checking');
  const [trackingError, setTrackingError] = React.useState<string | null>(null);
  const startRef = React.useRef<() => Promise<void>>(async () => {});
  const requestRef = React.useRef<() => Promise<void>>(async () => {});

  React.useEffect(() => {
    let mounted = true;
    // AppState can be unknown until React Native reads the launch state.
    let foreground = AppState.currentState == null || AppState.currentState === 'active';
    let generation = 0;
    let subscription: Location.LocationSubscription | null = null;

    const stop = () => {
      generation += 1;
      subscription?.remove();
      subscription = null;
    };

    const start = async () => {
      if (!mounted || !foreground) return;
      stop();
      setMovementState(tracker.markUnavailable());
      const requestGeneration = generation;
      const isCurrent = () => mounted && foreground && requestGeneration === generation;
      try {
        const servicesEnabled = await Location.hasServicesEnabledAsync();
        if (!isCurrent()) return;
        if (!servicesEnabled) {
          setLocationAccess('services_disabled');
          setTrackingError('Location Services are turned off.');
          setMovementState(tracker.markUnavailable());
          return;
        }
        const permission = await Location.getForegroundPermissionsAsync();
        if (!isCurrent()) return;
        if (!permission.granted) {
          setLocationAccess(permission.canAskAgain ? 'promptable' : 'blocked');
          setTrackingError(null);
          setMovementState(tracker.markUnavailable());
          return;
        }
        setLocationAccess('granted');
        setTrackingError(null);
        // Permission checks are useful to the map; the separate motion watch
        // is only needed for Android’s active Nearby reporting guard.
        if (!nearbyMotionTracking) return;
        const nextSubscription = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.High,
            timeInterval: 1_000,
            distanceInterval: 0,
          },
          (position) => {
            if (!isCurrent()) return;
            tracker.addFix(toMovementFix(position));
            setMovementState(tracker.stateAt(Date.now()));
          }
        );
        if (isCurrent()) subscription = nextSubscription;
        else nextSubscription.remove();
      } catch {
        if (!isCurrent()) return;
        setLocationAccess('unavailable');
        setTrackingError('Location tracking couldn’t start. Try again or check device settings.');
        setMovementState(tracker.markUnavailable());
      }
    };
    startRef.current = start;
    requestRef.current = async () => {
      if (!mounted || !foreground) return;
      try {
        const permission = await Location.requestForegroundPermissionsAsync();
        if (!mounted || !foreground) return;
        if (!permission.granted) {
          setLocationAccess(permission.canAskAgain ? 'promptable' : 'blocked');
          setTrackingError(permission.canAskAgain ? 'Location access wasn’t granted.' : 'Location access is blocked in device settings.');
          setMovementState(tracker.markUnavailable());
          return;
        }
        await start();
      } catch {
        if (!mounted || !foreground) return;
        setLocationAccess('unavailable');
        setTrackingError('Location permission couldn’t be requested.');
        setMovementState(tracker.markUnavailable());
      }
    };

    setMovementState(tracker.markUnavailable());
    void start();
    const staleTimer = nearbyMotionTracking ? setInterval(() => {
      if (mounted) setMovementState(tracker.stateAt(Date.now()));
    }, 2_000) : null;
    const appStateSubscription = AppState.addEventListener('change', (state) => {
      foreground = state === 'active';
      if (foreground) void start();
      else {
        stop();
        setMovementState(tracker.markUnavailable());
      }
    });

    return () => {
      mounted = false;
      tracker.markUnavailable();
      stop();
      if (staleTimer !== null) clearInterval(staleTimer);
      appStateSubscription.remove();
    };
  }, [nearbyMotionTracking, tracker]);

  const refreshTracking = React.useCallback(() => startRef.current(), []);
  const requestLocationAccess = React.useCallback(() => requestRef.current(), []);
  const openLocationSettings = React.useCallback(() => Linking.openSettings(), []);
  const canReportWhileStopped = React.useCallback(
    () => tracker.stateAt(Date.now()) === 'stationary',
    [tracker]
  );
  const value = React.useMemo(() => ({
    movementState,
    canReportWhileStopped,
    locationAccess,
    trackingError,
    refreshTracking,
    setNearbyMotionTracking,
    requestLocationAccess,
    openLocationSettings,
  }), [locationAccess, movementState, canReportWhileStopped, trackingError, refreshTracking, requestLocationAccess, openLocationSettings]);

  return (
    <MovementSafetyContext.Provider value={value}>
      {children}
    </MovementSafetyContext.Provider>
  );
}

export function useMovementSafety(): MovementSafetyValue {
  return React.useContext(MovementSafetyContext);
}
