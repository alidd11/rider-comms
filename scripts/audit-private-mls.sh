#!/usr/bin/env bash
# Audit every explicitly named private-MLS lockfile using the public RustSec
# database. Download the pinned tool, verify its digest, then audit locally;
# never upload the project's dependency graph or keys to an audit service.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
if [ "$#" -eq 0 ]; then
  echo "Usage: $0 <Cargo.lock> [additional build lockfiles...]" >&2
  exit 2
fi
locks=("$@")
for lock in "${locks[@]}"; do
  case "$lock" in
    mobile/native-private-mls/Cargo.lock|mobile/native-private-mls/sqlcipher-source/Cargo.lock|mobile/native-private-mls-ffi/Cargo.lock) ;;
    *) echo "Unexpected MLS lockfile path" >&2; exit 2 ;;
  esac
  if [ ! -f "$lock" ] || [ -L "$lock" ]; then
    echo "Required MLS lockfile missing or symlinked: $lock" >&2
    exit 2
  fi
  # Reject path traversal, including via a symlinked parent directory.
  resolved="$(realpath "$lock")"
  case "$resolved" in
    "$root"/mobile/native-private-mls/Cargo.lock|"$root"/mobile/native-private-mls/sqlcipher-source/Cargo.lock|"$root"/mobile/native-private-mls-ffi/Cargo.lock) ;;
    *) echo "MLS lockfile resolves outside its crate" >&2; exit 2 ;;
  esac
  if [ "$resolved" != "$root/$lock" ]; then
    echo "MLS lockfile resolves through a symlink" >&2; exit 2
  fi
done
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
reports="$root/mls-audit-reports"
mkdir -p "$reports"
version=0.23.0
archive="cargo-audit-x86_64-unknown-linux-gnu-v${version}.tgz"
# Official RustSec release asset digest, independently checked against the
# GitHub release metadata. Change only via a reviewed version upgrade.
digest=b77993532b253fcbf550996d7716465ec3d734d4e74e7f87bfb65a19add0fb59
curl --fail --silent --show-error --location --retry 2 --max-time 120 \
  "https://github.com/rustsec/rustsec/releases/download/cargo-audit/v${version}/${archive}" \
  --output "$work/$archive"
printf '%s  %s\n' "$digest" "$work/$archive" | sha256sum --check --strict
tar -xzf "$work/$archive" -C "$work" --no-same-owner --no-same-permissions
audit="$work/cargo-audit-x86_64-unknown-linux-gnu-v${version}/cargo-audit"
"$audit" --version | tee "$reports/tool-version.txt"
git clone --quiet --depth=1 https://github.com/RustSec/advisory-db.git "$work/advisory-db"
git -C "$work/advisory-db" rev-parse HEAD | tee "$reports/advisory-db-commit.txt"
sha256sum "${locks[@]}" > "$reports/lockfile-shas.txt"
# cargo-audit's default fails vulnerabilities, while recording warnings for
# review. Never pass --ignore or swallow an unsuccessful audit.
failed=0
index=0
for lock in "${locks[@]}"; do
  index=$((index + 1))
  if ! (cd "$work" && "$audit" audit --file "$root/$lock" --db "$work/advisory-db" --no-fetch --json) \
    > "$reports/audit-$index.json"; then
    echo "RustSec audit failed: $lock" >&2
    failed=1
  fi
  if [ ! -s "$reports/audit-$index.json" ]; then
    echo "RustSec audit produced no report: $lock" >&2
    failed=1
  fi
done
exit "$failed"
