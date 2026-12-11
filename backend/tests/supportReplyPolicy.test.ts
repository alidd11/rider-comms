import assert from 'node:assert/strict';
import { test } from 'node:test';
import { supportReplyRecipient } from '../src/supportReplyPolicy.ts';

const actor = { id: 'staff-a', role: 'support' } as const;
const rider = { riderId: 'rider_a', emailVerified: true, email: 'contact@rider-mail.co.uk' };
const item = { kind: 'support', status: 'open', assignedTo: null, subjectRiderId: rider.riderId } as const;

test('only staff in the support workstream can reply on an eligible case', () => {
  assert.equal(supportReplyRecipient(item, actor, rider), rider.email);
  assert.equal(supportReplyRecipient({ ...item, assignedTo: actor.id }, { ...actor, role: 'admin' }, rider), rider.email);
  assert.equal(supportReplyRecipient(item, { ...actor, role: 'moderator' }, rider), null);
  assert.equal(supportReplyRecipient({ ...item, assignedTo: 'staff-b' }, actor, rider), null);
  assert.equal(supportReplyRecipient({ ...item, status: 'resolved' }, actor, rider), null);
  assert.equal(supportReplyRecipient({ ...item, status: 'closed' }, actor, rider), null);
  assert.equal(supportReplyRecipient({ ...item, kind: 'privacy' }, actor, rider), null);
});

test('never sends case details to a contact form address or a mismatched or unverified rider', () => {
  assert.equal(supportReplyRecipient({ ...item, subjectRiderId: null }, actor, rider), null);
  assert.equal(supportReplyRecipient(item, actor, null), null);
  assert.equal(supportReplyRecipient(item, actor, { ...rider, riderId: 'rider_b' }), null);
  assert.equal(supportReplyRecipient(item, actor, { ...rider, emailVerified: false }), null);
  for (const email of [null, ' ', 'invalid', 'person@example.com', 'a@' + 'a'.repeat(253)]) {
    assert.equal(supportReplyRecipient(item, actor, { ...rider, email }), null);
  }
});
