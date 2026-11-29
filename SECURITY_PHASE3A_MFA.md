# Security Phase 3A — Staff MFA encryption (draft)

Baseline: ff724cbfd2c6a6dbb804424304840f765632c556. Production audit on 29 November 2026 confirmed that STAFF_MFA_ENCRYPTION_KEY is absent. Existing code permits plaintext TOTP secret storage. The number of affected enrolments is unknown; no live records have been read.

## First increment

- Require a canonical base64-encoded 32-byte AES-256-GCM key for new secret writes; refuse malformed and absent keys.
- Preserve legacy plaintext reads for already-enabled staff to avoid a lockout during rollout. On successful TOTP/recovery-code verification, upgrade the legacy secret inside the existing row-locked transaction when the key is configured. Confirmation of a legacy pending enrolment requires encryption.
- Keep the existing v1 ciphertext format so existing encrypted enrolments remain readable with their original key. Do not rotate that key blindly.
- Unit and synthetic PostgreSQL HTTP regressions cover key validity, authenticated ciphertext, no plaintext enrolment writes, and successful proof-gated upgrade with recovery replay protection.

## Explicit remaining gates (not release approval)

1. Complete a bulk migration design/tool that includes inactive staff and pending enrolments; use a transaction, bounded locking, ciphertext verification, count-only results, and idempotency. Verify interruption and rollback on disposable PostgreSQL; do not use production as a test target. Lazy migration alone does not close this finding.
2. Provide a controlled configuration-error response and Staff Hub user experience for unavailable encryption, coordinating overlapping routes/UI files.
3. Confirm test coverage across other enrolment callers, and run full exact-head CI and isolated security checks. GitHub connector changes cannot substitute for a local checkout and full tests.
4. Prepare the owner-approved release order: inventory formats by counts only; provision a secure random 32-byte key through Railway's secret management, retain a protected recovery copy outside the database and repository, and confirm the key matches any existing ciphertext. Deploy compatible code only after configuration and rollback readiness. Never print a key, TOTP seed, recovery code, or database credential.
5. Complete bulk migration, verify zero plaintext records by counts, test authorised synthetic staff and recovery, verify production health without accessing genuine staff secrets, and record the outcome. Older backups can still contain legacy plaintext until their retention expires; document this residual exposure.
6. Plan key rotation/versioning and recovery drills separately. Do not remove legacy-read support until migration and rollback gates are satisfied.

No production changes, secret creation, migration execution, deployment or merge are authorised by this draft. Preserve separate agents' branches, PWA/native parity, and the zero-new-paid-infrastructure constraint.

## Second increment — operator bulk migration

The explicit operator tool `backend/scripts/staff-mfa-migration.ts` is not invoked at startup. It requires the canonical configured key and validates all records (including existing ciphertext) before writes. It locks the staff MFA table against concurrent writes for the transaction, limits lock waits to three seconds and caps the inventory at 5,000 rows; each SQL statement has a 15-second timeout. Both modes briefly lock writes, so schedule an approved maintenance window even for preflight. It never prints rows, seed values, identifiers or database errors. Check mode is read-only with respect to enrolments; apply mode updates only the secret column in one transaction. The counts describe the transaction snapshot, not historical backups. No key or migration has been applied to production.

Run on disposable PostgreSQL first, from repository root with dependencies installed and the database/key provided securely in the environment:

- `node --experimental-strip-types backend/scripts/staff-mfa-migration.ts --check`
- `node --experimental-strip-types backend/scripts/staff-mfa-migration.ts --apply --confirm-staff-mfa-migration`

Use the same key as the deployed backend. Do not pass credentials on the command line. If preflight fails, stop; do not replace the key or reset staff accounts to force a pass. After an approved apply, repeat check and expect zero remaining legacy rows; keep the original key available through rollback and recovery. A rollback of the software must never restore plaintext secrets. Tests use a temporary PostgreSQL table to verify no-write preflight, metadata preservation, idempotency, wrong-key rejection, and rollback after a deliberately failed second write. These tests are awaiting exact-head CI; no local PostgreSQL verification has been completed.

