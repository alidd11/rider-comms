import { createHash as mockCreateHash } from 'node:crypto';

jest.mock('expo-crypto',()=>({
  CryptoDigestAlgorithm:{ SHA256:'SHA-256' },
  digest:jest.fn(async (algorithm:string, bytes:Uint8Array)=>{
    if(algorithm!=='SHA-256')throw new Error('unexpected algorithm');
    return Uint8Array.from(mockCreateHash('sha256').update(bytes).digest()).buffer;
  }),
}));
import { sha256PublicKeyPackage } from '../../src/auth/privateKeyPackageSha256';

test('platform adapter hashes exact bytes, not text or an MLS HashReference',async()=>{
  const bytes=new Uint8Array([0,255,1,127,42]);
  const hashed=await sha256PublicKeyPackage(bytes);
  expect(Buffer.from(hashed).toString('hex')).toBe(mockCreateHash('sha256').update(bytes).digest('hex'));
  const crypto=jest.requireMock('expo-crypto');
  expect(crypto.digest).toHaveBeenCalledWith('SHA-256',bytes);
  expect(crypto.digest.mock.calls[0][1]).not.toBe(bytes);
});
