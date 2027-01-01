# Private security retention — proposed notice review (not published)

This draft is not the public privacy policy and is not included in the legal
page generator. The current public policy must continue to describe the actual
live service. A release must not claim end-to-end encryption until the complete
signed-device implementation and its recovery, reporting and notification flows
are verified. The private chat and voice delivery policy, including any
separate invite-only Social. scope, must be reviewed independently.

## Proposed factual customer wording for review before activating the safeguards

**Security identifiers and device records.** We retain a limited record of
public device keys and whether they have been revoked to protect your account
and prevent a removed device from joining a protected conversation again. These
records are removed when your account is deleted. Short-lived security checks
expire within one or two minutes, and are not included in new database backups.
Other temporary security metadata is valid only for the time needed to
complete or recover a protected group membership change, normally no more than
15 minutes; expired records are removed by regular clean-up checks.

**Preventing identifier reuse.** When we issue a new random account identifier
or register a protected group identifier, we retain a one-way cryptographic
fingerprint indefinitely. This is a limited safeguard against reusing an old
identifier after deletion or restoring an old group. The records do not contain
an email address, profile, the original identifier, message or location data,
or an activity history. A fingerprint is not the same as a live account record;
we do not describe it as anonymous. Account deletion removes the associated
account and group records where applicable, while these fingerprints are
retained to prevent the identifiers being reused. Our other retention
exceptions, including safety evidence and backups, continue to apply as set out
in this notice.

## Required sign-off and publication gate

- Data owner: confirm purpose, documented lawful basis, proportionality of
  indefinite digest retention, access restrictions, subject-rights handling,
  and whether ongoing necessity reviews are appropriate. The draft is factual
  engineering wording, not a legal determination.
- Backend: verify schema, expiry enforcement, account/scope deletion, backup
  exclusions, restore refusal and authoritative freshness reconciliation on
  the exact deployment candidate. Hash-only storage must not be joined to
  additional identifying or activity data.
- Native/private transport: verify actual ciphertext and metadata, device key
  custody, encrypted history and trusted-device recovery, participant revocation,
  notifications, user-consented reports, and public vs private voice differences.
  Update the actual processor/data categories and store disclosures to match
  the proven implementation; TLS or a host fixture alone is not E2EE proof.
- Website/Staff: publish only the verified wording in the branded live site and
  consistent Staff Hub retention description after approval. No retired web app
  or old origin. Check actual publication, not just generated repository HTML.
- Apple: verify final signed archive privacy manifests, App Store privacy label,
  encryption/export classification and exact reviewer notes before submission.
  No submission or public publication is authorised by this draft.

Sources: `RETENTION.md`, `BACKUP_RESTORE.md`,
`backend/PRIVATE_ACCOUNT_ID_NONREUSE.md`, `backend/PRIVATE_MLS_GROUP_LEDGER.md`,
`backend/PRIVATE_MLS_PROMOTION_AND_RECEIPTS.md`, `backend/src/retentionPolicy.ts`,
`backend/src/riderIdSchema.ts`, `scripts/private-challenge-backup-policy.sh`.
