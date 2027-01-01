import { digest, CryptoDigestAlgorithm } from 'expo-crypto';

/** Platform provider for exactly the public TLS bytes (not MLS HashReference).
 * No native MLS provider or product call is wired here. */
export async function sha256PublicKeyPackage(bytes:Uint8Array):Promise<Uint8Array>{
  return new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256,new Uint8Array(bytes)));
}
