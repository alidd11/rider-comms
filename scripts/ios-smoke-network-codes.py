"""Collect bounded simulator diagnostics without printing raw app logs."""
import json
import re
import subprocess
import sys

CODE = re.compile(r"\b(NSURLErrorDomain|kCFErrorDomainCFNetwork)\s+Code\s*=\s*(-?\d{1,6})(?!\d)")
PREDICATE = ('process == "RiderComms" AND (eventMessage CONTAINS "NSURLErrorDomain" '
             'OR eventMessage CONTAINS "kCFErrorDomainCFNetwork")')


def codes(lines):
    found = set()
    for line in lines:
        try:
            record = json.loads(line)
        except ValueError:
            continue
        message = record.get("eventMessage") if isinstance(record, dict) else None
        if isinstance(message, str):
            found.update(CODE.findall(message))
    return sorted(found)[:12]


def main():
    try:
        result = subprocess.run(
            ["xcrun", "simctl", "spawn", "booted", "log", "show", "--last", "40m",
             "--style", "ndjson", "--predicate", PREDICATE],
            capture_output=True, text=True, timeout=20, check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        print("iOS app transport diagnostics unavailable")
        return
    if result.returncode != 0:
        print("iOS app transport diagnostics unavailable")
        return
    found = codes(result.stdout.splitlines())
    if not found:
        print("No recognized iOS app transport codes in the available logs")
    for domain, code in found:
        print(f"iOS app transport: {domain} {code}")


if __name__ == "__main__":
    if sys.argv[1:] == ["--self-test"]:
        assert codes([
            '{"eventMessage":"Error Domain=NSURLErrorDomain Code=-1009 URL=https://fixture.invalid/example-secret"}',
            '{"eventMessage":"kCFErrorDomainCFNetwork Code=-1200 other-private-text"}',
            '{"eventMessage":"unrecognized domain Code=-1234"}',
            '{"eventMessage":"NSURLErrorDomain Code=-9999999"}',
            '{"eventMessage":null}',
            'malformed',
        ]) == [("NSURLErrorDomain", "-1009"), ("kCFErrorDomainCFNetwork", "-1200")]
    else:
        main()
