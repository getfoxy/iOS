import XCTest
import WebKit
import SQLite3
#if canImport(FoxyWebStore)
@testable import FoxyWebStore
#else
@testable import Foxy
#endif

/// What the previous version left on a phone that the store-only launch must not leave behind or stop on for good (red
/// team 2026-11-19, store-only, S1 to S8). Each test runs the app's own StoreLaunch, WebStore.look and StoreStages.decide
/// over WebKit stores laid out on disk as WebKit lays them out, and asserts the good outcome; each one failed on the code
/// the red team read (d7a00a41). Nothing here touches Foxy's own store, a simulator or the network: the mint is a closure.
final class StoreLeftBehindTests: XCTestCase {

    private var temp: URL!
    private var defaults: UserDefaults!
    private var suite = ""
    private static let phoneSeed = "5eed5eed5eed5eed"
    private var seedSays = "same"

    override func setUpWithError() throws {
        temp = FileManager.default.temporaryDirectory.appendingPathComponent("leftbehind-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
        suite = "leftbehind-" + UUID().uuidString
        defaults = UserDefaults(suiteName: suite)
        seedSays = "same"
        StoreSeedLink.known = { Self.phoneSeed }
        StoreSeedLink.against = { [unowned self] tag in (tag ?? "").isEmpty ? "none" : self.seedSays }
    }

    override func tearDownWithError() throws {
        drainOpens()
        try? FileManager.default.removeItem(at: temp)
        UserDefaults().removePersistentDomain(forName: suite)
        StoreSeedLink.against = { _ in "none" }
        StoreSeedLink.known = { nil }
        StoreSeedLink.sink = nil; StoreSeedLink.fill = nil
        StoreSeedLink.truthTag = nil
        StoreLaunch.leftoverSend = nil
        StoreLaunch.leftoverReady = { false }
        StoreLaunch.leftoverY = { _ in nil }
        StoreLaunch.leftoverNow = { Date() }
        StoreLaunch.leftoverRouteWait = 120
        StoreLaunch.leftoverAnswerWait = 45
        StoreLaunch.leftoverExtraRouteWait = 20
    }

    private func drainOpens() {
        let done = expectation(description: "opens")
        StoreLaunch.openQueue.async { DispatchQueue.main.async { done.fulfill() } }
        wait(for: [done], timeout: 30)
    }

    private var folder: URL { temp.appendingPathComponent("FoxyStore", isDirectory: true) }
    private var webKit: URL { temp.appendingPathComponent("WebKit", isDirectory: true) }

    // MARK: WebKit's old store, as WebKit writes it (iOS 17+ layout, UTF-16 blobs)

    private func storeFile(_ name: String) -> URL {
        webKit.appendingPathComponent("WebsiteData/Default/\(name)/\(name)/LocalStorage/localstorage.sqlite3")
    }

    private func oldStore(_ items: [(String, String)], name: String = "AAAA") throws {
        let file = storeFile(name)
        let at = file.deletingLastPathComponent().deletingLastPathComponent()
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? FileManager.default.removeItem(at: file)
        var db: OpaquePointer?
        XCTAssertEqual(sqlite3_open(file.path, &db), SQLITE_OK)
        defer { sqlite3_close(db) }
        XCTAssertEqual(sqlite3_exec(db, "CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB NOT NULL ON CONFLICT FAIL);", nil, nil, nil), SQLITE_OK)
        let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
        for (key, value) in items {
            var st: OpaquePointer?
            XCTAssertEqual(sqlite3_prepare_v2(db, "INSERT INTO ItemTable (key, value) VALUES (?, ?)", -1, &st, nil), SQLITE_OK)
            sqlite3_bind_text(st, 1, key, -1, transient)
            var bytes: [UInt8] = []
            for u in value.utf16 { bytes.append(UInt8(u & 0xff)); bytes.append(UInt8(u >> 8)) }
            sqlite3_bind_blob(st, 2, bytes, Int32(bytes.count), transient)
            XCTAssertEqual(sqlite3_step(st), SQLITE_DONE)
            sqlite3_finalize(st)
        }
        try Data([3, 0, 0, 0, 1] + Array("foxy-app".utf8)).write(to: at.appendingPathComponent("origin"))
    }

    private let history: [(String, String)] = [
        ("foxy.schema", "2"),
        ("foxy.cashu.log", "[{\"dir\":\"in\",\"sats\":8,\"hash\":\"h0\"},{\"dir\":\"out\",\"sats\":8,\"hash\":\"h1\"}]"),
        ("foxy.cashu.proofs.https://m.test", "[]"),
        ("foxy.contacts", "[{\"name\":\"Ann\"}]"),
    ]

    /// A cashuA token of one 8-sat piece at https://m.test.
    private static func token(_ secret: String) -> String {
        let o: [String: Any] = ["token": [["mint": "https://m.test", "proofs": [["id": "00ab", "amount": 8, "secret": secret, "C": "02" + String(repeating: "c", count: 64)]]]]]
        let d = try! JSONSerialization.data(withJSONObject: o, options: [.sortedKeys])
        return "cashuA" + d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    // MARK: A stand-in mint (no network)

    final class Mint {
        var tokenState = "UNSPENT"
        /// A quote id's answer; nil: HTTP 503 (the mint does not answer that).
        var quotes: [String: [String: Any]] = [:]
        var asked: [String] = []
        func send(_ r: URLRequest, _ done: @escaping (LeftoverCheck.Answer?, String?) -> Void) {
            let url = r.url!
            asked.append(url.path)
            let answer: LeftoverCheck.Answer
            if url.path.hasSuffix("/v1/checkstate") {
                let ys = ((try? JSONSerialization.jsonObject(with: r.httpBody ?? Data())) as? [String: Any])?["Ys"] as? [String] ?? []
                answer = .init(status: 200, body: try! JSONSerialization.data(withJSONObject: ["states": ys.map { ["Y": $0, "state": tokenState] }]))
            } else if let q = quotes[url.lastPathComponent] {
                answer = .init(status: 200, body: try! JSONSerialization.data(withJSONObject: q))
            } else {
                answer = .init(status: 503, body: Data())
            }
            DispatchQueue.main.async { done(answer, nil) }
        }
    }

    private func wire(_ m: Mint, now: Date) {
        StoreLaunch.leftoverSend = { r, done in m.send(r, done) }
        StoreLaunch.leftoverReady = { true }
        StoreLaunch.leftoverY = { "y" + $0 }
        StoreLaunch.leftoverNow = { now }
        StoreLaunch.leftoverAnswerWait = 5
    }

    // MARK: A launch, as the app runs it (FoxyWebView.openStore without the page)

    private struct Run {
        var launch: StoreLaunch
        var outcome: StoreLaunch.Outcome
        var words: String
        var lines: [String]
        var old: WebStore.Old
    }

    @discardableResult
    private func launch(now: Date = Date()) -> Run {
        StoreLaunch.leftoverNow = { now }
        let l = StoreLaunch(folder: folder, defaults: defaults)
        var lines: [String] = []
        l.log = { lines.append($0) }
        let opened = expectation(description: "opened")
        l.begin()
        l.whenOpened { opened.fulfill() }
        wait(for: [opened], timeout: 20)
        let old = WebStore.look(WebStore.Setup(webKit: webKit, scratch: temp.appendingPathComponent("scratch"), defaults: defaults), now: now)
        var outcome: StoreLaunch.Outcome?
        let done = expectation(description: "decided")
        l.decide(old: old, evaluate: { _ in }) { outcome = $0; done.fulfill() }
        wait(for: [done], timeout: 30)
        drainOpens()
        var words = ""
        if case .stop(let w)? = outcome { words = w }
        return Run(launch: l, outcome: outcome ?? .wait, words: words, lines: lines, old: old)
    }

    private func end(_ r: Run) {
        r.launch.abandon()
        drainOpens()
    }

    private func kind(_ o: StoreLaunch.Outcome) -> String {
        switch o {
        case .load: return "load"
        case .wait: return "wait"
        case .stop(let w):
            for k in ["oldStore", "leftoversUnchecked", "seedChanged", "seedUnknown", "damaged", "cannotOpen", "newer"] where w == StoreLaunch.stopWords(k) { return k }
            return w.hasPrefix("SOMETHING IS LEFT IN THE PREVIOUS VERSION") ? "leftBehind" : "stop"
        }
    }

    private func fileRows() -> [String: String] {
        drainOpens()
        guard case .good(let s) = NativeStore.open(folder: folder) else { return ["<file>": "not good"] }
        defer { s.close() }
        var rows: [String: String] = [:]
        for r in (try? s.readAll()) ?? [] { rows[r.key as String] = r.value as String }
        if let m = s.meta(Leftovers.metaKey) { rows["<meta leftovers>"] = m }
        if let m = s.meta(WebStore.onchainMetaKey) { rows["<meta onchain>"] = m }
        return rows
    }

    private func damageFile() throws {
        let url = NativeStore.file(in: folder)
        var bytes = try Data(contentsOf: url)
        bytes[100] ^= 0xFF
        try bytes.write(to: url)
    }

    private func leave(_ r: Run) {
        let left = expectation(description: "left")
        r.launch.leaveBehind { ok in XCTAssertTrue(ok); left.fulfill() }
        wait(for: [left], timeout: 5)
    }

    // MARK: S1. Leftovers in the old store keep the wallet's own stops, with their buttons

    func testS1_aWalletsOwnStopIsKeptOverLeftoversByTheDecision() {
        var f = StoreStages.Found(file: .bad, reached: 3, hint: 3)
        f.old = "history"
        let control = StoreStages.decide(f)
        f.old = "leftovers"
        XCTAssertEqual(control.stop, "damaged")
        XCTAssertEqual(StoreStages.decide(f), control, "the wallet's own stop is kept")
        for (file, seed) in [(StoreStages.FileState.good, "different"), (.good, "unknown"), (.missing, "none")] {
            var g = StoreStages.Found(file: file, reached: file == .good ? 3 : nil, hint: 3)
            g.seedTag = seed
            g.old = "history"
            let a = StoreStages.decide(g)
            g.old = "leftovers"
            for done in [false, true] {
                g.leftoversDone = done
                XCTAssertEqual(StoreStages.decide(g), a, "\(file) \(seed)")
            }
        }
    }

    func testS1_aWalletsOwnStopIsKeptOverLeftoversAtLaunch() throws {
        let now = Date()
        let m = Mint()
        wire(m, now: now)
        // Build 26 emptied by sending a token, then the update: the usual road
        try oldStore(history + [("foxy.cashu.outtoken", "{\"token\":\"\(Self.token("s-left"))\",\"sats\":8,\"hash\":\"h1\"}")])
        let first = launch(now: now)
        XCTAssertEqual(kind(first.outcome), "load")
        end(first)
        if case .good(let s) = NativeStore.open(folder: folder) {
            try s.put([NativeStore.Change(key: "foxy.cashu.proofs.https://m.test", value: "[{\"amount\":64,\"secret\":\"mine\",\"C\":\"02aa\",\"id\":\"00aa\"}]")])
            s.close()
        }
        seedSays = "different"
        let second = launch(now: now)
        XCTAssertEqual(kind(second.outcome), "seedChanged")
        XCTAssertEqual(second.launch.stopButton, "START EMPTY")
        end(second)
        seedSays = "unknown"
        let third = launch(now: now)
        XCTAssertEqual(kind(third.outcome), "seedUnknown")
        XCTAssertEqual(third.launch.stopButton, "CHECK")
        end(third)
        seedSays = "same"
        try damageFile()
        let fourth = launch(now: now)
        XCTAssertEqual(kind(fourth.outcome), "damaged")
        XCTAssertEqual(fourth.launch.stopButton, "START EMPTY")
        end(fourth)
    }

    // MARK: S2. An invoice its mint has not settled is asked about, whatever its record says

    private func quote(_ id: String, expiry: Date, mint: String = "https://m.test", extra: String = "") -> String {
        "{\"quote\":\"\(id)\",\"mint\":\"\(mint)\",\"amount\":5000,\"unit\":\"sat\",\"request\":\"lnbc50u1x\",\"expiry\":\(Int(expiry.timeIntervalSince1970))\(extra)}"
    }

    func testS2_anInvoicePaidAfterItRanOutComesInFromAStoreOfHistory() throws {
        let now = Date()
        let m = Mint()
        m.quotes["q-paid"] = ["quote": "q-paid", "state": "PAID", "amount": 5000, "expiry": Int(now.timeIntervalSince1970) - 3600]
        wire(m, now: now)
        // Build 26's last receive: the invoice paid by the payer after Foxy was closed; it ran out an hour ago
        let q = "[" + quote("q-paid", expiry: now.addingTimeInterval(-3600), extra: ",\"privkey\":\"" + String(repeating: "k", count: 64) + "\"") + "]"
        try oldStore(history + [("foxy.cashu.quotes", q)])
        let r = launch(now: now)
        end(r)
        let rows = fileRows()
        XCTAssertEqual(r.old.kind, "leftovers")
        XCTAssertTrue(r.old.leftoversLight)
        XCTAssertEqual(kind(r.outcome), "load")
        XCTAssertEqual(m.asked, ["/v1/mint/quote/bolt11/q-paid"])
        let record = rows["foxy.store.bringin"] ?? ""
        XCTAssertTrue(record.contains("foxy.cashu.quotes") && record.contains("q-paid") && record.contains(String(repeating: "k", count: 64)),
                      "the paid invoice and its key come into the file: \(record)")
        XCTAssertNotNil(rows["<meta leftovers>"])
    }

    func testS2_anInvoiceAMintWasSilentAboutIsAskedAgainNeverDropped() throws {
        let now = Date()
        let m = Mint()
        wire(m, now: now)
        // the token's answer comes; the invoice question gets a 503 (a busy mint, a route that fails once)
        try oldStore(history + [
            ("foxy.cashu.outtoken", "{\"token\":\"\(Self.token("s-left"))\",\"sats\":8,\"hash\":\"h1\"}"),
            ("foxy.cashu.quotes", "[" + quote("q-paid", expiry: now.addingTimeInterval(-3600)) + "]"),
        ])
        let first = launch(now: now)
        end(first)
        let rows1 = fileRows()
        XCTAssertEqual(kind(first.outcome), "load")
        XCTAssertFalse((rows1["foxy.store.bringin"] ?? "").contains("foxy.cashu.quotes"))
        XCTAssertNil(rows1["<meta leftovers>"], "an answer still owed: the stores are not named asked")

        // a minute later the mint answers PAID, but it was silent within the hour: not waited on again, nothing named
        m.asked = []
        m.quotes["q-paid"] = ["quote": "q-paid", "state": "PAID", "amount": 5000]
        let second = launch(now: now.addingTimeInterval(60))
        end(second)
        XCTAssertEqual(kind(second.outcome), "load")
        XCTAssertFalse(m.asked.contains("/v1/mint/quote/bolt11/q-paid"))
        XCTAssertNil(fileRows()["<meta leftovers>"])

        // two hours on: asked again, and the paid invoice comes in
        m.asked = []
        let third = launch(now: now.addingTimeInterval(7200))
        end(third)
        XCTAssertEqual(kind(third.outcome), "load")
        XCTAssertTrue(m.asked.contains("/v1/mint/quote/bolt11/q-paid"), "\(m.asked)")
        let rows3 = fileRows()
        XCTAssertTrue((rows3["foxy.store.bringin"] ?? "").contains("q-paid"), rows3["foxy.store.bringin"] ?? "")
        XCTAssertNotNil(rows3["<meta leftovers>"])

        // and then nobody is asked again
        m.asked = []
        let fourth = launch(now: now.addingTimeInterval(7300))
        end(fourth)
        XCTAssertEqual(kind(fourth.outcome), "load")
        XCTAssertTrue(m.asked.isEmpty, "\(m.asked)")
    }

    func testS2_invoicesRunOutWithNoRouteDoNotHoldTheWalletBack() throws {
        let now = Date()
        let m = Mint()
        wire(m, now: now)
        StoreLaunch.leftoverReady = { false }
        StoreLaunch.leftoverExtraRouteWait = 0.3
        try oldStore(history + [("foxy.cashu.quotes", "[" + quote("q-old", expiry: now.addingTimeInterval(-86400)) + "]")])
        let r = launch(now: now)
        end(r)
        XCTAssertEqual(kind(r.outcome), "load", "no stop for what is not money by the record")
        XCTAssertTrue(m.asked.isEmpty)
        XCTAssertNil(fileRows()["<meta leftovers>"], "asked at a later launch")
    }

    // MARK: S3. Every stop with no button has a way out a person can follow

    func testS3_whatThePreviousVersionCannotMoveEitherCanBeLeftThereByChoice() throws {
        let cases: [(String, [(String, String)], String)] = [
            ("old words", [("foxy.seed.v1", "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"),
                           ("foxy.seed.v1.toPhone", "{\"at\":1,\"answer\":\"different\"}")], "the words of an older wallet"),
            ("dust", [("foxy.cashu.proofs.https://fee.test", "[{\"amount\":1,\"secret\":\"d\",\"C\":\"02aa\",\"id\":\"00fe\"}]")], "1 sat (too little to send)"),
            ("dollar dust", [("foxy.cashu.proofs.https://fee.test@usd", "[{\"amount\":2,\"secret\":\"d\",\"C\":\"02aa\",\"id\":\"00fe\"}]")], "2 cents (too little to send)"),
            ("card", [("foxy.flashcard.owed", "{\"02cardkey\":[{\"amount\":4,\"secret\":\"o\",\"C\":\"02bb\",\"id\":\"00aa\"}]}")], "money waiting to go onto a card"),
        ]
        let m = Mint()
        wire(m, now: Date())
        for (i, c) in cases.enumerated() {
            try? FileManager.default.removeItem(at: webKit)
            try? FileManager.default.removeItem(at: folder)
            defaults.removeObject(forKey: StoreLaunch.letGoKey)
            try oldStore(history + c.1, name: "S3\(i)")
            let before = try Data(contentsOf: storeFile("S3\(i)"))
            let r = launch()
            XCTAssertEqual(kind(r.outcome), "leftBehind", c.0)
            XCTAssertEqual(r.launch.stopButton, StoreLaunch.leaveButton, c.0)
            XCTAssertTrue(r.words.contains(c.2), "\(c.0): \(r.words)")
            XCTAssertTrue(r.words.contains("Install \(StoreLaunch.previousBuild)."), c.0)
            XCTAssertFalse(NativeStore.exists(in: folder), "\(c.0): nothing made before the choice")
            leave(r)
            end(r)
            let after = launch()
            XCTAssertEqual(kind(after.outcome), "load", "\(c.0): \(after.lines)")
            end(after)
            XCTAssertEqual(try Data(contentsOf: storeFile("S3\(i)")), before, "\(c.0): the old store is left exactly as it was")
            XCTAssertNil(fileRows().keys.first { $0.hasPrefix("foxy.cashu.proofs") || $0 == "foxy.flashcard.owed" || $0 == "foxy.seed.v1" }, c.0)
            // the same store holding anything else is another print: it stops again
            try oldStore(history + c.1 + [("foxy.cashu.proofs.https://m.test", "[{\"amount\":1,\"secret\":\"new\",\"C\":\"02cc\",\"id\":\"00aa\"}]")], name: "S3\(i)")
            let changed = launch()
            XCTAssertNotEqual(kind(changed.outcome), "load", c.0)
            end(changed)
        }
    }

    func testS3_moneyThePreviousVersionCanSendIsNeverOfferedToBeLeft() throws {
        for items in [[("foxy.cashu.proofs.https://m.test", "[{\"amount\":64,\"secret\":\"big\",\"C\":\"02aa\",\"id\":\"00aa\"}]")],
                      [("foxy.cashu.proofs.https://m.test", "[{\"amount\":1,\"secret\":\"d\",\"C\":\"02aa\",\"id\":\"00aa\"}]"),
                       ("foxy.cashu.held", "{\"h\":{\"proofs\":[{\"amount\":1,\"secret\":\"h\",\"C\":\"02aa\"}]}}")]] {
            try? FileManager.default.removeItem(at: webKit)
            try oldStore(history + items)
            let r = launch()
            XCTAssertEqual(kind(r.outcome), "oldStore")
            XCTAssertNil(r.launch.stopButton)
            end(r)
        }
    }

    func testS3_leftoversAtAMintThatNeverAnswersCanBeLeftThereByChoice() throws {
        let m = Mint()                       // every mint answers 503 to an invoice: a dead mint
        wire(m, now: Date())
        try oldStore(history + [("foxy.cashu.quotes", "[{\"quote\":\"q\",\"mint\":\"https://dead.test\",\"amount\":10,\"expiry\":1,\"unclaimed\":{\"gaveUp\":\"yes\"}}]")])
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "leftoversUnchecked")
        XCTAssertEqual(r.launch.stopButton, StoreLaunch.leaveButton)
        XCTAssertTrue(StoreLaunch.stopWords("leftoversUnchecked").contains("tap \(StoreLaunch.leaveButton)"))
        XCTAssertFalse(NativeStore.exists(in: folder))
        leave(r)
        end(r)
        let after = launch()
        XCTAssertEqual(kind(after.outcome), "load", "\(after.lines)")
        end(after)
        XCTAssertNotNil(fileRows()["<meta leftovers>"], "named asked: not asked again")
        m.asked = []
        let again = launch()
        XCTAssertEqual(kind(again.outcome), "load")
        XCTAssertTrue(m.asked.isEmpty)
        end(again)
    }

    // MARK: S4. An on-chain address made on a trip back to the previous version comes into the wallet

    func testS4_anOnchainRecordMadeOnATripBackComesIn() throws {
        let now = Date()
        try oldStore(history)
        let first = launch(now: now)
        XCTAssertEqual(kind(first.outcome), "load")
        end(first)
        let made = now.addingTimeInterval(86400)
        let rec = "[{\"quote\":\"oc1\",\"mint\":\"https://m.test\",\"address\":\"bc1qtrip\",\"privkey\":\"" + String(repeating: "e", count: 64)
            + "\",\"at\":\(Int(made.timeIntervalSince1970 * 1000)),\"paid\":0,\"issued\":0}]"
        try oldStore(history + [("foxy.cashu.onchain", rec)])
        let second = launch(now: made.addingTimeInterval(3600))
        XCTAssertEqual(kind(second.outcome), "load", "\(second.lines)")
        end(second)
        let rows = fileRows()
        let record = rows["foxy.store.bringin"] ?? ""
        XCTAssertTrue(record.contains("bc1qtrip") && record.contains(String(repeating: "e", count: 64)), "the address and its key: \(record)")
        XCTAssertEqual(rows["<meta onchain>"], WebStore.onchainGiven([rec]))
        let later = launch(now: made.addingTimeInterval(8 * 86400))
        XCTAssertEqual(kind(later.outcome), "load")
        end(later)
        XCTAssertEqual(fileRows()["foxy.store.bringin"], record, "given once")
    }

    func testS4_aQuietRecordMadeOnATripBackComesInToo() throws {
        let now = Date()
        try oldStore(history)
        end(launch(now: now))
        let rec = "[{\"quote\":\"oc2\",\"mint\":\"https://m.test\",\"address\":\"bc1qquiet\",\"privkey\":\"" + String(repeating: "f", count: 64)
            + "\",\"at\":\(Int(now.addingTimeInterval(-30 * 86400).timeIntervalSince1970 * 1000)),\"paid\":0,\"issued\":0}]"
        try oldStore(history + [("foxy.cashu.onchain", rec)])
        let r = launch(now: now)
        XCTAssertEqual(kind(r.outcome), "load")
        end(r)
        XCTAssertTrue((fileRows()["foxy.store.bringin"] ?? "").contains("bc1qquiet"))
    }

    // MARK: S6. A long check cut short starts again where it was

    func testS6_aLongCheckCutShortIsNotAskedAgainFromTheStart() throws {
        let now = Date()
        let m = Mint()
        wire(m, now: now)
        let n = 300
        var archive: [String] = []
        for i in 0..<n {
            archive.append(quote("old\(i)", expiry: now.addingTimeInterval(-Double(86400 + i))))
            m.quotes["old\(i)"] = ["quote": "old\(i)", "state": "UNPAID", "expiry": Int(now.timeIntervalSince1970) - 86400]
        }
        try oldStore(history + [
            ("foxy.cashu.outtoken", "{\"token\":\"\(Self.token("s-left"))\",\"sats\":8,\"hash\":\"h1\"}"),
            ("foxy.cashu.quotes.old", "[" + archive.joined(separator: ",") + "]"),
        ])
        let l = StoreLaunch(folder: folder, defaults: defaults)
        let opened = expectation(description: "opened")
        l.begin()
        l.whenOpened { opened.fulfill() }
        wait(for: [opened], timeout: 20)
        let old = WebStore.look(WebStore.Setup(webKit: webKit, scratch: temp.appendingPathComponent("scratch"), defaults: defaults), now: now)
        l.decide(old: old, evaluate: { _ in }) { _ in }
        let third = expectation(description: "a third asked")
        func poll() { if m.asked.count >= n / 3 { third.fulfill() } else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.001, execute: poll) } }
        poll()
        wait(for: [third], timeout: 60)
        l.abandon()
        drainOpens()
        let askedFirst = m.asked.count
        XCTAssertFalse(NativeStore.exists(in: folder))
        m.asked = []
        let r = launch(now: now)
        end(r)
        XCTAssertEqual(kind(r.outcome), "load")
        // the token (live, so asked again) and every invoice not answered before
        XCTAssertLessThanOrEqual(m.asked.count, n + 1 - (askedFirst - 2), "first \(askedFirst), then \(m.asked.count)")
        XCTAssertNotNil(fileRows()["<meta leftovers>"])
        XCTAssertNil(defaults.dictionary(forKey: StoreLaunch.Answers.key), "the answers kept go once the file names the stores")
    }

    // MARK: S7. A keeper's open cashier codes come into the file, so their sales are listened for

    func testS7_openCashierCodesAndTheirLockKeysComeIn() throws {
        let now = Date()
        let code = { (id: String, exp: Date) -> String in
            "{\"id\":\"\(id)\",\"lock\":\"02\(String(repeating: "a", count: 64))\",\"to\":\"nprofile1\(String(repeating: "q", count: 60))\","
            + "\"exp\":\(Int(exp.timeIntervalSince1970)),\"made\":\(Int(now.timeIntervalSince1970 - 12 * 3600) * 1000),\"mint\":\"https://m.test\",\"unit\":\"sat\"}"
        }
        try oldStore(history + [
            ("foxy.till.passes", "[" + code("0123456789abcdef", now.addingTimeInterval(60 * 3600)) + "," + code("fedcba9876543210", now.addingTimeInterval(60 * 3600)) + "]"),
            ("foxy.till.keeper", "{\"mints\":[\"https://m.test\"],\"mint\":\"https://m.test\"}"),
            ("foxy.req.lockkeys", "{\"till-0123456789abcdef\":{\"i\":40,\"pub\":\"02\(String(repeating: "a", count: 64))\"},\"old\":{\"key\":\"\(String(repeating: "1", count: 64))\",\"at\":1}}"),
        ])
        let r = launch(now: now)
        end(r)
        XCTAssertEqual(r.old.kind, "leftovers")
        XCTAssertEqual(kind(r.outcome), "load")
        let record = fileRows()["foxy.store.bringin"] ?? ""
        XCTAssertTrue(record.contains("foxy.till.passes") && record.contains("fedcba9876543210"), record)
        XCTAssertTrue(record.contains("foxy.req.lockkeys") && record.contains(String(repeating: "1", count: 64)), "a lock key from before the words: \(record)")

        // codes past the time their sales are listened for are history, as before
        try? FileManager.default.removeItem(at: folder)
        try oldStore(history + [("foxy.till.passes", "[" + code("0123456789abcdef", now.addingTimeInterval(-8 * 86400)) + "]")])
        let ended = launch(now: now)
        end(ended)
        XCTAssertEqual(ended.old.kind, "history")
    }

    // MARK: S8. The hint beside the file is written again where a write of it did not land

    func testS8_aHintThatDidNotLandIsWrittenAtTheNextLaunch() throws {
        try oldStore(history)
        end(launch())
        XCTAssertEqual(NativeStore.readHint(folder: folder), 3)
        try FileManager.default.removeItem(at: folder.appendingPathComponent(NativeStore.hintName))
        end(launch())
        XCTAssertEqual(NativeStore.readHint(folder: folder), 3)
    }
}
