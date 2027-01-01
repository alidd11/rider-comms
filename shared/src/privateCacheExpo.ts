import { createPrivateCacheVault, type PrivateCacheSecrets, type PrivateCacheStorage } from './privateCacheVault.ts';

// SDK 58 Expo Crypto typed subset. Provider stays injected so the shared
// package does not import native modules or acquire another crypto backend.
interface ExpoKey { encoded(encoding: 'hex'): Promise<string>; }
interface ExpoSeal { combined(encoding: 'base64'): Promise<string>; }
export interface PrivateCacheExpoCrypto<K extends ExpoKey, S extends ExpoSeal> {
  AESEncryptionKey: { generate(size: 256): Promise<K>; import(encoded: string, encoding: 'hex'): Promise<K> };
  AESSealedData: { fromCombined(value: string, config: { ivLength: 12; tagLength: 16 }): S };
  aesEncryptAsync(data: Uint8Array, key: K, options: { nonce: { length: 12 }; tagLength: 16; additionalData: Uint8Array }): Promise<S>;
  aesDecryptAsync(sealed: S, key: K, options: { output: 'bytes'; additionalData: Uint8Array }): Promise<Uint8Array>;
  randomUUID(): string;
}
// UTF-16LE code units preserve arbitrary JSON strings without relying on
// a global TextEncoder/TextDecoder implementation in Hermes.
function toBytes(value: string): Uint8Array {
  const bytes = new Uint8Array(value.length * 2);
  for (let i = 0; i < value.length; i++) {
    const n = value.charCodeAt(i);
    bytes[2 * i] = n & 255; bytes[2 * i + 1] = n >>> 8;
  }
  return bytes;
}
function fromBytes(bytes: Uint8Array): string {
  if (bytes.length % 2 !== 0 || bytes.length > 2_000_000) throw new Error('Private cache unavailable');
  let result = '';
  for (let i = 0; i < bytes.length; i += 2) result += String.fromCharCode(bytes[i] | bytes[i + 1] << 8);
  return result;
}
export function createPrivateCacheExpo<K extends ExpoKey, S extends ExpoSeal>(storage: PrivateCacheStorage, secret: PrivateCacheSecrets, native: PrivateCacheExpoCrypto<K,S>, namespace: string) {
  return createPrivateCacheVault({ storage, secret, crypto: {
    generateKey: async () => (await native.AESEncryptionKey.generate(256)).encoded('hex'),
    randomId: async () => native.randomUUID(),
    seal: async (plaintext, key, aad) => {
      const bytes = toBytes(plaintext);
      try {
        const sealed = await native.aesEncryptAsync(bytes, await native.AESEncryptionKey.import(key, 'hex'), {
          nonce: { length: 12 }, tagLength: 16, additionalData: toBytes(aad),
        });
        return sealed.combined('base64');
      } finally { bytes.fill(0); }
    },
    open: async (ciphertext, key, aad) => {
      const decrypted = await native.aesDecryptAsync(native.AESSealedData.fromCombined(ciphertext,{ ivLength: 12, tagLength: 16 }), await native.AESEncryptionKey.import(key, 'hex'), { output: 'bytes', additionalData: toBytes(aad) });
      try { return fromBytes(decrypted); } finally { decrypted.fill(0); }
    },
  } }, namespace);
}
