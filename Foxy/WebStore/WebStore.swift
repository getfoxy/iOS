import Foundation
import SQLite3

/// The page's address, and what the previous version of Foxy left in WebKit's store.
///
/// THE ADDRESS. The page is served at `foxy-app://wallet/index.html` by WebSchemeHandler, not loaded from a file.
/// WebKit keys a page's localStorage by the page's origin, and `foxy-app://wallet` is a name written here.
///
/// THE OLD STORE. The wallet lives in the native file (NativeStore) from the first launch of this version and never
/// in WebKit's store. Versions before it kept the wallet in WebKit's localStorage. Before the file is opened, every
/// such store on the phone is read from a copy (`scan`, `look`), never through a page and never in place, and never
/// written: when one still holds money, or anything that may be money (`moneyLike`), the launch stops and the person
/// is told to move it out with the previous version (StoreStages.decide, "oldStore"). One that holds only history and
/// settings is left exactly as it is, and the file starts new beside it, with the store's on-chain address records
/// carried into it (`carryOnchain`): each holds the random key a claim on that address is signed with, and nothing
/// else holds it.
enum WebStore {

    // MARK: The page's address

    static let scheme = "foxy-app"
    static let host = "wallet"
    static let origin = scheme + "://" + host
    static let indexURL = URL(string: "foxy-app://wallet/index.html")!
    /// A blank page, served from code, that takes the page's place when a session is stopped with its page up.
    static let blankPath = "/.blank"
    static let blankURL = URL(string: "foxy-app://wallet/.blank")!
    /// What the page is given at launch from the native store (StoreScript),
    /// served from memory once per load, never a staged file.
    static let storeScriptPath = "/.store.js"

    /// The fixed scheme and host, and nothing else in the authority.
    static func isOurs(_ url: URL?) -> Bool {
        guard let url else { return false }
        return url.scheme?.lowercased() == scheme && url.host?.lowercased() == host
            && url.port == nil && url.user == nil && url.password == nil
    }

    static func isBlank(_ url: URL?) -> Bool { isOurs(url) && url?.path == blankPath }
    static func isIndex(_ url: URL?) -> Bool { isOurs(url) && url?.path == "/index.html" }

    // MARK: What an older version recorded (UserDefaults, read only)

    /// The stores an older version copied the wallet out of, once the copy was seen on disk: stale copies, never the
    /// wallet. Written by nothing in this version.
    static let takenKey = "foxy.webStore.taken"
    /// A store copied from whose copy was never seen on disk: it is looked at like any other.
    static let pendingKey = "foxy.webStore.pending"

    static func taken(_ defaults: UserDefaults) -> Set<String> {
        var out = Set(defaults.stringArray(forKey: takenKey) ?? [])
        if let pending = defaults.string(forKey: pendingKey) { out.remove(pending) }
        return out
    }

    // MARK: Which keys are the wallet

    /// Written on every launch, or records of a one-time move: not a wallet.
    static let notTheWallet: [String] = ["foxy.schema", "foxy.counter.v1.sentToPhone", "foxy.seed.v1.toPhone"]
    static let emptyValues: [String] = ["", "[]", "{}", "null", "\"\"", "0"]

    /// The key's name in the wallet, `flash.` read as the `foxy.` the page
    /// renames it to; nil for a key that is not the wallet's.
    static func walletName(_ key: String) -> String? {
        let name = key.hasPrefix("flash.") ? "foxy." + key.dropFirst(6) : key
        guard name.hasPrefix("foxy."), !notTheWallet.contains(name) else { return nil }
        return name
    }

    static func isPile(_ name: String) -> Bool {
        name == "foxy.cashu.proofs" || name.hasPrefix("foxy.cashu.proofs.")
    }

    /// What a store holds of the wallet, by its keys and its short values alone.
    struct Contents: Equatable {
        var items = 0
        /// The wallet's keys with something in them.
        var keys = 0
        var piles = 0
    }

