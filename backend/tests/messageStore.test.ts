import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InvalidMessageCursorError, MessageStore, decodeMessageCursor, encodeMessageCursor } from '../src/messageStore.ts';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';

// MessageStore is now Postgres-backed (see db.ts) — these tests need
// DATABASE_URL to point at a reachable Postgres instance and are skipped
// otherwise, rather than failing every run in a sandbox with no database.
const hasDatabase = Boolean(process.env.DATABASE_URL);

describe('message cursors', () => {
  it('round-trips opaque sequence cursors and rejects malformed input', () => {
    const cursor = encodeMessageCursor('123456789');
    assert.equal(decodeMessageCursor(cursor), '123456789');
    assert.throws(() => decodeMessageCursor('not-a-sequence'), InvalidMessageCursorError);
  });
});

describe('MessageStore', { skip: !hasDatabase && 'DATABASE_URL not set; skipping Postgres-backed MessageStore tests' }, () => {
  before(async () => {
    try {
      await getPool().query('SELECT 1');
      await ensureMigrated();
    } catch (error) {
      throw new Error(`DATABASE_URL is set but Postgres is unreachable: ${(error as Error).message}`);
    }
  });

  beforeEach(async () => {
    await getPool().query('TRUNCATE social_events, direct_message_reads, direct_messages RESTART IDENTITY');
  });

  after(async () => {
    await resetDbForTests();
  });

  it('creates a message with a generated id and timestamp', async () => {
    const store = new MessageStore();
    const message = await store.create('a', 'b', 'hey');
    assert.ok(message.id);
    assert.equal(message.fromRiderId, 'a');
    assert.equal(message.toRiderId, 'b');
    assert.equal(message.text, 'hey');
    assert.ok(message.createdAt > 0);

    const fanout = await getPool().query<{ rider_id: string }>(
      `SELECT rider_id
       FROM social_events
       WHERE event_type = 'message' AND entity_id = $1
       ORDER BY rider_id`,
      [message.id],
    );
    assert.deepEqual(fanout.rows.map(({ rider_id }) => rider_id), ['a', 'b']);
  });

  it('returns the saved message when the same client id is sent again', async () => {
    const store = new MessageStore();
    const first = await store.create('a', 'b', 'on my way', 'client-0001');
    assert.equal((first as { duplicate?: true }).duplicate, undefined);
    const again = await store.create('a', 'b', 'on my way', 'client-0001');
    assert.equal(again.duplicate, true);
    assert.equal(again.id, first.id);
    const count = await getPool().query<{ n: string }>('SELECT count(*) AS n FROM direct_messages');
    assert.equal(Number(count.rows[0]!.n), 1);
    // One live update, for the first copy only.
    const events = await getPool().query<{ n: string }>("SELECT count(*) AS n FROM social_events WHERE event_type = 'message'");
    assert.equal(Number(events.rows[0]!.n), 2);
    // Ids are per sender, and messages without one are never merged.
    assert.notEqual((await store.create('b', 'a', 'on my way', 'client-0001')).id, first.id);
    const plainA = await store.create('a', 'b', 'hi');
    const plainB = await store.create('a', 'b', 'hi');
    assert.notEqual(plainA.id, plainB.id);
    assert.equal((await store.findByClientId('a', 'client-0001'))?.id, first.id);
    assert.equal(await store.findByClientId('a', 'client-missing'), null);
  });

  it('saves one copy when the same client id arrives twice at once', async () => {
    const store = new MessageStore();
    const [one, two] = await Promise.all([
      store.create('a', 'b', 'twice', 'client-race-1'),
      store.create('a', 'b', 'twice', 'client-race-1'),
    ]);
    assert.equal(one.id, two.id);
    assert.equal([one.duplicate, two.duplicate].filter(Boolean).length, 1);
  });

  it('stores HTML and SQL-shaped message content without interpreting it as executable code', async () => {
    const store = new MessageStore();
    // Malicious-looking text is valid message content, not SQL or markup to execute.
    const payload = '<img src=x onerror="window.__riderDmXss=1">' + "'; DROP TABLE direct_messages; --";
    const message = await store.create('a', 'b', payload);
    assert.equal(message.text, payload);
    const thread = await store.getThread('a', 'b');
    assert.deepEqual(thread.map((entry) => entry.text), [payload]);
    const { rows } = await getPool().query<{ text: string }>(
      'SELECT text FROM direct_messages WHERE id = $1', [message.id],
    );
    assert.equal(rows[0]?.text, payload);
    const count = await getPool().query<{ n: number }>('SELECT COUNT(*)::int AS n FROM direct_messages');
    assert.equal(count.rows[0]?.n, 1, 'SQL-like content cannot alter the message table');
  });

  it('getThread returns messages in either direction, sorted ascending by createdAt', async () => {
    const store = new MessageStore();
    await store.create('a', 'b', 'first');
    await store.create('b', 'a', 'second');
    await store.create('a', 'b', 'third');
    await store.create('a', 'c', 'unrelated'); // different thread

    const thread = await store.getThread('a', 'b');
    assert.equal(thread.length, 3);
    assert.deepEqual(thread.map((m) => m.text), ['first', 'second', 'third']);

    // symmetric lookup
    const reversed = await store.getThread('b', 'a');
    assert.deepEqual(reversed.map((m) => m.text), ['first', 'second', 'third']);
  });

  it('returns an empty array for a thread with no messages', async () => {
    const store = new MessageStore();
    assert.deepEqual(await store.getThread('x', 'y'), []);
  });

  it('advances a per-rider read cursor monotonically', async () => {
    const store = new MessageStore();
    await store.create('b', 'a', 'first incoming');
    await store.create('a', 'b', 'outgoing');
    await store.create('b', 'a', 'second incoming');

    const firstRead = await store.markThreadRead('a', 'b');
    assert.ok(firstRead > 0);
    const stored = await getPool().query<{ last_read_seq: string }>(
      'SELECT last_read_seq FROM direct_message_reads WHERE rider_id = $1',
      ['a'],
    );
    assert.equal(Number(stored.rows[0].last_read_seq), firstRead);

    await store.create('b', 'a', 'third incoming');
    const secondRead = await store.markThreadRead('a', 'b');
    assert.ok(secondRead > firstRead);

    // Repeating the call cannot move the cursor backwards or emit duplicates.
    assert.equal(await store.markThreadRead('a', 'b'), secondRead);
    const receiptEvents = await getPool().query<{ entity_id: string }>(
      `SELECT entity_id
       FROM social_events
       WHERE rider_id = 'b' AND actor_id = 'a' AND event_type = 'message_read'
       ORDER BY seq`,
    );
    assert.equal(receiptEvents.rows.length, 2);
    const mirroredReceipts = await getPool().query<{ rider_id: string; entity_id: string }>(
      `SELECT rider_id, entity_id
       FROM social_events
       WHERE actor_id = 'a' AND event_type = 'message_read'
       ORDER BY seq`,
    );
    assert.deepEqual(
      mirroredReceipts.rows.map(({ rider_id }) => rider_id),
      ['a', 'b', 'a', 'b'],
    );

    const pageForB = await store.getThreadPage('b', 'a');
    assert.equal(pageForB.peerReadThroughMessageId, receiptEvents.rows.at(-1)?.entity_id ?? null);
  });

  it('does not create read state or receipt events for an empty thread', async () => {
    const store = new MessageStore();
    assert.equal(await store.markThreadRead('a', 'b'), 0);
    assert.equal((await getPool().query('SELECT 1 FROM direct_message_reads')).rowCount, 0);
    assert.equal((await getPool().query("SELECT 1 FROM social_events WHERE event_type = 'message_read'")).rowCount, 0);
  });

  it('paginates newest-first in SQL without gaps or duplicates', async () => {
    const store = new MessageStore();
    for (const text of ['one', 'two', 'three', 'four', 'five']) await store.create('a', 'b', text);
    const latest = await store.getThreadPage('a', 'b', 2);
    assert.deepEqual(latest.messages.map((message) => message.text), ['four', 'five']);
    assert.ok(latest.nextCursor);
    const middle = await store.getThreadPage('b', 'a', 2, latest.nextCursor ?? undefined);
    assert.deepEqual(middle.messages.map((message) => message.text), ['two', 'three']);
    assert.ok(middle.nextCursor);
    const oldest = await store.getThreadPage('a', 'b', 2, middle.nextCursor ?? undefined);
    assert.deepEqual(oldest.messages.map((message) => message.text), ['one']);
    assert.equal(oldest.nextCursor, null);
  });
});
