import { generateKeyPairSync, randomBytes, randomUUID, sign, verify } from 'node:crypto';
import { PRIVATE_DEVICE_DIRECTORY_PROTOCOL, type PrivateDirectoryChallenge } from '../../src/auth/privateDeviceContract';

const keys = generateKeyPairSync('ed25519');
const publicKey = keys.publicKey.export({ format: 'jwk' }).x!;
const account = 'synthetic-rider';
const challenge: PrivateDirectoryChallenge = { protocol: PRIVATE_DEVICE_DIRECTORY_PROTOCOL, riderId: account,
  deviceId: randomUUID(), kind: 'ride', targetId: 'synthetic-ride', challengeId: randomUUID(), nonce: randomBytes(32).toString('base64url') };
const transcript = Buffer.from(JSON.stringify([challenge.protocol, account, challenge.deviceId, challenge.kind,
  challenge.targetId, challenge.challengeId, challenge.nonce]));

afterEach(() => jest.restoreAllMocks());

test('unsupported or old native module cannot sign a directory challenge', async () => {
  const { nativePrivateDevice } = jest.requireActual<typeof import('../../src/auth/nativePrivateDevice')>('../../src/auth/nativePrivateDevice.ts');
  expect(nativePrivateDevice.directoryAvailable()).toBe(false);
  await expect(nativePrivateDevice.signDirectoryChallenge(account,challenge,publicKey)).rejects.toThrow();
  const expo = jest.requireMock<typeof import('expo-modules-core')>('expo-modules-core');
  const original = expo.requireOptionalNativeModule;
  jest.spyOn(expo,'requireOptionalNativeModule').mockImplementation(name => name === 'RiderPrivateDevice'
    ? { prepareBootstrapKey: jest.fn() } : original(name));
  const { nativePrivateDevice: old } = jest.requireActual<typeof import('../../src/auth/nativePrivateDevice.ios')>('../../src/auth/nativePrivateDevice.ios');
  expect(old.directoryAvailable()).toBe(false); expect(old.available()).toBe(true);
  await expect(old.signDirectoryChallenge(account,challenge,publicKey)).rejects.toThrow();
});

test('operation-specific native arguments match exact Ed25519 transcript, no bootstrap/fallback', async () => {
  const expo = jest.requireMock<typeof import('expo-modules-core')>('expo-modules-core');
  const original = expo.requireOptionalNativeModule;
  const prepare = jest.fn();
  const bootstrap = jest.fn();
  const signed=sign(null,transcript,keys.privateKey).toString('base64url');
  const proof = jest.fn().mockImplementation(async (...args:string[]) => {
    const [a,d,k,t,c,n,expected] = args;
    expect(expected).toBe(publicKey);
    const encoded=Buffer.from(JSON.stringify([PRIVATE_DEVICE_DIRECTORY_PROTOCOL,a,d,k,t,c,n]));
    return {publicKey,signature: sign(null,encoded,keys.privateKey).toString('base64url'), privateKey:'do not expose'};
  });
  jest.spyOn(expo,'requireOptionalNativeModule').mockImplementation(name => name === 'RiderPrivateDevice'
    ? { prepareBootstrapKey: prepare, signBootstrapChallenge: bootstrap, signDirectoryChallenge: proof } : original(name));
  // Module constant captures the bridge at import; use isolated module cache
  // since the prior test deliberately loaded the old native module.
  let adapter!: typeof import('../../src/auth/nativePrivateDevice.ios')['nativePrivateDevice'];
  jest.isolateModules(() => {
    adapter = jest.requireActual<typeof import('../../src/auth/nativePrivateDevice.ios')>('../../src/auth/nativePrivateDevice.ios').nativePrivateDevice;
  });
  expect(adapter.directoryAvailable()).toBe(true);
  const result = await adapter.signDirectoryChallenge(account,challenge,publicKey);
  expect(result).toEqual({publicKey,signature:signed});
  expect(verify(null, transcript,keys.publicKey,Buffer.from(result.signature,'base64url'))).toBe(true);
  expect(proof).toHaveBeenCalledWith(account,challenge.deviceId,challenge.kind,challenge.targetId,challenge.challengeId,challenge.nonce,publicKey);
  await expect(adapter.signDirectoryChallenge('other',challenge,publicKey)).rejects.toThrow();
  await expect(adapter.signDirectoryChallenge(account,{...challenge,nonce:'a'.repeat(43)},publicKey)).rejects.toThrow();
  await expect(adapter.signDirectoryChallenge(account,{...challenge,deviceId:'bad'},publicKey)).rejects.toThrow();
  await expect(adapter.signDirectoryChallenge(account,{...challenge,targetId:'bad\n'},publicKey)).rejects.toThrow();
  await expect(adapter.signDirectoryChallenge(account,challenge,'bad')).rejects.toThrow();
  expect(proof).toHaveBeenCalledTimes(1);
  proof.mockResolvedValueOnce({publicKey:randomBytes(32).toString('base64url'),signature:signed});
  await expect(adapter.signDirectoryChallenge(account,challenge,publicKey)).rejects.toThrow();
  proof.mockResolvedValueOnce({publicKey,signature:'bad'});
  await expect(adapter.signDirectoryChallenge(account,challenge,publicKey)).rejects.toThrow();
  proof.mockRejectedValueOnce(new Error('Keychain unavailable'));
  await expect(adapter.signDirectoryChallenge(account,challenge,publicKey)).rejects.toThrow();
  expect(prepare).not.toHaveBeenCalled();
  expect(bootstrap).not.toHaveBeenCalled();
});
