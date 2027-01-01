// Independent verifier for only the two fixed synthetic Apple-generated signatures.
// No device/session/MLS/storage-key material may be supplied to this utility.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createPublicKey, verify} from 'node:crypto';
const inputPath=process.argv[2];assert.ok(inputPath,'synthetic signatures file required');
const raw=readFileSync(inputPath);assert.ok(raw.length <= 256,'fixed synthetic evidence only');
const input=JSON.parse(raw.toString('utf8'));assert.deepEqual(Object.keys(input).sort(),['grant','metadata']);
function bytes(value,length){assert.equal(typeof value,'string');assert.match(value,/^[A-Za-z0-9_-]+$/);const decoded=Buffer.from(value,'base64url');assert.equal(decoded.toString('base64url'),value);if(length!==undefined)assert.equal(decoded.length,length);return decoded;}
function key(value){return createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),bytes(value,32)]),format:'der',type:'spki'});}
const grantPublic='q3Jg8g7auCCJkDQ_C5lUsgtCsL2ByCVr66sMcNQXUMw';
const grantWire=Buffer.from(JSON.stringify(['btslabs:private-native-session-proof:v1','com.ridercomms.app','synthetic-cross-language','00000000-0000-4000-8000-000000000121',grantPublic,Buffer.alloc(32,0x61).toString('base64url'),'00000000-0000-4000-8000-000000000122','9','private_mls_open','00000000-0000-4000-8000-000000000123',Buffer.alloc(32,0x62).toString('base64url')]));
const backendGrant='YyX12u1wRLNviNAvs9IDASbSEeEcGyd7iSZSIsZJ9LCG3HOBVT9aKUA6-F9mT9kC1TU_qCnE2BQpRJbXiBn_Dg';
const vector=readFileSync(new URL('./CommittedMetadataVector.swift',import.meta.url),'utf8');
function field(name){const match=vector.match(new RegExp(`static let ${name} = "([A-Za-z0-9_-]+)"`));assert.ok(match,`missing fixed vector ${name}`);return match[1];}
const metadataWire=bytes(field('proof'));const metadataPublic=field('recipientPublicKey');const backendMetadata=field('proofSignature');
for(const [name,wire,pub,known,other] of [['grant',grantWire,grantPublic,backendGrant,metadataPublic],['metadata',metadataWire,metadataPublic,backendMetadata,grantPublic]]){
 const publicKey=key(pub);const signature=bytes(input[name],64);const backend=bytes(known,64);
 assert.ok(verify(null,wire,publicKey,backend),`${name} known backend vector invalid`);
 assert.ok(verify(null,wire,publicKey,signature),`${name} Apple signature invalid`);
 const changed=Buffer.concat([wire,Buffer.from(' ')]);
 for(const sig of [backend,signature]) {assert.equal(verify(null,changed,publicKey,sig),false);assert.equal(verify(null,wire,key(other),sig),false);const corrupt=Buffer.from(sig);corrupt[0]^=1;assert.equal(verify(null,wire,publicKey,corrupt),false);}
}
console.log('PRIVATE_MLS_SYNTHETIC_NODE_CROSS_LANGUAGE_PASS');
