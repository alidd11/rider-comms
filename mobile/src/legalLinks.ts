// BTS Labs hosts the same dated Rider Comms policies. Keep the existing
// support route until its web account-help/deletion paths have a replacement.
const POLICY_SITE = 'https://btslabs.co.uk';
const LEGACY_SUPPORT_URL = 'https://alidd11.github.io/rider-comms/support.html';

export const LEGAL_LINKS = {
  terms: `${POLICY_SITE}/terms/`,
  guidelines: `${POLICY_SITE}/guidelines/`,
  privacy: `${POLICY_SITE}/privacy/`,
  support: LEGACY_SUPPORT_URL,
} as const;
