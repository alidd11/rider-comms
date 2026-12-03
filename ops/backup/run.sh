#!/usr/bin/env bash
# One backup run: dump the production database over Railway's private
# network, restore the dump into a throwaway Postgres inside this container
# to prove it is usable, encrypt it to the age public key, upload it to the
# backup bucket, and delete uploads older than the retention window.
set -euo pipefail

: "${DATABASE_URL:?}" "${BACKUP_AGE_RECIPIENT:?}"
: "${BUCKET:?}" "${ENDPOINT:?}" "${ACCESS_KEY_ID:?}" "${SECRET_ACCESS_KEY:?}"
export AWS_ACCESS_KEY_ID="$ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$SECRET_ACCESS_KEY"
export AWS_DEFAULT_REGION="${REGION:-auto}"
retention_days="${BACKUP_RETENTION_DAYS:-30}"
s3() { aws --endpoint-url "$ENDPOINT" s3 "$@"; }

# Every Railway cron invocation must be independent, even when Railway reuses
# a filesystem across scheduled runs. A fixed /tmp/verify-pg previously caused
# initdb to fail on alternate days after a successful previous backup.
# Keep both the restored production data and encrypted staging files inside
# unique, private workspaces and remove them on success OR any failure.
workdir="$(mktemp -d "${TMPDIR:-/tmp}/rider-comms-backup.XXXXXXXX")"
scratch=""
cleanup() {
  if [[ -n "$scratch" ]]; then
    su-exec postgres pg_ctl -D "$scratch" -m fast stop > /dev/null 2>&1 || true
    rm -rf -- "$scratch"
  fi
  rm -rf -- "$workdir"
}
trap cleanup EXIT
scratch="$(mktemp -d "${TMPDIR:-/tmp}/rider-comms-verify.XXXXXXXX")"
chown postgres:postgres "$scratch"
# Their chatter goes to a log file, not stderr: Railway marks stderr lines as
# errors, and on Alpine (no `locale` command) a healthy start prints locale
# warnings there. The log is shown only if startup fails.
setup_log="$workdir/verify-setup.log"
if ! su-exec postgres initdb -D "$scratch" -A trust -U postgres --no-locale > "$setup_log" 2>&1 ||
   ! su-exec postgres pg_ctl -D "$scratch" -l "$scratch/server.log" -o "-c listen_addresses=127.0.0.1 -p 5433" -w start >> "$setup_log" 2>&1; then
  cat "$setup_log" "$scratch/server.log" >&2 2>/dev/null || true
  echo "Could not start the scratch Postgres for the verify restore" >&2
  exit 1
fi
su-exec postgres createdb -h 127.0.0.1 -p 5433 -U postgres verify
export BACKUP_VERIFY_DATABASE_URL="postgres://postgres@127.0.0.1:5433/verify"

# db-backup.sh prints the verify report on stderr (stdout is just the
# backup path). Railway marks stderr lines as errors, so route the report to
# stdout here; real failures still exit non-zero.
if ! /app/db-backup.sh "$workdir/out" > "$workdir/backup-path" 2> "$workdir/backup-report"; then
  cat "$workdir/backup-report"
  exit 1
fi
cat "$workdir/backup-report"
file="$(cat "$workdir/backup-path")"
name="$(basename "$file")"
TRANSFER_ENDPOINT="$ENDPOINT" TRANSFER_BUCKET="$BUCKET" /app/backup-transfer.sh "$file"
echo "{\"level\":\"info\",\"event\":\"backup_uploaded\",\"object\":\"daily/$name\",\"bytes\":$(stat -c %s "$file")}"

# Retention: object names carry the UTC date (rider-comms-YYYYMMDDTHHMMSSZ...).
cutoff="$(date -u -d "@$(( $(date +%s) - retention_days * 86400 ))" +%Y%m%d)"
s3 ls "s3://$BUCKET/daily/" | awk '{print $4}' | while read -r object; do
  stamp="$(echo "$object" | sed -n 's/^rider-comms-\([0-9]\{8\}\)T.*/\1/p')"
  if [ -n "$stamp" ] && [ "$stamp" -lt "$cutoff" ]; then
    s3 rm --only-show-errors "s3://$BUCKET/daily/$object"
    echo "{\"level\":\"info\",\"event\":\"backup_expired\",\"object\":\"daily/$object\"}"
  fi
done

# Independent destination is opt-in, never configured automatically. Retain
# the same-provider copy and complete its retention even when this fails.
case "${OFFSITE_BACKUP_ENABLED:-0}" in
  0) echo '{"level":"info","event":"backup_offsite_disabled"}' ;;
  1)
    : "${OFFSITE_BACKUP_ENDPOINT:?}" "${OFFSITE_BACKUP_BUCKET:?}"
    : "${OFFSITE_BACKUP_ACCESS_KEY_ID:?}" "${OFFSITE_BACKUP_SECRET_ACCESS_KEY:?}" "${OFFSITE_BACKUP_REGION:?}"
    if [[ "${OFFSITE_BACKUP_ENDPOINT%/}" == "${ENDPOINT%/}" || "$OFFSITE_BACKUP_ACCESS_KEY_ID" == "$ACCESS_KEY_ID" ]]; then
      echo "refusing same endpoint or source credentials for independent backup" >&2
      exit 1
    fi
    # Provider independence must be confirmed by the operator. Different URL
    # strings are only a minimal guard, not proof of a different provider.
    AWS_ACCESS_KEY_ID="$OFFSITE_BACKUP_ACCESS_KEY_ID" \
      AWS_SECRET_ACCESS_KEY="$OFFSITE_BACKUP_SECRET_ACCESS_KEY" \
      AWS_SESSION_TOKEN="" AWS_SECURITY_TOKEN="" \
      AWS_DEFAULT_REGION="$OFFSITE_BACKUP_REGION" \
      TRANSFER_ENDPOINT="$OFFSITE_BACKUP_ENDPOINT" \
      TRANSFER_BUCKET="$OFFSITE_BACKUP_BUCKET" /app/backup-transfer.sh "$file"
    echo '{"level":"info","event":"backup_offsite_verified"}'
    ;;
  *) echo "invalid OFFSITE_BACKUP_ENABLED value" >&2; exit 1 ;;
esac
