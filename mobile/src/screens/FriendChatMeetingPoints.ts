import type { Hideout } from '@rider-comms/shared';

/** The API stores the sender as creator, not as one of the recipients. */
export function isFriendChatMeetingPoint(point: Hideout, self: string, peer: string): boolean {
  if (self === peer || point.participantIds.length !== 1) return false;
  const recipient = point.participantIds[0];
  return (point.createdBy === self && recipient === peer)
    || (point.createdBy === peer && recipient === self);
}
