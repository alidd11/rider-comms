import assert from 'node:assert/strict';
import { createHash,randomBytes,randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { ackTranscript,candidateDigest,candidateEnvelope,candidateProof,matchesCandidateBytes,requiredAcks,validCandidate,type MlsCandidate } from '../src/privateMlsCandidateContract.ts';
const hash=(wire:Buffer)=>createHash('sha256').update(wire).digest('base64url');
test('exact candidate bytes, canonical proof, independent role-specific ACK contract; no authority granted',()=>{
  const [actor,peer,target]=[randomUUID(),randomUUID(),randomUUID()],commit=randomBytes(60),welcome=randomBytes(70),digest=()=>randomBytes(32).toString('base64url');
  const v:MlsCandidate={candidateId:randomUUID(),planId:randomUUID(),scopeKey:'ride:ride-1',groupId:randomBytes(16).toString('base64url'),
    baseEpoch:'5',nextEpoch:'6',applicationRevision:'2',actorRiderId:'actor',actorDeviceId:actor,operation:'add',targetDeviceId:target,
    baseRosterDigest:digest(),nextRosterDigest:digest(),eligibleDigest:digest(),contextDigest:digest(),commitDigest:hash(commit),commitBytes:commit.length,
    welcomeDigest:hash(welcome),welcomeBytes:welcome.length,claimReceiptId:randomUUID(),keyPackageDigest:digest()};
  assert.equal(validCandidate(v),true);assert.equal(matchesCandidateBytes(v,commit,welcome),true);
  assert.equal(matchesCandidateBytes(v,Buffer.concat([commit,Buffer.from([0])]),welcome),false);
  assert.equal(matchesCandidateBytes(v,commit,null),false);assert.equal(matchesCandidateBytes(v,commit,randomBytes(welcome.length)),false);
  for(const bad of [{...v,scopeKey:'friend:z:a'},{...v,nextEpoch:'7'},{...v,baseEpoch:'05'},{...v,commitBytes:1_048_577},
      {...v,operation:'unknown-fixture-operation'},{...v,claimReceiptId:null},{...v,targetDeviceId:actor},{...v,plaintext:'forbidden'},{...v,contextDigest:'not-a-hash'}]){
    assert.equal(validCandidate(bad),false);assert.throws(()=>candidateEnvelope(bad as MlsCandidate));
  }
  const challengeId=randomUUID(),nonce=digest();
  assert.notDeepEqual(candidateProof(v,challengeId,nonce),candidateProof({...v,applicationRevision:'3'},challengeId,nonce));
  assert.throws(()=>candidateProof(v,'bad',nonce));assert.throws(()=>candidateProof(v,challengeId,'bad'));
  const expected=requiredAcks(v,[actor,peer],[actor,peer,target]);assert.ok(expected);
  assert.deepEqual(expected.sort((a,b)=>a.deviceId.localeCompare(b.deviceId)),[{deviceId:peer,role:'commit'},{deviceId:target,role:'welcome'}].sort((a,b)=>a.deviceId.localeCompare(b.deviceId)));
  for(const base of [[actor,actor],[peer],[actor,'bad'],[]])assert.equal(requiredAcks(v,base,[actor,peer,target]),null);
  assert.equal(requiredAcks(v,[actor,peer],[actor,target]),null);
  const ack={riderId:'peer',deviceId:peer,role:'commit' as const,candidateDigest:candidateDigest(v),payloadDigest:v.commitDigest,contextDigest:v.contextDigest,challengeId,nonce};
  assert.ok(ackTranscript(v,ack,{deviceId:peer,role:'commit'}));
  assert.equal(ackTranscript(v,{...ack,deviceId:actor},{deviceId:actor,role:'commit'}),null);
  assert.equal(ackTranscript(v,{...ack,contextDigest:digest()},{deviceId:peer,role:'commit'}),null);
  assert.equal(ackTranscript(v,{...ack,payloadDigest:v.welcomeDigest!},{deviceId:peer,role:'commit'}),null);
  assert.equal(ackTranscript(v,{...ack,deviceId:target},{deviceId:target,role:'commit'}),null);
  const welcomeAck={...ack,riderId:'target',deviceId:target,role:'welcome' as const,payloadDigest:v.welcomeDigest!};
  assert.ok(ackTranscript(v,welcomeAck,{deviceId:target,role:'welcome'}));
  assert.equal(ackTranscript(v,welcomeAck,{deviceId:peer,role:'commit'}),null);
  const remove:MlsCandidate={...v,operation:'remove',targetDeviceId:target,welcomeDigest:null,welcomeBytes:null,claimReceiptId:null,keyPackageDigest:null};
  assert.equal(matchesCandidateBytes(remove,commit,null),true);
  assert.deepEqual(requiredAcks(remove,[actor,peer,target],[actor,peer]),[{deviceId:peer,role:'commit'}]);
  assert.equal(requiredAcks(remove,[actor,target],[actor]),null); // no independent verifier
  const rekey:MlsCandidate={...remove,operation:'rekey',targetDeviceId:null};
  assert.equal(requiredAcks(rekey,[actor],[actor]),null);
  assert.deepEqual(requiredAcks(rekey,[actor,peer],[actor,peer]),[{deviceId:peer,role:'commit'}]);
  assert.equal(requiredAcks(rekey,[actor,peer],[actor,target]),null);
});