    /// `short` is the value when it is short enough to be one of the empty
    /// ones, nil when it is longer (and so not empty).
    static func add(key: String, short: String?, to c: inout Contents) {
        c.items += 1
        guard let name = walletName(key) else { return }
        if let short, emptyValues.contains(short) { return }
        c.keys += 1
        if isPile(name) { c.piles += 1 }
    }

    // MARK: Money-like

    /* What counts as money, or as something that may be money, in a store the previous version kept. Every rule errs
     * towards it: a value that cannot be read as the wallet writes it is taken as money.
     *
     * Always, when it holds anything: the piles; words an older install kept in the page; the inputs of a swap whose
     * answer never came; a melt still routing; swaps whose answer has not arrived; a transfer between mints, an
     * on-chain payout, a swap between two balances, a conversion or a payment being brought home, mid-flight; the last
     * token made; ecash arrived and not swapped in; a bill being collected; ecash owed to a card, signed by a card and
     * not swapped, and a card's swap rows; Cashu ID payments waiting to be taken; the till's outbox, inbox and sale
     * keys; a bring-in record and what one kept aside.
     *
     * Entry by entry, where finished entries are kept: an invoice not yet expired, not collected, or claimed part way;
     * an on-chain address in its first week, or one the mint said was paid more than it issued; a note that still holds
     * a sent token's text (nobody is known to have claimed it); a payment to a Cashu ID not collected and not come back.
     *
     * History is never money: the log, the audit trail and the pieces the mint called spent. Every other key of the
     * wallet is money when its value holds a piece (a secret with its signature) or a token, anywhere inside it. */
    static let alwaysMoney: Set<String> = [
        "foxy.seed.v1", "foxy.cashu.held", "foxy.cashu.melting", "foxy.cashu.swaps", "foxy.cashu.move",
        "foxy.cashu.onchain.out", "foxy.cashu.unitswap", "foxy.cashu.convert", "foxy.cashu.carry", "foxy.cashu.outtoken",
        "foxy.req.unclaimed", "foxy.split.pending", "foxy.flashcard.owed", "foxy.flashcard.taken", "foxy.flashcard.swaps",
        "foxy.cid.inbox", "foxy.cid.offers", "foxy.till.outbox", "foxy.till.inbox", "foxy.till.sales",
        "foxy.store.bringin", "foxy.store.broughtleft",
    ]
    static let neverMoney: Set<String> = ["foxy.cashu.log", "foxy.cashu.audit", "foxy.cashu.quarantine"]
    /// An on-chain address is watched this long (the wallet's ONCHAIN_WATCH_DAYS).
    static let onchainWatch: TimeInterval = 7 * 86400

    /// Whether one key's value in an old store is money, or may be. `name` is the wallet's name for it (`walletName`).
    static func moneyLike(name: String, value: String, now: Date = Date()) -> Bool {
        if neverMoney.contains(name) { return false }
        let parsed: Any? = value.data(using: .utf8).flatMap { try? JSONSerialization.jsonObject(with: $0, options: [.fragmentsAllowed]) }
        if isPile(name) || alwaysMoney.contains(name) {
            if emptyValues.contains(value) { return false }
            guard let parsed else { return !value.trimmingCharacters(in: .whitespaces).isEmpty }
            return !blank(parsed)
        }
        let ms = now.timeIntervalSince1970 * 1000
        switch name {
        case "foxy.cashu.quotes", "foxy.cashu.quotes.old":
            guard let parsed else { return !emptyValues.contains(value) }
            guard let list = parsed as? [Any] else { return !blank(parsed) }
            return list.contains { e in
                guard let q = e as? [String: Any] else { return e is NSNull ? false : true }
                if q["unclaimed"] != nil || q["outputs"] != nil { return true }
                let expiry = number(q["expiry"])
                return !(expiry > 0) || expiry * 1000 > ms
            }
        case "foxy.cashu.onchain":
            guard let parsed else { return !emptyValues.contains(value) }
            guard let list = parsed as? [Any] else { return !blank(parsed) }
            return list.contains { e in
                guard let r = e as? [String: Any] else { return e is NSNull ? false : true }
                let since = max(number(r["at"]), number(r["shown"]))
                if since > ms - onchainWatch * 1000 { return true }
                let owed = number(r["paid"]) > max(number(r["issued"]), number(r["seenIssued"]))
                return r["privkey"] != nil && owed
            }
        case "foxy.txmeta":
            guard let parsed else { return !emptyValues.contains(value) }
            guard let notes = parsed as? [String: Any] else { return !blank(parsed) }
            return notes.values.contains { n in
                guard let m = n as? [String: Any] else { return false }
                return (m["token"] as? String).map { !$0.isEmpty } ?? false
            }
        case "foxy.cid.outbox":
            guard let parsed else { return !emptyValues.contains(value) }
            guard let rows = parsed as? [Any] else { return !blank(parsed) }
            return rows.contains { e in
                guard let r = e as? [String: Any] else { return e is NSNull ? false : true }
                let state = r["state"] as? String
                return state != "collected" && state != "back"
            }
        default:
            return holdsPiece(parsed ?? value, depth: 0)
        }
    }

