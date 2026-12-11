export type PasskeyOptions = {
  challenge: string;
  rpId?: string;
  rp?: { id?: string };
  user?: { id: string; name: string };
};
export type PasskeyCredential = {
  id: string;
  rawId: string;
  type: 'public-key';
  response: Record<string, string>;
  clientExtensionResults: Record<string, never>;
};
export type NativeRiderPasskeys = {
  available: () => boolean;
  authorize: (options: PasskeyOptions, purpose: 'sign-in' | 'register') => Promise<PasskeyCredential | null>;
};
export const nativeRiderPasskeys: NativeRiderPasskeys = {
  available: () => false,
  authorize: async () => null,
};
