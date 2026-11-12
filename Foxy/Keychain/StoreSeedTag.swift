import Foundation
import CryptoKit

/// The seed's fingerprint for the native store (`meta.seedTag` in the file, StoreStages.decide's `seedTag`): the first
/// 8 bytes of SHA-256 over one public key the seed derives at a fixed P2PK index, as hex. Never the words, never a
/// private key, and never a prompt: it is made from a seed the phone already has in hand.
///
/// A launch must know the tag of the seed on the phone before any page has read the seed, without asking the person
/// for Face ID. So the tag is kept beside the seed, in a keychain note of its own with no access control (it says
/// nothing a public key does not), written in the same step as every write or delete of a seed item by this build
/// (SeedStore.seedItemWritten and seedItemDeleted). With it goes when the seed items were last written, which the
/// keychain says without reading them. A seed written by anything else, such as an older build's ERASE and new
/// wallet, changes that date and not the note: the launch then knows the seed is no longer the note's, and so not
/// the file's.
///
/// Four answers. "same" and "different" when the note vouches for the seed on the phone (its date is the note's),
/// "different" too when the phone has no seed at all, "none" when nothing can be said (no note on a phone with a
/// seed, an older build's phone; or the keychain keeps the date back), and
/// "unknown" when a seed item was written that the note did not see. "unknown" is never "same", which would load
/// the file over a wallet made since, and never "different" either: the same words written again (a change of
/// protection, a kill between the keychain's write and the note's, a note whose write was refused) move the date
/// too. The launch stops on it and asks for one approved read of the seed, whose tag then decides (`seen`).
enum StoreSeedTag {

    /// Far past any index a lock key is reserved at, and a normal child.
    static let index: UInt64 = 0x7FFF_FF00
    /// The keychain note: `{"tag": <hex or null>, "stamp": <the seed items' dates, or "-" for none>}`.
    static let noteKey = "foxy.store.seedtag"

    /// When the seed items were last written, as the keychain says without reading them.
    enum Stamp: Equatable {
        case noSeed
        /// The keychain would not say: nothing is decided on it.
        case unreadable
        case at(String)
    }

    struct Note: Equatable {
        var tag: String?
        var stamp: String
    }

    /// The keychain, as the app has it; a test gives its own.
    struct Keychain {
        var stamp: () -> Stamp
        var read: () -> Note?
        /// false: the keychain refused it (the note is then behind, and the next seed read mends it).
        var write: (Note) -> Bool
    }

    static var keychain = Keychain(stamp: liveStamp, read: liveRead, write: liveWrite)

    /// Set by the app: the file follows the seed (nil: deleted), and a file with no tag takes one (StoreLaunch).
    static var sink: ((String?) -> Void)?
    static var fill: ((String) -> Void)?
    /// Set by the app: the tag of the file while it is the wallet's truth (stage 2 or 3), nil otherwise (StoreLaunch).
    static var truth: (() -> String?)?

    private static let lock = NSLock()
    /// The tag of the seed on the phone as this process last knew it (nil inside `.some`: no seed).
    private static var known: String??

    /// Every seed item write and delete of this build comes through here (SeedStore's hooks), and every seed read,
    /// made, replaced or deleted by the seed's actions (SeedEnvironment's). `erased`: the seed deleted (ERASE).
    static func install(erased: (() -> Void)? = nil) {
        SeedStore.seedItemWritten = { words in
            guard let seed = try? NUT13.seed(mnemonic: words), let t = tag(seed) else { return }
            note(t)
        }
        SeedStore.seedItemDeleted = { deleted() }
        SeedEnvironment.seedSeen = { seen($0) }
        SeedEnvironment.seedRefused = { refuses($0) }
        SeedEnvironment.seedChanged = { seed in
            changed(seed)
            if seed == nil { erased?() }
        }
    }

    static func tag(_ seed: NUT13.Seed) -> String? {
        guard let pub = (try? P2PK.publicKeys(seed: seed, start: index, count: 1))?.first else { return nil }
        return Data(SHA256.hash(data: Data(pub)).prefix(8)).map { String(format: "%02x", $0) }.joined()
    }

    /// The seed was read for something else (or, at the launch's "unknown" stop, for this alone, with the person's
    /// approval): its tag, kept for the launch's decisions, and the note mended if it had fallen behind (written by
    /// an older build, never written, refused, or dated before a write of the same words it did not see).
    static func seen(_ seed: NUT13.Seed) {
        guard let t = tag(seed) else { return }
        lock.lock(); known = .some(t); lock.unlock()
        let n = keychain.read()
        if n?.tag != t { note(t) }
        else if case .at(let s) = keychain.stamp(), n?.stamp != s { note(t) }
        fill?(t)
    }

