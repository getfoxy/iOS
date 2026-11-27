import Foundation
import SQLite3
import CryptoKit
import Security

/// The wallet's store as a native file (docs: the native store design, part A).
///
/// One SQLite database, `Library/Application Support/FoxyStore/wallet.sqlite`,
/// with one table of keys and values, the same strings the page keeps in
/// localStorage today. Nothing of the wallet's schema is in it: a key is the
/// key's UTF-8 bytes and a value is the whole value.
///
///     kv(key BLOB PRIMARY KEY, form INTEGER, value BLOB, sum BLOB) WITHOUT ROWID
///     meta(name TEXT PRIMARY KEY, value)
///
/// `form 0` is UTF-8. `form 1` is the string's UTF-16 code units, little-endian,
/// used only when the string has a lone surrogate and so has no UTF-8 form: the
/// page gets back exactly the code units it wrote. Values are handled as
/// NSString, never as a Swift String, so nothing is repaired on the way.
///
/// `sum` is the first 8 bytes of SHA-256 over `key ‖ 0x00 ‖ form ‖ value`, and
/// `meta.rows` and `meta.fold` (the XOR of every row's sum) change in the same
/// transaction as the rows, so a missing or an extra row shows as well as a
/// damaged one.
///
/// One connection, held for the life of the process and used only on one
/// serial queue (StoreWriter's). Opened with `locking_mode=EXCLUSIVE` first, so
/// the write-ahead log keeps its index in memory and no shared-memory file is
/// made beside the database.
///
/// Nothing here is a keychain secret, and the two legacy words keys an old
/// install kept in the page are never written (`neverCopied`).
final class NativeStore {

    // MARK: Where, and the limits

    static let folderName = "FoxyStore"
    static let fileName = "wallet.sqlite"

    /// Native's own ceilings, in native bytes. A backstop, never the working
    /// limit. The page counts a string at one byte a character when every
    /// character is at or below U+00FF, and U+0080 to U+00FF take two bytes
    /// each in UTF-8; any other string is counted at two a character and takes
    /// at most three (a pair, four for two; the UTF-16 form, two). So a native
    /// size is at most twice the counted size, and the page's walls times two
    /// sit under both (36 MiB × 2 < 80 MiB, 10 MiB × 2 < 24 MiB): no write the
    /// page accepted reaches them.
    static let storeCeiling = 80 * 1024 * 1024
    static let valueCeiling = 24 * 1024 * 1024

    /// Beside the store, outside the database: the stage hint (read when the
    /// store cannot be) and the mark of a set-aside not yet finished.
    static let hintName = "hint"
    static let settingAsideName = "setting-aside"

    /// Words an old install kept in localStorage until the phone took them.
    /// Read from the old store only; never copied into the file.
    static let neverCopied: Set<String> = ["foxy.seed.v1", "foxy.seed.v1.toPhone"]

    /// Library/Application Support/FoxyStore, in the app's own container
    /// (never an App Group's: a suspended app holding a lock on a shared file
    /// is ended by iOS).
    static func liveFolder() -> URL? {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
            .appendingPathComponent(folderName, isDirectory: true)
    }

    static func file(in folder: URL) -> URL { folder.appendingPathComponent(fileName) }

    /// Whether a store file is there at all (a missing file has no `reached`,
    /// and the old store's keys decide: StoreStages).
    static func exists(in folder: URL) -> Bool {
        FileManager.default.fileExists(atPath: file(in: folder).path)
    }

    // MARK: Strings, exactly

    /// A value as it is written: its form and its bytes.
    struct Stored: Equatable {
        var form: UInt8
        var bytes: Data
    }

    static func units(_ s: NSString) -> [UInt16] {
        var out = [UInt16](repeating: 0, count: s.length)
        if !out.isEmpty { s.getCharacters(&out, range: NSRange(location: 0, length: s.length)) }
        return out
    }

    /// Whether every surrogate in these code units is half of a pair.
    @_optimize(speed)
    static func wellFormed(_ u: [UInt16]) -> Bool {
        u.withUnsafeBufferPointer { p in
            let n = p.count
            var i = 0
            while i < n {
                let c = p[i]
                if c < 0xD800 || c > 0xDFFF { i += 1; continue }
                guard c <= 0xDBFF, i + 1 < n, p[i + 1] >= 0xDC00, p[i + 1] <= 0xDFFF else { return false }
                i += 2
            }
            return true
        }
    }

    /// UTF-8 when every surrogate is paired, else the code units as UTF-16LE.
    /// One pass, written out by hand: a pile is megabytes and this runs on every
    /// write, in Debug builds too.
    @_optimize(speed)
    static func encode(_ s: NSString) -> Stored {
        let n = s.length
        if n == 0 { return Stored(form: 0, bytes: Data()) }
        let u = UnsafeMutablePointer<UInt16>.allocate(capacity: n)
        defer { u.deallocate() }
        s.getCharacters(u, range: NSRange(location: 0, length: n))
        let o = UnsafeMutablePointer<UInt8>.allocate(capacity: n * 3)
        defer { o.deallocate() }
        var i = 0, j = 0
        while i < n {
            let c = UInt32(u[i])
            if c < 0x80 { o[j] = UInt8(c); j += 1; i += 1; continue }
            if c < 0x800 {
                o[j] = UInt8(0xC0 | (c >> 6)); o[j + 1] = UInt8(0x80 | (c & 0x3F)); j += 2; i += 1; continue
            }
            if c >= 0xD800 && c <= 0xDFFF {
                guard c <= 0xDBFF, i + 1 < n else { return utf16(u, n) }
                let d = UInt32(u[i + 1])
                guard d >= 0xDC00 && d <= 0xDFFF else { return utf16(u, n) }
                let p = 0x10000 + ((c - 0xD800) << 10) + (d - 0xDC00)
                o[j] = UInt8(0xF0 | (p >> 18)); o[j + 1] = UInt8(0x80 | ((p >> 12) & 0x3F))
                o[j + 2] = UInt8(0x80 | ((p >> 6) & 0x3F)); o[j + 3] = UInt8(0x80 | (p & 0x3F))
                j += 4; i += 2; continue
            }
            o[j] = UInt8(0xE0 | (c >> 12)); o[j + 1] = UInt8(0x80 | ((c >> 6) & 0x3F)); o[j + 2] = UInt8(0x80 | (c & 0x3F))
            j += 3; i += 1
        }
        return Stored(form: 0, bytes: Data(bytes: o, count: j))
    }

    @_optimize(speed)
    private static func utf16(_ u: UnsafeMutablePointer<UInt16>, _ n: Int) -> Stored {
        var bytes = Data(count: n * 2)
        bytes.withUnsafeMutableBytes { raw in
            let b = raw.bindMemory(to: UInt8.self)
            for i in 0..<n { b[2 * i] = UInt8(truncatingIfNeeded: u[i]); b[2 * i + 1] = UInt8(truncatingIfNeeded: u[i] >> 8) }
        }
        return Stored(form: 1, bytes: bytes)
    }

