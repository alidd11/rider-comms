import * as React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { RiderProfile } from '@rider-comms/shared';
import { ApiError } from '../../src/api/client';
import type { RiderCommsClient } from '../../src/api/client';
import { SettingsProvider, useSettings } from '../../src/settings/SettingsContext';
import { riderPrivateCache } from '../../src/security/privateCache';

// Jest must load the isolated host fixture inside the hoisted factory.
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('expo-secure-store', () => require('../fixtures/privateCacheSecureStore.cjs'));
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('expo-crypto', () => require('../fixtures/privateCacheCrypto.cjs'));

// This suite drives both platform settings through the same provider.

const RIDER_ID = 'me';



let mockAuthValue: { riderId: string; client: Partial<RiderCommsClient> } | null = null;

jest.mock('../../src/auth/AuthContext', () => ({
  useAuth: () => mockAuthValue,
}));

function fakeProfile(overrides: Partial<RiderProfile> = {}): RiderProfile {
  return {
    riderId: RIDER_ID,
    displayName: 'Rider',
    handle: '@rider',
    avatarId: 'default',
    zoneTier: 'free',
    unitSystem: 'mi',
    notifyNearby: false,
    notifyInvites: false,
    notifyChat: false,
    notifyUpdates: true,
    shareLocation: false,
    instagramUsername: '',
    instagramVisibility: 'friends',
    tiktokUsername: '',
    tiktokVisibility: 'friends',
    bio: '',
    updatedAt: 0,
    ...overrides,
  };
}

async function renderSettings(client: Partial<RiderCommsClient>) {
  mockAuthValue = { riderId: RIDER_ID, client };
  return renderHook(() => useSettings(), {
    wrapper: ({ children }) => <SettingsProvider>{children}</SettingsProvider>,
  });
}

// Tests can seed an offline profile without changing the remote fixture.
async function seedCache(profile: Partial<RiderProfile>): Promise<void> {
  const { riderId: _id, updatedAt: _at, ...value } = fakeProfile(profile);
  await AsyncStorage.setItem(`@rider-comms/settings/profile/${RIDER_ID}`, JSON.stringify(value));
}

let lease: ReturnType<typeof riderPrivateCache.activate>;
const profileCacheKey = `@rider-comms/settings/profile/${RIDER_ID}`;
beforeEach(() => { lease = riderPrivateCache.activate(RIDER_ID); });

afterEach(async () => {
  await riderPrivateCache.read(lease, profileCacheKey).catch(() => undefined);
  riderPrivateCache.deactivate(lease);
  await AsyncStorage.clear();
  jest.requireMock('expo-secure-store').__resetPrivateCacheFixture();
});

test('loads the profile from the server and caches it locally', async () => {
  await seedCache({ displayName: 'Alex', handle: '@alex' });
  const client = {
    getProfile: jest.fn(async () => fakeProfile({ displayName: 'Alex', handle: '@alex' })),
  };
  const { result } = await renderSettings(client);

  await waitFor(() => expect(result.current.loaded).toBe(true));
  expect(result.current.displayName).toBe('Alex');
  expect(result.current.handle).toBe('@alex');

  await waitFor(async () => expect(await AsyncStorage.getItem(profileCacheKey)).toMatch(/^vault:1:/));
  const cipher = await AsyncStorage.getItem(profileCacheKey);
  expect(cipher).not.toContain('Alex');
  expect(JSON.parse((await riderPrivateCache.read(lease, profileCacheKey))!).displayName).toBe('Alex');
});

test('falls back to a cached profile when the server fetch fails', async () => {
  await AsyncStorage.setItem(
    `@rider-comms/settings/profile/${RIDER_ID}`,
    JSON.stringify({ displayName: 'Cached Rider' }),
  );
  const client = { getProfile: jest.fn(async () => { throw new Error('network down'); }) };
  const { result } = await renderSettings(client);

  await waitFor(() => expect(result.current.loaded).toBe(true));
  expect(result.current.displayName).toBe('Cached Rider');
});

