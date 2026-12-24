import type { Hideout } from '@rider-comms/shared';
import { isFriendChatMeetingPoint } from '../../src/screens/FriendChatMeetingPoints';

const aToB: Hideout = { id: 'point', name: 'Coffee stop', lat: 51.5, lon: -0.1, createdBy: 'a', participantIds: ['b'], createdAt: 1 };

test('both sender and receiver see their one-to-one meeting point', () => {
  expect(isFriendChatMeetingPoint(aToB, 'a', 'b')).toBe(true);
  expect(isFriendChatMeetingPoint(aToB, 'b', 'a')).toBe(true);
  const bToA = { ...aToB, createdBy: 'b', participantIds: ['a'] };
  expect(isFriendChatMeetingPoint(bToA, 'a', 'b')).toBe(true);
  expect(isFriendChatMeetingPoint(bToA, 'b', 'a')).toBe(true);
});

test('does not surface unrelated, group, removed-recipient or self-only points', () => {
  expect(isFriendChatMeetingPoint(aToB, 'b', 'c')).toBe(false);
  expect(isFriendChatMeetingPoint(aToB, 'a', 'c')).toBe(false);
  expect(isFriendChatMeetingPoint(aToB, 'a', 'a')).toBe(false);
  for (const ids of [[], ['b', 'c']]) {
    expect(isFriendChatMeetingPoint({ ...aToB, participantIds: ids }, 'a', 'b')).toBe(false);
    expect(isFriendChatMeetingPoint({ ...aToB, participantIds: ids }, 'b', 'a')).toBe(false);
  }
});
