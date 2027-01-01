import { Alert, AppState, Platform } from 'react-native';
import type { AppStateStatus } from 'react-native';
import * as Location from 'expo-location';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { ApiError } from '../../src/api/client';
import type { RiderCommsClient } from '../../src/api/client';
import type { ActiveRide } from '../../src/ride/RideContext';
import { usePresence } from '../../src/screens/usePresence';

jest.mock('../../src/audio/microphone', () => ({
  preflightVoiceMicrophone: jest.fn(async () => undefined),
  microphoneErrorMessage: jest.fn(() => 'Microphone unavailable message'),
}));
import { preflightVoiceMicrophone } from '../../src/audio/microphone';

const FIX = { lat: 51.5, lon: -0.1, accuracyMeters: 5, recordedAt: 1_000 };

interface Props {
  client: Partial<RiderCommsClient>;
  activeRide: ActiveRide | null;
  shareLocation: boolean;
  setShareLocation: jest.Mock;
  canJoinFromMap: boolean;
  riderId: string;
  requestCurrentLocation: jest.Mock;
  setError: jest.Mock;
  routeEligible?: boolean;
  beginActionIssue?: jest.Mock;
}

async function renderPresence(overrides: Partial<Props> = {}) {
  const props: Props = {
    activeRide: null,
    shareLocation: true,
    setShareLocation: jest.fn(),
    canJoinFromMap: true,
    riderId: 'me',
    requestCurrentLocation: jest.fn(async () => FIX),
    setError: jest.fn(),
    ...overrides,
    client: {
      updatePresence: jest.fn(async () => ({ inZoneWith: [], transitions: [], radiusMiles: 1 })),
      leavePresence: jest.fn(async () => ({})),
      getMe: jest.fn(async () => ({ riderId: 'me', username: 'me', emailVerified: true })),
      updateProfile: jest.fn(async () => ({}) as never),
      ...overrides.client,
    },
  };

  return { props, ...await renderHook(
    (p: Props) => usePresence(
      p.client as RiderCommsClient,
      p.activeRide,
      p.shareLocation,
      p.setShareLocation,
      p.canJoinFromMap,
      p.riderId,
      p.requestCurrentLocation,
      p.setError,
      p.routeEligible,
      p.beginActionIssue,
    ),
    { initialProps: props },
  ) };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('polls presence while live and reports who is in zone', async () => {
  const client = {
    updatePresence: jest.fn(async () => ({ inZoneWith: ['a', 'b'], transitions: [], radiusMiles: 1 })),
  };
  const requestCurrentLocation = jest.fn(async () => FIX);
  const { result } = await renderPresence({ client, requestCurrentLocation });

  await act(async () => {
    await result.current.handleNearbyToggle();
  });

  await waitFor(() => expect(result.current.ridersInZone).toEqual(['a', 'b']));
  expect(requestCurrentLocation).toHaveBeenCalledWith(false, Location.Accuracy.High, false, 'request', true);
  expect(client.updatePresence).toHaveBeenCalledWith(FIX.lat, FIX.lon, FIX.accuracyMeters, FIX.recordedAt);
  // Only the explicit Go Live action may request permission. Later ticks
  // must not interrupt the rider with a prompt when permission is lost.
  await act(async () => { jest.advanceTimersByTime(8_000); });
  expect(requestCurrentLocation).toHaveBeenNthCalledWith(2, false, Location.Accuracy.High, false, 'check');

});

test('shows the GPS wait instead of implying Nearby is already live', async () => {
  let finish!: (value: typeof FIX) => void;
  const request = jest.fn(() => new Promise<typeof FIX>((resolve) => { finish = resolve; }));
  const { result } = await renderPresence({ requestCurrentLocation: request });
  let joining!: Promise<void>;
  await act(async () => { joining = result.current.handleNearbyToggle(); });
  expect(result.current.nearbyJoinStatus).toBe('Getting your location…');
  expect(result.current.publicLive).toBe(false);
  await act(async () => { finish(FIX); await joining; });
  expect(result.current.nearbyJoinStatus).toBeNull();
  expect(result.current.publicLive).toBe(true);
});

test('iPhone resumes presence immediately, and prompts voice only after a fresh fix is accepted', async () => {
  let change!: (state: AppStateStatus) => void;
  const remove = jest.fn();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    change = listener as (state: AppStateStatus) => void;
    return { remove };
  });
  const accepted = { inZoneWith: ['peer'], transitions: [], radiusMiles: 1 };
  let finish!: (value: typeof accepted) => void;
  const updatePresence = jest.fn(async () => accepted);
  updatePresence.mockResolvedValueOnce(accepted);
  updatePresence.mockImplementationOnce(() => new Promise<typeof accepted>((resolve) => { finish = resolve; }));
  const { result, props } = await renderPresence({ client: { updatePresence } });
  await act(async () => { await result.current.handleNearbyToggle(); });
  expect(result.current.nearbyResumeVersion).toBe(0);
  await act(async () => { change('inactive'); change('active'); });
  expect(updatePresence).toHaveBeenCalledTimes(1);
  await act(async () => { change('background'); change('active'); });
  expect(updatePresence).toHaveBeenCalledTimes(2);
  expect(props.requestCurrentLocation).toHaveBeenLastCalledWith(false, Location.Accuracy.High, false, 'check');
  expect(result.current.nearbyResumeVersion).toBe(0);
  await act(async () => { finish(accepted); });
  expect(result.current.ridersInZone).toEqual(['peer']);
  expect(result.current.nearbyResumeVersion).toBe(1);
  await act(async () => { await result.current.handleNearbyToggle(); });
  expect(remove).toHaveBeenCalled();
});

