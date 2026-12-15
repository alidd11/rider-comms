import AsyncStorage from '@react-native-async-storage/async-storage';
import { parseRideSafeEnabled, rideSafeStorageKey } from '../rideSafePreference';

export { DEFAULT_RIDE_SAFE_ENABLED } from '../rideSafePreference';

export async function loadRideSafePreference(riderId: string): Promise<boolean> {
  return parseRideSafeEnabled(await AsyncStorage.getItem(rideSafeStorageKey(riderId)));
}

export function saveRideSafePreference(riderId: string, value: boolean): Promise<void> {
  return AsyncStorage.setItem(rideSafeStorageKey(riderId), String(value));
}

export function resetRideSafePreference(riderId: string): Promise<void> {
  return AsyncStorage.removeItem(rideSafeStorageKey(riderId));
}
