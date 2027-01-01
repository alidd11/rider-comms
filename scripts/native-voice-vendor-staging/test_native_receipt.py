import tempfile
import unittest
from pathlib import Path
import xml.etree.ElementTree as ET
from native_receipt import REQUIRED, verify

class GateTests(unittest.TestCase):
    def fixture(self, group, mode):
        names = sorted(REQUIRED[group])
        suites={}
        for name in names:
            suite, case=name.rsplit(".",1)
            suites.setdefault(suite,[]).append(case)
        listing="Running main() from gtest_main.cc\n"
        root=ET.Element("testsuites", tests=str(len(names)), failures="0", errors="0", skipped="0")
        for suite, cases in suites.items():
            listing += suite+".  # TypeParam = test\n" + "".join("  "+case+"  # GetParam() = 0\n" for case in cases)
            node=ET.SubElement(root,"testsuite",name=suite,tests=str(len(cases)),failures="0",errors="0")
            for case in cases:
                ET.SubElement(node,"testcase",name=case,status="run",result="completed",time="0.01")
        first=root.find("testsuite/testcase")
        suite=root.find("testsuite")
        if mode=="missing_registration": listing=listing.replace("  "+first.get("name"),"  NotTheRequiredCase",1)
        elif mode=="missing_result":
            suite.remove(first);suite.set("tests",str(len(suite)));root.set("tests",str(len(names)-1))
        elif mode=="skipped":
            first.set("result","skipped");ET.SubElement(first,"skipped");root.set("skipped","1")
        elif mode=="notrun": first.set("status","notrun");first.set("result","suppressed")
        elif mode=="hidden_failure": ET.SubElement(first,"failure")
        elif mode=="summary_failure": root.set("failures","1")
        elif mode=="suite_failure": suite.set("failures","1")
        elif mode=="duplicate_result": suite.append(first)
        elif mode=="duplicate_registration": listing += suite.get("name")+".\n  "+first.get("name")+"\n"
        elif mode=="count_mismatch": root.set("tests","999")
        elif mode=="fake_registration": listing="diagnostic "+names[0]+"\n"+listing.replace("  "+first.get("name"),"  NotTheRequiredCase",1)
        elif mode=="wrong_suite": suite.set("name","Similar"+suite.get("name"))
        elif mode=="zero": root.set("tests","0")
        return listing, ET.tostring(root)
    def test_groups(self):
        for group in REQUIRED:
            with tempfile.TemporaryDirectory() as td:
                a,b=Path(td)/"registration",Path(td)/"result.xml"
                for mode in ("pass","missing_registration","missing_result","skipped","notrun","hidden_failure","summary_failure","suite_failure","duplicate_result","duplicate_registration","count_mismatch","fake_registration","wrong_suite","zero"):
                    with self.subTest(group=group,mode=mode):
                        listing,xml=self.fixture(group,mode)
                        a.write_text(listing);b.write_bytes(xml)
                        if mode=="pass":
                            got=verify(group,a,b)
                            self.assertEqual(set(got["requiredCompletedCases"]),REQUIRED[group])
                        else:
                            with self.assertRaises(ValueError): verify(group,a,b)
    def test_each_required_case_must_execute_and_be_registered(self):
        for group, required in REQUIRED.items():
            for name in required:
                with self.subTest(group=group,name=name), tempfile.TemporaryDirectory() as td:
                    a,b=Path(td)/"registration",Path(td)/"result.xml"
                    listing,xml=self.fixture(group,"pass")
                    a.write_text(listing)
                    suite_name,case_name=name.rsplit(".",1)
                    root=ET.fromstring(xml)
                    suite=next(s for s in root.findall("testsuite") if s.get("name")==suite_name)
                    case=next(c for c in suite.findall("testcase") if c.get("name")==case_name)
                    case.set("status","notrun");case.set("result","suppressed")
                    b.write_bytes(ET.tostring(root))
                    with self.assertRaises(ValueError):verify(group,a,b)
                    a.write_text(listing.replace("  "+case_name+"  #","  NotRequired  #",1))
                    b.write_bytes(xml)
                    with self.assertRaises(ValueError):verify(group,a,b)
    def test_real_runner_filters_select_every_gate_case(self):
        import fnmatch, re
        runner=Path(__file__).with_name("hosted-vendor-check.sh").read_text()
        filters=re.findall(r"--gtest_filter='([^']+)'",runner)
        self.assertEqual(len(filters),len(REQUIRED))
        for group in REQUIRED:
            eligible=[f for f in filters if all(any(fnmatch.fnmatchcase(n,p) for p in f.split(":")) for n in REQUIRED[group])]
            self.assertEqual(len(eligible),1,group)
    def test_peer_both_sdp_parameterizations_required(self):
        self.assertEqual(len(REQUIRED["peer"]),4)
        self.assertTrue(any(x.endswith("/0") for x in REQUIRED["peer"]))
        self.assertTrue(any(x.endswith("/1") for x in REQUIRED["peer"]))

if __name__=="__main__": unittest.main(verbosity=2)
