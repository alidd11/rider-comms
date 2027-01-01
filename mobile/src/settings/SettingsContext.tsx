import * as React from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ProfileUpdate, RiderProfile, SocialVisibility, VehicleCategory } from '@rider-comms/shared';
import { DEFAULT_AVATAR_ID } from './avatars';
import { useAuth } from '../auth/AuthContext';
import { ApiError } from '../api/client';
import { riderPrivateCache } from '../security/privateCache';
import {
  navigationProviderStorageKey,
  navigationProviderForPlatform,
  type NavigationProvider,
} from '../navigationPreference';
import {
  DEFAULT_RIDER_VEHICLE,
  DEFAULT_SPOKEN_DIRECTIONS,
  parseRiderVehicle,
  parseSpokenDirections,
  riderVehicleIdentity,
  riderVehicleRouteEligibility,
  riderVehicleStorageKey,
  spokenDirectionsStorageKey,
  type RiderVehicle,
} from '../riderPreferences';
import {
  DEFAULT_ROUTE_AVOIDANCE,
  parseRouteAvoidance,
  routeAvoidanceStorageKey,
  type RouteAvoidance,
} from '../routeOptionsPreference';
import { parseTollExemptions, tollExemptionsStorageKey, TollExemptionsStorageGuard, type TollExemptionId } from '../tollExemptionPreference';

// Serialize writes and reads per storage key even when the provider remounts.
const storageWrites = new Map<string, Promise<void>>();
function updateStorage(key: string, value: string | null): Promise<void> {
  const next = (storageWrites.get(key) ?? Promise.resolve()).then(() =>
    value === null ? AsyncStorage.removeItem(key) : AsyncStorage.setItem(key, value))
    .catch(() => undefined);
  storageWrites.set(key, next);
  void next.then(() => { if (storageWrites.get(key) === next) storageWrites.delete(key); });
  return next;
}
function readStorage(key: string): Promise<string | null> {
  return (storageWrites.get(key) ?? Promise.resolve()).then(() => AsyncStorage.getItem(key));
}
const LEGACY_CACHE_KEY = '@rider-comms/settings/cachedProfile';
const cacheKey = (riderId: string): string => `@rider-comms/settings/profile/${riderId}`;
type ProfileCacheLease = ReturnType<typeof riderPrivateCache.lease>;
function updateProfileCache(lease: ProfileCacheLease, key: string, value: string | null): Promise<void> {
  // Keep profile snapshots behind the same account/session lease as other
  // private local records. A retired lease must never reactivate or fall back.
  return (value === null ? riderPrivateCache.remove(lease, key) : riderPrivateCache.write(lease, key, value))
    .catch(() => undefined);
}
export type UnitSystem = 'mi' | 'km';
const DEFAULTS: Omit<RiderProfile, 'riderId' | 'updatedAt'> = {
  zoneTier: 'free', avatarId: DEFAULT_AVATAR_ID, displayName: 'Rider', handle: '@rider', unitSystem: 'mi',
  notifyNearby: false, notifyInvites: true, notifyChat: true, notifyUpdates: true, shareLocation: false,
  instagramUsername: '', instagramVisibility: 'friends', tiktokUsername: '', tiktokVisibility: 'friends', bio: '',
};
type ProfileState = typeof DEFAULTS;
interface SettingsContextValue extends ProfileState {
  navigationProvider: NavigationProvider;
  routeAvoidance: RouteAvoidance;
  tollExemptions: TollExemptionId[];
  tollExemptionsLoaded: boolean;
  setTollExemptions: (value: TollExemptionId[]) => void;
  spokenDirections: boolean;
  riderVehicle: RiderVehicle;
  riderVehicleEligibility: VehicleCategory | null;
  setSpokenDirections: (v: boolean) => void;
  setRiderVehicle: (v: RiderVehicle) => void;
  loaded: boolean;
  saving: boolean;
  profileError: string | null;
  clearProfileError: () => void;
  setAvatarId: (v: string) => void; setDisplayName: (v: string) => void;
  setHandle: (v: string) => void; setUnitSystem: (v: UnitSystem) => void; setShareLocation: (v: boolean) => void;
  setInstagramUsername: (v: string) => void; setInstagramVisibility: (v: SocialVisibility) => void;
  setTiktokUsername: (v: string) => void; setTiktokVisibility: (v: SocialVisibility) => void;
  setBio: (v: string) => void;
  setNotifyInvites: (v: boolean) => void; setNotifyChat: (v: boolean) => void; setNotifyUpdates: (v: boolean) => void;
  setNavigationProvider: (v: NavigationProvider) => void; setRouteAvoidance: (v: RouteAvoidance) => void; resetAll: () => void;
  refreshProfile: () => Promise<void>;
}
const SettingsContext = React.createContext<SettingsContextValue | null>(null);
const retiredAutomaticLockKey = (riderId: string) => ['@rider-comms/settings', 'ride-safe', riderId].join('/');
function validCached(raw: string | null): Partial<ProfileState> { try { return raw ? JSON.parse(raw) as Partial<ProfileState> : {}; } catch { return {}; } }

