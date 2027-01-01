import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { createPrivateCacheVault, type PrivateCacheDependencies } from '../src/privateCacheVault.ts';
import { createPrivateCacheExpo } from '../src/privateCacheExpo.ts';

function fixture() {
  const data = new Map<string,string>(), secrets = new Map<string,string>();
  const storage = {
    getItem: async (k: string) => data.get(k) ?? null,
    setItem: async (k: string,v: string) => { data.set(k,v); },
    removeItem: async (k: string) => { data.delete(k); },
  };
  const secret = { get: async (k: string) => secrets.get(k) ?? null, set: async (k: string,v: string) => { secrets.set(k,v); }, remove: async (k: string) => { secrets.delete(k); } };
  const crypto: PrivateCacheDependencies['crypto'] = {
    generateKey: async () => randomBytes(32).toString('hex'), randomId: async () => randomUUID(),
    seal: async (plain,key,aad) => {
      const iv=randomBytes(12), c=createCipheriv('aes-256-gcm',Buffer.from(key,'hex'),iv);
      c.setAAD(Buffer.from(aad));
      return Buffer.concat([iv,c.update(plain,'utf8'),c.final(),c.getAuthTag()]).toString('base64');
    },
    open: async (encoded,key,aad) => {
      const bytes=Buffer.from(encoded,'base64'), d=createDecipheriv('aes-256-gcm',Buffer.from(key,'hex'),bytes.subarray(0,12));
      d.setAAD(Buffer.from(aad)); d.setAuthTag(bytes.subarray(-16));
      return Buffer.concat([d.update(bytes.subarray(12,-16)),d.final()]).toString('utf8');
    },
  };
  const deps={storage,secret,crypto};
  return { data,secrets,deps,vault:createPrivateCacheVault(deps,'rider') };
}
test('legacy JSON lazily becomes authenticated ciphertext; read survives fresh provider; cross-record swap fails',async()=>{
 const {data,deps,vault}=fixture(); const l=vault.activate('account-a');const name='home/account-a',other='work/account-a';
 data.set(name,'{"text":"Oxford Road"}'); assert.equal(await vault.read(l,name),'{"text":"Oxford Road"}');
 const sealed=data.get(name)!;assert.match(sealed,/^vault:1:/);assert(!sealed.includes('Oxford'));
 const next=createPrivateCacheVault(deps,'rider');const fresh=next.activate('account-a');
 assert.equal(await next.read(fresh,name),'{"text":"Oxford Road"}');data.set(other,sealed);await assert.rejects(next.read(fresh,other));
 await assert.rejects(next.read(fresh,'home/account-b'));const b=next.activate('account-b');data.set('home/account-b',sealed);await assert.rejects(next.read(b,'home/account-b'));
});
test('serial update preserves independent edits and logout/new same-account lease fences delayed work', async()=>{
 const {vault,deps,data}=fixture();const l=vault.activate('a'); const record='home/a';
 await Promise.all([vault.update(l,record,raw=>JSON.stringify([...(raw?JSON.parse(raw):[]),'a'])),vault.update(l,record,raw=>JSON.stringify([...(raw?JSON.parse(raw):[]),'b']))]);
 assert.equal(await vault.read(l,record),'["a","b"]');
 let finish!:()=>void; const gate=new Promise<void>(r=>{finish=r});
 let entered!:()=>void;const started=new Promise<void>(r=>{entered=r});
 const seal=deps.crypto.seal;deps.crypto.seal=async(...args)=>{entered();await gate;return seal(...args)};
 const pending=vault.write(l,record,'["stale"]');const stale=assert.rejects(pending);await started;
 vault.deactivate(l);const fresh=vault.activate('a');finish();await stale;
 assert.equal(await vault.read(fresh,record),'["a","b"]');assert(!data.get(record)?.includes('stale'));
});
test('key loss denies read and write of another record, malformed legacy never replaced, forget purges key and stale writes', async()=>{
 const { vault, data,secrets }=fixture();const l=vault.activate('a');await vault.write(l,'x/a','{"location":"fixture"}');
 secrets.clear();await assert.rejects(vault.read(l,'x/a'));await assert.rejects(vault.write(l,'y/a','[]'));assert(!data.has('y/a'));
 data.set('z/a','vault:9:not-supported');await assert.rejects(vault.write(l,'z/a','[]'));assert.equal(data.get('z/a'),'vault:9:not-supported');
 await vault.forget('a',['x/a','z/a']);assert(!data.has('x/a'));await assert.rejects(vault.write(l,'x/a','[]'));assert.throws(()=>vault.activate('a'));
});
test('native adapter contract uses real host AES with 256-bit key, 12-byte nonce, 16-byte tag and bound UTF16 text/AAD',async()=>{
 const {data,deps}=fixture();
 class Key { readonly hex:string; constructor(hex:string) {this.hex=hex;} async encoded(){return this.hex;} }
 class Sealed { readonly bytes:Buffer; constructor(bytes:Buffer){this.bytes=bytes;} async combined(){return this.bytes.toString('base64');} }
 const native={
  AESEncryptionKey:{generate:async(size:256)=>{assert.equal(size,256);return new Key(randomBytes(32).toString('hex'));},import:async(hex:string)=>new Key(hex)},
  AESSealedData:{fromCombined:(encoded:string,config:{ivLength:12;tagLength:16})=>{assert.deepEqual(config,{ivLength:12,tagLength:16});return new Sealed(Buffer.from(encoded,'base64'));}},
  randomUUID,
  aesEncryptAsync:async(data:Uint8Array,key:Key,options:{nonce:{length:12};tagLength:16;additionalData:Uint8Array})=>{
    const iv=randomBytes(options.nonce.length),c=createCipheriv('aes-256-gcm',Buffer.from(key.hex,'hex'),iv,{authTagLength:options.tagLength});c.setAAD(options.additionalData);
    return new Sealed(Buffer.concat([iv,c.update(data),c.final(),c.getAuthTag()]));
  },
  aesDecryptAsync:async(sealed:Sealed,key:Key,options:{output:'bytes';additionalData:Uint8Array})=>{
    const bytes=sealed.bytes,d=createDecipheriv('aes-256-gcm',Buffer.from(key.hex,'hex'),bytes.subarray(0,12),{authTagLength:16});
    d.setAAD(options.additionalData);d.setAuthTag(bytes.subarray(-16));return Buffer.concat([d.update(bytes.subarray(12,-16)),d.final()]);
  },
 };
 const vault=createPrivateCacheExpo(deps.storage,deps.secret,native,'social');const l=vault.activate('a');
 const json=JSON.stringify({text:'日本語 🏍️ café\uD800'});
 await vault.write(l,'private/a',json);assert.equal(await vault.read(l,'private/a'),json);
 data.set('other/a',data.get('private/a')!);await assert.rejects(vault.read(l,'other/a'));
});