## Third increment — controlled failure handling

Enrollment and confirmation require an available valid key; encrypted-record verification failures return a non-sensitive HTTP 503 `mfa_encryption_unavailable` through the existing RequestError handler. Legacy active plaintext verification continues during the transition. Staff login revokes the provisional bearer session if staff-role or MFA verification throws; failure does not return a token or consume a recovery code when decryption fails. PostgreSQL HTTP regressions cover missing configuration, unchanged pending records, retry after restoring the key, wrong-key login failure, unchanged session counts and recovery-code preservation. No production configuration touched. The Staff Hub custom explanatory error message is deferred because docs/admin.js and backend/src/routes/admin.ts overlap active PR #652; the current UI falls back to its generic error state. Coordinate the UI follow-up before editing those files.

## Key custody and rotation release gate

Use one securely generated canonical base64 32-byte key, stored in Railway secret management and independently recoverable from an approved vault. Never put it in source, logs, PRs, shell arguments, screenshots or GitHub artifacts. Validate existing ciphertext against that key before rollout; if the inventory has encrypted records with an unknown key, stop and recover the original key rather than replace it. Keep the original key available for restoring older encrypted backups. A future key rotation must support dual-key reads and versioned writes, verify all records, include a tested rollback and account for backup retention. The fourth increment implements a bounded dual-key rotation mechanism without changing the v1 envelope. No rotation has been executed. Production encryption configuration, controlled bulk apply, count-only verification, synthetic recovery testing and owner approval are still required.

## CI correction — authentication fixture isolation

Exact head 09d36de passed isolated security staging, visual shards, native bundles and PR overlap checks. Main CI coverage failed in the subsequent staffPwaLogin.test.ts suite: expected 403, received 429. The additional MFA login scenarios share the durable IP rate-limit budget on the local test database. The MFA test fixture now models a distinct documentation-range IPv6 client per test via its own trusted-proxy test server and X-Real-IP header. Requests within one scenario share the same address and still pass through the real durable rate limiter, including per-account and per-rider checks. Production trusted-proxy configuration, rate-limit policies, and existing login assertions are unchanged. No rate-limit rows are deleted or ignored. New exact-head CI must confirm the correction; no local full-suite run available.

## Fourth increment — cryptographic hardening and controlled rotation

Exact head 0688092 passed Main CI (including native bundles and visual shards), isolated staging and PR overlap. The v1 envelope now rejects extra fields, noncanonical base64, non-12-byte IVs and truncated GCM tags; it explicitly requires 16-byte authentication tags on encryption and decryption. New ciphertext remains compatible with earlier v1 readers using the matching key. One optional `STAFF_MFA_PREVIOUS_ENCRYPTION_KEY` supports authenticated reads during a controlled rotation; malformed, duplicate or empty configured previous keys fail closed. Writes always use the current key. Successful verification lazily upgrades previous-key records. The bulk tool separately counts plaintext and previous-key records, re-encrypts both transactionally, and checks roundtrips under the current key. Unit and temporary PostgreSQL tests cover tag validation, dual-key reads, new-key-only writes, preflight, migration and removal of the previous key.

Future rotation order (not part of first production key provisioning): deploy this compatible code everywhere with the existing current key and no previous key. During an approved maintenance window, stop old replicas from serving MFA writes; securely configure the new current key and original previous key together. Preflight, apply, verify count-only results and repeat check with a separate process that has only the new key; do not retire previous-key access until the new-key-only check succeeds and all replicas are confirmed current. Remove the previous runtime key, keep the old key securely available for older backups, and verify synthetic login/recovery. Rollback requires dual-key-aware code and both keys until a reverse migration is explicitly completed. Do not roll back to single-key-only code with mixed ciphertext. If a key is suspected compromised, rotate and assess whether affected TOTP enrolments need replacement; encryption-key rotation cannot undo earlier seed exposure. No actual key has been generated or configured. Local full-suite execution unavailable; exact-head CI pending.
