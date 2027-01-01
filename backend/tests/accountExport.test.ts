import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { authenticatedFetch, postJson, startTestServer } from './httpTestUtils.ts';
import type { TestServer } from './httpTestUtils.ts';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { EXPORT_FORMAT_VERSION, exportRiderData } from '../src/accountExport.ts';

const hasDatabase = Boolean(process.env.DATABASE_URL);
const RIDER = 'rider_exportme';
const FRIEND = 'rider_exportfriend';
const ADMIN = 'rider_exportadmin';
const SEEDED = [RIDER, FRIEND, ADMIN];

describe('data export', { skip: !hasDatabase && 'DATABASE_URL not set' }, () => {
  let ctx: TestServer;
  const cleanup = async () => {
    const pool = getPool();
    // By ID too: deleting the rider unlinks the case rather than deleting it.
    await pool.query("DELETE FROM company_cases WHERE subject_rider_id = ANY($1::text[]) OR id = '00000000-0000-4000-8000-0000000e0001'", [SEEDED]);
    await pool.query('DELETE FROM moderation_actions WHERE target_rider_id = ANY($1::text[])', [SEEDED]);
    await pool.query('DELETE FROM rider_staff_notes WHERE rider_id = ANY($1::text[])', [SEEDED]);
    await pool.query('DELETE FROM safety_reports WHERE reporter_id = ANY($1::text[])', [SEEDED]);
    await pool.query('DELETE FROM direct_messages WHERE from_rider_id = ANY($1::text[])', [SEEDED]);
    await pool.query('DELETE FROM friendships WHERE rider_id = ANY($1::text[])', [SEEDED]);
    await pool.query('DELETE FROM rider_profiles WHERE rider_id = ANY($1::text[])', [SEEDED]);
    await pool.query('DELETE FROM users WHERE id = ANY($1::text[])', [SEEDED]);
  };

  before(async () => {
    await ensureMigrated();
    await cleanup();
    const pool = getPool();
    await pool.query(
      `INSERT INTO users (id, username, email, password_hash, email_verified_at, is_admin) VALUES
         ($1, 'tst_export_me', 'export-me@example.com', 'secret-hash', now(), false),
         ($2, 'tst_export_friend', 'export-friend@example.com', 'secret-hash', now(), false),
         ($3, 'tst_export_admin', 'export-admin@example.com', 'secret-hash', now(), true)`,
      SEEDED,
    );
    await pool.query(
      `INSERT INTO rider_profiles (rider_id, display_name, handle, avatar_id, zone_tier, unit_system, notify_nearby, notify_invites, notify_chat, share_location, instagram_username, instagram_visibility, tiktok_username, tiktok_visibility, updated_at)
       VALUES ($1, 'Exporter', '@exporter', 'ridge', 'free', 'mi', false, false, false, false, '', 'friends', '', 'friends', 0),
              ($2, 'Pal', '@pal', 'ridge', 'free', 'mi', false, false, false, false, '', 'friends', '', 'friends', 0)`,
      [RIDER, FRIEND],
    );
    await pool.query('INSERT INTO friendships (rider_id, friend_id, created_at) VALUES ($1, $2, 1), ($2, $1, 1)', [RIDER, FRIEND]);
    await pool.query(
      `INSERT INTO direct_messages (id, from_rider_id, to_rider_id, text, created_at, conversation_key) VALUES
         ('m-exp-1', $1, $2, 'Hello', 10, 'exp'), ('m-exp-2', $2, $1, 'Hi back', 20, 'exp')`,
      [RIDER, FRIEND],
    );
    await pool.query(
      `INSERT INTO safety_reports (id, reporter_id, reported_rider_id, reason, details, created_at) VALUES ('r-exp-1', $1, $2, 'spam', 'Private words from the reporter', 30)`,
      [FRIEND, RIDER],
    );
    await pool.query(
      `INSERT INTO moderation_actions (id, moderator_id, target_rider_id, report_id, action, note, created_at) VALUES ('a-exp-1', $1, $2, 'r-exp-1', 'dismiss', 'Moderator wording xyz', 40)`,
      [ADMIN, RIDER],
    );
    await pool.query(
      `INSERT INTO rider_staff_notes (id, rider_id, author_id, body, created_at) VALUES ('note-exp-1', $1, $2, 'Private support context', 50)`,
      [RIDER, ADMIN],
    );
    await pool.query(
      `INSERT INTO company_cases (id, kind, title, description, subject_rider_id, created_by, created_at, updated_at)
       VALUES ('00000000-0000-4000-8000-0000000e0001', 'support', 'Refund question', 'Asked about a refund', $1, $2, 60, 60)`,
      [RIDER, ADMIN],
    );
    await pool.query(
      `INSERT INTO company_case_events (id, case_id, actor_id, event, note, created_at)
       VALUES ('00000000-0000-4000-8000-0000000e0002', '00000000-0000-4000-8000-0000000e0001', $1, 'note', 'Refund sent', 70)`,
      [ADMIN],
    );
    ctx = startTestServer();
    await ctx.ready;
  });
  after(async () => {
    await ctx.close();
    await cleanup();
    await resetDbForTests();
  });

  it('gives a rider everything held about them, but not secrets or other people\'s words', async () => {
    const response = await authenticatedFetch(ctx, RIDER, '/auth/export');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-disposition') ?? '', /^attachment; filename="rider-comms-data-\d{4}-\d{2}-\d{2}\.json"$/);
    type Rows = Array<Record<string, unknown>>;
    const data = await response.json() as { format: string; version: number; account: Record<string, unknown>; profile: Record<string, unknown>; friends: Rows; messages: Rows; safetyReportsAboutYou: Rows; staffActionsAboutYou: Rows; staffNotesAboutYou: Rows; supportCasesAboutYou: Rows; yourInformation: Record<string, unknown>; aboutThisCopy: string };
    assert.equal(data.format, 'rider-comms-data-export');
    assert.equal(data.version, EXPORT_FORMAT_VERSION);
    assert.equal(data.account.email, 'export-me@example.com');
    assert.equal(data.account.staff_role, null);
    assert.equal(typeof data.account.created_at, 'number');
    assert.equal(data.profile.handle, '@exporter');
    assert.deepEqual(data.friends.map((friend) => [friend.rider_id, friend.handle]), [[FRIEND, '@pal']]);
    assert.deepEqual(data.messages.map((message) => [message.direction, message.other_rider_id, message.text]), [['sent', FRIEND, 'Hello'], ['received', FRIEND, 'Hi back']]);
    assert.deepEqual(data.safetyReportsAboutYou, [{ reason: 'spam', status: 'open', created_at: 30, resolved_at: null }]);
    assert.deepEqual(data.staffActionsAboutYou, [{ action: 'dismiss', created_at: 40 }]);
    assert.deepEqual(data.staffNotesAboutYou, [{ created_at: 50 }]);
    assert.deepEqual(data.supportCasesAboutYou, [{ kind: 'support', status: 'open', created_at: 60, updated_at: 60 }]);
    // Article 15 information that has to come with the copy.
    assert.match(data.yourInformation.complaints as string, /Information Commissioner/);
    assert.match(data.yourInformation.recipients as string, /backend and website hosting providers/);
    assert.doesNotMatch(data.yourInformation.recipients as string, /GitHub Pages/i);
    assert.ok((data.yourInformation.retention as Rows).some((rule) => rule.data === 'Direct messages'));
    for (const field of ['purposes', 'recipients', 'source', 'automatedDecisions', 'yourRights', 'internationalTransfers']) assert.ok(data.yourInformation[field], field);
    assert.match(data.aboutThisCopy, /data access request/);
    const text = JSON.stringify(data);
    for (const hidden of ['secret-hash', 'Private words from the reporter', 'Moderator wording xyz', 'Private support context', 'Refund sent', 'Asked about a refund', 'reporter_id', 'token_hash', ADMIN]) {
      assert.equal(text.includes(hidden), false, hidden);
    }
  });

  it('exports the rider’s Social metadata and own actions without other riders’ records or media secrets', async () => {
    const pool = getPool();
    const [ownPost, otherPost, unrelatedPost, ownMedia, otherMedia, ownUpload, otherUpload] = Array.from({ length: 7 }, () => randomUUID());
    try {
      await pool.query(`INSERT INTO social_discovery_members (rider_id, discoverable, joined_at, updated_at, notice_version)
        VALUES ($1, false, 101, 102, 1), ($2, true, 201, 202, 1)`, [RIDER, FRIEND]);
      await pool.query(`INSERT INTO social_follows (follower_id, followed_id) VALUES ($1,$2), ($2,$3)`, [RIDER, FRIEND, ADMIN]);
      await pool.query(`INSERT INTO social_posts (id, author_id, kind, caption, created_at)
        VALUES ($1,$4,'photo','My fixture post',110), ($2,$5,'photo','Other private caption',210), ($3,$5,'photo','Unrelated post',220)`,
        [ownPost, otherPost, unrelatedPost, RIDER, FRIEND]);
      await pool.query(`INSERT INTO social_media (id, owner_id, post_id, kind, object_key, poster_key, width, height, duration_ms, bytes, created_at)
        VALUES ($1,$5,$3,'image','fixture-private-own-key',NULL,1600,1200,NULL,70,111),
               ($2,$6,$4,'video','fixture-private-other-key','fixture-private-poster',720,1280,1000,90,211)`,
        [ownMedia, otherMedia, ownPost, unrelatedPost, RIDER, FRIEND]);
      await pool.query(`INSERT INTO social_post_likes (post_id, rider_id) VALUES ($1,$3), ($2,$4)`, [ownPost, unrelatedPost, RIDER, FRIEND]);
      await pool.query(`INSERT INTO social_post_saves (post_id, rider_id, created_at) VALUES ($1,$3,121), ($2,$4,221)`, [otherPost, unrelatedPost, RIDER, FRIEND]);
      await pool.query(`INSERT INTO social_upload_sessions (id, owner_id, mime, total_bytes, received_bytes, expires_at)
        VALUES ($1,$3,'image/jpeg',80,20,1000), ($2,$4,'video/mp4',100,80,2000)`, [ownUpload, otherUpload, RIDER, FRIEND]);
      const response = await authenticatedFetch(ctx, RIDER, '/auth/export');
      assert.equal(response.status, 200);
      const data = await response.json() as Record<string, unknown>;
      assert.equal(data.version, EXPORT_FORMAT_VERSION, 'additive records preserve the established export format');
      assert.deepEqual(data.socialDiscovery, { discoverable: false, joined_at: 101, updated_at: 102, notice_version: 1 });
      assert.deepEqual(data.socialFollowing, [{ rider_id: FRIEND }]);
      assert.deepEqual(data.socialPostLikes, [{ post_id: ownPost }]);
      assert.deepEqual(data.socialPostSaves, [{ post_id: otherPost, created_at: 121 }]);
      assert.deepEqual(data.socialMedia, [{ id: ownMedia, post_id: ownPost, kind: 'image', width: 1600, height: 1200, duration_ms: null, bytes: 70, created_at: 111 }]);
      assert.deepEqual(data.socialUploadSessions, [{ id: ownUpload, mime: 'image/jpeg', total_bytes: 80, received_bytes: 20, expires_at: 1000, cancelled: false, finalized_at: null, finalized_media_id: null }]);
      const serialized = JSON.stringify(data);
      for (const forbidden of [otherMedia, otherUpload, unrelatedPost, 'Other private caption', 'fixture-private-own-key', 'fixture-private-other-key', 'fixture-private-poster', '"object_key":', '"poster_key":', '"receipts":', '"finalization_token":', '"token_hash":']) {
        assert.equal(serialized.includes(forbidden), false, forbidden);
      }
      const friendData = await exportRiderData(FRIEND);
      assert.deepEqual(friendData?.socialDiscovery, { discoverable: true, joined_at: 201, updated_at: 202, notice_version: 1 });
      assert.deepEqual(friendData?.socialFollowing, [{ rider_id: ADMIN }]);
      assert.deepEqual(friendData?.socialPostSaves, [{ post_id: unrelatedPost, created_at: 221 }]);
      assert.doesNotMatch(JSON.stringify(friendData), new RegExp(ownMedia));
    } finally {
      await pool.query('DELETE FROM social_upload_sessions WHERE id = ANY($1::uuid[])', [[ownUpload, otherUpload]]);
      await pool.query('DELETE FROM social_media WHERE id = ANY($1::uuid[])', [[ownMedia, otherMedia]]);
      await pool.query('DELETE FROM social_posts WHERE id = ANY($1::uuid[])', [[ownPost, otherPost, unrelatedPost]]);
      await pool.query('DELETE FROM social_follows WHERE follower_id = ANY($1::text[])', [[RIDER, FRIEND]]);
      await pool.query('DELETE FROM social_discovery_members WHERE rider_id = ANY($1::text[])', [[RIDER, FRIEND]]);
    }
  });

  it('has nothing to export for an account that does not exist', async () => {
    assert.equal(await exportRiderData('rider_no_such_export'), null);
    assert.equal((await authenticatedFetch(ctx, 'rider_no_such_export', '/auth/export')).status, 404);
  });

  it('lists the staff-written records about a rider for review, to admins only', async () => {
    assert.equal((await authenticatedFetch(ctx, FRIEND, `/admin/riders/${RIDER}/export-review`)).status, 403);
    assert.equal((await authenticatedFetch(ctx, ADMIN, '/admin/riders/rider_no_such_export/export-review')).status, 404);
    const response = await authenticatedFetch(ctx, ADMIN, `/admin/riders/${RIDER}/export-review`);
    assert.equal(response.status, 200);
    const { items } = await response.json() as { items: Array<Record<string, unknown>> };
    assert.deepEqual(items.map((item) => [item.kind, item.id, item.label, item.text, item.needsDecision]), [
      ['report', 'r-exp-1', 'spam', 'Private words from the reporter', true],
      ['staff_action', 'a-exp-1', 'dismiss', 'Moderator wording xyz', false],
      ['staff_note', 'note-exp-1', 'Staff note', 'Private support context', false],
      ['case', '00000000-0000-4000-8000-0000000e0001', 'support', 'Refund question\n\nAsked about a refund', false],
      ['case_note', '00000000-0000-4000-8000-0000000e0002', 'support', 'Refund sent', false],
    ]);
  });

  it('answers an access request with staff records as reviewed, and keeps what was removed and why', async () => {
    const path = `/admin/riders/${RIDER}/export`;
    const note = 'Access request by email, ticket 42';
    assert.equal((await postJson(ctx, ADMIN, path, {})).status, 400);
    assert.equal((await postJson(ctx, ADMIN, '/admin/riders/rider_no_such_export/export', { note: 'DSAR' })).status, 404);
    assert.equal((await postJson(ctx, FRIEND, path, { note: 'DSAR' })).status, 403);
    // A reporter's words need a decision before anything goes out.
    const incomplete = await postJson(ctx, ADMIN, path, { note });
    assert.equal(incomplete.status, 409);
    assert.deepEqual(await incomplete.json(), { error: 'review_incomplete' });
    for (const decisions of [
      'all of it',
      [{ kind: 'report', id: 'r-exp-1', decision: 'withhold' }],
      [{ kind: 'report', id: 'r-exp-1', decision: 'edit', exemption: 'third_party' }],
      [{ kind: 'report', id: 'r-exp-1', decision: 'shred', exemption: 'third_party' }],
      [{ kind: 'report', id: 'r-exp-1', decision: 'include' }, { kind: 'report', id: 'r-exp-1', decision: 'include' }],
      [null],
      [{ kind: 'report', id: 'r-exp-1', decision: 'edit', text: 'x'.repeat(4001), exemption: 'third_party' }],
    ]) assert.equal((await postJson(ctx, ADMIN, path, { note, decisions })).status, 400, JSON.stringify(decisions));
    const stale = await postJson(ctx, ADMIN, path, { note, decisions: [{ kind: 'staff_note', id: 'note-gone', decision: 'include' }] });
    assert.deepEqual([stale.status, await stale.json()], [409, { error: 'review_changed' }]);
    assert.equal((await getPool().query("SELECT 1 FROM moderation_actions WHERE target_rider_id = $1 AND action = 'data_export'", [RIDER])).rowCount, 0);

    const response = await postJson(ctx, ADMIN, path, { note, decisions: [
      { kind: 'report', id: 'r-exp-1', decision: 'withhold', exemption: 'third_party' },
      { kind: 'staff_note', id: 'note-exp-1', decision: 'edit', text: 'Private [removed] context', exemption: 'crime_prevention' },
      { kind: 'case_note', id: '00000000-0000-4000-8000-0000000e0002', decision: 'withhold', exemption: 'crime_prevention' },
    ] });
    assert.equal(response.status, 200);
    type Formal = { staffRecordsAboutYou: Array<Record<string, unknown>>; withheld: unknown[]; aboutStaffRecords: string };
    const data = await response.json() as { account: { rider_id: string }; formalAccessRequest: Formal; yourInformation: unknown };
    assert.equal(data.account.rider_id, RIDER);
    assert.ok(data.yourInformation);
    assert.deepEqual(data.formalAccessRequest.staffRecordsAboutYou.map((record) => [record.type, record.createdAt, record.topic, record.text, record.partlyWithheld]), [
      ['Staff decision', 40, 'dismiss', 'Moderator wording xyz', false],
      // Removals to prevent crime are not announced.
      ['Staff note', 50, 'Staff note', 'Private [removed] context', false],
      ['Support case', 60, 'support', 'Refund question\n\nAsked about a refund', false],
    ]);
    assert.deepEqual(data.formalAccessRequest.withheld, [{ type: 'Report about you', count: 1, reason: 'It would identify someone else' }]);
    const text = JSON.stringify(data);
    for (const hidden of ['Private words from the reporter', 'Private support context', 'Refund sent', ADMIN, 'reporter_id']) assert.equal(text.includes(hidden), false, hidden);

    const { rows } = await getPool().query('SELECT id, moderator_id, action, note FROM moderation_actions WHERE target_rider_id = $1 AND action = $2', [RIDER, 'data_export']);
    assert.deepEqual(rows.map((row) => [row.moderator_id, row.action, row.note]), [[ADMIN, 'data_export', note]]);
    const decisions = await getPool().query('SELECT item_kind, item_id, decision, exemption FROM data_access_decisions WHERE action_id = $1 ORDER BY item_kind', [rows[0].id]);
    assert.deepEqual(decisions.rows, [
      { item_kind: 'case_note', item_id: '00000000-0000-4000-8000-0000000e0002', decision: 'withhold', exemption: 'crime_prevention' },
      { item_kind: 'report', item_id: 'r-exp-1', decision: 'withhold', exemption: 'third_party' },
      { item_kind: 'staff_note', item_id: 'note-exp-1', decision: 'edit', exemption: 'crime_prevention' },
    ]);
    // The rider's own export doesn't list staff exports.
    const again = await (await authenticatedFetch(ctx, RIDER, '/auth/export')).json() as { staffActionsAboutYou: unknown[] };
    assert.equal(again.staffActionsAboutYou.length, 1);
  });

  it('marks a record with words removed for someone else\'s sake', async () => {
    const response = await postJson(ctx, ADMIN, `/admin/riders/${RIDER}/export`, { note: 'Second request', decisions: [
      { kind: 'report', id: 'r-exp-1', decision: 'edit', text: 'Spam about [someone]', exemption: 'third_party' },
    ] });
    const data = await response.json() as { formalAccessRequest: { staffRecordsAboutYou: Array<Record<string, unknown>>; withheld: unknown[] } };
    assert.deepEqual(data.formalAccessRequest.staffRecordsAboutYou[0], { type: 'Report about you', createdAt: 30, topic: 'spam', text: 'Spam about [someone]', partlyWithheld: true });
    assert.deepEqual(data.formalAccessRequest.withheld, []);
  });
  it('keeps incident cases out of the rider\'s own copy, but puts them up for review in a formal one', async () => {
    const incident = '00000000-0000-4000-8000-0000000e0003';
    await getPool().query(
      `INSERT INTO company_cases (id, kind, title, description, subject_rider_id, created_by, created_at, updated_at)
       VALUES ($1, 'incident', 'Stalking investigation', '', $2, $3, 80, 80)`,
      [incident, RIDER, ADMIN],
    );
    try {
      const own = await (await authenticatedFetch(ctx, RIDER, '/auth/export')).json() as { supportCasesAboutYou: Array<{ kind: string }> };
      assert.deepEqual(own.supportCasesAboutYou.map((item) => item.kind), ['support']);
      assert.equal(JSON.stringify(own).includes('Stalking'), false);
      const { items } = await (await authenticatedFetch(ctx, ADMIN, `/admin/riders/${RIDER}/export-review`)).json() as { items: Array<{ id: string; label: string }> };
      assert.ok(items.some((item) => item.id === incident && item.label === 'incident'));
    } finally {
      await getPool().query('DELETE FROM company_cases WHERE id = $1', [incident]);
    }
  });

  it('lets an admin delete a rider\'s account for them, recorded with a reason', async () => {
    const path = `/admin/riders/${RIDER}/delete`;
    assert.equal((await postJson(ctx, FRIEND, path, { note: 'Asked by email', confirmUsername: 'tst_export_me' })).status, 403);
    assert.equal((await postJson(ctx, ADMIN, path, { confirmUsername: 'tst_export_me' })).status, 400);
    const wrongName = await postJson(ctx, ADMIN, path, { note: 'Asked by email', confirmUsername: 'someone_else' });
    assert.deepEqual([wrongName.status, await wrongName.json()], [400, { error: 'confirm_username' }]);
    assert.equal((await postJson(ctx, ADMIN, '/admin/riders/rider_no_such_export/delete', { note: 'x', confirmUsername: 'x' })).status, 404);
    // Staff accounts lose their role first, and nobody deletes themselves here.
    const self = await postJson(ctx, ADMIN, `/admin/riders/${ADMIN}/delete`, { note: 'x', confirmUsername: 'tst_export_admin' });
    assert.deepEqual([self.status, await self.json()], [409, { error: 'is_staff' }]);

    const response = await postJson(ctx, ADMIN, path, { note: 'Suspended rider asked by email to be deleted', confirmUsername: 'tst_export_me' });
    assert.equal(response.status, 200);
    assert.equal((await getPool().query('SELECT 1 FROM users WHERE id = $1', [RIDER])).rowCount, 0);
    assert.equal((await getPool().query('SELECT 1 FROM rider_staff_notes WHERE rider_id = $1', [RIDER])).rowCount, 0);
    const { rows } = await getPool().query("SELECT moderator_id, note FROM moderation_actions WHERE target_rider_id = $1 AND action = 'account_delete'", [RIDER]);
    // With no other admin to approve it, the deletion runs at once and says so.
    assert.deepEqual(rows, [{ moderator_id: ADMIN, note: '[No second admin available] Suspended rider asked by email to be deleted' }]);
    assert.equal(await exportRiderData(RIDER), null);
  });
});
