import assert from 'node:assert/strict';
import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { AuthStore, sessionTokenHash } from '../src/authStore.ts';
import { staffMfa, totpAt } from '../src/staffMfa.ts';
import { CompanyCaseStore } from '../src/companyCaseStore.ts';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { createRiderSupportMessageStore } from '../src/riderSupportMessages.ts';
import { privateSupportProductionOptions } from '../src/privateSupportWorkflow.ts';
import { RateLimitStore } from '../src/rateLimitStore.ts';
import { rateLimitSubject } from '../src/serverHttp.ts';
import { authenticatedFetch, startTestServer } from './httpTestUtils.ts';
import { createFixturePublishHandler } from './supportPublishFixture.ts';
import { supportReplyReviewToken } from '../src/supportReplyPreparation.ts';

const keys = { encryption: randomBytes(32), review: randomBytes(32) };
const store = createRiderSupportMessageStore(keys)!;
const actorId = 'support_msg_staff';
const riderId = 'support_msg_rider';
const outsider = 'support_msg_other';
const email = 'fixture@synthetic.example.co.uk';
const draft = 'An explicitly reviewed rider-facing message.';
const cases = new CompanyCaseStore();

it('requires two dedicated, explicitly injected 256-bit keys; does not read environment', () => {
  assert.equal(createRiderSupportMessageStore(), null);
  assert.equal(createRiderSupportMessageStore({ ...keys, encryption: Buffer.alloc(31) }), null);
  assert.equal(createRiderSupportMessageStore({ ...keys, encryption: Buffer.alloc(32) }), null);
  assert.equal(createRiderSupportMessageStore({ ...keys, encryption: keys.review }), null);
});

