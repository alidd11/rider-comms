import ExpoModulesCore
import Foundation
import MediaPlayer

public final class RiderMusicModule: Module {
  private var observers: [NSObjectProtocol] = []
  private var listening = false

  public func definition() -> ModuleDefinition {
    Name("RiderMusic")
    Events("onPlaybackChange")

    AsyncFunction("snapshot") { () -> [String: Any] in
      return self.snapshot()
    }.runOnQueue(.main)

    AsyncFunction("authorize") { (promise: Promise) in
      MPMediaLibrary.requestAuthorization { _ in
        DispatchQueue.main.async {
          self.attachObservers()
          promise.resolve(self.snapshot())
        }
      }
    }.runOnQueue(.main)

    AsyncFunction("control") { (action: String) -> [String: Any] in
      guard MPMediaLibrary.authorizationStatus() == .authorized else { return self.snapshot() }
      let player = MPMusicPlayerController.systemMusicPlayer
      // A blank queue is not an invitation to start unrelated content.
      guard player.nowPlayingItem != nil else { return self.snapshot() }
      switch action {
      case "play": player.play()
      case "pause": player.pause()
      case "next": player.skipToNextItem()
      case "previous": player.skipToPreviousItem()
      default: break
      }
      return self.snapshot()
    }.runOnQueue(.main)

    OnStartObserving {
      DispatchQueue.main.async {
        self.listening = true
        self.attachObservers()
      }
    }
    OnStopObserving {
      DispatchQueue.main.async {
        self.listening = false
        self.detachObservers()
      }
    }
    OnDestroy {
      DispatchQueue.main.async {
        self.listening = false
        self.detachObservers()
      }
    }
  }

  private func snapshot() -> [String: Any] {
    switch MPMediaLibrary.authorizationStatus() {
    case .notDetermined: return ["status": "unrequested"]
    case .denied, .restricted: return ["status": "denied"]
    case .authorized:
      let player = MPMusicPlayerController.systemMusicPlayer
      guard let item = player.nowPlayingItem else { return ["status": "empty"] }
      return ["status": "ready", "title": item.title ?? "Current track",
              "artist": item.artist ?? "", "playing": player.playbackState == .playing]
    @unknown default: return ["status": "denied"]
    }
  }

  private func attachObservers() {
    guard listening, observers.isEmpty, MPMediaLibrary.authorizationStatus() == .authorized else { return }
    let player = MPMusicPlayerController.systemMusicPlayer
    let center = NotificationCenter.default
    let names: [Notification.Name] = [.MPMusicPlayerControllerPlaybackStateDidChange,
                                      .MPMusicPlayerControllerNowPlayingItemDidChange]
    observers = names.map { name in
      center.addObserver(forName: name, object: player, queue: .main) { [weak self] _ in
        guard let self, self.listening else { return }
        self.sendEvent("onPlaybackChange", self.snapshot())
      }
    }
    player.beginGeneratingPlaybackNotifications()
  }

  private func detachObservers() {
    guard !observers.isEmpty else { return }
    for observer in observers { NotificationCenter.default.removeObserver(observer) }
    observers.removeAll()
    MPMusicPlayerController.systemMusicPlayer.endGeneratingPlaybackNotifications()
  }
}
