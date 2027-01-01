import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import { riderPrivateCache } from './privateCache';
import { createPeerTrust } from './peerTrust';

const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
/** Deliberately separate from migratable cache data. No plaintext fallback,
 * no UI activation; attach only to authenticated native custody + MLS later. */
export const riderPeerTrust = createPeerTrust({
  lease: account => riderPrivateCache.lease(account),
  get: key => SecureStore.getItemAsync(key, options),
  set: (key, value) => SecureStore.setItemAsync(key, value, options),
  remove: key => SecureStore.deleteItemAsync(key, options),
  sha256: text => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text, { encoding: Crypto.CryptoEncoding.HEX }),
});
