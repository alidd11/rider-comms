import * as React from 'react';
import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import { Alert, AppState, Platform } from 'react-native';
import { useAuth } from '../auth/AuthContext';
import { RIDE_DROPPED_ALERT_MS, isRideBatteryLow, recordNavigationTripFix, rideSummary, startNavigationTrip } from '@rider-comms/shared';
import type { NavigationTrip, RegroupPoint, SharedRideRoute } from '@rider-comms/shared';
import { useSettings } from '../settings/SettingsContext';
import { recordRideHistory, useRideHistorySync } from './rideHistory';
import { ApiError, type RideMemberLocation } from '../api/client';

export const RIDE_LOCATION_REFRESH_MS = 10_000;
const IOS_FIX_WAIT_MS = RIDE_LOCATION_REFRESH_MS / 2;
// Keep cached markers within the server's last-seen window during an outage.
const RIDE_LOCATION_LAST_SEEN_MS = 10 * 60_000;
// Membership changes are handled immediately by explicit actions. The
// background reconciliation only needs to catch host removals/ends, so keep
// it aligned with the location cadence instead of polling twice as often.
export const RIDE_ROSTER_REFRESH_MS = 10_000;
// Show the connection notice after three failed ticks (~30 s).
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
  sharedRoute?: SharedRideRoute | null;
  /** When the ride started, from the server. */
  createdAt?: number;
}

