import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { authenticatedFetch, clearSharedTestState, postJson, startTestServer } from './httpTestUtils.ts';
import type { TestServer } from './httpTestUtils.ts';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { PushStore } from '../src/pushStore.ts';
import { AuthStore, sessionTokenHash } from '../src/authStore.ts';
import type { PushContent, PushEvent } from '../src/pushNotifier.ts';

const hasDatabase = Boolean(process.env.DATABASE_URL);
const P256DH = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const AUTH = 'BTBZMqHH6r4Tts7J_aSIgg';

before({ skip: !hasDatabase && 'DATABASE_URL not set' }, async () => {
  await ensureMigrated();
  await getPool().query('TRUNCATE push_subscriptions');
});
after({ skip: !hasDatabase }, async () => { await resetDbForTests(); });

describe('push notification devices and triggers', { skip: !hasDatabase && 'DATABASE_URL not set; skipping Postgres-backed push tests' }, () => {
  const sent: Array<{ riderId: string; event: PushEvent; content: PushContent }> = [];
  let ctx: TestServer;
  before(async () => {
    await clearSharedTestState();
    ctx = startTestServer({ pushNotifier: { notify: async (riderId, event, content) => { sent.push({ riderId, event, content }); } } });
    await ctx.ready;
  });
  after(() => ctx.close());

  it('serves one stable VAPID public key', async () => {
    ctx.authStore.createTestSession('push-a');
    const first = await (await authenticatedFetch(ctx, 'push-a', '/push/web-key')).json() as { publicKey: string };
    assert.equal(Buffer.from(first.publicKey, 'base64url').length, 65);
    const again = await new PushStore().getVapidKeys();
    assert.equal(again.publicKey, first.publicKey);
  });

  it('a transient VAPID storage error can be retried on the same store', async (test) => {
    const pool = getPool();
    const original = pool.query.bind(pool);
    const fault = test.mock.method(pool, 'query', (...args: unknown[]) => {
      if (String(args[0]).includes('INSERT INTO server_keys')) throw new Error('fixture storage unavailable');
      return (original as (...a: unknown[]) => unknown)(...args);
    });
    const push = new PushStore();
    try { await assert.rejects(push.getVapidKeys(), /fixture storage unavailable/); }
    finally { fault.mock.restore(); }
    const keys = await push.getVapidKeys();
    assert.equal(Buffer.from(keys.publicKey, 'base64url').length, 65);
  });

  it('registers browser and phone devices, rejecting anything that is not a push service', async () => {
    ctx.authStore.createTestSession('push-a');
    const put = (body: unknown) => authenticatedFetch(ctx, 'push-a', '/push/subscriptions', { method: 'PUT', body: JSON.stringify(body) });
    assert.equal((await put({ kind: 'web', endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: P256DH, auth: AUTH } })).status, 200);
    assert.equal((await put({ kind: 'expo', token: 'ExponentPushToken[abcdefghijkl]' })).status, 200);
    assert.equal((await put({ kind: 'web', endpoint: 'https://169.254.169.254/latest', keys: { p256dh: P256DH, auth: AUTH } })).status, 400);
    assert.equal((await put({ kind: 'web', endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: { p256dh: 'short', auth: AUTH } })).status, 400);
    assert.equal((await put({ kind: 'expo', token: 'not-a-token' })).status, 400);
    const unsupported = await put({ kind: 'unsupported' });
    assert.equal(unsupported.status, 400);
    assert.deepEqual(await unsupported.json(), { error: 'kind must be web or expo' });
    const devices = await new PushStore().listForRider('push-a');
    assert.deepEqual(devices.map((device) => device.kind).sort(), ['expo', 'web']);

    // A device moves with the account signed in on it.
    ctx.authStore.createTestSession('push-b');
    assert.equal((await authenticatedFetch(ctx, 'push-b', '/push/subscriptions', { method: 'PUT', body: JSON.stringify({ kind: 'expo', token: 'ExponentPushToken[abcdefghijkl]' }) })).status, 200);
    assert.equal((await new PushStore().listForRider('push-a')).length, 1);

    // Removing only works on your own devices.
    await authenticatedFetch(ctx, 'push-b', '/push/subscriptions', { method: 'DELETE', body: JSON.stringify({ address: 'https://fcm.googleapis.com/fcm/send/abc' }) });
    assert.equal((await new PushStore().listForRider('push-a')).length, 1);
    await authenticatedFetch(ctx, 'push-a', '/push/subscriptions', { method: 'DELETE', body: JSON.stringify({ address: 'https://fcm.googleapis.com/fcm/send/abc' }) });
    assert.equal((await new PushStore().listForRider('push-a')).length, 0);
  });

  it('answers 409 when a push address belongs to another signed-in rider', async () => {
    const auth = new AuthStore(async () => true, async () => true);
    await getPool().query("DELETE FROM users WHERE username = 'push_owner409'");
    const owner = await auth.signUp('push_owner409', 'push_owner409@example.com', 'correct-horse-battery');
    assert.ok('token' in owner);
    await new PushStore().upsert({ riderId: owner.riderId, kind: 'expo', address: 'ExponentPushToken[ownerphone02]', p256dh: null, auth: null, sessionTokenHash: sessionTokenHash(owner.token) });
    ctx.authStore.createTestSession('push-c');
    const response = await authenticatedFetch(ctx, 'push-c', '/push/subscriptions', { method: 'PUT', body: JSON.stringify({ kind: 'expo', token: 'ExponentPushToken[ownerphone02]' }) });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: 'push_address_in_use' });
    // The owner keeps it.
    assert.deepEqual((await new PushStore().listForRider(owner.riderId)).map((d) => d.address), ['ExponentPushToken[ownerphone02]']);
  });

  it('notifies on a friend request, its acceptance and each message', async () => {
    ctx.authStore.createTestSession('push-sam');
    ctx.authStore.createTestSession('push-jo');
    await ctx.profileStore.update('push-sam', { displayName: 'Sam' });
    sent.length = 0;
    const request = await (await postJson(ctx, 'push-sam', '/friends/requests', { toRiderId: 'push-jo' })).json() as { id: string };
    assert.equal(sent[0]?.riderId, 'push-jo');
    assert.equal(sent[0]?.event, 'friend_request');
    assert.equal(sent[0]?.content.route, '#friends');
    assert.equal(sent[0]?.content.requestId, request.id);
    assert.match(sent[0]!.content.body, /^Sam \(/);

    assert.equal((await postJson(ctx, 'push-jo', `/friends/requests/${request.id}/accept`, {})).status, 200);
    assert.equal(sent[1]?.riderId, 'push-sam');
    assert.equal(sent[1]?.event, 'friend_accepted');
    assert.equal(sent[1]?.content.route, '#chat:push-jo');

    assert.equal((await postJson(ctx, 'push-sam', '/messages', { toRiderId: 'push-jo', text: 'See you at the café?' })).status, 201);
    assert.deepEqual(sent[2], {
      riderId: 'push-jo',
      event: 'message',
      content: { title: 'New message', body: 'Open Rider Comms to read your message.', route: '#chat:push-sam', tag: 'chat-push-sam' },
    });
  });

  it('tells every other ride member about a new regroup point, and not the host', async () => {
    sent.length = 0;
    const made = await postJson(ctx, 'push-host', '/rides', {});
    const { rideId, code } = await made.json() as { rideId: string; code: string };
    await postJson(ctx, 'push-rider', '/rides/join', { code });
    const put = (body: unknown) => authenticatedFetch(ctx, 'push-host', `/rides/${rideId}/regroup`, { method: 'PUT', body: JSON.stringify(body) });
    await put({ lat: 51.6, lon: -0.2, label: 'Esso, A1' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(sent, [{ riderId: 'push-rider', event: 'regroup', content: { title: 'Regroup point', body: 'Regroup at Esso, A1.', route: '#map', tag: `regroup:${rideId}` } }]);
    // Clearing the point sends nothing.
    sent.length = 0;
    await authenticatedFetch(ctx, 'push-host', `/rides/${rideId}/regroup`, { method: 'DELETE' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(sent, []);
    await authenticatedFetch(ctx, 'push-host', `/rides/${rideId}`, { method: 'DELETE' });
  });
});

describe('push devices follow the sign-in that registered them', { skip: !hasDatabase && 'DATABASE_URL not set' }, () => {
  const store = new PushStore();
  const auth = new AuthStore(async () => true, async () => true);
  const device = (riderId: string, token: string, address: string) =>
    store.upsert({ riderId, kind: 'expo', address, p256dh: null, auth: null, sessionTokenHash: sessionTokenHash(token) });
  const signIn = async (username: string) => {
    await getPool().query('DELETE FROM users WHERE username = $1', [username]);
    const result = await auth.signUp(username, `${username}@example.com`, 'correct-horse-battery');
    assert.ok('token' in result);
    const second = await auth.logIn(username, 'correct-horse-battery');
    assert.ok('token' in second);
    return { riderId: result.riderId, first: result.token, second: second.token };
  };

  it('drops a device when its session is revoked from another device, or signs out', async () => {
    const rider = await signIn('push_session');
    await device(rider.riderId, rider.first, 'ExponentPushToken[lostphone001]');
    await device(rider.riderId, rider.second, 'ExponentPushToken[keptphone001]');
    const sessions = await auth.listSessions(rider.riderId, rider.second);
    const lost = sessions.find((session) => !session.current)!;
    assert.equal(await auth.revokeSession(rider.riderId, lost.id), true);
    assert.deepEqual((await store.listForRider(rider.riderId)).map((d) => d.address), ['ExponentPushToken[keptphone001]']);
    await auth.revokeToken(rider.second);
    assert.deepEqual(await store.listForRider(rider.riderId), []);
  });

  it('keeps a device with the rider signed in on it unless it has really changed hands', async () => {
    const owner = await signIn('push_owner');
    const other = await signIn('push_other');
    const otherHash = sessionTokenHash(other.first);
    // An Expo token another rider is still signed in with stays theirs.
    await device(owner.riderId, owner.first, 'ExponentPushToken[ownerphone01]');
    assert.equal(await store.upsert({ riderId: other.riderId, kind: 'expo', address: 'ExponentPushToken[ownerphone01]', p256dh: null, auth: null, sessionTokenHash: otherHash }), false);
    assert.deepEqual((await store.listForRider(owner.riderId)).map((d) => d.address), ['ExponentPushToken[ownerphone01]']);
    assert.deepEqual(await store.listForRider(other.riderId), []);
    // A browser endpoint moves only with its own secret auth key.
    const endpoint = 'https://fcm.googleapis.com/fcm/send/ownerbrowser';
    await store.upsert({ riderId: owner.riderId, kind: 'web', address: endpoint, p256dh: P256DH, auth: AUTH, sessionTokenHash: sessionTokenHash(owner.first) });
    assert.equal(await store.upsert({ riderId: other.riderId, kind: 'web', address: endpoint, p256dh: P256DH, auth: 'AAAAAAAAAAAAAAAAAAAAAA', sessionTokenHash: otherHash }), false);
    assert.equal(await store.upsert({ riderId: other.riderId, kind: 'web', address: endpoint, p256dh: P256DH, auth: AUTH, sessionTokenHash: otherHash }), true);
    assert.deepEqual((await store.listForRider(other.riderId)).map((d) => d.address), [endpoint]);
    // Once the owner's sign-in has ended, the phone can move to whoever signs in on it.
    await getPool().query(`UPDATE account_sessions SET expires_at = now() - interval '1 minute' WHERE token_hash = $1`, [sessionTokenHash(owner.first)]);
    assert.equal(await store.upsert({ riderId: other.riderId, kind: 'expo', address: 'ExponentPushToken[ownerphone01]', p256dh: null, auth: null, sessionTokenHash: otherHash }), true);
    assert.deepEqual(await store.listForRider(owner.riderId), []);
  });

  it('preserves a replacement registration against late delete and provider receipt', async () => {
    const rider = await signIn('push_stale');
    const address = 'ExponentPushToken[stalephone1]';
    assert.equal(await device(rider.riderId, rider.first, address), true);
    const original = await store.listForRider(rider.riderId);
    assert.equal(await device(rider.riderId, rider.second, address), true);
    await store.remove(rider.riderId, address, sessionTokenHash(rider.first));
    await store.removeAddresses([address], original);
    assert.deepEqual((await store.listForRider(rider.riderId)).map((d) => d.address), [address]);
    await store.remove(rider.riderId, address, sessionTokenHash(rider.second));
    assert.deepEqual(await store.listForRider(rider.riderId), []);
  });

  it('drops devices whose session expired, and keeps ones registered before sessions were recorded', async () => {
    const rider = await signIn('push_expiry');
    await device(rider.riderId, rider.first, 'ExponentPushToken[expiredphone]');
    await store.upsert({ riderId: rider.riderId, kind: 'expo', address: 'ExponentPushToken[legacyphone1]', p256dh: null, auth: null });
    await getPool().query(`UPDATE account_sessions SET expires_at = now() - interval '1 minute' WHERE token_hash = $1`, [sessionTokenHash(rider.first)]);
    await auth.cleanupExpiredRecords();
    assert.equal(await device(rider.riderId, rider.first, 'ExponentPushToken[expiredphone]'), false);
    assert.deepEqual((await store.listForRider(rider.riderId)).map((d) => d.address), ['ExponentPushToken[legacyphone1]']);
  });
});
