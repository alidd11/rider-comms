// Platform fallback. Expo's native Apple sheet is iOS-only in Rider Comms.
import type { AppleNativeProof } from './appleAuthorizationFlow';

export type NativeAppleOptions = { nonce: string; state: string; requestEmail: boolean };

export const nativeAppleAuthorization = {
  available: async (): Promise<boolean> => false,
  authorize: async (_options: NativeAppleOptions): Promise<AppleNativeProof> => {
    throw new Error('Apple sign-in is unavailable.');
  },
};