    /// The string a stored value was, or nil when the bytes cannot be one
    /// (a damaged row: the sum would also differ, but this is checked first).
    static func decode(_ v: Stored) -> NSString? {
        switch v.form {
        case 0:
            // Foundation's UTF-8 reading refuses bytes that are not UTF-8 (and keeps a NUL)
            if v.bytes.isEmpty { return "" }
            return NSString(data: v.bytes, encoding: String.Encoding.utf8.rawValue)
        case 1:
            guard v.bytes.count % 2 == 0 else { return nil }
            var u = [UInt16](repeating: 0, count: v.bytes.count / 2)
            v.bytes.withUnsafeBytes { raw in
                for i in 0..<u.count { u[i] = UInt16(raw[2 * i]) | (UInt16(raw[2 * i + 1]) << 8) }
            }
            return NSString(characters: u, length: u.count)
        default:
            return nil
        }
    }

    /// A key's bytes, or nil for a key that is not well-formed text (the
    /// wallet makes none; such a batch is refused whole).
    static func keyBytes(_ k: NSString) -> Data? {
        let u = units(k)
        guard wellFormed(u) else { return nil }
        return Data(String(decoding: u, as: UTF16.self).utf8)
    }

    static func sum(key: Data, _ v: Stored) -> Data {
        var h = SHA256()
        h.update(data: key)
        h.update(data: Data([0, v.form]))
        h.update(data: v.bytes)
        return Data(h.finalize().prefix(8))
    }

    static func xor(_ a: Data, _ b: Data) -> Data {
        Data(zip(a, b).map { $0 ^ $1 })
    }

    static let zeroFold = Data(count: 8)

    // MARK: Opening, and what was found

    enum Opened {
        /// Opened, read whole with the phone unlocked, and every check passed.
        case good(NativeStore)
        /// Opened and read whole with the phone unlocked, and a check failed,
        /// or SQLite said the file is not a database or is damaged.
        case bad(String, reached: Int?)
        /// Could not be opened or read to the end, or the phone was locked by
        /// the end of the read. Nothing is decided on this.
        case unreadable(String)
    }

    struct Failure: Error, CustomStringConvertible {
        var code: Int32
        var message: String
        var description: String { "\(message) (SQLite \(code))" }
        /// SQLite's word that the file itself is damaged or not a database.
        var isDamage: Bool { let p = code & 0xff; return p == SQLITE_CORRUPT || p == SQLITE_NOTADB }
        /// The disk is full.
        var isFull: Bool { (code & 0xff) == SQLITE_FULL }
    }

    enum PutError: Error, CustomStringConvertible, Equatable {
        /// Past a native ceiling: the batch is refused whole (broken).
        case ceiling(String)
        /// A key with no UTF-8 form, or a value that is not a string (broken).
        case shape(String)
        /// SQLite refused the commit; `damage` when it says the file is damaged.
        case sqlite(Int32, String)

        var description: String {
            switch self {
            case .ceiling(let s): return "past a ceiling: " + s
            case .shape(let s): return "not storable: " + s
            case .sqlite(let c, let s): return "\(s) (SQLite \(c))"
            }
        }

        /// Broken: the store must not take another batch of this page.
        var isBroken: Bool {
            switch self {
            case .ceiling, .shape: return true
            case .sqlite(let c, _): let p = c & 0xff; return p == SQLITE_CORRUPT || p == SQLITE_NOTADB
            }
        }
        /// SQLite's word that the file itself is damaged or not a database: a connection that met it meets it again.
        var isDamage: Bool {
            if case .sqlite(let c, _) = self { let p = c & 0xff; return p == SQLITE_CORRUPT || p == SQLITE_NOTADB }
            return false
        }
    }

    let folder: URL
    private var db: OpaquePointer?
    /// key bytes → (sum, bytes counted for the ceiling), kept equal to the table.
    private var index: [Data: (sum: Data, size: Int)] = [:]
    private(set) var rows = 0
    private(set) var fold = NativeStore.zeroFold
    private(set) var bytes = 0
    /// The file had no tables until this open made them.
    private(set) var madeNow = false

    private init(folder: URL, db: OpaquePointer) {
        self.folder = folder
        self.db = db
    }

    deinit { close() }

    func close() {
        // a connection already closed (on its queue) is not used by closing it again: the last release of the
        // object, on whatever thread drops it, is not a use
        guard let db else { return }
        noteUse()
        opening = nil
        sqlite3_close_v2(db)
        self.db = nil
    }

    // MARK: One thread at a time

    /// Set by the writer that owns this connection: whether the caller is on its queue. The connection is opened
    /// without a mutex, so once a writer has it every use must be on that queue; a use anywhere else is counted
    /// (tests hold the count at zero) and said once in a Debug build.
    var onWriterQueue: (() -> Bool)?
    private let usesLock = NSLock()
    private var offQueue = 0
    var offQueueUses: Int { usesLock.lock(); defer { usesLock.unlock() }; return offQueue }

    private func noteUse() {
        guard let check = onWriterQueue, !check() else { return }
        usesLock.lock(); offQueue += 1; let first = offQueue == 1; usesLock.unlock()
        #if DEBUG
        if first { print("[foxy] store: THE FILE WAS USED OFF ITS WRITER'S QUEUE (\(Thread.isMainThread ? "main" : "another thread"))") }
        #endif
    }

    /// Tests: every write refused as a full disk refuses it (SQLite 13), reads untouched.
    var refuseWrites = false
    /// Tests: that many more writes are let through, then every one is refused as `refuseWrites` refuses it.
    var refuseWritesAfter: Int?

    /// Opens the store in `folder` (made, protected and kept out of backups
    /// first), sets the pragmas, replays the log, and checks every row.
    /// `unlocked` is asked again when the read is over: a read that ended with
    /// the phone locked decides nothing.
    static func open(folder: URL, unlocked: () -> Bool = { true }) -> Opened {
        do {
            try prepare(folder)
        } catch {
            return .unreadable("the store's folder could not be made: \(error)")
        }
        let path = file(in: folder).path
        var handle: OpaquePointer?
        var flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_NOMUTEX
        #if os(iOS)
        flags |= SQLITE_OPEN_FILEPROTECTION_COMPLETEUNLESSOPEN
        #endif
        let rc = sqlite3_open_v2(path, &handle, flags, nil)
        guard rc == SQLITE_OK, let handle else {
            let why = handle.map { String(cString: sqlite3_errmsg($0)) } ?? "no handle"
            if let handle { sqlite3_close_v2(handle) }
            let f = Failure(code: rc, message: why)
            return f.isDamage ? .bad("opening: \(f)", reached: nil) : .unreadable("opening: \(f)")
        }
        let store = NativeStore(folder: folder, db: handle)
        let result: Opened
        do {
            try store.setPragmas()
            try store.makeTablesIfNew()
            try store.checkWhole()
            result = .good(store)
        } catch let f as Failure {
            store.close()
            result = f.isDamage ? .bad(f.description, reached: nil) : .unreadable(f.description)
        } catch let bad as BadFile {
            let reached = store.tryReached()
            store.close()
            result = .bad(bad.why, reached: reached)
        } catch {
            store.close()
            result = .unreadable("\(error)")
        }
        // the answer counts only if the phone was still unlocked at the end of the read
        guard unlocked() else {
            if case .good(let s) = result { s.close() }
            return .unreadable("the phone was locked during the read")
        }
        if case .good = result { protect(folder) }
        return result
    }

