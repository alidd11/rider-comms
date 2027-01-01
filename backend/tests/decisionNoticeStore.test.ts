import { CompanyCaseStore } from '../src/companyCaseStore.ts';
import { safetyReport } from '../src/safetyReport.ts';
import { startTestServer } from './httpTestUtils.ts';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { ensureMigrated, getPool, resetDbForTests, withTransaction } from '../src/db.ts';
import {
  appealDeadline, decideAppeal, issueAppealToken, markNoticeRead, noticesForRider, scopedAppealNotice, submitAppeal, suspendedNoticeForProof, tokenAllowsNotice, staffAppealContext, moderationDecisionForm, parseRiderDecision,
} from '../src/decisionNoticeStore.ts';
import { ModerationStore } from '../src/moderationStore.ts';
import { SocialPostStore } from '../src/socialPostStore.ts';
import { RiderCommsClient } from '../../mobile/src/api/client.ts';
import { SuspendedSignIn } from '../../mobile/src/api/suspensionAppeal.ts';

it('uses six UTC calendar months and clips to the last day of the destination month', () => {
  assert.equal(appealDeadline(Date.UTC(2026, 7, 31, 15)), Date.UTC(2027, 1, 28, 15));
  assert.equal(appealDeadline(Date.UTC(2027, 7, 31, 15)), Date.UTC(2028, 1, 29, 15));
});

