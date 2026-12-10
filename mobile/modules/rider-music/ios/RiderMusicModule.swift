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

    AsyncFunction("libraryPlaylists") { () -> [[String: String]] in
      guard MPMediaLibrary.authorizationStatus() == .authorized else { return [] }
      return self.libraryPlaylists().map { playlist in
        ["id": String(playlist.persistentID), "title": playlist.name ?? "Playlist"]
      }
    }.runOnQueue(.main)

    AsyncFunction("playPlaylist") { (id: String, promise: Promise) in
      guard MPMediaLibrary.authorizationStatus() == .authorized,
            let playlist = self.libraryPlaylists().first(where: { String($0.persistentID) == id }),
            !playlist.items.isEmpty else {
        promise.reject("MUSIC_PLAYLIST_UNAVAILABLE", "This playlist is unavailable.")
        return
      }
      // Playback belongs to Music, not to navigation's or voice chat's audio session.
      let player = MPMusicPlayerController.systemMusicPlayer
      player.setQueue(with: playlist)
      player.play()
      promise.resolve(self.snapshot())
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

  private func libraryPlaylists() -> [MPMediaPlaylist] {
    // A short, on-demand list for the map surface. Nothing is persisted or sent off-device.
    let collections = MPMediaQuery.playlists().collections ?? []
    return Array(collections.lazy.compactMap { $0 as? MPMediaPlaylist }.prefix(6))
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
