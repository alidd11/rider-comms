#!/usr/bin/env bash
# npm ci for CI jobs, with up to three attempts when the failure is the
# network (a dependency's download script, the registry or GitHub timing out
# or resetting the connection). Any other failure stops at once, so a real
# lockfile or install problem still fails the job straight away.
# Arguments are passed to npm ci unchanged.
set -uo pipefail

network_failure='Failed to download|ECONNRESET|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|socket hang up|network timeout|ERR_SOCKET_TIMEOUT|503 Service Unavailable|502 Bad Gateway|504 Gateway Timeout|500 Internal Server Error'
log="$(mktemp)"
trap 'rm -f "$log"' EXIT

for attempt in 1 2 3; do
  if npm ci "$@" 2>&1 | tee "$log"; then
    exit 0
  fi
  if [ "$attempt" -eq 3 ] || ! grep -Eq "$network_failure" "$log"; then
    echo "::error::npm ci failed (attempt $attempt)"
    exit 1
  fi
  echo "::warning::npm ci hit a network failure; retrying ($attempt/3)"
  sleep $((attempt * 20))
done