test('optimistically applies a setting change and persists it to the server', async () => {
  const client = {
    getProfile: jest.fn(async () => fakeProfile()),
    updateProfile: jest.fn(async () => fakeProfile({ displayName: 'New Name' })),
  };
  const { result } = await renderSettings(client);
  await waitFor(() => expect(result.current.loaded).toBe(true));

  await act(() => {
    result.current.setDisplayName('New Name');
  });

  expect(result.current.displayName).toBe('New Name');
  await waitFor(() => expect(client.updateProfile).toHaveBeenCalledWith(RIDER_ID, { displayName: 'New Name' }));
  await waitFor(() => expect(result.current.saving).toBe(false));
});

test('rolls back an optimistic change and surfaces a specific alert when the handle is taken', async () => {
  await seedCache({ handle: '@original' });
  // client.updateProfile's rejection is deferred rather than immediate: a
  // mock that rejects on its very next microtask lets act() drain the
  // entire optimistic-update-then-rollback cycle before it even returns,
  // so there's no way to observe the transient optimistic state at all --
  // the assertion right after firing the action would just see the
  // already-settled (rolled-back) value.
  let rejectSave!: (error: unknown) => void;
  const saveAttempt = new Promise<RiderProfile>((_resolve, reject) => { rejectSave = reject; });
  const client = {
    getProfile: jest.fn(async () => { throw new Error('offline'); }),
    updateProfile: jest.fn(() => saveAttempt),
  };
  const { result } = await renderSettings(client);
  await waitFor(() => expect(result.current.handle).toBe('@original'));

  await act(() => {
    result.current.setHandle('@taken');
  });
  expect(result.current.handle).toBe('@taken');

  await act(async () => {
    rejectSave(new ApiError(409, { error: 'handle_taken' }));
    await saveAttempt.catch(() => undefined);
  });

  expect(result.current.handle).toBe('@original');
  expect(result.current.profileError).toBe('That handle is already in use. Choose another one.');
});

test('doesn’t roll back a field the rider has since changed again', async () => {
  await seedCache({ displayName: 'Original' });
  // The first save is deferred (see above) so the second edit can land
  // optimistically while it is still in flight -- proving the update is
  // superseded before its own save fails, rather than the two edits each
  // completing their whole round trip before the next one starts.
  let rejectFirstSave!: (error: unknown) => void;
  const firstSave = new Promise<RiderProfile>((_resolve, reject) => { rejectFirstSave = reject; });
  const client = {
    getProfile: jest.fn(async () => { throw new Error('offline'); }),
    updateProfile: jest.fn()
      .mockImplementationOnce(() => firstSave)
      .mockImplementationOnce(async () => fakeProfile({ displayName: 'Second edit' })),
  };
  const { result } = await renderSettings(client);
  await waitFor(() => expect(result.current.displayName).toBe('Original'));

  await act(() => {
    result.current.setDisplayName('First edit');
  });
  await act(() => {
    result.current.setDisplayName('Second edit');
  });
  expect(result.current.displayName).toBe('Second edit');

  await act(async () => {
    rejectFirstSave(new Error('network down'));
    await firstSave.catch(() => undefined);
  });

  // The first save's rollback guard sees displayName has since moved on to
  // 'Second edit' and skips reverting it.
  expect(result.current.displayName).toBe('Second edit');

  await waitFor(() => expect(client.updateProfile).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(result.current.saving).toBe(false));
  expect(result.current.displayName).toBe('Second edit');
});

test('resetAll clears local state and the server profile', async () => {
  await seedCache({ displayName: 'Custom Name' });
  const client = {
    getProfile: jest.fn(async () => fakeProfile({ displayName: 'Custom Name', handle: '@my_handle', zoneTier: 'premium', handleChangeAvailableAt: 100 })),
    updateProfile: jest.fn(async () => fakeProfile()),
  };
  const { result } = await renderSettings(client);
  await waitFor(() => expect(result.current.displayName).toBe('Custom Name'));

  await act(() => {
    result.current.resetAll();
  });

  expect(result.current.displayName).toBe('Rider');
  expect(result.current.handle).toBe('@my_handle');
  expect(result.current.zoneTier).toBe('premium');
  expect(result.current.handleChangeAvailableAt).toBe(100);
  await waitFor(() => expect(client.updateProfile).toHaveBeenCalled());
  expect(client.updateProfile).not.toHaveBeenCalledWith(RIDER_ID, expect.objectContaining({ handle: expect.anything() }));
  expect(client.updateProfile).not.toHaveBeenCalledWith(RIDER_ID, expect.objectContaining({ zoneTier: expect.anything() }));
  await waitFor(async () => expect(await AsyncStorage.getItem(profileCacheKey)).toBeNull());
});

