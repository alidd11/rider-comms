import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { newRiderId, V2_RIDER_ID, defaultRiderHandle } from '../src/riderId.ts';
import { RIDER_ID_NONREUSE_SCHEMA } from '../src/riderIdSchema.ts';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';

const digest = (id: string) => createHash('sha256').update(id).digest();
const duplicate = (error: unknown) => (error as { code?: string }).code === '23505';
const invalid = (error: unknown) => (error as { code?: string }).code === '23514';

test('new IDs are disjoint, canonical, safe for existing cache and API validators; default handles are valid', () => {
  const id = newRiderId();
  assert.match(id, V2_RIDER_ID);
  assert.match(id, /^rider_[A-Za-z0-9_-]{4,100}$/);
  assert.match(id, /^[A-Za-z0-9_-]{1,128}$/);
  assert.notEqual(newRiderId(), id);
  assert.match(defaultRiderHandle(id), /^@[a-z0-9_]{3,24}$/);
  assert.equal(defaultRiderHandle(id), defaultRiderHandle(id));
  assert.equal(defaultRiderHandle('rider_abc123de'), '@abc123de');
});

test('Postgres guarded lifecycle, backfill, commit/rollback, reserved namespace and unchanged legacy fixtures', { skip: !process.env.DATABASE_URL }, async (t) => {
  await ensureMigrated();
  t.after(resetDbForTests);
  const db = await getPool().connect();
  const schema = 'id_nonreuse_' + randomUUID().replaceAll('-', '');
  const insert = (id: string, handle: string) => db.query('INSERT INTO users(id,username) VALUES($1,$2)', [id, handle]);
  const prior = newRiderId(), removed = newRiderId(), rolled = newRiderId(), skipped = newRiderId();
  try {
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET search_path TO ${schema}, pg_catalog`);
    await db.query('CREATE TABLE users(id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL)');
    await insert(prior, 'prior');
    await db.query('BEGIN');
    await db.query(RIDER_ID_NONREUSE_SCHEMA);
    await db.query('COMMIT');
    assert.equal((await db.query('SELECT 1 FROM issued_v2_rider_id_digests WHERE digest=$1', [digest(prior)])).rowCount, 1);
    await db.query('DELETE FROM users WHERE id=$1', [prior]);
    await assert.rejects(insert(prior, 'prior2'), duplicate);
    await insert(removed, 'removed');
    await db.query('DELETE FROM users WHERE id=$1', [removed]);
    await assert.rejects(insert(removed, 'removed2'), duplicate);
    assert.equal((await db.query('SELECT 1 FROM issued_v2_rider_id_digests WHERE digest=$1', [digest(removed)])).rowCount, 1);
    await db.query('BEGIN'); await insert(rolled, 'rolled'); await db.query('ROLLBACK');
    await insert(rolled, 'rolled2');
    await db.query('INSERT INTO users(id,username) VALUES($1,$2) ON CONFLICT(username) DO NOTHING', [skipped, 'rolled2']);
    assert.equal((await db.query('SELECT 1 FROM issued_v2_rider_id_digests WHERE digest=$1', [digest(skipped)])).rowCount, 0);
    await insert(skipped, 'skipped');
    await assert.rejects(db.query('UPDATE users SET id=$1 WHERE id=$2', [newRiderId(), rolled]), invalid);
    await assert.rejects(insert('rider_v2_invalid', 'bad'), invalid);
    await assert.rejects(db.query('DELETE FROM issued_v2_rider_id_digests WHERE digest=$1', [digest(removed)]), invalid);
    await assert.rejects(db.query('TRUNCATE issued_v2_rider_id_digests'), invalid);
    await insert('rider_legacy1', 'legacy'); await db.query('DELETE FROM users WHERE id=$1', ['rider_legacy1']);
    await insert('rider_legacy1', 'legacy2');
  } finally {
    await db.query('ROLLBACK').catch(() => {});
    await db.query('RESET search_path');
    await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    db.release();
  }
});
