// Staging-only, ordinary Swift code. No Expo/RN registration, production
// authority keys, generic signing bridge, installed-state or transport grant.
import CryptoKit
import Foundation
import Security

enum NativeCommittedMetadataRejection: Error { case unavailable }
enum NativeMetadataRecipientRole: String, Equatable { case sponsor, commit, welcome }
struct NativePinnedMetadataDevice: Equatable {
    let riderID: String
    let deviceID: String
    let publicKey: Data
}

/// Every field comes from native current authenticated identity and the
/// independently verified candidate/ACK/roster context, never a JS receipt.
struct NativeCommittedMetadataContext: Equatable {
    let riderID: String
    let deviceID: String
    let publicKey: Data
    let sessionID: String
    let nativeGeneration: UInt64
    let transitionID: String
    let candidateDigest: Data
    let scopeKey: String
    let groupID: Data
    let baseEpoch: UInt64
    let nextEpoch: UInt64
    let applicationRevision: UInt64
    let accessGenerationDigest: Data
    let baseRoster: [NativePinnedMetadataDevice]
    let nextRoster: [NativePinnedMetadataDevice]
    let eligibleRoster: [NativePinnedMetadataDevice]
    let contextDigest: Data
    let commitDigest: Data
    let welcomeDigest: Data?
    let ackDigest: Data
    let actorDeviceID: String
    let recipientRole: NativeMetadataRecipientRole
    let receiptChallengeID: String
    let receiptNonce: String
}

final class NativeCommittedMetadataVerifier {
    static let audience = "com.ridercomms.app"
    static let purpose = "private_mls_committed_metadata"
    private let authority: Curve25519.Signing.PublicKey
    private let keyID: String
    private let lock = NSLock()
    private var lastGeneration: UInt64 = 0

    /// A signed receipt is metadata, NOT proof the local MLS epoch is installed.
    struct Binding: Equatable {
        let wire: Data
        let digest: String
        let receiptExpiry: Date
    }
    private struct Pending {
        let context: NativeCommittedMetadataContext
        let binding: Binding
        let deadline: TimeInterval
    }
    private var pending: Pending?

    init(nativeBundleID: String, pinnedReceiptKeyID: String, pinnedReceiptPublicKey: Data) throws {
        guard nativeBundleID == Self.audience, Self.identifier(pinnedReceiptKeyID),
              Self.key(pinnedReceiptPublicKey),
              let authority = try? Curve25519.Signing.PublicKey(rawRepresentation: pinnedReceiptPublicKey) else {
            throw NativeCommittedMetadataRejection.unavailable
        }
        self.authority = authority
        self.keyID = pinnedReceiptKeyID
    }

