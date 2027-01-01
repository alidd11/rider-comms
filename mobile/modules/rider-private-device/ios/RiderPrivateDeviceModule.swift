import CryptoKit
import ExpoModulesCore
import Foundation
import Security

private let protocolName = "rider-comms:private-device-bootstrap:v1"
private let directoryProtocolName = "rider-comms:private-device-directory:v1"
private let keyPackageProtocolName = "rider-comms:private-device-key-package:v2"
private let keychainService = "uk.co.btslabs.rider-comms.private-device.v1"

private enum CustodyError: Error {
  case invalidInput
  case keyMissing
  case keyUnavailable
}

private extension Data {
  var base64URL: String {
    base64EncodedString().replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
  }
}

private func accountIsValid(_ account: String) -> Bool {
  account.range(of:  #"\A[A-Za-z0-9_-]{1,128}\z"#, options: .regularExpression) != nil
}

private func uuidIsValid(_ uuid: String) -> Bool {
  uuid.range(of: #"\A[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z"#, options: .regularExpression) != nil
}

private func challengeIsValid(_ challenge: String) -> Bool {
  guard challenge.range(of:  #"\A[A-Za-z0-9_-]{43}\z"#, options: .regularExpression) != nil,
    let bytes = Data(base64Encoded: challenge.replacingOccurrences(of: "-", with: "+")
      .replacingOccurrences(of: "_", with: "/") + "="),
    bytes.count == 32 else { return false }
  return bytes.base64URL == challenge
}

private func canonicalGroupId(_ value: String) -> Bool {
  guard value.utf8.count <= 86,
    value.range(of: #"\A[A-Za-z0-9_-]+\z"#, options: .regularExpression) != nil,
    value.utf8.count % 4 != 1 else { return false }
  let padded = value.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    + String(repeating: "=", count: (4 - value.utf8.count % 4) % 4)
  guard let bytes = Data(base64Encoded: padded), (16...64).contains(bytes.count) else { return false }
  return bytes.base64URL == value
}

private func validKeyPackageFields(_ account: String, _ fields: [String]) -> Bool {
  guard accountIsValid(account), fields.count == 14 else { return false }
  let operation = fields[0], kind = fields[1], contextId = fields[2], groupId = fields[3], baseEpoch = fields[4]
  let publisher = fields[5], publisherDevice = fields[6], claimant = fields[7], claimantDevice = fields[8]
  guard operation == "publish" || operation == "claim", kind == "friend" || kind == "ride",
    accountIsValid(contextId), canonicalGroupId(groupId),
    baseEpoch.range(of: #"\A(0|[1-9][0-9]{0,18})\z"#, options: .regularExpression) != nil,
    let epoch = Int64(baseEpoch), epoch < Int64.max,
    accountIsValid(publisher), accountIsValid(claimant), publisher != claimant,
    uuidIsValid(publisherDevice), uuidIsValid(claimantDevice), publisherDevice != claimantDevice,
    challengeIsValid(fields[9]), uuidIsValid(fields[10]),
    fields[11].range(of: #"\A(0|[1-9][0-9]{0,18})\z"#, options: .regularExpression) != nil,
    Int64(fields[11]) != nil,
    uuidIsValid(fields[12]), challengeIsValid(fields[13]),
    kind != "friend" || contextId == publisher,
    account == (operation == "publish" ? publisher : claimant) else { return false }
  return true
}

private func keyQuery(_ account: String) -> [String: Any] {
  [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: keychainService,
    kSecAttrAccount as String: account,
    kSecAttrSynchronizable as String: false,
  ]
}

private func loadKey(_ account: String) throws -> Curve25519.Signing.PrivateKey? {
  var query = keyQuery(account)
  query[kSecReturnData as String] = true
  query[kSecMatchLimit as String] = kSecMatchLimitOne
  var result: CFTypeRef?
  let status = SecItemCopyMatching(query as CFDictionary, &result)
  if status == errSecItemNotFound { return nil }
  // Never treat locked or otherwise inaccessible storage as a missing key.
  guard status == errSecSuccess, let raw = result as? Data, raw.count == 32,
        let key = try? Curve25519.Signing.PrivateKey(rawRepresentation: raw)
    else { throw CustodyError.keyUnavailable }
  return key
}

private func prepareKey(_ account: String) throws -> Curve25519.Signing.PrivateKey {
  if let key = try loadKey(account) { return key }
  let key = Curve25519.Signing.PrivateKey()
  var item = keyQuery(account)
  item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
  item[kSecValueData as String] = key.rawRepresentation
  let status = SecItemAdd(item as CFDictionary, nil)
  // Never overwrite. A concurrent add wins, but the returned key still
  // needs to be read successfully from the actual Keychain.
  guard status == errSecSuccess || status == errSecDuplicateItem,
        let stored = try loadKey(account)
    else { throw CustodyError.keyUnavailable }
  return stored
}

public final class RiderPrivateDeviceModule: Module {
  private let custodyLock = NSLock()

  public func definition() -> ModuleDefinition {
    Name("RiderPrivateDevice")
    // Explicit bootstrap operation only. Signing never creates/replaces a key.
    AsyncFunction("prepareBootstrapKey") { (account: String, promise: Promise) in
      self.custodyLock.lock()
      defer { self.custodyLock.unlock() }
      do {
        guard accountIsValid(account) else { throw CustodyError.invalidInput }
        let key = try prepareKey(account)
        promise.resolve(key.publicKey.rawRepresentation.base64URL)
      } catch {
        promise.reject("PRIVATE_DEVICE_UNAVAILABLE", "Private device identity is unavailable.")
      }
    }
    AsyncFunction("signBootstrapChallenge") { (account: String, challenge: String, promise: Promise) in
      self.custodyLock.lock()
      defer { self.custodyLock.unlock() }
      do {
        guard accountIsValid(account), challengeIsValid(challenge) else { throw CustodyError.invalidInput }
        guard let key = try loadKey(account) else { throw CustodyError.keyMissing }
        let publicKey = key.publicKey.rawRepresentation.base64URL
        // Account, challenge and public key use validated ASCII alphabets; this
        // compact JSON array matches the backend JSON.stringify transcript.
        let transcript = try JSONSerialization.data(withJSONObject: [protocolName, account, challenge, publicKey])
        let signature = try key.signature(for: transcript).base64URL
        promise.resolve(["publicKey": publicKey, "signature": signature])
      } catch {
        promise.reject("PRIVATE_DEVICE_UNAVAILABLE", "Private device identity is unavailable.")
      }
    }
    // A distinct proof operation, never a general signing interface.
    AsyncFunction("signDirectoryChallenge") { (account: String, deviceId: String, kind: String,
        targetId: String, challengeId: String, nonce: String, expectedPublicKey: String, promise: Promise) in
      self.custodyLock.lock()
      defer { self.custodyLock.unlock() }
      do {
        guard accountIsValid(account), uuidIsValid(deviceId),
          kind == "friend" || kind == "ride", accountIsValid(targetId),
          uuidIsValid(challengeId), challengeIsValid(nonce), challengeIsValid(expectedPublicKey)
          else { throw CustodyError.invalidInput }
        guard let key = try loadKey(account) else { throw CustodyError.keyMissing }
        guard key.publicKey.rawRepresentation.base64URL == expectedPublicKey else { throw CustodyError.invalidInput }
        let transcript = try JSONSerialization.data(withJSONObject:
          [directoryProtocolName, account, deviceId, kind, targetId, challengeId, nonce])
        let signature = try key.signature(for: transcript).base64URL
        promise.resolve(["publicKey": key.publicKey.rawRepresentation.base64URL, "signature": signature])
      } catch {
        promise.reject("PRIVATE_DEVICE_UNAVAILABLE", "Private device identity is unavailable.")
      }
    }
    // This signature authorizes only the exact public KeyPackage reservation
    // challenge. It does not generate MLS keys, grant an epoch, or sign payloads.
    AsyncFunction("signKeyPackageChallengeV2") { (account: String, fields: [String],
        expectedPublicKey: String, promise: Promise) in
      self.custodyLock.lock()
      defer { self.custodyLock.unlock() }
      do {
        guard validKeyPackageFields(account, fields), challengeIsValid(expectedPublicKey)
          else { throw CustodyError.invalidInput }
        guard let key = try loadKey(account) else { throw CustodyError.keyMissing }
        guard key.publicKey.rawRepresentation.base64URL == expectedPublicKey else { throw CustodyError.invalidInput }
        let transcript = try JSONSerialization.data(withJSONObject:
          [keyPackageProtocolName, fields[0], account] + Array(fields.dropFirst()))
        let signature = try key.signature(for: transcript).base64URL
        promise.resolve(["publicKey": key.publicKey.rawRepresentation.base64URL, "signature": signature])
      } catch {
        promise.reject("PRIVATE_DEVICE_UNAVAILABLE", "Private device identity is unavailable.")
      }
    }
  }
}
