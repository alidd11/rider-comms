// Test-only standalone application. All identities, keys and authority are
// ephemeral fixtures. Never add this source to a production app target.
import Foundation
import UIKit
import CryptoKit
import Darwin
import RiderPrivateMLSFFI

private enum Failure: Error { case check }
private func require(_ value: @autoclosure () -> Bool) throws {
    guard value() else { throw Failure.check }
}
private final class Fixture {
    let signer = Curve25519.Signing.PrivateKey()
    let rider = "synthetic-apple-fixture"
    let device = "00000000-0000-4000-8000-000000000041"
    let group = Array("synthetic-apple-group".utf8)
    var key: [UInt8] = Array(repeating: 41, count: 32)
    let owner = pthread_self()
    var keyCalls = 0
    var record: [String: Any] {
        ["rider_id": rider, "device_id": device, "public_key": Array(signer.publicKey.rawRepresentation), "active": true]
    }
}
private func bytes(_ ptr: UnsafePointer<UInt8>?, _ length: Int) -> Data? {
    guard length >= 0, length <= 1_048_576 else { return nil }
    if length == 0 { return Data() }
    guard let ptr = ptr else { return nil }
    return Data(bytes: ptr, count: length)
}
private func object(_ ptr: UnsafePointer<UInt8>?, _ length: Int) -> [String: Any]? {
    guard length <= 4096, let data = bytes(ptr, length) else { return nil }
    return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
}
private func reply(_ data: Data, _ out: UnsafeMutablePointer<UInt8>?, _ cap: Int, _ length: UnsafeMutablePointer<Int>?) -> Int32 {
    guard data.count <= cap, let length = length else { return 1 }
    if !data.isEmpty {
        guard let out = out else { return 1 }
        data.copyBytes(to: out, count: data.count)
    }
    length.pointee = data.count
    return 0
}
private func fixture(_ ctx: UnsafeMutableRawPointer?) -> Fixture? {
    guard let ctx = ctx else { return nil }
    let f = Unmanaged<Fixture>.fromOpaque(ctx).takeUnretainedValue()
    guard pthread_equal(pthread_self(), f.owner) != 0 else { return nil }
    return f
}
private let storage: rc_mls_callback = { ctx, req, count, _, wireCount, out, cap, length in
    guard let f = fixture(ctx), wireCount == 0, let data = object(req, count),
          data["rider_id"] as? String == f.rider, data["device_id"] as? String == f.device,
          data["create"] is Bool, f.key.count == 32 else { return 1 }
    f.keyCalls += 1
    return reply(Data(f.key), out, cap, length)
}
private let signing: rc_mls_callback = { ctx, req, count, wire, wireCount, out, cap, length in
    guard let f = fixture(ctx), bytes(req, count) == Data("rider-native-mls-sign-v1".utf8),
          let content = bytes(wire, wireCount), let signature = try? f.signer.signature(for: content) else { return 1 }
    return reply(signature, out, cap, length)
}
private let rejectedVoiceInstaller: rc_mls_voice_installer = { _, _, _, _, _, _, _ in 1 }
private let authority: rc_mls_callback = { ctx, req, count, _, wireCount, out, cap, length in
    guard let f = fixture(ctx), wireCount == 0, let data = object(req, count),
          let op = data["op"] as? String else { return 1 }
    let result: Any
    switch op {
    case "device":
        guard data["device_id"] as? String == f.device else { return 1 }
        result = f.record
    case "live_epoch", "roster", "can_stage":
        guard let group = data["group"] as? [Int], group == f.group.map({ Int($0) }) else { return 1 }
        if op == "live_epoch" { result = 0 }
        else {
            guard data["epoch"] as? Int == 0 else { return 1 }
            result = op == "roster" ? [f.device] as Any : true
        }
    default:
        return 1
    }
    guard let output = try? JSONSerialization.data(withJSONObject: result, options: [.fragmentsAllowed]) else { return 1 }
    return reply(output, out, cap, length)
}
private func smoke(directory: URL) throws {
    let f = Fixture()
    let ctx = Unmanaged.passRetained(f)
    defer { ctx.release() }
    let cb = rc_mls_callbacks(context: ctx.toOpaque(), storage_key: storage, signer: signing, authority: authority)
    let db = directory.appendingPathComponent("fixture.sqlite")
    let path = Data(db.path.utf8)
    let identity = try JSONSerialization.data(withJSONObject: f.record)
    func open(_ create: UInt8) -> rc_mls_result {
        path.withUnsafeBytes { p in identity.withUnsafeBytes { i in
            rc_mls_open(p.bindMemory(to: UInt8.self).baseAddress, p.count,
                        i.bindMemory(to: UInt8.self).baseAddress, i.count, create, cb)
        }}
    }
    func call(_ h: UInt64, _ object: [String: Any]) throws -> rc_mls_result {
        let request = try JSONSerialization.data(withJSONObject: object)
        return request.withUnsafeBytes { r in
            rc_mls_call(h, r.bindMemory(to: UInt8.self).baseAddress, r.count, nil, 0)
        }
    }
    func take(_ result: rc_mls_result) throws -> [UInt8] {
        try require(result.status == 0 && result.length > 0 && result.length <= 1_048_576 && result.handle != 0)
        defer { _ = rc_mls_buffer_destroy(result.handle) }
        var out = [UInt8](repeating: 0, count: result.length)
        let small = out.withUnsafeMutableBufferPointer { rc_mls_buffer_copy(result.handle, $0.baseAddress, $0.count - 1) }
        try require(small.status != 0)
        let copied = out.withUnsafeMutableBufferPointer { rc_mls_buffer_copy(result.handle, $0.baseAddress, $0.count) }
        try require(copied.status == 0)
        return out
    }

    var handle: UInt64 = 0
    defer { if handle != 0 { _ = rc_mls_destroy(handle) } }
    let created = open(1)
    try require(created.status == 0 && created.handle != 0)
    handle = created.handle
    // The separate versioned preview symbol must link on both Apple slices.
    // A malformed request cannot invoke candidate authority or return output.
    let malformedPreview = rc_mls_preview_v1(handle, nil, 0, nil, 0, authority)
    try require(malformedPreview.status != 0 && malformedPreview.handle == 0)
    // The committed-state status gate must link on both Apple slices and
    // cannot authorize empty metadata, even with a callback present.
    let malformedCommitted = rc_mls_verify_committed_context_v1(handle, nil, 0, authority)
    try require(malformedCommitted.status != 0 && malformedCommitted.handle == 0 && malformedCommitted.length == 0)
    // The versioned native-only installer must link but must not return
    // an owned buffer or invoke a valid install for malformed input.
    let malformedVoice = rc_mls_install_voice_epoch_v2(handle, nil, 0, authority, rejectedVoiceInstaller)
    try require(malformedVoice.status != 0 && malformedVoice.handle == 0 && malformedVoice.length == 0)
    let duplicate = open(1)
    if duplicate.status == 0 { _ = rc_mls_destroy(duplicate.handle); throw Failure.check }
    let c = try call(handle, ["op": "create_group", "group": f.group])
    try require(c.status == 0 && c.handle == 0)
    let package = try take(call(handle, ["op": "key_package"]))
    try require(!package.isEmpty)
    try require(rc_mls_destroy(handle).status == 0)
    handle = 0
    let encrypted = try Data(contentsOf: db)
    try require(encrypted.count >= 16)
    try require(encrypted.prefix(16) != Data("SQLite format 3\0".utf8))
    f.key = Array(repeating: 42, count: 32)
    let wrongKey = open(0)
    if wrongKey.status == 0 { _ = rc_mls_destroy(wrongKey.handle); throw Failure.check }
    f.key = Array(repeating: 41, count: 32)
    let reopened = open(0)
    try require(reopened.status == 0 && reopened.handle != 0 && reopened.handle != created.handle)
    handle = reopened.handle
    let duplicateGroup = try call(handle, ["op": "create_group", "group": f.group])
    try require(duplicateGroup.status != 0)
    let newPackage = try take(call(handle, ["op": "key_package"]))
    try require(newPackage != package)
    try require(f.keyCalls >= 3)
    try require(rc_mls_destroy(handle).status == 0)
    handle = 0
    try require(rc_mls_destroy(reopened.handle).status != 0)
}

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = UIViewController()
        window.makeKeyAndVisible()
        self.window = window
        // Main OS thread owns every ABI call and callback; no async/reentry.
        let fm = FileManager.default
        guard let documents = fm.urls(for: .documentDirectory, in: .userDomainMask).first else { return true }
        let marker = documents.appendingPathComponent("private-mls-result.txt")
        let dir = documents.appendingPathComponent("synthetic-" + UUID().uuidString, isDirectory: true)
        var success = false
        var stage = "protected-directory"
        do {
            try fm.createDirectory(at: dir, withIntermediateDirectories: false,
                                   attributes: [.protectionKey: FileProtectionType.complete])
            var protected = dir
            var settings = URLResourceValues()
            settings.isExcludedFromBackup = true
            try protected.setResourceValues(settings)
            stage = "session-grant"
            let grantVectorSignature = try grantSmoke { stage = $0 }
            stage = "committed-metadata"
            let metadataVectorSignature = try committedMetadataSmoke { stage = $0 }
            // Only signatures over published synthetic fixed-vector keys and
            // transcripts are exported for independent backend Node verification.
            // No live session/device/MLS/Keychain or authority material is exported.
            stage = "synthetic-vector-export"
            let signatures = try JSONSerialization.data(withJSONObject: ["grant": grantVectorSignature,
                "metadata": metadataVectorSignature], options: [.sortedKeys])
            try signatures.write(to: documents.appendingPathComponent("synthetic-vector-signatures.json"), options: .atomic)
            stage = "keychain-custody"
            try custodySmoke(directory: dir) { stage = $0 }
            stage = "mls-abi"
            try smoke(directory: dir)
            stage = "fixture-cleanup"
            try fm.removeItem(at: dir)
            success = true
        } catch {
            try? fm.removeItem(at: dir)
        }
        // Atomic marker only after actual runtime assertions and cleanup.
        // Only fixed, synthetic stage labels are emitted; never error payloads,
        // account data, MLS messages, storage keys or native authority material.
        let text = success ? "PRIVATE_MLS_SYNTHETIC_SMOKE_PASS\n" : "PRIVATE_MLS_SYNTHETIC_SMOKE_FAIL\nSTAGE=\(stage)\n"
        try? text.write(to: marker, atomically: true, encoding: .utf8)
        return true
    }
}
