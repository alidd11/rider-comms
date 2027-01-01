# Backup and restore runbook

Production data lives in one PostgreSQL database (`DATABASE_URL`). This runbook
covers the encrypted nightly backup, how to prove a backup restores, and how to
recover production from one.

## What is in place

- `scripts/db-backup.sh` takes a `pg_dump` custom-format dump. If
  `BACKUP_VERIFY_DATABASE_URL` is set, it first restores the dump into that
  scratch database and sanity-checks it. It then encrypts the dump with
  [age](https://age-encryption.org) to a public key and writes a `.sha256`
  checksum. It refuses to write an unencrypted backup unless
  `BACKUP_ALLOW_UNENCRYPTED=1` is set, which is for local testing only.
- `scripts/db-restore-verify.sh` checks the checksum, decrypts with the
  private key, and restores into a newly created, empty scratch database
  using a single transaction, without `pg_restore --clean`. Missing or
  mismatched checksums fail closed; only the internal fresh plaintext
  verification path may skip the sidecar. The encrypted file must decrypt
  successfully before database writes. It refuses nonempty targets, including
  databases reached through alternate URL spellings. Use a dedicated isolated
  database, never a production connection. It then prints the latest applied
  migration and aggregate row counts for the core tables.
- **Railway `db-backup` cron service** (`ops/backup/`) runs daily at 02:41
  UTC inside the Railway project. It dumps the database over the private
  network, so nothing is exposed to the internet, and restores each dump into
  a throwaway Postgres inside the container to prove it is usable. It then
  encrypts the dump to the age public key, uploads it with its checksum to the
  `db-backups` bucket under `daily/`, and deletes uploads older than 30 days.
  The private key isn't stored anywhere in Railway or the repository; the
  owner keeps it. Logs show `backup_uploaded` and `backup_expired` events.
  **14 November 2026 incident:** older cron runs intermittently failed when
  `initdb` encountered a reused `/tmp/verify-pg` directory (confirmed on
  9, 11 and 13 November). The updated cron allocates a unique scratch
  cluster and unique staging directory per run and cleans up on every exit.
  Verify two consecutive successful scheduled invocations and both upload
  events; a green single run does not close this incident.
  This primary copy is independent of the Postgres volume and any snapshots,
  but sits with the same provider. The cron also supports an authorised
  offsite encrypted upload and byte-for-byte readback, reported as
  `backup_offsite_verified`. This does not prove independent decryption.
  The GitHub workflow below remains a separate configured backup path.
- `.github/workflows/backup.yml` runs the backup nightly at 03:17 UTC, and on
  demand from the Actions tab. It verifies each dump against a throwaway
  Postgres container, then keeps the encrypted file as a workflow artifact for
  30 days when it is configured and succeeds.
- `scripts/backup-drill.sh` runs on every CI build. It backs up the CI test
  database with a throwaway key, restores the encrypted file into a scratch
  database, and fails if any core table's row count differs. That proves the
  scripts still work. It doesn't replace the monthly drill with a real
  production backup and key.

## One-time setup

1. **Create the backup key pair** on a trusted machine, not in CI:
   ```sh
   age-keygen -o rider-comms-backup.agekey
   ```
   The command prints the public key (`age1…`). Store the private key file in
   a password manager or offline vault, with at least two people able to reach
   it. **Without this file no backup can be restored.**
2. **Add repository secrets** under Settings → Secrets and variables → Actions:
   - `BACKUP_AGE_RECIPIENT`: the `age1…` public key.
   - `PRODUCTION_DATABASE_URL`: an externally reachable connection string for
     the production database, with `sslmode=require`. A read-only role is
     enough for `pg_dump` and is recommended. On Railway the database is
     private by default; it gets an external host and port only after you
     add a TCP proxy to the Postgres service (Settings → Networking). That
     exposes the database to the internet, so use a strong password and
     the read-only role. The production service runs the plain `postgres:16-alpine`
     image, which has no TLS certificate, so `sslmode=require` will fail until
     TLS is configured on it; don't send the dump over an unencrypted
     connection.

   Until both secrets exist, the nightly **Database backup** workflow **fails
   visibly** rather than reporting success without an off-provider encrypted
   copy. This is intentional: a green backup status must mean an encrypted
   backup was actually created and uploaded. The Railway primary and configured encrypted offsite transfers
   remain separate. Do not disable the check to hide an unconfigured backup.
   If external PostgreSQL TLS is unavailable, do not add an unencrypted
   publicly exposed database proxy to make this workflow pass.
3. **Match the Postgres version.** If production runs a Postgres major version
   newer than 16, add a repository variable `POSTGRES_MAJOR` set to that
   version. `pg_dump` cannot dump a newer server.
4. **Provider snapshots.** Historical records described daily (7-day) and
   weekly (4-week) schedules. Verify the current volume, actual snapshot
   listing and recovery settings before relying on them. They sit with the
   same provider and do not replace independently recoverable encrypted
   copies.
5. Only after the backup path, credentials and access scope are authorised,
   validate one run and verify its encrypted artifact. Do not expose the
   database or dispatch a production backup solely to turn CI green.

## Targets

| | Target |
| --- | --- |
| Backup frequency | Daily, so up to 24 hours of data can be lost (RPO) |
| Backup retention | 30 days as GitHub artifacts. Keep longer copies only if the privacy policy says so. |
| Restore drill | Monthly, and after every Postgres major upgrade |
| Time to restore (RTO) | Under 1 hour for the current data size, measured in each drill |

Deleted accounts stay in backups until those backups expire. The privacy
policy must state the backup retention period (see `RETENTION.md`).

## Monthly restore drill

1. With owner authorisation and key custody confirmed, obtain the latest
   encrypted backup and its `.sha256` from the intended independent
   destination. For a separate primary-copy drill, use the `db-backups` bucket
   (Railway dashboard, or any S3 client with the bucket's credentials), or the
   latest `rider-comms-db-backup-*` artifact from the Database backup workflow.
2. Create an empty scratch database. A local Postgres of the same major
   version works.
3. Run:
   ```sh
   RESTORE_DATABASE_URL=postgres://.../scratch \
   BACKUP_AGE_IDENTITY=/path/to/rider-comms-backup.agekey \
     scripts/db-restore-verify.sh rider-comms-<stamp>.dump.age
   ```
4. Confirm the script prints `checksum ok`, `restore ok`, the expected latest
   migration, and plausible row counts. Record the date, the backup used, and
   how long it took.
5. Drop the scratch database afterwards. It holds real personal data.

## Recovering production

1. **Stop writes.** Scale the backend to zero, or put it in maintenance, so
   nothing writes to the database during the restore.
2. **Choose the backup.** Use the most recent artifact from before the
   incident, or a provider snapshot if one is newer and trustworthy.
3. **Restore into a new, empty database** rather than over the damaged one:
   ```sh
   RESTORE_DATABASE_URL=postgres://.../new-database \
   BACKUP_AGE_IDENTITY=/path/to/rider-comms-backup.agekey \
     scripts/db-restore-verify.sh rider-comms-<stamp>.dump.age
   ```
4. **Before starting the backend**, treat a backup as a historical snapshot.
   Reconcile deletion, revocation, session, device and epoch state with the
   independent non-rollback authority described below; do not activate private
   transport if its freshness cannot be established. Revoke restored login
   sessions that cannot be proven current before service traffic resumes.
   A session alive at the snapshot may have been signed out, revoked or
   replaced afterwards. The backup verification script is deliberately not
   a production session-revocation tool.
   Only then point the backend at the restored database by changing
   `DATABASE_URL` and start it. On startup the backend applies any migrations newer than the
   backup (see `ensureMigrated`) before accepting traffic, and runs its
   retention sweeps.
5. **Check health.** `/health` and `/ready` should respond, and a test account
   should be able to sign in.
6. **Record the incident**: what happened, the backup restored, the data loss
   window, and follow-ups. Keep the damaged database until the review is done,
   then delete it.
7. **Revoke sessions if needed.** If the incident involved compromised
   credentials, rotate `DATABASE_URL` credentials and the LiveKit and Google
   keys, and consider revoking all sessions:
   `DELETE FROM account_sessions;` forces every rider to sign in again.

## Local check of the tooling

With a local Postgres:

```sh
age-keygen -o /tmp/test.agekey           # prints the public key
DATABASE_URL=postgres://.../dev BACKUP_AGE_RECIPIENT=age1... scripts/db-backup.sh /tmp/backups
RESTORE_DATABASE_URL=postgres://.../scratch BACKUP_AGE_IDENTITY=/tmp/test.agekey \
  scripts/db-restore-verify.sh /tmp/backups/rider-comms-*.dump.age
```

## Current operational evidence (24 December 2026)

The Railway cron reported a scratch restore, primary upload, offsite byte
readback and success at 02:44 UTC. The separate GitHub Database backup run
[51565269262](https://github.com/alidd11/rider-comms/actions/runs/51565269262)
failed its configuration check; its independent monitor was skipped.
These are different checks. Do not infer that the independent read-only
monitor or an owner-key decrypt/restore succeeded. Close this gap only after
verifying destination independence, monitoring and an authorised isolated
restore. Do not transfer key material or perform a production restore as
part of routine monitoring.

## Security Phase 3B — independent backup recovery (historical draft)

Audit baseline: ff724cbfd2c6a6dbb804424304840f765632c556. GitHub off-provider backup failed on five consecutive observed dates (25–29 November 2026); run 46259850984 failed at configuration validation, before dump creation or artifact upload. Railway cron logs showed scratch restore success on 27, 28 and 29 November; this does not independently prove that the encrypted object exists or that the owner can decrypt it. Railway snapshot listing was unavailable in the connected integration. No live data or credentials were retrieved.

The restore guard now requires a fresh dedicated empty database and a matching single-file checksum, removes destructive clean mode, fully authenticates encrypted content before starting the restore, and runs the restore in a single transaction. The CI drill adds refusal checks for a nonempty target, absent or wrong checksum and wrong age key. Never run the drill on production. Temporary decrypted content is permission-restricted and removed on normal exit; a process kill or host failure can still leave temporary data, so use an isolated trusted ephemeral environment with encrypted storage and explicit cleanup.

### Independent backup architecture — historical design proposal

Prefer transfer of already encrypted, scratch-restore-verified dump and checksum objects from the private Railway backup path to an independent provider, without opening PostgreSQL to the internet or sharing the age private key. Verify integrity, expected filename, freshness, actual destination object existence, retention and independent recovery. A checksum detects corruption, not a malicious replacement of both object and checksum; authenticated encrypted restore with the owner's private key remains required.

Do not export a read/write Railway bucket credential into another provider merely to make CI green. Confirm whether a suitably scoped read-only credential or a restricted write-only destination is supported. If not, consider an approved outbound transfer from the existing cron with narrowly scoped destination credentials and independent retention; choose the destination and confirm costs, permissions, credential rotation and incident recovery first. The current failing GitHub workflow is intentionally left visible, not disabled or made green artificially. No production configuration changes or new infrastructure are authorised by this draft.

### Release gates

- Full exact-head CI including the disposable backup drill; inspect refusal-path evidence.
- Coordinate any future workflow changes with the current release owner and active overlapping PRs. Historical PR #572 is not a current coordination instruction.
- Confirm independent encrypted object transfer and freshness without exposing the database or copying a broadly privileged source credential.
- Perform an owner-authorised independent decrypt/restore drill on isolated infrastructure; record measured RPO/RTO and privacy-safe counts only.
- Confirm recovery key custody, retention/deletion obligations and incident response. No production restoration, changes, charges or key generation in this increment.

## Phase 3B — second increment: verified object transfer (historical implementation record)

Exact head 6dc7555 passed full Main CI, including the disposable backup-and-restore drill, native bundles, all visual shards, isolated passive staging and overlap checks. The cron now uses `scripts/backup-transfer.sh` for its normal Railway upload. It validates the expected timestamped age filename, native age header, exact SHA-256 sidecar and freshness (at most 26 hours old, up to five minutes future clock skew), requires an HTTPS endpoint, uploads the pair and downloads both objects for byte-for-byte verification before reporting success. The existing same-provider retention remains separate. Readback checks are not a decrypt/restore drill or cryptographic proof of the source identity.

An optional independent outbound transfer uses the same helper after primary upload and retention. It is **disabled by default**; no provider or credentials are selected or created by this PR. Only enable after owner approval of a separate provider/account, permissions, residency, cost and retention. Configure the following variables on the backup cron only, never on the rider-facing backend:

- `OFFSITE_BACKUP_ENABLED=1`
- `OFFSITE_BACKUP_ENDPOINT` (HTTPS S3-compatible endpoint, no path or embedded credentials)
- `OFFSITE_BACKUP_BUCKET`
- `OFFSITE_BACKUP_ACCESS_KEY_ID`, `OFFSITE_BACKUP_SECRET_ACCESS_KEY` (dedicated scoped credentials for PutObject and GetObject of daily/*; no delete/list permissions required by this helper)
- `OFFSITE_BACKUP_REGION`

Use independently controlled storage with private access, lifecycle expiry consistent with the 30-day retention policy, and preferably restricted overwrite/delete permissions or versioning subject to retention/privacy review. The helper never deletes offsite objects. Explicit independent credentials replace the source credentials for the offsite command; the same endpoint or source access key is rejected. This does not establish provider independence by itself. A failed offsite transfer fails the cron after preserving the verified primary backup. An offsite success event is emitted only after both destination objects match the local pair. No offsite credentials, resources, or network calls were made during development; CI exercises a mock S3 CLI with synthetic data, including corrupt readback, invalid checksum and stale timestamp refusal.

Keep the GitHub off-provider backup workflow failure visible until a replacement independent destination and independent freshness monitor are actually proven. A separate read-only monitoring identity or independently controlled provider audit mechanism must verify age of completed objects; a cron log alone cannot detect missed runs or provider-wide loss. Independently decrypt and restore an approved actual backup with the owner's offline key before closing the P1 finding. No live transfer or provider selection approved yet.

## Phase 3B — third increment: independent freshness monitoring (historical implementation record)

Exact head 15f69bf passed CI and isolated security staging; the repository-wide overlap job was cancelled by concurrent PR activity and its single-job retry passed. The new Python monitor uses a separate read-only S3 identity, no database URL or age private key, and only ListBucket/GetObject. It requires a complete listing, selects the newest timestamped pair (never silently falls back to an older complete pair), rejects missing, stale, future-dated or incomplete pairs, checks object modification times and sizes, downloads both encrypted objects to temporary storage, and verifies the age header and exact SHA-256 sidecar. It emits only aggregate age, bytes and UTC timestamp. It fails closed above the current 1 GiB ciphertext limit or 512-byte sidecar limit; reassess those bounds before launch against actual backup sizes and runner resources. Network calls time out, and raw provider errors are not printed. It does not prove the private key can decrypt the object, source identity, or provider independence.

The existing scheduled/manual Database backup workflow gains an independent monitor job, disabled until the owner explicitly configures `OFFSITE_BACKUP_MONITOR_ENABLED=1` in GitHub repository variables. Set `OFFSITE_MONITOR_ENDPOINT`, `OFFSITE_MONITOR_BUCKET`, `OFFSITE_MONITOR_REGION` as variables and separately scoped `OFFSITE_MONITOR_ACCESS_KEY_ID`, `OFFSITE_MONITOR_SECRET_ACCESS_KEY` as secrets. Restrict list access to daily/ and read access to daily/*; no upload or deletion permissions. Never reuse Railway bucket credentials or the offsite publisher identity. Keep the existing legacy backup job failing visibly until the independent transfer, monitoring, alert ownership and actual decrypt/restore have been verified and replacement approved. GitHub scheduled runs can be delayed; this is a point-in-time freshness check, not a guarantee of a 24-hour RPO. Configure an independently delivered missed-run/failure alert and check its delivery before release.

Synthetic tests are called from the existing disposable CI drill and exercise valid, missing, stale, future, incomplete, corrupt, size-mismatched and incomplete-listing cases, without a provider or credentials. No production secret, variable, storage or workflow dispatch has been changed. The new code requires exact-head CI; real-provider integration and recovery remain unverified.

### Private identity and MLS non-reuse registries (staged)

Migrations 0123 and 0124 introduce minimal irreversible digest registries.
Include both `private_mls_group_ids` and `issued_v2_rider_id_digests` in a
complete encrypted backup. The disposable CI drill compares the exact sorted
digest sets without logging their values. A successful historical restore is
**not** evidence that its identity, revocation, or epoch state is current.
Before live restoration or private transport activation, reconcile monotonically
retained deletion/revocation/non-reuse records against a separately authenticated
non-rollback authority. If that authority cannot prove freshness, keep private
transport and pending native erasure locked. Never clear or replace a registry
to make an older backup usable. Do not rely on an old dump to authorise new
devices, old group epochs or an account-deletion receipt.

### One-use private challenges (staged)

New logical dumps exclude data (not schema) for all nine explicit private
device/MLS challenge tables listed in
`scripts/private-challenge-backup-policy.sh`. A snapshot can retain proofs that
were later consumed; restoring these short-lived rows can resurrect a nonce
within its acceptance window. Clients must obtain a fresh challenge after
recovery. Accepted transition records, signed ACKs and non-reuse digests
remain backed up; do not broaden the exclusion to arbitrary MLS data or
remove their identifiers. The drill checks that no table in the exclusion
list is the target of an inbound foreign key, restores a real synthetic
fixture with all nine populated, and proves durable metadata unchanged.

Older archives can still be checked in isolated scratch when the challenge
tables are absent (pre-migration), or present and empty. A legacy archive
containing any challenge row fails verification, even when the row is now
expired. Discard the isolated restored database immediately on that failure.
Do not modify historical backup objects or import the refused scratch
database into service. Older snapshots with these rows require an explicitly
reviewed, isolated recovery procedure before they may be used. The existing
30-day archive retention schedule is unchanged; provider volume snapshots
are not filtered by these logical dump scripts and remain subject to the
same pre-service reconciliation requirement.

Excluding nonce data does not turn a historical snapshot into current
authority: candidate plans, accepted transitions, identity/epoch ledgers,
sponsorship ceremony state, login sessions, passkey and Apple sign-in
state can also differ from current production. Those rows are not silently
discarded by this narrowly scoped change. Reconcile or invalidate staged
authorisations and revoke stale account/staff sessions before opening
service traffic, under an independently reviewed recovery plan. Do not
restore service merely because the scratch integrity check succeeded.
