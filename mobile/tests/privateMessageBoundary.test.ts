import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RiderCommsClient } from '../src/api/client.ts';

const message = { id: 'm1', fromRiderId: 'owner', toRiderId: 'peer', text: 'hello', createdAt: 123 };
const friend = { riderId: 'peer', displayName: 'Peer', handle: 'peer', avatarId: 'a' };
function makeClient(body: unknown, mode: 'legacy' | 'native-required' = 'legacy') {
  const requests: string[] = [];
  const fake = (async (url: string) => {
    requests.push(url);
    return { ok: true, status: 200, json: async () => body } as Response;
  }) as typeof fetch;
  const client = new RiderCommsClient('https://example.test', fake, 'token', undefined, undefined, { riderId: 'owner', mode });
  return { client, requests };
}

test('rejects a send acknowledgement from another principal (including retry)', async () => {
  const { client } = makeClient({ ...message, fromRiderId: 'foreign' });
  await assert.rejects(client.sendMessage('peer', 'hello', 'local-123456'));
});
test('rejects send acknowledgement for another recipient or body', async () => {
  for (const body of [{ ...message, toRiderId: 'foreign' }, { ...message, text: 'other' }]) {
    await assert.rejects(makeClient(body).client.sendMessage('peer', 'hello'));
  }
});
test('rejects an entire history page if any message is out of the selected pair', async () => {
  await assert.rejects(makeClient({ messages: [message, { ...message, fromRiderId: 'foreign' }], nextCursor: null, peerReadThroughMessageId: null }).client.getMessages('peer'));
});
test('rejects a conversation preview not belonging to the declared friend and owner', async () => {
  await assert.rejects(makeClient({ conversations: [{ friend, lastMessage: { ...message, toRiderId: 'foreign' }, unreadCount: 0 }], nextCursor: null }).client.getConversations());
});
test('legacy pair supports both directions and valid acknowledgement', async () => {
  const inbound = { ...message, id: 'm2', fromRiderId: 'peer', toRiderId: 'owner' };
  const page = { messages: [message, inbound], nextCursor: 'opaque', peerReadThroughMessageId: null };
  assert.deepEqual(await makeClient(page).client.getMessages('peer'), page);
  assert.deepEqual(await makeClient(message).client.sendMessage('peer', 'hello'), message);
  const summaries = { conversations: [{ friend, lastMessage: inbound, unreadCount: 1 }], nextCursor: null };
  assert.deepEqual(await makeClient(summaries).client.getConversations(), summaries);
});
test('native-required mode denies every legacy private path before fetch including retries and direct-chat reports', async () => {
  const { client, requests } = makeClient(message, 'native-required');
  for (const op of [() => client.sendMessage('peer', 'hello', 'local-123456'), () => client.getMessages('peer'), () => client.getConversations(), () => client.getUnreadMessageCount(), () => client.sendTyping('peer'), () => client.deleteMessage('m1'), () => client.markMessagesRead('peer'), () => client.getSocialEvents(), () => client.reportRider('peer', 'harassment', 'Reported from the direct-message screen')]) {
    await assert.rejects(async () => op());
  }
  assert.deepEqual(requests, []);
});

test('current session is rechecked across response and body awaits; stale work cannot return or post', async () => {
  let current = true, requests = 0;
  let finish: ((value: Response) => void) | undefined;
  const scope = { riderId: 'owner', mode: 'legacy' as const, isCurrent: () => current };
  const fake = (() => { requests++; return new Promise<Response>(resolve => { finish = resolve; }); }) as typeof fetch;
  const client = new RiderCommsClient('https://example.test', fake, 'token', undefined, undefined, scope);
  const pending = client.sendMessage('peer', 'hello');
  current = false;
  finish!(Response.json(message));
  await assert.rejects(pending);
  await assert.rejects(client.reportRider('peer', 'other'));
  await assert.rejects(client.getMessages('peer'));
  assert.equal(requests, 1);
  current = true;
  const duringBody = new RiderCommsClient('https://example.test', (() => Promise.resolve({
    ok: true, status: 200, json: async () => { current = false; return message; },
  } as Response)) as typeof fetch, 'token', undefined, undefined, scope);
  await assert.rejects(duringBody.sendMessage('peer', 'hello'));
});

