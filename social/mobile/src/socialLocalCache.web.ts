// Browser preview retains its existing account-scoped storage (no claim of
// native key custody), but stale async session results are not authorized.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createBrowserLocalCache } from './browserLocalCache';

export const { activateLocalAccount, localLease, assertLocalLease, readLocalRecord,
  writeLocalRecord, removeLocalRecord, forgetLocalAccount } = createBrowserLocalCache(AsyncStorage);