interface Value {
  activeRide: ActiveRide | null;
  startRide: (ride: ActiveRide, shareRideLocation?: boolean) => Promise<boolean>;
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
  setSharedRideRoute: (route: Omit<SharedRideRoute, 'setAt'> | null) => Promise<boolean>;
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
  useRideHistorySync(riderId, client);
  const { unitSystem } = useSettings();
  const [activeRide, setActiveRide] = React.useState<ActiveRide | null>(null);
  const [roster, setRoster] = React.useState<string[]>([]);
  const [rideLocations, setRideLocations] = React.useState<RideMemberLocation[]>([]);
  const [rideLocationsUnreachable, setRideLocationsUnreachable] = React.useState(false);
  const localRideChange = React.useRef(0);
  const membershipRevision = React.useRef(0);
  const membership = membershipRevision.current;
  const pendingLeave = React.useRef<{ rideId: string; membership: number; result: Promise<boolean> } | null>(null);
  const activeRideId = React.useRef<string | null>(null);
  const account = React.useMemo(() => ({ client, riderId }), [client, riderId]);
  const currentAccount = React.useRef<typeof account | null>(account);
  React.useLayoutEffect(() => {
    currentAccount.current = account;
    return () => { currentAccount.current = null; };
  }, [account]);
  const suspendedLocation = React.useRef<{ account: typeof account; rideId: string; membership: number } | null>(null);
  const locationGeneration = React.useRef(0);
  const locationSnapshotRevision = React.useRef(0);
  const shareLocation = activeRide?.shareRideLocation === true;
  const shareLocationRef = React.useRef(shareLocation);
  React.useLayoutEffect(() => { shareLocationRef.current = shareLocation; }, [shareLocation]);
  const pendingSharing = React.useRef<{ account: typeof account; rideId: string; membership: number } | null>(null);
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
    membershipRevision.current += 1;
    activeRideId.current = null;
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
        membershipRevision.current += 1;
        activeRideId.current = ride?.rideId ?? null;
        setActiveRide(ride ? {
          rideId: ride.rideId,
          code: ride.code || undefined,
          isHost: ride.createdBy === riderId,
          shareRideLocation: ride.shareRideLocation === true,
          regroup: ride.regroup ?? null,
          sharedRoute: ride.sharedRoute ?? null,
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

  const setSharingForRide = React.useCallback(async (rideId: string, enabled: boolean, expectedMembership: number): Promise<boolean> => {
    const onRide = () => currentAccount.current === account && activeRideId.current === rideId
      && membershipRevision.current === expectedMembership
      && !(pendingLeave.current?.rideId === rideId && pendingLeave.current.membership === expectedMembership);
    if (!onRide() || (pendingSharing.current?.account === account && pendingSharing.current.rideId === rideId
        && pendingSharing.current.membership === expectedMembership)) return false;
    const intent = { account, rideId, membership: expectedMembership };
    pendingSharing.current = intent;
    if (!enabled && Platform.OS === 'ios') {
      suspendedLocation.current = intent;
      locationGeneration.current += 1;
      setRideLocations([]);
    }
    const generation = locationGeneration.current;
    const current = () => onRide() && generation === locationGeneration.current;
    try {
      if (enabled && !(await Location.requestForegroundPermissionsAsync()).granted) return false;
      if (!current()) return false;
      await client.setRideLocationSharing(rideId, enabled);
      if (!current()) return false;
      if (enabled && suspendedLocation.current?.account === account && suspendedLocation.current.rideId === rideId
          && suspendedLocation.current.membership === expectedMembership) {
        suspendedLocation.current = null;
      }
      localRideChange.current += 1;
      setActiveRide((ride) => ride?.rideId === rideId ? { ...ride, shareRideLocation: enabled } : ride);
      if (!enabled) setRideLocations([]);
      return true;
    } catch {
      return false;
    } finally {
      if (pendingSharing.current === intent) pendingSharing.current = null;
    }
  }, [account, client]);

  const startRide = React.useCallback(async (ride: ActiveRide, shareRideLocation = false) => {
    if (currentAccount.current !== account) return false;
    localRideChange.current += 1;
    membershipRevision.current += 1;
    locationGeneration.current += 1;
    suspendedLocation.current = null;
    activeRideId.current = ride.rideId;
    const initial: ActiveRide = { ...ride, shareRideLocation: false };
    delete initial.guestVoiceEnabled;
    setActiveRide(initial);
    setRoster([riderId]);
    setRideLocations([]);
    return !shareRideLocation || setSharingForRide(ride.rideId, true, membershipRevision.current);
  }, [account, riderId, setSharingForRide]);

  const enableGuestRideVoice = React.useCallback((rideId: string) => {
    setActiveRide((current) => current?.rideId === rideId && !current.guestVoiceEnabled
      ? { ...current, guestVoiceEnabled: true }
      : current);
  }, []);

  const setRideLocationSharing = React.useCallback(async (enabled: boolean) => {
    if (!activeRide) return false;
    return setSharingForRide(activeRide.rideId, enabled, membership);
  }, [activeRide, membership, setSharingForRide]);

  const regroupWrite = React.useRef<{ account: typeof account; rideId: string; membership: number } | null>(null);
  const setRegroupPoint = React.useCallback(async (point: { lat: number; lon: number; label: string } | null) => {
    const ride = activeRide;
    if (!ride?.isHost) return false;
    const current = () => currentAccount.current === account && activeRideId.current === ride.rideId
      && membershipRevision.current === membership
      && !(pendingLeave.current?.rideId === ride.rideId && pendingLeave.current.membership === membership);
    if (!current()) return false;
    if (regroupWrite.current?.account === account && regroupWrite.current.rideId === ride.rideId
        && regroupWrite.current.membership === membership) return false;
    const operation = { account, rideId: ride.rideId, membership };
    regroupWrite.current = operation;
    try {
      const { regroup } = point
        ? await client.setRideRegroup(ride.rideId, point)
        : await client.clearRideRegroup(ride.rideId);
      if (!current()) return false;
      localRideChange.current += 1;
      setActiveRide((current) => current?.rideId === ride.rideId ? { ...current, regroup } : current);
      return true;
    } catch {
      return false;
    } finally {
      if (regroupWrite.current === operation) regroupWrite.current = null;
    }
  }, [account, activeRide, client, membership]);

  const routeWrite = React.useRef<{ account: typeof account; rideId: string; membership: number } | null>(null);
  const setSharedRideRoute = React.useCallback(async (route: Omit<SharedRideRoute, 'setAt'> | null) => {
    const rideId = activeRide?.rideId;
    const current = () => currentAccount.current === account && activeRideId.current === rideId
      && membershipRevision.current === membership && !(pendingLeave.current?.rideId === rideId && pendingLeave.current.membership === membershipRevision.current);
    if (!rideId || !activeRide.isHost || !current()) return false;
    if (routeWrite.current?.account === account && routeWrite.current.rideId === rideId
        && routeWrite.current.membership === membership) return false;
    const operation = { account, rideId, membership };
    routeWrite.current = operation;
    try {
      const { sharedRoute } = await client.setSharedRideRoute(rideId, route);
      if (!current()) return false;
      localRideChange.current += 1;
      setActiveRide((ride) => ride?.rideId === rideId ? { ...ride, sharedRoute } : ride);
      return true;
    } catch {
      return false;
    } finally {
      if (routeWrite.current === operation) routeWrite.current = null;
    }
  }, [account, activeRide, client, membership]);

  const leaveRide = React.useCallback(async () => {
    const ride = activeRide;
    if (!ride || currentAccount.current !== account || activeRideId.current !== ride.rideId
        || membershipRevision.current !== membership) return false;
    if (pendingLeave.current?.rideId === ride.rideId && pendingLeave.current.membership === membership) return pendingLeave.current.result;

    locationGeneration.current += 1;
    if (Platform.OS === 'ios') setRideLocations([]);
    const result = (async () => {
      try {
        if (ride.isHost) await client.endRide(ride.rideId);
        else await client.leaveRide(ride.rideId);
        if (currentAccount.current === account && activeRideId.current === ride.rideId
            && membershipRevision.current === membership) {
          membershipRevision.current += 1;
          activeRideId.current = null;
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
    pendingLeave.current = { rideId: ride.rideId, membership, result };
    try {
      return await result;
    } finally {
      if (pendingLeave.current?.result === result) pendingLeave.current = null;
    }
  }, [account, activeRide, client, membership, showRideSummary]);

  const removeRider = React.useCallback(async (id: string) => {
    if (!activeRide?.isHost || id === riderId) return;
    const { rideId } = activeRide;
    const current = () => currentAccount.current === account && activeRideId.current === rideId
      && membershipRevision.current === membership && !(pendingLeave.current?.rideId === rideId && pendingLeave.current.membership === membershipRevision.current);
    if (!current()) return;
    try {
      await client.removeRideMember(rideId, id);
      if (!current()) return;
      localRideChange.current += 1;
      locationSnapshotRevision.current += 1;
      // Concurrent removals may return full roster snapshots in reverse order.
      // Apply the confirmed removal only; the next fresh poll reconciles additions.
      setRoster((current) => current.filter((member) => member !== id));
      setRideLocations((current) => current.filter((location) => location.riderId !== id));
    } catch {
      // Preserve the server-authoritative roster on failure.
    }
  }, [account, activeRide, client, membership, riderId]);

  React.useEffect(() => {
    if (!activeRide) return;
    let cancelled = false;
    let requestSequence = 0;
    let lastApplied = 0;
    const refresh = async () => {
      if (cancelled || AppState.currentState !== 'active') return;
      const change = localRideChange.current;
      const generation = membershipRevision.current;
      const request = ++requestSequence;
      const current = () => !cancelled && currentAccount.current === account
        && activeRideId.current === activeRide.rideId
        && generation === membershipRevision.current
        && change === localRideChange.current && request > lastApplied;
      try {
        const ride = await client.getRide(activeRide.rideId);
        // A slow response must not undo a newer roster or re-enable sharing
        // after it has been switched off. A confirmed end is still handled below.
        if (current() && ride.rideId === activeRide.rideId) {
          lastApplied = request;
          setRoster((current) => sameOrderedRows(current, ride.memberIds, (a, b) => a === b) ? current : ride.memberIds);
          setActiveRide((current) => {
            if (current?.rideId !== ride.rideId) return current;
            const next = {
              ...current, isHost: ride.createdBy === riderId,
              shareRideLocation: ride.shareRideLocation === true,
              code: ride.code || undefined,
              regroup: ride.regroup ?? null,
              sharedRoute: ride.sharedRoute ?? null,
              ...(ride.createdAt ? { createdAt: ride.createdAt } : {}),
            };
            if (current.isHost === next.isHost && current.shareRideLocation === next.shareRideLocation
              && current.code === next.code && sameRegroup(current.regroup, next.regroup)
              && current.sharedRoute?.setAt === next.sharedRoute?.setAt && current.createdAt === next.createdAt) return current;
            return next;
          });
        }
      } catch (error) {
        if (current() && request === requestSequence && error instanceof ApiError && (error.status === 403 || error.status === 404)) {
          // Older denials cannot end a ride while a newer check is pending.
          // A confirmed end invalidates older replies for this membership.
          localRideChange.current += 1;
          membershipRevision.current += 1;
          activeRideId.current = null;
          locationGeneration.current += 1;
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
  }, [activeRide?.rideId, account, client, riderId]);

  const rideLocationId = activeRide?.rideId;
  const viewOnlySupported = Platform.OS === 'ios';
  const syncRideLocation = viewOnlySupported || shareLocation;
  React.useEffect(() => {
    setRideLocationsUnreachable(false);
    if (!rideLocationId || !syncRideLocation) {
      setRideLocations([]);
      return;
    }
    let cancelled = false;
    let foregroundRevision = 0;
    let unreachableTicks = 0;
    let tickInFlight = false;
    let lastSnapshot: { at: number; generation: number; foreground: number } | undefined;
    let pendingFix: {
      generation: number;
      foreground: number;
      result: Promise<Location.LocationObject | null>;
    } | undefined;

    function freshLocations(rows: RideMemberLocation[]): RideMemberLocation[] {
      const cutoff = Date.now() - RIDE_LOCATION_LAST_SEEN_MS;
      return rows.filter((row) => row.updatedAt >= cutoff);
    }

    const tick = async () => {
      const generation = locationGeneration.current;
      const snapshotRevision = locationSnapshotRevision.current;
      const foreground = foregroundRevision;
      const current = () => !cancelled && currentAccount.current === account
        && activeRideId.current === rideLocationId && !(pendingLeave.current?.rideId === rideLocationId && pendingLeave.current.membership === membershipRevision.current)
        && generation === locationGeneration.current && foreground === foregroundRevision
        && AppState.currentState === 'active';
      const canPublish = () => current() && shareLocationRef.current
        && !(suspendedLocation.current?.account === account && suspendedLocation.current.rideId === rideLocationId
          && suspendedLocation.current.membership === membershipRevision.current);
      if (tickInFlight || !current()) return;
      tickInFlight = true;
      if (viewOnlySupported) {
        setRideLocations((rows) => {
          const fresh = freshLocations(rows);
          return fresh.length === rows.length ? rows : fresh;
        });
      }

      const readFix = async () => {
        const permission = await Location.getForegroundPermissionsAsync();
        if (!permission.granted || !canPublish()) return null;
        return Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      };
      const chooseFix = async () => {
        if (!canPublish()) return null;
        if (!viewOnlySupported) return readFix();
        pendingFix ??= { generation, foreground, result: readFix().catch(() => null) };
        const request = pendingFix;
        let timer: ReturnType<typeof setTimeout> | number | undefined;
        // A slow native fix must not withhold peer markers or start a new
        // GPS request every tick. A fresh authorized result can publish later.
        const fix = await Promise.race([
          request.result,
          new Promise<undefined>((resolve) => { timer = setTimeout(resolve, IOS_FIX_WAIT_MS); }),
        ]).finally(() => clearTimeout(timer));
        if (fix !== undefined && pendingFix === request) pendingFix = undefined;
        return request.generation === generation && request.foreground === foreground ? fix : null;
      };

      let requestedSnapshot = false;
      try {
        const fix = await chooseFix();
        if (!current()) return;
        let snapshot: { locations: RideMemberLocation[] } | undefined;
        let published = false;
        if (fix && canPublish()) {
          const batteryLow = await rideBatteryLow();
          if (!current()) return;
          if (canPublish()) {
            if (rideStats.current.rideId === rideLocationId) {
              const fixPoint = { lat: fix.coords.latitude, lon: fix.coords.longitude, accuracyMeters: fix.coords.accuracy };
              rideStats.current.trip = recordNavigationTripFix(rideStats.current.trip ?? startNavigationTrip(Date.now()), fixPoint);
            }
            try {
              requestedSnapshot = true;
              snapshot = await client.updateRideLocation(rideLocationId, fix.coords.latitude, fix.coords.longitude, batteryLow);
              published = true;
            } catch (error) {
              if (!viewOnlySupported || !(error instanceof ApiError) || error.status !== 403
                  || (error.body as { error?: unknown } | null)?.error !== 'location_sharing_disabled') throw error;
              // The server may have revoked publication before our roster refresh.
            }
          }
        }
        if (!snapshot && viewOnlySupported && current()) {
          requestedSnapshot = true;
          snapshot = await client.getRideLocations(rideLocationId);
        }
        if (!snapshot || !current() || snapshotRevision !== locationSnapshotRevision.current) return;
        unreachableTicks = 0;
        const visible = viewOnlySupported && (!published || !canPublish())
          ? snapshot.locations.filter((row) => row.riderId !== riderId)
          : snapshot.locations;
        const locations = viewOnlySupported ? freshLocations(visible) : visible;
        const now = Date.now();
        const previousAt = lastSnapshot?.generation === generation && lastSnapshot.foreground === foreground
          ? lastSnapshot.at : undefined;
        lastSnapshot = { at: now, generation, foreground };
        // Recheck the existing announcement on a successful authorized poll
        // when a peer crosses its age threshold, even if their row is equal.
        const peerAgedOut = viewOnlySupported && previousAt !== undefined && locations.some(({ riderId: peer, updatedAt }) => (
          peer !== riderId && previousAt - updatedAt < RIDE_DROPPED_ALERT_MS && now - updatedAt >= RIDE_DROPPED_ALERT_MS
        ));
        setRideLocations((rows) => !peerAgedOut && sameOrderedRows(rows, locations, sameLocation) ? rows : locations);
        setRideLocationsUnreachable(false);
      } catch (error) {
        if (!current() || snapshotRevision !== locationSnapshotRevision.current) return;
        if (viewOnlySupported && error instanceof ApiError && [401, 403, 404].includes(error.status)) {
          setRideLocations([]);
          setRideLocationsUnreachable(false);
        }
        // Only network errors and 5xx count. Android still uses the upload.
        if (requestedSnapshot && (!(error instanceof ApiError) || error.status >= 500)) {
          unreachableTicks += 1;
          if (unreachableTicks >= RIDE_UNREACHABLE_TICKS) setRideLocationsUnreachable(true);
        }
      } finally {
        tickInFlight = false;
      }
    };

    void tick();
    const timer = setInterval(tick, RIDE_LOCATION_REFRESH_MS);
    const appStateSubscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') void tick();
      else if (viewOnlySupported) {
        foregroundRevision += 1;
        setRideLocations([]);
      }
    });
    return () => {
      cancelled = true;
      clearInterval(timer);
      appStateSubscription.remove();
    };
  }, [account, client, rideLocationId, riderId, syncRideLocation, viewOnlySupported]);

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
    setSharedRideRoute,
  }), [activeRide, startRide, leaveRide, enableGuestRideVoice, roster, removeRider, rideLocations, rideLocationsUnreachable, setRideLocationSharing, setRegroupPoint, setSharedRideRoute]);

  return <RideContext.Provider value={value}>{children}</RideContext.Provider>;
}

export function useRide(): Value {
  const value = React.useContext(RideContext);
  if (!value) throw new Error('useRide() must be called within RideProvider');
  return value;
}
