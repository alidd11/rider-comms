import { isSafeRiderStorageId } from './createDraftKey.ts';
import type { SocialLocalLease } from './socialLocalCache';

type Storage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<unknown>;
  removeItem(key: string): Promise<unknown>;
};

/** Browser data remains account-scoped preview storage, not an encrypted
 * native vault. Its leases nevertheless expire on logout/account switches. */
export function createBrowserLocalCache(storage: Storage) {
  let active: SocialLocalLease | null = null;
  let generation = 0;
  function activateLocalAccount(account: string | null): void {
    if (active?.account === account) return;
    active = null;
    ++generation;
    if (account !== null) {
      if (!isSafeRiderStorageId(account)) throw Error('Invalid Rider Comms account identifier');
      active = { account, generation };
    }
  }
  function localLease(account: string): SocialLocalLease {
    if (!active || active.account !== account) throw Error('Private cache unavailable');
    return active;
  }
  function assertLocalLease(lease: SocialLocalLease): void {
    if (active !== lease) throw Error('Private cache unavailable');
  }
  function assertKey(account: string, key: string): void {
    if (!isSafeRiderStorageId(account) || !key.endsWith('/' + account))
      throw Error('Private cache unavailable');
  }
  async function readLocalRecord(lease: SocialLocalLease, key: string): Promise<string | null> {
    assertLocalLease(lease); assertKey(lease.account, key);
    const value = await storage.getItem(key);
    assertLocalLease(lease);
    return value;
  }
  async function writeLocalRecord(lease: SocialLocalLease, key: string, value: string): Promise<void> {
    assertLocalLease(lease); assertKey(lease.account, key);
    await storage.setItem(key, value);
    assertLocalLease(lease);
  }
  async function removeLocalRecord(lease: SocialLocalLease, key: string): Promise<void> {
    assertLocalLease(lease); assertKey(lease.account, key);
    await storage.removeItem(key);
    assertLocalLease(lease);
  }
  /** Explicit post-server-deletion cleanup. Does not reactivate the deleted
   * account or invalidate a different rider's currently active lease. */
  async function forgetLocalAccount(account: string, keys: readonly string[]): Promise<void> {
    keys.forEach(key => assertKey(account, key));
    if (active?.account === account) activateLocalAccount(null);
    const results = await Promise.allSettled(keys.map(key => storage.removeItem(key)));
    if (results.some(result => result.status === 'rejected')) throw Error('Local draft cleanup incomplete');
  }
  return { activateLocalAccount, localLease, assertLocalLease, readLocalRecord, writeLocalRecord, removeLocalRecord, forgetLocalAccount };
}
