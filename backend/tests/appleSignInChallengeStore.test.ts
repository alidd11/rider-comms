import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPostgresAppleChallengeStore } from '../src/appleSignInChallengeStore.ts';
import { APPLE_SIGN_IN_CHALLENGE_SCHEMA } from '../src/appleSchema.ts';
import { MIGRATIONS } from '../src/migrations.ts';

const record = { idHash: 'a'.repeat(64), expectedNonce: 'n'.repeat(43), scopeHash: 'b'.repeat(64), expiresAt: 1_800_000_000_000 };
const row = { id_hash: record.idHash, expected_nonce: record.expectedNonce, scope_hash: record.scopeHash, expires_at: String(record.expiresAt) };

test('writes only the hashed ID, scoped nonce, and deadline as query parameters', async () => {
  const store = createPostgresAppleChallengeStore({ async query(sql, params) {
    assert.match(sql, /INSERT INTO apple_sign_in_challenges/);
    assert.deepEqual(params, Object.values(record));
    assert.ok(!sql.includes(record.expectedNonce));
    return { rows: [], rowCount: 1 };
  } });
  await store.insert(record);
  assert.match(APPLE_SIGN_IN_CHALLENGE_SCHEMA, /id_hash TEXT PRIMARY KEY/);
  assert.match(APPLE_SIGN_IN_CHALLENGE_SCHEMA, /expiry_idx/);
});

test('registers the canonical Apple challenge schema exactly once in migration 0085', () => {
  const matching = MIGRATIONS.filter(({ sql }) => sql.includes(APPLE_SIGN_IN_CHALLENGE_SCHEMA));
  assert.deepEqual(matching.map(({ name }) => name), ['0085_apple_sign_in']);
});

test('reads current rows and rejects deadlines that cannot be represented exactly', async () => {
  let expires_at = row.expires_at;
  const store = createPostgresAppleChallengeStore({ async query(sql, params) {
    assert.match(sql, /WHERE id_hash = \$1 AND expires_at > FLOOR\(EXTRACT\(EPOCH FROM clock_timestamp/);
    assert.deepEqual(params, [record.idHash]);
    return { rows: [{ ...row, expires_at }], rowCount: 1 };
  } });
  assert.deepEqual(await store.find(record.idHash), record);
  expires_at = '9007199254740993';
  assert.equal(await store.find(record.idHash), undefined);
});

test('only an exact current record can be consumed through one database operation', async () => {
  let rowCount = 1;
  let calls = 0;
  const now = record.expiresAt - 1000;
  const store = createPostgresAppleChallengeStore({ async query(sql, params) {
    calls += 1;
    assert.match(sql, /DELETE FROM apple_sign_in_challenges/);
    assert.match(sql, /id_hash = \$1 AND expected_nonce = \$2 AND scope_hash = \$3/);
    assert.match(sql, /expires_at = \$4 AND expires_at > \$5/);
    assert.match(sql, /expires_at > FLOOR\(EXTRACT\(EPOCH FROM clock_timestamp/);
    assert.deepEqual(params, [...Object.values(record), now]);
    return { rows: [], rowCount };
  } });
  assert.equal(await store.consumeIfCurrent(record, now), true);
  rowCount = 0;
  assert.equal(await store.consumeIfCurrent(record, now), false);
  assert.equal(await store.consumeIfCurrent(record, Number.NaN), false);
  assert.equal(calls, 2);
});