    private static func number(_ v: Any?) -> Double {
        if let n = v as? NSNumber { return n.doubleValue }
        if let s = v as? String, let d = Double(s) { return d }
        return 0
    }

    /// Nothing in it: null, an empty text, zero, an empty list or map.
    static func blank(_ v: Any) -> Bool {
        if v is NSNull { return true }
        if let s = v as? String { return s.isEmpty }
        if let n = v as? NSNumber { return n.doubleValue == 0 }
        if let a = v as? [Any] { return a.isEmpty }
        if let o = v as? [String: Any] { return o.isEmpty }
        return false
    }

    /// A piece (a secret with its signature `C`) or a token anywhere inside a value, text that is itself JSON
    /// included.
    static func holdsPiece(_ v: Any, depth: Int) -> Bool {
        if depth > 14 { return false }
        if let s = v as? String {
            if s.hasPrefix("cashuA") || s.hasPrefix("cashuB") { return true }
            if s.count > 1, s.hasPrefix("{") || s.hasPrefix("["),
               let d = s.data(using: .utf8), let inner = try? JSONSerialization.jsonObject(with: d) {
                return holdsPiece(inner, depth: depth + 1)
            }
            return false
        }
        if let a = v as? [Any] { return a.contains { holdsPiece($0, depth: depth + 1) } }
        if let o = v as? [String: Any] {
            if o["secret"] is String && o["C"] is String { return true }
            return o.values.contains { holdsPiece($0, depth: depth + 1) }
        }
        return false
    }

    /// The name a money-like key is said by in the log: its family, never a mint's address.
    static func said(_ name: String) -> String {
        if isPile(name) { return "foxy.cashu.proofs.*" }
        if name.hasPrefix("foxy.cid.choice.") { return "foxy.cid.choice.*" }
        return name
    }

    /// What WebKit's old stores hold, read from copies.
    struct Old: Equatable {
        /// Stores that could not be read, and why.
        var unread: [String] = []
        /// The on-chain address records of every store read (`onchainKey`, or the `flash.` name before it), each value as
        /// the store holds it, in the order the stores were read. Never written to the log.
        var onchain: [String] = []
        /// The money-like keys found, by family (`said`), sorted.
        var money: [String] = []
        /// The stores looked at, and how many held something of the wallet.
        var stores = 0
        var withWallet = 0

        /// StoreStages.Found.old.
        var kind: String {
            if !unread.isEmpty { return "unread" }
            if !money.isEmpty { return "money" }
            return withWallet > 0 ? "history" : "empty"
        }
    }

    /// Every store the scan found but those an older version copied the wallet out of (`taken`): each one with
    /// something of the wallet in it read whole from a copy, and every money-like key named.
    static func look(_ scan: Scan, taken: Set<String>, scratch: URL, now: Date = Date()) -> Old {
        var out = Old()
        out.unread = scan.unread
        var found = Set<String>()
        for b in scan.buckets where !taken.contains(b.path) {
            out.stores += 1
            guard b.contents.keys > 0 else { continue }
            out.withWallet += 1
            do {
                let (items, _) = try items(of: b.file, scratch: scratch)
                for pair in items where pair.count == 2 {
                    guard let name = walletName(pair[0]) else { continue }
                    if moneyLike(name: name, value: pair[1], now: now) { found.insert(said(name)) }
                    if name == onchainKey { out.onchain.append(pair[1]) }
                }
            } catch {
                out.unread.append("\(short(b.path)): \(error)")
            }
        }
        out.money = found.sorted()
        return out
    }

