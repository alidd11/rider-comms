/** Staging-only per-device trust. Not a directory, MLS authority, recovery or
 * transport. Local identity must come from native custody; comparison code
 * must come independently from the person/device being verified. */
import type { TrustLease, PeerStatus } from './peerTrust.ts';
export type DeviceAudience = 'rider-comms' | 'social';
export type StagedDevice = Readonly<{ riderId:string; deviceId:string; publicKey:string; audience:DeviceAudience }>;
type Identity = Readonly<{ riderId:string; deviceId:string; keyDigest:string; audience:DeviceAudience }>;
type Pin = { identity:Identity; revoked:boolean };
type Ledger = {version:2; local:Identity; pins:Pin[]};
type Dependencies = { audience:DeviceAudience; lease(account:string):TrustLease|null; get(key:string):Promise<string|null>; set(key:string,value:string):Promise<void>;
  remove(key:string):Promise<void>; sha256(value:string):Promise<string> };
const ACCOUNT=/^[A-Za-z0-9_-]{1,128}$(?![\s\S])/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$(?![\s\S])/;
const KEY=/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$(?![\s\S])/;
const DIGEST=/^[0-9a-f]{64}$(?![\s\S])/;
const AUDIENCES=['rider-comms','social'] as const;
const MAX_PINS=128;
const fail=():never=>{throw new Error('Staged device trust unavailable');};
const exactKeys=(v:object,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const identityKeys=['riderId','deviceId','keyDigest','audience'];
function fields(value: unknown): {riderId:string;deviceId:string;audience:DeviceAudience} {
  if (!value||typeof value!=='object') return fail();
  const {riderId,deviceId,audience}=value as StagedDevice;
  if(typeof riderId!=='string'||!ACCOUNT.test(riderId)||typeof deviceId!=='string'||!UUID.test(deviceId)||!AUDIENCES.includes(audience)) return fail();
  return {riderId,deviceId,audience};
}
function device(value: unknown): StagedDevice {
  const f=fields(value), {publicKey}=value as StagedDevice;
  if(typeof publicKey!=='string'||!KEY.test(publicKey)) return fail();
  return Object.freeze({...f,publicKey});
}
function identity(value:unknown):Identity {
  const f=fields(value), {keyDigest}=value as Identity;
  if(typeof keyDigest!=='string'||!DIGEST.test(keyDigest)) return fail();
  return Object.freeze({...f,keyDigest});
}
function same(a:Identity,b:Identity) { return a.riderId===b.riderId&&a.deviceId===b.deviceId&&a.keyDigest===b.keyDigest&&a.audience===b.audience; }
function pair(local:StagedDevice, peer:StagedDevice) {
  // Sibling devices may share an account, never a device UUID or key. No
  // cross-product trust grant: both endpoints must explicitly share audience.
  if(local.audience!==peer.audience||local.deviceId===peer.deviceId||local.publicKey===peer.publicKey) fail();
  const ordered=local.deviceId<peer.deviceId?[local,peer]:[peer,local];
  return JSON.stringify(['rider-comms:peer-device-safety:v2',...ordered.map(d=>[d.audience,d.riderId,d.deviceId,d.publicKey])]);
}
function parse(raw:string|null,local:Identity):Ledger {
  if(raw===null)return {version:2,local,pins:[]};
  if(raw.length>100_000)return fail();
  const r=JSON.parse(raw) as Ledger;
  if(!r||typeof r!=='object'||!exactKeys(r,['version','local','pins'])||r.version!==2||!r.local||!exactKeys(r.local,identityKeys)||!same(identity(r.local),local)||!Array.isArray(r.pins)||r.pins.length>MAX_PINS)return fail();
  const ids=new Set([local.deviceId]),keys=new Set([local.keyDigest]);
  for(const p of r.pins){
    if(!p||typeof p!=='object'||!exactKeys(p,['identity','revoked'])||!p.identity||!exactKeys(p.identity,identityKeys)||typeof p.revoked!=='boolean')return fail();
    p.identity=identity(p.identity);
    if(p.identity.audience!==local.audience||ids.has(p.identity.deviceId)||keys.has(p.identity.keyDigest))return fail();
    ids.add(p.identity.deviceId);keys.add(p.identity.keyDigest);
  }
  return r;
}
function status(p:Pin|undefined,candidate:Identity):PeerStatus {
  if(!p)return 'unverified';
  if(p.revoked)return 'revoked';
  return same(p.identity,candidate)?'verified':'key-changed';
}
const previous=(pin:Pin|undefined)=>pin?JSON.stringify([pin.identity.riderId,pin.identity.deviceId,pin.identity.keyDigest,pin.identity.audience,pin.revoked]):null;
const storageKey=(account:string,audience:DeviceAudience)=>`privatePeerTrust.v2.${audience}.${account}`;

export function createStagedDeviceTrust(deps:Dependencies) {
  let tail=Promise.resolve();
  const deleted=new Set<string>();
  const enqueue=<T>(job:()=>Promise<T>)=>{
    const result=tail.then(job).catch(()=>fail());
    tail=result.then(()=>{},()=>{});
    return result;
  };
  async function hash(value:string){const result=await deps.sha256(value);return DIGEST.test(result)?result:fail();}
  async function toIdentity(d:StagedDevice):Promise<Identity>{return identity({...d,keyDigest:await hash(JSON.stringify(['rider-comms:device-key-digest:v2',d.publicKey]))});}
  const safetyCode=async(local:StagedDevice,peer:StagedDevice)=>{const own=device(local);if(own.audience!==deps.audience)fail();return hash(pair(own,device(peer)));};
  function run<T>(lease:TrustLease,localValue:StagedDevice,job:(r:Ledger,local:StagedDevice,check:()=>void,key:string)=>Promise<T>){
    const local=device(localValue);if(local.audience!==deps.audience)fail();
    const key=storageKey(local.riderId,local.audience);
    const check=()=>{if(deleted.has(local.riderId)||lease.account!==local.riderId||deps.lease(local.riderId)!==lease)fail();};
    return enqueue(async()=>{
      check();const owned=await toIdentity(local);check();
      const r=parse(await deps.get(key),owned);check();
      const result=await job(r,local,check,key);check();return result;
    });
  }
  function find(r:Ledger,p:Identity){return r.pins.find(pin=>pin.identity.deviceId===p.deviceId);}
  async function candidate(local:StagedDevice,peer:StagedDevice){pair(local,peer);return toIdentity(peer);}
  return {
    safetyCode,
    async inspect(lease:TrustLease,local:StagedDevice,peerValue:StagedDevice){
      const peer=device(peerValue);
      return run(lease,local,async(r,own,check)=>{const p=await candidate(own,peer);check();const pin=find(r,p);return {status:status(pin,p),previous:previous(pin)};});
    },
    async verify(lease:TrustLease,local:StagedDevice,peerValue:StagedDevice,independentlyComparedCode:string,expectedPrevious:string|null){
      const peer=device(peerValue);
      return run(lease,local,async(r,own,check,key)=>{
        const p=await candidate(own,peer);check();const pin=find(r,p);
        if(status(pin,p)==='revoked'||status(pin,p)==='key-changed'||previous(pin)!==expectedPrevious||!DIGEST.test(independentlyComparedCode))fail();
        if(await safetyCode(own,peer)!==independentlyComparedCode)fail();check();
        if(pin)return;
        if(r.pins.length>=MAX_PINS||r.pins.some(other=>other.identity.keyDigest===p.keyDigest))fail();
        r.pins.push({identity:p,revoked:false});await deps.set(key,JSON.stringify(r));check();
      });
    },
    async revoke(lease:TrustLease,local:StagedDevice,peerValue:StagedDevice){
      const peer=device(peerValue);
      return run(lease,local,async(r,own,check,key)=>{
        const p=await candidate(own,peer);check();const pin=find(r,p);
        if(!pin||!same(pin.identity,p))return fail();
        if(pin.revoked)return;
        pin.revoked=true;await deps.set(key,JSON.stringify(r));check();
      });
    },
    /** Verifies a full snapshot against an independently authoritative exact
     * device-ID roster; no subset, duplicate, omitted or swapped leaf. This
     * method itself cannot establish roster/epoch authority or activate MLS. */
    async requireVerifiedRoster(lease:TrustLease,local:StagedDevice,rosterValue:readonly StagedDevice[],authoritativeIds:readonly string[]){
      if(!Array.isArray(rosterValue)||!Array.isArray(authoritativeIds)||rosterValue.length<2||rosterValue.length>MAX_PINS||rosterValue.length!==authoritativeIds.length)fail();
      const roster=rosterValue.map(device), ids=new Set(authoritativeIds);
      if(ids.size!==authoritativeIds.length||[...ids].some(id=>typeof id!=='string'||!UUID.test(id)))fail();
      return run(lease,local,async(r,own,check)=>{
        const seen=new Set<string>(), keys=new Set<string>();let self=false;
        for(const entry of roster){
          if(!ids.has(entry.deviceId)||seen.has(entry.deviceId)||keys.has(entry.publicKey)||entry.audience!==own.audience)fail();
          seen.add(entry.deviceId);keys.add(entry.publicKey);
          const p=await toIdentity(entry);check();
          if(entry.deviceId===own.deviceId){if(!same(p,r.local))fail();self=true;}
          else {pair(own,entry);if(status(find(r,p),p)!=='verified')fail();}
        }
        if(!self||seen.size!==ids.size)fail();return Object.freeze(roster);
      });
    },
    /** Only after confirmed server account deletion; ordinary logout does
     * not erase pins. Fences only this adapter’s audience within its native sandbox. */
    async forgetDeletedAccount(account:string){
      if(typeof account!=='string'||!ACCOUNT.test(account))fail();deleted.add(account);
      return enqueue(async()=>{
        const key=storageKey(account,deps.audience);
        try{await deps.remove(key);}catch{try{await deps.set(key,JSON.stringify({version:2,deleted:true}));}catch{/* locked; remain denied in process */}fail();}
      });
    },
  };
}
