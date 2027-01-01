// Fixed cross-language fixture and actual nonce/proof state assertions only.
import CryptoKit
import Foundation

private enum MetadataSmokeFailure: Error { case check }
private func checkMetadata(_ condition: @autoclosure () -> Bool) throws {
    guard condition() else { throw MetadataSmokeFailure.check }
}
private func rejectMetadata(_ operation: () throws -> Void) throws {
    do { try operation() }
    catch NativeCommittedMetadataRejection.unavailable { return }
    throw MetadataSmokeFailure.check
}
private func decodeMetadata(_ value: String) throws -> Data {
    // All vectors are canonical unpadded base64url.
    let s = value.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    guard let data = Data(base64Encoded: s + String(repeating: "=", count: (4-s.count%4)%4)),
          NativeCommittedMetadataVerifier.b64(data) == value else { throw MetadataSmokeFailure.check }
    return data
}
private func metadataID(_ n: Int) -> String {
    "00000000-0000-4000-8000-" + String(format: "%012d",n)
}
private func repeatedMetadata(_ i: UInt8) -> Data { Data(repeating: i, count: 32) }
private func metadataISO(_ date: Date) -> String {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.calendar = Calendar(identifier: .gregorian)
    f.timeZone = TimeZone(secondsFromGMT: 0)
    f.dateFormat = "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'"
    return f.string(from: date)
}
func committedMetadataSmoke(markStage: (String) -> Void) throws -> String {
    markStage("committed-metadata-vector")
    let actor = try Curve25519.Signing.PrivateKey(rawRepresentation: repeatedMetadata(0x71))
    let recipient = try Curve25519.Signing.PrivateKey(rawRepresentation: repeatedMetadata(0x72))
    let third = try Curve25519.Signing.PrivateKey(rawRepresentation: repeatedMetadata(0x73))
    let authority = try Curve25519.Signing.PrivateKey(rawRepresentation: repeatedMetadata(0x74))
    let badAuthority = Curve25519.Signing.PrivateKey()
    let roster = [NativePinnedMetadataDevice(riderID: "synthetic-actor",deviceID: metadataID(201),publicKey: actor.publicKey.rawRepresentation),
                  NativePinnedMetadataDevice(riderID: "synthetic-recipient",deviceID: metadataID(202),publicKey: recipient.publicKey.rawRepresentation),
                  NativePinnedMetadataDevice(riderID: "synthetic-third",deviceID: metadataID(203),publicKey: third.publicKey.rawRepresentation)]
    try checkMetadata(NativeCommittedMetadataVerifier.b64(actor.publicKey.rawRepresentation) == CommittedMetadataVector.actorPublicKey)
    try checkMetadata(NativeCommittedMetadataVerifier.b64(recipient.publicKey.rawRepresentation) == CommittedMetadataVector.recipientPublicKey)
    try checkMetadata(NativeCommittedMetadataVerifier.b64(third.publicKey.rawRepresentation) == CommittedMetadataVector.thirdPublicKey)
    try checkMetadata(NativeCommittedMetadataVerifier.b64(authority.publicKey.rawRepresentation) == CommittedMetadataVector.authorityPublicKey)
    func current(nextRoster: [NativePinnedMetadataDevice]? = nil,
                 sessionID: String = metadataID(206),generation: UInt64 = 9,
                 role: NativeMetadataRecipientRole = .commit,nextEpoch: UInt64 = 4,
                 receiptNonce: String = NativeCommittedMetadataVerifier.b64(repeatedMetadata(0x38))) -> NativeCommittedMetadataContext {
        NativeCommittedMetadataContext(riderID: roster[1].riderID,deviceID: roster[1].deviceID,publicKey: roster[1].publicKey,
            sessionID: sessionID,nativeGeneration: generation,transitionID: metadataID(204),candidateDigest: repeatedMetadata(0x31),
            scopeKey: "ride:synthetic-ride",groupID: repeatedMetadata(0x32),baseEpoch: 3,nextEpoch: nextEpoch,applicationRevision: 5,
            accessGenerationDigest: repeatedMetadata(0x33),baseRoster: Array(roster.prefix(2)),nextRoster: nextRoster ?? roster,eligibleRoster: roster,
            contextDigest: repeatedMetadata(0x34),commitDigest: repeatedMetadata(0x35),welcomeDigest: repeatedMetadata(0x36),
            ackDigest: repeatedMetadata(0x37),actorDeviceID: roster[0].deviceID,recipientRole: role,receiptChallengeID: metadataID(205),
            receiptNonce: receiptNonce)
    }
    let verifier = try NativeCommittedMetadataVerifier(nativeBundleID: "com.ridercomms.app",pinnedReceiptKeyID: "synthetic-receipt-authority",
        pinnedReceiptPublicKey: authority.publicKey.rawRepresentation)
    try rejectMetadata {
        _ = try NativeCommittedMetadataVerifier(nativeBundleID: "com.ridercomms.social.dev",pinnedReceiptKeyID: "synthetic-receipt-authority",
            pinnedReceiptPublicKey: authority.publicKey.rawRepresentation)
    }
    let reusedAuthority = try NativeCommittedMetadataVerifier(nativeBundleID: "com.ridercomms.app",pinnedReceiptKeyID: "synthetic-receipt-authority",
        pinnedReceiptPublicKey: actor.publicKey.rawRepresentation)
    let wire = try decodeMetadata(CommittedMetadataVector.receiptWire)
    let sig = try decodeMetadata(CommittedMetadataVector.receiptSignature)
    let now = Date(timeIntervalSince1970: 1893553460) // 2030-01-02T03:04:20.000Z
    let nonce = NativeCommittedMetadataVerifier.b64(repeatedMetadata(0x39))
    let context = current()
    let binding = try verifier.verifyBinding(current: context,receipt: wire,receiptSignature: sig,nativeNonce: nonce,now: now)
    let expectedScope = try decodeMetadata(CommittedMetadataVector.scopeWire)
    try checkMetadata(binding.wire == expectedScope && binding.digest == CommittedMetadataVector.bindingDigest)
    let challenge = NativeCommittedMetadataVerifier.b64(repeatedMetadata(0x3a))
    let proof = try NativeCommittedMetadataVerifier.proofTranscript(bindingDigest: binding.digest,challengeID: metadataID(207),challenge: challenge,
        expiresAt: "2030-01-02T03:05:00.000Z")
    let expectedProof = try decodeMetadata(CommittedMetadataVector.proof)
    let proofSig = try recipient.signature(for: proof)
    let backendProofSignature = try decodeMetadata(CommittedMetadataVector.proofSignature)
    try checkMetadata(proof == expectedProof)
    try checkMetadata(recipient.publicKey.isValidSignature(backendProofSignature, for: proof))
    try checkMetadata(recipient.publicKey.isValidSignature(proofSig, for: proof))
    try checkMetadata(!actor.publicKey.isValidSignature(proofSig, for: proof))
    var wrongProof = proof; wrongProof.append(0x20)
    try checkMetadata(!recipient.publicKey.isValidSignature(backendProofSignature, for: wrongProof))
    try checkMetadata(!recipient.publicKey.isValidSignature(proofSig, for: wrongProof))

    markStage("committed-metadata-rejections")
    // Canonically re-encoded and genuinely signed wrong metadata still fails.
    guard let receiptFields = try JSONSerialization.jsonObject(with: wire) as? [Any] else { throw MetadataSmokeFailure.check }
    for (index, changed) in [(0,"wrong-domain"),(1,"bad-key-id"),(2,metadataID(211)),(3,nonce),
        (4,"ride:other"),(5,nonce),(6,"03"),(7,"5"),(8,"6"),(9,nonce),(10,nonce),(11,nonce),(12,nonce),
        (13,nonce),(14,nonce),(15,nonce),(16,nonce),(17,"2030-01-02T03:04:21.000Z"),(18,"2030-01-02T03:19:06.000Z"),
        (19,"other-rider"),(20,metadataID(211)),(21,"welcome"),(22,nonce),(23,metadataID(211)),(24,nonce)] {
        var changedFields = receiptFields
        changedFields[index] = changed
        let changedWire = try JSONSerialization.data(withJSONObject: changedFields)
        try rejectMetadata { _ = try verifier.verifyBinding(current: context,receipt: changedWire,
            receiptSignature: authority.signature(for: changedWire),nativeNonce: nonce,now: now) }
    }
    try rejectMetadata { _ = try verifier.verifyBinding(current: current(nextRoster: Array(roster.reversed())),receipt: wire,receiptSignature: sig,nativeNonce: nonce,now: now) }
    try rejectMetadata { _ = try verifier.verifyBinding(current: current(nextRoster: [roster[0],roster[1],roster[1]]),receipt: wire,receiptSignature: sig,nativeNonce: nonce,now: now) }
    try rejectMetadata { _ = try verifier.verifyBinding(current: current(nextRoster: Array(roster.prefix(2))),receipt: wire,receiptSignature: sig,nativeNonce: nonce,now: now) }
    try rejectMetadata { _ = try verifier.verifyBinding(current: current(role: .welcome),receipt: wire,receiptSignature: sig,nativeNonce: nonce,now: now) }
    try rejectMetadata { _ = try verifier.verifyBinding(current: current(nextEpoch: 5),receipt: wire,receiptSignature: sig,nativeNonce: nonce,now: now) }
    try rejectMetadata { _ = try verifier.verifyBinding(current: current(receiptNonce: nonce),receipt: wire,receiptSignature: sig,nativeNonce: nonce,now: now) }
    try rejectMetadata { _ = try verifier.verifyBinding(current: context,receipt: wire,receiptSignature: badAuthority.signature(for: wire),nativeNonce: nonce,now: now) }
    try rejectMetadata { _ = try reusedAuthority.verifyBinding(current: context,receipt: wire,receiptSignature: actor.signature(for: wire),nativeNonce: nonce,now: now) }
    try rejectMetadata { _ = try verifier.verifyBinding(current: context,receipt: wire,receiptSignature: sig,nativeNonce: nonce+"=",now: now) }
    try rejectMetadata { _ = try verifier.verifyBinding(current: context,receipt: wire,receiptSignature: sig,nativeNonce: nonce,now: now.addingTimeInterval(900)) }
    var padded = wire; padded.append(0x20)
    try rejectMetadata { _ = try verifier.verifyBinding(current: context,receipt: padded,receiptSignature: authority.signature(for: padded),nativeNonce: nonce,now: now) }

    markStage("committed-metadata-live-proof")
    // Actual stateful path, wall-clock fixture freshly signed by synthetic key.
    let liveNow = Date()
    var liveFields = receiptFields
    liveFields[17] = metadataISO(liveNow.addingTimeInterval(-2))
    liveFields[18] = metadataISO(liveNow.addingTimeInterval(120))
    let liveWire = try JSONSerialization.data(withJSONObject: liveFields)
    let liveSignature = try authority.signature(for: liveWire)
    try rejectMetadata { _ = try verifier.begin(current: nil,receipt: liveWire,receiptSignature: liveSignature) }
    let liveNonce = try verifier.begin(current: context,receipt: liveWire,receiptSignature: liveSignature)
    let liveBinding = try verifier.verifyBinding(current: context,receipt: liveWire,receiptSignature: liveSignature,nativeNonce: liveNonce,now: Date())
    let expiresAt = metadataISO(Date().addingTimeInterval(30))
    try rejectMetadata { _ = try verifier.signCommittedMetadataProof(current: current(sessionID:"wrong-session"),
        bindingDigest: liveBinding.digest,challengeID: metadataID(207),challenge: challenge,expiresAt: expiresAt,deviceKey: recipient) }
    try rejectMetadata { _ = try verifier.signCommittedMetadataProof(current: context,bindingDigest: binding.digest,
        challengeID: metadataID(207),challenge: challenge,expiresAt: expiresAt,deviceKey: recipient) }
    try rejectMetadata { _ = try verifier.signCommittedMetadataProof(current: context,bindingDigest: liveBinding.digest,
        challengeID: metadataID(207),challenge: challenge,expiresAt: expiresAt,deviceKey: actor) }
    try rejectMetadata { _ = try verifier.signCommittedMetadataProof(current: context,bindingDigest: liveBinding.digest,
        challengeID: metadataID(207),challenge: challenge,expiresAt: metadataISO(Date().addingTimeInterval(61)),deviceKey: recipient) }
    let actualProof = try verifier.signCommittedMetadataProof(current: context,bindingDigest: liveBinding.digest,challengeID: metadataID(207),
        challenge: challenge,expiresAt: expiresAt,deviceKey: recipient)
    let actualWire = try NativeCommittedMetadataVerifier.proofTranscript(bindingDigest: liveBinding.digest,challengeID: metadataID(207),
        challenge: challenge,expiresAt: expiresAt)
    let actualSignature = try decodeMetadata(actualProof)
    try checkMetadata(actualSignature.count == 64 && recipient.publicKey.isValidSignature(actualSignature, for: actualWire))
    try checkMetadata(!actor.publicKey.isValidSignature(actualSignature, for: actualWire))
    var alteredLiveProof = actualWire; alteredLiveProof.append(0x20)
    try checkMetadata(!recipient.publicKey.isValidSignature(actualSignature, for: alteredLiveProof))
    try rejectMetadata { _ = try verifier.signCommittedMetadataProof(current: context,bindingDigest: liveBinding.digest,challengeID: metadataID(207),
        challenge: challenge,expiresAt: expiresAt,deviceKey: recipient) }
    try rejectMetadata { _ = try verifier.begin(current: context,receipt: liveWire,receiptSignature: liveSignature) }
    let newer = current(generation: 10)
    _ = try verifier.begin(current: newer,receipt: liveWire,receiptSignature: liveSignature)
    verifier.invalidate()
    try rejectMetadata { _ = try verifier.signCommittedMetadataProof(current: newer,bindingDigest: liveBinding.digest,challengeID: metadataID(207),
        challenge: challenge,expiresAt: expiresAt,deviceKey: recipient) }
    return NativeCommittedMetadataVerifier.b64(proofSig) // fixed synthetic vector only
}