test('a return during a suspended location request queues a fresh check after it', async () => {
  let change!: (state: AppStateStatus) => void;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    change = listener as (state: AppStateStatus) => void;
    return { remove: jest.fn() };
  });
  let finish!: (value: typeof FIX) => void;
  const request = jest.fn(async () => FIX)
    .mockResolvedValueOnce(FIX)
    .mockImplementationOnce(() => new Promise<typeof FIX>((resolve) => { finish = resolve; }));
  const { result, props } = await renderPresence({ requestCurrentLocation: request });
  await act(async () => { await result.current.handleNearbyToggle(); });
  await act(async () => { jest.advanceTimersByTime(8_000); });
  await act(async () => { change('background'); change('active'); });
  expect(props.client.updatePresence).toHaveBeenCalledTimes(1);
  expect(result.current.nearbyResumeVersion).toBe(0);
  await act(async () => { finish(FIX); });
  expect(request).toHaveBeenCalledTimes(3);
  expect(result.current.nearbyResumeVersion).toBe(1);
});

test('Android keeps the existing join location call and timer', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const { result, props } = await renderPresence();
  await act(async () => { await result.current.handleNearbyToggle(); });
  expect(props.requestCurrentLocation).toHaveBeenCalledWith(false, Location.Accuracy.High, false);
});

test('leaves presence and clears the zone as soon as it stops being live', async () => {
  const client = { leavePresence: jest.fn(async () => ({})) };
  const { result } = await renderPresence({ client, shareLocation: true });

  await act(async () => {
    await result.current.handleNearbyToggle();
  });
  await waitFor(() => expect(result.current.publicLive).toBe(true));

  await act(async () => {
    await result.current.handleNearbyToggle();
  });

  expect(result.current.publicLive).toBe(false);
  expect(result.current.ridersInZone).toEqual([]);
  expect(client.leavePresence).toHaveBeenCalled();
});

test('ends the live session when shareLocation is turned off elsewhere', async () => {
  const { result, rerender, props } = await renderPresence({ shareLocation: true });

  await act(async () => {
    await result.current.handleNearbyToggle();
  });
  await waitFor(() => expect(result.current.publicLive).toBe(true));

  await rerender({ ...props, shareLocation: false });

  await waitFor(() => expect(result.current.publicLive).toBe(false));
});

