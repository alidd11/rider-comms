import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { creatorPayoutStatus, type CreatorPayoutEvidence } from '../src/creatorPayoutStatus.ts';

const ready = { ownershipVerified: true, sandbox: true, requirements: 'clear', transfersActive: true, payoutsReady: true } as const;
const evidence: CreatorPayoutEvidence = { enabled: true, eligible: true, account: ready };

describe('creator payout onboarding summary', () => {
  it('does not reveal account status when disabled or ineligible', () => {
    assert.equal(creatorPayoutStatus({ ...evidence, enabled: false }), 'unavailable');
    assert.equal(creatorPayoutStatus({ ...evidence, eligible: false }), 'ineligible');
  });
  it('requests onboarding for an eligible creator without an account', () => {
    assert.equal(creatorPayoutStatus({ ...evidence, account: null }), 'setup_required');
  });
  it('fails closed for another creator or a non-sandbox account', () => {
    assert.equal(creatorPayoutStatus({ ...evidence, account: { ...ready, ownershipVerified: false } }), 'unavailable');
    assert.equal(creatorPayoutStatus({ ...evidence, account: { ...ready, sandbox: false } }), 'unavailable');
  });
  it('prioritizes outstanding requirements even with active capabilities', () => {
    assert.equal(creatorPayoutStatus({ ...evidence, account: { ...ready, requirements: 'action_required' } }), 'action_required');
    assert.equal(creatorPayoutStatus({ ...evidence, account: { ...ready, requirements: 'under_review' } }), 'under_review');
    assert.equal(creatorPayoutStatus({ ...evidence, account: { ...ready, requirements: 'unknown' } }), 'unavailable');
  });
  it('requires both transfer and payout readiness, not just completed onboarding', () => {
    assert.equal(creatorPayoutStatus({ ...evidence, account: { ...ready, transfersActive: false } }), 'under_review');
    assert.equal(creatorPayoutStatus({ ...evidence, account: { ...ready, payoutsReady: false } }), 'under_review');
    assert.equal(creatorPayoutStatus(evidence), 'ready');
  });
});