    private static let maxCounter = UInt64(Int64.max)
    private static func identifier(_ s: String) -> Bool {
        (1...128).contains(s.utf8.count) && s.utf8.allSatisfy {
            (65...90).contains($0) || (97...122).contains($0) || (48...57).contains($0) || $0 == 45 || $0 == 95
        }
    }
    private static func uuid(_ s: String) -> Bool {
        let b = Array(s.utf8)
        return b.count == 36 && b.enumerated().allSatisfy { i, c in
            [8,13,18,23].contains(i) ? c == 45 : ((48...57).contains(c) || (97...102).contains(c))
        }
    }
    static func b64(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
    private static func bytes32(_ s: String) -> Bool {
        guard s.utf8.count == 43, identifier(s), let data = Data(base64Encoded: s.replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/") + "=") else { return false }
        return data.count == 32 && b64(data) == s
    }
    private static func key(_ data: Data) -> Bool {
        data.count == 32 && data.contains(where: { $0 != 0 })
    }
    private static func digest(_ data: Data) -> Data { Data(SHA256.hash(data: data)) }
    private static func json(_ array: [Any]) throws -> Data {
        guard let data = try? JSONSerialization.data(withJSONObject: array, options: [.withoutEscapingSlashes])
        else { throw NativeCommittedMetadataRejection.unavailable }
        return data
    }
    private static func timestamp(_ s: String) -> Date? {
        let b = Array(s.utf8)
        guard b.count == 24, b.enumerated().allSatisfy({ i, c in
            switch i {
            case 4,7: return c == 45
            case 10: return c == 84
            case 13,16: return c == 58
            case 19: return c == 46
            case 23: return c == 90
            default: return (48...57).contains(c)
            }
        }) else { return nil }
        // Exact JS Date.toISOString form; no alternate offsets or fractions.
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.timeZone = TimeZone(secondsFromGMT: 0)
        f.dateFormat = "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'"
        f.isLenient = false
        guard let date = f.date(from: s), f.string(from: date) == s else { return nil }
        return date
    }
    private static func randomNonce() throws -> String {
        var bytes = Data(count: 32)
        let result = bytes.withUnsafeMutableBytes { raw -> OSStatus in
            guard let p = raw.baseAddress else { return errSecParam }
            return SecRandomCopyBytes(kSecRandomDefault, raw.count, p)
        }
        guard result == errSecSuccess else { throw NativeCommittedMetadataRejection.unavailable }
        return b64(bytes)
    }
    private static func validRoster(_ roster: [NativePinnedMetadataDevice], min: Int, authority: Data) -> Bool {
        (min...20).contains(roster.count) &&
        roster.allSatisfy { identifier($0.riderID) && uuid($0.deviceID) && key($0.publicKey) && $0.publicKey != authority } &&
        Set(roster.map { $0.deviceID }).count == roster.count &&
        Set(roster.map { $0.publicKey }).count == roster.count &&
        roster.map { $0.deviceID } == roster.map { $0.deviceID }.sorted()
    }
    private static func rosterFields(_ roster: [NativePinnedMetadataDevice]) -> [[String]] {
        roster.map { [$0.riderID, $0.deviceID, b64($0.publicKey)] }
    }
    private static func rosterDigest(_ roster: [NativePinnedMetadataDevice]) throws -> Data {
        digest(try json(["rider-comms:private-device-group-roster:v1", rosterFields(roster)]))
    }
    private static func scopeValid(_ context: NativeCommittedMetadataContext) -> Bool {
        let fields = context.scopeKey.split(separator: ":", omittingEmptySubsequences: false).map(String.init)
        if fields.count == 2, fields[0] == "ride" { return identifier(fields[1]) }
        if fields.count == 3, fields[0] == "friend" {
            return identifier(fields[1]) && identifier(fields[2]) && fields[1] < fields[2] &&
                (context.riderID == fields[1] || context.riderID == fields[2]) &&
                Set(context.eligibleRoster.map { $0.riderID }) == Set(fields.dropFirst())
        }
        return false
    }

    // Pure check used for deterministic cross-language fixture. The real begin
    // path calls it with an internally generated nonce/clock; no signing here.
    func verifyBinding(current c: NativeCommittedMetadataContext, receipt: Data, receiptSignature: Data,
                       nativeNonce: String, now: Date) throws -> Binding {
        let authorityKey = authority.rawRepresentation
        let own = NativePinnedMetadataDevice(riderID: c.riderID, deviceID: c.deviceID, publicKey: c.publicKey)
        let digestFields = [c.candidateDigest,c.accessGenerationDigest,c.contextDigest,c.commitDigest,c.ackDigest]
        guard Self.identifier(c.riderID), Self.uuid(c.deviceID), Self.key(c.publicKey), c.publicKey != authorityKey,
              Self.identifier(c.sessionID), c.nativeGeneration > 0, c.nativeGeneration <= Self.maxCounter,
              Self.uuid(c.transitionID), (16...64).contains(c.groupID.count), Self.scopeValid(c),
              c.baseEpoch < Self.maxCounter, c.nextEpoch == c.baseEpoch + 1,
              c.applicationRevision <= Self.maxCounter, digestFields.allSatisfy({ $0.count == 32 }),
              c.welcomeDigest == nil || c.welcomeDigest?.count == 32,
              Self.uuid(c.actorDeviceID), Self.uuid(c.receiptChallengeID), Self.bytes32(c.receiptNonce), Self.bytes32(nativeNonce),
              Self.validRoster(c.baseRoster, min: 1, authority: authorityKey),
              Self.validRoster(c.nextRoster, min: 2, authority: authorityKey),
              Self.validRoster(c.eligibleRoster, min: 2, authority: authorityKey),
              c.nextRoster.contains(own),
              c.nextRoster.allSatisfy({ c.eligibleRoster.contains($0) }),
              c.baseRoster.contains(where: { $0.deviceID == c.actorDeviceID }),
              c.nextRoster.contains(where: { $0.deviceID == c.actorDeviceID }),
              receipt.count > 0, receipt.count <= 8192, receiptSignature.count == 64,
              authority.isValidSignature(receiptSignature, for: receipt),
              let fields = (try? JSONSerialization.jsonObject(with: receipt)) as? [Any], fields.count == 25,
              let promotedText = fields[17] as? String, let expiryText = fields[18] as? String,
              let promoted = Self.timestamp(promotedText), let expiry = Self.timestamp(expiryText),
              promoted <= now, now < expiry, expiry > promoted, expiry.timeIntervalSince(promoted) <= 900 else {
            throw NativeCommittedMetadataRejection.unavailable
        }
        let role: NativeMetadataRecipientRole = c.deviceID == c.actorDeviceID ? .sponsor :
            (c.baseRoster.contains(own) ? .commit : .welcome)
        guard c.recipientRole == role,
              c.baseRoster.first(where: { $0.deviceID == c.actorDeviceID }) ==
                c.nextRoster.first(where: { $0.deviceID == c.actorDeviceID }) else {
            throw NativeCommittedMetadataRejection.unavailable
        }
        // Same immutable device ID never silently changes identity/key.
        for old in c.baseRoster {
            if let retained = c.nextRoster.first(where: { $0.deviceID == old.deviceID }), retained != old {
                throw NativeCommittedMetadataRejection.unavailable
            }
        }
        let payloadDigest: Data
        if role == .welcome {
            guard let welcome = c.welcomeDigest else { throw NativeCommittedMetadataRejection.unavailable }
            payloadDigest = welcome
        } else { payloadDigest = c.commitDigest }
        let baseDigest = Self.b64(try Self.rosterDigest(c.baseRoster))
        let nextDigest = Self.b64(try Self.rosterDigest(c.nextRoster))
        let eligibleDigest = Self.b64(try Self.rosterDigest(c.eligibleRoster))
        let welcomeField: Any
        if let welcome = c.welcomeDigest { welcomeField = Self.b64(welcome) } else { welcomeField = NSNull() }
        let exactReceipt = try Self.json(["rider-comms:private-mls-metadata-receipt:v1",keyID,c.transitionID,
            Self.b64(c.candidateDigest),c.scopeKey,Self.b64(c.groupID),String(c.baseEpoch),String(c.nextEpoch),
            String(c.applicationRevision),Self.b64(c.accessGenerationDigest),baseDigest,nextDigest,eligibleDigest,
            Self.b64(c.contextDigest),Self.b64(c.commitDigest),welcomeField,Self.b64(c.ackDigest),promotedText,
            expiryText,c.riderID,c.deviceID,c.recipientRole.rawValue,Self.b64(payloadDigest),c.receiptChallengeID,c.receiptNonce])
        guard exactReceipt == receipt else { throw NativeCommittedMetadataRejection.unavailable }
        var signedReceipt = receipt
        signedReceipt.append(receiptSignature)
        let wire = try Self.json(["btslabs:private-committed-metadata-scope:v1",Self.audience,Self.purpose,c.riderID,c.deviceID,
            Self.b64(c.publicKey),c.sessionID,c.transitionID,Self.b64(c.candidateDigest),c.scopeKey,Self.b64(c.groupID),
            String(c.nextEpoch),String(c.applicationRevision),Self.b64(c.accessGenerationDigest),nextDigest,eligibleDigest,
            Self.b64(c.contextDigest),Self.rosterFields(c.nextRoster),c.recipientRole.rawValue,Self.b64(Self.digest(signedReceipt)),
            nativeNonce,String(c.nativeGeneration),expiryText])
        return Binding(wire: wire,digest: Self.b64(Self.digest(wire)),receiptExpiry: expiry)
    }

    /// The caller may send this nonce to the staged lookup. No proof until its
    /// response exactly matches independently reconstructed native metadata.
    func begin(current: NativeCommittedMetadataContext?, receipt: Data, receiptSignature: Data) throws -> String {
        lock.lock(); defer { lock.unlock() }
        guard let c = current, c.nativeGeneration > lastGeneration, c.nativeGeneration <= Self.maxCounter else {
            throw NativeCommittedMetadataRejection.unavailable
        }
        pending = nil
        lastGeneration = c.nativeGeneration
        let nonce = try Self.randomNonce()
        let binding = try verifyBinding(current: c, receipt: receipt, receiptSignature: receiptSignature, nativeNonce: nonce, now: Date())
        pending = Pending(context: c,binding: binding,deadline: ProcessInfo.processInfo.systemUptime + 60)
        return nonce
    }

    static func proofTranscript(bindingDigest: String, challengeID: String, challenge: String, expiresAt: String) throws -> Data {
        guard bytes32(bindingDigest), uuid(challengeID), bytes32(challenge), timestamp(expiresAt) != nil else {
            throw NativeCommittedMetadataRejection.unavailable
        }
        return try json(["btslabs:private-committed-metadata-scope-proof:v1",bindingDigest,challengeID,challenge,expiresAt])
    }

    /// Narrow proof only; not a V2 grant request or generic signer. Device key
    /// injection is a fixture seam; actual app custody/bridge is not wired.
    /// No local assertion server accepted it, installed state, or transport.
    func signCommittedMetadataProof(current: NativeCommittedMetadataContext?,
                                    bindingDigest: String, challengeID: String, challenge: String, expiresAt: String,
                                    deviceKey: Curve25519.Signing.PrivateKey) throws -> String {
        lock.lock(); defer { lock.unlock() }
        guard let c = current, let p = pending, p.context == c, c.nativeGeneration == lastGeneration,
              deviceKey.publicKey.rawRepresentation == c.publicKey,
              ProcessInfo.processInfo.systemUptime < p.deadline, p.binding.digest == bindingDigest,
              let expiry = Self.timestamp(expiresAt), expiry <= p.binding.receiptExpiry else {
            throw NativeCommittedMetadataRejection.unavailable
        }
        let now = Date()
        guard expiry > now, expiry.timeIntervalSince(now) <= 60, now < p.binding.receiptExpiry else {
            throw NativeCommittedMetadataRejection.unavailable
        }
        let transcript = try Self.proofTranscript(bindingDigest: bindingDigest,challengeID: challengeID,challenge: challenge,expiresAt: expiresAt)
        // Consume before performing any signing, even if the signer fails.
        pending = nil
        return try Self.b64(deviceKey.signature(for: transcript))
    }

    /// Logout/account switch/rekey/protected-data loss invalidates pending
    /// proof. Generation never rewinds on this instance.
    func invalidate() {
        lock.lock(); defer { lock.unlock() }
        pending = nil
    }
}
