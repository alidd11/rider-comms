import * as React from 'react';
import { AppState, Linking, Platform } from 'react-native';
import * as Location from 'expo-location';
import {
  MovementStateTracker,
  isLockedForSafety,
  type MovementState,
} from '@rider-comms/shared';
import { toMovementFix } from './movementAdapter';
import { useSettings } from '../settings/SettingsContext';

type MovementSafetyValue = {
  movementState: MovementState;
  lockedForSafety: boolean;
  locationAccess: 'checking' | 'promptable' | 'granted' | 'blocked' | 'services_disabled' | 'unavailable';
  trackingError: string | null;
  refreshTracking: () => Promise<void>;
  requestLocationAccess: () => Promise<void>;
  openLocationSettings: () => Promise<void>;
};

const MovementSafetyContext = React.createContext<MovementSafetyValue>({
  movementState: 'unknown',
  lockedForSafety: false,
  locationAccess: 'checking',
  trackingError: null,
  refreshTracking: async () => {},
  requestLocationAccess: async () => {},
  openLocationSettings: async () => {},
});

const MovementSpeedContext = React.createContext<number | null>(null);
type MovementPace = 'unknown' | 'stopped' | 'above-stop-speed';
const MovementPaceContext = React.createContext<MovementPace>('unknown');

export function MovementSafetyProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { rideSafeEnabled, rideSafeLoaded } = useSettings();
  const safetyApplies = Platform.OS !== 'ios';
  const trackMovement = !safetyApplies || rideSafeEnabled;
  const movementReady = !safetyApplies || rideSafeLoaded;
  const [tracker] = React.useState(() => new MovementStateTracker());
  const [movementState, setMovementState] = React.useState<MovementState>('unknown');
  const [speedMps, setSpeedMps] = React.useState<number | null>(null);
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
        if (!trackMovement) {
          setMovementState(tracker.markUnavailable());
          return;
        }
        const nextSubscription = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.Balanced,
            timeInterval: 1_000,
            distanceInterval: 0,
          },
          (position) => {
            if (!isCurrent()) return;
            const next = tracker.addFix(toMovementFix(position));
            const speed = position.coords.speed;
            setSpeedMps(typeof speed === 'number' && Number.isFinite(speed) && speed >= 0 ? speed : null);
            setMovementState(next);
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

    if (!movementReady) {
      setLocationAccess('checking');
      setTrackingError(null);
      setMovementState(tracker.markUnavailable());
      return () => {
        mounted = false;
        stop();
      };
    }

    void start();
    const staleTimer = setInterval(() => {
      if (mounted) setMovementState(tracker.stateAt(Date.now()));
    }, 2_000);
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
      stop();
      clearInterval(staleTimer);
      appStateSubscription.remove();
    };
  }, [movementReady, trackMovement, tracker]);

  const refreshTracking = React.useCallback(() => startRef.current(), []);
  const requestLocationAccess = React.useCallback(() => requestRef.current(), []);
  const openLocationSettings = React.useCallback(() => Linking.openSettings(), []);
  const value = React.useMemo(() => ({
    movementState,
    lockedForSafety: safetyApplies && rideSafeEnabled && isLockedForSafety(movementState),
    locationAccess,
    trackingError,
    refreshTracking,
    requestLocationAccess,
    openLocationSettings,
  }), [locationAccess, movementState, rideSafeEnabled, safetyApplies, trackingError, refreshTracking, requestLocationAccess, openLocationSettings]);

  const usableSpeed = movementState === 'unknown' ? null : speedMps;
  // The map needs to know when its 0.5 m/s safety gate changes, not each GPS number.
  const pace = usableSpeed === null ? 'unknown' : usableSpeed > 0.5 ? 'above-stop-speed' : 'stopped';
  return (
    <MovementSafetyContext.Provider value={value}>
      <MovementPaceContext.Provider value={pace}>
        <MovementSpeedContext.Provider value={usableSpeed}>
          {children}
        </MovementSpeedContext.Provider>
      </MovementPaceContext.Provider>
    </MovementSafetyContext.Provider>
  );
}

export function useMovementSafety(): MovementSafetyValue {
  return React.useContext(MovementSafetyContext);
}

/** Latest GPS speed in metres per second, or null without a usable fix. */
export function useMovementSpeed(): number | null {
  return React.useContext(MovementSpeedContext);
}

export function useMovementPace(): MovementPace {
  return React.useContext(MovementPaceContext);
}