test('migrates non-Apple iOS navigation choices, preserves Apple Maps and ignores unknown values', async () => {
  await seedCache({});
  await AsyncStorage.setItem(`@rider-comms/settings/navigation-provider/${RIDER_ID}`, 'waze');
  const { result } = await renderSettings({ getProfile: jest.fn(async () => fakeProfile()) });
  await waitFor(() => expect(result.current.navigationProvider).toBe('in_app'));

  await act(async () => { result.current.setNavigationProvider('apple_maps'); });
  expect(result.current.navigationProvider).toBe('apple_maps');
  expect(await AsyncStorage.getItem(`@rider-comms/settings/navigation-provider/${RIDER_ID}`)).toBe('apple_maps');

  await act(async () => { result.current.setNavigationProvider('mapquest' as never); });
  expect(result.current.navigationProvider).toBe('in_app');
});





test('normalises names, handles and social usernames before saving', async () => {
  await seedCache({});
  const updateProfile = jest.fn(async () => fakeProfile());
  const { result } = await renderSettings({ getProfile: jest.fn(async () => fakeProfile()), updateProfile });
  await waitFor(() => expect(result.current.loaded).toBe(true));

  await act(async () => {
    result.current.setDisplayName('   ');
    result.current.setHandle('  ');
    result.current.setInstagramUsername(' @moto_maya ');
    result.current.setTiktokUsername('@maya.rides');
    result.current.setBio('  Coast roads on Sundays. ');
  });
  await waitFor(() => expect(updateProfile).toHaveBeenCalledTimes(5));
  expect(updateProfile).toHaveBeenNthCalledWith(1, RIDER_ID, { displayName: 'Rider' });
  expect(updateProfile).toHaveBeenNthCalledWith(2, RIDER_ID, { handle: '@rider' });
  expect(updateProfile).toHaveBeenNthCalledWith(3, RIDER_ID, { instagramUsername: 'moto_maya' });
  expect(updateProfile).toHaveBeenNthCalledWith(4, RIDER_ID, { tiktokUsername: 'maya.rides' });
  expect(updateProfile).toHaveBeenNthCalledWith(5, RIDER_ID, { bio: 'Coast roads on Sundays.' });
});

test.each([
  [new ApiError(400, { error: 'handle must start with @' }), 'Use a handle that starts with @ and contains only letters, numbers, or underscores.'],
  [new Error('offline'), 'Your profile change couldn’t be saved. Check your connection and try again.'],
])('explains a failed save (%s) and rolls it back', async (error, message) => {
  await seedCache({ handle: '@alex' });
  const updateProfile = jest.fn(async () => { throw error; });
  const { result } = await renderSettings({ getProfile: jest.fn(async () => fakeProfile({ handle: '@alex' })), updateProfile });
  await waitFor(() => expect(result.current.loaded).toBe(true));

  await act(async () => { result.current.setHandle('@bad handle'); });
  await waitFor(() => expect(result.current.profileError).toBe(message));
  expect(result.current.handle).toBe('@alex');
  expect(result.current.saving).toBe(false);

  await act(async () => { result.current.clearProfileError(); });
  expect(result.current.profileError).toBeNull();
});

test('refreshProfile applies the server snapshot and updates the cache', async () => {
  await seedCache({ displayName: 'Alex' });
  const getProfile = jest.fn(async () => fakeProfile({ displayName: 'Alex' }));
  const { result } = await renderSettings({ getProfile });
  await waitFor(() => expect(result.current.loaded).toBe(true));

  getProfile.mockResolvedValueOnce(fakeProfile({ displayName: 'Alex (edited on another device)' }));
  await act(async () => { await result.current.refreshProfile(); });
  expect(result.current.displayName).toBe('Alex (edited on another device)');
  expect(JSON.parse((await riderPrivateCache.read(lease, profileCacheKey)) ?? '{}').displayName)
    .toBe('Alex (edited on another device)');
});

