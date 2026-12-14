import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CompanyCaseStore, type CaseKind } from '../src/companyCaseStore.ts';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { authenticatedFetch, startTestServer, type TestServer } from './httpTestUtils.ts';

const ids = { rider: 'rider_support_reader', outsider: 'rider_support_other', staff: 'rider_support_staff' };
const path = (reference: string) => '/account/support/cases/' + reference;
const notFound = { error: 'not_found' };

describe('explicit rider support case reader', { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' }, () => {
  let enabled: TestServer, disabled: TestServer;
  const observed: { path: string; route: string }[] = [];
  const clean = async () => {
    await getPool().query('DELETE FROM company_cases WHERE created_by = $1', [ids.staff]);
    await getPool().query('DELETE FROM users WHERE id = ANY($1::text[])', [Object.values(ids)]);
  };
  const createCase = async (kind: CaseKind = 'support', owner: string | null = ids.rider) => {
    const item = await new CompanyCaseStore().create({ kind, title: 'Internal case title', description: 'Internal case description and notes',
      priority: 'urgent', actorId: ids.staff, subjectRiderId: owner });
    assert.ok(item);
    return item;
  };
  const shareCase = async (caseId: string, riderId: string, visibleSince = Date.now()) => {
    const reference = randomUUID();
    await getPool().query(`INSERT INTO rider_support_case_audience (reference, case_id, rider_id, visible_since)
      VALUES ($1,$2,$3,$4)`, [reference, caseId, riderId, visibleSince]);
    return reference;
  };
  before(async () => {
    await ensureMigrated();
    await clean();
    await getPool().query(`INSERT INTO users (id, username, email, password_hash, email_verified_at, is_admin)
      VALUES ($1, 'support_reader', 'reader@example.com', 'x', now(), false),
        ($2, 'support_other', 'other@example.com', 'x', now(), false),
        ($3, 'support_staff', 'staff@example.com', 'x', now(), true)`, Object.values(ids));
    enabled = startTestServer({ riderSupportCaseReaderEnabled: true, logger: ({ path, route }) => observed.push({ path, route }) });
    disabled = startTestServer();
    await Promise.all([enabled.ready, disabled.ready]);
  });
  after(async () => {
    await Promise.all([enabled.close(), disabled.close()]);
    await clean();
    await resetDbForTests();
  });

  it('publishes nothing by default and exposes only rider-visible metadata to the matching verified session', async () => {
    const item = await createCase();
    const availableSince = Date.now() - 1000;
    const reference = await shareCase(item.id, ids.rider, availableSince);
    const route = path(reference);
    const unauthenticated = await fetch(enabled.baseUrl() + route + '?token=' + reference);
    assert.equal(unauthenticated.status, 401);
    assert.equal((await authenticatedFetch(disabled, ids.rider, route)).status, 404);
    const owner = await authenticatedFetch(enabled, ids.rider, '/v1' + route);
    assert.equal(owner.status, 200);
    assert.equal(owner.headers.get('cache-control'), 'no-store');
    assert.equal(owner.headers.get('referrer-policy'), 'no-referrer');
    const payload = await owner.json();
    assert.deepEqual(payload, { case: { reference, availableSince, messageContentAvailable: false, followUpAvailable: false } });
    assert.doesNotMatch(JSON.stringify(payload), /internal|reader@example.com|rider_support_staff|urgent/i);
    assert.ok(observed.some((entry) => entry.path === '/account/support/cases/{reference}'));
    assert.ok(observed.every((entry) => !entry.path.includes(reference) && !entry.route.includes(reference)));
    for (const other of [ids.outsider, ids.staff, 'rider_in_memory_guest_only']) {
      const response = await authenticatedFetch(enabled, other, route);
      assert.equal(response.status, 404);
      assert.deepEqual(await response.json(), notFound);
    }
    for (const subpath of ['', '/messages', '/follow-up']) {
      const response = await authenticatedFetch(enabled, ids.rider, route + subpath, { method: 'POST', body: '{}' });
      assert.equal(response.status, 404);
      assert.deepEqual(await response.json(), notFound);
    }
  });

  it('does not make internal cases, mismatched audience grants or anonymous contact available', async () => {
    const unshared = await createCase();
    const anonymous = await createCase('support', null);
    const privateCase = await createCase('privacy');
    const mismatched = await createCase('support', ids.outsider);
    const references = [unshared.id, 'invalid-reference', randomUUID(),
      await shareCase(anonymous.id, ids.rider), await shareCase(privateCase.id, ids.rider),
      await shareCase(mismatched.id, ids.rider)];
    for (const reference of references) {
      const response = await authenticatedFetch(enabled, ids.rider, path(reference));
      assert.equal(response.status, 404);
      assert.deepEqual(await response.json(), notFound);
    }
  });

  it('does not show future or withdrawn access and rechecks email verification before each read', async () => {
    const item = await createCase();
    const current = await shareCase(item.id, ids.rider);
    const futureCase = await createCase();
    const future = await shareCase(futureCase.id, ids.rider, Date.now() + 60_000);
    assert.equal((await authenticatedFetch(enabled, ids.rider, path(future))).status, 404);
    await getPool().query('UPDATE users SET email_verified_at = NULL WHERE id = $1', [ids.rider]);
    assert.equal((await authenticatedFetch(enabled, ids.rider, path(current))).status, 404);
    await getPool().query('UPDATE users SET email_verified_at = now() WHERE id = $1', [ids.rider]);
    assert.equal((await authenticatedFetch(enabled, ids.rider, path(current))).status, 200);
    await getPool().query('UPDATE rider_support_case_audience SET withdrawn_at = $2 WHERE reference = $1', [current, Date.now()]);
    assert.deepEqual(await (await authenticatedFetch(enabled, ids.rider, path(current))).json(), notFound);
    await getPool().query('DELETE FROM company_cases WHERE id = $1', [item.id]);
    const { rowCount } = await getPool().query('SELECT 1 FROM rider_support_case_audience WHERE reference = $1', [current]);
    assert.equal(rowCount, 0);
  });
});
