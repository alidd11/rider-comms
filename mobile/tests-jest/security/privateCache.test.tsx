import AsyncStorage from '@react-native-async-storage/async-storage';
import { recordRideHistory } from '../../src/ride/rideHistory';
import { riderPrivateCache } from '../../src/security/privateCache';
import { rideHistoryStorageKey } from '@rider-comms/shared';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- Jest hoists native module replacement before imports.
jest.mock('expo-secure-store', () => require('../fixtures/privateCacheSecureStore.cjs'));
// Run genuine AES-GCM in the host through the native provider's exact typed
// boundary, not the native OS implementation. No real account/device data.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Jest hoists native module replacement before imports.
jest.mock('expo-crypto', () => require('../fixtures/privateCacheCrypto.cjs'));

test('actual Rider recent ride writer encrypts legacy history and new entries, denies inactive writes', async () => {
  const account = 'fixture-rider';
  const lease = riderPrivateCache.activate(account);
  const record = rideHistoryStorageKey(account);
  const old = { endedAt: Date.now() - 120_000, durationMs: 120_000, riders: 1, distanceMeters: 99 };
  await AsyncStorage.setItem(record, JSON.stringify([old]));
  expect(await recordRideHistory(account, { ...old, endedAt: Date.now(), distanceMeters: 1234 })).toBe(true);
  const raw = await AsyncStorage.getItem(record);
  expect(raw).toMatch(/^vault:1:/);
  expect(raw).not.toContain('distanceMeters');
  expect(JSON.parse((await riderPrivateCache.read(lease, record))!)).toHaveLength(2);
  riderPrivateCache.deactivate(lease);
  expect(await recordRideHistory(account, { ...old, endedAt: Date.now() })).toBe(false);
  expect(await AsyncStorage.getItem(record)).toBe(raw);
});
