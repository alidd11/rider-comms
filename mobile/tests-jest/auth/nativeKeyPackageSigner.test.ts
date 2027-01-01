import { generateKeyPairSync, randomBytes, randomUUID, sign, verify } from 'node:crypto';
import { PRIVATE_KEY_PACKAGE_PROTOCOL, plannedScopeFields, type KeyPackageChallenge } from '../../src/auth/privateKeyPackageContract';

const pair=generateKeyPairSync('ed25519'), publicKey=pair.publicKey.export({format:'jwk'}).x!;
const account='publisher';
const challenge:KeyPackageChallenge={operation:'publish',kind:'friend',contextId:account,groupId:randomBytes(16).toString('base64url'),
  baseEpoch:'9223372036854775806',publisherRiderId:account,publisherDeviceId:randomUUID(),claimantRiderId:'claimant',
  claimantDeviceId:randomUUID(),digest:randomBytes(32).toString('base64url'),protocol:PRIVATE_KEY_PACKAGE_PROTOCOL,
  riderId:account,planId:randomUUID(),applicationRevision:'9223372036854775807',challengeId:randomUUID(),nonce:randomBytes(32).toString('base64url'),transportAvailable:false};
const transcript=Buffer.from(JSON.stringify([challenge.protocol,challenge.operation,account,challenge.kind,challenge.contextId,
  challenge.groupId,challenge.baseEpoch,challenge.publisherRiderId,challenge.publisherDeviceId,challenge.claimantRiderId,
  challenge.claimantDeviceId,challenge.digest,challenge.planId,challenge.applicationRevision,challenge.challengeId,challenge.nonce]));
const stage=plannedScopeFields(challenge);
afterEach(()=>jest.restoreAllMocks());

test('unsupported or old native versions never sign or fall back',async()=>{
  const {nativePrivateDevice}=jest.requireActual<typeof import('../../src/auth/nativePrivateDevice')>('../../src/auth/nativePrivateDevice.ts');
  expect(nativePrivateDevice.keyPackagesAvailable()).toBe(false);
  await expect(nativePrivateDevice.signKeyPackageChallenge(account,challenge,publicKey,stage)).rejects.toThrow();
  const expo=jest.requireMock<typeof import('expo-modules-core')>('expo-modules-core');
  const original=expo.requireOptionalNativeModule;
  jest.spyOn(expo,'requireOptionalNativeModule').mockImplementation(name=>name==='RiderPrivateDevice'?{prepareBootstrapKey:jest.fn(),signKeyPackageChallenge:jest.fn()}:original(name));
  const {nativePrivateDevice:old}=jest.requireActual<typeof import('../../src/auth/nativePrivateDevice.ios')>('../../src/auth/nativePrivateDevice.ios');
  expect(old.keyPackagesAvailable()).toBe(false);
  await expect(old.signKeyPackageChallenge(account,challenge,publicKey,stage)).rejects.toThrow();
});
test('native operation signs exact domain using verified actor/key; rejects invalid fields and strips extras',async()=>{
  const expo=jest.requireMock<typeof import('expo-modules-core')>('expo-modules-core');
  const original=expo.requireOptionalNativeModule;
  const prepare=jest.fn(), bootstrap=jest.fn(),directory=jest.fn();
  const proof=jest.fn().mockImplementation(async(a:string,fields:string[],expected:string)=>{
    expect(expected).toBe(publicKey);
    const exact=Buffer.from(JSON.stringify([PRIVATE_KEY_PACKAGE_PROTOCOL,fields[0],a,...fields.slice(1)]));
    expect(exact).toEqual(transcript);
    return {publicKey,signature:sign(null,exact,pair.privateKey).toString('base64url'),privateKey:'must not escape'};
  });
  jest.spyOn(expo,'requireOptionalNativeModule').mockImplementation(name=>name==='RiderPrivateDevice'
    ?{prepareBootstrapKey:prepare,signBootstrapChallenge:bootstrap,signDirectoryChallenge:directory,signKeyPackageChallengeV2:proof}:original(name));
  let adapter!:typeof import('../../src/auth/nativePrivateDevice.ios')['nativePrivateDevice'];
  jest.isolateModules(()=>{adapter=jest.requireActual<typeof import('../../src/auth/nativePrivateDevice.ios')>('../../src/auth/nativePrivateDevice.ios').nativePrivateDevice;});
  expect(adapter.keyPackagesAvailable()).toBe(true);
  const result=await adapter.signKeyPackageChallenge(account,challenge,publicKey,stage);
  expect(result).toEqual({publicKey,signature:sign(null,transcript,pair.privateKey).toString('base64url')});
  expect(verify(null,transcript,pair.publicKey,Buffer.from(result.signature,'base64url'))).toBe(true);
  for(const change of [{operation:'claim'},{protocol:'rider-comms:private-device-key-package:v1'},{planId:randomUUID()},{applicationRevision:'0'},{applicationRevision:'9223372036854775808'},{contextId:'wrong'},{baseEpoch:'9223372036854775807'},{groupId:'AA'},{nonce:'bad'},
    {publisherDeviceId:'bad'},{digest:'bad'},{challengeId:'BAD'},{transportAvailable:true}]){
    await expect(adapter.signKeyPackageChallenge(account,{...challenge,...change} as KeyPackageChallenge,publicKey,stage)).rejects.toThrow();
  }
  await expect(adapter.signKeyPackageChallenge(account,challenge,'bad',stage)).rejects.toThrow();
  await expect(adapter.signKeyPackageChallenge(account,challenge,publicKey,{...stage,planId:randomUUID()})).rejects.toThrow();
  await expect(adapter.signKeyPackageChallenge(account,challenge,publicKey,{...stage,applicationRevision:'0'})).rejects.toThrow();
  expect(proof).toHaveBeenCalledTimes(1);
  proof.mockResolvedValueOnce({publicKey:randomBytes(32).toString('base64url'),signature:result.signature});
  await expect(adapter.signKeyPackageChallenge(account,challenge,publicKey,stage)).rejects.toThrow();
  proof.mockResolvedValueOnce({publicKey,signature:'bad'});await expect(adapter.signKeyPackageChallenge(account,challenge,publicKey,stage)).rejects.toThrow();
  expect(prepare).not.toHaveBeenCalled();expect(bootstrap).not.toHaveBeenCalled();expect(directory).not.toHaveBeenCalled();
});
