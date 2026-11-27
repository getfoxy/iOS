import XCTest
import SQLite3
#if canImport(FoxyWebStore)
@testable import FoxyWebStore
#else
@testable import Foxy
#endif

/// The native store's file (Foxy/WebStore/NativeStore.swift). Every test uses a
/// new temporary folder: nothing here touches the app's own
/// Application Support/FoxyStore (`testTheAppsOwnStoreIsNotTouched`). Runs in
/// FoxyTests and in tools/nativetests.
final class NativeStoreTests: XCTestCase {

    private var temp: URL!

    /// The app's own store file as it stands: its size and the second it was last written, or "none".
    private static func liveMark() -> String {
        guard let live = NativeStore.liveFolder(), NativeStore.exists(in: live),
              let a = try? FileManager.default.attributesOfItem(atPath: NativeStore.file(in: live).path) else { return "none" }
        let when = (a[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0
        return "\(a[.size] as? Int ?? -1) \(when)"
    }
    private static let liveAtLoad = liveMark()

    override class func setUp() {
        super.setUp()
        _ = liveAtLoad
    }

    override func setUpWithError() throws {
        temp = FileManager.default.temporaryDirectory.appendingPathComponent("nativestore-" + UUID().uuidString, isDirectory: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: temp)
    }

    private func open(_ folder: URL? = nil, file: StaticString = #filePath, line: UInt = #line) throws -> NativeStore {
        switch NativeStore.open(folder: folder ?? temp) {
        case .good(let s): return s
        case .bad(let why, _): XCTFail("bad: \(why)", file: file, line: line)
        case .unreadable(let why): XCTFail("unreadable: \(why)", file: file, line: line)
        }
        throw XCTSkip("not opened")
    }

    private func put(_ s: NativeStore, _ pairs: [(String, String?)]) throws {
        try s.put(pairs.map { NativeStore.Change(key: $0.0 as NSString, value: $0.1.map { $0 as NSString }) })
    }

    /// The file's tables, read by a raw connection.
    private func tables(_ folder: URL) -> [String] {
        var db: OpaquePointer?
        guard sqlite3_open(NativeStore.file(in: folder).path, &db) == SQLITE_OK else { return [] }
        defer { sqlite3_close(db) }
        var st: OpaquePointer?
        var out: [String] = []
        if sqlite3_prepare_v2(db, "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name", -1, &st, nil) == SQLITE_OK {
            while sqlite3_step(st) == SQLITE_ROW { out.append(String(cString: sqlite3_column_text(st, 0))) }
        }
        sqlite3_finalize(st)
        return out
    }

    /// A raw connection to the same file, for damaging it the way a disk or a bug would.
    private func raw(_ folder: URL, _ sql: String) {
        var db: OpaquePointer?
        XCTAssertEqual(sqlite3_open(NativeStore.file(in: folder).path, &db), SQLITE_OK)
        XCTAssertEqual(sqlite3_exec(db, sql, nil, nil, nil), SQLITE_OK, String(cString: sqlite3_errmsg(db)))
        sqlite3_close(db)
    }

    // MARK: Opening

    func testANewFileIsMadeAtReachedZeroWithItsPragmas() throws {
        XCTAssertFalse(NativeStore.exists(in: temp))
        let s = try open()
        XCTAssertTrue(NativeStore.exists(in: temp))
        XCTAssertTrue(s.madeNow)
        XCTAssertEqual(s.reached, 0)
        XCTAssertEqual(s.rows, 0)
        XCTAssertEqual(s.pragma("locking_mode")?.lowercased(), "exclusive")
        XCTAssertEqual(s.pragma("journal_mode")?.lowercased(), "wal")
        XCTAssertEqual(s.pragma("synchronous"), "2", "FULL")
        XCTAssertEqual(s.pragma("fullfsync"), "1")
        XCTAssertEqual(s.pragma("checkpoint_fullfsync"), "1")
        XCTAssertEqual(s.pragma("secure_delete"), "1")
        XCTAssertEqual(s.pragma("journal_size_limit"), "4194304")
        XCTAssertEqual(s.pragma("temp_store"), "2", "MEMORY")
        XCTAssertEqual(s.pragma("wal_autocheckpoint"), "0", "SQLite never folds the log inside a commit")
        XCTAssertEqual(s.salt.count, 16, "the report's salt is made with the file")
        let salt = s.salt
        try put(s, [("k", "v")])
        XCTAssertEqual(try s.readAll().map { $0.key as String }, ["k"], "the salt is never a row the page sees")
        // no shared-memory file beside the database: the log keeps its index in memory
        let names = try FileManager.default.contentsOfDirectory(atPath: temp.path)
        XCTAssertFalse(names.contains { $0.hasSuffix("-shm") }, "\(names)")
        s.close()
        let again = try open()
        XCTAssertFalse(again.madeNow)
        XCTAssertEqual(again.salt, salt, "the salt is kept, never made again")
        let script = StoreScript.make(gen: 1, report: again.reports(), data: try again.readAll())
        XCTAssertNil(script.range(of: Data(salt.map { String(format: "%02x", $0) }.joined().utf8)), "the salt reached the page")
    }

    func testRowsSurviveAReopen() throws {
        let s = try open()
        try put(s, [("foxy.a", "1"), ("foxy.b", "2"), ("foxy.c", "3")])
        try put(s, [("foxy.b", nil), ("foxy.c", "33")])
        s.close()
        let t = try open()
        XCTAssertEqual(t.rows, 2)
        XCTAssertEqual(try t.readAll().map { "\($0.key)=\($0.value)" }, ["foxy.a=1", "foxy.c=33"])
    }

    /// PERF-APP-03: the open's check reads and verifies every row once, and the first readAll is those rows, not a
    /// second read of the file; a write lets them go, so a later readAll reads the file again.
    func testTheFirstReadAfterTheOpenIsTheOpensOwnCheckedRows() throws {
        let s = try open()
        try put(s, [("foxy.b", "2"), ("foxy.a", "1\u{2028}\u{1F98A}"), ("foxy.c", "3")])
        s.close()
        let t = try open()
        XCTAssertTrue(t.holdsOpeningRows, "the open's check did not keep the rows it read")
        XCTAssertEqual(try t.readAll().map { "\($0.key)=\($0.value)" }, ["foxy.a=1\u{2028}\u{1F98A}", "foxy.b=2", "foxy.c=3"])
        XCTAssertFalse(t.holdsOpeningRows, "the rows were held after the page had them")
        t.close()
        let u = try open()
        try put(u, [("foxy.d", "4")])
        XCTAssertFalse(u.holdsOpeningRows, "a write left the open's rows standing for the file")
        XCTAssertEqual(try u.readAll().map { $0.key as String }, ["foxy.a", "foxy.b", "foxy.c", "foxy.d"])
    }

    /// PERF-APP-03: the script is written in two passes straight into its bytes, and matches the encoder it replaced.
    func testTheStoreScriptMatchesTheOldEncoderByteForByte() {
        func reference(_ s: NSString) -> String {
            var out = "\""
            for i in 0..<s.length {
                let c = s.character(at: i)
                if c >= 0x20 && c <= 0x7E && c != 0x22 && c != 0x5C && c != 0x3C && c != 0x3E && c != 0x26 {
                    out.unicodeScalars.append(Unicode.Scalar(UInt8(c))); continue
                }
                switch c {
                case 0x22: out += "\\\""
                case 0x5C: out += "\\\\"
                case 0x0A: out += "\\n"
                case 0x0D: out += "\\r"
                case 0x09: out += "\\t"
                default: out += String(format: "\\u%04x", c)
                }
            }
            return out + "\""
        }
        let lone = NSString(characters: [0xD800, 0x41, 0xDC00], length: 3)
        let odd: [NSString] = ["</script><!--", "\u{2028}\u{2029}", "\u{0}\u{1}\u{1f}\u{7f}", "emoji \u{1F98A}", lone,
                               "\"quoted\" \\ back", "tab\tnew\nret\r", "<>&", "", "é ü ß"]
        for s in odd { XCTAssertEqual(StoreScript.jsonString(s), reference(s)) }
        let data: [(key: NSString, value: NSString)] = odd.enumerated().map { ("k\($0.offset)<" as NSString, $0.element) }
            + [("foxy.store.reserve", String(repeating: "r", count: 786_432) as NSString)]
        let out = String(decoding: StoreScript.make(gen: 3, report: ["{\"at\":1}"], data: data), as: UTF8.self)
        let body = data.map { "[" + reference($0.key) + "," + reference($0.value) + "]" }.joined(separator: ",")
        XCTAssertTrue(out.hasSuffix(",\"report\":[" + reference("{\"at\":1}") + "],\"data\":[" + body + "]};\n"))
    }

    // MARK: Exact round trip

    func testEveryKindOfStringComesBackAsItsCodeUnits() throws {
        let s = try open()
        let lone = NSString(characters: [0x61, 0xD83D, 0x62], length: 3)            // a high surrogate alone
        let trail = NSString(characters: [0xDC00], length: 1)                         // a low one alone
        let reversed = NSString(characters: [0xDC00, 0xD800], length: 2)              // a pair the wrong way round
        let values: [NSString] = [
            "", "plain", "line\u{2028}and\u{2029}para", "nul\u{0}inside\u{0}", "é ß 漢字 🦊 \u{FFFD}",
            lone, trail, reversed, "\u{FEFF}bom", String(repeating: "{\"a\":1}", count: 10_000) as NSString,
        ]
        try s.put(values.enumerated().map { NativeStore.Change(key: "foxy.v\($0.offset)" as NSString, value: $0.element) })
        s.close()
        let t = try open()
        let back = Dictionary(uniqueKeysWithValues: try t.readAll().map { ($0.key as String, $0.value) })
        for (i, v) in values.enumerated() {
            let got = try XCTUnwrap(back["foxy.v\(i)"])
            XCTAssertEqual(NativeStore.units(got), NativeStore.units(v), "value \(i) came back changed")
        }
        XCTAssertEqual(NativeStore.encode(lone).form, 1)
        XCTAssertEqual(NativeStore.encode("🦊").form, 0)
    }

    func testAKeyWithNoUTF8FormIsRefusedWhole() throws {
        let s = try open()
        let lone = NSString(characters: [0xD800], length: 1)
        XCTAssertThrowsError(try s.put([.init(key: "ok", value: "1"), .init(key: lone, value: "2")])) { e in
            XCTAssertTrue((e as? NativeStore.PutError)?.isBroken == true)
        }
        XCTAssertEqual(s.rows, 0, "part of a refused batch was written")
    }

    func testTheLegacyWordsAreNeverWritten() throws {
        let s = try open()
        try put(s, [("foxy.seed.v1", "abandon abandon"), ("foxy.seed.v1.toPhone", "{}"), ("foxy.a", "1")])
        XCTAssertEqual(try s.readAll().map { $0.key as String }, ["foxy.a"])
    }

    func testAValueAtTheCeilingIsTakenAndOneByteMoreIsNot() throws {
        let s = try open()
        let at = String(repeating: "x", count: NativeStore.valueCeiling) as NSString
        try s.put([.init(key: "k", value: at)])
        XCTAssertEqual(s.rows, 1)
        let over = String(repeating: "x", count: NativeStore.valueCeiling + 1) as NSString
        XCTAssertThrowsError(try s.put([.init(key: "j", value: over)])) { e in
            guard case .ceiling = e as? NativeStore.PutError else { return XCTFail("\(e)") }
        }
        // three bytes a character: a value the page counts at a third of the ceiling is the ceiling
        let wide = String(repeating: "€", count: NativeStore.valueCeiling / 3 + 1) as NSString
        XCTAssertThrowsError(try s.put([.init(key: "j", value: wide)]))
        XCTAssertEqual(s.rows, 1)
        s.close()
        let t = try open()
        XCTAssertEqual(try t.readAll().first?.value.length, NativeStore.valueCeiling)
    }

    func testTheStoreCeilingRefusesTheWholeBatch() throws {
        let s = try open()
        let ten = String(repeating: "y", count: 10 * 1024 * 1024) as NSString
        for i in 0..<7 { try s.put([.init(key: "k\(i)" as NSString, value: ten)]) }
        XCTAssertEqual(s.rows, 7)
        XCTAssertThrowsError(try s.put([.init(key: "small", value: "1"), .init(key: "k9", value: ten)])) { e in
            guard case .ceiling = e as? NativeStore.PutError else { return XCTFail("\(e)") }
        }
        XCTAssertEqual(s.rows, 7)
        // a batch that frees as much as it takes is fine
        try s.put([.init(key: "k0", value: nil), .init(key: "k9", value: ten)])
        XCTAssertEqual(s.rows, 7)
    }

    /// The page counts U+0080 to U+00FF at one byte each, and UTF-8 takes two:
    /// a value at the page's per-value wall (10 MiB counted) and a store at its
    /// wall (36 MiB counted), made of them, are taken by native. With the
    /// first ceilings (16 and 64 MiB) both were refused after the page had
    /// accepted them.
    func testAccentedLatinAtThePagesWallsIsTakenByNative() throws {
        let s = try open()
        var gen = SystemRandomNumberGenerator()
        func latin(_ n: Int) -> NSString {
            var u = [UInt16](repeating: 0, count: n)
            for i in 0..<n { u[i] = UInt16.random(in: 0x80...0xFF, using: &gen) }
            return NSString(characters: u, length: n)
        }
        let valueWall = 10 * 1024 * 1024                    // counted, the page's mode-3 limit for one value
        let one = latin(valueWall)
        XCTAssertEqual(NativeStore.encode(one).bytes.count, 2 * valueWall)
        try s.put([.init(key: "foxy.v", value: one)])
        // the rest of a 36 MiB counted store, the same kind of text
        let piece = latin(valueWall)
        try s.put([.init(key: "foxy.w1", value: piece), .init(key: "foxy.w2", value: piece)])
        let left = 36 * 1024 * 1024 - 3 * valueWall - 64
        try s.put([.init(key: "foxy.w3", value: latin(left))])
        XCTAssertEqual(s.rows, 4)
        XCTAssertLessThanOrEqual(s.bytes, NativeStore.storeCeiling)
    }

    // MARK: Damage

    func testAFlippedByteInAValueIsBad() throws {
        let s = try open()
        try put(s, [("foxy.a", "hello"), ("foxy.b", "world")])
        s.close()
        raw(temp, "UPDATE kv SET value = X'68656c6c70' WHERE key = CAST('foxy.a' AS BLOB)")
        guard case .bad(let why, let reached) = NativeStore.open(folder: temp) else { return XCTFail("not bad") }
        XCTAssertTrue(why.contains("sum"), why)
        XCTAssertEqual(reached, 0, "a bad file's reached is still read when it can be")
    }

    func testARemovedRowIsBad() throws {
        let s = try open()
        try put(s, [("foxy.a", "1"), ("foxy.b", "2")])
        s.close()
        raw(temp, "DELETE FROM kv WHERE key = CAST('foxy.b' AS BLOB)")
        guard case .bad(let why, _) = NativeStore.open(folder: temp) else { return XCTFail("not bad") }
        XCTAssertTrue(why.contains("rows"), why)
    }

    func testAnExtraRowIsBad() throws {
        let s = try open()
        try put(s, [("foxy.a", "1")])
        s.close()
        // a well-formed row with its own correct sum, but meta does not know it
        let k = Data("foxy.x".utf8)
        let sum = NativeStore.sum(key: k, .init(form: 0, bytes: Data("9".utf8))).map { String(format: "%02x", $0) }.joined()
        raw(temp, "INSERT INTO kv(key, form, value, sum) VALUES (CAST('foxy.x' AS BLOB), 0, CAST('9' AS BLOB), X'\(sum)')")
        guard case .bad = NativeStore.open(folder: temp) else { return XCTFail("not bad") }
    }

    func testTwoRowsSwappedAreBad() throws {
        let s = try open()
        try put(s, [("foxy.a", "111"), ("foxy.b", "222")])
        s.close()
        raw(temp, """
            CREATE TEMP TABLE t AS SELECT key, form, value, sum FROM kv;
            UPDATE kv SET value = (SELECT value FROM t WHERE key = CAST('foxy.b' AS BLOB)), sum = (SELECT sum FROM t WHERE key = CAST('foxy.b' AS BLOB)) WHERE key = CAST('foxy.a' AS BLOB);
            UPDATE kv SET value = (SELECT value FROM t WHERE key = CAST('foxy.a' AS BLOB)), sum = (SELECT sum FROM t WHERE key = CAST('foxy.a' AS BLOB)) WHERE key = CAST('foxy.b' AS BLOB);
            """)
        guard case .bad = NativeStore.open(folder: temp) else { return XCTFail("not bad") }
    }

    func testAFileThatIsNotADatabaseIsBad() throws {
        try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
        try Data(repeating: 0x41, count: 8192).write(to: NativeStore.file(in: temp))
        guard case .bad = NativeStore.open(folder: temp) else { return XCTFail("not bad") }
    }

    /// A file with no tables at all (a new file a kill cut off before its first transaction, or an empty one) is new.
    /// A file with tables that are not the store's is another app's file under the store's name, and is bad: taken
    /// for new, it would be a new phone's at reached 0 whatever the phone had reached. So is a file with rows and no
    /// meta, and one with meta and no rows table: never mended in silence.
    func testAFileWithNoTablesIsNewAndOneWithAnyoneElsesIsBad() throws {
        try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
        try Data().write(to: NativeStore.file(in: temp))
        let s = try open()
        XCTAssertTrue(s.madeNow)
        XCTAssertEqual(s.reached, 0)
        s.close()
        try FileManager.default.removeItem(at: temp)

        try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
        raw(temp, "CREATE TABLE something(x); INSERT INTO something VALUES (1)")
        guard case .bad = NativeStore.open(folder: temp) else { return XCTFail("another app's file was taken for a new one") }
        try FileManager.default.removeItem(at: temp)

        try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
        raw(temp, "CREATE TABLE kv(key BLOB PRIMARY KEY, form INTEGER NOT NULL, value BLOB NOT NULL, sum BLOB NOT NULL) WITHOUT ROWID; INSERT INTO kv VALUES (CAST('foxy.a' AS BLOB), 0, CAST('1' AS BLOB), x'00')")
        guard case .bad = NativeStore.open(folder: temp) else { return XCTFail("rows with no meta were taken for a new file") }
        XCTAssertEqual(tables(temp), ["kv"], "a file with rows and no meta was written to before it was found bad")
        try FileManager.default.removeItem(at: temp)

        // meta whole (every row the open checks) and no rows table: bad, never a rows table made for it
        try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
        raw(temp, "CREATE TABLE meta(name TEXT PRIMARY KEY, value); INSERT INTO meta VALUES ('rows', '0'), ('reached', '2'), ('fold', zeroblob(8)), ('salt', randomblob(16))")
        guard case .bad = NativeStore.open(folder: temp) else { return XCTFail("meta with no rows table was mended in silence") }
        XCTAssertEqual(tables(temp), ["meta"])
    }

    func testAPhoneLockedDuringTheReadIsUnreadableNeverBad() throws {
        let s = try open()
        try put(s, [("foxy.a", "1")])
        s.close()
        guard case .unreadable = NativeStore.open(folder: temp, unlocked: { false }) else { return XCTFail("decided while locked") }
        // and the file is exactly where it was
        _ = try open()
    }

    func testAFolderThatCannotBeOpenedIsUnreadable() throws {
        // a file where the folder should be: the store cannot be made or read
        try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
        let blocked = temp.appendingPathComponent("blocked")
        try Data("x".utf8).write(to: blocked)
        guard case .unreadable = NativeStore.open(folder: blocked) else { return XCTFail("not unreadable") }
    }

    /// The log's last commit cut short: dropped, never acknowledged, and every
    /// commit before it intact. Made by copying the files while the connection
    /// is still open (exclusive mode: the log's index is only in memory), which
    /// is what a kill leaves.
    func testATornLogTailIsDropped() throws {
        let s = try open()
        try put(s, [("foxy.a", "1")])
        try put(s, [("foxy.b", "2")])
        let wal = temp.appendingPathComponent(NativeStore.fileName + "-wal")
        let after2 = try Data(contentsOf: wal)
        try put(s, [("foxy.c", String(repeating: "3", count: 20_000))])
        let crash = temp.appendingPathComponent("crash", isDirectory: true)
        try FileManager.default.createDirectory(at: crash, withIntermediateDirectories: true)
        try FileManager.default.copyItem(at: NativeStore.file(in: temp), to: NativeStore.file(in: crash))
        var log = try Data(contentsOf: wal)
        XCTAssertGreaterThan(log.count, after2.count + 4096)
        // cut inside the third commit's frames
        log = log.prefix(after2.count + (log.count - after2.count) / 2)
        try log.write(to: crash.appendingPathComponent(NativeStore.fileName + "-wal"))
        s.close()
        let t = try open(crash)
        XCTAssertEqual(try t.readAll().map { $0.key as String }, ["foxy.a", "foxy.b"])
        XCTAssertEqual(t.rows, 2)
    }

    func testABadFileIsSetAsideNeverDeleted() throws {
        let s = try open()
        try put(s, [("foxy.a", "1")])
        s.close()
        let first = try NativeStore.setAside(folder: temp, now: Date(timeIntervalSince1970: 1_700_000_000))
        XCTAssertEqual(first.lastPathComponent, "wallet.bad-1700000000.sqlite")
        XCTAssertFalse(NativeStore.exists(in: temp))
        _ = try open()                                        // a new one
        let second = try NativeStore.setAside(folder: temp, now: Date(timeIntervalSince1970: 1_700_000_000))
        XCTAssertNotEqual(first, second, "a second file set aside in the same second wrote over the first")
        let kept = NativeStore.setAsideFiles(folder: temp)
        XCTAssertEqual(kept.filter { $0.name.hasSuffix(".sqlite") }.count, 2)
        XCTAssertTrue(kept.filter { $0.name.hasSuffix(".sqlite") }.allSatisfy { $0.bytes > 0 }, "\(kept)")
        // the first still opens and still holds its row
        var db: OpaquePointer?
        XCTAssertEqual(sqlite3_open(first.path, &db), SQLITE_OK)
        var st: OpaquePointer?
        XCTAssertEqual(sqlite3_prepare_v2(db, "SELECT count(*) FROM kv", -1, &st, nil), SQLITE_OK)
        XCTAssertEqual(sqlite3_step(st), SQLITE_ROW)
        XCTAssertEqual(sqlite3_column_int(st, 0), 1)
        sqlite3_finalize(st); sqlite3_close(db)
    }

    // MARK: meta

    func testReportRowsKeepTheLastTwenty() throws {
        let s = try open()
        for i in 1...25 { try s.addReport("{\"n\":\(i)}") }
        let r = s.reports()
        XCTAssertEqual(r.count, NativeStore.reportsKept)
        XCTAssertEqual(r.first, "{\"n\":6}")
        XCTAssertEqual(r.last, "{\"n\":25}")
        XCTAssertNil(NativeStore.readHint(folder: temp), "no hint before reached 2")
        try s.setMeta(["reached": "1"])
        XCTAssertNil(NativeStore.readHint(folder: temp), "no hint at reached 1")
        try s.setMeta(["reached": "2", "rows": "99"])
        XCTAssertEqual(s.reached, 2)
        XCTAssertEqual(NativeStore.readHint(folder: temp), 2, "the hint is written when reached 2 is committed")
        XCTAssertEqual(s.meta("rows"), "0", "rows is the store's own, never set from outside")
        s.close()
        XCTAssertEqual(try open().reached, 2)
    }

    // MARK: Protection and backups

    func testEveryFileIsKeptOutOfBackupsAndProtected() throws {
        let s = try open()
        try put(s, [("foxy.a", "1")])
        try s.setMeta(["reached": "2"])                     // the hint beside the file
        NativeStore.protect(temp)
        let names = try FileManager.default.contentsOfDirectory(atPath: temp.path)
        XCTAssertTrue(names.contains(NativeStore.fileName + "-wal"), "\(names)")
        XCTAssertTrue(names.contains(NativeStore.hintName), "\(names)")
        for url in [temp!] + names.map({ temp.appendingPathComponent($0) }) {
            let v = try url.resourceValues(forKeys: [.isExcludedFromBackupKey])
            XCTAssertEqual(v.isExcludedFromBackup, true, url.lastPathComponent)
            // the hint is read when the store's own class refuses: readable from the first unlock
            let want: FileProtectionType = url.lastPathComponent == NativeStore.hintName
                ? .completeUntilFirstUserAuthentication : .completeUnlessOpen
            #if os(iOS) && !targetEnvironment(simulator)
            let p = try FileManager.default.attributesOfItem(atPath: url.path)[.protectionKey] as? FileProtectionType
            XCTAssertEqual(p, want, url.lastPathComponent)
            #elseif os(iOS)
            // the simulator keeps the class as it was asked for, where it keeps one at all
            if let p = try FileManager.default.attributesOfItem(atPath: url.path)[.protectionKey] as? FileProtectionType {
                XCTAssertEqual(p, want, url.lastPathComponent)
            }
            #else
            _ = want
            #endif
        }
    }

    /// FoxyTests run inside the app on a shared simulator: no test may touch the
    /// app's own store.
    func testTheAppsOwnStoreIsNotTouched() throws {
        guard let live = NativeStore.liveFolder() else { return }
        XCTAssertNotEqual(live.standardizedFileURL, temp.standardizedFileURL)
        XCTAssertFalse(temp.path.hasPrefix(live.path))
        // The wallet keeps its money in this file from the first launch (eef42ef8), so a simulator Foxy has run
        // on holds one: what must hold is that no test wrote it. It is as it was when this class was loaded.
        XCTAssertEqual(Self.liveMark(), Self.liveAtLoad, "a test touched the store in the app's own folder")
    }

    // MARK: The writer

    func testTheWriterCommitsBatchesInOrderAsOneGroupWithTheLastValueOfEachKey() throws {
        let s = try open()
        let w = StoreWriter(store: s)
        var told: [[Int: Int]] = []
        let done = expectation(description: "committed")
        w.committed = { told.append($0); done.fulfill() }
        w.queue.suspend()
        w.put(.init(gen: 1, seq: 1, ops: [["a", "1"], ["b", "1"]]))
        w.put(.init(gen: 1, seq: 2, ops: [["a", "2"], ["b", NSNull()]]))
        w.put(.init(gen: 1, seq: 3, ops: [["c", "3"], ["a", "3"]]))
        w.queue.resume()
        wait(for: [done], timeout: 5)
        XCTAssertEqual(told, [[1: 3]], "three batches waiting were one commit")
        let back = Dictionary(uniqueKeysWithValues: try s.readAll().map { ($0.key as String, $0.value as String) })
        XCTAssertEqual(back, ["a": "3", "c": "3"])
        XCTAssertEqual(try StoreWriter.collapse([.init(gen: 1, seq: 1, ops: [["a", "1"], ["b", "x"], ["a", NSNull()]])]).map { "\($0.key)=\($0.value ?? "nil")" },
                       ["a=nil", "b=x"])
    }

    /// A prefix, never a mixture: after any number of batches, the file holds
    /// exactly the first N whole.
    func testWhatIsOnDiskIsAlwaysAPrefixOfBatches() throws {
        let s = try open()
        let w = StoreWriter(store: s)
        w.callbackQueue = DispatchQueue(label: "test")
        var seen: [Int] = []
        let lock = NSLock()
        w.committed = { m in lock.lock(); seen.append(m[1] ?? 0); lock.unlock() }
        for seq in 1...200 {
            w.put(.init(gen: 1, seq: seq, ops: [["n", "\(seq)"], ["n\(seq % 7)", "\(seq)"]]))
            if seq % 37 == 0 {
                // a look at the disk between commits: n and every n<k> agree with one prefix
                let read = DispatchSemaphore(value: 0)
                w.onQueue { store in
                    let rows = Dictionary(uniqueKeysWithValues: (try? store.readAll())?.map { ($0.key as String, $0.value as String) } ?? [])
                    if let n = rows["n"].flatMap(Int.init) {
                        for k in 0..<7 {
                            let last = (1...n).filter { $0 % 7 == k }.last
                            XCTAssertEqual(rows["n\(k)"], last.map(String.init), "not a prefix at \(n)")
                        }
                    }
                    read.signal()
                }
                read.wait()
            }
        }
        let end = DispatchSemaphore(value: 0)
        w.onQueue { _ in end.signal() }
        end.wait()
        Thread.sleep(forTimeInterval: 0.05)
        lock.lock(); let last = seen.last; let sorted = seen == seen.sorted(); lock.unlock()
        XCTAssertEqual(last, 200)
        XCTAssertTrue(sorted, "durable went backwards")
    }

    /// Simulator numbers, printed, not asserted beyond sanity: the time of one
    /// commit of a small batch, and of a 1 MiB pile.
    func testCommitTimesArePrinted() throws {
        let s = try open()
        var small: [Double] = []
        for i in 0..<50 {
            let t = Date()
            try s.put([.init(key: "foxy.cashu.log" as NSString, value: "[\(i)]" as NSString)])
            small.append(Date().timeIntervalSince(t) * 1000)
        }
        let pile = String(repeating: "{\"amount\":1,\"secret\":\"0123456789abcdef\"},", count: 26_000) as NSString
        var big: [Double] = []
        for _ in 0..<10 {
            let t = Date()
            try s.put([.init(key: "foxy.cashu.proofs.https://a" as NSString, value: pile)])
            big.append(Date().timeIntervalSince(t) * 1000)
        }
        let e0 = Date()
        for _ in 0..<10 { _ = NativeStore.sum(key: Data("k".utf8), NativeStore.encode(pile)) }
        let encodeMs = Date().timeIntervalSince(e0) * 100
        func p(_ a: [Double], _ q: Double) -> Double { let s = a.sorted(); return s[min(s.count - 1, Int(Double(s.count) * q))] }
        print("[store timing] one small commit: median \(String(format: "%.2f", p(small, 0.5))) ms, 95th \(String(format: "%.2f", p(small, 0.95))) ms; "
              + "one \(pile.length / 1024) KiB pile: median \(String(format: "%.2f", p(big, 0.5))) ms, 95th \(String(format: "%.2f", p(big, 0.95))) ms, "
              + "of which encoding and hashing \(String(format: "%.2f", encodeMs)) ms")
        XCTAssertLessThan(p(small, 0.5), 1000)
    }
}

// MARK: - Set aside in the right order, logs with no file, ERASE

extension NativeStoreTests {

    /// A crash image: the store with commits only in its log (never folded),
    /// copied while the connection is open, as a kill leaves it.
    private func crashImage(rows: Int) throws -> URL {
        let s = try open()
        for i in 0..<rows { try s.put([.init(key: "foxy.k\(i)" as NSString, value: "v\(i)" as NSString)]) }
        let image = temp.appendingPathComponent("image-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: image, withIntermediateDirectories: true)
        for side in ["", "-wal"] {
            try FileManager.default.copyItem(at: temp.appendingPathComponent(NativeStore.fileName + side),
                                             to: image.appendingPathComponent(NativeStore.fileName + side))
        }
        s.close()
        return image
    }

    private func copy(_ image: URL) throws -> URL {
        let to = temp.appendingPathComponent("run-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.copyItem(at: image, to: to)
        return to
    }

    /// The rows a set-aside file holds, opened with whatever sits beside it under its name.
    private func rowsIn(setAside name: String, of folder: URL) throws -> Int {
        let look = temp.appendingPathComponent("look-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: look, withIntermediateDirectories: true)
        for side in ["", "-wal"] {
            let from = folder.appendingPathComponent(name + side)
            if FileManager.default.fileExists(atPath: from.path) {
                try FileManager.default.copyItem(at: from, to: look.appendingPathComponent(NativeStore.fileName + side))
            }
        }
        let s = try open(look)
        defer { s.close() }
        return s.rows
    }

    func testTheCrashImageHoldsItsCommitsOnlyInTheLog() throws {
        let image = try crashImage(rows: 5)
        // the main file alone is a good store with fewer rows: exactly the trap of a file without its log
        let alone = temp.appendingPathComponent("alone", isDirectory: true)
        try FileManager.default.createDirectory(at: alone, withIntermediateDirectories: true)
        try FileManager.default.copyItem(at: NativeStore.file(in: image), to: NativeStore.file(in: alone))
        let s = try open(alone)
        XCTAssertLessThan(s.rows, 5, "the image's commits must be in its log for the tests below to mean anything")
        s.close()
        let whole = try open(try copy(image))
        XCTAssertEqual(whole.rows, 5)
        whole.close()
    }

    /// A kill between any two steps of a set-aside: the next open never runs
    /// on the file without its log, never replays a log into a new file, and
    /// the file set aside still opens whole, with its log.
    func testASetAsideKilledBetweenAnyTwoRenamesLosesNothingAndBelievesNothingWrong() throws {
        let image = try crashImage(rows: 5)
        for stop in 0...2 {
            let run = try copy(image)
            let target = try NativeStore.setAside(folder: run, now: Date(timeIntervalSince1970: 1_700_000_000), stopAfter: stop)
            let after = try open(run)
            XCTAssertTrue(after.madeNow, "stop \(stop): the open believed a store left under the live name")
            XCTAssertEqual(after.rows, 0, "stop \(stop): a log was replayed into the new file")
            after.close()
            XCTAssertFalse(FileManager.default.fileExists(atPath: run.appendingPathComponent(NativeStore.settingAsideName).path),
                           "stop \(stop): the mark was left")
            XCTAssertEqual(try rowsIn(setAside: target.lastPathComponent, of: run), 5,
                           "stop \(stop): the file set aside lost commits that were in its log")
        }
    }

    /// Without the mark (a log left by anything else): moved aside before the
    /// store is made, never replayed into the new file.
    func testALogWithNoFileIsMovedAsideNeverReplayed() throws {
        let image = try crashImage(rows: 4)
        let run = try copy(image)
        try FileManager.default.removeItem(at: NativeStore.file(in: run))
        let s = try open(run)
        XCTAssertTrue(s.madeNow)
        XCTAssertEqual(s.rows, 0, "a log with no file was replayed into the new one")
        s.close()
        let kept = NativeStore.setAsideFiles(folder: run).map(\.name)
        XCTAssertTrue(kept.contains { $0.hasPrefix("wallet.orphan-") && $0.hasSuffix("-wal") }, "\(kept)")
        // beside an earlier set-aside that has no log of its own, it joins that one
        let run2 = try copy(image)
        try FileManager.default.moveItem(at: NativeStore.file(in: run2), to: run2.appendingPathComponent("wallet.bad-1700000000.sqlite"))
        let t = try open(run2)
        XCTAssertEqual(t.rows, 0)
        t.close()
        XCTAssertEqual(try rowsIn(setAside: "wallet.bad-1700000000.sqlite", of: run2), 4)
    }

    func testERASERemovesEveryFileSetAsideAndNothingElse() throws {
        let s = try open()
        try put(s, [("foxy.a", "1")])
        s.close()
        try NativeStore.setAside(folder: temp, now: Date(timeIntervalSince1970: 1_700_000_000))
        let live = try open()
        try put(live, [("foxy.b", "2")])
        try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
        try Data("x".utf8).write(to: temp.appendingPathComponent("wallet.orphan-1700000001.sqlite-wal"))
        let before = NativeStore.setAsideFiles(folder: temp).map(\.name)
        XCTAssertTrue(before.contains("wallet.bad-1700000000.sqlite") && before.contains("wallet.orphan-1700000001.sqlite-wal"), "\(before)")
        live.checkpoint(.truncate)
        let gone = NativeStore.removeSetAside(folder: temp)
        XCTAssertEqual(gone.sorted(), before.sorted())
        XCTAssertTrue(NativeStore.setAsideFiles(folder: temp).isEmpty)
        XCTAssertEqual(try live.readAll().map { $0.key as String }, ["foxy.b"], "the live store was touched")
    }

    func testTheHintIsReadAndWrittenAlone() throws {
        try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
        XCTAssertNil(NativeStore.readHint(folder: temp))
        NativeStore.writeHint(folder: temp, reached: 2)
        XCTAssertEqual(NativeStore.readHint(folder: temp), 2)
        try Data("not a number at all".utf8).write(to: temp.appendingPathComponent(NativeStore.hintName))
        XCTAssertNil(NativeStore.readHint(folder: temp))
        // a store committing reached 3 raises it, never lowers it
        let s = try open()
        try s.setMeta(["reached": "3"])
        XCTAssertEqual(NativeStore.readHint(folder: temp), 3)
        try s.setMeta(["reached": "2"])
        XCTAssertEqual(NativeStore.readHint(folder: temp), 3)
        XCTAssertEqual(NativeStore.seedTag(publicKey: Data([2] + [UInt8](repeating: 7, count: 32))).count, 16)
        try s.setSeedTag("0011223344556677")
        XCTAssertEqual(s.seedTag, "0011223344556677")
    }
}

// MARK: - The log folded by Foxy, never in front of a held action

extension NativeStoreTests {

    private func waitOnQueue(_ w: StoreWriter) {
        let e = DispatchSemaphore(value: 0)
        w.onQueue { _ in e.signal() }
        e.wait()
    }

    /// PERF-APP-17: past the size that folds the log at once, a held action still comes first.
    func testALogPastTheSizeIsNotFoldedInFrontOfAHeldAction() throws {
        let s = try open()
        let w = StoreWriter(store: s)
        w.callbackQueue = DispatchQueue(label: "test")
        w.foldAtOnceBytes = 1
        w.foldIdle = 0.05
        w.foldEvery = 0
        w.setHolding(true)
        w.put(.init(gen: 1, seq: 1, ops: [["foxy.a", "1"]]))
        waitOnQueue(w)
        Thread.sleep(forTimeInterval: 0.2)
        waitOnQueue(w)
        XCTAssertTrue(w.queue.sync { w.checkpointTimes.isEmpty }, "the log was folded in front of a held action")
        w.setHolding(false)
        w.put(.init(gen: 1, seq: 2, ops: [["foxy.b", "2"]]))
        let deadline = Date().addingTimeInterval(5)
        while w.queue.sync(execute: { w.checkpointTimes.isEmpty }) && Date() < deadline { Thread.sleep(forTimeInterval: 0.05); waitOnQueue(w) }
        XCTAssertFalse(w.queue.sync { w.checkpointTimes.isEmpty }, "the log was never folded once nothing was held")
    }

    func testTheLogIsNeverFoldedWhileAnActionIsHeldAndIsWhenIdle() throws {
        let s = try open()
        let w = StoreWriter(store: s)
        w.callbackQueue = DispatchQueue(label: "test")
        w.foldIdle = 0.05
        w.foldEvery = 0
        w.setHolding(true)
        let pile = String(repeating: "p", count: 512 * 1024) as NSString
        // one commit each (waiting between, so the group commit does not fold them into one)
        for seq in 1...12 {
            w.put(.init(gen: 1, seq: seq, ops: [["foxy.cashu.proofs.https://m", pile.appending("\(seq)")]]))
            waitOnQueue(w)
        }
        waitOnQueue(w)
        Thread.sleep(forTimeInterval: 0.3)
        waitOnQueue(w)
        XCTAssertTrue(w.queue.sync { w.checkpointTimes.isEmpty }, "the log was folded while an action was held")
        // past what SQLite's own checkpoint (1,000 pages) would have folded inside a commit
        XCTAssertGreaterThan(s.logBytes(), 1000 * 4096, "SQLite folded the log itself")
        w.setHolding(false)
        w.put(.init(gen: 1, seq: 13, ops: [["foxy.x", "1"]]))
        let deadline = Date().addingTimeInterval(5)
        while w.queue.sync(execute: { w.checkpointTimes.isEmpty }) && Date() < deadline { Thread.sleep(forTimeInterval: 0.05); waitOnQueue(w) }
        XCTAssertFalse(w.queue.sync { w.checkpointTimes.isEmpty }, "the log was never folded once nothing was held")
        // put away: folded whole and emptied
        let away = DispatchSemaphore(value: 0)
        var ok = false
        w.putAway { ok = $0; away.signal() }
        away.wait()
        XCTAssertTrue(ok)
        XCTAssertEqual(s.logBytes(), 0, "TRUNCATE leaves an empty log")
    }

    /// Simulator numbers, printed: a 1 MiB pile rewritten 100 times, the
    /// commit's 95th percentile with no fold between and with a fold after
    /// each (the fold's own time apart).
    func testCommitTimesWithAndWithoutFoldsArePrinted() throws {
        let s = try open()
        let pile = String(repeating: "{\"amount\":1,\"secret\":\"0123456789abcdef\"},", count: 26_000) as NSString
        func p95(_ a: [Double]) -> Double { let s = a.sorted(); return s[min(s.count - 1, Int(Double(s.count) * 0.95))] }
        var plain: [Double] = [], folded: [Double] = [], folds: [Double] = []
        for i in 0..<100 {
            let t = Date()
            try s.put([.init(key: "foxy.cashu.proofs.https://a" as NSString, value: pile.appending("\(i)") as NSString)])
            plain.append(Date().timeIntervalSince(t) * 1000)
        }
        s.checkpoint(.truncate)
        for i in 0..<100 {
            let t = Date()
            try s.put([.init(key: "foxy.cashu.proofs.https://a" as NSString, value: pile.appending("\(i)") as NSString)])
            folded.append(Date().timeIntervalSince(t) * 1000)
            let f = Date()
            s.checkpoint(.passive)
            folds.append(Date().timeIntervalSince(f) * 1000)
        }
        print("[store timing] 1 MiB pile x100: commit 95th \(String(format: "%.2f", p95(plain))) ms with no fold; "
              + "\(String(format: "%.2f", p95(folded))) ms with a fold after each, the fold's own 95th \(String(format: "%.2f", p95(folds))) ms")
        XCTAssertLessThan(p95(plain), 5000)
    }
}

// MARK: - What a page load is given, and what it waits for

extension NativeStoreTests {

    /// STR-M1: batches that arrive during a stalled commit do not each start a chain of retries: one chain, whatever
    /// arrives, and the commit lands once the stall ends.
    func testOneChainOfRetriesDuringAStall() throws {
        let s = try open()
        let w = StoreWriter(store: s)
        w.callbackQueue = DispatchQueue(label: "test")
        w.retryAfter = 0.2
        let count = NSLock()
        var tries = 0
        var failing = true
        w.fault = { count.lock(); tries += 1; let f = failing; count.unlock(); return f ? .sqlite(SQLITE_FULL, "disk full") : nil }
        for i in 1...10 {
            w.put(.init(gen: 1, seq: i, ops: [["foxy.n", NSString(string: String(i))]]))
            Thread.sleep(forTimeInterval: 0.02)
        }
        // each put's own try, then one retry each 0.2 s: about 10 + 1.2 / 0.2, never ten chains of six
        Thread.sleep(forTimeInterval: 1.2)
        count.lock(); let seen = tries; failing = false; count.unlock()
        XCTAssertLessThanOrEqual(seen, 10 + 8, "\(seen) tries in 1.4 s")
        let done = expectation(description: "committed")
        done.assertForOverFulfill = false
        w.committed = { _ in done.fulfill() }
        wait(for: [done], timeout: 5)
        w.stop()
        let read = DispatchSemaphore(value: 0)
        var rows: [String] = []
        w.onQueue { store in rows = ((try? store.readAll()) ?? []).map { "\($0.key)=\($0.value)" }; read.signal() }
        read.wait()
        XCTAssertEqual(rows, ["foxy.n=10"])
    }

    /// While a commit is stalled: the durable rows plus the
    /// batches received, in order, without waiting for the commit.
    func testTheStoreScriptWhileStalledIsTheDurableRowsAndTheBatchesReceived() throws {
        let s = try open()
        try s.put([.init(key: "foxy.a", value: "1"), .init(key: "foxy.gone", value: "x")])
        let w = StoreWriter(store: s)
        w.callbackQueue = DispatchQueue(label: "test")
        w.retryAfter = 60
        var failing = true
        w.fault = { failing ? .sqlite(SQLITE_FULL, "disk full") : nil }
        let stalled = expectation(description: "stalled")
        stalled.assertForOverFulfill = false
        w.failed = { _, retrying in if retrying { stalled.fulfill() } }
        w.put(.init(gen: 1, seq: 1, ops: [["foxy.a", "2"], ["foxy.b", "1"], ["foxy.gone", NSNull()]]))
        wait(for: [stalled], timeout: 5)
        w.put(.init(gen: 1, seq: 2, ops: [["foxy.b", "2"]]))
        let maker = w.storeScriptMaker(gen: 1)
        let made = expectation(description: "made")
        var got: Data?
        let t0 = Date()
        maker { got = $0; made.fulfill() }
        wait(for: [made], timeout: 5)
        XCTAssertLessThan(Date().timeIntervalSince(t0), 2, "waited for the stalled commit")
        let text = String(decoding: try XCTUnwrap(got), as: UTF8.self)
        XCTAssertTrue(text.contains("[\"foxy.a\",\"2\"]"), text)
        XCTAssertTrue(text.contains("[\"foxy.b\",\"2\"]"), text)
        XCTAssertFalse(text.contains("foxy.gone"), text)
        // nothing of it is durable yet
        let durable = DispatchSemaphore(value: 0)
        var rows: [String] = []
        w.onQueue { store in rows = ((try? store.readAll()) ?? []).map { "\($0.key)=\($0.value)" }; durable.signal() }
        durable.wait()
        XCTAssertEqual(rows, ["foxy.a=1", "foxy.gone=x"])
        failing = false
        w.stop()
    }

    /// B15 in the fix notes. A connection closed on its writer's queue is not used again by the last release of the
    /// object, wherever that happens: the count of uses off the queue (and the Debug line that says so) stays at
    /// zero. Before, every release of every store was counted.
    func testClosingAClosedStoreIsNotAUseOffItsQueue() throws {
        let s = try open()
        let queue = DispatchQueue(label: "test.writer")
        let key = DispatchSpecificKey<Bool>()
        queue.setSpecific(key: key, value: true)
        s.onWriterQueue = { DispatchQueue.getSpecific(key: key) == true }
        queue.sync { s.close() }
        XCTAssertEqual(s.offQueueUses, 0)
        s.close()                                   // the release's own close, off the queue
        XCTAssertEqual(s.offQueueUses, 0, "a closed connection closed again is not a use")
    }
}