describe('fixture-only rider-facing published support messages', { skip: !process.env.DATABASE_URL }, () => {
  const auth = new AuthStore();
  const password = 'Fixture only passphrase!';
  let sessionToken: string;
  let recoveryCode: string;
  const staffLogin = async () => {
    const login = await auth.logIn(actorId, password);
    assert.ok('token' in login);
    return login.token;
  };
  const clean = async () => {
    await getPool().query('DELETE FROM company_cases WHERE created_by = $1', [actorId]);
    await getPool().query('DELETE FROM users WHERE id = ANY($1::text[])', [[actorId, riderId, outsider]]);
  };

  before(async () => {
    await ensureMigrated();
    await clean();
    const salt = randomBytes(16);
    const legacyPasswordHash = salt.toString('hex') + ':' + scryptSync(password, salt, 64).toString('hex');
    await getPool().query(`INSERT INTO users (id, username, email, password_hash, email_verified_at, is_admin, password_algorithm)
      VALUES ($1, $1, 'staff@example.com', $5, now(), true, 'scrypt-v1'),
        ($2, $2, $4, 'x', now(), false, 'scrypt-v1'), ($3, $3, 'outsider@example.com', 'x', now(), false, 'scrypt-v1')`,
    [actorId, riderId, outsider, email, legacyPasswordHash]);
    sessionToken = await staffLogin();
    assert.equal(await auth.reauthenticate(actorId, sessionToken, password), true);
    const mfa = await staffMfa.beginSetup(actorId, actorId);
    assert.ok('secret' in mfa);
    const setup = await staffMfa.confirmSetup(actorId, sessionToken, totpAt(mfa.secret, Math.floor(Date.now() / 30_000)));
    assert.ok('recoveryCodes' in setup);
    recoveryCode = setup.recoveryCodes[0]!;
  });

  after(async () => {
    await clean();
    await resetDbForTests();
  });

  async function fixture() {
    const item = await cases.create({ kind: 'support', title: 'Internal title', description: 'Private internal note',
      priority: 'urgent', subjectRiderId: riderId, actorId });
    assert.ok(item);
    const now = Date.now();
    const reference = randomUUID();
    await getPool().query(`INSERT INTO rider_support_case_audience (reference, case_id, rider_id, visible_since)
      VALUES ($1,$2,$3,$4)`, [reference, item.id, riderId, now]);
    const reviewToken = supportReplyReviewToken(keys.review, { caseId: item.id, version: item.version, actorId,
      riderId, email, message: draft }, now);
    const preparation = await cases.prepareSupportReply({ id: item.id, version: item.version, actorId,
      role: 'admin', message: draft, key: keys.review, reviewToken, now });
    assert.ok(preparation.id);
    return { actorId, sessionToken, caseId: item.id, version: item.version, reference, preparationId: preparation.id, message: draft,
      reviewToken, confirmed: true, now };
  }

  it('stores the exact confirmed draft separately, encrypted and once under concurrent replay', async () => {
    const input = await fixture();
    const audience = { riderId, reference: input.reference, now: input.now };
    assert.deepEqual(await store.read(audience), []);
    const result = await Promise.all([store.publish(input), store.publish(input)]);
    assert.deepEqual(result.map(v => v.state).sort(), ['already_published', 'published']);
    const { rows } = await getPool().query<{ sealed_body: Buffer }>(
      'SELECT sealed_body FROM rider_support_published_messages WHERE preparation_id = $1', [input.preparationId]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.sealed_body.includes(Buffer.from(draft)), false);
    assert.deepEqual(await store.read(audience), [{ publishedAt: input.now, message: draft }]);
    assert.equal(await store.read({ ...audience, riderId: outsider }), null);
    const { rows: events } = await getPool().query<{ detail: string }>(
      'SELECT row_to_json(e)::text AS detail FROM company_case_events e WHERE case_id = $1', [input.caseId]);
    assert.equal(events.length, 2);
    assert.equal(events.filter(e => e.detail.includes('"event":"support_reply_published"')).length, 1);
    assert.ok(events.every(e => !e.detail.includes(input.reference) && !e.detail.includes(email)));
    assert.ok(events.every(e => !e.detail.includes(draft)));
  });

  it('requires fresh exact reviewed content, case version, active audience and staff assignment', async () => {
    const i = await fixture();
    assert.deepEqual(await store.publish({ ...i, confirmed: false }), { error: 'confirmation_required' });
    assert.deepEqual(await store.publish({ ...i, sessionToken: '' }), { error: 'staff_session_required' });
    assert.deepEqual(await store.publish({ ...i, message: '<changed>' }), { error: 'reply_review_required' });
    assert.deepEqual(await store.publish({ ...i, now: i.now + 10 * 60_000 }), { error: 'reply_review_required' });
    assert.deepEqual(await store.publish({ ...i, version: i.version + 1 }), { error: 'stale_case' });
    assert.deepEqual(await store.publish({ ...i, reference: randomUUID() }), { error: 'not_found' });
    assert.deepEqual(await store.publish({ ...i, actorId: outsider }), { error: 'not_found' });
    await getPool().query('UPDATE company_cases SET assigned_to = $2 WHERE id = $1', [i.caseId, outsider]);
    assert.deepEqual(await store.publish(i), { error: 'not_found' });
    assert.deepEqual(await store.read({ riderId, reference: i.reference, now: i.now }), []);
  });

  it('rechecks verification, withdrawal and account ownership before publishing and reading', async () => {
    const i = await fixture();
    const scope = { riderId, reference: i.reference, now: i.now };
    await getPool().query('UPDATE users SET email_verified_at = NULL WHERE id = $1', [riderId]);
    assert.deepEqual(await store.publish(i), { error: 'not_found' });
    assert.equal(await store.read(scope), null);
    await getPool().query('UPDATE users SET email_verified_at = now() WHERE id = $1', [riderId]);
    assert.deepEqual(await store.publish(i), { state: 'published' });
    await getPool().query('UPDATE company_cases SET subject_rider_id = $2 WHERE id = $1', [i.caseId, outsider]);
    assert.equal(await store.read(scope), null);
    assert.equal(await store.read({ ...scope, riderId: outsider }), null);
    await getPool().query('UPDATE company_cases SET subject_rider_id = $2 WHERE id = $1', [i.caseId, riderId]);
    await getPool().query('UPDATE rider_support_case_audience SET withdrawn_at = $2 WHERE reference = $1', [i.reference, i.now]);
    assert.deepEqual(await store.publish(i), { error: 'not_found' });
    assert.equal(await store.read(scope), null);
    await getPool().query('DELETE FROM rider_support_case_audience WHERE reference = $1', [i.reference]);
    assert.equal((await getPool().query('SELECT 1 FROM rider_support_published_messages WHERE preparation_id = $1', [i.preparationId])).rowCount, 0);
  });

  it('requires this persisted staff session to pass MFA and password separately, and rechecks revocation', async () => {
    const i = await fixture();
    const sessionToken = await staffLogin();
    const attempt = { ...i, sessionToken };
    assert.deepEqual(await store.publish(attempt), { error: 'staff_session_required' });
    assert.equal(await staffMfa.verify(actorId, recoveryCode), true);
    await staffMfa.markSessionVerified(sessionToken);
    assert.deepEqual(await store.publish(attempt), { error: 'reauth_required' });
    assert.equal(await auth.reauthenticate(actorId, sessionToken, password), true);
    await getPool().query("UPDATE account_sessions SET reauthenticated_at = now() - interval '16 minutes' WHERE token_hash = $1",
      [sessionTokenHash(sessionToken)]);
    assert.deepEqual(await store.publish(attempt), { error: 'reauth_required' });
    assert.equal(await auth.reauthenticate(actorId, sessionToken, password), true);
    const audience = { riderId, reference: i.reference, now: i.now };
    assert.deepEqual(await store.read(audience), []);
    assert.deepEqual(await store.publish(attempt), { state: 'published' });
    await auth.revokeToken(sessionToken);
    assert.deepEqual(await store.publish(attempt), { error: 'staff_session_required' });
    assert.deepEqual(await store.read(audience), [{ publishedAt: i.now, message: draft }]);
    const next = await fixture();
    const { rows: [enrollment] } = await getPool().query<{ enabled_at: string }>(
      'SELECT enabled_at FROM staff_mfa WHERE rider_id = $1', [actorId]);
    assert.ok(enrollment);
    await getPool().query('UPDATE staff_mfa SET enabled_at = $2 WHERE rider_id = $1', [actorId, Date.now() + 1000]);
    try {
      assert.deepEqual(await store.publish(next), { error: 'staff_session_required' });
      assert.deepEqual(await store.read({ ...audience, reference: next.reference, now: next.now }), []);
    } finally {
      await getPool().query('UPDATE staff_mfa SET enabled_at = $2 WHERE rider_id = $1', [actorId, enrollment.enabled_at]);
    }
  });

  it('fixture handler derives the staff actor, rate-limits attempts, and audits one confirmed publication', async () => {
    const send = createFixturePublishHandler(auth, new RateLimitStore(), store);
    const first = await fixture();
    const second = await fixture();
    const command = { caseId: first.caseId, reference: first.reference, expectedVersion: first.version,
      preparationId: first.preparationId, message: first.message, reviewToken: first.reviewToken, confirmed: true };
    const unverified = await staffLogin();
    const audit = async (caseId: string) => (await getPool().query(`SELECT 1 FROM company_case_events
      WHERE case_id = $1 AND event = 'support_reply_published'`, [caseId])).rowCount;
    try {
      assert.equal((await send('', command)).status, 401);
      assert.equal((await send(auth.createTestSession(outsider).token, command)).status, 404);
      assert.equal((await send(unverified, command)).status, 403);
      assert.equal((await send(sessionToken, { ...command, confirmed: false })).status, 400);
      assert.equal((await send(sessionToken, { ...command, expectedVersion: first.version + 1 })).status, 409);
      assert.equal(await audit(first.caseId), 0);
      assert.deepEqual(await send(sessionToken, command), { status: 201, body: { state: 'published' } });
      assert.deepEqual(await send(sessionToken, command), { status: 200, body: { state: 'already_published' } });
      const limited = await send(sessionToken, { ...command, caseId: second.caseId,
        expectedVersion: second.version, preparationId: second.preparationId,
        reference: second.reference, reviewToken: second.reviewToken });
      assert.equal(limited.status, 429);
      assert.ok(limited.retryAfterSeconds && limited.retryAfterSeconds > 0);
      assert.equal(await audit(first.caseId), 1);
      assert.equal(await audit(second.caseId), 0);
      assert.deepEqual(await store.read({ riderId, reference: second.reference, now: Date.now() }), []);
    } finally {
      await getPool().query('DELETE FROM rate_limit_events WHERE subject_key = $1',
        [rateLimitSubject('rider', actorId)]);
      await auth.revokeToken(unverified);
    }
  });

  it('builds only a neutral signed-in case notice, once, from a new confirmed publication', async () => {
    const i = await fixture();
    const notices = createRiderSupportMessageStore(keys, { approvedCaseOrigin: 'https://case.example.invalid' })!;
    for (const invalid of ['http://case.example.invalid', 'https://user@case.example.invalid',
      'https://case.example.invalid/', 'https://case.example.invalid?redirect=elsewhere',
      'https://case.example.invalid:8443', 'https://case.example.invalid/#fragment', 'not a URL']) {
      const blocked = createRiderSupportMessageStore(keys, { approvedCaseOrigin: invalid })!;
      assert.deepEqual(await blocked.publishForNotice(i), { error: 'notification_unavailable' });
    }
    assert.deepEqual(await store.publishForNotice(i), { error: 'notification_unavailable' });
    assert.equal(await notices.buildNotification({}), null);
    assert.deepEqual(await notices.publishForNotice({ ...i, confirmed: false }), { error: 'confirmation_required' });
    const first = await notices.publishForNotice(i);
    assert.ok('receipt' in first && first.receipt);
    assert.equal(JSON.stringify(first.receipt), '{}');
    const unrelatedStore = createRiderSupportMessageStore(keys, { approvedCaseOrigin: 'https://case.example.invalid' })!;
    assert.equal(await unrelatedStore.buildNotification(first.receipt), null);
    assert.deepEqual(await notices.publishForNotice(i), { state: 'already_published' });
    const built = await Promise.all([notices.buildNotification(first.receipt), notices.buildNotification(first.receipt)]);
    assert.deepEqual(built.filter(Boolean), [{ subject: 'An update from Rider Comms support',
      text: 'Sign in to Rider Comms to view your support case update:\nhttps://case.example.invalid/account/support/' }]);
    assert.ok(!JSON.stringify(built).includes(draft) && !JSON.stringify(built).includes(email));
    const second = await fixture();
    const withdrawn = await notices.publishForNotice(second);
    assert.ok('receipt' in withdrawn && withdrawn.receipt);
    await getPool().query('UPDATE rider_support_case_audience SET withdrawn_at = $2 WHERE reference = $1',
      [second.reference, second.now]);
    assert.equal(await notices.buildNotification(withdrawn.receipt), null);
  });

  it('stages one durable neutral notice and never replays a claimed or unknown delivery', async () => {
    const input = await fixture();
    const fixtureConfig = { approvedCaseOrigin: 'https://case.example.invalid' };
    const first = createRiderSupportMessageStore(keys, fixtureConfig)!;
    const nextProcess = createRiderSupportMessageStore(keys, fixtureConfig)!;
    const { preparationId } = input;
    assert.equal((await first.publishForNotice(input)).state, 'published');
    assert.deepEqual(await nextProcess.publishForNotice(input), { state: 'already_published' });
    let calls = 0;
    const fake = async (message: { to: string; subject: string; text: string; idempotencyKey: string }) => {
      calls++;
      assert.equal(message.to, email);
      assert.equal(message.subject, 'An update from Rider Comms support');
      assert.ok(message.text.endsWith('/account/support/') && !message.text.includes(input.reference));
      assert.ok(!message.text.includes(draft) && !message.text.includes(email));
      assert.equal(message.idempotencyKey, 'private-support-notice:' + preparationId);
      return 'unknown' as const;
    };
    assert.deepEqual((await Promise.all([first.dispatchFixtureNotice(preparationId, fake),
      nextProcess.dispatchFixtureNotice(preparationId, fake)])).sort(), ['unavailable', 'unknown']);
    assert.equal(await nextProcess.dispatchFixtureNotice(preparationId, fake), 'unavailable');
    assert.equal(calls, 1);
    const { rows: [outbox] } = await getPool().query<{ state: string; metadata: string }>(`
      SELECT state, row_to_json(q)::text metadata FROM support_notification_fixture_outbox q WHERE preparation_id = $1`,
    [preparationId]);
    assert.equal(outbox!.state, 'unknown');
    for (const sensitive of [email, draft, input.reference, input.reviewToken]) {
      assert.ok(!outbox!.metadata.includes(sensitive));
    }
    const pending = await fixture();
    await first.publishForNotice(pending);
    // Simulate a process crash after durable claim without calling a provider.
    await getPool().query("UPDATE support_notification_fixture_outbox SET state = 'claimed' WHERE preparation_id = $1",
      [pending.preparationId]);
    assert.equal(await nextProcess.dispatchFixtureNotice(pending.preparationId, fake), 'unavailable');
    assert.equal(calls, 1);
  });

  it('records a thrown fixture delivery as unknown and does not retry it', async () => {
    const notices = createRiderSupportMessageStore(keys, { approvedCaseOrigin: 'https://case.example.invalid' })!;
    const input = await fixture();
    assert.equal((await notices.publishForNotice(input)).state, 'published');
    let calls = 0;
    const fake = async () => { calls++; throw new Error('fixture provider unavailable'); };
    assert.equal(await notices.dispatchFixtureNotice(input.preparationId, fake), 'unknown');
    assert.equal(await notices.dispatchFixtureNotice(input.preparationId, fake), 'unavailable');
    assert.equal(calls, 1);
  });

  it('suppresses notices for changed verified addresses or withdrawn access, with no delivery', async () => {
    const notices = createRiderSupportMessageStore(keys, { approvedCaseOrigin: 'https://case.example.invalid' })!;
    const first = await fixture();
    const second = await fixture();
    await notices.publishForNotice(first);
    await notices.publishForNotice(second);
    const mustNotSend = async () => {
      assert.fail('fake delivery should not be invoked');
    };
    await getPool().query("UPDATE users SET email = 'replacement@example.invalid' WHERE id = $1", [riderId]);
    try {
      assert.equal(await notices.dispatchFixtureNotice(first.preparationId, mustNotSend), 'unavailable');
    } finally {
      await getPool().query('UPDATE users SET email = $2 WHERE id = $1', [riderId, email]);
    }
    await getPool().query('UPDATE rider_support_case_audience SET withdrawn_at = $2 WHERE reference = $1',
      [second.reference, second.now]);
    assert.equal(await notices.dispatchFixtureNotice(second.preparationId, mustNotSend), 'unavailable');
    const { rows } = await getPool().query<{ state: string }>(`SELECT state
      FROM support_notification_fixture_outbox WHERE preparation_id = ANY($1::uuid[])`,
    [[first.preparationId, second.preparationId]]);
    assert.deepEqual(rows, [{ state: 'suppressed' }, { state: 'suppressed' }]);
  });

  it('only exposes published messages through the explicitly enabled scoped fixture GET', async () => {
    const observed: string[] = [];
    const enabled = startTestServer({ riderSupportCaseReaderEnabled: true,
      riderSupportCaseReadPublishedThread: store.readThread, logger: ({ path }) => observed.push(path) });
    const off = startTestServer({ riderSupportCaseReadPublishedThread: store.readThread });
    await Promise.all([enabled.ready, off.ready]);
    try {
      const input = await fixture();
      const route = '/account/support/cases/' + input.reference;
      assert.equal((await fetch(enabled.baseUrl() + route)).status, 401);
      assert.equal((await authenticatedFetch(off, riderId, route)).status, 404);
      const get = () => authenticatedFetch(enabled, riderId, route);
      const empty = await get();
      assert.equal(empty.status, 200);
      const expected = { reference: input.reference, availableSince: input.now,
        messageContentAvailable: false, followUpAvailable: false };
      assert.deepEqual(await empty.json(), { case: expected, messages: [] });
      assert.deepEqual(await store.publish(input), { state: 'published' });
      const ready = await get();
      assert.equal(ready.status, 200);
      assert.equal(ready.headers.get('cache-control'), 'no-store');
      assert.equal(ready.headers.get('referrer-policy'), 'no-referrer');
      assert.deepEqual(await ready.json(), { case: { ...expected, messageContentAvailable: true },
        messages: [{ publishedAt: input.now, message: draft }] });
      assert.equal((await authenticatedFetch(enabled, outsider, route)).status, 404);
      assert.equal((await authenticatedFetch(enabled, actorId, route)).status, 404);
      assert.equal((await authenticatedFetch(enabled, riderId, route + '/follow-up', {
        method: 'POST', body: '{}',
      })).status, 404);
      await getPool().query("UPDATE rider_support_published_messages SET sealed_body = decode(repeat('01', 64), 'hex') WHERE preparation_id = $1",
        [input.preparationId]);
      assert.deepEqual(await (await get()).json(), { error: 'not_found' });
      await getPool().query('UPDATE rider_support_case_audience SET withdrawn_at = $2 WHERE reference = $1',
        [input.reference, input.now]);
      assert.equal((await get()).status, 404);
      assert.ok(observed.includes('/account/support/cases/{reference}'));
      assert.ok(observed.every(path => !path.includes(input.reference)));
    } finally {
      await Promise.all([enabled.close(), off.close()]);
    }
  });

  it('accepts bounded encrypted rider follow-up only from an active verified persisted case session in fixtures', async () => {
    const input = await fixture();
    const storeOptions = { riderSupportCaseReadPublishedThread: store.readThread,
      riderSupportCaseSubmitFollowUp: store.submitFollowUp };
    const active = startTestServer({ ...storeOptions, riderSupportCaseReaderEnabled: true });
    const disabled = startTestServer(storeOptions);
    await Promise.all([active.ready, disabled.ready]);
    const riderToken = randomBytes(32).toString('hex');
    await getPool().query(`INSERT INTO account_sessions (id, token_hash, user_id, expires_at)
      VALUES ($1, $2, $3, now() + interval '5 minutes')`, [randomUUID(), sessionTokenHash(riderToken), riderId]);
    try {
      const route = '/account/support/cases/' + input.reference + '/follow-up';
      const send = (token: string, message: unknown, submissionId = randomUUID(),
        server = active, path = route) => fetch(server.baseUrl() + path, { method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ message, submissionId, riderId: outsider }),
      });
      assert.equal((await send(riderToken, 'Current reply', randomUUID(), disabled)).status, 404);
      assert.equal((await send(active.authStore.createTestSession(riderId).token, 'No persisted session')).status, 404);
      assert.equal((await send(sessionToken, 'Not the case rider')).status, 404);
      assert.equal((await send(riderToken, 'Wrong reference', randomUUID(), active, route.replace(input.reference, randomUUID()))).status, 404);
      assert.equal((await send(riderToken, 'A'.repeat(1601))).status, 400);
      assert.equal((await send(riderToken, 'A' + String.fromCharCode(0))).status, 400);
      const message = 'Rider-only private follow-up';
      const submissionId = randomUUID();
      const outcomes = await Promise.all([send(riderToken, message, submissionId), send(riderToken, message, submissionId)]);
      assert.deepEqual(outcomes.map(r => r.status).sort(), [200, 201]);
      assert.doesNotMatch(JSON.stringify(await Promise.all(outcomes.map(r => r.json()))), /private follow-up/);
      assert.equal((await send(riderToken, 'Changed reply', submissionId)).status, 409);
      const { rows: [written] } = await getPool().query<{ sealed_body: Buffer }>(`
        SELECT sealed_body FROM rider_support_fixture_follow_ups WHERE submission_id = $1`, [submissionId]);
      assert.equal(written!.sealed_body.includes(Buffer.from(message)), false);
      const { rowCount: auditCount } = await getPool().query('SELECT 1 FROM company_case_events WHERE case_id = $1', [input.caseId]);
      assert.equal(auditCount, 1);
      for (let n = 0; n < 4; n++) assert.equal((await send(riderToken, 'Other ' + n)).status, 201);
      assert.equal((await send(riderToken, 'Over limit')).status, 429);
      await getPool().query('UPDATE rider_support_case_audience SET withdrawn_at = $2 WHERE reference = $1',
        [input.reference, input.now]);
      assert.equal((await send(riderToken, message, submissionId)).status, 404);
      await getPool().query('UPDATE rider_support_case_audience SET withdrawn_at = NULL WHERE reference = $1', [input.reference]);
      await getPool().query('DELETE FROM account_sessions WHERE token_hash = $1', [sessionTokenHash(riderToken)]);
      assert.equal((await send(riderToken, message, submissionId)).status, 401);
      await getPool().query('DELETE FROM rider_support_case_audience WHERE reference = $1', [input.reference]);
      assert.equal((await getPool().query('SELECT 1 FROM rider_support_fixture_follow_ups WHERE audience_reference = $1',
        [input.reference])).rowCount, 0);
    } finally {
      await Promise.all([active.close(), disabled.close()]);
    }
  });

  it('only reads rider follow-ups in the dedicated fixture Staff route after persisted MFA and password checks', async () => {
    const item = await fixture();
    const riderToken = randomBytes(32).toString('hex');
    await getPool().query(`INSERT INTO account_sessions (id, token_hash, user_id, expires_at)
      VALUES ($1, $2, $3, now() + interval '5 minutes')`, [randomUUID(), sessionTokenHash(riderToken), riderId]);
    const enabled = startTestServer({ staffReadRiderFollowUps: store.staffReadFollowUps });
    const off = startTestServer();
    await Promise.all([enabled.ready, off.ready]);
    const route = '/admin/cases/' + item.caseId + '/rider-follow-ups';
    const get = (token: string, server = enabled, path = route) => fetch(server.baseUrl() + path,
      { headers: { authorization: 'Bearer ' + token } });
    try {
      assert.equal((await get(sessionToken, off)).status, 404);
      assert.equal((await get(riderToken)).status, 403);
      const unverified = await staffLogin();
      assert.equal((await get(unverified)).status, 403);
      assert.deepEqual(await (await get(sessionToken)).json(), { items: [] });
      const message = 'Private participant follow-up';
      const submissionId = randomUUID();
      assert.deepEqual(await store.submitFollowUp({ reference: item.reference, riderId, sessionToken: riderToken,
        submissionId, message }), { state: 'submitted' });
      const response = await get(sessionToken);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const payload = await response.json();
      assert.equal(payload.items.length, 1);
      assert.ok(Number.isSafeInteger(payload.items[0].createdAt));
      assert.deepEqual(payload, { items: [{ createdAt: payload.items[0].createdAt, message }] });
      for (const suffix of ['', '/reply-status']) {
        const existing = await get(sessionToken, enabled, '/admin/cases/' + item.caseId + suffix);
        assert.doesNotMatch(JSON.stringify(await existing.json()), /Private participant follow-up/);
      }
      await getPool().query("UPDATE account_sessions SET reauthenticated_at = now() - interval '16 minutes' WHERE token_hash = $1",
        [sessionTokenHash(sessionToken)]);
      assert.deepEqual(await (await get(sessionToken)).json(), { error: 'reauth_required' });
      assert.equal(await auth.reauthenticate(actorId, sessionToken, password), true);
      await getPool().query('UPDATE company_cases SET assigned_to = $2 WHERE id = $1', [item.caseId, outsider]);
      assert.equal((await get(sessionToken)).status, 404);
      await getPool().query('UPDATE company_cases SET assigned_to = $2 WHERE id = $1', [item.caseId, actorId]);
      assert.equal((await get(sessionToken)).status, 200);
      await getPool().query('UPDATE users SET is_admin = false WHERE id = $1', [actorId]);
      try {
        const role = await getPool().query(`INSERT INTO staff_roles (rider_id, role, granted_by, granted_at)
          VALUES ($1, 'support', $1, $2)`, [actorId, Date.now()]);
        assert.equal(role.rowCount, 1);
        assert.equal((await get(sessionToken)).status, 200);
        await getPool().query('DELETE FROM staff_roles WHERE rider_id = $1', [actorId]);
        assert.equal((await get(sessionToken)).status, 403);
      } finally {
        await getPool().query('UPDATE users SET is_admin = true WHERE id = $1', [actorId]);
      }
      await getPool().query("UPDATE rider_support_fixture_follow_ups SET sealed_body = decode(repeat('01', 64), 'hex') WHERE submission_id = $1",
        [submissionId]);
      assert.deepEqual(await (await get(sessionToken)).json(), { error: 'not_found' });
      await getPool().query('UPDATE rider_support_case_audience SET withdrawn_at = $2 WHERE reference = $1',
        [item.reference, item.now]);
      assert.equal((await get(sessionToken)).status, 404);
      await auth.revokeToken(unverified);
    } finally {
      await Promise.all([enabled.close(), off.close()]);
    }
  });

  it('runs the private Case Desk confirmation, rider read/reply and staff follow-up via the listening API', async () => {
    const item = await cases.create({ kind: 'support', title: 'Internal title', description: 'Private internal note',
      priority: 'urgent', subjectRiderId: riderId, actorId });
    assert.ok(item);
    const origin = 'https://case-fixture.example.test';
    const notices: { to: string; subject: string; text: string; idempotencyKey: string }[] = [];
    const origins = [origin, 'https://other.example.test'];
    const privateSupport = privateSupportProductionOptions({
      BTS_PRIVATE_SUPPORT_ENABLED: 'true', BTS_PRIVATE_SUPPORT_NOTICE_ENABLED: 'true',
      BTS_PRIVATE_SUPPORT_DESTINATION_VERIFIED: 'true', BTS_PRIVATE_SUPPORT_CASE_ORIGIN: origin,
      BTS_PRIVATE_SUPPORT_NOTICE_FROM: 'support@example.test', RESEND_API_KEY: 'fixture-only',
      BTS_PRIVATE_SUPPORT_THREAD_KEY: keys.encryption.toString('hex'), BTS_PRIVATE_SUPPORT_REVIEW_KEY: keys.review.toString('hex'),
    }, async (uri, init) => {
      assert.equal(uri, 'https://api.resend.com/emails');
      notices.push({ ...JSON.parse(String(init?.body)), idempotencyKey: new Headers(init?.headers).get('Idempotency-Key') });
      throw new Error('Uncertain fake provider outcome');
    });
    assert.ok(privateSupport);
    const active = startTestServer({ allowedOrigins: origins, privateSupport });
    const off = startTestServer();
    await Promise.all([active.ready, off.ready]);
    const riderToken = randomBytes(32).toString('hex');
    await getPool().query(`INSERT INTO account_sessions (id, token_hash, user_id, expires_at)
      VALUES ($1, $2, $3, now() + interval '5 minutes')`, [randomUUID(), sessionTokenHash(riderToken), riderId]);
    const staffPath = '/admin/cases/' + item.id + '/';
    const call = (path: string, token: string, data?: unknown, server = active, requestOrigin?: string) =>
      fetch(server.baseUrl() + path, {
        method: data ? 'POST' : 'GET',
        headers: { authorization: 'Bearer ' + token, ...(data ? { 'content-type': 'application/json' } : {}),
          ...(requestOrigin ? { origin: requestOrigin } : {}) },
        ...(data ? { body: JSON.stringify(data) } : {}),
      });
    try {
      const unlinked = await cases.create({ kind: 'support', title: 'Public contact',
        description: 'No verified rider binding', priority: 'normal', subjectRiderId: null, actorId });
      assert.ok(unlinked);
      assert.equal((await call('/admin/cases/' + unlinked.id + '/rider-share', sessionToken,
        { expectedVersion: unlinked.version, confirmed: true })).status, 404);
      assert.equal(notices.length, 0, 'public contact cases never cause a support email');
      const getDetails = async () => (await call(staffPath.slice(0, -1), sessionToken)).json();
      assert.equal((await getDetails()).privateSharingStatus, 'unshared');
      const share = { expectedVersion: item.version, confirmed: true };
      assert.equal((await call(staffPath + 'rider-share', sessionToken, share, off)).status, 404);
      assert.equal((await call(staffPath + 'rider-share', sessionToken, { ...share, confirmed: false })).status, 400);
      const shared = await call(staffPath + 'rider-share', sessionToken, share);
      assert.equal(shared.status, 200);
      assert.deepEqual(await shared.json(), { state: 'shared' });
      const details = await getDetails();
      assert.equal(details.privateFollowUpAvailable, true);
      const { rows: [audience] } = await getPool().query<{ reference: string }>(
        'SELECT reference FROM rider_support_case_audience WHERE case_id = $1', [item.id]);
      assert.ok(audience);
      const riderPath = '/account/support/cases/' + audience.reference;
      assert.doesNotMatch(JSON.stringify(details), new RegExp(audience.reference));
      const draftRequest = { expectedVersion: details.item.version, message: draft };
      const previewResponse = await call(staffPath + 'reply-preview', sessionToken, draftRequest);
      assert.equal(previewResponse.status, 200);
      const preview = await previewResponse.json();
      assert.equal(preview.publishAvailable, true);
      assert.equal(preview.message, draft);
      assert.doesNotMatch(JSON.stringify(preview), /synthetic\.example|Internal title/i);
      const command = { ...draftRequest, reviewToken: preview.reviewToken, confirmed: true };
      assert.equal((await call(staffPath + 'reply-publish', sessionToken, command, off)).status, 404);
      assert.equal((await call(staffPath + 'reply-publish', sessionToken, { ...command, confirmed: false })).status, 400);
      assert.equal(notices.length, 0);
      const publication = await call(staffPath + 'reply-publish', sessionToken, command);
      assert.equal(publication.status, 201);
      assert.deepEqual(await publication.json(), { state: 'published', notice: 'unknown' });
      assert.deepEqual(await (await call(staffPath + 'reply-publish', sessionToken, command)).json(),
        { state: 'already_published' });
      assert.equal(notices.length, 1);
      const replyStatus = await call(staffPath + 'reply-status', sessionToken);
      assert.equal(replyStatus.status, 200);
      assert.equal(replyStatus.headers.get('cache-control'), 'no-store');
      const { items: statuses } = await replyStatus.json();
      assert.equal(statuses.length, 1);
      assert.equal(statuses[0].state, 'private_published');
      assert.equal(statuses[0].noticeState, 'unknown');
      assert.ok(Number.isSafeInteger(statuses[0].publishedAt));
      assert.deepEqual(Object.keys(statuses[0]).sort(), ['finishedAt', 'id', 'noticeState', 'preparedAt', 'publishedAt', 'state']);
      assert.doesNotMatch(JSON.stringify(statuses), /synthetic\.example|Internal title|explicitly reviewed|audience_reference|routing_fingerprint|sealed_body/);
      assert.equal((await call(staffPath + 'reply-status', riderToken)).status, 403);
      const list = await call('/account/support/cases', riderToken);
      assert.equal(list.status, 200);
      const listed = await list.json();
      assert.ok(listed.items.some((entry: { reference: string }) => entry.reference === audience.reference));
      assert.ok(listed.items.every((entry: Record<string, unknown>) =>
        Object.keys(entry).sort().join(',') === 'reference,updatedAt' && Number.isSafeInteger(entry.updatedAt)));
      assert.deepEqual(await (await call('/account/support/cases', sessionToken)).json(), { items: [] });

      assert.equal(notices[0]!.to, email);
      assert.equal(notices[0]!.text, 'Sign in to Rider Comms to view your support case update:\n' + origin + '/account/support/');
      assert.ok(!notices[0]!.text.includes(audience.reference));
      assert.doesNotMatch(notices[0]!.text, /explicitly reviewed|Internal|support_msg_rider/);
      const read = await call(riderPath, riderToken);
      assert.equal(read.status, 200);
      const payload = await read.json();
      assert.equal(payload.case.followUpAvailable, true);
      assert.equal(payload.messages[0].message, draft);
      assert.doesNotMatch(JSON.stringify(payload), /Internal|synthetic\.example/i);
      assert.equal((await call(riderPath, riderToken, undefined, off)).status, 404);
      assert.equal((await call('/account/support/cases', riderToken, undefined, off)).status, 404);
      assert.equal(notices.length, 1, 'turning off the workflow never retries the prior notice');
      assert.equal((await call(riderPath, riderToken, undefined, active, origin)).status, 404);
      assert.equal((await call(riderPath, riderToken, undefined, active, 'https://other.example.test')).status, 404);
      assert.equal((await call(riderPath, sessionToken)).status, 404);
      assert.equal((await call(riderPath, active.authStore.createTestSession(riderId).token)).status, 404);
      const followUp = { message: 'My private follow-up', submissionId: randomUUID() };
      assert.equal((await call(riderPath + '/follow-up', riderToken, followUp)).status, 201);
      assert.equal((await call(riderPath + '/follow-up', riderToken, followUp)).status, 200);
      const staffRead = await call(staffPath + 'rider-follow-ups', sessionToken);
      assert.equal(staffRead.status, 200);
      assert.equal((await staffRead.json()).items[0].message, followUp.message);
      await getPool().query("UPDATE company_cases SET status = 'resolved' WHERE id = $1", [item.id]);
      assert.equal((await (await call(riderPath, riderToken)).json()).case.followUpAvailable, false);
      assert.equal((await call(riderPath + '/follow-up', riderToken, { ...followUp, submissionId: randomUUID() })).status, 404);
      // Exercise withdrawal with the previously shared publishing quota exhausted.
      const quota = new RateLimitStore();
      let sawExhaustion = false;
      for (let n = 0; n < 6; n++) {
        if (!(await quota.consume(rateLimitSubject('rider', actorId), 'staff_support_publish')).allowed) {
          sawExhaustion = true;
          break;
        }
      }
      assert.ok(sawExhaustion);
      const withdrawn = await call(staffPath + 'rider-withdraw', sessionToken, {
        expectedVersion: details.item.version, confirmed: true,
      });
      assert.equal(withdrawn.status, 200);
      assert.deepEqual(await withdrawn.json(), { state: 'withdrawn' });
      assert.equal((await getDetails()).privateSharingStatus, 'withdrawn');
      assert.ok((await (await call('/account/support/cases', riderToken)).json()).items
        .every((entry: { reference: string }) => entry.reference !== audience.reference));
      assert.equal((await call(riderPath, riderToken)).status, 404);
    } finally {
      await Promise.all([active.close(), off.close()]);
    }
  });

  it('rejects cross-case ciphertext swaps and wrong keys without exposing stored contents', async () => {
    const i = await fixture();
    const j = await fixture();
    assert.deepEqual(await store.publish(i), { state: 'published' });
    assert.deepEqual(await store.publish(j), { state: 'published' });
    const scope = { riderId, reference: i.reference, now: i.now };
    const wrong = createRiderSupportMessageStore({ ...keys, encryption: randomBytes(32) })!;
    assert.equal(await wrong.read(scope), null);
    await getPool().query(`UPDATE rider_support_published_messages m SET sealed_body = (
      SELECT sealed_body FROM rider_support_published_messages WHERE preparation_id = $2)
      WHERE m.preparation_id = $1`, [i.preparationId, j.preparationId]);
    assert.equal(await store.read(scope), null);
  });
});
