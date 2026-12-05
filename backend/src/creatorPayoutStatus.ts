/** Private, server-derived creator onboarding summary. Not transfer authorization. */
export type CreatorPayoutStatus = 'unavailable' | 'ineligible' | 'setup_required' | 'action_required' | 'under_review' | 'ready';

export interface CreatorPayoutEvidence {
  enabled: boolean;
  eligible: boolean;
  account: null | {
    ownershipVerified: boolean;
    sandbox: boolean;
    requirements: 'clear' | 'action_required' | 'under_review' | 'unknown';
    transfersActive: boolean;
    payoutsReady: boolean;
  };
}

/** The Stripe adapter must retrieve current account/capability evidence and
 * verify the account belongs to the authenticated creator in this sandbox.
 * Never use client-provided evidence or return KYC/bank details here. */
export function creatorPayoutStatus(evidence: CreatorPayoutEvidence): CreatorPayoutStatus {
  if (evidence.enabled !== true) return 'unavailable';
  if (evidence.eligible !== true) return 'ineligible';
  const account = evidence.account;
  if (account === null) return 'setup_required';
  if (account.ownershipVerified !== true || account.sandbox !== true) return 'unavailable';
  if (account.requirements === 'action_required') return 'action_required';
  if (account.requirements === 'under_review') return 'under_review';
  if (account.requirements !== 'clear') return 'unavailable';
  if (account.transfersActive !== true || account.payoutsReady !== true) return 'under_review';
  return 'ready';
}
