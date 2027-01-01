#!/usr/bin/env python3
"""Run the pinned vendor's *actual* sdk_unittests XCTest host; private hosted Mac only.

No remote dispatch, install, runtime download, credentials, signing, or Expo.
The xctestrun fields follow Chromium ios test_apps.py at
0ce1791c0e13727c7000ad373036713eefd10693. Fail closed on schema drift.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import plistlib
import re
import subprocess
import sys
import uuid

EXPECTED = {
    "RTCConfigurationTest/testConversionToNativeConfiguration",
    "RTCConfigurationTest/testNativeConversionToConfiguration",
    "RTCConfigurationTest/testDefaultValues",
}
TARGET = "TestTargetName"
SDK = "df1011beabae993c555f7c11a7a4b8e8fa62480d"
XCODE = "/Applications/Xcode_26.6.app/Contents/Developer"
RUNTIME = "com.apple.CoreSimulator.SimRuntime.iOS-26-5"
DEVICE_TYPE = "com.apple.CoreSimulator.SimDeviceType.iPhone-17"


def require(condition, reason):
    if not condition:
        raise RuntimeError(reason)


def json_load(path):
    with path.open(encoding="utf-8") as file:
        return json.load(file)


def normalize_method(value):
    require(isinstance(value, str) and value, "invalid XCTest name")
    return value.removesuffix("()")


def validate_enumeration(doc):
    # Chromium exact parser follows values -> module -> test classes.
    require(isinstance(doc, dict) and not doc.get("errors"),
            "enumeration contained errors")
    values = doc["values"]
    require(isinstance(values, list) and len(values) == 1, "unexpected enumeration plans")
    modules = values[0]["children"]
    require(isinstance(modules, list) and len(modules) == 1, "unexpected enumeration modules")
    require(modules[0].get("name") == TARGET and modules[0].get("kind") == "target",
            "unexpected test target in actual enumeration")
    classes = modules[0]["children"]
    require(isinstance(classes, list) and classes, "empty enumeration")
    actual = []
    for case in classes:
        if case["name"] == "RTCConfigurationTest":
            for method in case["children"]:
                actual.append("RTCConfigurationTest/" + normalize_method(method["name"]))
    require(len(actual) == len(EXPECTED) and set(actual) == EXPECTED,
            f"missing/duplicate/drifted RTCConfigurationTest registration: {actual}")
    return sorted(actual)


def validate_result(summary, result):
    # Xcode16+ xcresulttool schema in pinned Chromium xcode_log_parser.py.
    require(isinstance(summary, dict) and isinstance(result, dict),
            "unexpected xcresult JSON shape")
    require(type(summary.get("passedTests")) is int and
            summary["passedTests"] == len(EXPECTED), "wrong passed test count")
    for key in ("failedTests", "skippedTests", "expectedFailures"):
        require(type(summary.get(key)) is int and summary[key] == 0,
                f"unexpected {key} value: {summary.get(key)}")
    require(type(summary.get("totalTestCount")) is int and
            summary["totalTestCount"] == len(EXPECTED), "wrong total test count")
    require(summary.get("result") == "Passed", f"wrong overall result: {summary.get('result')}")
    require(not summary.get("testFailures"), "summary contains failure messages")
    # Explicitly reject a multi-destination run or a vacuous destination list.
    if "devicesAndConfigurations" in summary:
        destinations = summary["devicesAndConfigurations"]
        require(isinstance(destinations, list) and len(destinations) == 1,
                "unexpected number of result destinations")
        destination = destinations[0]
        for key in ("passedTests", "failedTests", "skippedTests", "expectedFailures"):
            if key in destination:
                require(destination[key] == summary[key],
                        f"destination counts disagree for {key}")
    plans = result["testNodes"]
    require(isinstance(plans, list) and len(plans) == 1, "unexpected result plans")
    modules = plans[0]["children"]
    require(isinstance(modules, list) and len(modules) == 1, "unexpected result modules")
    suites = modules[0]["children"]
    require(isinstance(suites, list) and suites, "missing result suites")
    actual = []
    for suite in suites:
        require(suite["nodeType"] == "Test Suite", "unexpected result suite node")
        for test in suite["children"]:
            require(test["nodeType"] == "Test Case", "unexpected result case node")
            name = normalize_method(test["nodeIdentifier"])
            # XCTest's ObjC names normally use Class/method. Support the
            # documented hierarchy with method-only leaf if parent names the class.
            if "/" not in name and suite.get("name") == "RTCConfigurationTest":
                name = "RTCConfigurationTest/" + name
            require(name in EXPECTED, f"unexpected XCTest result: {name}")
            require(test["result"] == "Passed" and "duration" in test,
                    f"failed/skipped/interrupted XCTest: {name} ({test.get('result')})")
            require(not any(child.get("nodeType") in ("Failure Message", "System Error")
                            for child in test.get("children", [])),
                    f"XCTest contained a failure or error node: {name}")
            actual.append(name)
    require(len(actual) == len(EXPECTED) and set(actual) == EXPECTED,
            f"missing/duplicate result: {actual}")
    return sorted(actual)


def write_xctestrun(path, app, host_info, plugin):
    """Pinned Chromium SimulatorXCTestUnitTestsApp.fill_xctestrun_node shape."""
    require(plugin.parent == app / "PlugIns", "unexpected XCTest module location")
    base = "__PLATFORMS__/iPhoneSimulator.platform/Developer/"
    module = {
        "IsAppHostedTestBundle": True,
        "TestBundlePath": "__TESTHOST__/PlugIns/" + plugin.name,
        "TestHostBundleIdentifier": host_info["CFBundleIdentifier"],
        "TestHostPath": str(app),
        "TestingEnvironmentVariables": {
            "DYLD_INSERT_LIBRARIES": base + "usr/lib/libXCTestBundleInject.dylib",
            "DYLD_LIBRARY_PATH": base + "Library",
            "DYLD_FRAMEWORK_PATH": base + "Library/Frameworks",
            "XCInjectBundleInto": "__TESTHOST__/" + host_info["CFBundleExecutable"],
        },
        "CommandLineArguments": [
            "--enable-run-ios-unittests-with-xctest", "--gmock_verbose=error"
        ],
    }
    with path.open("wb") as file:
        plistlib.dump({TARGET: module}, file)


def selected_test_command(plan, device, result_path, actual):
    """Use the exact successfully enumerated plist with Apple documented CLI selectors."""
    require(len(actual) == len(EXPECTED) and set(actual) == EXPECTED,
            "incorrect requested tests")
    return ["xcodebuild", "test-without-building", "-xctestrun", str(plan),
            "-destination", "id=" + device, "-parallel-testing-enabled", "NO",
            "-resultBundlePath", str(result_path)] + [
                f"-only-testing:{TARGET}/{method}" for method in sorted(actual)]


def sha(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def command(argv, capture_path=None, timeout=600):
    print("+", *map(str, argv), flush=True)
    if capture_path is None:
        return subprocess.run(argv, check=True, timeout=timeout)
    stderr_path = Path(str(capture_path) + ".stderr")
    try:
        with capture_path.open("w", encoding="utf-8") as log, stderr_path.open(
                "w", encoding="utf-8") as err:
            return subprocess.run(argv, stdout=log, stderr=err,
                                  text=True, check=True, timeout=timeout)
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
        # Private diagnostic inputs are synthetic; bounded command diagnostics
        # must appear in the workflow log even if artifact upload fails.
        for path in (capture_path, stderr_path):
            if path.is_file():
                with path.open("rb") as stream:
                    stream.seek(max(path.stat().st_size - 32768, 0))
                    print(f"--- {path.name} (last 32KiB) ---", flush=True)
                    print(stream.read().decode("utf-8", errors="replace"), flush=True)
        raise


def output(argv, timeout=120):
    print("+", *map(str, argv), flush=True)
    return subprocess.check_output(argv, text=True, timeout=timeout).strip()


def require_arm64(binary, log):
    command(["lipo", str(binary), "-verify_arch", "arm64"])
    # Mach-O build version establishes actual simulator ABI, not just arm64.
    build = output(["xcrun", "vtool", "-show-build", str(binary)])
    log.write_text(build + "\n")
    require(re.search(r"platform\s+(?:IOSSIMULATOR|iOS Simulator)\b", build,
                      flags=re.IGNORECASE), f"not an iOS simulator Mach-O: {binary}")


def run(testout, receipt_dir):
    require(platform.system() == "Darwin" and platform.machine() == "arm64",
            "requires disposable Apple arm64 hosted Mac")
    require(os.environ.get("DEVELOPER_DIR") == XCODE and Path(XCODE).is_dir(),
            "use pre-installed pinned Xcode 26.6, never install or change selection")
    require(not receipt_dir.exists(), "receipt directory already exists")
    receipt_dir.mkdir(parents=True)
    version = output(["xcodebuild", "-version"])
    require(version.splitlines()[0] == "Xcode 26.6", "unexpected Xcode version")
    (receipt_dir / "xcode-version.txt").write_text(version + "\n")
    app = (testout / "sdk_unittests.app").resolve(strict=True)
    # Pinned Chromium ios_xctest_test() embeds target + '_module.xctest' under PlugIns.
    plugin = app / "PlugIns/sdk_unittests_module.xctest"
    require([p.name for p in (app / "PlugIns").glob("*.xctest")] ==
            [plugin.name] and plugin.is_dir(), "unexpected/missing XCTest module")
    host_info = plistlib.loads((app / "Info.plist").read_bytes())
    plugin_info = plistlib.loads((plugin / "Info.plist").read_bytes())
    require(host_info["CFBundleExecutable"] == "sdk_unittests",
            "unexpected XCTest host executable")
    require(plugin_info["CFBundleExecutable"] == "sdk_unittests_module",
            "unexpected XCTest module executable")
    require(host_info["CFBundleIdentifier"] and plugin_info["CFBundleIdentifier"],
            "missing bundle IDs")
    host_binary = app / host_info["CFBundleExecutable"]
    plugin_binary = plugin / plugin_info["CFBundleExecutable"]
    require_arm64(host_binary, receipt_dir / "host-mach-o.txt")
    require_arm64(plugin_binary, receipt_dir / "module-mach-o.txt")
    # Check test files are still the exact patched build root; no stock artifact input.
    require((testout / "args.gn").is_file() and
            (testout / "bin/run_sdk_unittests").is_file(),
            "expected genuine generated GN XCTest wrapper/directory")
    args = (testout / "args.gn").read_text()
    require(re.search(r'target_os\s*=\s*"ios"', args) and
            re.search(r'target_environment\s*=\s*"simulator"', args) and
            re.search(r'target_cpu\s*=\s*"arm64"', args),
            "not the declared iOS simulator GN build")
    names = json.loads(output(["xcrun", "simctl", "list", "-j", "runtimes"]))
    found = [r for r in names["runtimes"] if r["identifier"] == RUNTIME and
             r.get("isAvailable") is True]
    require(len(found) == 1, "pinned iOS 26.5 simulator runtime not pre-installed")
    device_types = json.loads(output(["xcrun", "simctl", "list", "-j", "devicetypes"]))
    require(any(d["identifier"] == DEVICE_TYPE for d in device_types["devicetypes"]),
            "pinned iPhone 17 simulator device type unavailable")
    (receipt_dir / "runtime.json").write_text(json.dumps(found[0], indent=2))
    # Fresh and uniquely named simulator on disposable authorized runner only.
    device = None
    try:
        created = output(["xcrun", "simctl", "create",
                          "rider-private-sdk-test-" + uuid.uuid4().hex,
                          DEVICE_TYPE, RUNTIME])
        require(str(uuid.UUID(created)).upper() == created.upper(),
                "unexpected simulator UUID")
        device = created
        command(["xcrun", "simctl", "boot", device], timeout=120)
        command(["xcrun", "simctl", "bootstatus", device, "-b"], timeout=360)
        enumerate_plist = receipt_dir / "enumerate.xctestrun"
        write_xctestrun(enumerate_plist, app, host_info, plugin)
        enum_json = receipt_dir / "enumeration.json"
        command(["xcodebuild", "test-without-building", "-enumerate-tests",
                 "-xctestrun", str(enumerate_plist), "-destination", "id=" + device,
                 "-parallel-testing-enabled", "NO",
                 "-test-enumeration-format", "json",
                 "-test-enumeration-output-path", str(enum_json)],
                receipt_dir / "enumerate.log", timeout=600)
        registered = validate_enumeration(json_load(enum_json))
        # The unfiltered plan was already accepted by Xcode enumeration.
        # Reuse it byte-for-byte and select the exact three registered cases
        # using Apple's documented -only-testing:target/class/method syntax.
        # Default is one iteration; strict receipt rejects repeat or extra cases.
        plan = enumerate_plist
        result_path = receipt_dir / "configuration.xcresult"
        argv = selected_test_command(plan, device, result_path, registered)
        invocation = receipt_dir / "xcodebuild-invocation.json"
        invocation.write_text(json.dumps(argv, indent=2) + "\n")
        command(argv, receipt_dir / "xcodebuild-test.log", timeout=600)
        require((result_path / "Info.plist").is_file(), "missing xcresult bundle")
        result_json = receipt_dir / "xcresult-tests.json"
        summary_json = receipt_dir / "xcresult-summary.json"
        for mode, path in (("summary", summary_json), ("tests", result_json)):
            command(["xcrun", "xcresulttool", "get", "test-results", mode,
                     "--format", "json", "--path", str(result_path)], path)
        passed = validate_result(json_load(summary_json), json_load(result_json))
    finally:
        if device is not None:
            # No broad simctl shutdown/delete, and never touch other devices.
            subprocess.run(["xcrun", "simctl", "shutdown", device],
                           check=False, timeout=90)
            command(["xcrun", "simctl", "delete", device], timeout=90)
    receipt = {
        "status": "passed",
        "scope": "exact vendor RTCConfigurationTest only; not private voice or app proof",
        "sdkCommit": SDK,
        "xcodeVersion": version,
        "runtime": RUNTIME,
        "deviceType": DEVICE_TYPE,
        "simulator": device,
        "registered": registered,
        "passed": passed,
        "hostSha256": sha(host_binary),
        "moduleSha256": sha(plugin_binary),
        "gnArgsSha256": sha(testout / "args.gn"),
        "patchedSourceManifestSha256": sha(Path(__file__).with_name("CHANGED_POST.sha256")),
        "runnerSha256": sha(Path(__file__)),
        "enumSha256": sha(enum_json),
        "testResultSha256": sha(result_json),
        "testSummarySha256": sha(summary_json),
        "xctestrunSha256": sha(plan),
        "invocationSha256": sha(invocation),
    }
    # Sole success marker, not written on failed command, zero tests or schema drift.
    with (receipt_dir / "PASS.json").open("x") as file:
        json.dump(receipt, file, indent=2)
    print(json.dumps(receipt, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("testout", type=Path)
    parser.add_argument("receipt_dir", type=Path)
    args = parser.parse_args()
    run(args.testout.resolve(strict=True), args.receipt_dir.resolve())
