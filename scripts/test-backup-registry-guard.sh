#!/usr/bin/env bash
# Synthetic command-level failure injection only. No production DB or keys.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/bin"
cat > "$work/bin/psql" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
[[ "$1" == postgres://fixture.invalid/scratch ]]
query="${!#}"
case "$query" in
  'SELECT NOT EXISTS ('*) echo t ;;
  'SELECT CASE WHEN to_regclass('*)
    case "$MODE" in missing_challenge) echo missing ;; challenge_replay) echo present ;; *) echo absent ;; esac ;;
  'SELECT NOT EXISTS(SELECT 1 FROM public.'*) echo f ;;
  'SELECT name FROM schema_migrations'*) echo 0124_v2_rider_id_nonreuse ;;
  *"name='0123_private_mls_group_ledger'"*)
    case "$MODE" in old) echo f ;; bad_version) echo invalid ;; *) echo t ;; esac ;;
  *"name='0124_v2_rider_id_nonreuse'"*) [[ "$MODE" == old ]] && echo f || echo t ;;
  'SELECT count(*) FROM private_mls_group_ids')
    [[ "$MODE" != missing_group ]] || exit 1
    echo 3 ;;
  'SELECT count(*) FROM issued_v2_rider_id_digests')
    [[ "$MODE" != missing_rider ]] || exit 1
    echo 4 ;;
  'SELECT count(*) FROM users')
    [[ "$MODE" != missing_users ]] || exit 1
    echo 1 ;;
  'SELECT count(*) FROM '*) echo 1 ;;
  *) echo 'unexpected synthetic query' >&2; exit 1 ;;
esac
MOCK
cat > "$work/bin/pg_restore" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
[[ "$*" == *'postgres://fixture.invalid/scratch'* ]]
MOCK
chmod +x "$work/bin/psql" "$work/bin/pg_restore"
printf 'synthetic fixture, not a database archive\n' > "$work/scratch.dump"
(cd "$work"; sha256sum scratch.dump > scratch.dump.sha256)
run() { env -u DATABASE_URL MODE="$1" PATH="$work/bin:$PATH" RESTORE_DATABASE_URL=postgres://fixture.invalid/scratch BACKUP_SKIP_CHECKSUM=0 bash "$root/scripts/db-restore-verify.sh" "$work/scratch.dump"; }
run old > "$work/old.log"
! grep -q 'registry:' "$work/old.log"
run new > "$work/new.log"
grep -q 'private MLS group registry: 3 rows' "$work/new.log"
grep -q 'v2 rider ID registry: 4 rows' "$work/new.log"
for mode in missing_group missing_rider missing_users bad_version missing_challenge challenge_replay; do
  if run "$mode" > "$work/rejected.log" 2>&1; then
    echo "Restore accepted invalid synthetic response: $mode" >&2
    exit 1
  fi
done
echo "Backup registry guard: eight synthetic restore checks passed."
