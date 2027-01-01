import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import { riderPrivateCache } from './privateCache';
import { createStagedDeviceTrust } from './stagedDeviceTrust';

const options={keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY};
/** Internal staging only; no production call or fallback to v1 pins. The
 * Social app needs its own independent sandbox/adapter before activation. */
export const stagedRiderDeviceTrust=createStagedDeviceTrust({
  audience:'rider-comms',
  lease:account=>riderPrivateCache.lease(account),
  get:key=>SecureStore.getItemAsync(key,options),
  set:(key,value)=>SecureStore.setItemAsync(key,value,options),
  remove:key=>SecureStore.deleteItemAsync(key,options),
  sha256:value=>Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256,value,{encoding:Crypto.CryptoEncoding.HEX}),
});
