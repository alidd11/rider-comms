// Staging-only native helper. No Expo registration, application target,
// production issuer/key configuration, native account access or transport.
import CryptoKit
import Foundation
import Security

enum NativePrivateAudience: String, Equatable {
    case rider = "com.ridercomms.app"
    case socialPreview = "com.ridercomms.social.dev"
}
enum NativePrivatePermission: String, Equatable {
    case openCore = "private_mls_open"
    case previewEpoch = "private_mls_preview"
    case installVoice = "private_voice_install"
}
struct NativeGrantContext: Equatable {
    let account: String
    let device: String
    let publicKey: Data
    let session: String
    let generation: UInt64
    let permission: NativePrivatePermission
}
struct VerifiedNativeSessionGrant: Equatable {
    let audience: NativePrivateAudience
    let context: NativeGrantContext
    let grantID: String
    let expiresAt: UInt64
}
enum NativeGrantRejection: Error {
    case unavailable
}

/// Native caller must construct context from actual authenticated, current
/// session and registered device custody, never JS-supplied arbitrary IDs.
/// The configured native bundle and per-product authority public key must
/// come from the verified signed app build; injection exists for fixtures.
/// This type is intentionally not a production bridge or issuer.
final class NativeSessionGrantVerifier {
    static let domain = "btslabs:private-native-session-grant:v1"
    private static let maxLifetime: UInt64 = 60
    private static let maxEnvelope = 4096
    private let lock = NSLock()
    private let audience: NativePrivateAudience
    private let authority: Curve25519.Signing.PublicKey
    private var lastGeneration: UInt64 = 0
    private struct Pending {
        let context: NativeGrantContext
        let nonce: String
        let deadline: TimeInterval
        var proofExpiresAt: UInt64? = nil
    }
    private struct Active {
        let grant: VerifiedNativeSessionGrant
        let deadline: TimeInterval
    }
    private var pending: Pending?
    private var active: Active?

    init(audience: NativePrivateAudience, nativeBundleID: String,
         pinnedAuthorityPublicKey: Data) throws {
        guard nativeBundleID == audience.rawValue, pinnedAuthorityPublicKey.count == 32,
              pinnedAuthorityPublicKey.contains(where: { $0 != 0 }),
              let authority = try? Curve25519.Signing.PublicKey(rawRepresentation: pinnedAuthorityPublicKey)
        else { throw NativeGrantRejection.unavailable }
        self.audience = audience
        self.authority = authority
    }

    private static func boundedID(_ value: String) -> Bool {
        (1...128).contains(value.utf8.count) && value.utf8.allSatisfy {
            (65...90).contains($0) || (97...122).contains($0) || (48...57).contains($0) || $0 == 45 || $0 == 95
        }
    }

    private static func canonicalUUID(_ value: String) -> Bool {
        let bytes = Array(value.utf8)
        guard bytes.count == 36 else { return false }
        return bytes.enumerated().allSatisfy { pair in
            let (offset, byte) = pair
            if [8, 13, 18, 23].contains(offset) { return byte == 45 }
            return (48...57).contains(byte) || (97...102).contains(byte)
        }
    }

    private static func canonicalDecimal(_ value: String) -> UInt64? {
        guard (1...19).contains(value.utf8.count),
              value.utf8.allSatisfy({ (48...57).contains($0) }),
              let number = UInt64(value), number <= UInt64(Int64.max),
              String(number) == value else { return nil }
        return number
    }

