import Foundation

/// The Nostr inbox keys of Cashu payment requests that were actually shown on screen,
/// kept in the Keychain for up to 24 hours so a payment left on relays while Foxy was
/// closed or in the background can still be opened when the receiver returns.
///
/// Stored in one Keychain item (`foxy.req.nostr.v1`, `kSecAttrAccessibleWhenUnlockedThisDeviceOnly`
/// via `SeedStore`), never in WebStore or UserDefaults, and never returned to the page.
/// Expired entries (> 24 hours) are purged automatically on every load, read, and write.
/// All entries are erased immediately on DELETE ALL DATA and Replace Seed (`SeedActions`).
enum RequestKeys {
    static let key = "foxy.req.nostr.v1"
    /// Strict 24-hour lifetime for a shown request's Nostr inbox key.
    static let ttl: TimeInterval = 24 * 60 * 60
    /// Cap against resource exhaustion (same bound as TillInboxes.most).
    static let maxKeys = 40
    /// Furthest back a saved-request listen asks relays: 24 hours + 2 days of NIP-59 backdating.
    static let listenWindow = 3 * 86_400

    private static let lock = NSLock()

    struct Entry: Codable, Equatable {
        let id: String
        let pub: String
        let secret: String
        let at: Double
    }

    /// One open or retiring request Nostr inbox candidate for `handleReqKeyKeep`.
    struct InboxCandidate {
        let pub: String
        let secret: () -> String?
    }

    /// Selects the open or retiring inbox whose public key matches `pub` (decoded from the
    /// code's `nprofile`) and keeps its secret in the Keychain for 24 hours under `reqId`.
    /// Refuses (and saves nothing) when `reqId` or `pub` is invalid, or when `pub` does not
    /// match any candidate inbox.
    static func keep(reqId rawId: Any?, pub rawPub: Any?, candidates: [InboxCandidate],
                     now: TimeInterval = Date().timeIntervalSince1970) -> (text: String?, error: String?) {
        guard let reqId = validID(rawId) else {
            return (nil, "That is not a request id.")
        }
        guard let wantPub = validHex32(rawPub) else {
            return (nil, "That is not a request pubkey.")
        }
        guard let current = candidates.first(where: { $0.pub.lowercased() == wantPub }) else {
            return (nil, "The request key does not match the open inbox.")
        }
        guard let secretHex = current.secret() else {
            return ("ok", nil)
        }
        let pubHex = current.pub.lowercased()
        guard keep(id: reqId, pub: pubHex, secret: secretHex, now: now) else {
            return (nil, "The request key could not be kept.")
        }
        return ("ok", nil)
    }

    /// A payment request id as the page generates it: 8 to 64 lowercase hex characters.
    static func validID(_ value: Any?) -> String? {
        guard let text = value as? String, (8...64).contains(text.utf8.count),
              text.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else { return nil }
        return text
    }

    /// 32 bytes as 64 lowercase hex characters.
    static func validHex32(_ value: Any?) -> String? {
        guard let text = value as? String, text.utf8.count == 64,
              text.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else { return nil }
        return text
    }

    /// A non-zero 32-byte secret as 64 lowercase hex characters.
    static func validSecret(_ value: Any?) -> String? {
        guard let hex = validHex32(value), hex != String(repeating: "0", count: 64) else { return nil }
        return hex
    }

    /// Whether an entry is well-formed and within its 24-hour window at `now`.
    static func isLive(_ entry: Entry, now: TimeInterval) -> Bool {
        guard validID(entry.id) != nil,
              validHex32(entry.pub) != nil,
              validSecret(entry.secret) != nil,
              entry.at.isFinite, entry.at > 0 else { return false }
        let age = now - entry.at
        return age < ttl
    }