export function SettingsProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { riderId, client } = useAuth();
  const [state, setState] = React.useState<ProfileState>(DEFAULTS); const [loaded, setLoaded] = React.useState(false);
  const [navigationProvider, setNavigationProviderState] = React.useState<NavigationProvider>(navigationProviderForPlatform(null, Platform.OS));
  const [routeAvoidance, setRouteAvoidanceState] = React.useState<RouteAvoidance>(DEFAULT_ROUTE_AVOIDANCE);
  const [tollExemptions, setTollExemptionsState] = React.useState<TollExemptionId[]>([]);
  const [tollExemptionsLoaded, setTollExemptionsLoaded] = React.useState(false);
  const tollExemptionsReady = React.useRef(false);
  const tollExemptionsStorage = React.useRef(new TollExemptionsStorageGuard());
  const [spokenDirections, setSpokenDirectionsState] = React.useState(DEFAULT_SPOKEN_DIRECTIONS);
  const [storedRiderVehicle, setRiderVehicleState] = React.useState<RiderVehicle>(DEFAULT_RIDER_VEHICLE);
  const riderVehicle = riderVehicleIdentity(storedRiderVehicle, Platform.OS);
  const riderVehicleEligibility = riderVehicleRouteEligibility(storedRiderVehicle);
  const vehicleEditRevision = React.useRef(0);
  const [saving, setSaving] = React.useState(false);
  const [profileError, setProfileError] = React.useState<string | null>(null);
  const saveQueue = React.useRef<Promise<void>>(Promise.resolve());
  const pendingSaves = React.useRef(0);
  const stateRef = React.useRef<ProfileState>(DEFAULTS);
  const acknowledged = React.useRef<ProfileState>(DEFAULTS);
  const scope = React.useMemo(() => ({ client, riderId }), [client, riderId]);
  const activeScope = React.useRef<typeof scope | null>(null);
  const revision = React.useRef(0);
  const reads = React.useRef(0);
  const preferenceRevision = React.useRef({ navigation: 0, route: 0, spoken: 0 });
  const writes = React.useRef(new Map<keyof ProfileState, number>());
  React.useLayoutEffect(() => {
    activeScope.current = scope;
    stateRef.current = DEFAULTS;
    acknowledged.current = DEFAULTS;
    writes.current.clear();
    pendingSaves.current = 0;
    setState(DEFAULTS);
    setSaving(false);
    setProfileError(null);
    return () => { activeScope.current = null; };
  }, [scope]);
  React.useEffect(() => {
    const key = cacheKey(riderId);
    const profileLease = riderPrivateCache.lease(riderId);
    let cancelled = false;
    let serverLoaded = false;
    const startRevision = revision.current;
    const request = ++reads.current;
    const current = () => !cancelled && activeScope.current === scope && startRevision === revision.current && request === reads.current;
    setLoaded(false);
    void AsyncStorage.removeItem(LEGACY_CACHE_KEY);
    // Clear only this rider’s retired preference; never read or restore it.
    void AsyncStorage.removeItem(retiredAutomaticLockKey(riderId)).catch(() => undefined);
    riderPrivateCache.read(profileLease, key).then((raw) => {
      if (!current() || serverLoaded) return;
      const value = { ...DEFAULTS, ...validCached(raw) };
      acknowledged.current = value;
      stateRef.current = value;
      setState(value);
      setLoaded(true);
    }).catch(() => { if (current() && !serverLoaded) setLoaded(true); });
    client.getProfile(riderId).then((profile) => {
      if (!current()) return;
      serverLoaded = true;
      const { riderId: _id, updatedAt: _at, ...value } = profile;
      acknowledged.current = value;
      stateRef.current = value;
      setState(value);
      void updateProfileCache(profileLease, key, JSON.stringify(value));
      setLoaded(true);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [client, riderId, scope]);
  React.useEffect(() => {
    let cancelled = false;
    const loadRevision = preferenceRevision.current.navigation;
    setNavigationProviderState(navigationProviderForPlatform(null, Platform.OS));
    readStorage(navigationProviderStorageKey(riderId))
      .then((value) => { if (!cancelled && loadRevision === preferenceRevision.current.navigation) setNavigationProviderState(navigationProviderForPlatform(value, Platform.OS)); })
      .catch(() => { if (!cancelled && loadRevision === preferenceRevision.current.navigation) setNavigationProviderState(navigationProviderForPlatform(null, Platform.OS)); });
    return () => { cancelled = true; };
  }, [riderId]);
  React.useEffect(() => {
    let cancelled = false;
    const loadRevision = preferenceRevision.current.route;
    setRouteAvoidanceState(DEFAULT_ROUTE_AVOIDANCE);
    readStorage(routeAvoidanceStorageKey(riderId))
      .then((value) => { if (!cancelled && loadRevision === preferenceRevision.current.route) setRouteAvoidanceState(parseRouteAvoidance(value)); })
      .catch(() => { if (!cancelled && loadRevision === preferenceRevision.current.route) setRouteAvoidanceState(DEFAULT_ROUTE_AVOIDANCE); });
    return () => { cancelled = true; };
  }, [riderId]);
  React.useEffect(() => {
    const storage = tollExemptionsStorage.current;
    const token = storage.beginLoad();
    tollExemptionsReady.current = false;
    setTollExemptionsLoaded(false);
    setTollExemptionsState([]);
    const finish = (value: TollExemptionId[]): void => {
      if (!storage.isCurrent(token)) return;
      setTollExemptionsState(value);
      tollExemptionsReady.current = true;
      setTollExemptionsLoaded(true);
    };
    AsyncStorage.getItem(tollExemptionsStorageKey(riderId))
      .then((value) => finish(parseTollExemptions(value)))
      .catch(() => finish([]));
    return () => { tollExemptionsReady.current = false; storage.invalidate(); };
  }, [riderId]);
  React.useEffect(() => {
    let cancelled = false;
    setSpokenDirectionsState(DEFAULT_SPOKEN_DIRECTIONS);
    setRiderVehicleState(DEFAULT_RIDER_VEHICLE);
    const loadRevision = preferenceRevision.current.spoken;
    const vehicleLoadRevision = vehicleEditRevision.current;
    readStorage(spokenDirectionsStorageKey(riderId))
      .then((value) => { if (!cancelled && loadRevision === preferenceRevision.current.spoken) setSpokenDirectionsState(parseSpokenDirections(value)); })
      .catch(() => undefined);
    readStorage(riderVehicleStorageKey(riderId))
      .then((value) => {
        if (!cancelled && vehicleLoadRevision === vehicleEditRevision.current) setRiderVehicleState(parseRiderVehicle(value, Platform.OS));
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [riderId]);
  const refreshProfile = React.useCallback(async () => {
    // Social invalidation can race a local queued profile edit. Only apply a
    // remote snapshot when the save queue stayed idle for the entire fetch;
    // otherwise retry after the newer local write has reached the server.
    const profileLease = riderPrivateCache.lease(riderId);
    const request = ++reads.current;
    while (activeScope.current === scope && reads.current === request) {
      const queueAtStart = saveQueue.current;
      await queueAtStart;
      if (activeScope.current !== scope || reads.current !== request) return;
      if (queueAtStart !== saveQueue.current || pendingSaves.current > 0) continue;

      const profile = await client.getProfile(riderId);
      if (activeScope.current !== scope || reads.current !== request) return;
      if (queueAtStart !== saveQueue.current || pendingSaves.current > 0) continue;

      const { riderId: _id, updatedAt: _at, ...value } = profile;
      acknowledged.current = value;
      stateRef.current = value;
      setState(value);
      await updateProfileCache(profileLease, cacheKey(riderId), JSON.stringify(value));
      if (activeScope.current === scope) setLoaded(true);
      return;
    }
  }, [client, riderId, scope]);

  const update = React.useCallback(<K extends keyof ProfileUpdate & keyof ProfileState>(key: K, value: ProfileState[K]) => {
    if (activeScope.current !== scope) return;
    const profileLease = riderPrivateCache.lease(riderId);
    const edit = ++revision.current;
    setLoaded(true);
    writes.current.set(key, edit);
    const optimistic = { ...stateRef.current, [key]: value };
    stateRef.current = optimistic;
    setState(optimistic);
    void updateProfileCache(profileLease, cacheKey(riderId), JSON.stringify(optimistic));
    setProfileError(null);
    pendingSaves.current += 1;
    setSaving(true);
    saveQueue.current = saveQueue.current
      .then(async () => {
        if (activeScope.current !== scope) return;
        const saved = await client.updateProfile(riderId, { [key]: value } as ProfileUpdate);
        if (activeScope.current !== scope) return;
        acknowledged.current = { ...acknowledged.current, [key]: value };
        if (key === 'handle' && typeof saved?.handleChangeAvailableAt === 'number') {
          const handleChangeAvailableAt = saved.handleChangeAvailableAt;
          const next = { ...stateRef.current, handleChangeAvailableAt };
          stateRef.current = next;
          setState(next);
          void updateProfileCache(profileLease, cacheKey(riderId), JSON.stringify(next));
        }
      })
      .catch((error: unknown) => {
        if (activeScope.current !== scope || writes.current.get(key) !== edit) return;
        const code = error instanceof ApiError && typeof error.body === 'object' && error.body && 'error' in (error.body as Record<string, unknown>)
          ? String((error.body as Record<string, unknown>).error)
          : '';
        const cooldownUntil = error instanceof ApiError && error.body && typeof error.body === 'object'
          && 'handleChangeAvailableAt' in error.body && typeof error.body.handleChangeAvailableAt === 'number'
          ? error.body.handleChangeAvailableAt : undefined;
        setProfileError(code === 'handle_change_cooldown'
          ? 'Your rider handle can only change once every 30 days.'
          : code === 'handle_taken'
          ? 'That handle is already in use. Choose another one.'
          : code.startsWith('handle ')
            ? 'Use a handle that starts with @ and contains only letters, numbers, or underscores.'
            : 'Your profile change couldn’t be saved. Check your connection and try again.');
        const reverted = { ...stateRef.current, [key]: acknowledged.current[key], ...(code === 'handle_change_cooldown' && cooldownUntil ? { handleChangeAvailableAt: cooldownUntil } : {}) };
        stateRef.current = reverted;
        setState(reverted);
        void updateProfileCache(profileLease, cacheKey(riderId), JSON.stringify(reverted));
      })
      .finally(() => {
        if (activeScope.current !== scope) return;
        pendingSaves.current -= 1;
        setSaving(pendingSaves.current > 0);
      });
  }, [client, riderId, scope]);

  const setters = React.useMemo(() => ({
    setAvatarId: (v: string) => update('avatarId', v),
    setDisplayName: (v: string) => update('displayName', v.trim() || 'Rider'), setHandle: (v: string) => update('handle', v.trim() || '@rider'),
    setUnitSystem: (v: UnitSystem) => update('unitSystem', v),
    setShareLocation: (v: boolean) => update('shareLocation', v), setInstagramUsername: (v: string) => update('instagramUsername', v.trim().replace(/^@/, '')),
    setInstagramVisibility: (v: SocialVisibility) => update('instagramVisibility', v), setTiktokUsername: (v: string) => update('tiktokUsername', v.trim().replace(/^@/, '')),
    setTiktokVisibility: (v: SocialVisibility) => update('tiktokVisibility', v),
    setBio: (v: string) => update('bio', v.trim()),
    setNotifyInvites: (v: boolean) => update('notifyInvites', v), setNotifyChat: (v: boolean) => update('notifyChat', v),
    setNotifyUpdates: (v: boolean) => update('notifyUpdates', v),
  }), [update]);
  const setNavigationProvider = React.useCallback((value: NavigationProvider) => {
    preferenceRevision.current.navigation += 1;
    const next = navigationProviderForPlatform(value, Platform.OS);
    setNavigationProviderState(next);
    void updateStorage(navigationProviderStorageKey(riderId), next);
  }, [riderId]);
  const setRouteAvoidance = React.useCallback((value: RouteAvoidance) => {
    preferenceRevision.current.route += 1;
    const next = { highways: value.highways === true, tolls: value.tolls === true, ferries: value.ferries === true };
    setRouteAvoidanceState(next);
    void updateStorage(routeAvoidanceStorageKey(riderId), JSON.stringify(next));
  }, [riderId]);
  const setTollExemptions = React.useCallback((value: TollExemptionId[]) => {
    if (!tollExemptionsReady.current) return; // Never clobber an unread saved list.
    const next = parseTollExemptions(JSON.stringify(value));
    tollExemptionsStorage.current.invalidate();
    setTollExemptionsState(next);
    tollExemptionsStorage.current.enqueue(() => AsyncStorage.setItem(tollExemptionsStorageKey(riderId), JSON.stringify(next)));
  }, [riderId]);
  const setSpokenDirections = React.useCallback((value: boolean) => {
    preferenceRevision.current.spoken += 1;
    setSpokenDirectionsState(value);
    void updateStorage(spokenDirectionsStorageKey(riderId), String(value));
  }, [riderId]);
  const setRiderVehicle = React.useCallback((value: RiderVehicle) => {
    const next = parseRiderVehicle(value, Platform.OS);
    // The displayed Motorcycle choice represents both old classes. Selecting
    // it again must not erase an existing 125 cc eligibility preference.
    if (Platform.OS === 'ios' && riderVehicleIdentity(next, Platform.OS) === riderVehicle) return;
    vehicleEditRevision.current += 1;
    setRiderVehicleState(next);
    void updateStorage(riderVehicleStorageKey(riderId), next);
  }, [riderId, riderVehicle]);
  const resetAll = React.useCallback(() => {
    if (activeScope.current !== scope) return;
    const profileLease = riderPrivateCache.lease(riderId);
    const edit = ++revision.current;
    preferenceRevision.current.navigation += 1;
    preferenceRevision.current.route += 1;
    preferenceRevision.current.spoken += 1;
    const { handle: _defaultHandle, zoneTier: _defaultTier, handleChangeAvailableAt: _defaultCooldown, ...resettable } = DEFAULTS;
    const previous = stateRef.current;
    const resetKeys = Object.keys(resettable) as (keyof typeof resettable)[];
    resetKeys.forEach(key => writes.current.set(key, edit));
    const reset = { ...resettable, handle: previous.handle, zoneTier: previous.zoneTier, handleChangeAvailableAt: previous.handleChangeAvailableAt };
    stateRef.current = reset;
    setState(reset);
    setNavigationProviderState(navigationProviderForPlatform(null, Platform.OS));
    setRouteAvoidanceState(DEFAULT_ROUTE_AVOIDANCE);
    tollExemptionsStorage.current.invalidate();
    tollExemptionsReady.current = true;
    setTollExemptionsLoaded(true);
    setTollExemptionsState([]);
    setSpokenDirectionsState(DEFAULT_SPOKEN_DIRECTIONS);
    vehicleEditRevision.current += 1;
    setRiderVehicleState(DEFAULT_RIDER_VEHICLE);
    void updateStorage(spokenDirectionsStorageKey(riderId), null);
    void updateStorage(riderVehicleStorageKey(riderId), null);
    void updateProfileCache(profileLease, cacheKey(riderId), null);
    void AsyncStorage.removeItem(retiredAutomaticLockKey(riderId)).catch(() => undefined);
    void updateStorage(navigationProviderStorageKey(riderId), null);
    void updateStorage(routeAvoidanceStorageKey(riderId), null);
    tollExemptionsStorage.current.enqueue(() => AsyncStorage.removeItem(tollExemptionsStorageKey(riderId)));
    pendingSaves.current += 1;
    setSaving(true);
    saveQueue.current = saveQueue.current.then(async () => {
      if (activeScope.current !== scope) return;
      await client.updateProfile(riderId, resettable);
      if (activeScope.current === scope) acknowledged.current = { ...acknowledged.current, ...resettable };
    }).catch(() => {
      if (activeScope.current !== scope) return;
      setProfileError('Couldn’t reset your settings. Check your connection and try again.');
      const next = { ...stateRef.current };
      for (const key of resetKeys) if (writes.current.get(key) === edit) Object.assign(next, { [key]: acknowledged.current[key] });
      stateRef.current = next;
      setState(next);
      void updateProfileCache(profileLease, cacheKey(riderId), JSON.stringify(next));
    }).finally(() => {
      if (activeScope.current !== scope) return;
      pendingSaves.current -= 1;
      setSaving(pendingSaves.current > 0);
    });
  }, [client, riderId, scope]);
  const clearProfileError = React.useCallback(() => setProfileError(null), []);
  const value = React.useMemo(() => ({ ...state, ...setters, navigationProvider, setNavigationProvider, routeAvoidance, setRouteAvoidance, tollExemptions, tollExemptionsLoaded, setTollExemptions, spokenDirections, setSpokenDirections, riderVehicle, riderVehicleEligibility, setRiderVehicle, loaded, saving, profileError, clearProfileError, resetAll, refreshProfile }), [state, setters, navigationProvider, setNavigationProvider, routeAvoidance, setRouteAvoidance, tollExemptions, tollExemptionsLoaded, setTollExemptions, spokenDirections, setSpokenDirections, riderVehicle, riderVehicleEligibility, setRiderVehicle, loaded, saving, profileError, clearProfileError, resetAll, refreshProfile]);
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}
export function useSettings(): SettingsContextValue { const value = React.useContext(SettingsContext); if (!value) throw new Error('useSettings() must be called within SettingsProvider'); return value; }
