#!/usr/bin/env bash
# Publish one already encrypted backup pair to a preconfigured S3 endpoint.
# Credentials are supplied via the standard AWS environment, not arguments.
# Requires scoped PutObject/GetObject on daily/*; no list or delete needed.
# This verifies byte persistence, not ownership/independence of the provider.
set -euo pipefail
umask 077

file="${1:?usage: backup-transfer.sh <encrypted backup>}"
: "${TRANSFER_ENDPOINT:?}" "${TRANSFER_BUCKET:?}"
: "${AWS_ACCESS_KEY_ID:?}" "${AWS_SECRET_ACCESS_KEY:?}" "${AWS_DEFAULT_REGION:?}"
[[ "$TRANSFER_ENDPOINT" =~ ^https://[A-Za-z0-9][A-Za-z0-9.-]*(:[0-9]+)?/?$ ]] || {
  echo "backup transfer requires an HTTPS endpoint without userinfo or path" >&2; exit 1;
}
[[ "$TRANSFER_BUCKET" =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ ]] || {
  echo "invalid backup destination bucket" >&2; exit 1;
}
name="$(basename "$file")"
[[ "$name" =~ ^rider-comms-([0-9]{8})T([0-9]{6})Z\.dump\.age$ ]] || {
  echo "invalid encrypted backup filename" >&2; exit 1;
}
day="${BASH_REMATCH[1]}"
clock="${BASH_REMATCH[2]}"
created="$(date -u -d "${day:0:4}-${day:4:2}-${day:6:2} ${clock:0:2}:${clock:2:2}:${clock:4:2}" +%s)" || {
  echo "invalid backup timestamp" >&2; exit 1;
}
[[ "$(date -u -d "@$created" +%Y%m%dT%H%M%SZ)" == "${day}T${clock}Z" ]] || {
  echo "invalid backup timestamp" >&2; exit 1;
}
now="$(date -u +%s)"
if (( created > now + 300 || now - created > 93600 )); then
  echo "backup timestamp is stale or in the future" >&2
  exit 1
fi

[[ -f "$file" && -f "$file.sha256" && ! -L "$file" && ! -L "$file.sha256" ]] || {
  echo "encrypted backup pair missing or not a regular file" >&2; exit 1;
}
# Check the native age envelope without decrypting. The matching private key
# remains offline; a subsequent owner-led decrypt/restore is still required.
[[ "$(head -c 21 "$file")" == 'age-encryption.org/v1' ]] || {
  echo "backup does not have an age encryption header" >&2; exit 1;
}
digest="$(sha256sum -- "$file")"
digest="${digest%% *}"
# Read at most 512 bytes and require exactly the canonical one-line sidecar.
[[ "$(stat -c %s "$file.sha256")" -le 512 ]] || {
  echo "invalid backup checksum sidecar" >&2; exit 1;
}
if ! printf '%s  %s\n' "$digest" "$name" | cmp -s - "$file.sha256"; then
  echo "backup checksum mismatch" >&2
  exit 1
fi

work="$(mktemp -d "${TMPDIR:-/tmp}/rider-comms-transfer.XXXXXXXX")"
trap 'rm -rf -- "$work"' EXIT
s3() {
  AWS_PAGER="" AWS_EC2_METADATA_DISABLED=true aws --endpoint-url "$TRANSFER_ENDPOINT" s3 "$@"
}
uri="s3://$TRANSFER_BUCKET/daily/$name"
s3 cp --only-show-errors "$file" "$uri"
s3 cp --only-show-errors "$file.sha256" "$uri.sha256"
# A successful upload or ETag alone does not prove exact content. Download
# both objects and compare their bytes; no plaintext or secret key is needed.
s3 cp --only-show-errors "$uri" "$work/$name"
s3 cp --only-show-errors "$uri.sha256" "$work/$name.sha256"
if ! cmp -s "$file" "$work/$name" || ! cmp -s "$file.sha256" "$work/$name.sha256"; then
  echo "backup destination readback mismatch" >&2
  exit 1
fi
echo "backup transfer readback verified"
