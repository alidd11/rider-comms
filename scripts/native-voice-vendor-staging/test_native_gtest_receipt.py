import tempfile,unittest
from pathlib import Path
from check_native_gtest_receipt import verify,REQUIRED
class ReceiptTests(unittest.TestCase):
    def xml(self, mode='pass'):
        cases=[]
        for i,k in enumerate(sorted(REQUIRED)):
            name=k.split('.')[1]
            if mode=='missing' and i==0:continue
            status, result='run','completed'
            child=''
            if mode=='skip' and i==0:child='<skipped/>';result='skipped'
            if mode=='notrun' and i==0:status='notrun';result='suppressed'
            if mode=='casefailure' and i==0:child='<failure/>'
            x=f'<testcase name="{name}" status="{status}" result="{result}" time="0.015">{child}</testcase>'
            cases.append(x)
            if mode=='duplicate' and i==0:cases.append(x)
        failures=1 if mode=='summaryfailure' else 0
        return f'<testsuites tests="{len(cases)}" failures="{failures}" errors="0"><testsuite name="FrameCryptor">{"".join(cases)}</testsuite></testsuites>'
    def test_receipt(self):
        with tempfile.TemporaryDirectory() as td:
            p=Path(td)/'sample.xml'
            p.write_text(self.xml())
            self.assertEqual(set(verify(p)['requiredCompletedCases']),REQUIRED)
            for mode in ('missing','skip','notrun','casefailure','summaryfailure','duplicate'):
                with self.subTest(mode=mode):
                    p.write_text(self.xml(mode))
                    with self.assertRaises(ValueError):verify(p)
if __name__=='__main__':unittest.main()