    /// A check that failed on a file that was read whole.
    struct BadFile: Error { var why: String }

    private static func prepare(_ folder: URL) throws {
        let fm = FileManager.default
        if !fm.fileExists(atPath: folder.path) {
            try fm.createDirectory(at: folder, withIntermediateDirectories: true)
        }
        // before the store is opened or made: a set-aside a kill cut short is
        // finished, and a log with no file beside it is moved aside, because
        // SQLite would replay it into the new, empty file
        try finishSetAside(folder: folder)
        try moveOrphans(folder: folder)
        protect(folder)
    }

    /// The pragmas, in this order: the exclusive lock before WAL, so the log
    /// keeps its index in the process's memory and no -shm file is made.
    static let pragmas: [(String, String)] = [
        ("locking_mode", "EXCLUSIVE"),
        ("journal_mode", "WAL"),
        ("synchronous", "FULL"),
        ("fullfsync", "ON"),
        ("checkpoint_fullfsync", "ON"),
        ("secure_delete", "ON"),
        ("journal_size_limit", "4194304"),
        ("temp_store", "MEMORY"),
        // never inside a commit a held action waits on: Foxy folds the log
        // itself when nothing is held (StoreWriter)
        ("wal_autocheckpoint", "0"),
    ]

    private func setPragmas() throws {
        for (name, value) in Self.pragmas {
            try exec("PRAGMA \(name)=\(value)")
        }
    }

    /// A pragma's value as SQLite reads it back (tests).
    func pragma(_ name: String) -> String? {
        var out: String?
        try? each("PRAGMA \(name)") { st in out = Self.column(st, 0) }
        return out
    }

    private func makeTablesIfNew() throws {
        var tables: Set<String> = []
        try each("SELECT name FROM sqlite_master WHERE type='table'") { st in
            if let n = Self.column(st, 0) { tables.insert(n) }
        }
        if tables.contains("meta") {
            guard tables.contains("kv") else { throw BadFile(why: "meta without kv") }
            return
        }
        if tables.contains("kv") {
            var n = 0
            try each("SELECT count(*) FROM kv") { st in n = Int(sqlite3_column_int64(st, 0)) }
            if n > 0 { throw BadFile(why: "\(n) rows and no meta") }
        }
        // tables that are not the store's: another app's file under the store's name, never a new phone's
        let foreign = tables.subtracting(["kv"]).filter { !$0.hasPrefix("sqlite_") }
        if !foreign.isEmpty { throw BadFile(why: "\(foreign.count) table(s) that are not the store's") }
        // a file with no meta table and nothing else is a new file (reached 0), never a bad one
        try exec("BEGIN IMMEDIATE")
        do {
            try exec("CREATE TABLE IF NOT EXISTS kv(key BLOB PRIMARY KEY, form INTEGER NOT NULL, value BLOB NOT NULL, sum BLOB NOT NULL) WITHOUT ROWID")
            try exec("CREATE TABLE meta(name TEXT PRIMARY KEY, value)")
            try run("INSERT INTO meta(name, value) VALUES ('rows', '0'), ('reached', '0'), ('made', ?)",
                    [.text(String(Int(Date().timeIntervalSince1970)))])
            try run("INSERT INTO meta(name, value) VALUES ('fold', ?)", [.blob(Self.zeroFold)])
            try run("INSERT INTO meta(name, value) VALUES ('salt', ?)", [.blob(Self.newSalt())])
            try exec("COMMIT")
        } catch {
            _ = try? exec("ROLLBACK")
            throw error
        }
        madeNow = true
    }

    /// quick_check, then every row read, its sum made again, and the count and
    /// the fold held to meta.
    private func checkWhole() throws {
        var verdict: [String] = []
        try each("PRAGMA quick_check") { st in verdict.append(Self.column(st, 0) ?? "") }
        guard verdict == ["ok"] else { throw BadFile(why: "quick_check: " + verdict.prefix(3).joined(separator: "; ")) }
        var n = 0
        var f = Self.zeroFold
        var total = 0
        var idx: [Data: (sum: Data, size: Int)] = [:]
        var problem: String?
        /* The rows as readAll gives them, kept from this read for the first page load (PERF-APP-03): the launch read
         * every row here, decoded it and dropped it, and read and decoded all of them again for the page. */
        var snap: [(key: NSString, value: NSString)] = []
        try each("SELECT key, form, value, sum FROM kv ORDER BY key") { st in
            guard problem == nil else { return }
            let key = Self.blob(st, 0)
            let form = sqlite3_column_int(st, 1)
            let value = Self.blob(st, 2)
            let s = Self.blob(st, 3)
            guard form == 0 || form == 1 else { problem = "a row of form \(form)"; return }
            let v = Stored(form: UInt8(form), bytes: value)
            guard String(data: key, encoding: .utf8) != nil,
                  let k = NSString(data: key, encoding: String.Encoding.utf8.rawValue) ?? (key.isEmpty ? "" : nil) else {
                problem = "a key that is not UTF-8"; return
            }
            guard let decoded = Self.decode(v) else { problem = "a value that is not its form"; return }
            let made = Self.sum(key: key, v)
            guard made == s else { problem = "a row whose sum differs"; return }
            n += 1
            f = Self.xor(f, made)
            total += key.count + value.count
            idx[key] = (made, key.count + value.count)
            snap.append((k, decoded))
        }
        if let problem { throw BadFile(why: problem) }
        guard let metaRows = meta("rows").flatMap(Int.init), metaRows == n else {
            throw BadFile(why: "\(n) rows and meta says \(meta("rows") ?? "nothing")")
        }
        guard let metaFold = metaBlob("fold"), metaFold == f else { throw BadFile(why: "the fold differs") }
        guard let r = meta("reached").flatMap(Int.init), (0...3).contains(r) else {
            throw BadFile(why: "reached is \(meta("reached") ?? "missing")")
        }
        rows = n
        fold = f
        bytes = total
        index = idx
        opening = snap
        if let s = metaBlob("salt"), s.count == 16 {
            salt = s
        } else {
            // a file made before the salt was: one is made now, once
            let s = Self.newSalt()
            try exec("BEGIN IMMEDIATE")
            do {
                try run("INSERT OR REPLACE INTO meta(name, value) VALUES ('salt', ?)", [.blob(s)])
                try exec("COMMIT")
            } catch {
                _ = try? exec("ROLLBACK")
                throw error
            }
            salt = s
        }
    }

    /// 16 random bytes, made with the file and never exported: the key of the
    /// report's name hashes (StoreReport.nameHash), so a report cannot be
    /// matched against the hashes of known mints' key names.
    private(set) var salt = Data()

    static func newSalt() -> Data {
        var b = [UInt8](repeating: 0, count: 16)
        let rc = SecRandomCopyBytes(kSecRandomDefault, b.count, &b)
        precondition(rc == errSecSuccess, "no random bytes for the store's salt")
        return Data(b)
    }

