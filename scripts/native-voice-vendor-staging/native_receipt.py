"""Strict evidence for the next isolated vendor gtest prerequisite (not E2EE).
Run only on actual hosted artifacts; fixtures exercise receipt parsing only."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import xml.etree.ElementTree as ET

REQUIRED = {
    "cryptor": frozenset({
        "CryptoOptionsTest.QuarantineDefaultOffCopiesAndCompares",
        "FrameCryptor.CopiesExplicitDiscardWhenNotReady",
        "FrameCryptor.StrictAudioRejectsDisabledClearMagicAndWrongEpoch",
        "FrameCryptor.StrictAudioNoSinkMeansNoLeaseOrGenericCompletion",
    }),
    "audio": frozenset({
        "AudioCaptureGenerationTest.DelayedFrameDoesNotCrossSenderReplacement",
        "AudioCaptureGenerationTest.DelayedFrameDoesNotCrossSameSenderReattach",
        "AudioAsyncShutdownTest.RetiredCompletionIsIgnored",
        "QuarantinedChannelSendTest.NoPlaintextOrTelephoneEventBeforeAuthority",
        "QuarantinedChannelSendTest.GenericTransformerCannotOpenAudio",
        "ChannelReceiveTest.QuarantineRejectsDirectAndGenericAudio",
        "ChannelSendFrameTransformerDelegateTest.QuarantineRejectsShortCircuitAndUnprovenCompletions",
        "ChannelReceiveFrameTransformerDelegateTest.QuarantineRejectsShortCircuitAndUnprovenCompletions",
    }),
    "modules": frozenset({
        "TaskQueuePacedSenderTest.PurgeReceiptExecutesOnQueueAndOnlyPurgesSet",
        "TaskQueuePacedSenderTest.PurgeReceiptRejectsInvalidAndDestroyedRequest",
        "RtpRtcpImpl2Test.StrictQuarantineCannotEnableRtpOrSendDirectly",
        "RtpSenderEgressTest.StrictQuarantineDropsAtEgressBeforeHistory",
        "FineBufferTest.FailedPullDiscardsPreGapPartialPlayout",
        "FineBufferTest.TransportErrorNeverReturnsStalePcm",
        "PacketRouterTest.LateRemovalCannotEraseReplacementSsrc",
        "PacketRouterTest.RemovesRegisteredAliasesNotReconfiguredSsrcs",
        "PacketRouterTest.RetiringModuleDiscardsOnlyItsPendingFec",
    }),
    "peer": frozenset({
        f"PeerConnectionInterfaceTest/PeerConnectionInterfaceTest.{test}/{param}"
        for test in ("StrictAudioQuarantineIsImmutable", "CannotConvertOrdinaryPeerToQuarantine")
        for param in (0, 1)
    }),
}

def parse_registration(path):
    registered = set()
    suite = None
    for line in path.read_text().splitlines():
        item = line.split("#", 1)[0].rstrip()
        if not item:
            continue
        if not line[0].isspace() and re.fullmatch(r"[A-Za-z0-9_/]+[.]", item):
            suite = item
        elif suite and line[0].isspace() and re.fullmatch(r"[A-Za-z0-9_/]+", item.strip()):
            name = suite + item.strip()
            if name in registered:
                raise ValueError(f"Duplicate registration: {name}")
            registered.add(name)
        else:
            # Ignore diagnostic/prologue lines, but never match them as test names.
            suite = None
    return registered

def count(element, key, *, optional=False):
    raw = element.get(key)
    if raw is None and optional:
        return None
    if raw is None or re.fullmatch(r"[0-9]+", raw) is None:
        raise ValueError(f"Invalid {element.tag} {key}: {raw}")
    return int(raw)

def verify_registration(group, registration):
    required = REQUIRED[group]
    registered = parse_registration(registration)
    if not required <= registered:
        raise ValueError(f"Missing exact registration: {sorted(required-registered)}")
    return registered

def verify(group, registration, xml):
    required = REQUIRED[group]
    registered = verify_registration(group, registration)
    root = ET.parse(xml).getroot()
    if root.tag != "testsuites" or count(root, "failures") or count(root, "errors"):
        raise ValueError("Invalid or failed native gtest summary")
    expected_count = count(root, "tests")
    seen = set()
    passed = set()
    skipped = set()
    for suite in root.findall("testsuite"):
        if count(suite, "failures", optional=True) or count(suite, "errors", optional=True):
            raise ValueError("Failed suite")
        cases = suite.findall("testcase")
        declared = count(suite, "tests", optional=True)
        if declared is not None and declared != len(cases):
            raise ValueError("Suite count mismatch")
        for case in cases:
            name = f"{suite.get('name', '')}.{case.get('name', '')}"
            if name in seen or name not in registered:
                raise ValueError(f"Duplicate or unregistered result: {name}")
            seen.add(name)
            if any(child.tag in {"failure", "error"} for child in case):
                raise ValueError(f"Failed case: {name}")
            if any(child.tag == "skipped" for child in case) or case.get("result") == "skipped":
                skipped.add(name)
            elif case.get("status") == "run" and case.get("result") == "completed":
                passed.add(name)
            elif case.get("status") == "notrun" and case.get("result") == "suppressed":
                # Disabled/filtered ordinary controls are recorded as not passed.
                pass
            else:
                raise ValueError(f"Unexpected case state: {name}")
    if expected_count <= 0 or expected_count != len(seen):
        raise ValueError("Root count mismatch")
    if not required <= passed:
        raise ValueError(f"Required native tests did not pass: {sorted(required-passed)}")
    declared_skipped = count(root, "skipped", optional=True)
    if declared_skipped is not None and declared_skipped != len(skipped):
        raise ValueError("Skipped count mismatch")
    return {
        "scope": "native vendor prerequisite only; not app or E2EE proof",
        "group": group,
        "registeredSha256": hashlib.sha256(registration.read_bytes()).hexdigest(),
        "xmlSha256": hashlib.sha256(xml.read_bytes()).hexdigest(),
        "requiredCompletedCases": sorted(required),
        "passedCount": len(passed),
        "skippedCount": len(skipped),
        "notRunCount": len(seen-passed-skipped),
    }

def main():
    p=argparse.ArgumentParser()
    p.add_argument("group", choices=REQUIRED)
    p.add_argument("registration", type=Path)
    p.add_argument("xml", type=Path, nargs="?")
    p.add_argument("receipt", type=Path, nargs="?")
    p.add_argument("--registration-only", action="store_true")
    args=p.parse_args()
    if args.registration_only:
        if args.xml or args.receipt: p.error("registration-only does not take XML or receipt")
        verify_registration(args.group, args.registration)
        print(f"Exact {args.group} native registrations found: {len(REQUIRED[args.group])}")
        return
    if not args.xml or not args.receipt: p.error("XML and receipt required")
    receipt = verify(args.group, args.registration, args.xml)
    with args.receipt.open("x", encoding="utf-8") as out:
        json.dump(receipt, out, indent=2)
        out.write("\n")

if __name__ == "__main__":
    main()
