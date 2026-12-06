import * as AppleAuthentication from 'expo-apple-authentication';
import type { AppleNativeProof } from './appleAuthorizationFlow';
import type { NativeAppleOptions } from './nativeAppleAuthorization';

/** Use Apple's native sheet. The account and credential are verified by Rider Comms' server. */
export const nativeAppleAuthorization = {
  available: () => AppleAuthentication.isAvailableAsync(),
  async authorize({ nonce, state, requestEmail }: NativeAppleOptions): Promise<AppleNativeProof> {
    const { state: returnedState, identityToken, authorizationCode } = await AppleAuthentication.signInAsync({
      nonce,
      state,
      requestedScopes: requestEmail ? [AppleAuthentication.AppleAuthenticationScope.EMAIL] : [],
    });
    return { state: returnedState, identityToken, authorizationCode };
  },
};
