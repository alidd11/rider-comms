import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPublicSupportMailboxTransport } from '../src/email.ts';
import { PUBLIC_MAILBOX_TEMPLATES, type PublicMailboxMail, type PublicMailboxTemplate } from '../src/publicSupportMailboxPolicy.ts';

const config = { from: 'Fixture <sender@btslabs.co.uk>', replyTo: 'fixture-support@btslabs.co.uk', apiKey: 'fixture-not-a-key' };
const caseId = '12345678-1234-4123-8123-123456789abc';
const attempt = '87654321-1234-4123-8123-123456789abc';
const proof = 'A'.repeat(43);
const providerId = '11111111-2222-4333-8444-555555555555';
const verification = Object.freeze({kind:'verify',caseId,attempt,proof,recipient:'visitor@mail.synthetic.example.co.uk'} as const);
const reply = Object.freeze({kind:'reply',caseId,attempt,template:'received',recipient:verification.recipient} as const);
const okay = () => Response.json({ id: providerId });

function fixture(response: () => Promise<Response> | Response = okay) {
  const calls: { url: string; options?: RequestInit }[] = [];
  const fake = async (url: RequestInfo | URL, options?: RequestInit) => {
    calls.push({url:String(url),options});
    return response();
  };
  const transport = createPublicSupportMailboxTransport(config, fake as typeof fetch);
  assert.ok(transport);
  return { transport, calls, fake };
}

function body(call: { options?: RequestInit }) {
  return JSON.parse(String(call.options?.body)) as Record<string, unknown>;
}
const idempotency = (call: { options?: RequestInit }) => new Headers(call.options?.headers).get('Idempotency-Key');

test('missing explicit fetch never falls back to global network',async t=>{
  const globalFetch=t.mock.method(globalThis,'fetch',async()=>Response.json({id:providerId}));
  assert.equal(await createPublicSupportMailboxTransport(config,undefined as unknown as typeof fetch)(verification),'refused');
  assert.equal(globalFetch.mock.callCount(),0);
});

test('missing/malformed configuration refuses without invoking injected fetch',async()=>{
  const { fake, calls } = fixture();
  assert.equal(await createPublicSupportMailboxTransport(undefined, fake as typeof fetch)(verification),'refused');
  for(const invalid of [
    {...config,from:''}, {...config,from:'two@example.invalid,other@example.invalid'},
    {...config,from:'Name\r\nBcc: another <fixture@btslabs.co.uk>'},
    {...config,replyTo:'noreply@btslabs.co.uk'}, {...config,replyTo:'support@example.invalid'},
    {...config,replyTo:'support@example.invalid\r\nCc: someone'},
    {...config,apiKey:''}, {...config,apiKey:'key\ninvalid'}, {...config,timeoutMs:0}, {...config,timeoutMs:15_001},
  ]) assert.equal(await createPublicSupportMailboxTransport(invalid,fake as typeof fetch)(verification),'refused');
  assert.equal(calls.length,0);
});

test('verification sends only generic reference and proof with no link or other data', async()=>{
  const f=fixture();
  assert.equal(await f.transport(verification),'accepted');
  assert.equal(f.calls.length,1);
  const [call]=f.calls;
  assert.equal(call.url,'https://api.resend.com/emails');
  assert.equal(call.options?.method,'POST');
  assert.equal(call.options?.redirect,'error');
  assert.equal(call.options?.cache,'no-store');
  assert.equal(call.options?.credentials,'omit');
  assert.equal(new Headers(call.options?.headers).get('Authorization'),'Bearer '+config.apiKey);
  assert.equal(idempotency(call),'public-support-verify/'+attempt);
  const sent=body(call);
  assert.deepEqual(Object.keys(sent).sort(),['from','html','subject','text','to']);
  assert.equal(sent.from,config.from);
  assert.equal(sent.to,verification.recipient);
  assert.equal(sent.reply_to,undefined);
  assert.equal(sent.subject,'Confirm your BTS Labs enquiry email');
  assert.ok(String(sent.text).includes(caseId));
  assert.ok(String(sent.text).includes(proof));
  assert.match(String(sent.text),/within 30 minutes/);
  assert.ok(String(sent.html).includes(proof));
  assert.doesNotMatch(String(sent.html),/href=|https?:|<script/);
  assert.doesNotMatch(String(sent.text),/https?:|<[^>]+>|\?/);
  assert.ok(!String(sent.text).includes(verification.recipient));
  assert.ok(!String(sent.text).includes(attempt));
});

test('all fixed replies exactly match approved preview, no reference or proof in reply',async()=>{
  const f=fixture();
  let n=0;
  for(const template of Object.keys(PUBLIC_MAILBOX_TEMPLATES) as PublicMailboxTemplate[]){
    const replyAttempt='87654321-1234-4123-8123-'+String(++n).padStart(12,'0');
    assert.equal(await f.transport({...reply,template,attempt:replyAttempt}),'accepted');
    const sent=body(f.calls.at(-1)!);
    assert.equal(sent.subject,'BTS Labs public enquiry');
    assert.equal(sent.text,PUBLIC_MAILBOX_TEMPLATES[template]);
    assert.equal(sent.to,reply.recipient);
    assert.ok(!String(sent.text).includes(caseId));
    assert.ok(!String(sent.text).includes(proof));
    assert.equal(sent.reply_to,config.replyTo);
    assert.equal(idempotency(f.calls.at(-1)!),'public-support-reply/'+replyAttempt);
  }
});