    private static func base64URL(_ bytes: Data) -> String {
        bytes.base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    private static func canonicalBytes32(_ value: String) -> Data? {
        guard value.utf8.count == 43, boundedID(value),
              let bytes = Data(base64Encoded: value.replacingOccurrences(of: "-", with: "+")
                .replacingOccurrences(of: "_", with: "/") + "="),
              bytes.count == 32, base64URL(bytes) == value else { return nil }
        return bytes
    }

    private static func valid(_ context: NativeGrantContext) -> Bool {
        boundedID(context.account) && canonicalUUID(context.device) &&
        context.publicKey.count == 32 && context.publicKey.contains(where: { $0 != 0 }) && boundedID(context.session) &&
        context.generation > 0 && context.generation <= UInt64(Int64.max)
    }

    private static func now() -> UInt64? {
        let time = Date().timeIntervalSince1970
        guard time.isFinite, time >= 0, time < Double(Int64.max) else { return nil }
        return UInt64(time)
    }

    private static func randomNonce() throws -> String {
        var bytes = Data(count: 32)
        let status = bytes.withUnsafeMutableBytes { (raw: UnsafeMutableRawBufferPointer) -> OSStatus in
            guard let pointer = raw.baseAddress else { return errSecParam }
            return SecRandomCopyBytes(kSecRandomDefault, raw.count, pointer)
        }
        guard status == errSecSuccess else { throw NativeGrantRejection.unavailable }
        return base64URL(bytes)
    }

    /// Begin a fresh native attempt after current authenticated session/device
    /// binding. Only nonce is output; no signing material or secret.
    /// A newer native generation fences previous pending/active grants.
    func begin(current: NativeGrantContext?) throws -> String {
        lock.lock()
        defer { lock.unlock() }
        guard let context = current, Self.valid(context), context.permission == .openCore,
              context.generation > lastGeneration
        else { throw NativeGrantRejection.unavailable }
        // Fence older grant before attempting entropy, even if entropy fails.
        pending = nil
        active = nil
        lastGeneration = context.generation
        let nonce = try Self.randomNonce()
        pending = Pending(context: context, nonce: nonce,
                          deadline: ProcessInfo.processInfo.systemUptime + TimeInterval(Self.maxLifetime))
        return nonce
    }

    // Pure exact wire formatting; no key, signing, or authorization occurs
    // here. Shared by the guarded native method and cross-language fixture.
    static func openProofTranscript(audience: NativePrivateAudience,
                                   context: NativeGrantContext, nonce: String,
                                   challengeID: String, challenge: String) throws -> Data {
        try JSONSerialization.data(withJSONObject: ["btslabs:private-native-session-proof:v1",
            audience.rawValue, context.account, context.device, base64URL(context.publicKey),
            nonce, context.session, String(context.generation), context.permission.rawValue,
            challengeID, challenge])
    }

    /// Sign only the fixed, one-use native open-core proof. The actual
    /// authenticated native session and device key must come from native
    /// custody, not arbitrary bridge arguments. Never return the key itself.
    /// A v1 grant has no exact group/epoch/roster commitment: preview and
    /// voice installation remain refused until a versioned scoped grant.
    func signOpenProof(current: NativeGrantContext?, challengeID: String,
                       challenge: String, serverSession: String,
                       serverPublicKey: String, expiresAt: Date,
                       deviceKey: Curve25519.Signing.PrivateKey) throws -> String {
        lock.lock()
        defer { lock.unlock() }
        guard let context = current, var attempt = pending,
              Self.valid(context), context.permission == .openCore,
              attempt.context == context, context.generation == lastGeneration,
              attempt.proofExpiresAt == nil, ProcessInfo.processInfo.systemUptime < attempt.deadline,
              Self.canonicalUUID(challengeID), Self.canonicalBytes32(challenge) != nil,
              serverSession == context.session,
              Self.canonicalBytes32(serverPublicKey) == context.publicKey,
              deviceKey.publicKey.rawRepresentation == context.publicKey,
              let now = Self.now(), expiresAt.timeIntervalSince1970 > Double(now),
              expiresAt.timeIntervalSince1970 <= Double(now) + TimeInterval(Self.maxLifetime + 1)
        else { throw NativeGrantRejection.unavailable }
        // Mark before signing; this exact attempt cannot sign a replacement
        // challenge, even if the operation throws or delivery is interrupted.
        pending = nil
        attempt.proofExpiresAt = UInt64(expiresAt.timeIntervalSince1970)
        let transcript = try Self.openProofTranscript(audience: audience, context: context,
            nonce: attempt.nonce, challengeID: challengeID, challenge: challenge)
        let signature = try deviceKey.signature(for: transcript)
        pending = attempt
        return Self.base64URL(signature)
    }

    /// Exact signed bytes: compact UTF8 JSON string array
    /// [domain,audience,account,device,publicKeyB64URL,nonceB64URL,session,
    /// generationDecimal,permission,issuedAtDecimal,expiresAtDecimal,grantUUID].
    /// Signed with pinned per-product Ed25519 authority, not the device signer.
    /// No JSON object normalization, generic signing method or JWT trust.
    func consume(envelope: Data, signature: Data,
                 current: NativeGrantContext?) throws -> VerifiedNativeSessionGrant {
        lock.lock()
        defer { lock.unlock() }
        guard let context = current, let pending = pending,
              Self.valid(context), context.permission == .openCore,
              let proofExpiry = pending.proofExpiresAt,
              pending.context == context, context.generation == lastGeneration,
              ProcessInfo.processInfo.systemUptime < pending.deadline,
              envelope.count > 0, envelope.count <= Self.maxEnvelope, signature.count == 64,
              authority.isValidSignature(signature, for: envelope),
              let fields = (try? JSONSerialization.jsonObject(with: envelope)) as? [String],
              fields.count == 12,
              let encoded = try? JSONSerialization.data(withJSONObject: fields), encoded == envelope,
              fields[0] == Self.domain, fields[1] == audience.rawValue,
              fields[2] == context.account, fields[3] == context.device,
              Self.canonicalBytes32(fields[4]) == context.publicKey,
              Self.canonicalBytes32(fields[5]) != nil, fields[5] == pending.nonce,
              fields[6] == context.session,
              Self.canonicalDecimal(fields[7]) == context.generation,
              fields[8] == context.permission.rawValue,
              let issued = Self.canonicalDecimal(fields[9]),
              let expiry = Self.canonicalDecimal(fields[10]),
              let now = Self.now(), issued <= now, expiry > now, expiry > issued,
              expiry - issued <= Self.maxLifetime, expiry <= proofExpiry,
              Self.canonicalUUID(fields[11])
        else { throw NativeGrantRejection.unavailable }
        let grant = VerifiedNativeSessionGrant(audience: audience, context: context,
                                               grantID: fields[11], expiresAt: expiry)
        // Consumed exactly once. Wall-clock and monotonic limits both apply.
        self.pending = nil
        active = Active(grant: grant, deadline: min(pending.deadline,
            ProcessInfo.processInfo.systemUptime + TimeInterval(expiry - now)))
        return grant
    }

    /// A verified grant is usable only with the exact still-current native
    /// context on this verifier. Call before every operation; native owner
    /// must independently check session revocation/authority/roster/epoch.
    private func currentLocked(_ grant: VerifiedNativeSessionGrant, current: NativeGrantContext?) -> Bool {
        guard let context = current, let active = active, active.grant == grant,
              context == grant.context, context.generation == lastGeneration,
              let now = Self.now(), now < grant.expiresAt,
              ProcessInfo.processInfo.systemUptime < active.deadline else { return false }
        return true
    }

    func isCurrent(_ grant: VerifiedNativeSessionGrant, current: NativeGrantContext?) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return currentLocked(grant, current: current)
    }

    // Synchronous native-only final consumer barrier. The operation must
    // never reenter this verifier, perform network I/O or return a secret.
    // Invalidation and this admitted copy are linearly ordered by the lock.
    func withCurrentGrant(_ grant: VerifiedNativeSessionGrant, current: NativeGrantContext?,
                          _ operation: () -> Void) throws {
        lock.lock()
        defer { lock.unlock() }
        guard currentLocked(grant, current: current) else { throw NativeGrantRejection.unavailable }
        operation()
    }

    /// Native logout, account switch, revocation, protected-data lock or
    /// failure fences all grants. Generation cannot be reset on this instance.
    func invalidate() {
        lock.lock()
        defer { lock.unlock() }
        pending = nil
        active = nil
    }
}
