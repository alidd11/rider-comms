import * as React from 'react';
import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import { Alert, AppState } from 'react-native';
import { useAuth } from '../auth/AuthContext';
import { isRideBatteryLow, recordNavigationTripFix, rideSummary, startNavigationTrip } from '@rider-comms/shared';
import type { NavigationTrip, RegroupPoint } from '@rider-comms/shared';
import { useSettings } from '../settings/SettingsContext';
import { recordRideHistory } from './rideHistory';
import { ApiError, type RideMemberLocation } from '../api/client';

export const RIDE_LOCATION_REFRESH_MS = 10_000;
// Membership changes are handled immediately by explicit actions. The
// background reconciliation only needs to catch host removals/ends, so keep
// it aligned with the location cadence instead of polling twice as often.
export const RIDE_ROSTER_REFRESH_MS = 10_000;
// Three failed ticks (~30 s), matching the web app's notice.
const RIDE_UNREACHABLE_TICKS = 3;

/** Sent with each ride position so the group hears when this phone is
 * about to die (shared isRideBatteryLow). Unknown counts as fine. */
async function rideBatteryLow(): Promise<boolean> {
  try {
    const { batteryLevel, batteryState } = await Battery.getPowerStateAsync();
    return isRideBatteryLow(batteryLevel, batteryState === Battery.BatteryState.CHARGING || batteryState === Battery.BatteryState.FULL);
  } catch {
    return false;
  }
}
const RIDE_RESTORE_RETRY_MS = 10_000;

export interface ActiveRide {
  rideId: string;
  code?: string;
  isHost: boolean;
  shareRideLocation?: boolean;
  /** Client-only guest opt-in. Never restored from saved membership. */
  guestVoiceEnabled?: boolean;
  /** Where the host has asked the group to meet up. */
  regroup?: RegroupPoint | null;
  /** When the ride started, from the server. */
  createdAt?: number;
}

interface Value {
  activeRide: ActiveRide | null;
  startRide: (ride: ActiveRide, shareRideLocation?: boolean) => Promise<void>;
  leaveRide: () => Promise<boolean>;
  enableGuestRideVoice: (rideId: string) => void;
  roster: string[];
  removeRider: (id: string) => Promise<void>;
  rideLocations: RideMemberLocation[];
  /** True after several location ticks in a row failed to reach the backend,
   * so group positions on the map are going out of date. */
  rideLocationsUnreachable: boolean;
  shareRideLocation: boolean;
  setRideLocationSharing: (enabled: boolean) => Promise<boolean>;
  /** Host only: sets (or with null clears) the group's regroup point. */
  setRegroupPoint: (point: { lat: number; lon: number; label: string } | null) => Promise<boolean>;
}

function sameOrderedRows<T>(a: readonly T[], b: readonly T[], equals: (x: T, y: T) => boolean): boolean {
  return a.length === b.length && a.every((value, index) => equals(value, b[index]!));
}

function sameRegroup(a: ActiveRide['regroup'], b: ActiveRide['regroup']): boolean {
  return a === b || (a != null && b != null
    && a.lat === b.lat && a.lon === b.lon && a.label === b.label && a.setAt === b.setAt);
}

function sameLocation(a: RideMemberLocation, b: RideMemberLocation): boolean {
  return a.riderId === b.riderId && a.lat === b.lat && a.lon === b.lon
    && a.updatedAt === b.updatedAt && a.batteryLow === b.batteryLow;
}

const RideContext = React.createContext<Value | null>(null);

