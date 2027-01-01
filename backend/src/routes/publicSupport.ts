import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PublicSupportMailbox } from '../publicSupportMailbox.ts';
import { CompanyCaseStore } from '../companyCaseStore.ts';
import type { RateLimitStore } from '../rateLimitStore.ts';
import { applyCors, consumeRateLimit, rateLimitSubject, readJsonBody, sendEmpty, sendJson } from '../serverHttp.ts';

export const PUBLIC_SUPPORT_ACTOR = 'system:public_support_form';
const ORIGINS = new Set(['https://btslabs.co.uk']);
const TOPICS = new Map([
  ['general', 'General'], ['account', 'Account'], ['subscriptions', 'Subscriptions'],
  ['app', 'App'], ['safety', 'Safety'], ['other', 'Other'],
]);
const cases = new CompanyCaseStore();
const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const hasUnsafeControl = (text: string) => Array.from(text).some(char => {
  const code = char.charCodeAt(0);
  return code < 32 && code !== 9 && code !== 10 || code === 127;
});

export async function handlePublicSupport(
  req: IncomingMessage,
  res: ServerResponse,
  address: string,
  enabled: boolean,
  limit: Pick<RateLimitStore, 'consume'>,
  mailbox?: PublicSupportMailbox,
  verify = false,
) {
  if (!req.headers.origin || !applyCors(req, res, ORIGINS)) {
    return sendJson(res, 403, { error: 'origin_not_allowed' });
  }
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    return sendEmpty(res, 204);
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return sendJson(res, 405, { error: 'method_not_allowed' });
  }
  res.setHeader('Cache-Control','no-store');
  const invalid = () => sendJson(res, 400, { error: 'invalid_support_request' });
  const unavailable = () => sendJson(res, 503, { error: 'support_unavailable' });
  if (!enabled || verify && !mailbox) return unavailable();
  try {
    if (!(await consumeRateLimit(res, limit, rateLimitSubject('ip', address), 'support_contact_ip'))) return;
  } catch {
    return unavailable();
  }
  if (req.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') return invalid();
  let body: Record<string, unknown>;
  try { body = await readJsonBody(req); } catch { return invalid(); }
  if (verify) {
    if(Object.keys(body).length!==2 || !('reference' in body) || !('proof' in body))return invalid();
    try {
      if (!(await consumeRateLimit(res, limit, rateLimitSubject('account', PUBLIC_SUPPORT_ACTOR), 'support_contact_global'))) return;
      return await mailbox!.verify(body.reference,body.proof) ? sendJson(res,200,{verified:true}) : invalid();
    } catch {return unavailable();}
  }
  const consent = Object.keys(body).length===5 && body.consentVersion===1 && typeof body.requestId==='string';
  if ((mailbox && !consent) || (Object.keys(body).length !== 3 && !consent) || typeof body.email !== 'string'
    || typeof body.topic !== 'string' || typeof body.message !== 'string') return invalid();
  const topic = TOPICS.get(body.topic);
  const email = body.email.trim(), message = body.message.replace(/\r\n?/g, '\n').trim();
  if (!topic || email.length > 254 || !EMAIL.test(email) || message.length === 0
    || message.length > 1600 || hasUnsafeControl(message)) return invalid();
  const at = email.lastIndexOf('@');
  try {
    if (!(await consumeRateLimit(res, limit, rateLimitSubject('account', PUBLIC_SUPPORT_ACTOR), 'support_contact_global'))) return;
    if(consent) {
      if(!mailbox)return unavailable();
      const result=await mailbox.intake({address:email.slice(0,at+1)+email.slice(at+1).toLowerCase(),topic,message,consentVersion:1,requestId:body.requestId as string});
      if(!result)return sendJson(res,400,{error:'support_request_not_accepted'});
      return sendJson(res,201,{reference:result.reference,verificationRequired:true});
    }
    const item = await cases.create({
      kind: 'support', title: 'Website contact · ' + topic, priority: 'normal',
      description: 'Unverified reply address: ' + email.slice(0, at + 1) + email.slice(at + 1).toLowerCase() + '\n\n' + message,
      // Never bind an unauthenticated submission to an account or an operator.
      subjectRiderId: null, actorId: PUBLIC_SUPPORT_ACTOR,
    });
    return item ? sendJson(res, 201, { reference: item.id }) : unavailable();
  } catch {
    // Database diagnostics can echo rejected data; don't log or return them.
    return unavailable();
  }
}
