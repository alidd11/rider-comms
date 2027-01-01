import { after, before, beforeEach, describe, it } from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { authenticatedFetch, postJson, startTestServer } from './httpTestUtils.ts';
import type { TestServer } from './httpTestUtils.ts';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { CompanyCaseStore, parseCaseCursor, caseKindsForRole, canAccessCaseKind, privacyRequestDueAt } from '../src/companyCaseStore.ts';

import { claimReviewedSupportReply, markAbandonedSupportReplyUnknown, settleSupportReplyAttempt } from '../src/supportReplyDeliveryStore.ts';
import { runReviewedSupportReply } from '../src/supportReplyDelivery.ts';
import { sendSupportReplyEmail } from '../src/email.ts';
import { supportReplyReviewToken } from '../src/supportReplyPreparation.ts';

const hasDatabase = Boolean(process.env.DATABASE_URL);
const ADMIN = 'rider_caseadmin';
const SUPPORT = 'rider_casesupport';
const MOD = 'rider_casemod';
const ANALYST = 'rider_caseanalyst';
const CUSTOMER = 'rider_casecustomer';
const SEEDED = [ADMIN, SUPPORT, MOD, ANALYST, CUSTOMER];
const caseUrl = (id: string) => '/admin/cases/' + id;

describe('company case domain helpers', () => {
  it('restricts different case categories to their operational teams', () => {
    assert.deepEqual(caseKindsForRole('analyst'), []);
    assert.deepEqual(caseKindsForRole('support'), ['support']);
    assert.deepEqual(caseKindsForRole('moderator'), ['appeal']);
    assert.deepEqual(caseKindsForRole('admin'), ['support', 'appeal', 'privacy', 'incident']);
    assert.equal(canAccessCaseKind('support', 'privacy'), false);
    const utc = (text: string) => Date.parse(`${text}Z`);
    assert.equal(privacyRequestDueAt(utc('2026-03-03T10:00:00')), utc('2026-04-03T23:59:59.999'));
    assert.equal(privacyRequestDueAt(utc('2027-01-31T08:00:00')), utc('2027-02-28T23:59:59.999'));
    assert.equal(privacyRequestDueAt(utc('2028-01-31T08:00:00')), utc('2028-02-29T23:59:59.999'));
    assert.equal(privacyRequestDueAt(utc('2026-12-15T00:00:00')), utc('2027-01-15T23:59:59.999'));
    assert.equal(canAccessCaseKind('moderator', 'incident'), false);
    assert.equal(parseCaseCursor(null), null);
    assert.equal(parseCaseCursor('oops'), undefined);
    assert.equal(parseCaseCursor('0:11111111-1111-4111-8111-111111111111'), undefined);
    assert.deepEqual(parseCaseCursor('1234:11111111-1111-4111-8111-111111111111'),
      { at: 1234, id: '11111111-1111-4111-8111-111111111111' });
  });
});

