import ExpoModulesCore
import Foundation

// This is Apple's device Data Protection, not end-to-end encryption.
// The bridge never accepts a destination outside its own draft namespace.
private enum DraftProtectionError: Error {
  case unavailable
  case invalidPath
  case invalidSize
  case protectionFailed
}

private final class DraftProtection {
  private let fm = FileManager.default
  private let lock = NSLock()
  private let protection: [FileAttributeKey: Any] = [.protectionKey: FileProtectionType.complete]
  private let maximumSize = 200 * 1024 * 1024

  private func locked<T>(_ action: () throws -> T) rethrows -> T {
    lock.lock()
    defer { lock.unlock() }
    return try action()
  }

  private func matches(_ value: String, _ pattern: String) -> Bool {
    value.range(of: pattern, options: .regularExpression) != nil && !value.contains(where: \.isWhitespace)
  }

  private func directories(_ documents: URL, _ rider: String, _ generation: String) throws -> [URL] {
    guard matches(rider, "^[A-Za-z0-9_-]{8,80}$"),
          matches(generation, "^[0-9]{10,17}-[a-z0-9]{1,24}$") else {
      throw DraftProtectionError.invalidPath
    }
    let root = documents.resolvingSymlinksInPath().appendingPathComponent("social-drafts-v1", isDirectory: true)
    let account = root.appendingPathComponent(rider, isDirectory: true)
    return [root, account, account.appendingPathComponent(generation, isDirectory: true)]
  }

  private func filename(_ value: String) throws {
    guard matches(value, "^[0-5]\\.(jpg|jpeg|png|webp|heic|heif|mp4|mov|m4v|webm|qt)$") else {
      throw DraftProtectionError.invalidPath
    }
  }

  private func assertType(_ url: URL, _ type: FileAttributeType) throws {
    let attributes = try fm.attributesOfItem(atPath: url.path)
    guard let actual = attributes[.type] as? FileAttributeType, actual == type,
          url.standardizedFileURL.path == url.resolvingSymlinksInPath().standardizedFileURL.path else {
      throw DraftProtectionError.invalidPath
    }
  }

  private func protect(_ input: URL, _ type: FileAttributeType) throws {
    try assertType(input, type)
    try fm.setAttributes(protection, ofItemAtPath: input.path)
    var url = input
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try url.setResourceValues(values)
    let attributes = try fm.attributesOfItem(atPath: url.path)
    let actual = (attributes[.protectionKey] as? FileProtectionType)?.rawValue
      ?? (attributes[.protectionKey] as? String)
    // Read back using a fresh URL so this check does not merely inspect the
    // resource-value cache on the instance used to set the attribute.
    let current = URL(fileURLWithPath: input.path, isDirectory: type == .typeDirectory)
    guard actual == FileProtectionType.complete.rawValue,
          try current.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true else {
      throw DraftProtectionError.protectionFailed
    }
  }

  func prepare(_ documents: URL, _ rider: String, _ generation: String) throws {
    try locked {
      let paths = try directories(documents, rider, generation)
      for (index, path) in paths.enumerated() {
        let existing = fm.fileExists(atPath: path.path)
        // Never claim or delete another committed generation.
        if existing && index == 2 { throw DraftProtectionError.invalidPath }
        if !existing { try fm.createDirectory(at: path, withIntermediateDirectories: false, attributes: protection) }
        do { try protect(path, .typeDirectory) }
        catch {
          if !existing && index == 2 { try? fm.removeItem(at: path) }
          throw error
        }
      }
    }
  }

