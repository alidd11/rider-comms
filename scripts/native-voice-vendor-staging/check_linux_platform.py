#!/usr/bin/env python3
"""Read only the declared OS identity; never source or execute os-release."""

from pathlib import Path
import sys


def require_ubuntu_2404(text: str) -> None:
    expected = {"ID": "ubuntu", "VERSION_ID": "24.04"}
    found: dict[str, str] = {}
    for line in text.splitlines():
        key, separator, value = line.partition("=")
        if not separator or key not in expected:
            continue
        if key in found:
            raise ValueError(f"duplicate OS identity field: {key}")
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        found[key] = value
    if found != expected:
        raise ValueError("native Linux gate requires Ubuntu 24.04 x86_64")


if __name__ == "__main__":
    try:
        if len(sys.argv) != 2:
            raise ValueError("one os-release path is required")
        require_ubuntu_2404(Path(sys.argv[1]).read_text(encoding="utf-8"))
    except (OSError, UnicodeError, ValueError) as error:
        print(f"Linux platform preflight failed: {error}", file=sys.stderr)
        sys.exit(2)
