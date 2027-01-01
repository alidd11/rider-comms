import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import { riderPrivateCache } from '../../src/security/privateCache';
import { riderPeerTrust } from '../../src/security/peerTrustNative';
import type { PeerDevice } from '../../src/security/peerTrust';

jest.mock('expo-secure-store',()=>({WHEN_UNLOCKED_THIS_DEVICE_ONLY:'device-only',getItemAsync:jest.fn(),setItemAsync:jest.fn(),deleteItemAsync:jest.fn()}));
jest.mock('expo-crypto',()=>({CryptoDigestAlgorithm:{SHA256:'SHA-256'},CryptoEncoding:{HEX:'hex'},digestStringAsync:jest.fn()}));
const data=new Map<string,string>();
const get=jest.mocked(SecureStore.getItemAsync),put=jest.mocked(SecureStore.setItemAsync),remove=jest.mocked(SecureStore.deleteItemAsync),sha=jest.mocked(Crypto.digestStringAsync);
const denied='Private peer trust unavailable';
const options={keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY};
function device(riderId:string,n:number,key:string):PeerDevice{return {riderId,deviceId:`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,publicKey:key.repeat(43)};}
const keyFor=(local:PeerDevice)=>'privatePeerTrust.v1.'+local.riderId;
const peer=device('bob',2,'E'), rotated=device('bob',3,'I'), other=device('charlie',4,'M');
const local=(id:string)=>device(id,1,'A');
const parse=(d:PeerDevice)=>JSON.parse(data.get(keyFor(d))!);
const save=(d:PeerDevice,value:unknown)=>data.set(keyFor(d),JSON.stringify(value));
const record=(d:PeerDevice,pins:unknown[]=[])=>({version:1,local:d,pins});
const pin=(d:PeerDevice,revoked=false,retired:string[]=[])=>({device:d,revoked,retired});
async function verify(own:PeerDevice,remote:PeerDevice,previous:string|null=null){
  const lease=riderPrivateCache.lease(own.riderId)!;
  await riderPeerTrust.verify(lease,own,remote,await riderPeerTrust.safetyCode(own,remote),previous);
}
beforeEach(()=>{
  data.clear();get.mockReset().mockImplementation(async key=>data.get(key)??null);
  put.mockReset().mockImplementation(async(key,value)=>{data.set(key,value);});
  remove.mockReset().mockImplementation(async key=>{data.delete(key);});
  sha.mockReset().mockImplementation(async(_algorithm,value)=>jest.requireActual('node:crypto').createHash('sha256').update(value).digest('hex'));
});

test('native adapter uses device-only SecureStore and full Expo digest, never advisory auto-trust',async()=>{
  const own=local('native-verify'), lease=riderPrivateCache.activate(own.riderId);
  expect(await riderPeerTrust.inspect(lease,own,peer)).toEqual({status:'unverified',previous:null});
  expect(get).toHaveBeenCalledWith(keyFor(own),options);
  await expect(riderPeerTrust.requireVerified(lease,own,peer)).rejects.toThrow(denied);
  const code=await riderPeerTrust.safetyCode(own,peer);
  expect(code).toHaveLength(64);expect(await riderPeerTrust.safetyCode(peer,own)).toBe(code);
  expect(sha).toHaveBeenCalledWith(Crypto.CryptoDigestAlgorithm.SHA256,expect.stringContaining('rider-comms:peer-safety:v1'),{encoding:Crypto.CryptoEncoding.HEX});
  await expect(riderPeerTrust.safetyCode(own,null as unknown as PeerDevice)).rejects.toThrow(denied);
  await expect(riderPeerTrust.safetyCode(own,{...peer,deviceId:'invalid'})).rejects.toThrow(denied);
  await expect(riderPeerTrust.safetyCode(own,own)).rejects.toThrow(denied);
  sha.mockResolvedValueOnce('short');await expect(riderPeerTrust.safetyCode(own,peer)).rejects.toThrow(denied);
  await expect(riderPeerTrust.verify(lease,own,peer,code.slice(0,12),null)).rejects.toThrow(denied);
  await expect(riderPeerTrust.verify(lease,own,peer,'0'.repeat(64),null)).rejects.toThrow(denied);
  expect(put).not.toHaveBeenCalled();await verify(own,peer);
  expect(put).toHaveBeenCalledWith(keyFor(own),expect.any(String),options);
  expect(await riderPeerTrust.requireVerified(lease,own,peer)).toEqual(peer);
  const before=put.mock.calls.length;await verify(own,peer,code);expect(put.mock.calls).toHaveLength(before);
});

test('revocation and rotation are explicit, immutable and exact across native persistence',async()=>{
  const own=local('native-revoke'),lease=riderPrivateCache.activate(own.riderId);await verify(own,peer);
  const code=await riderPeerTrust.safetyCode(own,peer);
  const changed={...peer,publicKey:rotated.publicKey};expect((await riderPeerTrust.inspect(lease,own,changed)).status).toBe('key-changed');
  await expect(verify(own,changed,code)).rejects.toThrow(denied);
  await expect(verify(own,rotated,null)).rejects.toThrow(denied);
  await expect(riderPeerTrust.revoke(lease,own,rotated)).rejects.toThrow(denied);
  await riderPeerTrust.revoke(lease,own,peer);await riderPeerTrust.revoke(lease,own,peer);
  expect(await riderPeerTrust.inspect(lease,own,peer)).toEqual({status:'revoked',previous:code+':revoked'});
  await expect(verify(own,peer,code+':revoked')).rejects.toThrow(denied);
  await expect(verify(own,rotated,code)).rejects.toThrow(denied);
  await verify(own,rotated,code+':revoked');
  expect(parse(own).pins[0].retired).toEqual([peer.deviceId]);
  expect((await riderPeerTrust.inspect(lease,own,peer)).status).toBe('revoked');
  expect((await riderPeerTrust.inspect(lease,own,rotated)).status).toBe('verified');
  await expect(verify(own,{...other,deviceId:peer.deviceId})).rejects.toThrow(denied);
});

test('corrupt, incompatible or over-capacity records never overwrite existing native storage',async()=>{
  const own=local('native-corrupt'),lease=riderPrivateCache.activate(own.riderId);
  const malformed=[null,{},record(other),record(own,[pin(peer),pin(peer)]),record(own,[{...pin(peer),revoked:'no'}]),
    record(own,[pin(peer,false,[peer.deviceId])]),record(own,[pin(peer,false,[other.deviceId,other.deviceId])]),record(own,[pin(peer,false,['not-uuid'])]),
    record(own,Array.from({length:129},()=>pin(peer))),record(own,[pin(peer,false,Array.from({length:33},(_,n)=>device('x',100+n,'Q').deviceId))])];
  for(const value of malformed){save(own,value);const raw=data.get(keyFor(own));await expect(verify(own,peer)).rejects.toThrow(denied);expect(data.get(keyFor(own))).toBe(raw);}
  data.set(keyFor(own),'x'.repeat(100001));await expect(riderPeerTrust.inspect(lease,own,peer)).rejects.toThrow(denied);
  data.set(keyFor(own),'{');await expect(riderPeerTrust.inspect(lease,own,peer)).rejects.toThrow(denied);
  data.delete(keyFor(own));get.mockRejectedValueOnce(Error('locked'));await expect(verify(own,peer)).rejects.toThrow(denied);
  put.mockRejectedValueOnce(Error('locked'));await expect(verify(own,peer)).rejects.toThrow(denied);expect(data.has(keyFor(own))).toBe(false);
  const retired=Array.from({length:32},(_,n)=>device('old',100+n,'Q').deviceId);save(own,record(own,[pin(peer,false,retired)]));
  await expect(verify(own,rotated,await riderPeerTrust.safetyCode(own,peer))).rejects.toThrow(denied);
  const full=Array.from({length:128},(_,n)=>pin(device('r'+n,100+n,'Q')));save(own,record(own,full));
  await expect(verify(own,peer)).rejects.toThrow(denied);expect(parse(own).pins).toHaveLength(128);
});

test('verified roster requires each exact distinct peer; stale lease cannot authorize another account',async()=>{
  const own=local('native-roster'), lease=riderPrivateCache.activate(own.riderId);await verify(own,peer);
  await expect(riderPeerTrust.requireVerifiedRoster(lease,own,[peer,other])).rejects.toThrow(denied);
  await expect(riderPeerTrust.requireVerifiedRoster(lease,own,[])).rejects.toThrow(denied);
  await verify(own,other);expect(await riderPeerTrust.requireVerifiedRoster(lease,own,[peer,other])).toEqual([peer,other]);
  await expect(riderPeerTrust.requireVerifiedRoster(lease,own,[peer,peer])).rejects.toThrow(denied);
  await riderPeerTrust.revoke(lease,own,other);await expect(riderPeerTrust.requireVerifiedRoster(lease,own,[peer,other])).rejects.toThrow(denied);
  const replacement=local('replacement');riderPrivateCache.activate(replacement.riderId);
  await expect(riderPeerTrust.inspect(lease,own,peer)).rejects.toThrow(denied);
  const newLease=riderPrivateCache.activate(own.riderId);expect(newLease).not.toBe(lease);
  await expect(riderPeerTrust.inspect(lease,own,peer)).rejects.toThrow(denied);
  expect((await riderPeerTrust.inspect(newLease,own,peer)).status).toBe('verified');
});

test('confirmed deletion waits for outstanding native writes, fences stale sessions and removes only account record',async()=>{
  const own=local('native-delete'),lease=riderPrivateCache.activate(own.riderId);await verify(own,peer);
  data.set('privatePeerTrust.v1.other-account','unchanged');
  let start!:()=>void,release!:()=>void;const started=new Promise<void>(r=>{start=r;}),held=new Promise<void>(r=>{release=r;});
  put.mockImplementationOnce(async(key,value)=>{start();await held;data.set(key,value);});
  const write=expect(verify(own,other)).rejects.toThrow(denied);await started;
  const queued=expect(riderPeerTrust.inspect(lease,own,peer)).rejects.toThrow(denied);
  const work=riderPeerTrust.forgetDeletedAccount(own.riderId);release();await Promise.all([write,queued,work]);
  expect(remove).toHaveBeenCalledWith(keyFor(own),options);expect(data.has(keyFor(own))).toBe(false);
  expect(data.get('privatePeerTrust.v1.other-account')).toBe('unchanged');
  riderPrivateCache.activate(own.riderId);await expect(verify(own,peer)).rejects.toThrow(denied);
  await expect(riderPeerTrust.forgetDeletedAccount('invalid/account')).rejects.toThrow(denied);
});

test('locked deletion attempts tombstone; complete storage failure remains denied until explicit retry',async()=>{
  const own=local('native-delete-locked'),lease=riderPrivateCache.activate(own.riderId);await verify(own,peer);
  remove.mockRejectedValueOnce(Error('locked'));await expect(riderPeerTrust.forgetDeletedAccount(own.riderId)).rejects.toThrow(denied);
  expect(parse(own)).toEqual({version:1,deleted:true});
  await expect(riderPeerTrust.requireVerified(lease,own,peer)).rejects.toThrow(denied);
  remove.mockRejectedValueOnce(Error('locked'));put.mockRejectedValueOnce(Error('locked'));
  await expect(riderPeerTrust.forgetDeletedAccount(own.riderId)).rejects.toThrow(denied);
  await riderPeerTrust.forgetDeletedAccount(own.riderId);expect(data.has(keyFor(own))).toBe(false);
});