test('ends the live session when a private ride starts', async () => {
  const { result, rerender, props } = await renderPresence();

  await act(async () => {
    await result.current.handleNearbyToggle();
  });
  await waitFor(() => expect(result.current.publicLive).toBe(true));

  await rerender({ ...props, activeRide: { rideId: 'r1' } as unknown as ActiveRide });

  await waitFor(() => expect(result.current.publicLive).toBe(false));
});

test('says it can’t reach Rider Comms, never the raw error, and stays live when a presence tick gets no answer', async () => {
  const setError = jest.fn();
  const client = { updatePresence: jest.fn(async (): Promise<Awaited<ReturnType<RiderCommsClient['updatePresence']>>> => { throw new Error('network down'); }) };
  client.updatePresence.mockImplementationOnce(async () => ({ inZoneWith: [], transitions: [], radiusMiles: 1 }));
  const { result } = await renderPresence({ client, setError });

  await act(async () => {
    await result.current.handleNearbyToggle();
  });
  await act(async () => { jest.advanceTimersByTime(8_000); });

  await waitFor(() => expect(setError).toHaveBeenCalledWith('Couldn’t reach Rider Comms. Trying again shortly.'));
  expect(result.current.publicLive).toBe(true);
});

test('turns itself off when the server says location sharing is disabled', async () => {
  const setError = jest.fn();
  const client = {
    updatePresence: jest.fn(async (): Promise<Awaited<ReturnType<RiderCommsClient['updatePresence']>>> => {
      throw new ApiError(403, { error: 'location_sharing_disabled' });
    }),
  };
  client.updatePresence.mockImplementationOnce(async () => ({ inZoneWith: [], transitions: [], radiusMiles: 1 }));
  const { result } = await renderPresence({ client, setError });

  await act(async () => {
    await result.current.handleNearbyToggle();
  });
  await act(async () => { jest.advanceTimersByTime(8_000); });

  await waitFor(() => expect(result.current.publicLive).toBe(false));
  expect(setError).toHaveBeenCalledWith('Nearby location sharing is off. Tap Go live to enable it again.');
});

test('explains a rejected location jump and stays live so the next steady fix recovers', async () => {
  const setError = jest.fn();
  const client = {
    updatePresence: jest.fn(async (): Promise<Awaited<ReturnType<RiderCommsClient['updatePresence']>>> => {
      throw new ApiError(422, { error: 'implausible_location_jump' });
    }),
  };
  client.updatePresence.mockImplementationOnce(async () => ({ inZoneWith: [], transitions: [], radiusMiles: 1 }));
  const { result } = await renderPresence({ client, setError });

  await act(async () => {
    await result.current.handleNearbyToggle();
  });
  await act(async () => { jest.advanceTimersByTime(8_000); });

  await waitFor(() => expect(setError).toHaveBeenCalledWith('Your location jumped unexpectedly. Waiting for a steadier GPS fix.'));
  expect(result.current.publicLive).toBe(true);
});

test('a stale-fix refusal shows a readable message instead of the raw API error', async () => {
  const setError = jest.fn();
  const client = {
    updatePresence: jest.fn(async (): Promise<Awaited<ReturnType<RiderCommsClient['updatePresence']>>> => {
      throw new ApiError(400, { error: 'location fix timestamp is stale or invalid' });
    }),
  };
  client.updatePresence.mockImplementationOnce(async () => ({ inZoneWith: [], transitions: [], radiusMiles: 1 }));
  const { result } = await renderPresence({ client, setError });

  await act(async () => {
    await result.current.handleNearbyToggle();
  });
  await act(async () => { jest.advanceTimersByTime(8_000); });

  await waitFor(() => expect(setError).toHaveBeenCalledWith('Waiting for a fresh location. Trying again shortly.'));
  expect(result.current.publicLive).toBe(true);
});

