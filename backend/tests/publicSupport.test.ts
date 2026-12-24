import { after, before, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { CompanyCaseStore } from '../src/companyCaseStore.ts';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { PUBLIC_SUPPORT_ACTOR } from '../src/routes/publicSupport.ts';
import { authenticatedFetch, startTestServer } from './httpTestUtils.ts';
import type { TestServer } from './httpTestUtils.ts';

const endpoint = '/support/contact';
const origin = 'https://btslabs.co.uk';
const submission = { email: 'Fixture@Example.Invalid', topic: 'app', message: 'A fictional request.' };
const request = (ctx: TestServer, payload: unknown = submission, headers: Record<string, string> = { Origin: origin }) =>
  fetch(ctx.baseUrl() + endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(payload) });
const allow = async () => ({ allowed: true, retryAfterSeconds: 0 });

describe('contact form protocol', () => {
  it('does not accept requests by default, or permit any other origin', async () => {
    const consume = mock.fn(allow);
    const ctx = startTestServer({ allowedOrigins: ['https://somewhere.example'], rateLimitStore: { consume } });
    try {
      await ctx.ready;
      const health = await fetch(ctx.baseUrl() + '/health', { headers: { Origin: origin } });
      assert.equal(health.status, 403);
      for (const headers of [{}, { Origin: 'https://somewhere.example' }, { Origin: 'https://btslabs.co.uk.example' }, { Origin: 'null' }]) {
        const rejected = await request(ctx, submission, headers as Record<string, string>);
        assert.equal(rejected.status, 403);
        assert.equal(rejected.headers.get('access-control-allow-origin'), null);
      }
      const preflight = await fetch(ctx.baseUrl() + endpoint, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' } });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
      assert.equal(preflight.headers.get('access-control-allow-methods'), 'POST, OPTIONS');
      assert.equal((await fetch(ctx.baseUrl() + endpoint, { headers: { Origin: origin } })).status, 405);
      const disabled = await request(ctx);
      assert.equal(disabled.status, 503);
      assert.deepEqual(await disabled.json(), { error: 'support_unavailable' });
      assert.equal(consume.mock.callCount(), 0);
    } finally { await ctx.close(); }
  });

  it('validates the JSON contract without echoing private values', async () => {
    const ctx = startTestServer({ supportContactEnabled: true, rateLimitStore: { consume: allow } });
    try {
      await ctx.ready;
      for (const invalid of [
        null, [], { ...submission, email: 'invalid' }, { ...submission, email: 'Local@invalid' },
        { ...submission, email: 'a@' + 'b.'.repeat(126) + 'invalid' }, { ...submission, topic: 'secret-value' },
        { ...submission, message: '\r\n' }, { ...submission, message: 'a'.repeat(1601) },
        { ...submission, message: 'a'.repeat(33_000) }, { ...submission, message: 'Private\u0000text' },
        { ...submission, subjectRiderId: 'target' },
      ]) {
        const response = await request(ctx, invalid);
        assert.equal(response.status, 400);
        assert.deepEqual(await response.json(), { error: 'invalid_support_request' });
      }
      assert.equal((await request(ctx, submission, { Origin: origin, 'Content-Type': 'text/plain' })).status, 400);
      const malformed = await fetch(ctx.baseUrl() + endpoint, {
        method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{',
      });
      assert.equal(malformed.status, 400);
    } finally { await ctx.close(); }
  });

  it('applies shared address and global quotas before storing, and fails closed when quotas are unavailable', async () => {
    const store = mock.method(CompanyCaseStore.prototype, 'create', async () => { throw new Error('unexpected store attempt'); });
    try {
      for (const blockedAt of ['support_contact_ip', 'support_contact_global', 'unavailable']) {
        const actions: string[] = [];
        const ctx = startTestServer({ supportContactEnabled: true, rateLimitStore: { consume: async (key, action) => {
          assert.match(key, /^[0-9a-f]{64}$/);
          actions.push(action);
          if (blockedAt === 'unavailable') throw new Error('fixture');
          return { allowed: action !== blockedAt, retryAfterSeconds: 42 };
        } } });
        try {
          await ctx.ready;
          const response = await request(ctx);
          assert.equal(response.status, blockedAt === 'unavailable' ? 503 : 429);
          if (response.status === 429) assert.equal(response.headers.get('retry-after'), '42');
          assert.deepEqual(actions, blockedAt === 'support_contact_global' ? ['support_contact_ip', blockedAt] : ['support_contact_ip']);
        } finally { await ctx.close(); }
      }
      assert.equal(store.mock.callCount(), 0);
    } finally { store.mock.restore(); }
  });

  it('returns a fixed failure if durable intake is unavailable and never logs private values', async () => {
    const logger = mock.fn();
    for (const create of [async () => null, async () => { throw new Error(submission.email + submission.message); }]) {
      const store = mock.method(CompanyCaseStore.prototype, 'create', create);
      const ctx = startTestServer({ supportContactEnabled: true, rateLimitStore: { consume: allow }, logger });
      try {
        await ctx.ready;
        const response = await request(ctx);
        assert.equal(response.status, 503);
        assert.deepEqual(await response.json(), { error: 'support_unavailable' });
        const logged = JSON.stringify(logger.mock.calls);
        assert(!logged.includes(submission.email) && !logged.includes(submission.message));
      } finally { await ctx.close(); store.mock.restore(); }
    }
  });
});

describe('durable website intake', { skip: !process.env.DATABASE_URL }, () => {
  const support = 'rider_site_support_test', viewer = 'rider_site_viewer_test';
  let ctx: TestServer;
  const cleanup = async () => {
    await getPool().query("DELETE FROM rate_limit_events WHERE action IN ('support_contact_ip','support_contact_global')");
    await getPool().query('DELETE FROM company_cases WHERE created_by = $1', [PUBLIC_SUPPORT_ACTOR]);
    await getPool().query('DELETE FROM users WHERE id = ANY($1::text[])', [[support, viewer]]);
  };
  before(async () => {
    await ensureMigrated();
    await cleanup();
    await getPool().query(`INSERT INTO users (id, username, email, password_hash, email_verified_at)
      VALUES ($1,'site_support','support@example.invalid','x',now()),($2,'site_viewer','viewer@example.invalid','x',now())`, [support, viewer]);
    await getPool().query(`INSERT INTO staff_roles(rider_id,role,granted_by,granted_at) VALUES ($1,'support',$1,0)`, [support]);
    ctx = startTestServer({ supportContactEnabled: true });
    await ctx.ready;
  });
  after(async () => {
    await ctx?.close();
    await cleanup();
    await resetDbForTests();
  });
  it('writes an unlinked support case with its audit event and exposes it only to support staff', async () => {
    const response = await request(ctx, { ...submission, message: '  A fictional request.\r\nSecond line.  ' });
    assert.equal(response.status, 201);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const payload = await response.json() as { reference: string };
    assert.deepEqual(Object.keys(payload), ['reference']);
    assert.match(payload.reference, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const path = '/admin/cases/' + payload.reference;
    assert.equal((await fetch(ctx.baseUrl() + path)).status, 401);
    assert.equal((await authenticatedFetch(ctx, viewer, path)).status, 403);
    const detail = await authenticatedFetch(ctx, support, path);
    assert.equal(detail.status, 200);
    const { item, events } = await detail.json() as { item: Record<string, unknown>; events: Array<Record<string, unknown>> };
    assert.equal(item.title, 'Website contact · App');
    assert.equal(item.subjectRiderId, null);
    assert.equal(item.assignedTo, null);
    assert.equal(item.description, 'Unverified reply address: Fixture@example.invalid\n\nA fictional request.\nSecond line.');
    assert.equal(events[0]?.actorId, PUBLIC_SUPPORT_ACTOR);
    assert.equal(events[0]?.event, 'created');
  });
  it('uses the migrated shared PostgreSQL quota and rejects the sixth request from an address', async () => {
    await getPool().query("DELETE FROM rate_limit_events WHERE action IN ('support_contact_ip','support_contact_global')");
    for (let attempt = 0; attempt < 5; attempt++) assert.equal((await request(ctx)).status, 201);
    const limited = await request(ctx);
    assert.equal(limited.status, 429);
    assert(Number(limited.headers.get('retry-after')) > 0);
    const counts = await getPool().query("SELECT action, count(*)::int AS count FROM rate_limit_events WHERE action LIKE 'support_contact_%' GROUP BY action ORDER BY action");
    assert.deepEqual(counts.rows, [{ action: 'support_contact_global', count: 5 }, { action: 'support_contact_ip', count: 5 }]);
  });
});
