import type { BeginMapActionIssue, MapActionIssue } from './mapActionIssue';
import * as React from 'react';
import { Alert, AppState, Platform } from 'react-native';
import * as Location from 'expo-location';
import { ApiError } from '../api/client';
import type { RiderCommsClient } from '../api/client';
import type { ActiveRide } from '../ride/RideContext';
import { microphoneErrorMessage, preflightVoiceMicrophone } from '../audio/microphone';

// per spec Section 8: every 5-10s
const PRESENCE_UPDATE_INTERVAL_MS = 8000;

export interface Presence {
  publicLive: boolean;
  ridersInZone: string[];
  nearbyJoinStatus: string | null;
  nearbyResumeVersion: number;
  handleNearbyToggle: () => Promise<void>;
}

/**
 * Owns Public Nearby / Nearby Voice's "Go live" state: the mutual-exclusion
 * rule with private-ride voice and the durable shareLocation setting, the
 * presence poll while live, and the Go Live button's own eligibility
 * checks (safety lock, email verification, microphone).
 *
 * locationUnavailable/error are shared, more general location-fetch state
 * that requestCurrentLocation itself (owned by MapScreen, used well beyond
 * presence) also writes to -- passed in as setters rather than duplicated
 * here, so there's exactly one copy of that state.
 */