test('protected irreversible migration marker rejects substituted plaintext after encryption and restart; interrupted migration fails closed',async()=>{
 const {vault,data,deps}=fixture();const l=vault.activate('a');const record='home/a';data.set(record,'{"legacy":true}');
 assert.equal(await vault.read(l,record),'{"legacy":true}');
 data.set(record,'{"legacy":false}');
 const restart=createPrivateCacheVault(deps,'rider');const fresh=restart.activate('a');
 await assert.rejects(restart.read(fresh,record));await assert.rejects(restart.write(fresh,record,'[]'));assert.equal(data.get(record),'{"legacy":false}');
 const newRecord='work/a';data.set(newRecord,'{"legacy":true}');
 const original=deps.storage.setItem;deps.storage.setItem=async(k,v)=>{if(k===newRecord)throw new Error('simulated disk failure');await original(k,v);};
 await assert.rejects(restart.read(fresh,newRecord));deps.storage.setItem=original;
 const final=createPrivateCacheVault(deps,'rider');const finalLease=final.activate('a');
 await assert.rejects(final.read(finalLease,newRecord));assert.equal(data.get(newRecord),'{"legacy":true}');
});

test('removing a record clears only that record and leaves other cached records readable', async () => {
  const { vault, data } = fixture();
  const lease = vault.activate('a');
  await vault.write(lease, 'home/a', '{"saved":true}');
  await vault.write(lease, 'work/a', '{"saved":false}');
  await vault.remove(lease, 'home/a');
  assert.equal(data.has('home/a'), false);
  assert.equal(await vault.read(lease, 'home/a'), null);
  assert.equal(await vault.read(lease, 'work/a'), '{"saved":false}');
});