  func copy(_ documents: URL, _ cache: URL, _ rider: String, _ generation: String, _ name: String, _ source: String, _ limit: Int) throws {
    try locked {
      try filename(name)
      guard limit > 0 && limit <= maximumSize, let sourceUrl = URL(string: source), sourceUrl.isFileURL,
            ["", "localhost"].contains(sourceUrl.host ?? "") else {
        throw DraftProtectionError.invalidPath
      }
      // The native picker materializes selected files into the app sandbox.
      // Do not allow this interface to read unrelated external paths.
      let resolved = sourceUrl.resolvingSymlinksInPath().standardizedFileURL
      let paths = try directories(documents, rider, generation)
      guard let account = paths.dropLast().last else { throw DraftProtectionError.invalidPath }
      let permitted = ["ImagePicker", "Camera", "ImageManipulator"].map {
        cache.resolvingSymlinksInPath().appendingPathComponent($0).standardizedFileURL.path
      } + [account.standardizedFileURL.path]
      // Reject arbitrary app files and other riders' drafts.
      guard permitted.contains(where: { resolved.path.hasPrefix($0 + "/") }) else {
        throw DraftProtectionError.invalidPath
      }
      try assertType(resolved, .typeRegular)
      for path in paths { try protect(path, .typeDirectory) }
      guard let directory = paths.last else { throw DraftProtectionError.invalidPath }
      let target = directory.appendingPathComponent(name)
      guard !fm.fileExists(atPath: target.path),
            (try? fm.attributesOfItem(atPath: target.path)) == nil, resolved.path != target.path else {
        throw DraftProtectionError.invalidPath
      }
      // Create protected, empty destination first; don't use copyItem (which
      // may preserve the source attributes). The only bytes written are to a
      // protection-verified file. Never modify the user-selected source.
      guard fm.createFile(atPath: target.path, contents: nil, attributes: protection) else {
        throw DraftProtectionError.unavailable
      }
      var completed = false
      defer { if !completed { try? fm.removeItem(at: target) } }
      try protect(target, .typeRegular)
      let input = try FileHandle(forReadingFrom: resolved)
      defer { try? input.close() }
      let output = try FileHandle(forWritingTo: target)
      defer { try? output.close() }
      var bytes = 0
      while let chunk = try input.read(upToCount: 256 * 1024), !chunk.isEmpty {
        guard chunk.count <= limit - bytes else { throw DraftProtectionError.invalidSize }
        try output.write(contentsOf: chunk)
        bytes += chunk.count
      }
      guard bytes > 0 else { throw DraftProtectionError.invalidSize }
      try output.synchronize()
      try output.close()
      // Writing can reset the backup attribute. Check it again after saving.
      try protect(target, .typeRegular)
      let actualSize = try fm.attributesOfItem(atPath: target.path)[.size] as? NSNumber
      guard actualSize?.intValue == bytes else { throw DraftProtectionError.invalidSize }
      completed = true
    }
  }

  func protectExisting(_ documents: URL, _ rider: String, _ generation: String, _ name: String) throws {
    try locked {
      try filename(name)
      let paths = try directories(documents, rider, generation)
      for path in paths { try protect(path, .typeDirectory) }
      guard let directory = paths.last else { throw DraftProtectionError.invalidPath }
      // Migration is in place: if it fails or the device is locked, return no
      // media URI. Never delete legacy bytes or modify the original source.
      let target = directory.appendingPathComponent(name)
      try protect(target, .typeRegular)
      // Metadata alone does not prove that protected bytes are available.
      // Open only to check access; never read into the JavaScript bridge.
      let handle = try FileHandle(forReadingFrom: target)
      try handle.close()
    }
  }
}

public final class SocialDraftProtectionModule: Module {
  private let files = DraftProtection()

  public func definition() -> ModuleDefinition {
    Name("SocialDraftProtection")
    AsyncFunction("prepareGeneration") { (rider: String, generation: String) in
      guard let documents = self.appContext?.config.documentDirectory else { throw DraftProtectionError.unavailable }
      try self.files.prepare(documents, rider, generation)
    }
    AsyncFunction("copyProtected") { (rider: String, generation: String, name: String, source: String, limit: Int) in
      guard let documents = self.appContext?.config.documentDirectory,
            let cache = self.appContext?.config.cacheDirectory else { throw DraftProtectionError.unavailable }
      try self.files.copy(documents, cache, rider, generation, name, source, limit)
    }
    AsyncFunction("protectExisting") { (rider: String, generation: String, name: String) in
      guard let documents = self.appContext?.config.documentDirectory else { throw DraftProtectionError.unavailable }
      try self.files.protectExisting(documents, rider, generation, name)
    }
  }
}
