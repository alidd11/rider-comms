# Staff MFA encrypted-secret rollout

Scope: staff TOTP enrollment and recovery only. Rider authentication, Apple sign-in, passkey enrollment policy, existing rider access and public release are independent. Do not use this work to activate another feature.

## Compatibility and safety

- New secret writes require one canonical 32-byte AES-256-GCM key; malformed or absent configuration fails closed. Already-enabled plaintext records remain readable temporarily and are upgraded only after successful verification. Existing encrypted records must stay readable with their matching key. A separate optional previous key supports a controlled rotation; never replace an unknown existing key.
- The operator tool is opt-in, never a startup migration. Inventory is aggregate format counts only. Check validates all records and takes a bounded table lock but makes no writes. Apply verifies every ciphertext, updates only the secret column in one transaction, then confirms actual stored values. Refuse unknown format, invalid seed, wrong key, mismatched readback, excessive inventory or lock failures. The recovery-code counts and other enrollment state are preserved.
- A failed staff sign-in revokes its provisional password session. Existing passkey control flow and role checks remain. The branded Staff Hub must display a specific unavailable-service error rather than imply an incorrect code or internet outage; deploy its compatible error handling separately before enabling the backend change.

## Operator gates (not an instruction to execute in production)

1. Owner approves inventory-only access, and an authorised operator uses a scoped private database connection. Run the `--inventory` mode; retain only aggregate enabled/pending and plaintext/encrypted/unknown counts. No credentials, seeds, ciphertext, rider IDs or database URLs belong in the report. If unknown rows exist, stop. Recover matching key material before touching encrypted records.
2. Confirm independently recoverable encrypted backups, retention and recovery key custody. A successful upload/readback or scratch restore alone does not establish owner-key recovery from the independent destination.
3. Owner confirms a secure key custody location and agrees the maintenance window and rollback. If inventory proves only plaintext rows exist, generate a new key in approved secret management, retain a protected recovery copy, and configure Railway through its secure interface. Never paste the key into chat, logs, repository files, build artifacts or command arguments. Provisioning, deploying and applying the migration require separate approval. Do not expose PostgreSQL publicly to obtain an inventory.
4. With the correct key and compatible Staff Hub in place, deploy the backend candidate and verify exact commit, readiness, staff login and existing account access. Run key-aware `--check` only in the approved window; stop if any ciphertext cannot be authenticated. No process should downgrade encryption or remove the key during rollback.
5. After separate authorisation, use `--apply --confirm-staff-mfa-migration`, then repeat `--check` and `--inventory`. Require zero remaining legacy/previous-key rows, zero unknown formats and preserved enrollment counts. Use synthetic staff enrollment/recovery and failed-login cleanup checks; verify role authorization and health.
6. Keep appropriate keys for older encrypted backups through the retention window. Old plaintext backup copies may remain until expiry. Rotation is a separate rollout: verify dual-key compatibility, quiesce writes, migrate transactionally, confirm new-key-only recovery, and retain the old key for authorized historic recovery. Do not roll back to single-key-only code while ciphertext is mixed.

## Isolated evidence required before review

Run backend and UI regressions using disposable PostgreSQL and synthetic keys only. Check missing/malformed key refusal, authenticated encryption, legacy verification and migration, previous-key rotation, idempotence, rollback, connection loss and interruption after a first update; verify no enrollment metadata is lost. Exercise staff passkey flows, failure-session revocation, recovery codes, account security UI and role-protected support actions. A test passing on disposable data never authorises production inventory, key creation, migration or release.
