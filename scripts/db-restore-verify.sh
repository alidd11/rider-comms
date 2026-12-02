#!/usr/bin/env bash
# Restores a backup made by scripts/db-backup.sh into a scratch database and
# checks that it is usable. Run this regularly: a backup that has never been
# restored is not a tested backup.
#
#   RESTORE_DATABASE_URL=postgres://.../scratch BACKUP_AGE_IDENTITY=~/keys/backup.agekey \
#     scripts/db-restore-verify.sh backups/rider-comms-<stamp>.dump.age
#
# RESTORE_DATABASE_URL must name a newly created, isolated empty database.
# Never point it at production. See BACKUP_RESTORE.md.
set -euo pipefail

backup="${1:?usage: db-restore-verify.sh <backup file>}"
: "${RESTORE_DATABASE_URL:?RESTORE_DATABASE_URL must point at a scratch database}"
if [[ -n "${DATABASE_URL:-}" && "$RESTORE_DATABASE_URL" == "$DATABASE_URL" ]]; then
  echo "RESTORE_DATABASE_URL is the same as DATABASE_URL; refusing to overwrite it" >&2
  exit 1
fi

# External backups must carry an exact, matching checksum sidecar. A fresh
# plaintext dump created by db-backup.sh may opt out for its internal restore.
if [[ "${BACKUP_SKIP_CHECKSUM:-}" == "1" && "$backup" != *.age ]]; then
  : 
elif [[ -f "$backup.sha256" ]]; then
  name="$(basename "$backup")"
  mapfile -t checksum_lines < "$backup.sha256"
  if [[ "${#checksum_lines[@]}" != 1 || ! "${checksum_lines[0]}" =~ ^[a-f0-9]{64}\ \  ]]; then
    echo "invalid backup checksum sidecar" >&2
    exit 1
  fi
  digest="$(sha256sum -- "$backup")"
  digest="${digest%% *}"
  if [[ "${checksum_lines[0]}" != "$digest  $name" ]]; then
    echo "backup checksum mismatch" >&2
    exit 1
  fi
  echo "checksum ok"
else
  echo "missing backup checksum; refusing restore" >&2
  exit 1
fi

query() { psql "$RESTORE_DATABASE_URL" --no-psqlrc --set=ON_ERROR_STOP=1 --tuples-only --no-align --quiet --command "$1"; }

# Compare actual target contents, not just URLs (aliases and URL options can
# resolve to the same database). Require a dedicated, freshly created target;
# never use pg_restore --clean, even if an operator passes the wrong URL.
empty="$(query "SELECT NOT EXISTS (
  SELECT 1 FROM pg_namespace
  WHERE nspname NOT IN ('public', 'information_schema') AND left(nspname, 3) <> 'pg_'
) AND NOT EXISTS (
  SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
) AND NOT EXISTS (
  SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
) AND NOT EXISTS (
  SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
  WHERE n.nspname = 'public'
) AND NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname <> 'plpgsql')")"
if [[ "$empty" != "t" ]]; then
  echo "restore target is not empty; refusing restore" >&2
  exit 1
fi

# Complete age authentication before any database writes. Keep decrypted data
# in a private temporary file, then remove it on success or failure.
plain=""
trap 'if [[ -n "$plain" ]]; then rm -f -- "$plain"; fi' EXIT
if [[ "$backup" == *.age ]]; then
  : "${BACKUP_AGE_IDENTITY:?BACKUP_AGE_IDENTITY must name the age private key file for encrypted backups}"
  plain="$(mktemp "${TMPDIR:-/tmp}/rider-comms-restore.XXXXXXXX")"
  chmod 600 "$plain"
  age --decrypt --identity "$BACKUP_AGE_IDENTITY" "$backup" > "$plain"
  restore_source="$plain"
else
  restore_source="$backup"
fi
pg_restore --single-transaction --no-owner --no-privileges --exit-on-error --dbname "$RESTORE_DATABASE_URL" "$restore_source"
echo "restore ok"

latest_migration="$(query 'SELECT name FROM schema_migrations ORDER BY name DESC LIMIT 1')"
if [[ -z "$latest_migration" ]]; then
  echo "restored database has no applied migrations" >&2
  exit 1
fi
echo "latest migration: $latest_migration"
for table in users rider_profiles friendships direct_messages safety_reports rides hazard_reports; do
  echo "$table: $(query "SELECT count(*) FROM $table") rows"
done
