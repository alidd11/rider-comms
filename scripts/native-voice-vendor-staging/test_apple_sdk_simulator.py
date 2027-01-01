import json
import contextlib
import io
import subprocess
from unittest import mock
import importlib.util
import pathlib
import tempfile
import unittest
import plistlib

path = pathlib.Path(__file__).with_name("apple-sdk-simulator.py")
spec = importlib.util.spec_from_file_location("sdk_runner", path)
sdk = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sdk)

methods = sorted(name.split("/")[1] for name in sdk.EXPECTED)

def enumeration():
    return {"values": [{"children": [{"kind": "target", "name": sdk.TARGET, "children": [
        {"name": "RTCConfigurationTest",
         "children": [{"name": method+"()"} for method in methods]},
        {"name": "ADifferentSuite", "children": [{"name": "testOther"}]},
    ]}]}], "errors": []}

def summary():
    return {"passedTests": 3, "failedTests": 0, "skippedTests": 0,
            "expectedFailures": 0, "totalTestCount": 3, "result": "Passed",
            "testFailures": [], "devicesAndConfigurations": [
                {"passedTests": 3, "failedTests": 0, "skippedTests": 0,
                 "expectedFailures": 0}]}

def result():
    return {"testNodes": [{"children": [{"children": [
        {"nodeType": "Test Suite", "name": "RTCConfigurationTest",
         "children": [{"nodeType": "Test Case",
                       "nodeIdentifier": f"RTCConfigurationTest/{method}()",
                       "result": "Passed", "duration": "0.001s"}
                      for method in methods]}]}]}]}

def case_nodes(doc):
    return doc["testNodes"][0]["children"][0]["children"][0]["children"]

