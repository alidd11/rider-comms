"""Private hosted native cryptor test result gate; no green on zero/skipped tests."""
import argparse
import hashlib
import json
from pathlib import Path
import xml.etree.ElementTree as ET
REQUIRED = {
    'FrameCryptor.StrictAudioRejectsDisabledClearMagicAndWrongEpoch',
    'FrameCryptor.StrictAudioNoSinkMeansNoLeaseOrGenericCompletion',
    'FrameCryptor.CopiesExplicitDiscardWhenNotReady',
}
def verify(path):
    root = ET.parse(path).getroot()
    if root.tag != 'testsuites':
        raise ValueError('Not a gtest XML result')
    if int(root.get('tests', '0')) <= 0 or int(root.get('failures', '0')) or int(root.get('errors', '0')):
        raise ValueError('No successful native gtest suite')
    passed = {}
    seen = set()
    for suite in root.findall('testsuite'):
        for case in suite.findall('testcase'):
            name = suite.get('name', '') + '.' + case.get('name', '')
            if name in seen:
                raise ValueError('Duplicate registration/result: '+name)
            seen.add(name)
            if (case.get('status') == 'run' and case.get('result') == 'completed'
                and not any(child.tag in ('failure', 'error', 'skipped') for child in case)):
                passed[name] = case.get('time', '')
    if not REQUIRED <= set(passed):
        raise ValueError('Required native tests not actually passed: '+str(sorted(REQUIRED-set(passed))))
    return {'nativeGtestXmlSha256':hashlib.sha256(path.read_bytes()).hexdigest(),
            'requiredCompletedCases':{k:passed[k] for k in sorted(REQUIRED)}}
if __name__ == '__main__':
    p=argparse.ArgumentParser()
    p.add_argument('xml',type=Path);p.add_argument('receipt',type=Path)
    a=p.parse_args()
    if a.receipt.exists():
        raise SystemExit('Refuse stale receipt')
    result=verify(a.xml)
    a.receipt.write_text(json.dumps(result, indent=2)+'\n')