test('explains a presence rate limit and stays live', async () => {
  const setError = jest.fn();
  const client = {
    updatePresence: jest.fn(async (): Promise<Awaited<ReturnType<RiderCommsClient['updatePresence']>>> => {
      throw new ApiError(429, { error: 'rate_limited' });
    }),
  };
  client.updatePresence.mockImplementationOnce(async () => ({ inZoneWith: [], transitions: [], radiusMiles: 1 }));
  const { result } = await renderPresence({ client, setError });

  await act(async () => {
    await result.current.handleNearbyToggle();
  });
  await act(async () => { jest.advanceTimersByTime(8_000); });

  await waitFor(() => expect(setError).toHaveBeenCalledWith('Nearby is updating too often. It will catch up in a moment.'));
  expect(result.current.publicLive).toBe(true);
});



test('go-live blocks with an alert when the email isn’t verified', async () => {
  const client = { getMe: jest.fn(async () => ({ riderId: 'me', username: 'me', emailVerified: false })) };
  const { result } = await renderPresence({ client });

  await act(async () => {
    await result.current.handleNearbyToggle();
  });

  expect(Alert.alert).toHaveBeenCalledWith('Verify your email', expect.any(String));
  expect(result.current.publicLive).toBe(false);
});

test('go-live blocks with an alert when the microphone preflight fails', async () => {
  (preflightVoiceMicrophone as jest.Mock).mockRejectedValueOnce(new Error('NotAllowedError'));
  const { result } = await renderPresence();

  await act(async () => {
    await result.current.handleNearbyToggle();
  });

  expect(Alert.alert).toHaveBeenCalledWith('Microphone unavailable', 'Microphone unavailable message');
  expect(result.current.publicLive).toBe(false);
});

test('go-live confirms shareLocation on the server before flipping local state', async () => {
  const setShareLocation = jest.fn();
  const client = { updateProfile: jest.fn(async () => ({}) as never) };
  const { result } = await renderPresence({ client, setShareLocation });

  await act(async () => {
    await result.current.handleNearbyToggle();
  });

  expect(client.updateProfile).toHaveBeenCalledWith('me', { shareLocation: true });
  expect(setShareLocation).toHaveBeenCalledWith(true);
  expect(result.current.publicLive).toBe(true);
});

test('go-live alerts and stays off when the server rejects the shareLocation update', async () => {
  const setShareLocation = jest.fn();
  const client = { updateProfile: jest.fn(async () => { throw new Error('403'); }) };
  const { result } = await renderPresence({ client, setShareLocation });

  await act(async () => {
    await result.current.handleNearbyToggle();
  });

  expect(Alert.alert).toHaveBeenCalledWith('Nearby Voice unavailable', expect.any(String));
  expect(setShareLocation).not.toHaveBeenCalled();
  expect(result.current.publicLive).toBe(false);
});

test('go-live explains when the account status can’t be checked', async () => {
  const client = { getMe: jest.fn(async () => { throw new Error('offline'); }) };
  const { result } = await renderPresence({ client });

  await act(async () => {
    await result.current.handleNearbyToggle();
  });

  expect(Alert.alert).toHaveBeenCalledWith('Nearby Voice unavailable', expect.stringContaining('Couldn’t check your account'));
  expect(result.current.publicLive).toBe(false);
});

test('does not go live when the first location fix is unavailable', async () => {
  const { result, props } = await renderPresence({ requestCurrentLocation: jest.fn(async () => null) });
  await act(async () => { await result.current.handleNearbyToggle(); });
  expect(result.current.publicLive).toBe(false);
  expect(props.client.updatePresence).not.toHaveBeenCalled();
  expect(props.client.updateProfile).not.toHaveBeenCalled();
  expect(Alert.alert).toHaveBeenCalledWith('Nearby Voice unavailable', expect.stringContaining('GPS'));
});

