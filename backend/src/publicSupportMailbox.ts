import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import { getPool, withTransaction } from './db.ts';
import { privateStaffAccess } from './riderSupportMessages.ts';
import { sessionTokenHash } from './authStore.ts';
import type { StaffRole } from './staffRoles.ts';
import { isUndeliverableAddress } from './email.ts';

export const PUBLIC_MAILBOX_ACTOR = 'system:public_support_form';
export const PUBLIC_MAILBOX_PROOF_TTL_MS = 30 * 60_000;
export const PUBLIC_MAILBOX_CONSENT_TTL_MS = 30 * 24 * 60 * 60_000;
const REVIEW_TTL_MS = 5 * 60_000;
import { PUBLIC_MAILBOX_TEMPLATES, type PublicMailboxTemplate as Template, type PublicMailboxMail as Mail, type PublicMailboxTransport } from './publicSupportMailboxPolicy.ts';
export { PUBLIC_MAILBOX_TEMPLATES } from './publicSupportMailboxPolicy.ts';
export type { PublicMailboxTransport } from './publicSupportMailboxPolicy.ts';
export interface PublicMailboxOptions {
  /** Explicit synthetic or pre-approved transport injection; never provisioned by production bootstrap here. */
  key: Buffer;
  transport: PublicMailboxTransport;
}
type MailboxRow = {
  case_id: string; address_cipher: Buffer; address_tag: Buffer; proof_digest: Buffer;
  consent_at: string; proof_expires_at: string; verified_at: string | null;
  consent_expires_at: string | null; revoked_at: string | null; challenge_state: string;
  reply_state: string | null; version: number; status: string; kind: string;
  created_by: string; assigned_to: string | null; subject_rider_id: string|null;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PROOF = /^[A-Za-z0-9_-]{43}$/;
const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const digest = (caseId: string, proof: string) => createHash('sha256').update(JSON.stringify(['public-mailbox-v1', caseId, proof])).digest();
const equal = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a,b);
const templateValid = (t: unknown): t is Template => typeof t==='string' && Object.hasOwn(PUBLIC_MAILBOX_TEMPLATES,t);
const audit = (tx: PoolClient, id: string, actor: string, event: string, now: number) => tx.query(
  'INSERT INTO public_support_mailbox_events(id,case_id,actor_id,event,created_at) VALUES($1,$2,$3,$4,$5)',
  [randomUUID(),id,actor,event,now]);
const getMailbox = async (tx: PoolClient, id: string): Promise<MailboxRow | undefined> => {
  const {rows} = await tx.query<MailboxRow>(`SELECT m.*,c.version,c.status,c.kind,c.created_by,c.assigned_to,c.subject_rider_id
    FROM public_support_mailboxes m JOIN company_cases c ON c.id=m.case_id WHERE m.case_id=$1 FOR UPDATE OF c,m`,[id]);
  return rows[0];
};
const mailboxCase = (row: MailboxRow) => row.kind==='support' && row.created_by===PUBLIC_MAILBOX_ACTOR
  && row.subject_rider_id===null;
// Closed and resolved cases remain eligible for a historical status read only.
const openCase = (row: MailboxRow) => mailboxCase(row) && !['resolved','closed'].includes(row.status);
type StaffActor={id:string;role:StaffRole;sessionToken:string};
const staffEligible = (row: MailboxRow, actor: StaffActor) => mailboxCase(row)
  && ['admin','support'].includes(actor.role) && (!row.assigned_to || row.assigned_to===actor.id);
const durableStaffAccess = async (tx:PoolClient,row:MailboxRow,actor:StaffActor) => {
  if(!staffEligible(row,actor)||!actor.sessionToken)return false;
  const result=await privateStaffAccess(tx,actor.id,sessionTokenHash(actor.sessionToken),row.assigned_to);
  return 'role' in result && result.role===actor.role;
};
const active = (row: MailboxRow, now:number) => row.verified_at!==null && row.revoked_at===null
  && Number(row.consent_expires_at)>now && row.challenge_state==='accepted';
const state = (row: MailboxRow, now:number) => row.reply_state ? 'reply_'+row.reply_state :
  row.revoked_at!==null ? 'revoked' : active(row,now) ? 'verified' :
  row.verified_at!==null || Number(row.proof_expires_at)<=now ? 'expired' : 'verification_'+row.challenge_state;

