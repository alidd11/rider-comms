import { generateKeyPairSync, randomBytes, sign, verify } from 'node:crypto';
import { PRIVATE_DEVICE_BOOTSTRAP_PROTOCOL } from '../../src/auth/privateDeviceContract';

const account = 'synthetic-rider';
const challenge = randomBytes(32).toString('base64url');
const request = { riderId: account, protocol: PRIVATE_DEVICE_BOOTSTRAP_PROTOCOL, challenge };
const keys = generateKeyPairSync('ed25519');
const publicKey = keys.publicKey.export({ format: 'jwk' }).x!;
const transcript = Buffer.from(JSON.stringify([PRIVATE_DEVICE_BOOTSTRAP_PROTOCOL, account, challenge, publicKey]), 'utf8');
const signed = sign(null, transcript, keys.privateKey).toString('base64url');

afterEach(() => jest.restoreAllMocks());

test('non-iOS path cannot bootstrap or sign a device', async () => {
  const { nativePrivateDevice: unavailableModule } = jest.requireActual<typeof import('../../src/auth/nativePrivateDevice')>('../../src/auth/nativePrivateDevice.ts');
  expect(unavailableModule.available()).toBe(false);
  await expect(unavailableModule.prepareBootstrapKey(account)).rejects.toThrow();
  await expect(unavailableModule.signBootstrapChallenge(account, request, publicKey)).rejects.toThrow();
});

test('iOS adapter binds verified account/challenge and returns only public proof', async () => {
  const prepare = jest.fn().mockResolvedValue(publicKey);
  const signProof = jest.fn().mockResolvedValue({ publicKey, signature: signed, privateKey: 'must not escape' });
  const expo = jest.requireMock<typeof import('expo-modules-core')>('expo-modules-core');
  const original = expo.requireOptionalNativeModule;
  jest.spyOn(expo, 'requireOptionalNativeModule').mockImplementation(name => name === 'RiderPrivateDevice'
    ? { prepareBootstrapKey: prepare, signBootstrapChallenge: signProof } : original(name));
  const { nativePrivateDevice } = jest.requireActual<typeof import('../../src/auth/nativePrivateDevice.ios')>(
    '../../src/auth/nativePrivateDevice.ios',
  );
  expect(nativePrivateDevice.available()).toBe(true);
  expect(await nativePrivateDevice.prepareBootstrapKey(account)).toBe(publicKey);
  expect(prepare).toHaveBeenCalledWith(account);
  const result = await nativePrivateDevice.signBootstrapChallenge(account, request, publicKey);
  expect(result).toEqual({ publicKey, signature: signed });
  expect(verify(null, transcript, keys.publicKey, Buffer.from(result.signature, 'base64url'))).toBe(true);
  await expect(nativePrivateDevice.signBootstrapChallenge('other-account', request, publicKey)).rejects.toThrow();
  await expect(nativePrivateDevice.signBootstrapChallenge(account, {...request, protocol: 'invalid'}, publicKey)).rejects.toThrow();
  await expect(nativePrivateDevice.signBootstrapChallenge(account, {...request, challenge: 'a'.repeat(43)}, publicKey)).rejects.toThrow();
  await expect(nativePrivateDevice.signBootstrapChallenge(account, request, 'invalid-key')).rejects.toThrow();
  expect(signProof).toHaveBeenCalledTimes(1);
  signProof.mockResolvedValueOnce({publicKey: randomBytes(32).toString('base64url'), signature: signed});
  await expect(nativePrivateDevice.signBootstrapChallenge(account, request, publicKey)).rejects.toThrow();
  signProof.mockResolvedValueOnce({publicKey, signature: 'invalid'});
  await expect(nativePrivateDevice.signBootstrapChallenge(account, request, publicKey)).rejects.toThrow();
  signProof.mockResolvedValueOnce(null);
  await expect(nativePrivateDevice.signBootstrapChallenge(account, request, publicKey)).rejects.toThrow();
  signProof.mockRejectedValueOnce(new Error('Keychain locked'));
  await expect(nativePrivateDevice.signBootstrapChallenge(account, request, publicKey)).rejects.toThrow();
  expect(prepare).toHaveBeenCalledTimes(1); // no regeneration on failure
  await expect(nativePrivateDevice.prepareBootstrapKey('invalid account')).rejects.toThrow();
  await expect(nativePrivateDevice.prepareBootstrapKey(account + '\n')).rejects.toThrow();
  prepare.mockResolvedValueOnce('broken key');
  await expect(nativePrivateDevice.prepareBootstrapKey(account)).rejects.toThrow();
  prepare.mockRejectedValueOnce(new Error('Keychain inaccessible'));
  await expect(nativePrivateDevice.prepareBootstrapKey(account)).rejects.toThrow();
});
