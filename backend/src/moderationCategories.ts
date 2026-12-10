/** DSA Transparency Database categories (STATEMENT_CATEGORY_*) and their labels. */
export const DSA_CATEGORIES = {
  CYBER_VIOLENCE: 'Cyber violence',
  SCAMS_AND_FRAUD: 'Scams and/or fraud',
  RISK_FOR_PUBLIC_SECURITY: 'Risk for public security',
  OTHER_VIOLATION_TC: 'Other violation of the terms and conditions',
} as const;
export type DsaCategory = keyof typeof DSA_CATEGORIES;

/**
 * How a rider's report reason maps to a DSA category. Riders choose from five
 * reasons; this is the closest DSA category for each. Sexual content and spam
 * break our terms rather than naming an illegal-content category, and "unsafe
 * behaviour" is dangerous conduct on the road, so those are reported as terms
 * violations unless a reviewer finds otherwise.
 */
export const REASON_CATEGORY: Record<string, DsaCategory> = {
  harassment: 'CYBER_VIOLENCE',
  unsafe: 'OTHER_VIOLATION_TC',
  spam: 'OTHER_VIOLATION_TC',
  sexual: 'OTHER_VIOLATION_TC',
  other: 'OTHER_VIOLATION_TC',
};
