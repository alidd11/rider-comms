import { defaultRiderHandle } from './riderId.ts';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { DirectMessage } from '@rider-comms/shared';
import { ensureMigrated, getPool, withTransaction } from './db.ts';
import { appendSocialEventForRiders } from './socialEventStore.ts';

interface DirectMessageRow {
  id: string;
  from_rider_id: string;
  to_rider_id: string;
  text: string;
  created_at: string | number;
  seq: string | number;
}

interface ConversationRow extends DirectMessageRow {
  friend_rider_id: string;
  display_name: string | null;
  handle: string | null;
  avatar_id: string | null;
  unread_count: string | number;
}

export interface MessagePage {
  messages: DirectMessage[];
  nextCursor: string | null;
  peerReadThroughMessageId: string | null;
}

export interface ConversationSummary {
  friend: {
    riderId: string;
    displayName: string;
    handle: string;
    avatarId: string;
  };
  lastMessage: DirectMessage;
  unreadCount: number;
}

export interface ConversationPage {
  conversations: ConversationSummary[];
  nextCursor: string | null;
}

export class InvalidMessageCursorError extends Error {
  constructor() {
    super('invalid message cursor');
    this.name = 'InvalidMessageCursorError';
  }
}

function conversationKey(a: string, b: string): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

export function encodeMessageCursor(seq: string | number): string {
  return Buffer.from(String(seq), 'utf8').toString('base64url');
}

export function decodeMessageCursor(cursor: string | undefined): string | undefined {
  if (cursor === undefined) return undefined;
  if (!cursor || !/^[A-Za-z0-9_-]+$/.test(cursor)) throw new InvalidMessageCursorError();
  const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
  if (!/^[1-9]\d*$/.test(decoded) || encodeMessageCursor(decoded) !== cursor) throw new InvalidMessageCursorError();
  return decoded;
}

function rowToMessage(row: DirectMessageRow): DirectMessage {
  return {
    id: row.id,
    fromRiderId: row.from_rider_id,
    toRiderId: row.to_rider_id,
    text: row.text,
    createdAt: Number(row.created_at),
  };
}

function rowToConversation(row: ConversationRow): ConversationSummary {
  return {
    friend: {
      riderId: row.friend_rider_id,
      displayName: row.display_name ?? 'Rider',
      handle: row.handle ?? defaultRiderHandle(row.friend_rider_id),
      avatarId: row.avatar_id ?? 'ember',
    },
    lastMessage: rowToMessage(row),
    unreadCount: Number(row.unread_count),
  };
}

/**
 * Direct messages between friends, persisted in Postgres (see db.ts).
 * Thread history, conversation summaries and per-rider read state all use
 * insertion-order sequence numbers so pagination and unread counts remain
 * stable even when several messages share the same millisecond timestamp.
 */
/** How often a typing rider tells the other rider, at most. */
export const TYPING_EVENT_MIN_INTERVAL_MS = 3_000;

export class MessageStore {
  /**
   * Saves a message. With a clientMessageId (the app's own id for it), a
   * repeat of a message already saved returns that message, marked
   * `duplicate`, instead of saving it twice: the app sends again when a
   * reply was lost on a weak signal, without knowing the first one landed.
   */
  async create(fromRiderId: string, toRiderId: string, text: string, clientMessageId?: string): Promise<DirectMessage & { duplicate?: true }> {
    await ensureMigrated();
    const message: DirectMessage = {
      id: randomUUID(),
      fromRiderId,
      toRiderId,
      text,
      createdAt: Date.now(),
    };
    return withTransaction(async (client) => {
      const { rowCount } = await client.query(
        `INSERT INTO direct_messages (id, from_rider_id, to_rider_id, text, created_at, conversation_key, client_message_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (from_rider_id, client_message_id) WHERE client_message_id IS NOT NULL DO NOTHING`,
        [message.id, message.fromRiderId, message.toRiderId, message.text, message.createdAt, conversationKey(message.fromRiderId, message.toRiderId), clientMessageId ?? null]
      );
      if (rowCount === 0) {
        const existing = await this.findByClientId(fromRiderId, clientMessageId!, client);
        if (!existing) throw new Error('client message id conflict without a stored message');
        return { ...existing, duplicate: true as const };
      }
      await appendSocialEventForRiders(client, [fromRiderId, toRiderId], 'message', fromRiderId, message.id, message.createdAt);
      return message;
    });
  }

