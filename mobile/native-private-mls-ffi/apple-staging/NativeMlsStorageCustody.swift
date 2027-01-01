// Staging-only native Keychain implementation for the fixed MLS storage-key
// callback. Not registered in Expo or any production app/transport.
import CryptoKit
import Foundation
import Security
import CoreFoundation

final class NativeMlsStorageCustody {
    private let audience: NativePrivateAudience
    private let service: String
    private let lock = NSLock()

    init(audience: NativePrivateAudience, nativeBundleID: String) throws {
        guard nativeBundleID == audience.rawValue else { throw NativeGrantRejection.unavailable }
        self.audience = audience
        service = "uk.co.btslabs.private-mls.storage.v1." + audience.rawValue
    }

    private func keyQuery(_ context: NativeGrantContext) -> [String: Any] {
        // Bounded canonical account and device identifiers are verified by
        // the grant verifier. A separate service per native product prevents
        // accidental RIDER/Social Keychain namespace reuse.
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service,
         kSecAttrAccount as String: context.account + ":" + context.device,
         kSecAttrSynchronizable as String: false]
    }

    private func load(_ query: [String: Any]) throws -> Data? {
        var read = query
        read[kSecReturnData as String] = true
        read[kSecReturnAttributes as String] = true
        read[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(read as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        // Unavailable/locked/bad attributes are not missing keys. Never fall
        // back to a newly generated key or silently upgrade an insecure item.
        guard status == errSecSuccess, let item = result as? [String: Any],
              let accessible = item[kSecAttrAccessible as String] as? String,
              accessible == (kSecAttrAccessibleWhenUnlockedThisDeviceOnly as String),
              let bytes = item[kSecValueData as String] as? Data,
              bytes.count == 32, bytes.contains(where: { $0 != 0 })
        else { throw NativeGrantRejection.unavailable }
        return bytes
    }

    private func fresh(_ query: [String: Any]) throws -> Data {
        // Explicit new encrypted DB only; an existing key or interrupted
        // creation is not authorization to create a replacement database.
        var check = query
        check[kSecReturnAttributes as String] = true
        check[kSecMatchLimit as String] = kSecMatchLimitOne
        var attributes: CFTypeRef?
        guard SecItemCopyMatching(check as CFDictionary, &attributes) == errSecItemNotFound
        else { throw NativeGrantRejection.unavailable }
        var key = Data(count: 32)
        defer { key.resetBytes(in: 0..<key.count) }
        let status = key.withUnsafeMutableBytes { (bytes: UnsafeMutableRawBufferPointer) -> OSStatus in
            guard let pointer = bytes.baseAddress else { return errSecParam }
            return SecRandomCopyBytes(kSecRandomDefault, bytes.count, pointer)
        }
        guard status == errSecSuccess, key.contains(where: { $0 != 0 }) else {
            throw NativeGrantRejection.unavailable
        }
        var item = query
        item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        item[kSecValueData as String] = key
        // A race or partial previous create must fail, not overwrite/reuse.
        guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess,
              let stored = try load(query), stored == key else { throw NativeGrantRejection.unavailable }
        return stored
    }

    /// Fixed C-callback entry. Only the authenticated native operation owns
    /// this object and raw output pointer; it is not a generic JS key getter.
    /// A failed call does not mutate caller bytes. Foundation/Security may
    /// copy Data internally; explicit scratch clearing is best effort, not
    /// a claim of hardware-backed or process-memory extraction resistance.
    func copyStorageKey(request: Data, current: NativeGrantContext?,
                        grant: VerifiedNativeSessionGrant,
                        verifier: NativeSessionGrantVerifier,
                        out: UnsafeMutablePointer<UInt8>?, capacity: Int) throws {
        lock.lock()
        defer { lock.unlock() }
        guard let context = current, grant.audience == audience, context.permission == .openCore,
              verifier.isCurrent(grant, current: context), capacity == 32, let out = out,
              (1...4096).contains(request.count),
              let value = try JSONSerialization.jsonObject(with: request) as? [String: Any],
              Set(value.keys) == Set(["rider_id", "device_id", "create"]),
              value["rider_id"] as? String == context.account,
              value["device_id"] as? String == context.device,
              let rawBool = value["create"] as? NSNumber,
              CFGetTypeID(rawBool) == CFBooleanGetTypeID()
        else { throw NativeGrantRejection.unavailable }
        let query = keyQuery(context)
        var key: Data
        if rawBool.boolValue {
            key = try fresh(query)
        } else {
            guard let existing = try load(query) else { throw NativeGrantRejection.unavailable }
            key = existing
        }
        defer { key.resetBytes(in: 0..<key.count) }
        // Recheck the independently verified native session after accessing
        // Keychain. An orphan key after interruption requires explicit audited
        // recovery; this helper does not delete/replace or recreate it.
        try verifier.withCurrentGrant(grant, current: context) {
            key.copyBytes(to: out, count: 32)
        }
    }
}