describe('company case API and audit', { skip: !hasDatabase && 'DATABASE_URL not set' }, () => {
  let ctx: TestServer;
  let fixtureReplies: { text: string; to: string; requestKey: string | null }[];
  const cleanup = async () => {
    const pool = getPool();
    await pool.query('DELETE FROM company_cases WHERE created_by = ANY($1::text[])', [SEEDED]);
    await pool.query('DELETE FROM users WHERE id = ANY($1::text[])', [SEEDED]);
  };

  before(async () => {
    await ensureMigrated();
    ctx = startTestServer({ supportReplyTestFetch: async (_url, options) => {
      const { text, to } = JSON.parse(String(options?.body));
      fixtureReplies.push({ text, to, requestKey: new Headers(options?.headers).get('Idempotency-Key') });
      return Response.json({ id: 'dd8518d0-1d17-43f6-baf9-93404b714d66' });
    } });
    await ctx.ready;
  });
  beforeEach(async () => {
    fixtureReplies = [];
    await cleanup();
    await getPool().query(
      `INSERT INTO users (id, username, email, password_hash, email_verified_at, is_admin)
       VALUES ($1,'company_case_admin','caseadmin@example.com','x',now(),true),
        ($2,'company_case_support','casesupport@example.com','x',now(),false),
        ($3,'company_case_mod','casemod@example.com','x',now(),false),
        ($4,'company_case_analyst','caseanalyst@example.com','x',now(),false),
        ($5,'company_case_rider','caserider@example.com','x',now(),false)`, SEEDED,
    );
    await getPool().query(
      `INSERT INTO staff_roles (rider_id, role, granted_by, granted_at)
       VALUES ($1,'support',$3,0),($2,'moderator',$3,0),($4,'analyst',$3,0)`,
      [SUPPORT, MOD, ADMIN, ANALYST],
    );
  });
  after(async () => {
    await ctx.close();
    await cleanup();
    await resetDbForTests();
  });

  const list = (actor: string, query = '') => authenticatedFetch(ctx, actor, '/admin/cases' + query);
  const create = (actor: string, kind: string, title = 'Rider unable to sign in') =>
    postJson(ctx, actor, '/admin/cases', {
      kind, title, description: 'Internal case. No rider message sent.', priority: 'normal',
      subjectRiderId: CUSTOMER,
    });

  it('previews only to a live verified linked rider and exposes no address, internal notes or send path', async (test) => {
    const created = await create(SUPPORT, 'support');
    const { item } = await created.json();
    const path = caseUrl(item.id) + '/reply-preview';
    const draft = { expectedVersion: item.version, message: ' A reply for the rider.\r\nCase checked. ' };
    assert.equal((await fetch(ctx.baseUrl() + path, { method: 'POST' })).status, 401);
    assert.equal((await postJson(ctx, CUSTOMER, path, draft)).status, 403);
    assert.equal((await postJson(ctx, MOD, path, draft)).status, 404);
    assert.equal((await postJson(ctx, SUPPORT, path, { ...draft, expectedVersion: 0 })).status, 400);
    assert.equal((await postJson(ctx, SUPPORT, path, { ...draft, expectedVersion: 2 })).status, 409);
    assert.equal((await postJson(ctx, SUPPORT, path, { ...draft, message: ' '.repeat(4) })).status, 400);
    assert.equal((await postJson(ctx, SUPPORT, path, { ...draft, message: 'a'.repeat(1601) })).status, 400);
    assert.equal((await postJson(ctx, SUPPORT, path, { ...draft, message: 'a\u0000b' })).status, 400);
    const fresh = test.mock.method(ctx.authStore, 'recentlyReauthenticated', async () => false, { times: 1 });
    const staleSession = await postJson(ctx, SUPPORT, path, draft);
    assert.equal(staleSession.status, 403);
    assert.equal((await staleSession.json()).error, 'reauth_required');
    fresh.mock.restore();
    assert.equal((await postJson(ctx, SUPPORT, path, draft)).status, 409); // Reserved fixture address.
    // A syntactically routable fixture. The preview has no mail transport.
    await getPool().query('UPDATE users SET email = $2 WHERE id = $1', [CUSTOMER, 'rider-fixture@example-rider-demo.co.uk']);
    const preview = await postJson(ctx, SUPPORT, path, { ...draft, to: 'contact@example.com' });
    assert.equal(preview.status, 200);
    assert.equal(preview.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await preview.json(), { subject: 'BTS Labs support · ' + item.id,
      message: 'A reply for the rider.\nCase checked.', delivery: 'preview_only' });
    assert.equal((await postJson(ctx, SUPPORT, caseUrl(item.id) + '/reply-send', draft)).status, 404);
    const detail = await (await authenticatedFetch(ctx, SUPPORT, caseUrl(item.id))).json();
    assert.equal(detail.item.version, item.version);
    assert.equal(detail.events.length, 1);
    assert.equal(detail.events[0]?.event, 'created');

    const unlinked = await postJson(ctx, SUPPORT, '/admin/cases', {
      kind: 'support', title: 'Anonymous contact', description: 'Contact email: claimed@example.com',
    });
    const anonymousItem = (await unlinked.json()).item;
    assert.equal((await postJson(ctx, SUPPORT, caseUrl(anonymousItem.id) + '/reply-preview', draft)).status, 409);
    const privateItem = (await (await create(ADMIN, 'privacy')).json()).item;
    assert.equal((await postJson(ctx, ADMIN, caseUrl(privateItem.id) + '/reply-preview', draft)).status, 404);
    await getPool().query('UPDATE users SET email_verified_at = NULL WHERE id = $1', [CUSTOMER]);
    assert.equal((await postJson(ctx, SUPPORT, path, draft)).status, 409);
    await getPool().query('UPDATE users SET email_verified_at = now() WHERE id = $1', [CUSTOMER]);
    await getPool().query('UPDATE company_cases SET assigned_to = $2 WHERE id = $1', [item.id, ADMIN]);
    assert.equal((await postJson(ctx, SUPPORT, path, draft)).status, 409);
    assert.equal((await postJson(ctx, ADMIN, path, draft)).status, 200);
    await getPool().query("UPDATE company_cases SET status = 'closed' WHERE id = $1", [item.id]);
    assert.equal((await postJson(ctx, ADMIN, path, draft)).status, 409);
  });

  it('stages only the freshly reviewed exact reply, atomically and without sending', async () => {
    const { item } = await (await create(SUPPORT, 'support')).json();
    const path = caseUrl(item.id);
    const preview = path + '/reply-preview';
    const prepare = path + '/reply-prepare';
    const draft = { expectedVersion: item.version, message: 'A rider-facing response only.' };
    const envNames = ['BTS_SUPPORT_REPLY_PREPARE_ENABLED', 'BTS_SUPPORT_REPLY_PREPARE_KEY'] as const;
    const existing = envNames.map((name) => process.env[name]);
    try {
      for (const name of envNames) delete process.env[name];
      assert.equal((await postJson(ctx, SUPPORT, prepare, draft)).status, 404);
      process.env.BTS_SUPPORT_REPLY_PREPARE_ENABLED = 'true';
      assert.equal((await postJson(ctx, SUPPORT, prepare, draft)).status, 404);
      process.env.BTS_SUPPORT_REPLY_PREPARE_KEY = randomBytes(32).toString('hex');
      assert.equal((await postJson(ctx, SUPPORT, prepare, draft)).status, 409); // Reserved fixture address.
      await getPool().query('UPDATE users SET email = $2 WHERE id = $1', [CUSTOMER, 'fixture@example-rider-preview.co.uk']);
      const { reviewToken } = await (await postJson(ctx, SUPPORT, preview, draft)).json();
      assert.match(reviewToken, /^\d{13}\.[a-f0-9]{64}$/);
      const reviewed = { ...draft, reviewToken };
      for (const stale of [
        { ...reviewed, message: 'Different content' }, { ...reviewed, reviewToken: 'malformed' },
      ]) {
        const response = await postJson(ctx, SUPPORT, prepare, stale);
        assert.equal(response.status, 409);
        assert.equal((await response.json()).error, 'reply_review_required');
      }
      assert.equal((await postJson(ctx, ADMIN, prepare, reviewed)).status, 409);
      await getPool().query('UPDATE users SET email = $2 WHERE id = $1', [CUSTOMER, 'new-fixture@example-rider-preview.co.uk']);
      assert.equal((await postJson(ctx, SUPPORT, prepare, reviewed)).status, 409);
      await getPool().query('UPDATE users SET email = $2 WHERE id = $1', [CUSTOMER, 'fixture@example-rider-preview.co.uk']);
      const responses = await Promise.all([postJson(ctx, SUPPORT, prepare, reviewed), postJson(ctx, SUPPORT, prepare, reviewed)]);
      assert.deepEqual(responses.map((response) => response.status), [200, 200]);
      const [first, duplicate] = await Promise.all(responses.map((response) => response.json()));
      assert.deepEqual(duplicate, first);
      assert.equal(first.delivery, 'prepared_not_sent');
      assert.equal((await postJson(ctx, SUPPORT, path + '/reply-send', reviewed)).status, 404);
      const { rows } = await getPool().query('SELECT * FROM support_reply_preparations WHERE case_id = $1', [item.id]);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].id, first.id);
      assert.equal(rows[0].actor_id, SUPPORT);
      assert.equal(rows[0].rider_id, CUSTOMER);
      assert.equal(rows[0].case_version, item.version);
      assert.match(rows[0].review_fingerprint, /^[a-f0-9]{64}$/);
      assert.doesNotMatch(JSON.stringify(rows[0]), /rider-facing response|example-rider-preview/);
      assert.notEqual(JSON.stringify(rows[0]).includes(reviewToken), true);
      await getPool().query('UPDATE company_cases SET status = $2, version = version + 1 WHERE id = $1', [item.id, 'closed']);
      assert.equal((await postJson(ctx, SUPPORT, prepare, reviewed)).status, 409);
    } finally {
      envNames.forEach((name, index) => {
        const value = existing[index];
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      });
    }
  });

  it('provides a single private review-bound delivery claim with terminal outcomes and no send route', async () => {
    const { item } = await (await create(SUPPORT, 'support')).json();
    const key = randomBytes(32);
    const env = { BTS_SUPPORT_REPLY_PREPARE_ENABLED: 'true', BTS_SUPPORT_REPLY_PREPARE_KEY: key.toString('hex'),
      BTS_SUPPORT_REPLY_DELIVERY_ENABLED: 'true' };
    const mail = 'fixture@example-rider-delivery.co.uk';
    const now = Date.now();
    const message = 'Support response for the rider.';
    await getPool().query('UPDATE users SET email = $2 WHERE id = $1', [CUSTOMER, mail]);
    const review = (draft: string) => supportReplyReviewToken(key, { caseId: item.id, version: item.version,
      actorId: SUPPORT, riderId: CUSTOMER, email: mail, message: draft }, now);
    const candidate = async (draft: string) => {
      const reviewToken = review(draft);
      const prepared = await new CompanyCaseStore().prepareSupportReply({ id: item.id, version: item.version,
        actorId: SUPPORT, role: 'support', key, message: draft, reviewToken, now });
      assert.ok(prepared.id);
      return { preparationId: prepared.id, caseId: item.id, expectedVersion: item.version,
        actorId: SUPPORT, message: draft, reviewToken, now };
    };
    const request = await candidate(message);
    assert.deepEqual(await claimReviewedSupportReply(request, {}), { error: 'disabled' });
    assert.deepEqual(await claimReviewedSupportReply({ ...request, message: ' ' }, env), { error: 'invalid_reply_message' });
    assert.deepEqual(await claimReviewedSupportReply({ ...request, caseId: randomUUID() }, env), { error: 'not_found' });
    assert.deepEqual(await claimReviewedSupportReply({ ...request, expectedVersion: 2 }, env), { error: 'stale_case' });
    assert.deepEqual(await claimReviewedSupportReply({ ...request, actorId: CUSTOMER }, env), { error: 'not_found' });
    assert.deepEqual(await claimReviewedSupportReply({ ...request, message: 'Changed draft' }, env), { error: 'reply_review_required' });
    assert.deepEqual(await claimReviewedSupportReply({ ...request, preparationId: randomUUID() }, env), { error: 'not_found' });
    await getPool().query('UPDATE users SET email_verified_at = NULL WHERE id = $1', [CUSTOMER]);
    assert.deepEqual(await claimReviewedSupportReply(request, env), { error: 'reply_preview_unavailable' });
    await getPool().query('UPDATE users SET email_verified_at = now() WHERE id = $1', [CUSTOMER]);
    await getPool().query('DELETE FROM staff_roles WHERE rider_id = $1', [SUPPORT]);
    assert.deepEqual(await claimReviewedSupportReply(request, env), { error: 'not_found' });
    await getPool().query("INSERT INTO staff_roles (rider_id, role, granted_by, granted_at) VALUES ($1,'support',$2,0)", [SUPPORT, ADMIN]);

    const attempts = await Promise.all([claimReviewedSupportReply(request, env), claimReviewedSupportReply(request, env)]);
    const acquired = attempts.find((attempt) => attempt.acquired === true);
    assert.ok(acquired?.attemptId);
    assert.ok(acquired.grant);
    assert.equal(JSON.stringify(acquired.grant), '{}');
    assert.doesNotMatch(JSON.stringify(acquired), /example-rider-delivery|Support response/);
    assert.equal(attempts.filter((attempt) => attempt.acquired).length, 1);
    assert.deepEqual(attempts.find((attempt) => attempt.acquired === false), { state: 'claimed', acquired: false });
    assert.equal(await settleSupportReplyAttempt({ preparationId: request.preparationId, attemptId: randomUUID(),
      outcome: 'provider_accepted', providerId: 'c276b7cc-8aac-4935-a8ba-800acf33dc4c', now }), false);
    assert.equal(await markAbandonedSupportReplyUnknown(request.preparationId, now + 1), false);
    // Fake ambiguous send result: no automatically reattempted delivery.
    assert.equal(await markAbandonedSupportReplyUnknown(request.preparationId, now + 15 * 60_000), true);
    assert.deepEqual(await claimReviewedSupportReply(request, env), { state: 'unknown', acquired: false });
    assert.equal(await settleSupportReplyAttempt({ preparationId: request.preparationId, attemptId: acquired.attemptId,
      outcome: 'provider_accepted', providerId: 'c276b7cc-8aac-4935-a8ba-800acf33dc4c', now: now + 15 * 60_000 }), false);

    for (const outcome of ['provider_accepted', 'provider_refused'] as const) {
      const next = await candidate('Synthetic transport outcome: ' + outcome);
      const claim = await claimReviewedSupportReply(next, env);
      assert.ok(claim.attemptId);
      assert.ok(claim.grant);
      if (outcome === 'provider_accepted') {
        const sendEnv = { ...env, RESEND_API_KEY: 'fake', RESEND_FROM_EMAIL: 'fixture@btslabs.co.uk', BTS_SUPPORT_REPLY_TO: 'support@btslabs.co.uk' };
        const previousEnv = Object.keys(sendEnv).map((name) => [name, process.env[name]] as const);
        let fakeCalls = 0;
        try {
          Object.assign(process.env, sendEnv);
          const transport = await sendSupportReplyEmail(claim.grant, { fetchImpl: async (_url, options) => {
            fakeCalls++;
            assert.equal(new Headers(options?.headers).get('Idempotency-Key'), 'support-reply/' + claim.attemptId);
            const body = JSON.parse(String(options?.body));
            assert.equal(body.to, mail);
            assert.equal(body.text, next.message);
            return Response.json({ id: 'c276b7cc-8aac-4935-a8ba-800acf33dc4c' });
          }});
          assert.equal(transport.state, 'provider_accepted');
          assert.equal(fakeCalls, 1);
        } finally {
          for (const [name, value] of previousEnv) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
          }
        }
      }
      const settlement = { preparationId: next.preparationId, attemptId: claim.attemptId, now };
      assert.equal(await settleSupportReplyAttempt(outcome === 'provider_accepted'
        ? { ...settlement, outcome, providerId: 'c276b7cc-8aac-4935-a8ba-800acf33dc4c' } : { ...settlement, outcome }), true);
      assert.deepEqual(await claimReviewedSupportReply(next, env), { state: outcome, acquired: false });
    }
    assert.equal((await postJson(ctx, SUPPORT, caseUrl(item.id) + '/reply-send', request)).status, 404);
    const { rows } = await getPool().query('SELECT * FROM support_reply_delivery_claims WHERE preparation_id = $1', [request.preparationId]);
    assert.equal(rows.length, 1);
    assert.doesNotMatch(JSON.stringify(rows[0]), /example-rider-delivery|Support response|provider_accepted/);
  });

  it('orchestrates exactly one approved fake request and returns only authorised same-case status', async () => {
    const { item } = await (await create(SUPPORT, 'support')).json();
    const { item: otherCase } = await (await create(SUPPORT, 'support', 'Separate dispatch case')).json();
    const env = { BTS_SUPPORT_REPLY_PREPARE_ENABLED: 'true', BTS_SUPPORT_REPLY_PREPARE_KEY: randomBytes(32).toString('hex'),
      BTS_SUPPORT_REPLY_DELIVERY_ENABLED: 'true', RESEND_API_KEY: 'fake', RESEND_FROM_EMAIL: 'fixture@btslabs.co.uk',
      BTS_SUPPORT_REPLY_TO: 'support@btslabs.co.uk' };
    const previousEnv = Object.keys(env).map((name) => [name, process.env[name]] as const);
    try {
      Object.assign(process.env, env);
      const status = (actor: string, caseId = item.id) => authenticatedFetch(ctx, actor, caseUrl(caseId) + '/reply-status');
      const mail = 'fixture@example-rider-status.co.uk';
      await getPool().query('UPDATE users SET email = $2 WHERE id = $1', [CUSTOMER, mail]);
      const statusEmpty = await status(SUPPORT, otherCase.id);
      assert.deepEqual(await statusEmpty.json(), { items: [] });
      const prepare = async (message: string) => {
        const params = { expectedVersion: item.version, message };
        const preview = await postJson(ctx, SUPPORT, caseUrl(item.id) + '/reply-preview', params);
        assert.equal(preview.status, 200);
        const { reviewToken } = await preview.json();
        const prepared = await postJson(ctx, SUPPORT, caseUrl(item.id) + '/reply-prepare', { ...params, reviewToken });
        assert.equal(prepared.status, 200);
        const { id: preparationId } = await prepared.json();
        return { caseId: item.id, actorId: SUPPORT, preparationId, ...params, reviewToken };
      };
      const reviewed = await prepare('Private rider-facing reply text.');
      assert.equal((await (await status(SUPPORT)).json()).items[0].state, 'prepared_not_sent');
      const providerId = '44e28b36-da60-4a97-a7b5-4ec3b6425dc5';
      let calls = 0;
      const fetchImpl: typeof fetch = async (_url, options) => {
        calls++;
        assert.equal(JSON.parse(String(options?.body)).text, reviewed.message);
        assert.equal(JSON.parse(String(options?.body)).to, mail);
        return Response.json({ id: providerId });
      };
      const results = await Promise.all([runReviewedSupportReply(reviewed, { fetchImpl }), runReviewedSupportReply(reviewed, { fetchImpl })]);
      assert.equal(calls, 1);
      assert.ok(results.some((result) => result.state === 'provider_accepted'));
      assert.deepEqual(await runReviewedSupportReply(reviewed, { fetchImpl }), { state: 'provider_accepted', acquired: false });
      assert.equal(calls, 1);
      const observed = await status(SUPPORT);
      assert.equal(observed.status, 200);
      assert.equal(observed.headers.get('cache-control'), 'no-store');
      const { items } = await observed.json();
      assert.equal(items.length, 1);
      assert.deepEqual(Object.keys(items[0]).sort(), ['finishedAt', 'id', 'preparedAt', 'state']);
      assert.equal(items[0].id, reviewed.preparationId);
      assert.equal(items[0].state, 'provider_accepted');
      assert.doesNotMatch(JSON.stringify(items), /@|Private rider|44e28b36|fingerprint/);
      assert.equal((await status(CUSTOMER)).status, 403);
      assert.equal((await status(MOD)).status, 404);
      assert.deepEqual(await (await status(SUPPORT, otherCase.id)).json(), { items: [] });

      const unavailable = await prepare('A second reviewed reply.');
      delete process.env.RESEND_API_KEY;
      assert.deepEqual(await runReviewedSupportReply(unavailable, { fetchImpl }), { state: 'not_attempted' });
      assert.equal(calls, 1);
      process.env.RESEND_API_KEY = env.RESEND_API_KEY;
      const uncertain = await prepare('A third reviewed reply.');
      const ambiguous: typeof fetch = async () => new Response(null, { status: 503 });
      assert.deepEqual(await runReviewedSupportReply(uncertain, { fetchImpl: ambiguous }), { state: 'unknown' });
      const replayedReceipt = await prepare(reviewed.message + ' More context.');
      assert.deepEqual(await runReviewedSupportReply(replayedReceipt, { fetchImpl: async () => Response.json({ id: providerId }) }), { state: 'unknown' });
      assert.deepEqual(await runReviewedSupportReply(replayedReceipt, { fetchImpl }), { state: 'unknown', acquired: false });
      await getPool().query("UPDATE company_cases SET assigned_to = $2, status = 'closed' WHERE id = $1", [item.id, ADMIN]);
      assert.equal((await status(SUPPORT)).status, 404);
      assert.equal((await status(ADMIN)).status, 200);
      const { rows } = await getPool().query(`SELECT p.actor_id, d.provider_message_id FROM support_reply_preparations p
        JOIN support_reply_delivery_claims d ON p.id = d.preparation_id
        WHERE p.id = $1`, [reviewed.preparationId]);
      assert.deepEqual(rows, [{ actor_id: SUPPORT, provider_message_id: providerId }]);
      assert.equal((await postJson(ctx, SUPPORT, caseUrl(item.id) + '/reply-send', reviewed)).status, 404);
    } finally {
      for (const [name, value] of previousEnv) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  it('requires explicit fresh confirmation and an exact review for the locally injected test adapter only', async (test) => {
    const { item } = await (await create(SUPPORT, 'support')).json();
    const path = caseUrl(item.id);
    const sendPath = path + '/reply-confirm-test';
    const mail = 'fixture@example-rider-confirm.co.uk';
    const draft = { expectedVersion: item.version, message: 'This is the approved case reply.' };
    const env = { BTS_SUPPORT_REPLY_PREPARE_ENABLED: 'true', BTS_SUPPORT_REPLY_PREPARE_KEY: randomBytes(32).toString('hex'),
      BTS_SUPPORT_REPLY_DELIVERY_ENABLED: 'true', RESEND_API_KEY: 'fake', RESEND_FROM_EMAIL: 'fixture@btslabs.co.uk',
      BTS_SUPPORT_REPLY_TO: 'support@btslabs.co.uk', BTS_SUPPORT_REPLY_CONFIRMATION_TEST_ENABLED: 'true' };
    const previous = Object.keys(env).map((name) => [name, process.env[name]] as const);
    const unconfigured = startTestServer();
    try {
      await unconfigured.ready;
      Object.assign(process.env, env);
      delete process.env.BTS_SUPPORT_REPLY_CONFIRMATION_TEST_ENABLED;
      await getPool().query('UPDATE users SET email = $2 WHERE id = $1', [CUSTOMER, mail]);
      const noFlag = await postJson(ctx, SUPPORT, path + '/reply-preview', draft);
      assert.equal((await noFlag.json()).localConfirmationAvailable, undefined);
      assert.equal((await postJson(ctx, SUPPORT, sendPath, draft)).status, 404);
      process.env.BTS_SUPPORT_REPLY_CONFIRMATION_TEST_ENABLED = 'true';
      assert.equal((await postJson(unconfigured, SUPPORT, sendPath, draft)).status, 404);
      const response = await postJson(ctx, SUPPORT, path + '/reply-preview', draft);
      const preview = await response.json();
      assert.equal(preview.localConfirmationAvailable, true);
      const reviewed = { ...draft, reviewToken: preview.reviewToken, confirmed: true };
      assert.equal((await postJson(ctx, SUPPORT, sendPath, { ...reviewed, confirmed: false })).status, 400);
      assert.equal((await postJson(ctx, SUPPORT, sendPath, { ...reviewed, message: 'Changed reply.' })).status, 409);
      assert.equal((await postJson(ctx, MOD, sendPath, reviewed)).status, 404);
      assert.equal((await postJson(ctx, CUSTOMER, sendPath, reviewed)).status, 403);
      const fresh = test.mock.method(ctx.authStore, 'recentlyReauthenticated', async () => false, { times: 1 });
      const oldAuth = await postJson(ctx, SUPPORT, sendPath, reviewed);
      assert.equal(oldAuth.status, 403);
      assert.equal((await oldAuth.json()).error, 'reauth_required');
      fresh.mock.restore();
      await getPool().query('UPDATE users SET email = $2 WHERE id = $1', [CUSTOMER, 'other@example-rider-confirm.co.uk']);
      assert.equal((await postJson(ctx, SUPPORT, sendPath, reviewed)).status, 409);
      await getPool().query('UPDATE users SET email = $2 WHERE id = $1', [CUSTOMER, mail]);
      assert.equal(fixtureReplies.length, 0);
      const results = await Promise.all([postJson(ctx, SUPPORT, sendPath, { ...reviewed, note: 'Private internal note' }),
        postJson(ctx, SUPPORT, sendPath, reviewed)]);
      assert.deepEqual(results.map((result) => result.status), [200, 200]);
      const outcomes = await Promise.all(results.map((result) => result.json()));
      assert.ok(outcomes.every((outcome) => outcome.testOnly === true && outcome.id === outcomes[0].id));
      assert.ok(outcomes.some((outcome) => outcome.state === 'provider_accepted'));
      assert.deepEqual(fixtureReplies.length, 1);
      assert.deepEqual(fixtureReplies[0]?.text, draft.message);
      assert.deepEqual(fixtureReplies[0]?.to, mail);
      assert.match(fixtureReplies[0]?.requestKey ?? '', /^support-reply\/[a-f0-9-]{36}$/);
      assert.doesNotMatch(JSON.stringify(outcomes), /@|approved case reply|internal note|dd8518d0/);
      await getPool().query('UPDATE company_cases SET version = version + 1 WHERE id = $1', [item.id]);
      assert.equal((await postJson(ctx, SUPPORT, sendPath, reviewed)).status, 409);
      assert.equal(fixtureReplies.length, 1);
      assert.equal((await postJson(ctx, SUPPORT, path + '/reply-send', reviewed)).status, 404);
    } finally {
      await unconfigured.close();
      for (const [name, value] of previous) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  it('denies ordinary riders and analysts, segregates teams and validates input', async () => {
    assert.equal((await fetch(ctx.baseUrl() + '/admin/cases')).status, 401);
    assert.equal((await list(CUSTOMER)).status, 403);
    assert.equal((await list(ANALYST)).status, 403);
    assert.equal((await create(MOD, 'support')).status, 403);
    assert.equal((await create(SUPPORT, 'privacy')).status, 403);
    assert.equal((await list(SUPPORT, '?kind=privacy')).status, 403);
    assert.equal((await list(MOD, '?kind=support')).status, 403);
    assert.equal((await list(ADMIN, '?kind=bad')).status, 400);
    assert.equal((await list(ADMIN, '?status=bad')).status, 400);
    assert.equal((await list(ADMIN, '?limit=51')).status, 400);
    assert.equal((await list(ADMIN, '?limit=0')).status, 400);
    assert.equal((await list(ADMIN, '?before=broken')).status, 400);
    assert.equal((await list(ADMIN, '?owner=other')).status, 400);
    assert.equal((await authenticatedFetch(ctx, ADMIN, '/admin/cases/not-a-case-id')).status, 404);
    assert.equal((await create(SUPPORT, 'support', 'x')).status, 400);
    assert.equal((await create(SUPPORT, 'support', '<img src=x onerror=1>')).status, 201);
    assert.equal((await postJson(ctx, ADMIN, '/admin/cases', {
      kind: 'support', title: 'Invalid rider reference', description: '', subjectRiderId: 'rider_missing_customer',
    })).status, 404);
  });

  it('requires version, note, independent role and explicit appeal decision enablement', async () => {
    const created = await create(SUPPORT, 'support');
    const { item } = await created.json();
    const path = caseUrl(item.id);
    const invalidVersion = await postJson(ctx, SUPPORT, path + '/notes', { note: 'Fixture note' });
    assert.equal(invalidVersion.status, 400);
    assert.deepEqual(await invalidVersion.json(), { error: 'expected_version_required' });
    const invalidAssignee = await postJson(ctx, SUPPORT, path + '/assign', { expectedVersion: item.version, note: 'Fixture', assigneeId: 'invalid id' });
    assert.equal(invalidAssignee.status, 400);
    assert.deepEqual(await invalidAssignee.json(), { error: 'invalid_assignee' });
    const previous = process.env.RIDER_DECISIONS_ENABLED;
    const draft = { expectedVersion: item.version, note: 'Fixture note', outcome: 'reversed', riderMessage: 'Fixture decision' };
    try {
      delete process.env.RIDER_DECISIONS_ENABLED;
      assert.equal((await postJson(ctx, ADMIN, path + '/decision', draft)).status, 404);
      process.env.RIDER_DECISIONS_ENABLED = 'true';
      assert.equal((await postJson(ctx, SUPPORT, path + '/decision', draft)).status, 403);
      const invalid = await postJson(ctx, ADMIN, path + '/decision', { ...draft, outcome: 'unknown' });
      assert.equal(invalid.status, 400);
      assert.deepEqual(await invalid.json(), { error: 'invalid_outcome' });
      assert.equal((await postJson(ctx, ADMIN, path + '/decision', draft)).status, 404);
    } finally {
      if (previous === undefined) delete process.env.RIDER_DECISIONS_ENABLED; else process.env.RIDER_DECISIONS_ENABLED = previous;
    }
  });

  it('persists a support case, locks ownership and keeps an append-only event history', async () => {
    const created = await create(SUPPORT, 'support');
    assert.equal(created.status, 201);
    const item = (await created.json() as { item: { id: string; version: number; status: string; kind: string } }).item;
    assert.equal(item.version, 1);
    assert.equal(item.kind, 'support');
    assert.equal(item.status, 'open');
    assert.equal((await authenticatedFetch(ctx, MOD, caseUrl(item.id))).status, 404);
    assert.equal((await authenticatedFetch(ctx, ANALYST, caseUrl(item.id))).status, 403);
    const assign = await postJson(ctx, SUPPORT, caseUrl(item.id) + '/assign', { note: 'Taking case', expectedVersion: 1 });
    assert.equal(assign.status, 200);
    const assigned = (await assign.json() as { item: { assignedTo: string; version: number } }).item;
    assert.equal(assigned.assignedTo, SUPPORT);
    assert.equal(assigned.version, 2);
    const supportSummary = await (await authenticatedFetch(ctx, SUPPORT, '/admin/cases/summary')).json() as {
      byKind: Array<{ kind: string; active: number }>;
      totals: { active: number; mine: number; unassigned: number };
    };
    assert.deepEqual(supportSummary.byKind.map((entry) => entry.kind), ['support']);
    assert.deepEqual(supportSummary.totals, { ...supportSummary.totals,
      active: 1, mine: 1, unassigned: 0 });
    const myCases = await (await list(SUPPORT, '?owner=mine')).json() as { items: { id: string }[] };
    assert.deepEqual(myCases.items.map((entry) => entry.id), [item.id]);
    const unassigned = await (await list(SUPPORT, '?owner=unassigned')).json() as { items: unknown[] };
    assert.equal(unassigned.items.length, 0);
    assert.equal((await postJson(ctx, SUPPORT, caseUrl(item.id) + '/status', {
      note: 'Investigating account access', status: 'in_progress', expectedVersion: 1,
    })).status, 409, 'stale mutation cannot silently overwrite the new owner');

    const note = await postJson(ctx, SUPPORT, caseUrl(item.id) + '/notes', {
      expectedVersion: 2, note: 'Check device history with user consent; do not expose passwords.',
    });
    assert.equal(note.status, 200);
    const status = await postJson(ctx, SUPPORT, caseUrl(item.id) + '/status', {
      expectedVersion: 3, note: 'Waiting on verified account owner', status: 'waiting',
    });
    assert.equal(status.status, 200);
    const priority = await postJson(ctx, SUPPORT, caseUrl(item.id) + '/priority', {
      expectedVersion: 4, note: 'Repeated login failures', priority: 'high',
    });
    assert.equal(priority.status, 200);
    assert.equal((await postJson(ctx, SUPPORT, caseUrl(item.id) + '/status', {
      expectedVersion: 5, note: 'Cannot close directly', status: 'closed',
    })).status, 409);
    assert.equal((await postJson(ctx, SUPPORT, caseUrl(item.id) + '/notes', {
      expectedVersion: 5, note: '',
    })).status, 400);

    const detail = await authenticatedFetch(ctx, SUPPORT, caseUrl(item.id));
    assert.equal(detail.status, 200);
    const record = await detail.json() as { item: { version: number; priority: string; status: string }; events: { event: string; actorId: string }[] };
    assert.equal(record.item.version, 5);
    assert.equal(record.item.priority, 'high');
    assert.equal(record.item.status, 'waiting');
    assert.deepEqual(record.events.map((e) => e.event), ['created', 'assigned', 'note', 'status', 'priority']);
    assert.ok(record.events.every((e) => e.actorId === SUPPORT));
    const adminOverride = await postJson(ctx, ADMIN, caseUrl(item.id) + '/assign', {
      expectedVersion: 5, note: 'Handover to administrator', assigneeId: ADMIN,
    });
    assert.equal(adminOverride.status, 200);
    assert.equal((await postJson(ctx, SUPPORT, caseUrl(item.id) + '/assign', {
      expectedVersion: 6, note: 'Attempt to take back', assigneeId: SUPPORT,
    })).status, 409);

    // On account deletion the subject field loses its direct rider ID.
    await getPool().query('DELETE FROM users WHERE id = $1', [CUSTOMER]);
    const updated = await authenticatedFetch(ctx, ADMIN, caseUrl(item.id));
    assert.equal((await updated.json() as { item: { subjectRiderId: string | null } }).item.subjectRiderId, null);
  });

  it('serialises competing updates and forbids assigning a privacy case to support staff', async () => {
    const before = Date.now();
    const privacy = await create(ADMIN, 'privacy', 'Privacy request intake validation');
    assert.equal(privacy.status, 201);
    const created = (await privacy.json() as { item: { id: string; dueAt: number | null } }).item;
    const id = created.id;
    // A privacy request starts with its one-month legal deadline.
    assert.ok(created.dueAt === privacyRequestDueAt(before) || created.dueAt === privacyRequestDueAt(Date.now()));
    const wrongAssignee = await postJson(ctx, ADMIN, caseUrl(id) + '/assign', {
      expectedVersion: 1, note: 'Attempt cross-team assignment', assigneeId: SUPPORT,
    });
    assert.equal(wrongAssignee.status, 400);
    assert.deepEqual(await wrongAssignee.json(), { error: 'invalid_assignee' });
    const [a, b] = await Promise.all([
      postJson(ctx, ADMIN, caseUrl(id) + '/notes', { expectedVersion: 1, note: 'First review note' }),
      postJson(ctx, ADMIN, caseUrl(id) + '/priority', { expectedVersion: 1, note: 'Urgent identity verification', priority: 'urgent' }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    const detail = await (await authenticatedFetch(ctx, ADMIN, caseUrl(id))).json() as {
      item: { version: number }; events: { event: string }[];
    };
    assert.equal(detail.item.version, 2);
    assert.equal(detail.events.length, 2, 'only the winning update creates an audit event');
  });

  it('limits ordered results and refuses privacy/incident visibility to support and moderation', async () => {
    const privacy = await create(ADMIN, 'privacy', 'Data access request awaiting verification');
    const incident = await create(ADMIN, 'incident', 'Provider degraded for group rides');
    const appeal = await create(MOD, 'appeal', 'Suspension appeal pending review');
    const support = await create(SUPPORT, 'support');
    for (const res of [privacy, incident, appeal, support]) assert.equal(res.status, 201);
    const p = (await privacy.json() as { item: { id: string } }).item.id;
    const i = (await incident.json() as { item: { id: string } }).item.id;
    assert.equal((await authenticatedFetch(ctx, SUPPORT, caseUrl(p))).status, 404);
    assert.equal((await authenticatedFetch(ctx, MOD, caseUrl(i))).status, 404);
    const s = await (await list(SUPPORT)).json() as { items: { kind: string }[] };
    assert.deepEqual(s.items.map((v) => v.kind), ['support']);
    const m = await (await list(MOD)).json() as { items: { kind: string }[] };
    assert.deepEqual(m.items.map((v) => v.kind), ['appeal']);
    const summary = await (await authenticatedFetch(ctx, ADMIN, '/admin/cases/summary')).json() as {
      totals: { total: number; active: number; unassigned: number; urgent: number };
      byKind: Array<{ kind: string }>;
    };
    assert.equal(summary.totals.total, 4);
    assert.equal(summary.totals.active, 4);
    assert.equal(summary.totals.unassigned, 4);
    assert.equal(summary.byKind.length, 4);
    const restricted = await (await authenticatedFetch(ctx, MOD, '/admin/cases/summary')).json() as {
      byKind: Array<{ kind: string }>;
    };
    assert.deepEqual(restricted.byKind.map((entry) => entry.kind), ['appeal']);
    const first = await (await list(ADMIN, '?limit=2')).json() as {
      items: { id: string }[]; hasMore: boolean; nextCursor: string;
    };
    assert.equal(first.items.length, 2);
    assert.equal(first.hasMore, true);
    const second = await (await list(ADMIN, '?limit=2&before=' + encodeURIComponent(first.nextCursor))).json() as { items: { id: string }[] };
    assert.equal(second.items.length, 2);
    assert.equal(new Set([...first.items, ...second.items].map((row) => row.id)).size, 4);
  });
});
