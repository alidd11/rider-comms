#!/usr/bin/env bash
# End-to-end drill of the backup tooling against a disposable database, as run
# in CI: generate a throwaway age key, back up $DATABASE_URL with
# scripts/db-backup.sh (including its pre-encryption verify restore), restore
# the encrypted file with scripts/db-restore-verify.sh, and check the restored
# row counts match the source. Proves the scripts work without touching
# production or its key. See BACKUP_RESTORE.md.
#
#   DATABASE_URL=postgres://user:pass@host:5432/test_db scripts/backup-drill.sh
#
# Creates and drops two scratch databases next to DATABASE_URL, so the role
# needs CREATEDB. Never point this at production.
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL must point at a disposable database}"
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
work="$(mktemp -d "${TMPDIR:-/tmp}/rider-comms-drill.XXXXXX")"
server="${DATABASE_URL%/*}"
verify_db="rider_comms_drill_verify"
restore_db="rider_comms_drill_restore"
reject_db="rider_comms_drill_reject"
fixture_db="rider_comms_drill_fixture"

psql_admin() { psql "$DATABASE_URL" --no-psqlrc --quiet --command "$1"; }
cleanup() {
  psql_admin "DROP DATABASE IF EXISTS $verify_db" || true
  psql_admin "DROP DATABASE IF EXISTS $restore_db" || true
  psql_admin "DROP DATABASE IF EXISTS $reject_db" || true
  psql_admin "DROP DATABASE IF EXISTS $fixture_db" || true
  rm -rf "$work"
}
trap cleanup EXIT

for db in "$verify_db" "$restore_db" "$reject_db"; do
  psql_admin "DROP DATABASE IF EXISTS $db"
  psql_admin "CREATE DATABASE $db"
done

age-keygen --output "$work/drill.agekey" 2>/dev/null
recipient="$(age-keygen -y "$work/drill.agekey")"

backup="$(BACKUP_AGE_RECIPIENT="$recipient" BACKUP_VERIFY_DATABASE_URL="$server/$verify_db" \
  "$script_dir/db-backup.sh" "$work/out")"
RESTORE_DATABASE_URL="$server/$restore_db" BACKUP_AGE_IDENTITY="$work/drill.agekey" \
  "$script_dir/db-restore-verify.sh" "$backup"

count() { psql "$1" --no-psqlrc --set=ON_ERROR_STOP=1 --tuples-only --no-align --quiet --command "SELECT count(*) FROM $2"; }
for table in schema_migrations users rider_profiles friendships direct_messages safety_reports rides hazard_reports; do
  source_rows="$(count "$DATABASE_URL" "$table")"
  restored_rows="$(count "$server/$restore_db" "$table")"
  if [[ "$source_rows" != "$restored_rows" ]]; then
    echo "$table: source has $source_rows rows but the restore has $restored_rows" >&2
    exit 1
  fi
done
# Non-reuse digests outlive deleted records. A row count alone would allow
# a corrupted/replaced registry to pass. Compare deterministic digests without
# emitting identifier hashes to CI logs; the fixture DB is disposable.
for table in private_mls_group_ids issued_v2_rider_id_digests; do
  source_hash="$(psql "$DATABASE_URL" --no-psqlrc --set=ON_ERROR_STOP=1 --tuples-only --no-align --quiet --command "SELECT encode(digest,'hex') FROM $table ORDER BY digest" | sha256sum)"
  restored_hash="$(psql "$server/$restore_db" --no-psqlrc --set=ON_ERROR_STOP=1 --tuples-only --no-align --quiet --command "SELECT encode(digest,'hex') FROM $table ORDER BY digest" | sha256sum)"
  if [[ "$source_hash" != "$restored_hash" ]]; then
    echo "$table: non-reuse registry did not survive restore" >&2
    exit 1
  fi