export function usePresence(
  client: RiderCommsClient,
  activeRide: ActiveRide | null,
  shareLocation: boolean,
  setShareLocation: (value: boolean) => void,
  lockedForSafety: boolean,
  riderId: string,
  requestCurrentLocation: (
    showSettingsPrompt: boolean,
    accuracy: Location.Accuracy,
    refreshMovementTracking: boolean,
    permissionMode?: 'request' | 'check',
    preferRecentFix?: boolean,
  ) => Promise<{ lat: number; lon: number; accuracyMeters: number; recordedAt: number } | null>,
  setError: (value: string | null) => void,
  routeEligible = true,
  beginActionIssue?: BeginMapActionIssue,
): Presence {
  const [requestedLive, setPublicLive] = React.useState(false);
  // Stop voice and location submission on the same render the route ends.
  const publicLive = requestedLive && routeEligible;
  const [ridersInZone, setRidersInZone] = React.useState<string[]>([]);
  const [nearbyJoinStatus, setNearbyJoinStatus] = React.useState<string | null>(null);
  const [nearbyResumeVersion, setNearbyResumeVersion] = React.useState(0);

  // Serialize server presence mutations across session transitions. A late
  // POST must never recreate presence after a DELETE on leave.
  const presenceQueue = React.useRef<Promise<unknown>>(Promise.resolve());
  const enqueuePresence = React.useCallback(<T,>(operation: () => Promise<T>): Promise<T> => {
    const result = presenceQueue.current.then(operation);
    presenceQueue.current = result.catch(() => undefined);
    return result;
  }, []);
  const toggleInFlight = React.useRef(false);
  const lastStartupCleanup = React.useRef<RiderCommsClient | null>(null);
  const eligibility = React.useRef({ activeRide, lockedForSafety, routeEligible, routeVersion: 0 });
  const previous = eligibility.current;
  eligibility.current = {
    activeRide, lockedForSafety, routeEligible,
    routeVersion: previous.routeVersion + Number(previous.routeEligible !== routeEligible),
  };
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  React.useEffect(() => {
    // Public Nearby and private ride voice are mutually exclusive. Durable
    // shareLocation remains the rider's consent preference, but disabling it
    // in Settings or entering a private ride must end the live public session.
    if (!requestedLive) return;
    if (!routeEligible) {
      setPublicLive(false);
      setShareLocation(false);
    } else if (!shareLocation || activeRide) {
      setPublicLive(false);
    }
  }, [activeRide, requestedLive, routeEligible, setShareLocation, shareLocation]);

  React.useEffect(() => {
    if (!publicLive) {
      setRidersInZone([]);
      // Clear possible presence from a previously killed session once.
      // Normal route-end and manual leave already use the live effect cleanup.
      if (lastStartupCleanup.current !== client) {
        lastStartupCleanup.current = client;
        void enqueuePresence(() => client.leavePresence()).catch(() => {});
      }
      return;
    }
    let cancelled = false;
    let inFlight = false;
    let resumeRequested = 0;
    let resumePublished = 0;
    let wasBackgrounded = AppState.currentState === 'background';

    async function tick() {
      if (cancelled || inFlight || !eligibility.current.routeEligible) return;
      inFlight = true;
      const resumeAtStart = resumeRequested;
      try {
        // Nearby Voice authorisation is capped at <=100 m accuracy by the
        // backend. Ask for a high-accuracy fix while live.
        const location = await requestCurrentLocation(false, Location.Accuracy.High, false, 'check');
        if (cancelled) return;
        if (!location) {
          setError('Waiting for a fresh location. Trying again shortly.');
          return;
        }
        const { lat, lon, accuracyMeters, recordedAt } = location;
        const response = await enqueuePresence(async () => {
          if (cancelled || !eligibility.current.routeEligible) return null;
          return client.updatePresence(lat, lon, accuracyMeters, recordedAt);
        });
        if (!cancelled && response) {
          setRidersInZone(response.inZoneWith);
          setError(null);
          if (resumeAtStart > resumePublished) {
            resumePublished = resumeAtStart;
            setNearbyResumeVersion((version) => version + 1);
          }
        }
      } catch (err) {
        if (!cancelled) {
          const code = err instanceof ApiError && typeof err.body === 'object' && err.body && 'error' in (err.body as Record<string, unknown>)
            ? String((err.body as Record<string, unknown>).error)
            : '';
          setError(code === 'email_verification_required'
            ? 'Verify your email before using Nearby Voice.'
            : code === 'location_sharing_disabled'
              ? 'Nearby location sharing is off. Tap Go live to enable it again.'
              : code === 'implausible_location_jump'
                ? 'Your location jumped unexpectedly. Waiting for a steadier GPS fix.'
                : code === 'rate_limited'
                  ? 'Nearby is updating too often. It will catch up in a moment.'
                  : code === 'location accuracy must be between 0 and 100 metres'
                    ? 'Waiting for a more accurate GPS fix.'
                    : code === 'location fix timestamp is stale or invalid'
                      ? 'Waiting for a fresh location. Trying again shortly.'
                      // Other refusals: a readable line, not the raw API error.
                      : code === 'out_of_order_location_fix'
                        ? 'Waiting for a fresh location. Trying again shortly.'
                        : err instanceof ApiError ? 'Couldn’t update your zone. Trying again shortly.' : 'Couldn’t reach Rider Comms. Trying again shortly.');
          if (code === 'email_verification_required' || code === 'location_sharing_disabled') setPublicLive(false);
        }
      } finally {
        inFlight = false;
        // A foreground return during a suspended request still needs a new fix.
        if (!cancelled && resumeRequested > resumeAtStart) void tick();
      }
    }

    // The explicit Go Live action already submitted the first accepted fix.
    const interval = setInterval(tick, PRESENCE_UPDATE_INTERVAL_MS);
    const foreground = Platform.OS === 'ios' ? AppState.addEventListener('change', (state) => {
      if (state === 'background') wasBackgrounded = true;
      if (state !== 'active' || !wasBackgrounded) return;
      wasBackgrounded = false;
      resumeRequested += 1;
      void tick();
    }) : null;
    return () => {
      cancelled = true;
      clearInterval(interval);
      foreground?.remove();
      void enqueuePresence(() => client.leavePresence()).catch(() => {});
    };
  }, [client, enqueuePresence, publicLive, requestCurrentLocation, setError]);

  const handleNearbyToggle = React.useCallback(async () => {
    if (toggleInFlight.current) return;
    if (publicLive) {
      setPublicLive(false);
      setShareLocation(false);
      return;
    }
    if (!eligibility.current.routeEligible) return;
    const routeVersion = eligibility.current.routeVersion;
    const canJoin = () => mounted.current && !eligibility.current.activeRide && !eligibility.current.lockedForSafety
      && eligibility.current.routeEligible && eligibility.current.routeVersion === routeVersion;
    toggleInFlight.current = true;
    setNearbyJoinStatus('Checking your account…');
    const publishIssue = Platform.OS === 'ios' ? beginActionIssue?.('nearby-join') : undefined;
    const explain = (title: string, message: string, tone: MapActionIssue['tone'] = 'error') => {
      if (publishIssue) publishIssue({ tone, message });
      else Alert.alert(title, message);
    };
    try {
      if (eligibility.current.lockedForSafety) {
        explain('Nearby Voice unavailable while moving', 'Stop safely before joining Nearby Voice. You can always leave or mute an active voice session while riding.', 'warning');
        return;
      }
      if (!canJoin()) return;
      try {
        const identity = await client.getMe();
        if (!canJoin()) return;
        if (!identity.emailVerified) {
          explain('Verify your email', 'Verify your Rider Comms email before joining Nearby Voice.', 'warning');
          return;
        }
      } catch {
        if (!canJoin()) return;
        explain('Nearby Voice unavailable', 'Couldn’t check your account. Check your connection and try again.');
        return;
      }
      try {
        setNearbyJoinStatus('Checking microphone…');
        await preflightVoiceMicrophone();
      } catch (microphoneError) {
        if (!canJoin()) return;
        explain('Microphone unavailable', microphoneErrorMessage(microphoneError));
        return;
      }

      let enabledSharing = false;
      let attemptedPresence = false;
      try {
        if (!canJoin()) return;
        setNearbyJoinStatus('Getting your location…');
        const location = await (Platform.OS === 'ios'
          ? requestCurrentLocation(false, Location.Accuracy.High, false, 'request', true)
          : requestCurrentLocation(false, Location.Accuracy.High, false));
        if (!canJoin()) return;
        if (!location || !Number.isFinite(location.accuracyMeters) || location.accuracyMeters < 0 || location.accuracyMeters > 100) {
          explain('Nearby Voice unavailable', 'Waiting for an accurate GPS fix. Check location access and try again.', 'warning');
          return;
        }
        // Persist consent before the first presence write. Do not display a
        // live session until the server has accepted an actual location fix.
        setNearbyJoinStatus('Turning on Nearby Voice…');
        await client.updateProfile(riderId, { shareLocation: true });
        enabledSharing = !shareLocation;
        if (!canJoin()) throw new Error('nearby_join_cancelled');
        const { lat, lon, accuracyMeters, recordedAt } = location;
        const response = await enqueuePresence(async () => {
          if (!canJoin()) throw new Error('nearby_join_cancelled');
          attemptedPresence = true;
          return client.updatePresence(lat, lon, accuracyMeters, recordedAt);
        });
        if (!canJoin()) throw new Error('nearby_join_cancelled');
        setShareLocation(true);
        setRidersInZone(response.inZoneWith);
        setError(null);
        setPublicLive(true);
      } catch (error) {
        if (attemptedPresence) {
          await enqueuePresence(() => client.leavePresence()).catch(() => {});
        }
        if (enabledSharing) {
          await client.updateProfile(riderId, { shareLocation: false }).catch(() => {});
        }
        if (!canJoin()) return;
        const code = error instanceof ApiError && typeof error.body === 'object' && error.body && 'error' in error.body
          ? String(error.body.error) : '';
        const staleFix = code === 'location fix timestamp is stale or invalid' || code === 'out_of_order_location_fix';
        explain(
          'Nearby Voice unavailable',
          staleFix ? 'Couldn’t get a fresh location. Check location access and try again.'
            : 'Couldn’t turn on Nearby Voice. Check your connection and try again.',
          staleFix ? 'warning' : 'error',
        );
      }
    } finally {
      toggleInFlight.current = false;
      if (mounted.current) setNearbyJoinStatus(null);
    }
  }, [beginActionIssue, client, enqueuePresence, publicLive, requestCurrentLocation, riderId, setError, setShareLocation, shareLocation]);

  return { publicLive, ridersInZone, nearbyJoinStatus: routeEligible ? nearbyJoinStatus : null, nearbyResumeVersion, handleNearbyToggle };
}