test('rolls back newly enabled sharing if the first presence write fails', async () => {
  const client = { updatePresence: jest.fn(async () => { throw new Error('network down'); }) };
  const { result, props } = await renderPresence({ client, shareLocation: false });
  await act(async () => { await result.current.handleNearbyToggle(); });
  expect(result.current.publicLive).toBe(false);
  expect(props.client.updateProfile).toHaveBeenNthCalledWith(1, 'me', { shareLocation: true });
  expect(props.client.updateProfile).toHaveBeenNthCalledWith(2, 'me', { shareLocation: false });
  expect(props.setShareLocation).not.toHaveBeenCalled();
});

test('slow GPS polling does not overlap subsequent refresh ticks', async () => {
  let resolveFix!: (fix: typeof FIX) => void;
  const requestCurrentLocation = jest.fn(async () => FIX)
    .mockImplementationOnce(async () => FIX)
    .mockImplementationOnce(() => new Promise<typeof FIX>((resolve) => { resolveFix = resolve; }));
  const { result, props } = await renderPresence({ requestCurrentLocation });
  await act(async () => { await result.current.handleNearbyToggle(); });
  await act(async () => { jest.advanceTimersByTime(24_000); });
  expect(requestCurrentLocation).toHaveBeenCalledTimes(2);
  expect(props.client.updatePresence).toHaveBeenCalledTimes(1);
  await act(async () => { resolveFix(FIX); });
  expect(props.client.updatePresence).toHaveBeenCalledTimes(2);
});


test('if the map loses focus during the account check, no microphone or location prompt can follow', async () => {
  let finish!: (value: { riderId: string; username: string; emailVerified: boolean }) => void;
  const getMe = jest.fn(() => new Promise<{ riderId: string; username: string; emailVerified: boolean }>((resolve) => { finish = resolve; }));
  const { result, props, rerender } = await renderPresence({ client: { getMe } });
  (preflightVoiceMicrophone as jest.Mock).mockClear();
  let joining!: Promise<void>;
  await act(async () => { joining = result.current.handleNearbyToggle(); });
  await rerender({ ...props, canJoinFromMap: false });
  await act(async () => { finish({ riderId: 'me', username: 'me', emailVerified: true }); await joining; });
  expect(preflightVoiceMicrophone).not.toHaveBeenCalled();
  expect(props.requestCurrentLocation).not.toHaveBeenCalled();
  expect(result.current.publicLive).toBe(false);
  expect(result.current.nearbyJoinStatus).toBeNull();
});

test('route-only Nearby does not ask for permissions or publish location before Start', async () => {
  jest.mocked(preflightVoiceMicrophone).mockClear();
  const { result, props, rerender } = await renderPresence({ routeEligible: false });
  await act(async () => { await result.current.handleNearbyToggle(); });
  expect(result.current.publicLive).toBe(false);
  expect(props.client.getMe).not.toHaveBeenCalled();
  expect(preflightVoiceMicrophone).not.toHaveBeenCalled();
  expect(props.client.updatePresence).not.toHaveBeenCalled();
  await rerender({ ...props, routeEligible: true });
  // Starting directions is not consent to join.
  expect(result.current.publicLive).toBe(false);
  expect(props.client.updatePresence).not.toHaveBeenCalled();
});

test('route-only Nearby leaves and stops polling when guidance ends', async () => {
  const { result, props, rerender } = await renderPresence({ routeEligible: true });
  await act(async () => { await result.current.handleNearbyToggle(); });
  expect(result.current.publicLive).toBe(true);
  await rerender({ ...props, routeEligible: false });
  expect(result.current.publicLive).toBe(false);
  expect(props.setShareLocation).toHaveBeenLastCalledWith(false);
  expect(props.client.leavePresence).toHaveBeenCalledTimes(2); // startup cleanup + one route-end leave
  await act(async () => { jest.advanceTimersByTime(24_000); });
  expect(props.client.updatePresence).toHaveBeenCalledTimes(1);
  await rerender({ ...props, routeEligible: true });
  expect(result.current.publicLive).toBe(false);
});

