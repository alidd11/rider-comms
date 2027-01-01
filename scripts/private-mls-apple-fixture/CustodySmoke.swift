// Test-only Apple Security/Keychain fixture. All identities and keys are
// synthetic, using a unique account; no production app or account touched.
import CryptoKit
import Foundation
import Security
import Darwin
import RiderPrivateMLSFFI

private enum CustodySmokeFailure: Error { case check }
private func requireCustody(_ flag: @autoclosure () -> Bool) throws {
    guard flag() else { throw CustodySmokeFailure.check }
}
private func rejectCustody(_ action: () throws -> Void) throws {
    do { try action() } catch NativeGrantRejection.unavailable { return }
    throw CustodySmokeFailure.check
}
private func custodyB64(_ data: Data) -> String {
    data.base64EncodedString().replacingOccurrences(of: "+", with: "-")
        .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
}

private final class CustodyCallbackContext {
    let store: NativeMlsStorageCustody
    let verifier: NativeSessionGrantVerifier
    let grant: VerifiedNativeSessionGrant
    let context: NativeGrantContext
    let signer: Curve25519.Signing.PrivateKey
    let thread = pthread_self()
    init(store: NativeMlsStorageCustody, verifier: NativeSessionGrantVerifier,
         grant: VerifiedNativeSessionGrant, context: NativeGrantContext,
         signer: Curve25519.Signing.PrivateKey) {
        self.store = store; self.verifier = verifier; self.grant = grant
        self.context = context; self.signer = signer
    }
    var identity: [String: Any] {
        ["rider_id": context.account, "device_id": context.device,
         "public_key": Array(context.publicKey), "active": true]
    }
}
private func custodyContext(_ raw: UnsafeMutableRawPointer?) -> CustodyCallbackContext? {
    guard let raw = raw else { return nil }
    let value = Unmanaged<CustodyCallbackContext>.fromOpaque(raw).takeUnretainedValue()
    guard pthread_equal(value.thread, pthread_self()) != 0,
          value.verifier.isCurrent(value.grant, current: value.context) else { return nil }
    return value
}
private func custodyBytes(_ ptr: UnsafePointer<UInt8>?, _ count: Int) -> Data? {
    guard count >= 0, count <= 1_048_576 else { return nil }
    if count == 0 { return Data() }
    guard let ptr = ptr else { return nil }
    return Data(bytes: ptr, count: count)
}
private func custodyReply(_ value: Data, _ out: UnsafeMutablePointer<UInt8>?, _ cap: Int,
                          _ length: UnsafeMutablePointer<Int>?) -> Int32 {
    guard value.count <= cap, let out = out, let length = length else { return 1 }
    value.copyBytes(to: out, count: value.count)
    length.pointee = value.count
    return 0
}
private let actualKeychainCallback: rc_mls_callback = { raw, req, count, _, wireCount, out, cap, length in
    guard let f = custodyContext(raw), wireCount == 0,
          let request = custodyBytes(req, count), let length = length else { return 1 }
    do {
        try f.store.copyStorageKey(request: request, current: f.context, grant: f.grant,
            verifier: f.verifier, out: out, capacity: cap)
        length.pointee = 32
        return 0
    } catch { return 1 }
}
private let custodySignerCallback: rc_mls_callback = { raw, req, count, wire, wireCount, out, cap, length in
    guard let f = custodyContext(raw), custodyBytes(req, count) == Data("rider-native-mls-sign-v1".utf8),
          let bytes = custodyBytes(wire, wireCount), let signature = try? f.signer.signature(for: bytes),
          f.verifier.isCurrent(f.grant, current: f.context) else { return 1 }
    return custodyReply(signature, out, cap, length)
}
private let custodyDeviceCallback: rc_mls_callback = { raw, req, count, _, wireCount, out, cap, length in
    guard let f = custodyContext(raw), wireCount == 0, let request = custodyBytes(req, count),
          let op = (try? JSONSerialization.jsonObject(with: request)) as? [String: Any],
          op["op"] as? String == "device", op["device_id"] as? String == f.context.device,
          let reply = try? JSONSerialization.data(withJSONObject: f.identity) else { return 1 }
    return custodyReply(reply, out, cap, length)
}