class GateTests(unittest.TestCase):
    def assert_rejected(self, fn, *args):
        with self.assertRaises((RuntimeError, ValueError, KeyError, TypeError)):
            fn(*args)

    def test_lipo_file_precedes_variadic_architecture_arguments(self):
        with tempfile.TemporaryDirectory() as temp:
            binary = pathlib.Path(temp) / "synthetic binary"
            log = pathlib.Path(temp) / "platform.txt"
            with mock.patch.object(sdk, "command") as cmd, mock.patch.object(sdk, "output", return_value="platform IOSSIMULATOR"):
                sdk.require_arm64(binary, log)
                cmd.assert_called_once_with(["lipo", str(binary), "-verify_arch", "arm64"])
            with mock.patch.object(sdk, "command"), mock.patch.object(sdk, "output", return_value="platform IOS"):
                self.assert_rejected(sdk.require_arm64, binary, log)

    def test_exact_registration_and_result(self):
        self.assertEqual(sdk.validate_enumeration(enumeration()), sorted(sdk.EXPECTED))
        self.assertEqual(sdk.validate_result(summary(), result()), sorted(sdk.EXPECTED))

    def test_no_registration(self):
        e = enumeration()
        e["values"][0]["children"][0]["children"] = []
        self.assert_rejected(sdk.validate_enumeration, e)

    def test_duplicate_registration(self):
        e = enumeration()
        nodes=e["values"][0]["children"][0]["children"][0]["children"]
        nodes[-1] = nodes[0]
        self.assert_rejected(sdk.validate_enumeration, e)

    def test_registration_error(self):
        e=enumeration();e["errors"]=["simulator boot failed"]
        self.assert_rejected(sdk.validate_enumeration, e)

    def test_zero_tests(self):
        s=summary();s["passedTests"]=0
        self.assert_rejected(sdk.validate_result, s, result())

    def test_missing_case_with_forged_green_summary(self):
        r=result();case_nodes(r).pop()
        self.assert_rejected(sdk.validate_result, summary(), r)

    def test_wrong_case_with_forged_green_summary(self):
        r=result();case_nodes(r)[0]["nodeIdentifier"]="AnotherTest/testConversionToNativeConfiguration"
        self.assert_rejected(sdk.validate_result, summary(), r)

    def test_duplicate_result(self):
        r=result();case_nodes(r)[-1]=case_nodes(r)[0]
        self.assert_rejected(sdk.validate_result, summary(), r)

    def test_skipped_failed_expected_failure(self):
        for state in ("Failed", "Skipped", "Expected Failure"):
            with self.subTest(state=state):
                r=result();case_nodes(r)[0]["result"]=state
                self.assert_rejected(sdk.validate_result, summary(), r)

    def test_crashed_test_without_duration(self):
        r=result();del case_nodes(r)[0]["duration"]
        self.assert_rejected(sdk.validate_result, summary(), r)

    def test_failure_node_in_nominal_pass(self):
        r=result();case_nodes(r)[0]["children"]=[{"nodeType":"Failure Message","name":"failure"}]
        self.assert_rejected(sdk.validate_result, summary(), r)

    def test_multiple_or_empty_destinations(self):
        for count in (0,2):
            s=summary();s["devicesAndConfigurations"] *= count
            self.assert_rejected(sdk.validate_result,s,result())

    def test_mismatched_destination_count(self):
        s=summary();s["devicesAndConfigurations"][0]["failedTests"]=1
        self.assert_rejected(sdk.validate_result,s,result())

    def test_missing_or_failed_summary(self):
        for key,value in (("result", "Failed"), ("failedTests",1), ("expectedFailures",1),
                          ("skippedTests",1),("totalTestCount",2)):
            s=summary();s[key]=value
            self.assert_rejected(sdk.validate_result,s,result())
        s=summary();del s["result"]
        self.assert_rejected(sdk.validate_result,s,result())

    def test_xctestrun_reused_with_exact_cli_filter(self):
        with tempfile.TemporaryDirectory() as d:
            root=pathlib.Path(d);app=root/"sdk_unittests.app"
            plugin=app/"PlugIns/sdk_unittests_module.xctest"
            plugin.mkdir(parents=True)
            host={"CFBundleIdentifier":"org.webrtc.test", "CFBundleExecutable":"sdk_unittests"}
            p=root/"test.xctestrun"
            sdk.write_xctestrun(p,app,host,plugin)
            module=plistlib.loads(p.read_bytes())["TestTargetName"]
            self.assertTrue(module["IsAppHostedTestBundle"])
            self.assertEqual(module["TestBundlePath"],"__TESTHOST__/PlugIns/sdk_unittests_module.xctest")
            self.assertEqual(module["TestingEnvironmentVariables"]["XCInjectBundleInto"],
                             "__TESTHOST__/sdk_unittests")
            self.assertNotIn("OnlyTestIdentifiers",module)
            before=p.read_bytes()
            argv=sdk.selected_test_command(p,"sim",root/"result.xcresult",sorted(sdk.EXPECTED))
            self.assertEqual(p.read_bytes(),before)
            self.assertEqual(set(a for a in argv if a.startswith("-only-testing:")),
                             {f"-only-testing:{sdk.TARGET}/{m}" for m in sdk.EXPECTED})
            self.assertNotIn("-test-iterations",argv)
            self.assert_rejected(sdk.selected_test_command,p,"sim",root/"result.xcresult",["wrong"])
            self.assert_rejected(sdk.selected_test_command,p,"sim",root/"result.xcresult",sorted(sdk.EXPECTED)+[sorted(sdk.EXPECTED)[0]])

    def test_wrong_enumerated_target(self):
        e=enumeration();e["values"][0]["children"][0]["name"]="OtherTarget"
        self.assert_rejected(sdk.validate_enumeration,e)

    def test_failure_diagnostics_retained_and_exposed(self):
        with tempfile.TemporaryDirectory() as temp:
            log=pathlib.Path(temp)/"command.log"
            out=io.StringIO()
            def fail(argv, stdout, stderr, **kwargs):
                stdout.write("synthetic stdout")
                stderr.write("synthetic error 64")
                raise subprocess.CalledProcessError(64,argv)
            with mock.patch.object(sdk.subprocess,"run",side_effect=fail), contextlib.redirect_stdout(out):
                with self.assertRaises(subprocess.CalledProcessError):
                    sdk.command(["synthetic"],log)
            self.assertIn("synthetic error 64",out.getvalue())
            self.assertEqual(log.read_text(),"synthetic stdout")
            self.assertEqual(pathlib.Path(str(log)+".stderr").read_text(),"synthetic error 64")

