#!/usr/bin/env python3
"""Synthetic monitoring tests. No network, production credentials or data."""
import datetime as dt
import hashlib
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("backup_monitor", Path(__file__).with_name("backup-monitor.py"))
monitor = importlib.util.module_from_spec(spec)
spec.loader.exec_module(monitor)


class BackupMonitorTests(unittest.TestCase):
    def setUp(self):
        self.now = dt.datetime(2026, 11, 30, 5, tzinfo=monitor.UTC)
        self.objects = {}
        self.calls = []
        self.add(self.now - dt.timedelta(hours=2))

    def add(self, created, complete=True):
        name = created.strftime("rider-comms-%Y%m%dT%H%M%SZ.dump.age")
        data = monitor.HEADER + b"synthetic ciphertext"
        self.objects["daily/" + name] = (data, created)
        if complete:
            checksum = (hashlib.sha256(data).hexdigest() + "  " + name + "\n").encode("ascii")
            self.objects["daily/" + name + ".sha256"] = (checksum, created)

    def aws(self, operation, *args):
        self.calls.append(operation)
        if operation == "list-objects-v2":
            return {"Contents": [{"Key": key, "Size": len(data), "LastModified": created.isoformat()}
                                 for key, (data, created) in self.objects.items()]}
        if operation == "get-object":
            key = args[args.index("--key") + 1]
            Path(args[-1]).write_bytes(self.objects[key][0])
            return {}
        raise AssertionError("monitor attempted a write")

    def check(self):
        return monitor.check_backup(self.aws, "synthetic-backup", self.now)

    def test_valid_pair(self):
        self.assertEqual(self.check()["age_minutes"], 120)
        self.assertEqual(self.calls, ["list-objects-v2", "get-object", "get-object"])

    def test_missing(self):
        self.objects.clear()
        with self.assertRaisesRegex(monitor.MonitorError, "no encrypted"):
            self.check()

    def test_stale(self):
        self.objects.clear()
        self.add(self.now - dt.timedelta(hours=27))
        with self.assertRaisesRegex(monitor.MonitorError, "stale"):
            self.check()

    def test_future(self):
        self.add(self.now + dt.timedelta(minutes=10))
        with self.assertRaisesRegex(monitor.MonitorError, "future"):
            self.check()

    def test_incomplete_newest_never_falls_back(self):
        self.add(self.now - dt.timedelta(minutes=30), complete=False)
        with self.assertRaisesRegex(monitor.MonitorError, "incomplete"):
            self.check()

    def test_corruption(self):
        key = next(key for key in self.objects if key.endswith(".age"))
        data, created = self.objects[key]
        self.objects[key] = (data + b"corruption", created)
        with self.assertRaisesRegex(monitor.MonitorError, "checksum mismatch"):
            self.check()

    def test_bad_download_size(self):
        def aws(operation, *args):
            result = self.aws(operation, *args)
            if operation == "get-object":
                Path(args[-1]).write_bytes(b"short")
            return result
        with self.assertRaisesRegex(monitor.MonitorError, "size mismatch"):
            monitor.check_backup(aws, "synthetic-backup", self.now)

    def test_incomplete_listing(self):
        with self.assertRaisesRegex(monitor.MonitorError, "incomplete storage listing"):
            monitor.check_backup(lambda *args: {"IsTruncated": True, "Contents": []},
                                 "synthetic-backup", self.now)

    def test_stale_modification(self):
        key = next(key for key in self.objects if key.endswith(".age"))
        data, _ = self.objects[key]
        self.objects[key] = (data, self.now - dt.timedelta(hours=27))
        with self.assertRaisesRegex(monitor.MonitorError, "modification time"):
            self.check()


if __name__ == "__main__":
    unittest.main()