test('refreshProfile waits for a queued local save instead of overwriting it', async () => {
  await seedCache({ displayName: 'Alex' });
  let finishSave!: () => void;
  const updateProfile = jest.fn(() => new Promise<RiderProfile>((resolve) => { finishSave = () => resolve(fakeProfile({ displayName: 'Local edit' })); }));
  const getProfile = jest.fn(async () => fakeProfile({ displayName: 'Alex' }));
  const { result } = await renderSettings({ getProfile, updateProfile });
  await waitFor(() => expect(result.current.loaded).toBe(true));

  await act(async () => { result.current.setDisplayName('Local edit'); });
  getProfile.mockResolvedValue(fakeProfile({ displayName: 'Local edit' }));
  let refreshed = false;
  const refresh = result.current.refreshProfile().then(() => { refreshed = true; });
  await act(async () => { await Promise.resolve(); });
  expect(refreshed).toBe(false);

  await act(async () => { finishSave(); await refresh; });
  expect(result.current.displayName).toBe('Local edit');
});

test('falls back to defaults when stored preferences can’t be read', async () => {
  const originalGetItem = AsyncStorage.getItem;
  AsyncStorage.getItem = jest.fn(async () => { throw new Error('storage unavailable'); });
  try {
    const client = { getProfile: jest.fn(async () => fakeProfile()) };
    const { result } = await renderSettings(client);
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.navigationProvider).toBeTruthy();
    expect(result.current.routeAvoidance).toEqual({ highways: false, tolls: false, ferries: false });
  } finally {
    AsyncStorage.getItem = originalGetItem;
  }
});

test('saves units, social visibility and route options', async () => {
  const client = {
    getProfile: jest.fn(async () => fakeProfile()),
    updateProfile: jest.fn(async () => fakeProfile()),
  };
  const { result } = await renderSettings(client);
  await waitFor(() => expect(result.current.loaded).toBe(true));

  await act(() => {
    result.current.setUnitSystem('km');
    result.current.setAvatarId('helmet-blue');
    result.current.setInstagramVisibility('public');
    result.current.setTiktokVisibility('private');
    result.current.setRouteAvoidance({ highways: true, tolls: 'yes' as never, ferries: true });
  });

  await waitFor(() => expect(client.updateProfile).toHaveBeenCalledWith(RIDER_ID, { tiktokVisibility: 'private' }));
  expect(client.updateProfile).toHaveBeenCalledWith(RIDER_ID, { unitSystem: 'km' });
  expect(client.updateProfile).toHaveBeenCalledWith(RIDER_ID, { avatarId: 'helmet-blue' });
  expect(client.updateProfile).toHaveBeenCalledWith(RIDER_ID, { instagramVisibility: 'public' });
  expect(result.current.routeAvoidance).toEqual({ highways: true, tolls: false, ferries: true });
  expect(JSON.parse((await AsyncStorage.getItem(`@rider-comms/settings/route-avoidance/${RIDER_ID}`)) ?? 'null')).toEqual({ highways: true, tolls: false, ferries: true });
});

test('restores, normalises and clears future toll declarations without affecting other riders', async () => {
  await seedCache({});
  const key = `@rider-comms/settings/toll-exemptions/${RIDER_ID}`;
  await AsyncStorage.setItem(key, JSON.stringify(['dart_charge', 'london_ulez', 'invalid']));
  const otherRiderKey = '@rider-comms/settings/toll-exemptions/another-rider';
  await AsyncStorage.setItem(otherRiderKey, JSON.stringify(['blackwall_silvertown']));
  const updateProfile = jest.fn(async () => fakeProfile());
  const { result } = await renderSettings({
    getProfile: jest.fn(async () => fakeProfile()),
    updateProfile,
  });
  await waitFor(() => expect(result.current.tollExemptions).toEqual(['london_ulez', 'dart_charge']));

  await act(async () => {
    result.current.setTollExemptions(['london_congestion', 'london_congestion', 'dart_charge']);
  });
  expect(result.current.tollExemptions).toEqual(['london_congestion', 'dart_charge']);
  await waitFor(async () => {
    expect(JSON.parse((await AsyncStorage.getItem(key)) ?? 'null')).toEqual(['london_congestion', 'dart_charge']);
  });

  await act(() => { result.current.resetAll(); });
  expect(result.current.tollExemptions).toEqual([]);
  await waitFor(async () => { expect(await AsyncStorage.getItem(key)).toBeNull(); });
  expect(JSON.parse((await AsyncStorage.getItem(otherRiderKey)) ?? 'null')).toEqual(['blackwall_silvertown']);
  await waitFor(() => expect(updateProfile).toHaveBeenCalledWith(RIDER_ID, expect.objectContaining({ displayName: 'Rider' })));
});