test('rejects malformed or repeated message/conversation pages and projects exact event invalidation fields', async () => {
  for (const body of [null, [], { messages: null, nextCursor: null }, { messages: [message, message], nextCursor: null },
    { messages: [{ ...message, createdAt: -1 }], nextCursor: null }, { messages: [{ ...message, id: '' }], nextCursor: null },
    { messages: [{ ...message, text: '' }], nextCursor: null }, { messages: [message], nextCursor: 5 },
    { messages: [message], nextCursor: 'same' }]) {
    await assert.rejects(makeClient(body).client.getMessages('peer', { before: 'same' }));
  }
  await assert.rejects(makeClient(message).client.sendMessage('owner', 'hello'));
  const item = { friend, lastMessage: message, unreadCount: 0 };
  for (const body of [{ conversations: null, nextCursor: null }, { conversations: [item,item], nextCursor: null },
    { conversations: [{ ...item, friend: null }], nextCursor: null }, { conversations: [{ ...item, friend: { ...friend, riderId: 'owner' } }], nextCursor: null },
    { conversations: [{ ...item, friend: { ...friend, displayName: 1 } }], nextCursor: null },
    { conversations: [{ ...item, friend: { ...friend, handle: null } }], nextCursor: null },
    { conversations: [{ ...item, friend: { ...friend, avatarId: null } }], nextCursor: null },
    { conversations: [{ ...item, unreadCount: -1 }], nextCursor: null }, { conversations: [item], nextCursor: 'same' }]) {
    await assert.rejects(makeClient(body).client.getConversations({ before: 'same' }));
  }
  const event = { cursor: 'a', type: 'message', actorRiderId: 'peer', entityId: 'm1', createdAt: 123 };
  const valid = { events: [{...event, text: 'foreign data' }], cursor: 'a', hasMore: false };
  assert.deepEqual(await makeClient(valid).client.getSocialEvents(), { events: [event], cursor: 'a', hasMore: false });
  for (const body of [{ events: null, cursor: 'b', hasMore: false }, { events: [event], cursor: '', hasMore: false },
    { events: [event], cursor: 'b', hasMore: 'false' }, { events: [event, event], cursor: 'b', hasMore: false },
    { events: [{ ...event, cursor: '' }], cursor: 'b', hasMore: false }, { events: [{ ...event, type: 'unknown' }], cursor: 'b', hasMore: false },
    { events: [{ ...event, type: 42 }], cursor: 'b', hasMore: false }, { events: [{ ...event, actorRiderId: '' }], cursor: 'b', hasMore: false },
    { events: [{ ...event, entityId: null }], cursor: 'b', hasMore: false }, { events: [{ ...event, createdAt: NaN }], cursor: 'b', hasMore: false },
    { events: [event], cursor: 'same', hasMore: true },{ events: [], cursor: 'a', hasMore: true },
    { events: [{ ...event, cursor: 'same' }], cursor: 'same', hasMore: false }]) await assert.rejects(makeClient(body).client.getSocialEvents({ after: 'same' }));
  await assert.rejects(makeClient({ unreadCount: -1 }).client.getUnreadMessageCount());
  await assert.rejects(makeClient({ readThroughSeq: '1' }).client.markMessagesRead('peer'));
});

test('scope is immutable and private HTTP errors do not expose raw message payload', async () => {
  const mutable: { riderId: string; mode: 'legacy'|'native-required' } = { riderId: 'owner', mode: 'native-required' };
  let requests = 0;
  const fake = (async () => { requests++; return Response.json({ error: 'foreign message body' }, { status: 401 }); }) as typeof fetch;
  const sealed = new RiderCommsClient('https://example.test', fake, 'token', undefined, undefined, mutable);
  mutable.mode = 'legacy';
  await assert.rejects(sealed.getMessages('peer'));
  assert.equal(requests,0);
  let unauthorized = 0;
  const client = new RiderCommsClient('https://example.test', fake, 'token', () => { unauthorized++; }, undefined, { riderId: 'owner', mode: 'legacy' });
  await assert.rejects(client.sendMessage('peer','hello'), error => error instanceof Error && !error.message.includes('foreign message body'));
  assert.equal(unauthorized,1);
  await assert.rejects(new RiderCommsClient('https://example.test',fake,'token').getMessages('peer'));
  await assert.rejects(new RiderCommsClient('https://example.test',fake,undefined,undefined,undefined,{riderId:'owner',mode:'legacy'}).getMessages('peer'));
  await assert.rejects(new RiderCommsClient('https://example.test',fake,'token',undefined,undefined,{riderId:'',mode:'legacy'}).getMessages('peer'));
  assert.equal(requests,1);
});

test('private HTTP rejection and malformed response never surface JSON parser or foreign text', async () => {
  let parsed = 0;
  const invalid = (status: number) => ({ ok: status === 200, status, headers: new Headers({ 'Content-Type': 'application/json' }), json: async () => { parsed++; throw new SyntaxError('foreign private body'); } } as unknown as Response);
  for (const status of [403, 200]) {
    const client = new RiderCommsClient('https://example.test', (async () => invalid(status)) as typeof fetch, 'token', undefined, undefined, { riderId: 'owner', mode: 'legacy' });
    await assert.rejects(client.getMessages('peer'), error => error instanceof Error && !error.message.includes('foreign private body'));
  }
  assert.equal(parsed, 1);
});