    /// Where the host reads WebKit's stores from, and the copies it reads them in.
    struct Setup {
        var webKit: URL
        var scratch: URL
        var defaults: UserDefaults

        static func live() -> Setup? {
            guard let lib = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask).first else { return nil }
            return Setup(webKit: lib.appendingPathComponent("WebKit", isDirectory: true),
                         scratch: FileManager.default.temporaryDirectory.appendingPathComponent("foxy-webstore", isDirectory: true),
                         defaults: .standard)
        }
    }

    /// Off the main queue: what the old stores hold. Nothing is written beside them; the copies go when it is done.
    static func look(_ setup: Setup, now: Date = Date()) -> Old {
        try? FileManager.default.removeItem(at: setup.scratch)
        defer { try? FileManager.default.removeItem(at: setup.scratch) }
        let found = scan(webKit: setup.webKit, scratch: setup.scratch)
        return look(found, taken: taken(setup.defaults), scratch: setup.scratch, now: now)
    }

    // MARK: What a new file carries

    /// The wallet's on-chain address records (16a-onchain.js). Each holds the random NUT-20 key the mint wants a claim
    /// on that address signed with, in that record alone: the words do not bring it back, and an address can be paid
    /// at any time.
    static let onchainKey = "foxy.cashu.onchain"

    /* The records a new file is made with, from the old stores' values (`Old.onchain`): nil when they hold none. It runs
     * only where the launch makes a new file, so no store held anything that may be money, and so every record here is
     * quiet (past its first week, nothing owed). No money moves: a record is an address and its key.
     *
     * Each record is kept as its store wrote it, byte for byte. One store's list comes as it is. Lists from several
     * stores are joined in the order the stores were read, a record once for its quote at its mint: two copies of one
     * record (the same quote, mint and key) keep the one that says the most was issued, then the one asked about
     * last. Records with different keys are all kept, and so is a record with no quote, once for each text. */
    static func carryOnchain(_ values: [String]) -> (value: String, records: Int)? {
        struct Kept { var text: String; var id: String?; var rank: [Double] }
        var kept: [Kept] = []
        var lists = 0
        var only: String?
        var changed = false
        for value in values {
            guard let texts = recordTexts(value) else { continue }
            var held = false
            for text in texts {
                guard let r = (try? JSONSerialization.jsonObject(with: Data(text.utf8), options: [.fragmentsAllowed])) as? [String: Any] else {
                    changed = true                                  // a null in the list: nothing of a record
                    continue
                }
                held = true
                let rank = [number(r["issued"]), number(r["seenIssued"]), number(r["seenAt"]), number(r["checked"])]
                var id: String?
                if let quote = r["quote"] as? String, !quote.isEmpty {
                    let mint = String((r["mint"] as? String ?? "").reversed().drop { $0 == "/" }.reversed())
                    id = [quote, mint, (r["privkey"] as? String) ?? ""].joined(separator: "\n")
                }
                if let i = kept.firstIndex(where: { id != nil ? $0.id == id : ($0.id == nil && $0.text == text) }) {
                    changed = true
                    if rank.lexicographicallyPrecedes(kept[i].rank) || rank == kept[i].rank { continue }
                    kept[i].text = text
                    kept[i].rank = rank
                    continue
                }
                kept.append(Kept(text: text, id: id, rank: rank))
            }
            if held { lists += 1; only = value }
        }
        guard !kept.isEmpty else { return nil }
        if lists == 1, !changed, let only { return (only, kept.count) }
        return ("[" + kept.map(\.text).joined(separator: ",") + "]", kept.count)
    }

    /// The text of each entry of a JSON list, as written; nil when the value is not a list. A list the reader below
    /// cannot split is written again entry by entry, every field kept.
    static func recordTexts(_ value: String) -> [String]? {
        if let texts = splitList(value), texts.allSatisfy({ (try? JSONSerialization.jsonObject(with: Data($0.utf8), options: [.fragmentsAllowed])) != nil }) {
            return texts
        }
        guard let list = (try? JSONSerialization.jsonObject(with: Data(value.utf8), options: [.fragmentsAllowed])) as? [Any] else { return nil }
        return list.map { e in
            guard JSONSerialization.isValidJSONObject(e),
                  let d = try? JSONSerialization.data(withJSONObject: e, options: [.sortedKeys, .withoutEscapingSlashes]) else { return "null" }
            return String(decoding: d, as: UTF8.self)
        }
    }

    /// A JSON list cut at its top-level commas, each entry's text as it stands; nil for anything that is not a list.
    static func splitList(_ value: String) -> [String]? {
        let u = Array(value.utf16)
        func space(_ c: UInt16) -> Bool { c == 0x20 || c == 0x0A || c == 0x0D || c == 0x09 }
        var i = 0
        func skip() { while i < u.count, space(u[i]) { i += 1 } }
        skip()
        guard i < u.count, u[i] == 0x5B else { return nil }
        i += 1
        skip()
        var out: [String] = []
        if i < u.count, u[i] == 0x5D {
            i += 1
            skip()
            return i == u.count ? out : nil
        }
        while true {
            skip()
            let start = i
            var depth = 0
            var quoted = false
            while i < u.count {
                let c = u[i]
                if quoted {
                    if c == 0x5C { i += 2; continue }
                    if c == 0x22 { quoted = false }
                } else if c == 0x22 {
                    quoted = true
                } else if c == 0x5B || c == 0x7B {
                    depth += 1
                } else if c == 0x5D || c == 0x7D {
                    if depth == 0 { break }
                    depth -= 1
                } else if c == 0x2C && depth == 0 {
                    break
                }
                i += 1
            }
            guard i < u.count, !quoted, depth == 0 else { return nil }
            var end = i
            while end > start, space(u[end - 1]) { end -= 1 }
            guard end > start else { return nil }
            out.append(String(decoding: u[start..<end], as: UTF16.self))
            if u[i] == 0x2C { i += 1; continue }
            guard u[i] == 0x5D else { return nil }
            i += 1
            skip()
            return i == u.count ? out : nil
        }
    }

    // MARK: The stores on the phone

    struct Bucket: Equatable {
        /// The store's folder under Library/WebKit, which a move of the app's
        /// folder does not change.
        var path: String
        var file: URL
        /// What WebKit's own `origin` file says, for the log only.
        var origin: String
        var modified: Date
        var bytes: Int
        var contents: Contents

    }

    struct Scan: Equatable {
        var buckets: [Bucket] = []
        /// Stores that could not be read, and why.
        var unread: [String] = []
    }

    /// Every localStorage store under Library/WebKit: WebKit's layout from
    /// iOS 17 (…/<hash>/<hash>/LocalStorage/localstorage.sqlite3, with an
    /// `origin` file beside LocalStorage) and the one before it
    /// (…/LocalStorage/<origin>.localstorage), whichever this phone has.
    /// Each is read from a copy in `scratch`, never in place.
    static func scan(webKit root: URL, scratch: URL) -> Scan {
        var out = Scan()
        let fm = FileManager.default
        let base = root.standardizedFileURL.resolvingSymlinksInPath()
        guard let walk = fm.enumerator(at: base, includingPropertiesForKeys: [.isRegularFileKey]) else { return out }
        var files: [(file: URL, folder: URL, legacy: Bool)] = []
        for case let url as URL in walk {
            let parent = url.deletingLastPathComponent()
            guard parent.lastPathComponent == "LocalStorage",
                  (try? url.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true else { continue }
            if url.lastPathComponent == "localstorage.sqlite3" {
                files.append((url, parent.deletingLastPathComponent(), false))
            } else if url.pathExtension == "localstorage" {
                files.append((url, url, true))
            }
        }
        for (file, folder, legacy) in files.sorted(by: { $0.file.path < $1.file.path }) {
            let path = relative(folder, to: base)
            do {
                let contents = try summary(of: file, scratch: scratch)
                out.buckets.append(Bucket(path: path, file: file,
                                          origin: legacy ? legacyOrigin(file) : originLabel(folder),
                                          modified: modified(file), bytes: bytes(file), contents: contents))
            } catch {
                out.unread.append("\(short(path)): \(error)")
            }
        }
        return out
    }

    static func relative(_ url: URL, to base: URL) -> String {
        let full = url.standardizedFileURL.resolvingSymlinksInPath().path
        let root = base.path.hasSuffix("/") ? base.path : base.path + "/"
        return full.hasPrefix(root) ? String(full.dropFirst(root.count)) : full
    }

    private static func sideFiles(_ file: URL) -> [URL] {
        [file, URL(fileURLWithPath: file.path + "-wal")]
    }

    private static func modified(_ file: URL) -> Date {
        sideFiles(file).compactMap { try? $0.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate }
            .max() ?? .distantPast
    }

    private static func bytes(_ file: URL) -> Int {
        sideFiles(file).compactMap { try? $0.resourceValues(forKeys: [.fileSizeKey]).fileSize }.reduce(0, +)
    }

    /// WebKit's `origin` file holds the scheme and host as length-prefixed
    /// strings, twice (the top frame's, then the store's). Read loosely, for
    /// the log: the first printable run is the scheme, the next different one
    /// the host.
    static func originLabel(_ folder: URL) -> String {
        guard let data = try? Data(contentsOf: folder.appendingPathComponent("origin")) else { return "?" }
        return originLabel(data)
    }

    static func originLabel(_ data: Data) -> String {
        var runs: [String] = []
        var run = ""
        for b in data {
            if b >= 0x21 && b < 0x7f { run.append(Character(UnicodeScalar(b))) } else {
                if run.count >= 3 { runs.append(run) }
                run = ""
            }
        }
        if run.count >= 3 { runs.append(run) }
        guard let scheme = runs.first else { return "?" }
        if runs.count > 1, runs[1] != scheme { return scheme + "://" + runs[1] }
        return scheme
    }

    /// `file__0.localstorage`, `foxy-app_wallet_0.localstorage`.
    static func legacyOrigin(_ file: URL) -> String {
        let parts = file.deletingPathExtension().lastPathComponent.components(separatedBy: "_")
        guard let scheme = parts.first, !scheme.isEmpty else { return "?" }
        return parts.count > 1 && !parts[1].isEmpty ? scheme + "://" + parts[1] : scheme
    }

    // MARK: Reading a store

    struct ReadError: Error, CustomStringConvertible {
        let description: String
    }

    /// Opens a copy of the database and its write-ahead log in `scratch`, so
    /// WebKit's own files are only ever read, never opened by SQLite (which
    /// would write beside them). APFS makes the copy a clone.
    static func withCopy<T>(of file: URL, scratch: URL, _ body: (OpaquePointer) throws -> T) throws -> T {
        let fm = FileManager.default
        let dir = scratch.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: dir) }
        let copy = dir.appendingPathComponent(file.lastPathComponent)
        try fm.copyItem(at: file, to: copy)
        for suffix in ["-wal", "-journal"] where fm.fileExists(atPath: file.path + suffix) {
            try fm.copyItem(at: URL(fileURLWithPath: file.path + suffix), to: URL(fileURLWithPath: copy.path + suffix))
        }
        var handle: OpaquePointer?
        guard sqlite3_open_v2(copy.path, &handle, SQLITE_OPEN_READWRITE, nil) == SQLITE_OK, let db = handle else {
            let why = handle.map { String(cString: sqlite3_errmsg($0)) } ?? "no handle"
            sqlite3_close(handle)
            throw ReadError(description: "could not open: \(why)")
        }
        defer { sqlite3_close(db) }
        return try body(db)
    }

    private static func each(_ db: OpaquePointer, _ sql: String, bind: [String] = [],
                             _ row: (OpaquePointer) -> Void) throws {
        var st: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &st, nil) == SQLITE_OK, let st else {
            throw ReadError(description: "no ItemTable: \(String(cString: sqlite3_errmsg(db)))")
        }
        defer { sqlite3_finalize(st) }
        let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
        for (i, text) in bind.enumerated() {
            sqlite3_bind_text(st, Int32(i + 1), text, -1, transient)
        }
        while true {
            let rc = sqlite3_step(st)
            if rc == SQLITE_DONE { return }
            guard rc == SQLITE_ROW else { throw ReadError(description: "read stopped: \(String(cString: sqlite3_errmsg(db)))") }
            row(st)
        }
    }

    /// A column as WebKit stored it: a blob of UTF-16 code units,
    /// little-endian, which is what it writes; or text. `repaired` says a
    /// lone surrogate in the blob could not be carried and was replaced.
    static func text(_ st: OpaquePointer, _ col: Int32) -> (value: String, repaired: Bool)? {
        let n = Int(sqlite3_column_bytes(st, col))
        switch sqlite3_column_type(st, col) {
        case SQLITE_NULL:
            return nil
        case SQLITE_BLOB:
            guard n > 0, let p = sqlite3_column_blob(st, col) else { return ("", false) }
            let raw = UnsafeRawBufferPointer(start: p, count: n)
            if n % 2 != 0 { return (String(decoding: raw, as: UTF8.self), false) }   // not UTF-16: read as UTF-8
            var units = [UInt16](repeating: 0, count: n / 2)
            for i in 0..<units.count { units[i] = UInt16(raw[2 * i]) | (UInt16(raw[2 * i + 1]) << 8) }
            let s = String(decoding: units, as: UTF16.self)
            return (s, !s.utf16.elementsEqual(units))
        default:
            guard n > 0, let p = sqlite3_column_text(st, col) else { return ("", false) }
            return (String(decoding: UnsafeRawBufferPointer(start: p, count: n), as: UTF8.self), false)
        }
    }

    /// Whether the database has WebKit's table at all. A database WebKit made
    /// and never wrote to has none, and holds nothing; a damaged one throws.
    private static func hasItemTable(_ db: OpaquePointer) throws -> Bool {
        var found = false
        try each(db, "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ItemTable'") { _ in found = true }
        return found
    }

    /// Counts what a store holds, reading only the values short enough to be empty ones.
    static func summary(of file: URL, scratch: URL) throws -> Contents {
        try withCopy(of: file, scratch: scratch) { db in
            var c = Contents()
            guard try hasItemTable(db) else { return c }
            try each(db, "SELECT key, CASE WHEN length(value) <= 16 THEN value END FROM ItemTable") { st in
                guard let key = text(st, 0)?.value else { return }
                add(key: key, short: text(st, 1)?.value, to: &c)
            }
            return c
        }
    }

    /// Every item in a store, as the page will be given them.
    static func items(of file: URL, scratch: URL) throws -> (items: [[String]], repaired: Int) {
        try withCopy(of: file, scratch: scratch) { db in
            var items: [[String]] = []
            var repaired = 0
            guard try hasItemTable(db) else { return (items, repaired) }
            try each(db, "SELECT key, value FROM ItemTable") { st in
                guard let key = text(st, 0), let value = text(st, 1) else { return }
                if key.repaired || value.repaired { repaired += 1 }
                items.append([key.value, value.value])
            }
            return (items, repaired)
        }
    }

    // MARK: The log

    static func short(_ path: String) -> String {
        path.split(separator: "/").map { $0.count > 16 ? String($0.prefix(8)) + "…" : String($0) }.joined(separator: "/")
    }

    static func describe(_ b: Bucket) -> String {
        let when = ISO8601DateFormatter().string(from: b.modified)
        let kb = max(1, (b.bytes + 1023) / 1024)
        return "\(short(b.path)) (origin \(b.origin), \(b.contents.items) items, \(b.contents.keys) keys of the wallet, "
            + "\(b.contents.piles) proof piles, \(kb) KB, modified \(when))"
    }
}
