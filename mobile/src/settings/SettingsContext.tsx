import * as React from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ProfileUpdate, RiderProfile, SocialVisibility, VehicleCategory } from '@rider-comms/shared';
import { DEFAULT_AVATAR_ID } from './avatars';
import { useAuth } from '../auth/AuthContext';
import { ApiError } from '../api/client';
import {
  navigationProviderStorageKey,
  navigationProviderForPlatform,
  type NavigationProvider,
} from '../navigationPreference';
import { DEFAULT_RIDE_SAFE_ENABLED, loadRideSafePreference, saveRideSafePreference, resetRideSafePreference } from './rideSafeStorage';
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

const LEGACY_CACHE_KEY = '@rider-comms/settings/cachedProfile';
const cacheKey = (riderId: string): string => `@rider-comms/settings/profile/${riderId}`;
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
  rideSafeEnabled: boolean;
  rideSafeLoaded: boolean;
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
  setNavigationProvider: (v: NavigationProvider) => void; setRouteAvoidance: (v: RouteAvoidance) => void; setRideSafeEnabled: (v: boolean) => void; resetAll: () => void;
  refreshProfile: () => Promise<void>;
}
const SettingsContext = React.createContext<SettingsContextValue | null>(null);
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
  const [rideSafeEnabled, setRideSafeEnabledState] = React.useState(DEFAULT_RIDE_SAFE_ENABLED);
  const [rideSafeLoaded, setRideSafeLoaded] = React.useState(false);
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
  React.useEffect(() => { stateRef.current = state; }, [state]);
  React.useEffect(() => {
    const key = cacheKey(riderId);
    let cancelled = false;
    let serverLoaded = false;
    setLoaded(false);
    void AsyncStorage.removeItem(LEGACY_CACHE_KEY);
    AsyncStorage.getItem(key).then((raw) => {
      if (cancelled || serverLoaded) return;
      const value = { ...DEFAULTS, ...validCached(raw) };
      stateRef.current = value;
      setState(value);
      setLoaded(true);
    }).catch(() => { if (!cancelled && !serverLoaded) setLoaded(true); });
    client.getProfile(riderId).then((profile) => {
      if (cancelled) return;
      serverLoaded = true;
      const { riderId: _id, updatedAt: _at, ...value } = profile;
      stateRef.current = value;
      setState(value);
      void AsyncStorage.setItem(key, JSON.stringify(value));
      setLoaded(true);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [client, riderId]);
  React.useEffect(() => {
    let cancelled = false;
    setNavigationProviderState(navigationProviderForPlatform(null, Platform.OS));
    AsyncStorage.getItem(navigationProviderStorageKey(riderId))
      .then((value) => { if (!cancelled) setNavigationProviderState(navigationProviderForPlatform(value, Platform.OS)); })
      .catch(() => { if (!cancelled) setNavigationProviderState(navigationProviderForPlatform(null, Platform.OS)); });
    return () => { cancelled = true; };
  }, [riderId]);
  React.useEffect(() => {
    let cancelled = false;
    setRouteAvoidanceState(DEFAULT_ROUTE_AVOIDANCE);
    AsyncStorage.getItem(routeAvoidanceStorageKey(riderId))
      .then((value) => { if (!cancelled) setRouteAvoidanceState(parseRouteAvoidance(value)); })
      .catch(() => { if (!cancelled) setRouteAvoidanceState(DEFAULT_ROUTE_AVOIDANCE); });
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
    if (Platform.OS === 'ios') {
      setRideSafeEnabledState(false);
      setRideSafeLoaded(true);
      return;
    }
    setRideSafeLoaded(false);
    setRideSafeEnabledState(DEFAULT_RIDE_SAFE_ENABLED);
    loadRideSafePreference(riderId)
      .then((value) => { if (!cancelled) { setRideSafeEnabledState(value); setRideSafeLoaded(true); } })
      .catch(() => { if (!cancelled) { setRideSafeEnabledState(DEFAULT_RIDE_SAFE_ENABLED); setRideSafeLoaded(true); } });
    return () => { cancelled = true; };
  }, [riderId]);
  React.useEffect(() => {
    let cancelled = false;
    setSpokenDirectionsState(DEFAULT_SPOKEN_DIRECTIONS);
    setRiderVehicleState(DEFAULT_RIDER_VEHICLE);
    const vehicleLoadRevision = vehicleEditRevision.current;
    AsyncStorage.getItem(spokenDirectionsStorageKey(riderId))
      .then((value) => { if (!cancelled) setSpokenDirectionsState(parseSpokenDirections(value)); })
      .catch(() => undefined);
    AsyncStorage.getItem(riderVehicleStorageKey(riderId))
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
    while (true) {
      const queueAtStart = saveQueue.current;
      await queueAtStart;
      if (queueAtStart !== saveQueue.current || pendingSaves.current > 0) continue;

      const profile = await client.getProfile(riderId);
      if (queueAtStart !== saveQueue.current || pendingSaves.current > 0) continue;

      const { riderId: _id, updatedAt: _at, ...value } = profile;
      stateRef.current = value;
      setState(value);
      await AsyncStorage.setItem(cacheKey(riderId), JSON.stringify(value));
      setLoaded(true);
      return;
    }
  }, [client, riderId]);

  const update = React.useCallback(<K extends keyof ProfileUpdate & keyof ProfileState>(key: K, value: ProfileState[K]) => {
    const previousValue = stateRef.current[key];
    const optimistic = { ...stateRef.current, [key]: value };
    stateRef.current = optimistic;
    setState(optimistic);
    void AsyncStorage.setItem(cacheKey(riderId), JSON.stringify(optimistic));
    setProfileError(null);
    pendingSaves.current += 1;
    setSaving(true);
    saveQueue.current = saveQueue.current
      .then(async () => {
        const saved = await client.updateProfile(riderId, { [key]: value } as ProfileUpdate);
        if (key === 'handle' && typeof saved?.handleChangeAvailableAt === 'number') {
          const handleChangeAvailableAt = saved.handleChangeAvailableAt;
          setState((current) => {
            const next = { ...current, handleChangeAvailableAt };
            stateRef.current = next;
            void AsyncStorage.setItem(cacheKey(riderId), JSON.stringify(next));
            return next;
          });
        }
      })
      .catch((error: unknown) => {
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
        setState((current) => {
          // Only roll this field back when the rider has not typed a newer
          // value while the failed request was queued.
          if (current[key] !== value) return current;
          const reverted = { ...current, [key]: previousValue, ...(code === 'handle_change_cooldown' && cooldownUntil ? { handleChangeAvailableAt: cooldownUntil } : {}) };
          stateRef.current = reverted;
          void AsyncStorage.setItem(cacheKey(riderId), JSON.stringify(reverted));
          return reverted;
        });
      })
      .finally(() => {
        pendingSaves.current -= 1;
        setSaving(pendingSaves.current > 0);
      });
  }, [client, riderId]);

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
    const next = navigationProviderForPlatform(value, Platform.OS);
    setNavigationProviderState(next);
    void AsyncStorage.setItem(navigationProviderStorageKey(riderId), next);
  }, [riderId]);
  const setRouteAvoidance = React.useCallback((value: RouteAvoidance) => {
    const next = { highways: value.highways === true, tolls: value.tolls === true, ferries: value.ferries === true };
    setRouteAvoidanceState(next);
    void AsyncStorage.setItem(routeAvoidanceStorageKey(riderId), JSON.stringify(next));
  }, [riderId]);
  const setTollExemptions = React.useCallback((value: TollExemptionId[]) => {
    if (!tollExemptionsReady.current) return; // Never clobber an unread saved list.
    const next = parseTollExemptions(JSON.stringify(value));
    tollExemptionsStorage.current.invalidate();
    setTollExemptionsState(next);
    tollExemptionsStorage.current.enqueue(() => AsyncStorage.setItem(tollExemptionsStorageKey(riderId), JSON.stringify(next)));
  }, [riderId]);
  const setRideSafeEnabled = React.useCallback((value: boolean) => {
    if (Platform.OS === 'ios') return;
    setRideSafeEnabledState(value);
    void saveRideSafePreference(riderId, value);
  }, [riderId]);
  const setSpokenDirections = React.useCallback((value: boolean) => {
    setSpokenDirectionsState(value);
    void AsyncStorage.setItem(spokenDirectionsStorageKey(riderId), String(value));
  }, [riderId]);
  const setRiderVehicle = React.useCallback((value: RiderVehicle) => {
    const next = parseRiderVehicle(value, Platform.OS);
    // The displayed Motorcycle choice represents both old classes. Selecting
    // it again must not erase an existing 125 cc eligibility preference.
    if (Platform.OS === 'ios' && riderVehicleIdentity(next, Platform.OS) === riderVehicle) return;
    vehicleEditRevision.current += 1;
    setRiderVehicleState(next);
    void AsyncStorage.setItem(riderVehicleStorageKey(riderId), next);
  }, [riderId, riderVehicle]);
  const resetAll = React.useCallback(() => {
    const { handle: _defaultHandle, zoneTier: _defaultTier, handleChangeAvailableAt: _defaultCooldown, ...resettable } = DEFAULTS;
    const previous = stateRef.current;
    const reset = { ...resettable, handle: previous.handle, zoneTier: previous.zoneTier, handleChangeAvailableAt: previous.handleChangeAvailableAt };
    stateRef.current = reset;
    setState(reset);
    setNavigationProviderState(navigationProviderForPlatform(null, Platform.OS));
    setRouteAvoidanceState(DEFAULT_ROUTE_AVOIDANCE);
    tollExemptionsStorage.current.invalidate();
    tollExemptionsReady.current = true;
    setTollExemptionsLoaded(true);
    setTollExemptionsState([]);
    setRideSafeEnabledState(DEFAULT_RIDE_SAFE_ENABLED);
    setSpokenDirectionsState(DEFAULT_SPOKEN_DIRECTIONS);
    vehicleEditRevision.current += 1;
    setRiderVehicleState(DEFAULT_RIDER_VEHICLE);
    void AsyncStorage.removeItem(spokenDirectionsStorageKey(riderId));
    void AsyncStorage.removeItem(riderVehicleStorageKey(riderId));
    void AsyncStorage.removeItem(cacheKey(riderId));
    void AsyncStorage.removeItem(navigationProviderStorageKey(riderId));
    void AsyncStorage.removeItem(routeAvoidanceStorageKey(riderId));
    tollExemptionsStorage.current.enqueue(() => AsyncStorage.removeItem(tollExemptionsStorageKey(riderId)));
    if (Platform.OS !== 'ios') void resetRideSafePreference(riderId);
    void client.updateProfile(riderId, resettable).catch(() => setProfileError('Couldn’t reset your settings. Check your connection and try again.'));
  }, [client, riderId]);
  const clearProfileError = React.useCallback(() => setProfileError(null), []);
  const value = React.useMemo(() => ({ ...state, ...setters, navigationProvider, setNavigationProvider, routeAvoidance, setRouteAvoidance, tollExemptions, tollExemptionsLoaded, setTollExemptions, rideSafeEnabled, rideSafeLoaded, setRideSafeEnabled, spokenDirections, setSpokenDirections, riderVehicle, riderVehicleEligibility, setRiderVehicle, loaded, saving, profileError, clearProfileError, resetAll, refreshProfile }), [state, setters, navigationProvider, setNavigationProvider, routeAvoidance, setRouteAvoidance, tollExemptions, tollExemptionsLoaded, setTollExemptions, rideSafeEnabled, rideSafeLoaded, setRideSafeEnabled, spokenDirections, setSpokenDirections, riderVehicle, riderVehicleEligibility, setRiderVehicle, loaded, saving, profileError, clearProfileError, resetAll, refreshProfile]);
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}
export function useSettings(): SettingsContextValue { const value = React.useContext(SettingsContext); if (!value) throw new Error('useSettings() must be called within SettingsProvider'); return value; }