describe('transactional moderation notices', { skip: !process.env.DATABASE_URL }, () => {
  const store = new ModerationStore();
  const ids = new Set<string>();
  const now = Date.UTC(2026, 7, 31, 15);
  const details = { guidelineKey: 'ride_safely', message: 'Public explanation only.' };
  const rider = async () => {
    const id = randomUUID();
    ids.add(id);
    await getPool().query('INSERT INTO users (id, username, password_hash) VALUES ($1, $1, $2)', [id, 'unused']);
    return id;
  };

  before(ensureMigrated);
  after(async () => {
    await getPool().query('DELETE FROM company_cases WHERE subject_rider_id = ANY($1::text[])', [[...ids]]);
    await getPool().query('DELETE FROM moderation_actions WHERE target_rider_id = ANY($1::text[])', [[...ids]]);
    await getPool().query('DELETE FROM safety_reports WHERE reported_rider_id = ANY($1::text[])', [[...ids]]);
    await getPool().query('DELETE FROM users WHERE id = ANY($1::text[])', [[...ids]]);
    await resetDbForTests();
  });

  it('writes one public reason and one generic outcome per resolved report without staff data', async () => {
    const [moderator, subject, firstReporter, secondReporter] = await Promise.all([rider(), rider(), rider(), rider()]);
    const report = await store.report(firstReporter, subject, 'unsafe', 'Private report');
    await store.report(secondReporter, subject, 'harassment', 'Another private report');
    assert.equal((await store.resolveReport(report.id, moderator, 'suspend', 'Private audit note', now, now + 5000, details)).ok, true);
    const [notice] = await noticesForRider(subject);
    assert.equal(notice.kind, 'account_suspended');
    assert.equal(notice.message, details.message);
    assert.equal(notice.until, now + 5000);
    assert.equal(notice.source, 'report');
    assert.doesNotMatch(JSON.stringify(notice), /Private|audit note/);
    for (const reporter of [firstReporter, secondReporter]) {
      const [outcome] = await noticesForRider(reporter);
      assert.deepEqual(Object.keys(outcome).sort(), ['createdAt', 'id', 'kind', 'outcome', 'readAt']);
      assert.equal(outcome.outcome, 'action_taken');
      assert.equal(await markNoticeRead(reporter, notice.id, now), false);
      assert.equal(await markNoticeRead(reporter, outcome.id, now), true);
    }
  });

  it('rolls back suspension, related report closure and audit log if writing the notice fails', async () => {
    const [moderator, subject, reporter] = await Promise.all([rider(), rider(), rider()]);
    const report = await store.report(reporter, subject, 'unsafe', 'Private report');
    await assert.rejects(store.resolveReport(report.id, moderator, 'suspend', 'Private audit note', now, null,
      { ...details, message: 'x'.repeat(1001) }), { code: '23514' });
    const { rows: [account] } = await getPool().query('SELECT suspended_at FROM users WHERE id = $1', [subject]);
    assert.equal(account.suspended_at, null);
    assert.equal((await getPool().query('SELECT status FROM safety_reports WHERE id = $1', [report.id])).rows[0].status, 'open');
    assert.equal((await getPool().query('SELECT 1 FROM moderation_actions WHERE target_rider_id = $1', [subject])).rowCount, 0);
  });

  it('exchanges a notice-scoped hash only until expiry and serializes appeal filing', async () => {
    const [moderator, subject, stranger] = await Promise.all([rider(), rider(), rider()]);
    assert.equal((await store.suspendRider(subject, moderator, 'Private staff note', null, now, details)).ok, true);
    const [notice] = await noticesForRider(subject);
    const token = await withTransaction((client) => issueAppealToken(client, notice.id, now));
    const { rows: [record] } = await getPool().query('SELECT token_hash FROM decision_appeal_tokens WHERE notice_id = $1', [notice.id]);
    assert.notEqual(record.token_hash, token);
    assert.equal(await tokenAllowsNotice(token, notice.id, now + 899_999), true);
    assert.equal(await tokenAllowsNotice(token, randomUUID(), now), false);
    assert.equal(await tokenAllowsNotice(token, notice.id, now + 900_000), false);
    assert.deepEqual(await submitAppeal(stranger, notice.id, 'Please review.', now), { ok: false, error: 'not_found' });
    const deadline = appealDeadline(now);
    assert.deepEqual(await submitAppeal(subject, notice.id, 'Please review.', deadline + 1), { ok: false, error: 'expired' });
    const attempts = await Promise.all([
      submitAppeal(subject, notice.id, 'Please review.', deadline),
      submitAppeal(subject, notice.id, 'Please review again.', deadline),
    ]);
    assert.equal(attempts.filter((attempt) => attempt.ok).length, 1);
    assert.ok(attempts.some((attempt) => !attempt.ok && attempt.error === 'already_submitted'));
  });
  it('refuses the original and generic reviewers, then reverses exactly the appealed restriction', async () => {
    const [moderator, subject, reviewer] = await Promise.all([rider(), rider(), rider()]);
    await store.suspendRider(subject, moderator, 'Internal suspension note', now + 60_000, now, details);
    const [notice] = await noticesForRider(subject);
    assert.deepEqual(await submitAppeal(subject, notice.id, 'Review my suspension.', now + 1), { ok: true });
    const { rows: [appeal] } = await getPool().query('SELECT case_id FROM decision_appeals WHERE notice_id = $1', [notice.id]);
    const generic = new CompanyCaseStore();
    assert.deepEqual(await generic.mutate({ id: appeal.case_id, actorId: reviewer, actorRole: 'moderator',
      expectedVersion: 1, action: 'status', value: 'resolved', note: 'Attempted generic resolution' }),
    { ok: false, error: 'invalid_transition' });
    const decision = { caseId: appeal.case_id, actorId: moderator, actorRole: 'moderator' as const,
      expectedVersion: 1, outcome: 'reversed' as const, riderMessage: 'We reversed the decision.',
      auditNote: 'Internal reversal note', now: now + 10 };
    assert.deepEqual(await decideAppeal(decision), { ok: false, error: 'original_reviewer' });
    assert.deepEqual(await decideAppeal({ ...decision, actorId: reviewer, expectedVersion: 2 }), { ok: false, error: 'stale_case' });
    assert.deepEqual(await decideAppeal({ ...decision, actorId: reviewer }), { ok: true });
    const { rows: [account] } = await getPool().query('SELECT suspended_at, active_suspension_notice_id FROM users WHERE id = $1', [subject]);
    assert.deepEqual(account, { suspended_at: null, active_suspension_notice_id: null });
    const [outcome] = await noticesForRider(subject);
    assert.equal(outcome.outcome, 'reversed');
    assert.doesNotMatch(JSON.stringify(outcome), /Internal reversal note/);
    const rows = await safetyReport(getPool(), now, now + 60_000);
    assert.ok(Number(rows.find((row) => row.item === 'Decisions reversed on appeal')?.value) >= 1);
    assert.ok(Number(rows.find((row) => row.item === 'Statements of reasons issued')?.value) >= 1);
  });

  it('validates review input and preserves an unrelated newer suspension', async () => {
    const [moderator, subject, reviewer, assigned] = await Promise.all([rider(), rider(), rider(), rider()]);
    await store.suspendRider(subject, moderator, 'Fixture suspension', now + 60_000, now, details);
    const [notice] = await noticesForRider(subject);
    await submitAppeal(subject, notice.id, 'Review fixture suspension', now + 1);
    const { rows: [appeal] } = await getPool().query('SELECT case_id FROM decision_appeals WHERE notice_id = $1', [notice.id]);
    const input = { caseId: appeal.case_id, actorId: reviewer, actorRole: 'moderator' as const, expectedVersion: 1,
      outcome: 'reversed' as const, riderMessage: 'Fixture decision', auditNote: 'Fixture note', now: now + 2 };
    assert.deepEqual(await decideAppeal({ ...input, riderMessage: '' }), { ok: false, error: 'invalid_outcome' });
    assert.deepEqual(await decideAppeal({ ...input, caseId: randomUUID() }), { ok: false, error: 'not_found' });
    await getPool().query('UPDATE company_cases SET assigned_to = $2 WHERE id = $1', [appeal.case_id, assigned]);
    assert.deepEqual(await decideAppeal(input), { ok: false, error: 'assigned_to_other' });
    await getPool().query('UPDATE company_cases SET assigned_to = NULL WHERE id = $1', [appeal.case_id]);
    assert.deepEqual(await decideAppeal({ ...input, outcome: 'partly_reversed', shortenedUntil: now + 120_000 }), { ok: false, error: 'invalid_outcome' });
    const previous = process.env.RIDER_DECISIONS_ENABLED;
    process.env.RIDER_DECISIONS_ENABLED = 'true';
    try {
      assert.ok(Object.keys(moderationDecisionForm()?.guidelines ?? {}).length);
      assert.deepEqual(await staffAppealContext(appeal.case_id, moderator), { kind: 'account_suspended', outcome: null, independentReviewerNeeded: true });
      assert.deepEqual(await staffAppealContext(appeal.case_id, reviewer), { kind: 'account_suspended', outcome: null, independentReviewerNeeded: false });
      assert.equal(await staffAppealContext(randomUUID(), reviewer), null);
    } finally {
      if (previous === undefined) delete process.env.RIDER_DECISIONS_ENABLED; else process.env.RIDER_DECISIONS_ENABLED = previous;
    }
    assert.equal((await store.unsuspend(subject, moderator, 'Fixture restriction ended', now + 3)).ok, true);
    assert.equal((await store.suspendRider(subject, moderator, 'New fixture suspension', now + 120_000, now + 4, details)).ok, true);
    const after = await noticesForRider(subject);
    const newer = after.find(item => item.kind === 'account_suspended' && item.id !== notice.id);
    assert.ok(newer);
    assert.deepEqual(await decideAppeal({ ...input, now: now + 5 }), { ok: true });
    const { rows: [active] } = await getPool().query('SELECT active_suspension_notice_id FROM users WHERE id=$1', [subject]);
    assert.equal(active.active_suspension_notice_id, newer.id);
  });

  it('explains a reversed Social post decision without promising restoration of deleted media', async () => {
    const [moderator, subject, reviewer] = await Promise.all([rider(), rider(), rider()]);
    const posts = new SocialPostStore();
    const postId = randomUUID();
    await getPool().query('INSERT INTO social_posts(id,author_id,kind,caption,created_at) VALUES($1,$2,$3,$4,$5)',
      [postId, subject, 'photo', 'Fixture post', now]);
    assert.equal(await posts.moderate(postId, 'remove', moderator, 'Fixture removal', now, details), true);
    const removed = (await noticesForRider(subject)).find(item => item.kind === 'post_removed');
    assert.ok(removed);
    assert.equal((await submitAppeal(subject, removed.id, 'Please review my removed post.', now + 1)).ok, true);
    const { rows: [appeal] } = await getPool().query('SELECT case_id FROM decision_appeals WHERE notice_id=$1', [removed.id]);
    const input = {
      caseId: appeal.case_id, actorId: reviewer, actorRole: 'moderator' as const, expectedVersion: 1,
      riderMessage: 'We reversed this decision.', auditNote: 'Fixture review', now: now + 2,
    };
    assert.deepEqual(await decideAppeal({ ...input, outcome: 'partly_reversed', shortenedUntil: now + 1000 }),
      { ok: false, error: 'invalid_outcome' });
    assert.deepEqual(await decideAppeal({ ...input, outcome: 'reversed' }), { ok: true });
    const outcome = (await noticesForRider(subject)).find(item => item.kind === 'appeal_outcome');
    assert.ok(outcome);
    assert.match(outcome.message ?? '', /original post was deleted and cannot be restored/i);
    assert.equal((await getPool().query('SELECT 1 FROM social_posts WHERE id=$1', [postId])).rowCount, 0);
  });

  it('shows the current end time after an appeal shortens a suspension without changing its original notice', async () => {
    const [moderator, subject, reviewer] = await Promise.all([rider(), rider(), rider()]);
    const originalUntil = now + 60_000;
    const shortenedUntil = now + 30_000;
    await store.suspendRider(subject, moderator, 'Internal suspension note', originalUntil, now, details);
    const [original] = await noticesForRider(subject);
    await submitAppeal(subject, original.id, 'Review the length of my suspension.', now + 1);
    const { rows: [appeal] } = await getPool().query('SELECT case_id FROM decision_appeals WHERE notice_id = $1', [original.id]);
    assert.deepEqual(await decideAppeal({
      caseId: appeal.case_id, actorId: reviewer, actorRole: 'moderator', expectedVersion: 1,
      outcome: 'partly_reversed', riderMessage: 'We shortened the suspension.', auditNote: 'Internal review note',
      shortenedUntil, now: now + 2,
    }), { ok: true });
    const proof = await suspendedNoticeForProof(subject, now + 3);
    assert.ok(proof);
    assert.equal(proof.notice.until, shortenedUntil);
    assert.equal((await scopedAppealNotice(proof.appealToken, original.id, now + 3))?.notice.until, shortenedUntil);
    assert.equal(await scopedAppealNotice(proof.appealToken, original.id, shortenedUntil), null);
    const history = await noticesForRider(subject);
    assert.equal(history.find((notice) => notice.id === original.id)?.until, originalUntil);
  });

  it('serves a capability only at its notice endpoints and rate-limits repeated requests', async () => {
    const [moderator, subject] = await Promise.all([rider(), rider()]);
    const at = Date.now();
    await store.suspendRider(subject, moderator, 'Internal note', at + 60_000, at, details);
    const [notice] = await noticesForRider(subject);
    const username = 'appeal_' + randomBytes(5).toString('hex');
    const password = 'Test-only Password!';
    const salt = randomBytes(16);
    const hash = scryptSync(password, salt, 64).toString('hex');
    await getPool().query("UPDATE users SET username = $2, password_hash = $3, password_algorithm = 'scrypt-v1' WHERE id = $1",
      [subject, username, `${salt.toString('hex')}:${hash}`]);
    const env = process.env.RIDER_DECISIONS_ENABLED;
    process.env.RIDER_DECISIONS_ENABLED = 'true';
    const server = startTestServer();
    await server.ready;
    try {
      const login = (candidate: string) => fetch(server.baseUrl() + '/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: candidate }),
      });
      const wrong = await login('wrong password');
      assert.equal(wrong.status, 401);
      assert.deepEqual(await wrong.json(), { error: 'invalid_credentials' });
      const responseWithProof = await login(password);
      assert.equal(responseWithProof.status, 403);
      assert.equal(responseWithProof.headers.get('cache-control'), 'no-store');
      const proof = await responseWithProof.json();
      assert.equal(proof.notice.id, notice.id);
      assert.equal(proof.provenRiderId, undefined);
      assert.equal(proof.token, undefined);
      const headers = { Authorization: `Appeal ${proof.appealToken}` };
      const url = `${server.baseUrl()}/auth/appeals/${notice.id}`;
      const wrongMethod = await fetch(url, { method: 'POST', headers });
      assert.equal(wrongMethod.status, 404);
      const read = await fetch(url, { headers });
      assert.equal(read.status, 200);
      assert.equal(read.headers.get('cache-control'), 'no-store');
      assert.equal((await read.json()).notice.id, notice.id);
      for (const path of ['/auth/me', '/account/decisions']) {
        assert.equal((await fetch(server.baseUrl() + path, { headers })).status, 401);
      }
      assert.equal((await fetch(`${server.baseUrl()}/auth/appeals/${randomUUID()}`, { headers })).status, 404);
      const response = await fetch(url + '/submit', { method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ statement: 'Please review.' }) });
      assert.equal(response.status, 201);
      let limited = false;
      for (let attempt = 0; attempt < 31; attempt += 1) {
        const poll = await fetch(url, { headers });
        await poll.body?.cancel();
        if (poll.status === 429) { limited = true; break; }
        assert.equal(poll.status, 200);
      }
      assert.equal(limited, true);
    } finally {
      if (env === undefined) delete process.env.RIDER_DECISIONS_ENABLED;
      else process.env.RIDER_DECISIONS_ENABLED = env;
      await server.close();
    }
  });

  it('connects the actual native client to the decision API without granting a suspended session', async () => {
    const [moderator, subject, reporter] = await Promise.all([rider(), rider(), rider()]);
    const at = Date.now();
    const report = await store.report(reporter, subject, 'unsafe', 'Fixture report');
    assert.equal((await store.resolveReport(report.id, moderator, 'suspend', 'Private audit note', at, at + 60_000, details)).ok, true);
    const username = 'rc_appeal_' + randomBytes(4).toString('hex');
    const password = 'Fixture-only Password!';
    const salt = randomBytes(16);
    const hash = scryptSync(password, salt, 64).toString('hex');
    await getPool().query("UPDATE users SET username = $2, password_hash = $3, password_algorithm = 'scrypt-v1' WHERE id = $1",
      [subject, username, `${salt.toString('hex')}:${hash}`]);
    const oldValue = process.env.RIDER_DECISIONS_ENABLED;
    const server = startTestServer();
    await server.ready;
    try {
      const signal = new AbortController().signal;
      const reporterClient = new RiderCommsClient(server.baseUrl(), fetch, server.authStore.createTestSession(reporter).token);
      delete process.env.RIDER_DECISIONS_ENABLED;
      assert.equal(await reporterClient.getDecisionNotices(signal), null);
      process.env.RIDER_DECISIONS_ENABLED = 'true';
      const notices = await reporterClient.getDecisionNotices(signal);
      assert.equal(notices?.length, 1);
      assert.deepEqual(notices?.[0]?.details, ['Action taken.']);
      assert.equal(notices?.[0]?.readAt, null);
      assert.ok(notices?.[0]);
      await reporterClient.markDecisionRead(notices[0].id, signal);
      assert.equal(typeof (await reporterClient.getDecisionNotices(signal))?.[0]?.readAt, 'number');
      const reporterSession = server.authStore.createTestSession(reporter);
      const notAppealable = await fetch(server.baseUrl() + '/account/decisions/' + notices[0].id + '/appeal', {
        method: 'POST', headers: { Authorization: 'Bearer ' + reporterSession.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ statement: 'Fixture reporter outcome is not a restriction' }),
      });
      assert.equal(notAppealable.status, 404);

      const suspended = new RiderCommsClient(server.baseUrl());
      let appeal: SuspendedSignIn | undefined;
      try {
        await suspended.logIn(username, password);
        assert.fail('A suspended rider must never receive a session');
      } catch (error) {
        if (!(error instanceof SuspendedSignIn)) throw error;
        appeal = error;
      }
      assert.equal(appeal.notice.message, details.message);
      assert.doesNotMatch(JSON.stringify(appeal), /appealToken|Private audit note/);
      assert.equal(await appeal.submit('Please review this decision.', signal), 'submitted');
      assert.equal(await appeal.submit('Please review this decision.', signal), 'already_submitted');
    } finally {
      if (oldValue === undefined) delete process.env.RIDER_DECISIONS_ENABLED;
      else process.env.RIDER_DECISIONS_ENABLED = oldValue;
      await server.close();
    }
  });

});

it('validates the rider-facing decision copy without leaking unreviewed legal claims', () => {
  assert.equal(parseRiderDecision(null), null);
  assert.equal(parseRiderDecision({ guidelineKey: 'invalid', message: 'Fixture' }), null);
  assert.equal(parseRiderDecision({ guidelineKey: 'ride_safely', message: '' }), null);
  assert.deepEqual(parseRiderDecision({ guidelineKey: 'ride_safely', message: ' Fixture reason ', legalGround: ' Fixture ground ' }),
    { guidelineKey: 'ride_safely', message: 'Fixture reason', legalGround: 'Fixture ground' });
});
