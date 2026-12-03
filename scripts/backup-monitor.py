#!/usr/bin/env python3
"""Read-only check of the newest independent encrypted backup pair.

No database access, decryption key, upload, deletion or provider-specific SDK.
Requires a separately provisioned ListBucket/GetObject monitoring identity.
"""
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

UTC = dt.timezone.utc
MAX_AGE = dt.timedelta(hours=26)
CLOCK_SKEW = dt.timedelta(minutes=5)
MAX_BYTES = 1024 * 1024 * 1024
HEADER = b"age-encryption.org/v1\n"
KEY = re.compile(r"daily/(rider-comms-(\d{8}T\d{6}Z)\.dump\.age)(\.sha256)?")


class MonitorError(Exception):
    pass


def timestamp(value):
    try:
        parsed = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            raise ValueError()
        return parsed.astimezone(UTC)
    except (TypeError, ValueError, AttributeError):
        raise MonitorError("invalid object modification timestamp") from None


def newest_pair(objects, now):
    groups = {}
    for obj in objects:
        match = KEY.fullmatch(obj.get("Key", ""))
        if not match:
            continue
        try:
            created = dt.datetime.strptime(match[2], "%Y%m%dT%H%M%SZ").replace(tzinfo=UTC)
        except ValueError:
            raise MonitorError("invalid backup object timestamp") from None
        group = groups.setdefault(created, {})
        part = "checksum" if match[3] else "dump"
        if part in group:
            raise MonitorError("duplicate backup object")
        group[part] = obj
    if not groups:
        raise MonitorError("no encrypted backup objects found")
    created = max(groups)
    if created > now + CLOCK_SKEW or now - created > MAX_AGE:
        raise MonitorError("newest backup is stale or in the future")
    pair = groups[created]
    # Do not hide an incomplete newer backup by selecting an older pair.
    if set(pair) != {"dump", "checksum"}:
        raise MonitorError("newest backup pair is incomplete")
    for part, obj in pair.items():
        size = obj.get("Size")
        limit = 512 if part == "checksum" else MAX_BYTES
        if type(size) is not int or not 0 < size <= limit:
            raise MonitorError("backup object size is outside the monitor limit")
        modified = timestamp(obj.get("LastModified"))
        if modified < created - CLOCK_SKEW or modified > now + CLOCK_SKEW or now - modified > MAX_AGE:
            raise MonitorError("backup object modification time is invalid or stale")
    return created, pair


def check_backup(aws, bucket, now):
    listing = aws("list-objects-v2", "--bucket", bucket, "--prefix", "daily/")
    if not isinstance(listing, dict) or not isinstance(listing.get("Contents", []), list):
        raise MonitorError("invalid storage listing")
    if listing.get("IsTruncated") or listing.get("NextToken"):
        raise MonitorError("incomplete storage listing")
    created, pair = newest_pair(listing.get("Contents", []), now)
    with tempfile.TemporaryDirectory(prefix="rider-comms-monitor.") as work:
        local = {}
        for part, obj in pair.items():
            path = Path(work) / part
            aws("get-object", "--bucket", bucket, "--key", obj["Key"], str(path))
            if not path.is_file() or path.stat().st_size != obj["Size"]:
                raise MonitorError("downloaded backup size mismatch")
            local[part] = path
        digest = hashlib.sha256()
        with local["dump"].open("rb") as stream:
            header = stream.read(len(HEADER))
            if header != HEADER:
                raise MonitorError("backup does not have an age encryption header")
            digest.update(header)
            for block in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(block)
        name = pair["dump"]["Key"].split("/")[-1]
        expected = (digest.hexdigest() + "  " + name + "\n").encode("ascii")
        if local["checksum"].read_bytes() != expected:
            raise MonitorError("backup checksum mismatch")
    return {"age_minutes": int((now - created).total_seconds() // 60),
            "bytes": pair["dump"]["Size"], "created_utc": created.isoformat()}


def main():
    endpoint = os.environ.get("MONITOR_ENDPOINT", "")
    bucket = os.environ.get("MONITOR_BUCKET", "")
    if not re.fullmatch(r"https://[A-Za-z0-9][A-Za-z0-9.-]*(?::[0-9]+)?/?", endpoint):
        raise MonitorError("monitor requires an HTTPS endpoint without userinfo or path")
    if not re.fullmatch(r"[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]", bucket):
        raise MonitorError("invalid monitor bucket")
    if not all(os.environ.get(key) for key in ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_DEFAULT_REGION")):
        raise MonitorError("independent read-only monitor credentials are missing")
    def aws(*args):
        try:
            result = subprocess.run(
                ["aws", "--endpoint-url", endpoint, "--output", "json", "s3api", *args],
                env={**os.environ, "AWS_PAGER": "", "AWS_EC2_METADATA_DISABLED": "true"},
                capture_output=True, check=True, timeout=300,
            )
            return json.loads(result.stdout)
        except (OSError, subprocess.SubprocessError, ValueError):
            # Provider errors may contain connection details. Report no raw output.
            raise MonitorError("independent storage request failed") from None
    print(json.dumps({"event": "offsite_backup_freshness_verified",
                      **check_backup(aws, bucket, dt.datetime.now(UTC))}))


if __name__ == "__main__":
    try:
        main()
    except (MonitorError, OSError, TypeError, ValueError) as exc:
        print("Independent backup monitoring failed: " +
              (str(exc) if isinstance(exc, MonitorError) else "invalid storage response or local I/O failure"),
              file=__import__("sys").stderr)
        raise SystemExit(1) from None