done
# Test refusal paths against a fresh disposable database, using a copy of the
# encrypted synthetic fixture. Never alter the good backup or its sidecar.
reject_restore() {
  local target="$1" input="$2" identity="$3" expected="$4"
  if RESTORE_DATABASE_URL="$target" BACKUP_AGE_IDENTITY="$identity" BACKUP_SKIP_CHECKSUM=0 \
    "$script_dir/db-restore-verify.sh" "$input" > "$work/reject.log" 2>&1; then
    echo "restore unexpectedly accepted: $expected" >&2
    exit 1
  fi
  if ! grep -Fq -- "$expected" "$work/reject.log"; then
    echo "restore did not report expected failure: $expected" >&2
    exit 1
  fi
}
reject_restore "$server/$restore_db" "$backup" "$work/drill.agekey" "restore target is not empty"
mkdir "$work/reject"
bad="$work/reject/$(basename "$backup")"
cp "$backup" "$bad"
reject_restore "$server/$reject_db" "$bad" "$work/drill.agekey" "missing backup checksum"
printf '%064d  %s\n' 0 "$(basename "$bad")" > "$bad.sha256"
reject_restore "$server/$reject_db" "$bad" "$work/drill.agekey" "backup checksum mismatch"
cp "$backup.sha256" "$bad.sha256"
age-keygen --output "$work/wrong.agekey" 2>/dev/null
if RESTORE_DATABASE_URL="$server/$reject_db" BACKUP_AGE_IDENTITY="$work/wrong.agekey" \
  "$script_dir/db-restore-verify.sh" "$bad" > "$work/reject.log" 2>&1; then
  echo "restore unexpectedly accepted a wrong decryption key" >&2
  exit 1
