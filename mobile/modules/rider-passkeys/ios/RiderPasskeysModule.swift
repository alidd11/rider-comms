import AuthenticationServices
import ExpoModulesCore
import Foundation
import UIKit

private extension Data {
  var base64URL: String {
    base64EncodedString().replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
  }

  init?(base64URL: String) {
    guard !base64URL.isEmpty, base64URL.range(of: "^[A-Za-z0-9_-]+$", options: .regularExpression) != nil else { return nil }
    var encoded = base64URL.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    encoded += String(repeating: "=", count: (4 - encoded.count % 4) % 4)
    self.init(base64Encoded: encoded)
  }
}

private final class RiderPasskeyRequest: NSObject, ASAuthorizationControllerDelegate,
  ASAuthorizationControllerPresentationContextProviding {
  private let window: UIWindow
  private let controller: ASAuthorizationController
  private let callback: ([String: Any]?) -> Void

  init(window: UIWindow, request: ASAuthorizationRequest, callback: @escaping ([String: Any]?) -> Void) {
    self.window = window
    self.controller = ASAuthorizationController(authorizationRequests: [request])
    self.callback = callback
    super.init()
    controller.delegate = self
    controller.presentationContextProvider = self
  }

  func start() { controller.performRequests() }

  func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor { window }

  func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
    if let registration = authorization.credential as? ASAuthorizationPlatformPublicKeyCredentialRegistration,
       let attestation = registration.rawAttestationObject {
      callback(envelope(id: registration.credentialID, response: [
        "clientDataJSON": registration.rawClientDataJSON.base64URL,
        "attestationObject": attestation.base64URL,
      ]))
    } else if let assertion = authorization.credential as? ASAuthorizationPlatformPublicKeyCredentialAssertion {
      callback(envelope(id: assertion.credentialID, response: [
        "clientDataJSON": assertion.rawClientDataJSON.base64URL,
        "authenticatorData": assertion.rawAuthenticatorData.base64URL,
        "signature": assertion.signature.base64URL,
        "userHandle": assertion.userID.base64URL,
      ]))
    } else { callback(nil) }
  }

  func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
    if (error as? ASAuthorizationError)?.code == .canceled { callback(["cancelled": true]) }
    else { callback(nil) }
  }

  private func envelope(id: Data, response: [String: String]) -> [String: Any] {
    ["type": "public-key", "id": id.base64URL, "rawId": id.base64URL, "response": response, "clientExtensionResults": [:]]
  }
}

public final class RiderPasskeysModule: Module {
  private var active: RiderPasskeyRequest?

  public func definition() -> ModuleDefinition {
    Name("RiderPasskeys")
    AsyncFunction("authorize") { (rpId: String, challenge: String, userID: String?, userName: String?, promise: Promise) in
      guard self.active == nil,
            let viewController = self.appContext?.utilities?.currentViewController(),
            let window = viewController.view.window,
            let challengeData = Data(base64URL: challenge), challengeData.count == 32 else {
        promise.reject("PASSKEY_UNAVAILABLE", "Passkey authorization is unavailable.")
        return
      }
      let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: rpId)
      let request: ASAuthorizationRequest
      if let userID, let userName, let userData = Data(base64URL: userID), userData.count == 32, !userName.isEmpty {
        let registration = provider.createCredentialRegistrationRequest(challenge: challengeData, name: userName, userID: userData)
        registration.userVerificationPreference = .required
        request = registration
      } else if userID == nil && userName == nil {
        let assertion = provider.createCredentialAssertionRequest(challenge: challengeData)
        assertion.userVerificationPreference = .required
        request = assertion
      } else {
        promise.reject("PASSKEY_UNAVAILABLE", "Passkey authorization is unavailable.")
        return
      }
      let active = RiderPasskeyRequest(window: window, request: request) { [weak self] result in
        self?.active = nil
        if let result { promise.resolve(result) }
        else { promise.reject("PASSKEY_UNAVAILABLE", "Passkey authorization could not be completed.") }
      }
      self.active = active
      active.start()
    }.runOnQueue(.main)
  }
}