test('a toll toggle before its saved list loads cannot overwrite stored exemptions', async () => {
  const key = `@rider-comms/settings/toll-exemptions/${RIDER_ID}`;
  await AsyncStorage.setItem(key, JSON.stringify(['london_ulez', 'dart_charge']));
  const originalGet = AsyncStorage.getItem;
  let finishRead!: (value: string | null) => void;
  AsyncStorage.getItem = jest.fn((storageKey: string) => storageKey === key
    ? new Promise<string | null>(resolve => { finishRead = resolve; })
    : originalGet(storageKey));
  const writeSpy = jest.mocked(AsyncStorage.setItem);
  // Keep the built-in storage mock installed; only clear its recorded calls.
  writeSpy.mockClear();
  try {
    const { result } = await renderSettings({ getProfile: jest.fn(async () => fakeProfile()) });
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.tollExemptionsLoaded).toBe(false);
    await act(() => { result.current.setTollExemptions(['london_congestion']); });
    expect(writeSpy).not.toHaveBeenCalledWith(key, expect.anything());
    await act(async () => { finishRead(JSON.stringify(['london_ulez', 'dart_charge'])); });
    await waitFor(() => expect(result.current.tollExemptionsLoaded).toBe(true));
    expect(result.current.tollExemptions).toEqual(['london_ulez', 'dart_charge']);
    await act(() => { result.current.setTollExemptions(['london_congestion']); });
    await waitFor(() => expect(writeSpy).toHaveBeenCalledWith(key, JSON.stringify(['london_congestion'])));
  } finally {
    AsyncStorage.getItem = originalGet;
  }
});

test('iPhone keeps a saved small motorcycle restriction and reloads a newly chosen pedal bike', async () => {
  const key = `@rider-comms/settings/vehicle/${RIDER_ID}`;
  await AsyncStorage.setItem(key, 'motorcycle_small');
  const client = { getProfile: jest.fn(async () => fakeProfile()), updateProfile: jest.fn() };
  const initial = await renderSettings(client);
  await waitFor(() => expect(initial.result.current.riderVehicleEligibility).toBe('motorcycle_small'));
  expect(initial.result.current.riderVehicle).toBe('motorcycle');
  await act(() => initial.result.current.setRiderVehicle('motorcycle'));
  expect(await AsyncStorage.getItem(key)).toBe('motorcycle_small');
  await act(() => initial.result.current.setRiderVehicle('pedal_bike'));
  expect(initial.result.current.riderVehicle).toBe('pedal_bike');
  expect(initial.result.current.riderVehicleEligibility).toBeNull();
  expect(await AsyncStorage.getItem(key)).toBe('pedal_bike');
  expect(client.updateProfile).not.toHaveBeenCalled();
  await initial.unmount();
  const reloaded = await renderSettings(client);
  await waitFor(() => expect(reloaded.result.current.riderVehicle).toBe('pedal_bike'));
});

test('an older vehicle preference read cannot overwrite a new rider selection', async () => {
  const key = `@rider-comms/settings/vehicle/${RIDER_ID}`;
  const originalGet = AsyncStorage.getItem;
  let finish!: (value: string) => void;
  AsyncStorage.getItem = jest.fn((storageKey: string) => storageKey === key
    ? new Promise<string>((resolve) => { finish = resolve; }) : originalGet(storageKey));
  try {
    const { result } = await renderSettings({ getProfile: async () => fakeProfile() });
    await act(() => result.current.setRiderVehicle('moped'));
    await act(async () => { finish('motorcycle_small'); });
    expect(result.current.riderVehicle).toBe('moped');
    expect(result.current.riderVehicleEligibility).toBeNull();
  } finally {
    AsyncStorage.getItem = originalGet;
  }
});