    /// One approved read found no seed on the phone at all: a definite answer of the keychain, never a read that
    /// failed. This process then knows there is none, so a file's tag is "different" until a seed is made (the
    /// launch's CHECK stop, which then becomes the seedChanged stop).
    static func seenNone() {
        lock.lock(); known = .some(nil); lock.unlock()
    }

    /// Whether a seed read must not be used: the file is the truth and was made under another seed (the keychain
    /// kept the date back, so the launch could not tell). Asked in the same step as the read, before anything is
    /// derived from it; `fill` then stops the session.
    static func refuses(_ seed: NUT13.Seed) -> Bool {
        guard let f = truth?(), !f.isEmpty, let t = tag(seed) else { return false }
        return t != f
    }

    /// The seed changed (made, replaced, or deleted: nil): the note and the file follow at once.
    static func changed(_ seed: NUT13.Seed?) {
        let t = seed.flatMap(tag)
        lock.lock(); known = .some(t); lock.unlock()
        if t == nil { deleted() } else { note(t) }
        sink?(t)
    }

    /// The tag of the seed on this phone, when it is known without asking the person anything.
    static func current() -> String? {
        lock.lock(); let k = known; lock.unlock()
        if let k { return k }
        guard let n = keychain.read(), case .at(let s) = keychain.stamp(), s == n.stamp else { return nil }
        return n.tag
    }

    /// The seed on this phone against a file's tag: "same", "different" (also: no seed on the phone at all), "unknown"
    /// (a seed item written that the note did not see: one approved read decides), or "none" when nothing can be said. "none" with a note
    /// whose date the keychain keeps back is decided later, at the first read of the seed in the session
    /// (StoreLaunch's `fill`, which stops the session when that seed is not the file's).
    static func against(fileTag: String?) -> String {
        guard let f = fileTag, !f.isEmpty else { return "none" }
        lock.lock(); let k = known; lock.unlock()
        if let k { return k == f ? "same" : "different" }
        guard let n = keychain.read() else {
            // never noted: an older build's phone, which has its seed. With no seed either, the file's seed is not on
            // this phone (its keychain wiped, or the store carried to another phone without it): never "none", which
            // would load the file and let a seed made now take its place
            if case .noSeed = keychain.stamp() { return "different" }
            return "none"
        }
        switch keychain.stamp() {
        case .unreadable:
            return "none"
        case .noSeed:
            return "different"                                         // the file's seed is gone from the phone
        case .at(let s):
            guard s == n.stamp else { return "unknown" }               // a seed item written that the note did not see
            return n.tag == f ? "same" : "different"
        }
    }

    /// Whether the keychain holds a seed item or this note. Only a definite "no seed item" with no note readable says
    /// neither; a keychain that will not say counts as holding one.
    static func keptOnPhone() -> Bool {
        guard case .noSeed = keychain.stamp() else { return true }
        return keychain.read() != nil
    }

    /// What this process knew of the seed, forgotten: a new process, for the tests.
    static func forgetForTests() {
        lock.lock(); known = nil; lock.unlock()
    }

    private static func note(_ t: String?) {
        switch keychain.stamp() {
        case .at(let s): write(Note(tag: t, stamp: s))
        case .noSeed: write(Note(tag: nil, stamp: "-"))
        case .unreadable: break
        }
    }

    private static func write(_ n: Note) {
        if !keychain.write(n) { print("[foxy] store: the seed's note could not be written; the next read of the seed mends it") }
    }

    /// A seed item went: with none left the note says so; with one left (the older copy removed after a move) the
    /// tag stays and the date is the one left's.
    private static func deleted() {
        switch keychain.stamp() {
        case .noSeed:
            lock.lock(); known = .some(nil); lock.unlock()
            write(Note(tag: nil, stamp: "-"))
        case .at(let s):
            if let n = keychain.read() { write(Note(tag: n.tag, stamp: s)) }
        case .unreadable:
            break
        }
    }

    // MARK: The keychain as the app has it

    static func liveStamp() -> Stamp {
        var parts: [String] = []
        for key in [SeedStore.protectedKey, SeedStore.mnemonicKey] {
            switch SeedStore.modified(key: key) {
            case .success(nil): continue
            case .success(let d?): parts.append(key + "@" + String(format: "%.3f", d.timeIntervalSince1970))
            case .failure: return .unreadable
            }
        }
        return parts.isEmpty ? .noSeed : .at(parts.joined(separator: " "))
    }

    static func liveRead() -> Note? {
        guard case .found(let text) = SeedStore.read(key: noteKey), let d = text.data(using: .utf8),
              let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any], let stamp = o["stamp"] as? String else { return nil }
        return Note(tag: o["tag"] as? String, stamp: stamp)
    }

    static func liveWrite(_ n: Note) -> Bool {
        let o: [String: Any] = ["tag": n.tag ?? NSNull(), "stamp": n.stamp]
        guard let d = try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys]) else { return false }
        return SeedStore.save(String(decoding: d, as: UTF8.self), key: noteKey)
    }
}