export function RideProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { client, riderId } = useAuth();
  const { unitSystem } = useSettings();
  const [activeRide, setActiveRide] = React.useState<ActiveRide | null>(null);
  const [roster, setRoster] = React.useState<string[]>([]);
  const [rideLocations, setRideLocations] = React.useState<RideMemberLocation[]>([]);
  const [rideLocationsUnreachable, setRideLocationsUnreachable] = React.useState(false);
  const localRideChange = React.useRef(0);
  const pendingLeave = React.useRef<{ rideId: string; result: Promise<boolean> } | null>(null);
  const activeRideId = React.useRef<string | null>(null);
  activeRideId.current = activeRide?.rideId ?? null;
  // What the end-of-ride summary needs: when it started, the most riders
  // at once, and how far this rider went while sharing their position.
  const rideStats = React.useRef<{ rideId: string | null; startedAt: number; riders: number; trip: NavigationTrip | null }>({ rideId: null, startedAt: 0, riders: 1, trip: null });
  if (activeRide && rideStats.current.rideId !== activeRide.rideId) {
    rideStats.current = { rideId: activeRide.rideId, startedAt: Date.now(), riders: 1, trip: null };
  }
  if (activeRide?.createdAt) rideStats.current.startedAt = activeRide.createdAt;
  const showRideSummary = React.useCallback((title: string) => {
    const stats = rideStats.current;
    if (!stats.rideId) return;
    const durationMs = Date.now() - stats.startedAt;
    const distanceMeters = stats.trip?.distanceMeters ?? null;
    Alert.alert(title, rideSummary(durationMs, stats.riders, distanceMeters, unitSystem === 'km' ? 'km' : 'mi'));
    // Kept for "Recent rides" on the Ride screen.
    if (riderId) void recordRideHistory(riderId, { endedAt: Date.now(), durationMs, riders: stats.riders, distanceMeters });
    rideStats.current = { rideId: null, startedAt: 0, riders: 1, trip: null };
  }, [riderId, unitSystem]);
  rideStats.current.riders = Math.max(rideStats.current.riders, roster.length);

  React.useEffect(() => {
    let cancelled = false;
    let restoreInFlight = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    // The database owns membership and consent. Reconcile when a session
    // opens or the app returns to the foreground. A successful "no ride"
    // response is authoritative and does not need a 10-second idle poll;
    // only a transient failure schedules a retry.
    setActiveRide(null);
    setRoster([]);
    setRideLocations([]);

    const scheduleRetry = () => {
      if (cancelled || retryTimer) return;
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        if (!cancelled && !activeRideId.current && AppState.currentState === 'active') void restore();
      }, RIDE_RESTORE_RETRY_MS);
    };

    const restore = async () => {
      if (cancelled || restoreInFlight) return;
      restoreInFlight = true;
      const change = localRideChange.current;
      try {
        const { ride } = await client.getCurrentRide();
        if (cancelled || change !== localRideChange.current) return;
        setActiveRide(ride ? {
          rideId: ride.rideId,
          code: ride.code || undefined,
          isHost: ride.createdBy === riderId,
          shareRideLocation: ride.shareRideLocation === true,
          regroup: ride.regroup ?? null,
          ...(ride.createdAt ? { createdAt: ride.createdAt } : {}),
        } : null);
        setRoster(ride?.memberIds ?? []);
        if (!ride?.shareRideLocation) setRideLocations([]);
      } catch {
        // Do not resume a cached ride or its private location sharing from
        // an unverified membership. Retry only after a genuine failure.
        scheduleRetry();
      } finally {
        restoreInFlight = false;
      }
    };

    void restore();
    const listener = AppState.addEventListener('change', (status) => {
      if (status !== 'active' || activeRideId.current) return;
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = undefined;
      }
      void restore();
    });
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      listener.remove();
    };
  }, [client, riderId]);

  const setSharingForRide = React.useCallback(async (rideId: string, enabled: boolean): Promise<boolean> => {
    if (enabled) {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) return false;
    }
    try {
      await client.setRideLocationSharing(rideId, enabled);
      localRideChange.current += 1;
      setActiveRide((current) => current?.rideId === rideId ? { ...current, shareRideLocation: enabled } : current);
      if (!enabled) setRideLocations([]);
      return true;
    } catch {
      return false;
    }
  }, [client]);

  const startRide = React.useCallback(async (ride: ActiveRide, shareRideLocation = false) => {
    localRideChange.current += 1;
    const initial: ActiveRide = { ...ride, shareRideLocation: false };
    delete initial.guestVoiceEnabled;
    setActiveRide(initial);
    setRoster([riderId]);
    setRideLocations([]);
    if (shareRideLocation) await setSharingForRide(ride.rideId, true);
  }, [riderId, setSharingForRide]);

  const enableGuestRideVoice = React.useCallback((rideId: string) => {
    setActiveRide((current) => current?.rideId === rideId && !current.guestVoiceEnabled
      ? { ...current, guestVoiceEnabled: true }
      : current);
  }, []);

  const setRideLocationSharing = React.useCallback(async (enabled: boolean) => {
    if (!activeRide) return false;
    return setSharingForRide(activeRide.rideId, enabled);
  }, [activeRide, setSharingForRide]);

  const setRegroupPoint = React.useCallback(async (point: { lat: number; lon: number; label: string } | null) => {
    const ride = activeRide;
    if (!ride?.isHost) return false;
    try {
      const { regroup } = point
        ? await client.setRideRegroup(ride.rideId, point)
        : await client.clearRideRegroup(ride.rideId);
      setActiveRide((current) => current?.rideId === ride.rideId ? { ...current, regroup } : current);
      return true;
    } catch {
      return false;
    }
  }, [activeRide, client]);

  const leaveRide = React.useCallback(async () => {
    const ride = activeRide;
    if (!ride) return false;
    if (pendingLeave.current?.rideId === ride.rideId) return pendingLeave.current.result;

    const result = (async () => {
      try {
        if (ride.isHost) await client.endRide(ride.rideId);
        else await client.leaveRide(ride.rideId);
        if (activeRideId.current === ride.rideId) {
          showRideSummary('Ride over');
          localRideChange.current += 1;
          setActiveRide(null);
          setRoster([]);
          setRideLocations([]);
        }
        return true;
      } catch {
        // Keep server-authoritative local state and tell the UI to offer retry.
        return false;
      }
    })();
    pendingLeave.current = { rideId: ride.rideId, result };
    try {
      return await result;
    } finally {
      if (pendingLeave.current?.result === result) pendingLeave.current = null;
    }
  }, [activeRide, client, showRideSummary]);

  const removeRider = React.useCallback(async (id: string) => {
    if (!activeRide?.isHost || id === riderId) return;
    const { rideId } = activeRide;
    try {
      const updated = await client.removeRideMember(rideId, id);
      if (activeRideId.current !== rideId) return;
      setRoster(updated.memberIds);
      setRideLocations((current) => current.filter((location) => location.riderId !== id));
    } catch {
      // Preserve the server-authoritative roster on failure.
    }
  }, [activeRide, client, riderId]);

  React.useEffect(() => {
    if (!activeRide) return;
    let cancelled = false;
    let requestSequence = 0;
    let lastApplied = 0;
    const refresh = async () => {
      if (cancelled || AppState.currentState !== 'active') return;
      const change = localRideChange.current;
      const request = ++requestSequence;
      try {
        const ride = await client.getRide(activeRide.rideId);
        // A slow response must not undo a newer roster or re-enable sharing
        // after it has been switched off. A confirmed end is still handled below.
        if (!cancelled && change === localRideChange.current && request > lastApplied) {
          lastApplied = request;
          setRoster((current) => sameOrderedRows(current, ride.memberIds, (a, b) => a === b) ? current : ride.memberIds);
          setActiveRide((current) => {
            if (current?.rideId !== ride.rideId) return current;
            const next = {
              ...current, isHost: ride.createdBy === riderId,
              shareRideLocation: ride.shareRideLocation === true,
              code: ride.code || undefined,
              regroup: ride.regroup ?? null,
              ...(ride.createdAt ? { createdAt: ride.createdAt } : {}),
            };
            if (current.isHost === next.isHost && current.shareRideLocation === next.shareRideLocation
              && current.code === next.code && sameRegroup(current.regroup, next.regroup)
              && current.createdAt === next.createdAt) return current;
            return next;
          });
        }
      } catch (error) {
        if (!cancelled && change === localRideChange.current && activeRideId.current === activeRide.rideId
            && error instanceof ApiError && (error.status === 403 || error.status === 404)) {
          // A foreground refresh and the periodic roster check can overlap.
          // A confirmed end invalidates older replies for this membership.
          localRideChange.current += 1;
          showRideSummary('Your ride has ended');
          setActiveRide(null);
          setRoster([]);
          setRideLocations([]);
        }
        // Transient refresh failures leave the last authoritative state intact
        // and are retried on the next poll.
      }
    };
    void refresh();
    const timer = setInterval(refresh, RIDE_ROSTER_REFRESH_MS);
    const appStateSubscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') void refresh();
    });
    return () => {
      cancelled = true;
      clearInterval(timer);
      appStateSubscription.remove();
    };
    // Keyed on the ride id, not the ride object: each poll replaces the
    // object, and depending on it would restart this polling loop every time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRide?.rideId, client, riderId]);

  React.useEffect(() => {
    setRideLocationsUnreachable(false);
    if (!activeRide?.shareRideLocation) {
      setRideLocations([]);
      return;
    }
    let cancelled = false;
    let unreachableTicks = 0;
    // On a weak signal one update can take longer than the interval. Skip a
    // tick while the last one is still out, so updates don't pile up on a
    // slow link and an older reply can't overwrite a newer one.
    let tickInFlight = false;

    const tick = async () => {
      if (cancelled || tickInFlight || AppState.currentState !== 'active') return;
      tickInFlight = true;
      try {
        const permission = await Location.getForegroundPermissionsAsync();
        if (!permission.granted || cancelled) return;
        const fix = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        if (cancelled) return;
        const batteryLow = await rideBatteryLow();
        // A foreground reading can finish after sharing stops, the ride
        // changes, or the app backgrounds. Recheck before sending the update.
        if (cancelled || activeRideId.current !== activeRide.rideId || AppState.currentState !== 'active') return;
        if (rideStats.current.rideId === activeRide.rideId) {
          const fixPoint = { lat: fix.coords.latitude, lon: fix.coords.longitude, accuracyMeters: fix.coords.accuracy };
          rideStats.current.trip = recordNavigationTripFix(rideStats.current.trip ?? startNavigationTrip(Date.now()), fixPoint);
        }
        let locations: RideMemberLocation[];
        try {
          ({ locations } = await client.updateRideLocation(
            activeRide.rideId,
            fix.coords.latitude,
            fix.coords.longitude,
            batteryLow,
          ));
        } catch (error) {
          // A network failure, timeout or 5xx means the backend is
          // unreachable; a 4xx is a real answer and doesn't count.
          if (!(error instanceof ApiError) || error.status >= 500) {
            unreachableTicks += 1;
            if (!cancelled && unreachableTicks >= RIDE_UNREACHABLE_TICKS) setRideLocationsUnreachable(true);
          }
          throw error;
        }
        unreachableTicks = 0;
        if (!cancelled) {
          setRideLocations((current) => sameOrderedRows(current, locations, sameLocation) ? current : locations);
          setRideLocationsUnreachable(false);
        }
      } catch {
        // A missed foreground tick is retried. The backend keeps a member's
        // last position for 10 minutes (shown as "last seen"), and only while
        // they are still sharing.
      } finally {
        tickInFlight = false;
      }
    };

    void tick();
    const timer = setInterval(tick, RIDE_LOCATION_REFRESH_MS);
    const appStateSubscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') void tick();
    });
    return () => {
      cancelled = true;
      clearInterval(timer);
      appStateSubscription.remove();
    };
  }, [activeRide?.rideId, activeRide?.shareRideLocation, client]);

  const value = React.useMemo(() => ({
    activeRide,
    startRide,
    leaveRide,
    enableGuestRideVoice,
    roster,
    removeRider,
    rideLocations,
    rideLocationsUnreachable,
    shareRideLocation: activeRide?.shareRideLocation === true,
    setRideLocationSharing,
    setRegroupPoint,
  }), [activeRide, startRide, leaveRide, enableGuestRideVoice, roster, removeRider, rideLocations, rideLocationsUnreachable, setRideLocationSharing, setRegroupPoint]);

  return <RideContext.Provider value={value}>{children}</RideContext.Provider>;
}

export function useRide(): Value {
  const value = React.useContext(RideContext);
  if (!value) throw new Error('useRide() must be called within RideProvider');
  return value;
}