test('unrecognized, extra or malformed inputs fail without invoking fetch',async()=>{
  const f=fixture();
  for(const invalid of [
    {...verification,proof:'invalid'}, {...verification,proof:proof+'\n'},
    {...verification,recipient:'visitor@mail.synthetic.example.co.uk,extra@mail.synthetic.example.co.uk'},
    {...verification,recipient:'visitor@example.invalid'},
    {...verification,attempt:'invalid'}, {...verification,caseId:'invalid'},
    {...reply,template:'custom reply'}, {...reply,template:'constructor'},
    {...reply,message:'Sensitive freeform draft'}, {...verification,topic:'Private subject'},
    {...verification,kind:'other'},
  ]) assert.equal(await f.transport(invalid as PublicMailboxMail),'refused');
  assert.equal(f.calls.length,0);
});

test('accepted requires a valid provider ID; refusals and uncertain outcomes remain distinct',async()=>{
  for(const status of [400,401,403,422]){
    const f=fixture(()=>Response.json({name:'validation_error',message:'synthetic echoed proof'}, {status}));
    assert.equal(await f.transport(verification),'refused');
    assert.equal(f.calls.length,1);
  }
  for(const response of [
    ()=>Response.json({id:'bad'}),
    ()=>Response.json(null),
    ()=>new Response('invalid json',{status:200}),
    ()=>new Response(null,{status:204}),
    ()=>Response.json({name:'invalid_idempotent_request'},{status:409}),
    ()=>Response.json({name:'concurrent_idempotent_requests'},{status:409}),
    ()=>Response.json({name:'rate_limit_exceeded'},{status:429}),
    ()=>Response.json({}, {status:500}),
    ()=>Response.json({}, {status:503}),
    ()=>{throw new Error('synthetic lost receipt');},
  ]){
    const f=fixture(response);
    assert.equal(await f.transport(verification),'unknown');
    assert.equal(f.calls.length,1);
  }
});

test('same explicit attempt yields identical provider idempotency key and body; fake provider sends only once', async()=>{
  const calls: {options?:RequestInit}[]=[];
  const accepted = new Map<string,string>();
  let processed=0;
  const fake=async (_url: RequestInfo | URL,options?:RequestInit)=>{
    const call={options};calls.push(call);
    const key=idempotency(call)!;
    const request=String(options?.body);
    if(accepted.has(key)){
      if(accepted.get(key)!==request)return Response.json({}, {status:409});
      return okay();
    }
    accepted.set(key,request);processed++;
    throw new Error('synthetic receipt lost after acceptance');
  };
  const transport=createPublicSupportMailboxTransport(config,fake as typeof fetch)!;
  assert.equal(await transport(verification),'unknown');
  assert.equal(calls.length,1); // no automatic retry
  // This explicitly repeated invocation exercises the provider contract;
  // the actual durable mailbox claim prevents it from happening in workflow.
  assert.equal(await transport(verification),'accepted');
  assert.equal(calls.length,2);
  assert.equal(processed,1);
  assert.equal(idempotency(calls[0]),idempotency(calls[1]));
  assert.equal(calls[0].options?.body,calls[1].options?.body);
  assert.equal(await transport({...verification,proof:'B'.repeat(43)}),'unknown');
  assert.equal(processed,1);
});

test('one bounded timeout settles unknown without background retry',async()=>{
  let calls=0;
  const fake=async (_url: RequestInfo | URL,options?:RequestInit)=>{
    calls++;
    assert.ok(options?.signal);
    return await new Promise<Response>((resolve,reject)=>{
      const timeout=setTimeout(()=>resolve(okay()),1000);
      options.signal!.addEventListener('abort',()=>{clearTimeout(timeout);reject(new Error('synthetic abort'));},{once:true});
    });
  };
  const transport=createPublicSupportMailboxTransport({...config,timeoutMs:5},fake as typeof fetch)!;
  assert.equal(await transport(verification),'unknown');
  assert.equal(calls,1);
});

test('mutable caller configuration cannot change a claimed attempt payload', async()=>{
 const mutable={...config};
 const calls:RequestInit[]=[];
 const fake=async (_url:RequestInfo|URL,init?:RequestInit)=>{calls.push(init!);return okay();};
 const transport=createPublicSupportMailboxTransport(mutable,fake as typeof fetch);
 assert.equal(await transport(reply),'accepted');
 mutable.apiKey='other-fixture-key';
 mutable.from='Other <other@btslabs.co.uk>';
 mutable.replyTo='other@btslabs.co.uk';
 assert.equal(await transport(reply),'accepted');
 assert.equal(calls[0].body,calls[1].body);
 assert.deepEqual(calls[0].headers,calls[1].headers);
});