export function createPublicSupportMailbox(options?: PublicMailboxOptions) {
  if (!options || !Buffer.isBuffer(options.key) || options.key.length!==32 || options.key.every(v=>v===options.key[0])) return undefined;
  const root=Buffer.from(options.key);
  const key = (label:string) => createHmac('sha256',root).update('public-mailbox-v1:'+label).digest();
  const encKey=key('address'), tagKey=key('quota'), reviewKey=key('review'), requestKey=key('request');
  const tag = (address:string) => createHmac('sha256',tagKey).update(address.toLowerCase()).digest();
  const encrypt = (address:string,id:string) => {
    const nonce=randomBytes(12), cipher=createCipheriv('aes-256-gcm',encKey,nonce);
    cipher.setAAD(Buffer.from(id)); const body=Buffer.concat([cipher.update(address,'utf8'),cipher.final()]);
    return Buffer.concat([nonce,cipher.getAuthTag(),body]);
  };
  const decrypt = (value:Buffer,id:string) => {
    const decipher=createDecipheriv('aes-256-gcm',encKey,value.subarray(0,12));
    decipher.setAAD(Buffer.from(id)); decipher.setAuthTag(value.subarray(12,28));
    return Buffer.concat([decipher.update(value.subarray(28)),decipher.final()]).toString('utf8');
  };
  // A review from one staff session must not become confirmation in another,
  // even when both currently belong to the same staff member.
  const reviewToken=(id:string,actor:StaffActor,version:number,t:Template,expires:number) =>
    expires+'.'+createHmac('sha256',reviewKey).update(JSON.stringify([id,actor.id,sessionTokenHash(actor.sessionToken),version,t,expires])).digest('base64url');
  const validReview=(token:unknown,id:string,actor:StaffActor,version:number,t:Template,now:number) => {
    if(!actor.sessionToken||typeof token!=='string'||!/^\d{13}\.[A-Za-z0-9_-]{43}$/.test(token))return false;
    const expires=Number(token.split('.')[0]); return expires>now && expires<=now+REVIEW_TTL_MS
      && equal(Buffer.from(token),Buffer.from(reviewToken(id,actor,version,t,expires)));
  };
  async function deliver(mail: Mail) {
    try { const result=await options!.transport(Object.freeze(mail)); return ['accepted','refused','unknown'].includes(result)?result:'unknown' as const; }
    catch {return 'unknown' as const;}
  }
  return {
    async intake(input:{address:string;topic:string;message:string;consentVersion:1;requestId:string},now=Date.now()) {
      if(input.consentVersion!==1||!UUID.test(input.requestId)||input.address.length>254||!EMAIL.test(input.address)||isUndeliverableAddress(input.address))return null;
      const id=randomUUID(), attempt=randomUUID(), proof=randomBytes(32).toString('base64url'), recipientTag=tag(input.address);
      const requestDigest=createHmac('sha256',requestKey).update(JSON.stringify([input.requestId,input.address,input.topic,input.message,input.consentVersion])).digest();
      const claimed=await withTransaction(async tx=>{
        // Serialize distinct idempotency scope and recipient quota, always in that order.
        await tx.query('SELECT pg_advisory_xact_lock($1::bigint)',['8218004211741']);
        const requestLock=createHash('sha256').update('request:'+input.requestId).digest().readBigInt64BE();
        await tx.query('SELECT pg_advisory_xact_lock($1::bigint)',[requestLock.toString()]);
        const existing=await tx.query<{case_id:string;request_digest:Buffer}>('SELECT case_id,request_digest FROM public_support_mailboxes WHERE request_id=$1',[input.requestId]);
        if(existing.rows[0])return equal(existing.rows[0].request_digest,requestDigest)?{reference:existing.rows[0].case_id}:null;
        const global=await tx.query<{count:string}>('SELECT count(*) FROM public_support_mailboxes WHERE consent_at>$1',[now-60*60_000]);
        if(Number(global.rows[0].count)>=20)return null;
        await tx.query('SELECT pg_advisory_xact_lock($1::bigint)',[recipientTag.readBigInt64BE().toString()]);
        const {rows}=await tx.query<{ count:string }>('SELECT count(*) FROM public_support_mailboxes WHERE address_tag=$1 AND consent_at>$2',[recipientTag,now-24*60*60_000]);
        if(Number(rows[0].count)>=1)return null;
        await tx.query(`INSERT INTO company_cases(id,kind,title,description,priority,created_by,created_at,updated_at)
          VALUES($1,'support',$2,$3,'normal',$4,$5,$5)`,[id,'Website contact · '+input.topic,input.message,PUBLIC_MAILBOX_ACTOR,now]);
        await tx.query(`INSERT INTO company_case_events(id,case_id,actor_id,event,note,created_at)
          VALUES($1,$2,$3,'created','Public contact; separate verified-mailbox consent requested.',$4)`,[randomUUID(),id,PUBLIC_MAILBOX_ACTOR,now]);
        await tx.query(`INSERT INTO public_support_mailboxes(case_id,request_id,request_digest,address_cipher,address_tag,proof_digest,consent_version,
          consent_at,proof_expires_at,challenge_attempt,challenge_state) VALUES($1,$2,$3,$4,$5,$6,1,$7,$8,$9,'claimed')`,
          [id,input.requestId,requestDigest,encrypt(input.address,id),recipientTag,digest(id,proof),now,now+PUBLIC_MAILBOX_PROOF_TTL_MS,attempt]);
        await audit(tx,id,PUBLIC_MAILBOX_ACTOR,'verification_claimed',now);return true;
      });
      if(claimed!==true)return claimed;
      const outcome=await deliver({kind:'verify',caseId:id,recipient:input.address,proof,attempt});
      try { await withTransaction(async tx=>{
        await tx.query(`UPDATE public_support_mailboxes SET challenge_state=$2 WHERE case_id=$1 AND challenge_attempt=$3 AND challenge_state='claimed'`,[id,outcome,attempt]);
        await audit(tx,id,PUBLIC_MAILBOX_ACTOR,'verification_'+outcome,Date.now());
      }); } catch {/* claimed remains quarantined; never retry */}
      return {reference:id};
    },
    async verify(id:unknown,proof:unknown,now=Date.now()) {
      if(typeof id!=='string'||!UUID.test(id)||typeof proof!=='string'||!PROOF.test(proof))return false;
      return withTransaction(async tx=>{
        const row=await getMailbox(tx,id);
        if(!row||!openCase(row)||row.challenge_state!=='accepted'||row.verified_at!==null||row.revoked_at!==null
          ||Number(row.proof_expires_at)<=now||!equal(row.proof_digest,digest(id,proof)))return false;
        await tx.query('UPDATE public_support_mailboxes SET verified_at=$2,consent_expires_at=$3 WHERE case_id=$1',[id,now,now+PUBLIC_MAILBOX_CONSENT_TTL_MS]);
        await audit(tx,id,'system:public_mailbox_proof','verified',now);return true;
      });
    },
    async exists(id:string) {
      const result=await getPool().query('SELECT 1 FROM public_support_mailboxes WHERE case_id=$1',[id]);
      return result.rowCount===1;
    },
    async status(id:string,actor:StaffActor,now=Date.now()) {
      return withTransaction(async tx=>{
        const row=await getMailbox(tx,id);
        if(!row||!await durableStaffAccess(tx,row,actor))return null;
        await audit(tx,id,actor.id,'status_read',now);
        return {state:state(row,now),version:row.version};
      });
    },
    async revoke(id:string,actor:StaffActor,now=Date.now()) {
      return withTransaction(async tx=>{
        const row=await getMailbox(tx,id);
        if(!row||!openCase(row)||!await durableStaffAccess(tx,row,actor)||row.revoked_at!==null||row.reply_state==='claimed')return false;
        await tx.query('UPDATE public_support_mailboxes SET revoked_at=$2 WHERE case_id=$1',[id,now]);
        await audit(tx,id,actor.id,'consent_revoked',now);return true;
      });
    },
    async preview(id:string,actor:StaffActor,version:unknown,t:unknown,now=Date.now()) {
      if(!templateValid(t)||!Number.isInteger(version))return null;
      return withTransaction(async tx=>{
        const row=await getMailbox(tx,id);
        if(!row||!openCase(row)||!await durableStaffAccess(tx,row,actor)||!active(row,now)||row.reply_state||row.version!==version)return null;
        const expires=now+REVIEW_TTL_MS;
        await audit(tx,id,actor.id,'reply_preview_reviewed',now);
        return {subject:'BTS Labs public enquiry',message:PUBLIC_MAILBOX_TEMPLATES[t],template:t,reviewToken:reviewToken(id,actor,row.version,t,expires)};
      });
    },
    async publish(id:string,actor:StaffActor,version:unknown,t:unknown,token:unknown,now=Date.now()) {
      if(!templateValid(t)||typeof version!=='number'||!Number.isInteger(version)||!validReview(token,id,actor,version,t,now))return null;
      const mail=await withTransaction(async tx=>{
        const row=await getMailbox(tx,id);
        if(!row||!openCase(row)||!await durableStaffAccess(tx,row,actor)||!active(row,now)||row.reply_state||row.version!==version)return null;
        const recipient=decrypt(row.address_cipher,id);
        if(!EMAIL.test(recipient)||isUndeliverableAddress(recipient)||!equal(row.address_tag,tag(recipient)))return null;
        const attempt=randomUUID();
        await tx.query(`UPDATE public_support_mailboxes SET reply_state='claimed',reply_attempt=$2,
          reply_actor=$3,reply_template=$4,reply_claimed_at=$5 WHERE case_id=$1`,[id,attempt,actor.id,t,now]);
        await audit(tx,id,actor.id,'reply_claimed',now);
        return {kind:'reply',caseId:id,recipient,template:t,attempt} as const;
      });
      if(!mail)return null;
      const outcome=await deliver(mail);
      try { await withTransaction(async tx=>{
        await tx.query(`UPDATE public_support_mailboxes SET reply_state=$2,reply_finished_at=$3 WHERE case_id=$1 AND reply_state='claimed' AND reply_attempt=$4`,
          [id,outcome,Date.now(),mail.attempt]);
        await audit(tx,id,actor.id,'reply_'+outcome,Date.now());
      }); return {state:outcome}; }
      catch {return {state:'unknown' as const};}
    },
  };
}
export type PublicSupportMailbox = NonNullable<ReturnType<typeof createPublicSupportMailbox>>;