  /** The message this rider already sent with this client id, if any. */
  async findByClientId(fromRiderId: string, clientMessageId: string, client?: Pool | PoolClient): Promise<DirectMessage | null> {
    await ensureMigrated();
    const { rows } = await (client ?? getPool()).query<DirectMessageRow>(
      'SELECT id, from_rider_id, to_rider_id, text, created_at, seq FROM direct_messages WHERE from_rider_id = $1 AND client_message_id = $2',
      [fromRiderId, clientMessageId],
    );
    return rows[0] ? rowToMessage(rows[0]) : null;
  }

  /**
   * Tells the recipient the sender is typing. At most one event per pair
   * every TYPING_EVENT_MIN_INTERVAL_MS, so a fast typist doesn't flood the
   * event log; returns whether one was written.
   */
  async signalTyping(fromRiderId: string, toRiderId: string, now = Date.now()): Promise<boolean> {
    await ensureMigrated();
    return withTransaction(async (client) => {
      const { rows } = await client.query<{ recent: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM social_events
            WHERE rider_id = $1 AND actor_id = $2 AND event_type = 'typing' AND created_at > $3
         ) AS recent`,
        [toRiderId, fromRiderId, now - TYPING_EVENT_MIN_INTERVAL_MS],
      );
      if (rows[0]?.recent) return false;
      await appendSocialEventForRiders(client, [toRiderId], 'typing', fromRiderId, fromRiderId, now);
      return true;
    });
  }

  /** Deletes a message its sender wrote; both riders' chats refresh. */
  async deleteOwn(riderId: string, messageId: string): Promise<boolean> {
    await ensureMigrated();
    return withTransaction(async (client) => {
      const { rows } = await client.query<{ to_rider_id: string }>(
        'DELETE FROM direct_messages WHERE id = $1 AND from_rider_id = $2 RETURNING to_rider_id',
        [messageId, riderId],
      );
      const to = rows[0]?.to_rider_id;
      if (!to) return false;
      await appendSocialEventForRiders(client, [riderId, to], 'message', riderId, messageId);
      return true;
    });
  }

  async getThread(riderId: string, withRiderId: string, limit = 100): Promise<DirectMessage[]> {
    return (await this.getThreadPage(riderId, withRiderId, limit)).messages;
  }

  async getThreadPage(riderId: string, withRiderId: string, limit = 100, before?: string): Promise<MessagePage> {
    await ensureMigrated();
    const beforeSeq = decodeMessageCursor(before);
    const boundedLimit = Math.min(Math.max(Math.trunc(limit), 1), 100);
    const { rows } = await getPool().query<DirectMessageRow>(
      `SELECT id, from_rider_id, to_rider_id, text, created_at, seq
       FROM direct_messages
       WHERE conversation_key = $1
         AND ($2::bigint IS NULL OR seq < $2::bigint)
       ORDER BY seq DESC
       LIMIT $3`,
      [conversationKey(riderId, withRiderId), beforeSeq ?? null, boundedLimit + 1]
    );
    const hasMore = rows.length > boundedLimit;
    const selected = rows.slice(0, boundedLimit);
    const readState = await getPool().query<{ id: string }>(
      `SELECT message.id
       FROM direct_message_reads read_state
       JOIN direct_messages message
         ON message.conversation_key = read_state.conversation_key
        AND message.seq = read_state.last_read_seq
       WHERE read_state.rider_id = $1
         AND read_state.conversation_key = $2
       LIMIT 1`,
      [withRiderId, conversationKey(riderId, withRiderId)],
    );
    return {
      messages: selected.map(rowToMessage).reverse(),
      nextCursor: hasMore && selected.length > 0 ? encodeMessageCursor(selected[selected.length - 1].seq) : null,
      peerReadThroughMessageId: readState.rows[0]?.id ?? null,
    };
  }

  /**
   * Returns only conversations with current friends. A lateral lookup uses
   * the conversation cursor index to fetch one latest message per friendship;
   * unread counts include only messages addressed to the requesting rider.
   */
  async getConversationPage(riderId: string, limit = 50, before?: string): Promise<ConversationPage> {
    await ensureMigrated();
    const beforeSeq = decodeMessageCursor(before);
    const boundedLimit = Math.min(Math.max(Math.trunc(limit), 1), 100);
    const { rows } = await getPool().query<ConversationRow>(
      `SELECT friendship.friend_id AS friend_rider_id,
              profile.display_name, profile.handle, profile.avatar_id,
              latest.id, latest.from_rider_id, latest.to_rider_id, latest.text,
              latest.created_at, latest.seq,
              (
                SELECT COUNT(*)
                FROM direct_messages unread
                WHERE unread.conversation_key = latest.conversation_key
                  AND unread.to_rider_id = $1
                  AND unread.seq > COALESCE((
                    SELECT read_state.last_read_seq
                    FROM direct_message_reads read_state
                    WHERE read_state.rider_id = $1
                      AND read_state.conversation_key = latest.conversation_key
                  ), 0)
              ) AS unread_count
       FROM friendships friendship
       JOIN LATERAL (
         SELECT id, from_rider_id, to_rider_id, text, created_at, seq, conversation_key
         FROM direct_messages
         WHERE conversation_key = LEAST($1::text, friendship.friend_id)
           || ':' || GREATEST($1::text, friendship.friend_id)
         ORDER BY seq DESC
         LIMIT 1
       ) latest ON TRUE
       LEFT JOIN rider_profiles profile ON profile.rider_id = friendship.friend_id
       WHERE friendship.rider_id = $1
         AND NOT EXISTS (
           SELECT 1
           FROM rider_blocks block
           WHERE (block.rider_id = $1 AND block.blocked_rider_id = friendship.friend_id)
              OR (block.rider_id = friendship.friend_id AND block.blocked_rider_id = $1)
         )
         AND ($2::bigint IS NULL OR latest.seq < $2::bigint)
       ORDER BY latest.seq DESC
       LIMIT $3`,
      [riderId, beforeSeq ?? null, boundedLimit + 1]
    );
    const hasMore = rows.length > boundedLimit;
    const selected = rows.slice(0, boundedLimit);
    return {
      conversations: selected.map(rowToConversation),
      nextCursor: hasMore && selected.length > 0 ? encodeMessageCursor(selected[selected.length - 1].seq) : null,
    };
  }

  /**
   * Marks every currently received message in one thread as read. A durable
   * receipt event is emitted to the sender only when the cursor actually
   * advances, keeping repeated foreground refreshes idempotent.
   */
  async markThreadRead(riderId: string, withRiderId: string): Promise<number> {
    await ensureMigrated();
    const key = conversationKey(riderId, withRiderId);
    return withTransaction(async (client) => {
      const latest = await client.query<{ id: string; seq: string | number }>(
        `SELECT id, seq
         FROM direct_messages
         WHERE conversation_key = $1
           AND to_rider_id = $2
         ORDER BY seq DESC
         LIMIT 1`,
        [key, riderId],
      );
      const message = latest.rows[0];
      if (!message) {
        return 0;
      }

      const advanced = await client.query<{ last_read_seq: string | number }>(
        `INSERT INTO direct_message_reads (rider_id, conversation_key, last_read_seq, updated_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (rider_id, conversation_key) DO UPDATE SET
           last_read_seq = EXCLUDED.last_read_seq,
           updated_at = EXCLUDED.updated_at
         WHERE direct_message_reads.last_read_seq < EXCLUDED.last_read_seq
         RETURNING last_read_seq`,
        [riderId, key, message.seq, Date.now()],
      );
      if (advanced.rows[0]) {
        await appendSocialEventForRiders(client, [riderId, withRiderId], 'message_read', riderId, message.id);
      }
      return Number(message.seq);
    });
  }

  async getUnreadCount(riderId: string): Promise<number> {
    await ensureMigrated();
    const { rows } = await getPool().query<{ unread_count: string | number }>(
      `SELECT COUNT(*) AS unread_count
       FROM direct_messages message
       WHERE message.to_rider_id = $1
         AND EXISTS (
           SELECT 1
           FROM friendships friendship
           WHERE friendship.rider_id = $1
             AND friendship.friend_id = message.from_rider_id
         )
         AND NOT EXISTS (
           SELECT 1
           FROM rider_blocks block
           WHERE (block.rider_id = $1 AND block.blocked_rider_id = message.from_rider_id)
              OR (block.rider_id = message.from_rider_id AND block.blocked_rider_id = $1)
         )
         AND message.seq > COALESCE((
           SELECT read_state.last_read_seq
           FROM direct_message_reads read_state
           WHERE read_state.rider_id = $1
             AND read_state.conversation_key = message.conversation_key
         ), 0)`,
      [riderId]
    );
    return Number(rows[0]?.unread_count ?? 0);
  }

}