    /// The page's `since`, in unix seconds, clamped to `[now - listenWindow, now]`.
    static func listenSince(_ value: Any?, now: Int) -> Int {
        let fallback = now - listenWindow
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return fallback }
        let seconds = number.doubleValue
        guard seconds.isFinite, seconds >= Double(now - listenWindow), seconds <= Double(now) else { return fallback }
        return Int(seconds)
    }

    private static func decodeList(_ text: String) -> [Entry]? {
        guard let data = text.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode([Entry].self, from: data)
    }

    private static func saveList(_ list: [Entry]) -> Bool {
        if list.isEmpty {
            return SeedStore.delete(key: key)
        }
        guard let data = try? JSONEncoder().encode(list),
              let text = String(data: data, encoding: .utf8) else { return false }
        return SeedStore.save(text, key: key)
    }

    /// All non-expired entries at `now`. Automatically purges any expired or invalid
    /// entries from Keychain on read/load.
    static func live(now: TimeInterval = Date().timeIntervalSince1970) -> [Entry] {
        lock.lock(); defer { lock.unlock() }
        switch SeedStore.read(key: key) {
        case .absent, .failed:
            return []
        case .found(let text):
            guard let decoded = decodeList(text) else {
                _ = SeedStore.delete(key: key)
                return []
            }
            let kept = decoded.filter { isLive($0, now: now) }
            if kept.count != decoded.count {
                _ = saveList(kept)
            }
            return kept
        }
    }

    /// Keeps `(id, pub, secret)` in Keychain for 24 hours from `now`, purging any expired
    /// entries and enforcing `maxKeys` (oldest dropped first).
    @discardableResult
    static func keep(id: String, pub: String, secret: String, now: TimeInterval = Date().timeIntervalSince1970) -> Bool {
        guard let reqId = validID(id),
              let pubHex = validHex32(pub.lowercased()),
              let secHex = validSecret(secret.lowercased()),
              now.isFinite, now > 0 else { return false }
        lock.lock(); defer { lock.unlock() }
        var current: [Entry]
        switch SeedStore.read(key: key) {
        case .failed:
            return false
        case .absent:
            current = []
        case .found(let text):
            current = (decodeList(text) ?? []).filter { isLive($0, now: now) }
        }
        current.removeAll { $0.id == reqId }
        current.append(Entry(id: reqId, pub: pubHex, secret: secHex, at: now))
        if current.count > maxKeys {
            current.sort { $0.at < $1.at }
            current = Array(current.suffix(maxKeys))
        }
        return saveList(current)
    }

    /// Removes `id` from Keychain and purges any expired entries at `now`.
    @discardableResult
    static func drop(id: String, now: TimeInterval = Date().timeIntervalSince1970) -> Bool {
        guard let reqId = validID(id) else { return false }
        lock.lock(); defer { lock.unlock() }
        switch SeedStore.read(key: key) {
        case .absent:
            return true
        case .failed:
            return false
        case .found(let text):
            let decoded = decodeList(text) ?? []
            let kept = decoded.filter { $0.id != reqId && isLive($0, now: now) }
            if kept.count == decoded.count { return true }
            return saveList(kept)
        }
    }

    /// Purges any expired entries at `now`; returns how many were removed.
    @discardableResult
    static func purgeExpired(now: TimeInterval = Date().timeIntervalSince1970) -> Int {
        lock.lock(); defer { lock.unlock() }
        guard case .found(let text) = SeedStore.read(key: key) else { return 0 }
        guard let decoded = decodeList(text) else {
            _ = SeedStore.delete(key: key)
            return 1
        }
        let kept = decoded.filter { isLive($0, now: now) }
        let removed = decoded.count - kept.count
        if removed > 0 { _ = saveList(kept) }
        return removed
    }

    /// Erases all stored request keys immediately (DELETE ALL DATA and Replace Seed).
    @discardableResult
    static func forgetAll() -> Bool {
        lock.lock(); defer { lock.unlock() }
        let a = SeedStore.delete(key: key)
        let b = SeedStore.delete(key: key + SeedStore.brokenSuffix)
        return a && b
    }
}
