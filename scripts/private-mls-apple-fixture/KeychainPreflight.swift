// Disposable simulator-only preflight; no production identity, data, or keys.
import UIKit
import Foundation
import Security
private enum ProbeFailure: Error { case check }
@main final class KeychainPreflight: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = UIViewController(); window.makeKeyAndVisible(); self.window = window
        guard let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else {return true}
        let marker = documents.appendingPathComponent("keychain-platform-result.txt")
        var stage = "keychain-platform-start"; var passed = false
        // Unique, synthetic-only account. No kSecAttrAccessGroup override;
        // exercises the same default-group and accessibility API as custody.
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "uk.co.btslabs.private-mls-smoke.synthetic.preflight",
            kSecAttrAccount as String: UUID().uuidString.lowercased(), kSecAttrSynchronizable as String: false]
        defer { _ = SecItemDelete(query as CFDictionary) }
        func check(_ actual: OSStatus, _ expected: OSStatus, _ label: String) throws {
            guard actual == expected else {
                switch actual {
                case errSecMissingEntitlement: stage = label + "-missing-entitlement"
                case errSecInteractionNotAllowed: stage = label + "-interaction-not-allowed"
                case errSecNotAvailable: stage = label + "-not-available"
                case errSecItemNotFound: stage = label + "-not-found"
                case errSecDuplicateItem: stage = label + "-duplicate"
                case errSecParam: stage = label + "-param"
                default: stage = label + "-unexpected-status"
                }
                throw ProbeFailure.check
            }
        }
        var read = query; read[kSecReturnData as String] = true; read[kSecReturnAttributes as String] = true
        read[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let fixture = Data(repeating: 0x6d, count: 32)
        var add = query; add[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        add[kSecValueData as String] = fixture
        do {
            try check(SecItemCopyMatching(read as CFDictionary, &result), errSecItemNotFound, "keychain-platform-initial-read")
            try check(SecItemAdd(add as CFDictionary, nil), errSecSuccess, "keychain-platform-add")
            try check(SecItemCopyMatching(read as CFDictionary, &result), errSecSuccess, "keychain-platform-read")
            stage = "keychain-platform-attributes"
            guard let attributes = result as? [String:Any],
                let accessible = attributes[kSecAttrAccessible as String] as? String,
                accessible == (kSecAttrAccessibleWhenUnlockedThisDeviceOnly as String),
                let value = attributes[kSecValueData as String] as? Data, value == fixture else { throw ProbeFailure.check }
            try check(SecItemAdd(add as CFDictionary, nil), errSecDuplicateItem, "keychain-platform-duplicate")
            try check(SecItemDelete(query as CFDictionary), errSecSuccess, "keychain-platform-delete")
            try check(SecItemCopyMatching(read as CFDictionary, &result), errSecItemNotFound, "keychain-platform-final-read")
            passed = true
        } catch { }
        let output = passed ? "PRIVATE_MLS_KEYCHAIN_PLATFORM_PASS\n" : "PRIVATE_MLS_KEYCHAIN_PLATFORM_FAIL\nSTAGE=\(stage)\n"
        try? output.write(to: marker, atomically: true, encoding: .utf8)
        return true
    }
}