test('keeps device navigation preferences local and syncs account notification choices', async () => {
  await seedCache({ notifyUpdates: false });
  const client = {
    getProfile: jest.fn(async () => fakeProfile({ notifyUpdates: false })),
    updateProfile: jest.fn(async (id, changes) => {
      expect(id).toBe(RIDER_ID);
      return fakeProfile(changes);
    }),
  };
  const { result } = await renderSettings(client);
  await waitFor(() => expect(result.current.loaded).toBe(true));
  await act(() => {
    result.current.setSpokenDirections(false);
    result.current.setRiderVehicle('car');
  });
  expect(result.current.spokenDirections).toBe(false);
  expect(result.current.riderVehicle).toBe('car');
  expect(client.updateProfile).not.toHaveBeenCalled();
  await act(() => result.current.setNotifyInvites(true));
  await waitFor(() => expect(client.updateProfile).toHaveBeenCalledWith(RIDER_ID, { notifyInvites: true }));
  await act(() => result.current.setNotifyChat(true));
  await waitFor(() => expect(client.updateProfile).toHaveBeenCalledWith(RIDER_ID, { notifyChat: true }));
  await act(() => result.current.setNotifyUpdates(true));
  await waitFor(() => expect(client.updateProfile).toHaveBeenCalledWith(RIDER_ID, { notifyUpdates: true }));
});


test('a handle change saves cooldown on acknowledgement without overwriting other profile fields', async () => {
  const until = Date.now() + 60_000;
  const client = {
    getProfile: jest.fn(async () => fakeProfile({ handle: '@first', displayName: 'Keep this' })),
    updateProfile: jest.fn(async () => fakeProfile({ handle: '@second', handleChangeAvailableAt: until })),
  };
  const { result } = await renderSettings(client);
  await waitFor(() => expect(result.current.handle).toBe('@first'));
  await act(async () => { result.current.setHandle('@second'); });
  await waitFor(() => expect(result.current.handleChangeAvailableAt).toBe(until));
  expect(result.current.displayName).toBe('Keep this');
});

test('an upgrade clears only the signed-in rider’s old automatic-lock preference', async () => {
  const retired = ['@rider-comms/settings', 'ride-safe', RIDER_ID].join('/');
  const other = ['@rider-comms/settings', 'ride-safe', 'other-rider'].join('/');
  await AsyncStorage.setItem(retired, 'false');
  await AsyncStorage.setItem(other, 'true');
  await renderSettings({ getProfile: jest.fn(async () => fakeProfile()) });
  await waitFor(async () => expect(await AsyncStorage.getItem(retired)).toBeNull());
  expect(await AsyncStorage.getItem(other)).toBe('true');
});

test('an initial remote response cannot overwrite a newer local edit', async () => {
  await seedCache({ displayName: 'Original' });
  let resolve!: (value: RiderProfile) => void;
  const client = {
    getProfile: jest.fn(() => new Promise<RiderProfile>(r => { resolve = r; })),
    updateProfile: jest.fn(async () => fakeProfile({ displayName: 'Edited' })),
  };
  const { result } = await renderSettings(client);
  await waitFor(() => expect(result.current.displayName).toBe('Original'));
  await act(async () => { result.current.setDisplayName('Edited'); });
  await act(async () => { resolve(fakeProfile({ displayName: 'Original' })); });
  expect(result.current.displayName).toBe('Edited');
});

test('two failed optimistic writes roll back to the last acknowledged value', async () => {
  const client = {
    getProfile: jest.fn(async () => fakeProfile({ displayName: 'Original' })),
    updateProfile: jest.fn(async () => { throw new Error('offline'); }),
  };
  const { result } = await renderSettings(client);
  await waitFor(() => expect(result.current.displayName).toBe('Original'));
  await act(async () => {
    result.current.setDisplayName('First');
    result.current.setDisplayName('Second');
  });
  await waitFor(() => expect(result.current.saving).toBe(false));
  expect(result.current.displayName).toBe('Original');
});