    private func tryReached() -> Int? {
        guard db != nil else { return nil }
        return meta("reached").flatMap(Int.init)
    }

    // MARK: Reading

    /// The rows the open's check read and verified, given once to the first readAll and dropped by any write
    /// (PERF-APP-03): the same rows, checked, without a second read of the whole file.
    private var opening: [(key: NSString, value: NSString)]?

    /// Whether the open's rows are still held for the first readAll (tests).
    var holdsOpeningRows: Bool { opening != nil }

    /// Every row, as the page wrote it, in key order.
    func readAll() throws -> [(key: NSString, value: NSString)] {
        if let rows = opening {
            opening = nil
            return rows
        }
        var out: [(NSString, NSString)] = []
        var problem: String?
        try each("SELECT key, form, value FROM kv ORDER BY key") { st in
            let key = Self.blob(st, 0)
            let v = Stored(form: UInt8(truncatingIfNeeded: sqlite3_column_int(st, 1)), bytes: Self.blob(st, 2))
            guard let k = NSString(data: key, encoding: String.Encoding.utf8.rawValue) ?? (key.isEmpty ? "" : nil),
                  let value = Self.decode(v) else { problem = "a row could not be read back"; return }
            out.append((k, value))
        }
        if let problem { throw Failure(code: SQLITE_CORRUPT, message: problem) }
        return out
    }

    /// One row's value, or nil when the file has none.
    func value(_ key: String) -> NSString? {
        guard let kb = Self.keyBytes(key as NSString), index[kb] != nil else { return nil }
        var out: NSString?
        try? each("SELECT form, value FROM kv WHERE key = ?", [.blob(kb)]) { st in
            out = Self.decode(Stored(form: UInt8(truncatingIfNeeded: sqlite3_column_int(st, 0)), bytes: Self.blob(st, 1)))
        }
        return out
    }

    /// The sums by key, for comparing with the old store without the values.
    func sums() -> [Data: Data] { index.mapValues { $0.sum } }

    // MARK: Writing

    /// One change: a value, or nil to remove the key.
    struct Change {
        var key: NSString
        var value: NSString?
    }

    /// Writes `changes` (already one per key) and `meta` in one transaction
    /// and commits. A commit that returns has been forced to the flash
    /// (`synchronous=FULL`, `fullfsync`). Anything thrown leaves the file and
    /// this object as they were.
    func put(_ changes: [Change], meta extra: [String: String] = [:]) throws {
        guard db != nil else { throw PutError.sqlite(SQLITE_MISUSE, "the store is closed") }
        // the open's rows are the file's no longer
        opening = nil
        // everything worked out before the transaction, so a refusal changes nothing
        struct Row { var key: Data; var value: Stored?; var sum: Data?; var size: Int }
        var plan: [Row] = []
        var n = rows, f = fold, total = bytes
        var idx = index
        for c in changes {
            guard let k = Self.keyBytes(c.key) else { throw PutError.shape("a key with no UTF-8 form") }
            if Self.neverCopied.contains(c.key as String) { continue }
            let old = idx[k]
            if let old { n -= 1; f = Self.xor(f, old.sum); total -= old.size }
            if let value = c.value {
                let v = Self.encode(value)
                guard v.bytes.count <= Self.valueCeiling else {
                    throw PutError.ceiling("a value of \(v.bytes.count) bytes")
                }
                let s = Self.sum(key: k, v)
                n += 1; f = Self.xor(f, s); total += k.count + v.bytes.count
                idx[k] = (s, k.count + v.bytes.count)
                plan.append(Row(key: k, value: v, sum: s, size: k.count + v.bytes.count))
            } else {
                idx[k] = nil
                if old != nil { plan.append(Row(key: k, value: nil, sum: nil, size: 0)) }
            }
        }
        guard total <= Self.storeCeiling else { throw PutError.ceiling("a store of \(total) bytes") }
        do {
            try exec("BEGIN IMMEDIATE")
            do {
                for r in plan {
                    if let v = r.value, let s = r.sum {
                        try run("INSERT OR REPLACE INTO kv(key, form, value, sum) VALUES (?, ?, ?, ?)",
                                [.blob(r.key), .int(Int64(v.form)), .blob(v.bytes), .blob(s)])
                    } else {
                        try run("DELETE FROM kv WHERE key = ?", [.blob(r.key)])
                    }
                }
                try run("INSERT OR REPLACE INTO meta(name, value) VALUES ('rows', ?)", [.text(String(n))])
                try run("INSERT OR REPLACE INTO meta(name, value) VALUES ('fold', ?)", [.blob(f)])
                for (name, value) in extra.sorted(by: { $0.key < $1.key }) {
                    try run("INSERT OR REPLACE INTO meta(name, value) VALUES (?, ?)", [.text(name), .text(value)])
                }
                try exec("COMMIT")
            } catch {
                _ = try? exec("ROLLBACK")
                throw error
            }
        } catch let f as Failure {
            throw PutError.sqlite(f.code, f.message)
        }
        rows = n
        fold = f
        bytes = total
        index = idx
        noteHint(extra["reached"])
    }

    // MARK: meta

    func meta(_ name: String) -> String? {
        var out: String?
        try? each("SELECT value FROM meta WHERE name = ?", [.text(name)]) { st in out = Self.column(st, 0) }
        return out
    }

    private func metaBlob(_ name: String) -> Data? {
        var out: Data?
        try? each("SELECT value FROM meta WHERE name = ?", [.text(name)]) { st in out = Self.blob(st, 0) }
        return out
    }

    /// Meta values alone, in one transaction (no row changes).
    func setMeta(_ values: [String: String?]) throws {
        do {
            try exec("BEGIN IMMEDIATE")
            do {
                for (name, value) in values.sorted(by: { $0.key < $1.key }) {
                    guard !["rows", "fold"].contains(name) else { continue }
                    if let value {
                        try run("INSERT OR REPLACE INTO meta(name, value) VALUES (?, ?)", [.text(name), .text(value)])
                    } else {
                        try run("DELETE FROM meta WHERE name = ?", [.text(name)])
                    }
                }
                try exec("COMMIT")
            } catch {
                _ = try? exec("ROLLBACK")
                throw error
            }
        } catch let f as Failure {
            throw PutError.sqlite(f.code, f.message)
        }
        Self.metaWritten?(values.keys.sorted())
        noteHint(values["reached"] ?? nil)
    }

    /// Tests: told of every meta write committed, by the names it wrote, on the thread that wrote it.
    static var metaWritten: (([String]) -> Void)?

    var reached: Int { meta("reached").flatMap(Int.init) ?? 0 }

    /// After `reached` of 2 or more is committed: the hint beside the file.
    private func noteHint(_ reached: String?) {
        // a stage this build knows, 2 or 3: never one past it, which would stop every later launch as a newer build's
        guard let r = reached.flatMap(Int.init), (2...StoreStages.lastStage).contains(r) else { return }
        if (Self.readHint(folder: folder) ?? 0) < r { Self.writeHint(folder: folder, reached: r) }
    }

