import Constants from 'expo-constants';
import { requireOptionalNativeModule } from 'expo-modules-core';
import type { NativeRiderPasskeys, PasskeyCredential } from './nativeRiderPasskeys';

const passkeyModule = requireOptionalNativeModule<{
  authorize: (rp: string, challenge: string, userId: string | null, userName: string | null) => Promise<PasskeyCredential | { cancelled: true }>;
}>('RiderPasskeys');
const configuredRP = Constants.expoConfig?.extra?.riderPasskeyRP as string | undefined;

export const nativeRiderPasskeys: NativeRiderPasskeys = {
  available: () => Boolean(passkeyModule && configuredRP),
  async authorize(options, purpose) {
    const registration = purpose === 'register';
    const rp = registration ? options.rp?.id : options.rpId;
    if (!passkeyModule || !configuredRP || rp !== configuredRP || !/^[A-Za-z0-9_-]{43}$/.test(options.challenge)
        || (registration && (!options.user?.id || !options.user.name))) throw new Error('Passkey configuration is unavailable.');
    const result = await passkeyModule.authorize(rp, options.challenge, registration ? options.user!.id : null, registration ? options.user!.name : null);
    return 'cancelled' in result ? null : result;
  },
};