class RunnerFlowTests(unittest.TestCase):
    def exercise(self, fail=None):
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            hostout = root / "build"
            app = hostout / "sdk_unittests.app"
            plugin = app / "PlugIns/sdk_unittests_module.xctest"
            plugin.mkdir(parents=True)
            (app / "sdk_unittests").write_bytes(b"synthetic host")
            (plugin / "sdk_unittests_module").write_bytes(b"synthetic plugin")
            for folder, executable in ((app, "sdk_unittests"),
                                       (plugin, "sdk_unittests_module")):
                (folder / "Info.plist").write_bytes(plistlib.dumps(
                    {"CFBundleExecutable":executable,"CFBundleIdentifier":"test."+executable}))
            (hostout / "args.gn").write_text(
                'target_os = "ios"\ntarget_environment = "simulator"\ntarget_cpu = "arm64"\n')
            (hostout / "bin").mkdir()
            (hostout / "bin/run_sdk_unittests").touch()
            devdir = root / "Xcode.app/Contents/Developer"
            devdir.mkdir(parents=True)
            receipt = root / "receipt"
            sim = "11111111-2222-3333-4444-555555555555"
            commands = []

            def fake_output(argv, timeout=120):
                if argv == ["xcodebuild", "-version"]:
                    return "Xcode 26.6\nBuild version synthetic"
                if argv[-1] == "runtimes":
                    return json.dumps({"runtimes":[{"identifier":sdk.RUNTIME,"isAvailable":True}]})
                if argv[-1] == "devicetypes":
                    return json.dumps({"devicetypes":[{"identifier":sdk.DEVICE_TYPE}]})
                if argv[:3] == ["xcrun","simctl","create"]:
                    return sim
                raise AssertionError(argv)

            def fake_command(argv, capture_path=None, timeout=600):
                commands.append(argv)
                if "-enumerate-tests" in argv:
                    p = pathlib.Path(argv[argv.index("-test-enumeration-output-path")+1])
                    enum = enumeration()
                    if fail == "enum":
                        enum["values"]=[]
                    p.write_text(json.dumps(enum))
                elif argv[:2] == ["xcodebuild", "test-without-building"]:
                    if fail == "xcodebuild":
                        raise subprocess.CalledProcessError(65,argv)
                    plan = plistlib.loads(pathlib.Path(argv[argv.index("-xctestrun")+1]).read_bytes())
                    self.assertNotIn("OnlyTestIdentifiers",plan[sdk.TARGET])
                    self.assertEqual(set(a for a in argv if a.startswith("-only-testing:")),{f"-only-testing:{sdk.TARGET}/{m}" for m in sdk.EXPECTED})
                    self.assertNotIn("-test-iterations",argv)
                    self.assertEqual(argv[argv.index("-destination")+1],"id="+sim)
                    p = pathlib.Path(argv[argv.index("-resultBundlePath")+1])
                    p.mkdir()
                    (p/"Info.plist").write_bytes(plistlib.dumps({"synthetic":True}))
                elif argv[:4] == ["xcrun","xcresulttool","get","test-results"]:
                    doc = summary() if argv[4] == "summary" else result()
                    if fail == "missing" and argv[4] == "tests":
                        case_nodes(doc).pop()
                    capture_path.write_text(json.dumps(doc))
                elif argv[:3] == ["xcrun","simctl","delete"] and fail == "delete":
                    raise subprocess.CalledProcessError(1,argv)
                return None

            def fake_arm64(binary, log):
                log.write_text("synthetic Mach-O")
            with mock.patch.object(sdk.platform,"system",return_value="Darwin"), \
                    mock.patch.object(sdk.platform,"machine",return_value="arm64"), \
                    mock.patch.object(sdk,"XCODE",str(devdir)), \
                    mock.patch.dict(sdk.os.environ,{"DEVELOPER_DIR":str(devdir)}), \
                    mock.patch.object(sdk,"require_arm64",side_effect=fake_arm64), \
                    mock.patch.object(sdk,"output",side_effect=fake_output), \
                    mock.patch.object(sdk,"command",side_effect=fake_command), \
                    mock.patch.object(sdk.subprocess,"run") as cleanup, \
                    contextlib.redirect_stdout(io.StringIO()):
                if fail:
                    with self.assertRaises((RuntimeError, subprocess.CalledProcessError, KeyError)):
                        sdk.run(hostout,receipt)
                    self.assertFalse((receipt/"PASS.json").exists())
                else:
                    sdk.run(hostout,receipt)
                    passed=json.loads((receipt/"PASS.json").read_text())
                    self.assertEqual(set(passed["passed"]),sdk.EXPECTED)
                cleanup.assert_called_once_with(["xcrun","simctl","shutdown",sim],
                                                check=False,timeout=90)
            self.assertEqual(commands[-1],["xcrun","simctl","delete",sim])

    def test_synthetic_success_receipt(self):
        self.exercise()

    def test_synthetic_failures_no_pass_receipt(self):
        for fail in ("enum","xcodebuild","missing","delete"):
            with self.subTest(fail=fail):
                self.exercise(fail)

if __name__=="__main__":
    unittest.main(verbosity=2)