    // MARK: The hint

    /// `FoxyStore/hint`: the stage a phone had reached when the store was last
    /// read, as a few ASCII digits. Only a hint, read in one case alone (the
    /// store unreadable twice, StoreStages.decide): `meta.reached` is the truth.
    /// Kept out of backups (so a phone restored from another phone's backup
    /// does not start with it), and readable from the first unlock on, so it
    /// can be read when the store's own class refuses.
    static func readHint(folder: URL) -> Int? {
        guard let d = try? Data(contentsOf: folder.appendingPathComponent(hintName)), d.count <= 8,
              let s = String(data: d, encoding: .ascii) else { return nil }
        return Int(s.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    /// Whether it was written. A launch whose file is past the hint writes it again (StoreLaunch.act).
    @discardableResult
    static func writeHint(folder: URL, reached: Int) -> Bool {
        let url = folder.appendingPathComponent(hintName)
        var ok = true
        do {
            #if os(iOS)
            try Data(String(reached).utf8).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            #else
            try Data(String(reached).utf8).write(to: url, options: [.atomic])
            #endif
        } catch {
            ok = false
        }
        protect(folder)
        return ok
    }

    // MARK: The seed's tag

    /// The seed's fingerprint kept in `meta.seedTag`: the first 8 bytes of
    /// SHA-256 over one public key the seed derives at a fixed index, as hex.
    /// Never the words, never a private key. Native makes the key (as it makes
    /// the lock keys, without noting the index as served) and writes the tag
    /// when the file is made and whenever the seed changes. Build 26's ERASE
    /// always makes a new seed, so a tag that still matches says the old store
    /// was rolled back or replaced, not erased and used again (StoreStages).
    static func seedTag(publicKey: Data) -> String {
        Data(SHA256.hash(data: publicKey).prefix(8)).map { String(format: "%02x", $0) }.joined()
    }

    func setSeedTag(_ tag: String) throws { try setMeta(["seedTag": tag]) }

    var seedTag: String? { meta("seedTag") }

    /// The report rows kept (`reportsKept`), newest last.
    static let reportsKept = 20

    func addReport(_ line: String) throws {
        var names: [String] = []
        try? each("SELECT name FROM meta WHERE name LIKE 'report.%' ORDER BY name") { st in
            if let n = Self.column(st, 0) { names.append(n) }
        }
        let last = names.last.flatMap { Int($0.dropFirst("report.".count)) } ?? 0
        var change: [String: String?] = [String(format: "report.%08d", last + 1): line]
        for old in names.dropLast(max(0, Self.reportsKept - 1)) { change[old] = .some(nil) }
        try setMeta(change)
    }

    func reports() -> [String] {
        var out: [String] = []
        try? each("SELECT value FROM meta WHERE name LIKE 'report.%' ORDER BY name") { st in
            if let v = Self.column(st, 0) { out.append(v) }
        }
        return out
    }

    enum Fold: String {
        /// Copies what it can without waiting for anything (Foxy idle).
        case passive = "PASSIVE"
        /// Copies everything and empties the log (Foxy put away, or ERASE).
        case truncate = "TRUNCATE"
    }

    /// Folds the log back into the main file. Never run by SQLite inside a
    /// commit (`wal_autocheckpoint=0`): StoreWriter runs it when nothing is
    /// held and no batch is outstanding, and the launch when Foxy is put away.
    func checkpoint(_ how: Fold = .truncate) {
        _ = try? exec("PRAGMA wal_checkpoint(\(how.rawValue))")
    }

    /// The log's size on disk, in bytes (0 when there is none).
    func logBytes() -> Int {
        let wal = folder.appendingPathComponent(Self.fileName + "-wal")
        return (try? FileManager.default.attributesOfItem(atPath: wal.path)[.size] as? NSNumber)?.intValue ?? 0
    }

    // MARK: A bad file, set aside

    static let sideFiles = ["-wal", "-shm", "-journal"]

    /// Renames the store and the files beside it to `wallet.bad-<unix time>…`
    /// in the same folder, under the same protection and backup mark. Never
    /// deletes anything, however many there are. Returns the new name.
    ///
    /// The connection must be closed first. The order is the one a kill
    /// cannot turn into a wrong store: a mark naming the target, forced to the
    /// flash; the main file; then its log and the rest; then the mark removed.
    /// A kill after the main file has moved leaves a log with no file, which
    /// the next open moves aside (it is never replayed into a new file), and
    /// the mark makes that open finish the renames first. The other order
    /// would leave `wallet.sqlite` with no log: a file that reads as good,
    /// holding only the state of its last checkpoint.
    ///
    /// `stopAfter` (tests) returns after that many renames, as a kill would.
    @discardableResult
    static func setAside(folder: URL, now: Date = Date(), stopAfter: Int? = nil) throws -> URL {
        let fm = FileManager.default
        let target = freeBadName(folder: folder, prefix: "wallet.bad-", now: now)
        let mark = folder.appendingPathComponent(settingAsideName)
        try writeForced(Data(target.lastPathComponent.utf8), to: mark)
        syncFolder(folder)
        var done = 0
        func stop() -> Bool { if let s = stopAfter, done >= s { return true }; return false }
        if stop() { return target }
        let main = file(in: folder)
        if fm.fileExists(atPath: main.path) {
            try fm.moveItem(at: main, to: target)
            syncFolder(folder)
            done += 1
            if stop() { return target }
        }
        for side in sideFiles {
            let from = folder.appendingPathComponent(fileName + side)
            if fm.fileExists(atPath: from.path) {
                try fm.moveItem(at: from, to: folder.appendingPathComponent(target.lastPathComponent + side))
                syncFolder(folder)
                done += 1
                if stop() { return target }
            }
        }
        try? fm.removeItem(at: mark)
        syncFolder(folder)
        protect(folder)
        return target
    }

    /// A set-aside a kill cut short, finished: whatever of the store is still
    /// under the live names goes to the name the mark gives.
    static func finishSetAside(folder: URL) throws {
        let fm = FileManager.default
        let mark = folder.appendingPathComponent(settingAsideName)
        guard fm.fileExists(atPath: mark.path) else { return }
        let named = (try? Data(contentsOf: mark)).flatMap { String(data: $0, encoding: .utf8) } ?? ""
        let target: URL
        if named.hasPrefix("wallet.bad-"), named.hasSuffix(".sqlite"), !named.contains("/") {
            target = folder.appendingPathComponent(named)
        } else {
            target = freeBadName(folder: folder, prefix: "wallet.bad-", now: Date())
        }
        let main = file(in: folder)
        if fm.fileExists(atPath: main.path) {
            if fm.fileExists(atPath: target.path) {
                // never written over: the live file goes under a name of its own, with its log
                let other = freeBadName(folder: folder, prefix: "wallet.bad-", now: Date())
                try fm.moveItem(at: main, to: other)
                for side in sideFiles {
                    let from = folder.appendingPathComponent(fileName + side)
                    if fm.fileExists(atPath: from.path) {
                        try fm.moveItem(at: from, to: folder.appendingPathComponent(other.lastPathComponent + side))
                    }
                }
            } else {
                try fm.moveItem(at: main, to: target)
            }
            syncFolder(folder)
        }
        for side in sideFiles {
            let from = folder.appendingPathComponent(fileName + side)
            let to = folder.appendingPathComponent(target.lastPathComponent + side)
            if fm.fileExists(atPath: from.path) && !fm.fileExists(atPath: to.path) {
                try fm.moveItem(at: from, to: to)
                syncFolder(folder)
            }
        }
        try? fm.removeItem(at: mark)
        syncFolder(folder)
    }

    /// A log, shared-memory or journal file with no `wallet.sqlite` beside it
    /// is moved aside, under the newest `wallet.bad-` name when that name has
    /// no such file yet, else `wallet.orphan-<unix time>`. SQLite replays a log
    /// it finds beside a new, empty file.
    static func moveOrphans(folder: URL, now: Date = Date()) throws {
        let fm = FileManager.default
        guard !fm.fileExists(atPath: file(in: folder).path) else { return }
        let orphans = sideFiles.filter { fm.fileExists(atPath: folder.appendingPathComponent(fileName + $0).path) }
        guard !orphans.isEmpty else { return }
        let newestBad = setAsideFiles(folder: folder).map(\.name)
            .filter { $0.hasPrefix("wallet.bad-") && $0.hasSuffix(".sqlite") }
            .max { badStamp($0).lexicographicallyPrecedes(badStamp($1)) }
        var base: String
        if let newestBad, orphans.allSatisfy({ !fm.fileExists(atPath: folder.appendingPathComponent(newestBad + $0).path) }) {
            base = newestBad
        } else {
            base = freeBadName(folder: folder, prefix: "wallet.orphan-", now: now).lastPathComponent
        }
        for side in orphans {
            try fm.moveItem(at: folder.appendingPathComponent(fileName + side), to: folder.appendingPathComponent(base + side))
        }
        syncFolder(folder)
    }

    /// The unix time (and the count after it) of a set-aside name, for "newest".
    private static func badStamp(_ name: String) -> [Int] {
        let core = name.dropFirst("wallet.bad-".count).prefix { $0 != "." }
        return core.split(separator: "-").map { Int($0) ?? 0 }
    }

    private static func freeBadName(folder: URL, prefix: String, now: Date) -> URL {
        let fm = FileManager.default
        let t = String(Int(now.timeIntervalSince1970))
        var stamp = t
        var n = 1
        func taken(_ s: String) -> Bool {
            let base = folder.appendingPathComponent("\(prefix)\(s).sqlite").path
            return ([""] + sideFiles).contains { fm.fileExists(atPath: base + $0) }
        }
        while taken(stamp) {
            n += 1
            stamp = t + "-\(n)"
        }
        return folder.appendingPathComponent("\(prefix)\(stamp).sqlite")
    }

    /// Written and forced to the flash before anything that depends on it.
    static func writeForced(_ data: Data, to url: URL) throws {
        try data.write(to: url, options: [.atomic])
        let fd = Darwin.open(url.path, O_RDONLY)
        guard fd >= 0 else { return }
        defer { Darwin.close(fd) }
        if fcntl(fd, F_FULLFSYNC) != 0 { _ = fsync(fd) }
    }

    /// The folder's entries forced to the flash, so a rename is not undone.
    private static func syncFolder(_ folder: URL) {
        let fd = Darwin.open(folder.path, O_RDONLY)
        guard fd >= 0 else { return }
        defer { Darwin.close(fd) }
        if fcntl(fd, F_FULLFSYNC) != 0 { _ = fsync(fd) }
    }

    /// The files set aside (and logs found with no file), with their sizes,
    /// for the storage screen and for ERASE's confirmation.
    static func setAsideFiles(folder: URL) -> [(name: String, bytes: Int)] {
        let fm = FileManager.default
        let names = (try? fm.contentsOfDirectory(atPath: folder.path)) ?? []
        return names.filter { $0.hasPrefix("wallet.bad-") || $0.hasPrefix("wallet.orphan-") }.sorted().map { name in
            let size = (try? fm.attributesOfItem(atPath: folder.appendingPathComponent(name).path)[.size] as? NSNumber)?.intValue ?? 0
            return (name, size)
        }
    }

    /// ERASE only: every file set aside is removed. Each is a whole wallet
    /// (pieces, lock rows, card rows), and ERASE is the person asking for the
    /// wallet to go. Nothing else in Foxy removes them. The live store is
    /// folded with TRUNCATE by the caller first (`checkpoint(.truncate)`), so
    /// no old page of it lingers in a log. Returns the names removed.
    @discardableResult
    static func removeSetAside(folder: URL) -> [String] {
        let fm = FileManager.default
        var gone: [String] = []
        for (name, _) in setAsideFiles(folder: folder) {
            if (try? fm.removeItem(at: folder.appendingPathComponent(name))) != nil { gone.append(name) }
        }
        if !gone.isEmpty { syncFolder(folder) }
        return gone
    }

    // MARK: Protection and backups

    /// The class the old store has today: readable while the phone is locked
    /// only by a file already open, so a payment reaching a live page is
    /// written as when unlocked, and a closed file cannot be opened locked.
    #if os(iOS)
    static let protection: FileProtectionType = .completeUnlessOpen
    #endif

    /// The backup mark and the protection class on the folder and every file
    /// in it, set again at each open: SQLite makes the log beside the file.
    static func protect(_ folder: URL) {
        let fm = FileManager.default
        var all = [folder]
        if let names = try? fm.contentsOfDirectory(atPath: folder.path) {
            all += names.map { folder.appendingPathComponent($0) }
        }
        for url in all {
            var u = url
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try? u.setResourceValues(values)
            #if os(iOS)
            // the hint must be readable when the store's own class refuses
            let cls: FileProtectionType = url.lastPathComponent == hintName
                ? .completeUntilFirstUserAuthentication : protection
            try? fm.setAttributes([.protectionKey: cls], ofItemAtPath: url.path)
            #endif
        }
    }

    // MARK: SQLite, small

    enum Bind {
        case text(String)
        case blob(Data)
        case int(Int64)
    }

    private static let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

    private func fail(_ rc: Int32) -> Failure {
        Failure(code: sqlite3_extended_errcode(db), message: db.map { String(cString: sqlite3_errmsg($0)) } ?? "closed")
            .withPrimary(rc)
    }

    private func exec(_ sql: String) throws {
        noteUse()
        if sql.hasPrefix("BEGIN"), let n = refuseWritesAfter {
            if n <= 0 { refuseWrites = true } else { refuseWritesAfter = n - 1 }
        }
        if refuseWrites && sql.hasPrefix("BEGIN") { throw Failure(code: SQLITE_FULL, message: "database or disk is full") }
        let rc = sqlite3_exec(db, sql, nil, nil, nil)
        guard rc == SQLITE_OK else { throw fail(rc) }
    }

    private func prepare(_ sql: String, _ binds: [Bind]) throws -> OpaquePointer {
        noteUse()
        var st: OpaquePointer?
        let rc = sqlite3_prepare_v2(db, sql, -1, &st, nil)
        guard rc == SQLITE_OK, let st else { throw fail(rc) }
        for (i, b) in binds.enumerated() {
            let at = Int32(i + 1)
            switch b {
            case .text(let s): sqlite3_bind_text(st, at, s, -1, Self.transient)
            case .blob(let d):
                if d.isEmpty { sqlite3_bind_zeroblob(st, at, 0) }
                else { _ = d.withUnsafeBytes { sqlite3_bind_blob(st, at, $0.baseAddress, Int32(d.count), Self.transient) } }
            case .int(let n): sqlite3_bind_int64(st, at, n)
            }
        }
        return st
    }

    private func run(_ sql: String, _ binds: [Bind]) throws {
        let st = try prepare(sql, binds)
        defer { sqlite3_finalize(st) }
        let rc = sqlite3_step(st)
        guard rc == SQLITE_DONE || rc == SQLITE_ROW else { throw fail(rc) }
    }

    private func each(_ sql: String, _ binds: [Bind] = [], _ row: (OpaquePointer) -> Void) throws {
        let st = try prepare(sql, binds)
        defer { sqlite3_finalize(st) }
        while true {
            let rc = sqlite3_step(st)
            if rc == SQLITE_ROW { row(st); continue }
            if rc == SQLITE_DONE { return }
            throw fail(rc)
        }
    }

    private static func column(_ st: OpaquePointer, _ i: Int32) -> String? {
        guard let c = sqlite3_column_text(st, i) else { return nil }
        return String(cString: c)
    }

    private static func blob(_ st: OpaquePointer, _ i: Int32) -> Data {
        let n = Int(sqlite3_column_bytes(st, i))
        guard n > 0, let p = sqlite3_column_blob(st, i) else { return Data() }
        return Data(bytes: p, count: n)
    }
}

private extension NativeStore.Failure {
    /// The extended code when SQLite has one for this failure, else the code returned.
    func withPrimary(_ rc: Int32) -> NativeStore.Failure {
        var f = self
        if (f.code & 0xff) != (rc & 0xff) { f.code = rc }
        return f
    }
}

/// The store's one serial queue (`storeQueue`) and the group commit.
///
/// Batches arrive on the main thread in the order the page made them. Every
/// batch waiting when the queue gets to them is applied in that order inside
/// one transaction, with only the last value of each key written (the group is
/// atomic, so the earlier ones are never visible on disk), and committed. The
/// conversion to UTF-8 or UTF-16 and the hashing are done here, never on the
/// main thread. After any kill the file holds the first N batches whole.
///
/// A commit that fails in a way that may pass (no room, an I/O error) keeps
/// every batch it had, in order, and tries again every `retryAfter` seconds;
/// one that fails for good (a batch past a ceiling, a key with no UTF-8 form, a
/// damaged file) stops the writer. Either is told to the main thread.
final class StoreWriter {

    struct Batch {
        var gen: Int
        var seq: Int
        /// [[key, value or NSNull]], as the page posted them.
        var ops: [[Any]]
    }

    let queue = DispatchQueue(label: "foxy.store", qos: .userInitiated)
    /// Only touched on `queue`.
    private let store: NativeStore
    private let lock = NSLock()
    private var arriving: [Batch] = []
    private var drainScheduled = false
    /// On `queue`: a retry after a stalled commit is waiting. One chain of retries at a time: each batch that arrived
    /// during a stall used to start a chain of its own, and they multiplied until the first commit (STR-M1).
    private var retryScheduled = false
    /// On `queue`: batches of a failed commit, tried again first.
    private var carried: [Batch] = []
    private var stopped = false
    var retryAfter: TimeInterval = 2

    /// Main thread: the last batch of each page now durable.
    var committed: ([Int: Int]) -> Void = { _ in }
    /// Main thread: a commit failed; `retrying` when it is tried again.
    var failed: (NativeStore.PutError, Bool) -> Void = { _, _ in }
    /// Tests: a fault for the next commit (on `queue`), asked before each one.
    var fault: (() -> NativeStore.PutError?)?
    /// Where the callbacks run; the main queue in the app.
    var callbackQueue = DispatchQueue.main

    /// Commits made and their times in milliseconds, for the report. The writer's queue's: read on it (`onQueue`), never
    /// from another thread while a commit appends (STR-H14); a debug build stops a read anywhere else.
    var commitTimes: [Double] {
        #if DEBUG
        dispatchPrecondition(condition: .onQueue(queue))
        #endif
        return commitTimesKept
    }
    private var commitTimesKept: [Double] = []
    /// Checkpoints run by the writer and their times in milliseconds, apart
    /// from the commits' (the report carries both). The queue's, as `commitTimes`.
    var checkpointTimes: [Double] {
        #if DEBUG
        dispatchPrecondition(condition: .onQueue(queue))
        #endif
        return checkpointTimesKept
    }
    private var checkpointTimesKept: [Double] = []

    // MARK: Folding the log, never in front of a held action

    /// A checkpoint runs only after this long with no batch arriving.
    var foldIdle: TimeInterval = 1
    /// And at most this often while batches keep coming.
    var foldEvery: TimeInterval = 30
    /// Past this much log, the next commit is followed by a checkpoint at once.
    var foldAtOnceBytes = 16 * 1024 * 1024
    /// Set by the link (any thread): an action is held at the door.
    private var holdingNow = false
    private var lastBatchAt = Date.distantPast
    private var lastFoldAt = Date.distantPast
    private var foldScheduled = false
    /// On `queue`: a commit has landed since the last fold.
    private var unfolded = false

    private static let queueKey = DispatchSpecificKey<ObjectIdentifier>()

    init(store: NativeStore) {
        self.store = store
        let me = ObjectIdentifier(self)
        queue.setSpecific(key: Self.queueKey, value: me)
        let q = queue
        // from here on the connection is this queue's alone
        store.onWriterQueue = { [weak q] in q != nil && DispatchQueue.getSpecific(key: StoreWriter.queueKey) == me }
    }

    /// The link says whether anything is held at the door; while it is, the
    /// writer never folds the log (a fold is a second forced write).
    func setHolding(_ on: Bool) {
        lock.lock(); holdingNow = on; lock.unlock()
    }

    /// On `queue`, after a commit: a fold at once past the size, else one
    /// planned for when the writer has been idle long enough.
    private func planFold() {
        // past the size, at once, but never in front of an action held at the door (PERF-APP-17): a payment's own
        // commits came after a whole fold of the log; held, it waits for the idle fold below like any other
        lock.lock(); let held = holdingNow; lock.unlock()
        if store.logBytes() >= foldAtOnceBytes && !held {
            fold(.passive)
            return
        }
        guard !foldScheduled else { return }
        foldScheduled = true
        let wait = max(foldIdle, foldEvery - Date().timeIntervalSince(lastFoldAt))
        queue.asyncAfter(deadline: .now() + wait) { [weak self] in self?.foldIfIdle() }
    }

    private func foldIfIdle() {
        foldScheduled = false
        lock.lock()
        let isStopped = stopped
        let busy = holdingNow || !arriving.isEmpty || drainScheduled || isStopped
        lock.unlock()
        if isStopped { return }
        let quietFor = Date().timeIntervalSince(lastBatchAt)
        let sinceFold = Date().timeIntervalSince(lastFoldAt)
        if busy || !carried.isEmpty || quietFor < foldIdle || sinceFold < foldEvery {
            if unfolded { planFold() }
            return
        }
        fold(.passive)
    }

    private func fold(_ how: NativeStore.Fold) {
        let t0 = Date()
        store.checkpoint(how)
        lastFoldAt = Date()
        unfolded = false
        checkpointTimesKept.append(Date().timeIntervalSince(t0) * 1000)
        if checkpointTimesKept.count > 1000 { checkpointTimesKept.removeFirst(checkpointTimesKept.count - 1000) }
    }

    /// Foxy put away (inside a background task): after every batch put before
    /// it, the log folded whole and emptied. `done` runs on the queue with
    /// whether it could be (not while a commit is stalled or the writer stopped).
    func putAway(_ done: @escaping (Bool) -> Void) {
        queue.async {
            self.lock.lock(); let isStopped = self.stopped; self.lock.unlock()
            guard self.carried.isEmpty, !isStopped else { done(false); return }
            self.fold(.truncate)
            done(true)
        }
    }

    // MARK: What a page load is given

    /// The rows a page loaded now must see: the durable rows, then every
    /// batch native has received and not yet committed, in order (a stalled
    /// commit's group, then what arrived since). Never waits for a stalled
    /// commit: nothing can leave on those batches while it is stalled, and
    /// they are the page's own past. `done` runs on the queue.
    func view(_ done: @escaping (Result<[(key: NSString, value: NSString)], Error>) -> Void) {
        queue.async {
            self.lock.lock()
            let waiting = self.arriving
            self.lock.unlock()
            do {
                var rows = try self.store.readAll()
                let pending = self.carried + waiting
                if !pending.isEmpty {
                    var at: [NSString: Int] = [:]
                    for (i, r) in rows.enumerated() { at[r.key] = i }
                    var removed = Set<Int>()
                    for c in try Self.collapse(pending) {
                        if let i = at[c.key] {
                            if let v = c.value { rows[i].value = v; removed.remove(i) } else { removed.insert(i) }
                        } else if let v = c.value {
                            at[c.key] = rows.count
                            rows.append((c.key, v))
                        }
                    }
                    if !removed.isEmpty { rows = rows.enumerated().filter { !removed.contains($0.offset) }.map(\.element) }
                }
                done(.success(rows))
            } catch {
                done(.failure(error))
            }
        }
    }

    /// The maker `WebSchemeHandler.armStoreScript` takes, for one page load: made from `view`, the durable rows plus
    /// the batches received, never waiting for a stalled commit. A view that cannot be read answers nil, and the page
    /// then stops at its card rather than start empty.
    func storeScriptMaker(gen: Int, stalled: @escaping () -> Bool = { false }) -> (@escaping (Data?) -> Void) -> Void {
        return { [weak self] done in
            guard let self else { done(nil); return }
            self.view { result in
                switch result {
                case .success(let rows):
                    let langRow = rows.first { ($0.key as String) == "foxy.lang" }
                    StoreLangLink.onChange?(langRow?.value as String?)
                    // asked as the script is made, after the view: a stall told later reaches the page by `_stalled`
                    done(StoreScript.make(gen: gen, report: self.store.reports(), data: rows, stalled: stalled()))
                case .failure:
                    done(nil)
                }
            }
        }
    }

    /// Main thread (or any): one batch, after every batch put before it.
    func put(_ b: Batch) {
        lock.lock()
        let drop = stopped
        if !drop { arriving.append(b) }
        let schedule = !drop && !drainScheduled
        if schedule { drainScheduled = true }
        lock.unlock()
        if schedule { queue.async { self.drain() } }
    }

    /// No batch is taken again (broken, or the copying stopped).
    func stop() {
        lock.lock()
        stopped = true
        arriving = []
        lock.unlock()
        queue.async { self.carried = [] }
    }

    /// A new page after a broken one: batches are taken again.
    /// What the broken page had sent and not committed is gone with it; the new
    /// page starts from the file.
    func resume() {
        lock.lock()
        stopped = false
        arriving = []
        lock.unlock()
        queue.async { self.carried = [] }
    }

    /// Runs `work` on the queue after every batch put before it, with the store.
    func onQueue(_ work: @escaping (NativeStore) -> Void) {
        queue.async { work(self.store) }
    }

    /// The last value of each key across a group, in the order first seen.
    static func collapse(_ group: [Batch]) throws -> [NativeStore.Change] {
        var order: [Data] = []
        var latest: [Data: NativeStore.Change] = [:]
        for b in group {
            for op in b.ops {
                guard op.count == 2, let key = op[0] as? NSString else { throw NativeStore.PutError.shape("an op that is not [key, value]") }
                guard let bytes = NativeStore.keyBytes(key) else { throw NativeStore.PutError.shape("a key with no UTF-8 form") }
                let value: NSString?
                if op[1] is NSNull { value = nil }
                else if let v = op[1] as? NSString { value = v }
                else { throw NativeStore.PutError.shape("a value that is not a string") }
                if latest[bytes] == nil { order.append(bytes) }
                latest[bytes] = NativeStore.Change(key: key, value: value)
            }
        }
        return order.compactMap { latest[$0] }
    }

    /// On `queue`: the stalled group tried again in `retryAfter`, unless a retry is already waiting.
    private func retryLater() {
        guard !retryScheduled else { return }
        retryScheduled = true
        queue.asyncAfter(deadline: .now() + retryAfter) {
            self.retryScheduled = false
            self.drain()
        }
    }

    private func drain() {
        lock.lock()
        let taken = arriving
        arriving = []
        drainScheduled = false
        let isStopped = stopped
        lock.unlock()
        guard !isStopped else { carried = []; return }
        let group = carried + taken
        guard !group.isEmpty else { return }
        let started = Date()
        do {
            if let f = fault?() { throw f }
            try store.put(try Self.collapse(group))
        } catch let e as NativeStore.PutError {
            if e.isBroken {
                carried = []
                lock.lock(); stopped = true; arriving = []; lock.unlock()
                callbackQueue.async { self.failed(e, false) }
            } else {
                carried = group
                callbackQueue.async { self.failed(e, true) }
                retryLater()
            }
            return
        } catch {
            carried = group
            callbackQueue.async { self.failed(.sqlite(SQLITE_ERROR, "\(error)"), true) }
            retryLater()
            return
        }
        carried = []
        commitTimesKept.append(Date().timeIntervalSince(started) * 1000)
        if commitTimesKept.count > 1000 { commitTimesKept.removeFirst(commitTimesKept.count - 1000) }
        lastBatchAt = Date()
        unfolded = true
        var last: [Int: Int] = [:]
        for b in group { last[b.gen] = max(last[b.gen] ?? 0, b.seq) }
        callbackQueue.async { self.committed(last) }
        // after the release is on its way: a fold never stands in front of it
        planFold()
    }
}