/// The fixture intentionally uses the actual Security API in a disposable
/// Apple simulator. A failed Keychain call fails the hosted gate; there is no
/// mock storage bypass. The helper is not a production Keychain integration.
func custodySmoke(directory: URL, markStage: (String) -> Void) throws {
    markStage("keychain-custody-grant")
    let deviceKey = Curve25519.Signing.PrivateKey()
    let issuer = Curve25519.Signing.PrivateKey()
    let audience = NativePrivateAudience.rider
    let context = NativeGrantContext(account: "fixture-" + UUID().uuidString.lowercased(),
        device: UUID().uuidString.lowercased(), publicKey: deviceKey.publicKey.rawRepresentation,
        session: UUID().uuidString.lowercased(), generation: 1, permission: .openCore)
    let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "uk.co.btslabs.private-mls.storage.v1." + audience.rawValue,
        kSecAttrAccount as String: context.account + ":" + context.device,
        kSecAttrSynchronizable as String: false]
    // Delete only this unique synthetic fixture item. Fresh disposable
    // simulator is mandatory; no production deletion helper is provided.
    defer { _ = SecItemDelete(query as CFDictionary) }
    let verifier = try NativeSessionGrantVerifier(audience: audience, nativeBundleID: audience.rawValue,
        pinnedAuthorityPublicKey: issuer.publicKey.rawRepresentation)
    let nonce = try verifier.begin(current: context)
    let now = UInt64(Date().timeIntervalSince1970)
    _ = try verifier.signOpenProof(current: context, challengeID: UUID().uuidString.lowercased(),
        challenge: custodyB64(Data(repeating: 0x62, count: 32)), serverSession: context.session,
        serverPublicKey: custodyB64(context.publicKey), expiresAt: Date(timeIntervalSince1970: TimeInterval(now + 45)),
        deviceKey: deviceKey)
    let envelope = try JSONSerialization.data(withJSONObject: [NativeSessionGrantVerifier.domain,
        audience.rawValue, context.account, context.device, custodyB64(context.publicKey), nonce,
        context.session, "1", context.permission.rawValue, String(now), String(now + 40), UUID().uuidString.lowercased()])
    let grant = try verifier.consume(envelope: envelope, signature: issuer.signature(for: envelope), current: context)
    let store = try NativeMlsStorageCustody(audience: audience, nativeBundleID: audience.rawValue)
    let social = try NativeMlsStorageCustody(audience: .socialPreview, nativeBundleID: NativePrivateAudience.socialPreview.rawValue)
    func request(_ create: Any, account: String? = nil) throws -> Data {
        try JSONSerialization.data(withJSONObject: ["rider_id": account ?? context.account,
            "device_id": context.device, "create": create])
    }
    var output = Array(repeating: UInt8(0xA5), count: 32)
    defer { for i in output.indices { output[i] = 0 } }
    func use(_ data: Data, custody: NativeMlsStorageCustody? = nil) throws {
        let selected = custody ?? store
        try output.withUnsafeMutableBufferPointer { pointer in
            try selected.copyStorageKey(request: data, current: context, grant: grant,
                verifier: verifier, out: pointer.baseAddress, capacity: pointer.count)
        }
    }
    markStage("keychain-custody-reject")
    let reopen = try request(false), create = try request(true)
    try rejectCustody { try use(reopen) }  // absent key must not generate
    try rejectCustody { try use(try request(1)) }  // integer is not Boolean
    try rejectCustody { try use(try request(true, account: "different-rider")) }
    try rejectCustody { try use(create, custody: social) }
    try requireCustody(output.allSatisfy { $0 == 0xA5 })
    // Exercise the real linked Rust MLS core with the exact native storage
    // callback, not just independent Keychain reads. The test only supplies
    // device authority, never group or transport authority.
    let callbacks = CustodyCallbackContext(store: store, verifier: verifier, grant: grant,
        context: context, signer: deviceKey)
    let retained = Unmanaged.passRetained(callbacks)
    defer { retained.release() }
    let cb = rc_mls_callbacks(context: retained.toOpaque(), storage_key: actualKeychainCallback,
        signer: custodySignerCallback, authority: custodyDeviceCallback)
    let db = directory.appendingPathComponent("keychain-fixture.sqlite")
    let path = Data(db.path.utf8)
    let identity = try JSONSerialization.data(withJSONObject: callbacks.identity)
    func open(_ create: UInt8) -> rc_mls_result {
        path.withUnsafeBytes { p in identity.withUnsafeBytes { i in
            rc_mls_open(p.bindMemory(to: UInt8.self).baseAddress, p.count,
                i.bindMemory(to: UInt8.self).baseAddress, i.count, create, cb)
        }}
    }
    var handle: UInt64 = 0
    defer { if handle != 0 { _ = rc_mls_destroy(handle) } }
    markStage("keychain-custody-create")
    let created = open(1)
    try requireCustody(created.status == 0 && created.handle != 0)
    handle = created.handle
    markStage("keychain-custody-read")
    try use(reopen)
    let expectedDigest = SHA256.hash(data: Data(output))
    try requireCustody(output.contains { $0 != 0 })
    markStage("keychain-custody-duplicate")
    output = Array(repeating: UInt8(0xA5), count: 32)
    try rejectCustody { try use(create) } // creation cannot replace key
    try requireCustody(output.allSatisfy { $0 == 0xA5 })
    markStage("keychain-custody-reopen-key")
    let reopenedStore = try NativeMlsStorageCustody(audience: audience, nativeBundleID: audience.rawValue)
    try use(reopen, custody: reopenedStore)
    try requireCustody(SHA256.hash(data: Data(output)) == expectedDigest)
    try requireCustody(rc_mls_destroy(handle).status == 0)
    handle = 0
    markStage("keychain-custody-reopen-db")
    let reopened = open(0)
    try requireCustody(reopened.status == 0 && reopened.handle != 0)
    handle = reopened.handle
    markStage("keychain-custody-db-encryption")
    let encrypted = try Data(contentsOf: db)
    try requireCustody(encrypted.count >= 16 && encrypted.prefix(16) != Data("SQLite format 3\0".utf8))
    markStage("keychain-custody-keypackage")
    let keyPackageRequest = Data("{\"op\":\"key_package\"}".utf8)
    let held = keyPackageRequest.withUnsafeBytes { r in
        rc_mls_call(handle, r.bindMemory(to: UInt8.self).baseAddress, r.count, nil, 0)
    }
    try requireCustody(held.status == 0 && held.handle != 0 && held.length > 0)
    output = Array(repeating: UInt8(0xA5), count: 32)
    markStage("keychain-custody-revocation")
    verifier.invalidate()
    var heldBytes = [UInt8](repeating: 0xA5, count: held.length)
    let rejected = heldBytes.withUnsafeMutableBufferPointer { p in
        rc_mls_buffer_copy(held.handle, p.baseAddress, p.count)
    }
    try requireCustody(rejected.status != 0 && heldBytes.allSatisfy { $0 == 0xA5 })
    try requireCustody(rc_mls_destroy(handle).status == 0)
    handle = 0
    try rejectCustody { try use(reopen) }
    try requireCustody(output.allSatisfy { $0 == 0xA5 })
    markStage("keychain-custody-delete")
    try requireCustody(SecItemDelete(query as CFDictionary) == errSecSuccess)
}
