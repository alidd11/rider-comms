import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import { createPrivateCacheExpo } from '../../../shared/src/privateCacheExpo.ts';
import type { PrivateCacheLease } from '../../../shared/src/privateCacheVault.ts';
import { isSafeRiderStorageId } from './createDraftKey';
import { nativeSocialStorageKey } from './socialCacheKeys';

const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const vault = createPrivateCacheExpo({
  getItem: key => AsyncStorage.getItem(nativeSocialStorageKey(key)),
  setItem: (key, value) => AsyncStorage.setItem(nativeSocialStorageKey(key), value),
  removeItem: key => AsyncStorage.removeItem(nativeSocialStorageKey(key)),
}, {
  get: key => SecureStore.getItemAsync(key, options),
  set: (key, value) => SecureStore.setItemAsync(key, value, options),
  remove: key => SecureStore.deleteItemAsync(key, options),
}, Crypto, 'social');
export type SocialLocalLease = PrivateCacheLease;
let active: SocialLocalLease | null = null;
export function activateLocalAccount(account: string | null): void {
  if (active?.account === account) return;
  vault.deactivate(active);
  active = null;
  if (account !== null) {
    if (!isSafeRiderStorageId(account)) throw Error('Invalid Rider Comms account identifier');
    active = vault.activate(account);
  }
}
export function localLease(account: string): SocialLocalLease {
  const lease = vault.lease(account);
  if (!lease) throw Error('Private cache unavailable');
  return lease;
}
export function assertLocalLease(lease: SocialLocalLease): void {
  if (vault.lease(lease.account) !== lease) throw Error('Private cache unavailable');
}
export const readLocalRecord = (lease: SocialLocalLease, key: string) => vault.read(lease, key);
export const writeLocalRecord = (lease: SocialLocalLease, key: string, value: string) => vault.write(lease, key, value);
export const removeLocalRecord = (lease: SocialLocalLease, key: string) => vault.remove(lease, key);
export async function forgetLocalAccount(account: string, keys: readonly string[]): Promise<void> {
  if (active?.account === account) activateLocalAccount(null);
  await vault.forget(account, keys);
}