fi
[[ "$(psql "$server/$reject_db" --no-psqlrc --tuples-only --no-align --quiet --command "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public'")" == "0" ]]
# Exercise the actual upload/readback helper with a disposable mock S3 CLI.
# No real provider, network, credentials or personal data is involved.
mkdir "$work/mock-bin" "$work/mock-s3"
cat > "$work/mock-bin/aws" <<'MOCK_AWS'
#!/usr/bin/env bash
set -euo pipefail
[[ "$1" == --endpoint-url && "$3" == s3 && "$4" == cp && "$5" == --only-show-errors ]]
src="$6"; dst="$7"
if [[ "$dst" == s3://* ]]; then
  cp -- "$src" "$MOCK_S3_DIR/${dst##*/}"
elif [[ "$src" == s3://* ]]; then
  cp -- "$MOCK_S3_DIR/${src##*/}" "$dst"
  if [[ "${MOCK_S3_CORRUPT:-0}" == 1 && "$src" == *.age ]]; then
    printf 'corrupt' >> "$dst"
  fi
else
  exit 1
fi
MOCK_AWS
chmod +x "$work/mock-bin/aws"
transfer() {
  PATH="$work/mock-bin:$PATH" MOCK_S3_DIR="$work/mock-s3" \
    TRANSFER_ENDPOINT="https://backup.example.invalid" TRANSFER_BUCKET="synthetic-backup" \
    AWS_ACCESS_KEY_ID="synthetic" AWS_SECRET_ACCESS_KEY="synthetic" AWS_DEFAULT_REGION="auto" \
    "$script_dir/backup-transfer.sh" "$1"
}
transfer "$backup"
if MOCK_S3_CORRUPT=1 transfer "$backup" > "$work/transfer-reject.log" 2>&1; then
  echo "backup transfer accepted corrupt destination readback" >&2; exit 1
fi
grep -Fq "backup destination readback mismatch" "$work/transfer-reject.log"
printf '%064d  %s\n' 0 "$(basename "$bad")" > "$bad.sha256"
if transfer "$bad" > "$work/transfer-reject.log" 2>&1; then
  echo "backup transfer accepted mismatched checksum" >&2; exit 1
fi
grep -Fq "backup checksum mismatch" "$work/transfer-reject.log"
stale="$work/reject/rider-comms-20000101T000000Z.dump.age"
cp "$backup" "$stale"
(cd "$(dirname "$stale")" && sha256sum "$(basename "$stale")" > "$(basename "$stale").sha256")
if transfer "$stale" > "$work/transfer-reject.log" 2>&1; then
  echo "backup transfer accepted stale backup" >&2; exit 1
fi
grep -Fq "backup timestamp is stale" "$work/transfer-reject.log"
# Seed every protected challenge table on an isolated clone, never on the
# original test database. Exercise real dump/restore and the legacy refusal.
source "$script_dir/private-challenge-backup-policy.sh"
psql_admin "DROP DATABASE IF EXISTS $fixture_db"
psql_admin "CREATE DATABASE $fixture_db TEMPLATE $restore_db"
psql "$server/$fixture_db" --no-psqlrc --set=ON_ERROR_STOP=1 --quiet --single-transaction --file "$script_dir/backup-private-challenge-fixture.sql"
psql_admin "DROP DATABASE $verify_db"
psql_admin "CREATE DATABASE $verify_db"
fixture_backup="$(DATABASE_URL="$server/$fixture_db" BACKUP_AGE_RECIPIENT="$recipient" BACKUP_VERIFY_DATABASE_URL="$server/$verify_db" \
  "$script_dir/db-backup.sh" "$work/private-fixture")"
for entry in "${private_challenge_tables[@]}"; do
  table="${entry#*:}"
  [[ "$(count "$server/$fixture_db" "$table")" -gt 0 ]]
  [[ "$(count "$server/$verify_db" "$table")" == 0 ]]
done
# No challenge table is permitted to become the referenced side of a FK:
# excluding its data would then lose durable relationships. New schema must
# explicitly revisit the backup policy if it introduces that dependency.
table_names="$(printf "'public.%s'," "${private_challenge_tables[@]#*:}")"
table_names="${table_names%,}"
# Catch newly introduced one-use challenge tables not yet reviewed by this
# explicit policy. Deliberately do not auto-exclude future tables by pattern.
[[ "$(psql "$server/$fixture_db" --no-psqlrc --set=ON_ERROR_STOP=1 --tuples-only --no-align --quiet --command "SELECT count(*) FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'private%challenges' AND (schemaname||'.'||tablename) NOT IN ($table_names)")" == 0 ]]
[[ "$(psql "$server/$fixture_db" --no-psqlrc --set=ON_ERROR_STOP=1 --tuples-only --no-align --quiet --command "SELECT count(*) FROM pg_constraint WHERE contype='f' AND confrelid IN (SELECT to_regclass(t) FROM unnest(ARRAY[$table_names]) AS t)")" == 0 ]]
for table in private_key_package_digests private_mls_group_ids issued_v2_rider_id_digests private_mls_accepted_transitions private_mls_accepted_rosters private_mls_accepted_acks private_mls_accepted_recipients; do
  source_hash="$(psql "$server/$fixture_db" --no-psqlrc --set=ON_ERROR_STOP=1 --tuples-only --no-align --quiet --command "SELECT to_jsonb(t)::text FROM $table AS t ORDER BY 1" | sha256sum)"
  restored_hash="$(psql "$server/$verify_db" --no-psqlrc --set=ON_ERROR_STOP=1 --tuples-only --no-align --quiet --command "SELECT to_jsonb(t)::text FROM $table AS t ORDER BY 1" | sha256sum)"
  [[ "$source_hash" == "$restored_hash" ]]
done
# A raw old-style archive including this historical state is rejected; its
# isolated restored target is not usable. Also authenticate and verify the
# actual encrypted fixture to catch divergence from pre-encryption restore.
RESTORE_DATABASE_URL="$server/$reject_db" BACKUP_AGE_IDENTITY="$work/drill.agekey" \
  "$script_dir/db-restore-verify.sh" "$fixture_backup"
psql_admin "DROP DATABASE $reject_db"
psql_admin "CREATE DATABASE $reject_db"
pg_dump --format=custom --no-owner --no-privileges --file "$work/legacy.dump" "$server/$fixture_db"
(cd "$work"; sha256sum legacy.dump > legacy.dump.sha256)
reject_restore "$server/$reject_db" "$work/legacy.dump" "$work/drill.agekey" "transient private challenge data restored"
! grep -Fq "restore ok" "$work/reject.log"
echo "private challenge backup fixture: all nine challenge tables emptied; durable digests/accepted proofs unchanged; legacy replay rejected"
python3 "$script_dir/test-backup-monitor.py"
echo "backup drill ok: encrypted backup restored with matching row counts, unsafe restores refused, and transfer readback verified"