test('ending a route cancels a pending join even if another route starts before GPS replies', async () => {
  let reply!: (value: typeof FIX) => void;
  const requestCurrentLocation = jest.fn(() => new Promise<typeof FIX>(resolve => { reply = resolve; }));
  const { result, props, rerender } = await renderPresence({ routeEligible: true, requestCurrentLocation });
  let join!: Promise<void>;
  await act(async () => { join = result.current.handleNearbyToggle(); });
  await rerender({ ...props, routeEligible: false });
  await rerender({ ...props, routeEligible: true });
  await act(async () => { reply(FIX); await join; });
  expect(result.current.publicLive).toBe(false);
  expect(props.client.updateProfile).not.toHaveBeenCalled();
  expect(props.client.updatePresence).not.toHaveBeenCalled();
});

test.each([
  ['unverified email', { client: { getMe: jest.fn(async () => ({ emailVerified: false })) } }, 'warning', 'Verify your Rider Comms email'],
  ['account lookup failure', { client: { getMe: jest.fn(async () => { throw new Error('offline'); }) } }, 'error', 'Couldn’t check your account'],
  ['microphone failure', {}, 'error', 'Microphone unavailable message'],
  ['no fresh fix', { requestCurrentLocation: jest.fn(async () => null) }, 'warning', 'Waiting for an accurate GPS fix'],
  ['stale location', { client: { updatePresence: jest.fn(async () => { throw new ApiError(400, { error: 'out_of_order_location_fix' }); }) } }, 'warning', 'Couldn’t get a fresh location'],
  ['server rejection', { client: { updateProfile: jest.fn(async () => { throw new ApiError(503, {}); }) } }, 'error', 'Couldn’t turn on Nearby Voice'],
] as const)('iPhone uses the Nearby status callback for %s without showing a modal', async (reason, options, tone, copy) => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  if (reason === 'microphone failure') jest.mocked(preflightVoiceMicrophone).mockRejectedValueOnce(new Error('microphone denied'));
  const issue = jest.fn();
  const beginActionIssue = jest.fn(() => issue);
  const { result, props } = await renderPresence({ ...options as Partial<Props>, beginActionIssue });
  await act(async () => { await result.current.handleNearbyToggle(); });
  expect(beginActionIssue).toHaveBeenCalledWith('nearby-join');
  expect(issue).toHaveBeenCalledTimes(1);
  expect(issue).toHaveBeenCalledWith({ tone, message: expect.stringContaining(copy) });
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(result.current.publicLive).toBe(false);
  expect(result.current.nearbyJoinStatus).toBeNull();
  expect(props.setShareLocation).not.toHaveBeenCalled();
});

test('Android still uses the native Nearby alert even if a banner callback is passed', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const beginActionIssue = jest.fn();
  const { result } = await renderPresence({ client: { getMe: jest.fn(async () => ({ riderId: "me", username: "me", emailVerified: false })) }, beginActionIssue });
  await act(async () => { await result.current.handleNearbyToggle(); });
  expect(beginActionIssue).not.toHaveBeenCalled();
  expect(Alert.alert).toHaveBeenCalledWith('Verify your email', expect.any(String));
});

test('a periodic location miss displays the waiting message and recovers on the next fix', async () => {
  const requestCurrentLocation = jest.fn(async () => FIX).mockResolvedValueOnce(FIX);
  const { result, props } = await renderPresence({ requestCurrentLocation });
  await act(async () => { await result.current.handleNearbyToggle(); });
  expect(result.current.publicLive).toBe(true);
  requestCurrentLocation.mockResolvedValueOnce(null as unknown as typeof FIX);
  await act(async () => { await jest.advanceTimersByTimeAsync(8_000); });
  expect(props.setError).toHaveBeenLastCalledWith('Waiting for a fresh location. Trying again shortly.');
  await act(async () => { await jest.advanceTimersByTimeAsync(8_000); });
  expect(props.setError).toHaveBeenLastCalledWith(null);
});