test('does not restore plaintext injected into a previously protected profile record', async () => {
  await riderPrivateCache.write(lease, profileCacheKey, JSON.stringify({ displayName: 'Protected Rider' }));
  await AsyncStorage.setItem(profileCacheKey, JSON.stringify({ displayName: 'Stale plaintext' }));
  const { result } = await renderSettings({ getProfile: jest.fn(async () => { throw new Error('offline'); }) });
  await waitFor(() => expect(result.current.loaded).toBe(true));
  expect(result.current.displayName).not.toBe('Stale plaintext');
  expect(await riderPrivateCache.read(lease, profileCacheKey).catch(() => null)).toBeNull();
});

test('a failed reset rolls only unchanged account fields back, preserves newer edits, and never recreates local preferences', async () => {
  let rejectReset!: (error: unknown) => void;
  const reset = new Promise<RiderProfile>((_resolve, reject) => { rejectReset = reject; });
  const client = {
    getProfile: jest.fn(async () => fakeProfile({ displayName: 'Custom', bio: 'Current bio', notifyChat: true })),
    updateProfile: jest.fn()
      .mockImplementationOnce(() => reset)
      .mockResolvedValueOnce(fakeProfile({ displayName: 'Newer edit', bio: 'Current bio', notifyChat: true })),
  };
  const { result } = await renderSettings(client);
  await waitFor(() => expect(result.current.displayName).toBe('Custom'));
  await act(async () => { result.current.setSpokenDirections(false); });
  const spokenKey = `@rider-comms/settings/spoken-directions/${RIDER_ID}`;
  await waitFor(async () => expect(await AsyncStorage.getItem(spokenKey)).toBe('false'));
  await act(() => result.current.resetAll());
  expect(result.current.displayName).toBe('Rider');
  expect(result.current.bio).toBe('');
  await act(() => result.current.setDisplayName('Newer edit'));
  await act(async () => { rejectReset(new Error('offline')); await reset.catch(() => undefined); });
  await waitFor(() => expect(result.current.saving).toBe(false));
  expect(result.current.profileError).toBe('Couldn’t reset your settings. Check your connection and try again.');
  expect(result.current.displayName).toBe('Newer edit');
  expect(result.current.bio).toBe('Current bio');
  await waitFor(async () => expect(await AsyncStorage.getItem(spokenKey)).toBeNull());
});

test('a device preference write failure releases the storage queue and allows a newer preference to persist', async () => {
  const { result } = await renderSettings({ getProfile: async () => fakeProfile() });
  await waitFor(() => expect(result.current.loaded).toBe(true));
  const key = `@rider-comms/settings/spoken-directions/${RIDER_ID}`;
  const original = jest.mocked(AsyncStorage.setItem).getMockImplementation()!;
  const setItem = jest.spyOn(AsyncStorage, 'setItem').mockImplementation((storageKey, value) => {
    if (storageKey === key && value === 'false') return Promise.reject(new Error('storage unavailable'));
    return original(storageKey, value);
  });
  try {
    await act(async () => { result.current.setSpokenDirections(false); result.current.setSpokenDirections(true); });
    expect(result.current.spokenDirections).toBe(true);
    await waitFor(async () => expect(await AsyncStorage.getItem(key)).toBe('true'));
  } finally {
    setItem.mockImplementation(original);
  }
});

test('forgetting an isolated account removes its encrypted cache and prevents reactivation', async () => {
  const account = 'forgotten-fixture-account';
  const record = 'profile/' + account;
  const temporaryLease = riderPrivateCache.activate(account);
  await riderPrivateCache.write(temporaryLease, record, '{"name":"Fixture"}');
  expect(await AsyncStorage.getItem(record)).toMatch(/^vault:1:/);
  await riderPrivateCache.forget(account, [record]);
  expect(await AsyncStorage.getItem(record)).toBeNull();
  expect(() => riderPrivateCache.activate(account)).toThrow();
});
