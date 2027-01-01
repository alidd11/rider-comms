// Fixed synthetic fixture only; no production key material or config.
import {createHash,createPrivateKey,createPublicKey,sign} from 'node:crypto';
import {metadataReceiptTranscript} from '../../backend/src/privateMlsPromotionStore.ts';
import {groupRosterDigest} from '../../backend/src/privateDeviceGroupLedger.ts';
import {committedMetadataScopeTranscript,committedMetadataScopeDigest,committedMetadataScopeProof} from '../../backend/src/privateMlsCommittedScope.ts';
const privateKey=(i)=>createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),Buffer.alloc(32,i)]),format:'der',type:'pkcs8'});
const pub=(key)=>createPublicKey(key).export({format:'jwk'}).x;
const id=(n)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const b64=(buffer)=>buffer.toString('base64url');
const repeated=(i)=>b64(Buffer.alloc(32,i));
const actor=privateKey(0x71),recipient=privateKey(0x72),third=privateKey(0x73),authority=privateKey(0x74);
const roster=[{riderId:'synthetic-actor',deviceId:id(201),publicKey:pub(actor)},
  {riderId:'synthetic-recipient',deviceId:id(202),publicKey:pub(recipient)},
  {riderId:'synthetic-third',deviceId:id(203),publicKey:pub(third)}];
const baseRoster=roster.slice(0,2);
const receipt={keyId:'synthetic-receipt-authority',candidateId:id(204),candidateDigest:repeated(0x31),
  scopeKey:'ride:synthetic-ride',groupId:repeated(0x32),baseEpoch:'3',nextEpoch:'4',applicationRevision:'5',
  eligibilityGenerationDigest:repeated(0x33),baseRosterDigest:b64(groupRosterDigest(baseRoster)),
  nextRosterDigest:b64(groupRosterDigest(roster)),eligibleDigest:b64(groupRosterDigest(roster)),contextDigest:repeated(0x34),
  commitDigest:repeated(0x35),welcomeDigest:repeated(0x36),ackDigest:repeated(0x37),
  promotedAt:'2030-01-02T03:04:05.000Z',expiresAt:'2030-01-02T03:19:05.000Z',riderId:roster[1].riderId,
  deviceId:roster[1].deviceId,role:'commit',payloadDigest:repeated(0x35),challengeId:id(205),nonce:repeated(0x38)};
const receiptWire=metadataReceiptTranscript(receipt),signature=sign(null,receiptWire,authority);
const receiptDigest=createHash('sha256').update(receiptWire).update(signature).digest('base64url');
const scope={audience:'com.ridercomms.app',purpose:'private_mls_committed_metadata',riderId:receipt.riderId,deviceId:receipt.deviceId,
  publicKey:roster[1].publicKey,sessionId:id(206),transitionId:receipt.candidateId,candidateDigest:receipt.candidateDigest,
  scopeKey:receipt.scopeKey,groupId:receipt.groupId,epoch:receipt.nextEpoch,applicationRevision:receipt.applicationRevision,
  eligibilityGenerationDigest:receipt.eligibilityGenerationDigest,rosterDigest:receipt.nextRosterDigest,eligibleDigest:receipt.eligibleDigest,
  contextDigest:receipt.contextDigest,roster,recipientRole:receipt.role,receiptDigest,nativeNonce:repeated(0x39),nativeGeneration:'9',
  metadataExpiresAt:receipt.expiresAt};
const scopeWire=committedMetadataScopeTranscript(scope),bindingDigest=b64(committedMetadataScopeDigest(scope));
const proof=committedMetadataScopeProof(scope,id(207),repeated(0x3a),'2030-01-02T03:05:00.000Z');
const proofSignature=b64(sign(null,proof,recipient));
const values={receiptWire:b64(receiptWire),receiptSignature:b64(signature),scopeWire:b64(scopeWire),bindingDigest,proof:b64(proof),proofSignature,
  actorPublicKey:pub(actor),recipientPublicKey:pub(recipient),thirdPublicKey:pub(third),authorityPublicKey:pub(authority)};
process.stdout.write('// Generated from backend transcript functions; synthetic test keys only.\nimport Foundation\n\nenum CommittedMetadataVector {\n'+
  Object.entries(values).map(([k,v])=>'    static let '+k+' = "'+v+'"\n').join('')+'}\n');
