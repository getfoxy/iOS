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
        StoreLaunch.leftoverExtraAnswerWait = 15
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

    private func oldStore(_ items: [(String, String)], name: String = "AAAA", lone: String? = nil) throws {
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
            if key == lone { bytes += [0x00, 0xD8] }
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
    private static func token(_ secret: String, mint: String = "https://m.test", amount: Int = 8) -> String {
        let o: [String: Any] = ["token": [["mint": mint, "proofs": [["id": "00ab", "amount": amount, "secret": secret, "C": "02" + String(repeating: "c", count: 64)]]]]]
        let d = try! JSONSerialization.data(withJSONObject: o, options: [.sortedKeys])
        return "cashuA" + d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    // MARK: A stand-in mint (no network)

    final class Mint {
        var tokenState = "UNSPENT"
        /// A quote id's answer; nil: HTTP 503 (the mint does not answer that).
        var quotes: [String: [String: Any]] = [:]
        var asked: [String] = []
        /// Hosts that answer nothing at all (a mint that closed).
        var silent: Set<String> = []
        func send(_ r: URLRequest, _ done: @escaping (LeftoverCheck.Answer?, String?) -> Void) {
            let url = r.url!
            asked.append(url.path)
            if silent.contains(url.host ?? "") { DispatchQueue.main.async { done(nil, "no answer") }; return }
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
            // the check's own stop names what it could not check, so its words are made for it
            if w.hasPrefix("FOXY COULDN'T CHECK WITH YOUR MINT\n") { return "leftoversUnchecked" }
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

        // a minute later the mint answers PAID, but it was silent within the day: not waited on again, nothing named
        m.asked = []
        m.quotes["q-paid"] = ["quote": "q-paid", "state": "PAID", "amount": 5000]
        let second = launch(now: now.addingTimeInterval(60))
        end(second)
        XCTAssertEqual(kind(second.outcome), "load")
        XCTAssertFalse(m.asked.contains("/v1/mint/quote/bolt11/q-paid"))
        XCTAssertNil(fileRows()["<meta leftovers>"])

        // a day on: asked again, and the paid invoice comes in
        m.asked = []
        let third = launch(now: now.addingTimeInterval(StoreLaunch.Answers.day + 60))
        end(third)
        XCTAssertEqual(kind(third.outcome), "load")
        XCTAssertTrue(m.asked.contains("/v1/mint/quote/bolt11/q-paid"), "\(m.asked)")
        let rows3 = fileRows()
        XCTAssertTrue((rows3["foxy.store.bringin"] ?? "").contains("q-paid"), rows3["foxy.store.bringin"] ?? "")
        XCTAssertNotNil(rows3["<meta leftovers>"])

        // and then nobody is asked again
        m.asked = []
        let fourth = launch(now: now.addingTimeInterval(StoreLaunch.Answers.day + 120))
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
                           ("foxy.seed.v1.toPhone", "{\"at\":1,\"answer\":\"different\"}")], "the recovery words of another wallet, not this one"),
            ("dust", [("foxy.cashu.proofs.https://fee.test", "[{\"amount\":1,\"secret\":\"d\",\"C\":\"02aa\",\"id\":\"00fe\"}]")], "1 sat (too little to send)"),
            ("dollar dust", [("foxy.cashu.proofs.https://fee.test@usd", "[{\"amount\":2,\"secret\":\"d\",\"C\":\"02aa\",\"id\":\"00fe\"}]")], "2 cents (too little to send)"),
            ("card", [("foxy.flashcard.owed", "{\"02cardkey\":[{\"amount\":4,\"secret\":\"o\",\"C\":\"02bb\",\"id\":\"00aa\"}]}")], "4 sats waiting to go onto a card"),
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
            XCTAssertTrue(r.words.contains("February 2027") && r.words.contains("you can't go back for"), c.0)
            XCTAssertTrue(r.launch.leaveConfirm.title.hasPrefix("Leave "), c.0)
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
        let cases: [(String, [(String, [(String, String)])])] = [
            ("a pile of 64 sats", [("A", [("foxy.cashu.proofs.https://m.test", "[{\"amount\":64,\"secret\":\"big\",\"C\":\"02aa\",\"id\":\"00aa\"}]")])]),
            ("dust beside a held swap", [("A", [("foxy.cashu.proofs.https://m.test", "[{\"amount\":1,\"secret\":\"d\",\"C\":\"02aa\",\"id\":\"00aa\"}]"),
                                                 ("foxy.cashu.held", "{\"h\":{\"proofs\":[{\"amount\":1,\"secret\":\"h\",\"C\":\"02aa\"}]}}")])]),
            // review R3: money owed to a card past the dust limit, or of no amount that can be read
            ("50,000 sats owed to a card", [("A", [("foxy.flashcard.owed", "[{\"id\":\"topup-1\",\"card\":\"02card\",\"sats\":50000,\"token\":\"\(Self.token("owed1"))\",\"at\":1}]")])]),
            ("a stuck card change of no amount", [("A", [("foxy.flashcard.owed", "[{\"card\":\"02ab\",\"B_\":\"02cd\",\"C_\":\"03ef\",\"stuck\":true}]")])]),
            // review R6: dust in four stores, 20 sats in all
            ("dust over four stores", (0..<4).map { i in ("D\(i)", [("foxy.cashu.proofs.https://fee\(i).test", "[{\"amount\":4,\"secret\":\"a\(i)\",\"C\":\"02aa\",\"id\":\"00aa\"},{\"amount\":1,\"secret\":\"b\(i)\",\"C\":\"02aa\",\"id\":\"00aa\"}]")]) }),
            // review R5: an amount past Int's range is no number this reads, and never traps the launch
            ("a piece of 2^63", [("A", [("foxy.cashu.proofs.https://m.test", "[{\"amount\":9223372036854775808,\"secret\":\"s\",\"C\":\"02aa\",\"id\":\"00aa\"}]")])]),
            ("an amount written as text", [("A", [("foxy.cashu.proofs.https://m.test", "[{\"amount\":\"1\",\"secret\":\"s\",\"C\":\"02aa\",\"id\":\"00aa\"}]")])]),
        ]
        for (name, stores) in cases {
            try? FileManager.default.removeItem(at: webKit)
            for (store, items) in stores { try oldStore(history + items, name: store) }
            let r = launch()
            XCTAssertEqual(kind(r.outcome), "oldStore", name)
            XCTAssertNil(r.launch.stopButton, name)
            end(r)
        }
    }

    /// Review R4: words Build 26 did not find another wallet's (its move failed, never ran, or found none on the phone)
    /// may be this wallet's only words: never offered. Nor on a phone that holds no seed of its own.
    func testS3_wordsThatMayBeThisWalletsAreNeverOfferedToBeLeft() throws {
        let words = ("foxy.seed.v1", "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about")
        for stamp in [nil, "{\"at\":1,\"answer\":\"error\"}", "{\"at\":1,\"answer\":\"closed\"}", "{\"at\":1,\"answer\":\"none\"}"] {
            try? FileManager.default.removeItem(at: webKit)
            try oldStore(history + [words] + (stamp.map { [("foxy.seed.v1.toPhone", $0)] } ?? []))
            let r = launch()
            XCTAssertEqual(kind(r.outcome), "oldStore", stamp ?? "no stamp")
            XCTAssertNil(r.launch.stopButton, stamp ?? "no stamp")
            end(r)
        }
        try? FileManager.default.removeItem(at: webKit)
        try oldStore(history + [words, ("foxy.seed.v1.toPhone", "{\"at\":1,\"answer\":\"different\"}")])
        StoreSeedLink.known = { nil }
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "oldStore", "no seed on the phone")
        XCTAssertNil(r.launch.stopButton)
        end(r)
    }

    /// Review R1: LEAVE IT THERE over what Foxy could not check is offered only where a mint failed with a route up, and
    /// again a day or more later; never offline. What is left there is asked about again each day and comes in when the
    /// mint answers; the stores are never named asked while anything is owed.
    func testS3_leftoversAtAMintThatHasNotAnsweredForADayCanBeLeftByChoice() throws {
        let now = Date()
        let m = Mint()
        wire(m, now: now)
        m.silent = ["dead.test"]
        try oldStore(history + [
            ("foxy.cashu.outtoken", "{\"token\":\"\(Self.token("unclaimed"))\",\"sats\":8,\"hash\":\"h1\"}"),
            ("foxy.cashu.quotes", "[{\"quote\":\"q\",\"mint\":\"https://dead.test\",\"amount\":10,\"unit\":\"sat\",\"expiry\":1,\"unclaimed\":{\"gaveUp\":\"yes\"}}]"),
        ])
        // offline: the stop, no button, and no mint taken as failed
        StoreLaunch.leftoverReady = { false }
        StoreLaunch.leftoverRouteWait = 0.3
        let offline = launch(now: now)
        XCTAssertEqual(kind(offline.outcome), "leftoversUnchecked")
        XCTAssertNil(offline.launch.stopButton)
        XCTAssertTrue(offline.words.contains("a token you sent for 8 sats") && offline.words.contains("an invoice for 10 sats"), offline.words)
        XCTAssertTrue(offline.words.contains("Open Foxy again when you're online."))
        XCTAssertFalse(offline.words.contains("closed for good"))
        end(offline)
        // online, the dead mint fails a first time: the stop, still no button
        StoreLaunch.leftoverReady = { true }
        let first = launch(now: now)
        XCTAssertEqual(kind(first.outcome), "leftoversUnchecked")
        XCTAssertNil(first.launch.stopButton)
        XCTAssertTrue(first.words.contains("dead.test"), first.words)
        end(first)
        // offline a day on: the stop, no button
        StoreLaunch.leftoverReady = { false }
        let offlineLater = launch(now: now.addingTimeInterval(StoreLaunch.Answers.day + 60))
        XCTAssertNil(offlineLater.launch.stopButton)
        end(offlineLater)
        // online a day on, failing again: LEAVE IT THERE, naming the invoice and its amount
        StoreLaunch.leftoverReady = { true }
        let dayOn = now.addingTimeInterval(StoreLaunch.Answers.day + 120)
        let second = launch(now: dayOn)
        XCTAssertEqual(kind(second.outcome), "leftoversUnchecked")
        XCTAssertEqual(second.launch.stopButton, StoreLaunch.leaveButton)
        XCTAssertTrue(second.words.contains("dead.test hasn't answered since"), second.words)
        XCTAssertTrue(second.words.contains("Or tap LEAVE IT THERE. Foxy opens without an invoice for 10 sats. When it opens online, it asks dead.test again, at most once a day."), second.words)
        XCTAssertTrue(second.launch.leaveConfirm.title.contains("an invoice for 10 sats"))
        XCTAssertFalse(NativeStore.exists(in: folder))
        leave(second)
        end(second)
        let after = launch(now: dayOn)
        XCTAssertEqual(kind(after.outcome), "load", "\(after.lines)")
        end(after)
        let rows = fileRows()
        XCTAssertTrue((rows["foxy.store.bringin"] ?? "").contains("foxy.cashu.outtoken"), "the live token at the mint that answers comes in")
        XCTAssertNil(rows["<meta leftovers>"], "the invoice is owed an answer: asked again")
        // the same day: not waited on; a day later, the mint back: the invoice comes in and the stores are named
        m.asked = []
        end(launch(now: dayOn.addingTimeInterval(60)))
        XCTAssertFalse(m.asked.contains("/v1/mint/quote/bolt11/q"))
        m.silent = []
        m.quotes["q"] = ["quote": "q", "state": "PAID", "amount": 10]
        let back = launch(now: dayOn.addingTimeInterval(StoreLaunch.Answers.day + 60))
        XCTAssertEqual(kind(back.outcome), "load")
        end(back)
        XCTAssertTrue(m.asked.contains("/v1/mint/quote/bolt11/q"))
        XCTAssertTrue((fileRows()["foxy.store.bringin"] ?? "").contains("dead.test"))
        XCTAssertNotNil(fileRows()["<meta leftovers>"])
    }

    /// Review R7: leaving money there never makes the leftovers' check lenient, though both prints are the same.
    func testS3_leavingDustNeverLeavesATokenUnchecked() throws {
        let now = Date()
        let m = Mint()
        wire(m, now: now)
        try oldStore([("foxy.cashu.proofs.https://fee.test", "[{\"amount\":1,\"secret\":\"d0\",\"C\":\"02aa\",\"id\":\"00aa\"}]"),
                      ("foxy.cashu.outtoken", "{\"token\":\"\(Self.token("r7"))\",\"sats\":8,\"hash\":\"h1\"}")])
        let first = launch(now: now)
        XCTAssertEqual(kind(first.outcome), "leftBehind")
        leave(first)
        end(first)
        StoreLaunch.leftoverReady = { false }
        StoreLaunch.leftoverRouteWait = 0.3
        let second = launch(now: now)
        XCTAssertEqual(kind(second.outcome), "leftoversUnchecked")
        end(second)
    }

    // MARK: Review R2. Rows carried whole come once, while an invoice is still owed an answer

    func testR2_carriedRowsComeOnceForTheSameStores() throws {
        let now = Date()
        let m = Mint()
        wire(m, now: now)
        m.silent = ["dead.test"]
        let exp = Int(now.timeIntervalSince1970) + 60 * 3600
        let pass = "{\"id\":\"0123456789abcdef\",\"lock\":\"02\(String(repeating: "a", count: 64))\",\"to\":\"nprofile1x\",\"exp\":\(exp),\"mint\":\"https://m.test\",\"unit\":\"sat\"}"
        try oldStore(history + [
            ("foxy.till.passes", "[" + pass + "]"),
            ("foxy.cashu.quotes", "[{\"quote\":\"qx\",\"mint\":\"https://dead.test\",\"amount\":10,\"expiry\":\(Int(now.timeIntervalSince1970) - 86400)}]"),
        ])
        for (i, at) in [now, now.addingTimeInterval(60), now.addingTimeInterval(2 * StoreLaunch.Answers.day)].enumerated() {
            let r = launch(now: at)
            XCTAssertEqual(kind(r.outcome), "load")
            end(r)
            let rec = fileRows()["foxy.store.bringin"] ?? ""
            XCTAssertEqual(rec.contains("foxy.till.passes"), i == 0, "launch \(i): \(rec)")
            // the page brings the round in and the keeper ends the code
            if case .good(let s) = NativeStore.open(folder: folder) {
                try s.put([NativeStore.Change(key: "foxy.store.bringin", value: nil), NativeStore.Change(key: "foxy.till.passes", value: "[]")])
                s.close()
            }
        }
    }

    // MARK: Review R8. An invoice whose time ran out, at a mint that never answers, holds a launch at most once a day,
    // and is done with after a week

    func testR8_aDeadMintsRunOutInvoiceIsNeverDroppedAndHoldsALaunchAtMostOnceADay() throws {
        let now = Date()
        let m = Mint()
        wire(m, now: now)
        m.silent = ["dead.test"]
        try oldStore(history + [("foxy.cashu.quotes", "[{\"quote\":\"qx\",\"mint\":\"https://dead.test\",\"amount\":10,\"expiry\":\(Int(now.timeIntervalSince1970) - 86400)}]")])
        var askedAt: [Int] = []
        for h in [0, 2, 4, 6, 30] {
            m.asked = []
            let r = launch(now: now.addingTimeInterval(Double(h) * 3600))
            XCTAssertEqual(kind(r.outcome), "load")
            end(r)
            if !m.asked.isEmpty { askedAt.append(h) }
        }
        XCTAssertEqual(askedAt, [0, 30], "at most once a day")
        XCTAssertFalse((fileRows()["foxy.store.bringin"] ?? "").contains("qx"))
        // a week on (second review, S4): carried into the file once, for the page to ask and to say once; never done with
        m.asked = []
        let week = launch(now: now.addingTimeInterval(Double(7 * 24 + 1) * 3600))
        XCTAssertEqual(kind(week.outcome), "load")
        end(week)
        XCTAssertTrue((fileRows()["foxy.store.bringin"] ?? "").contains("qx"))
        XCTAssertNil(fileRows()["<meta leftovers>"], "still owed an answer")
        // asked once a week from then on, without a wait for a route
        StoreLaunch.leftoverReady = { false }
        StoreLaunch.leftoverExtraRouteWait = 30
        let t = Date()
        end(launch(now: now.addingTimeInterval(Double(7 * 24 + 31) * 3600)))
        XCTAssertLessThan(Date().timeIntervalSince(t), 5, "no wait for a route")
        StoreLaunch.leftoverReady = { true }
        m.silent = []
        m.quotes["qx"] = ["quote": "qx", "state": "PAID", "amount": 10]
        m.asked = []
        end(launch(now: now.addingTimeInterval(Double(7 * 24 + 32) * 3600)))
        XCTAssertTrue(m.asked.contains("/v1/mint/quote/bolt11/qx"))
        XCTAssertNotNil(fileRows()["<meta leftovers>"], "answered: the stores named asked")
    }

    // MARK: Second review, S1. A dollar card's own change is read as Build 26 reads it: never offered with no amount

    func testS1b_aDollarCardsChangeIsReadWholeAndNeverOfferedEmpty() throws {
        let owed = "[{\"id\":\"change-s1\",\"card\":\"02card\",\"kind\":\"change\",\"mint\":\"https://m.test\",\"blind\":[{\"amount\":32768,\"id\":\"00aa\",\"B_\":\"02bb\",\"C_\":\"02cc\",\"K\":\"02dd\"}],\"date\":0,\"forHash\":\"h9\",\"at\":1,\"unit\":\"usd\",\"amount\":32768,\"sats\":0}]"
        XCTAssertEqual(WebStore.LetGo.owedAmount((Leftovers.json(owed) as! [Any])[0]).map { "\($0.0) \($0.1)" }, "32768 usd")
        try oldStore(history + [("foxy.flashcard.owed", owed)])
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "oldStore")
        XCTAssertNil(r.launch.stopButton)
        end(r)
        // 3 cents of change: offered, its amount said
        try? FileManager.default.removeItem(at: webKit)
        try oldStore(history + [("foxy.flashcard.owed", owed.replacingOccurrences(of: "32768", with: "3"))])
        let small = launch()
        XCTAssertEqual(kind(small.outcome), "leftBehind")
        XCTAssertTrue(small.words.contains("3 cents waiting to go onto a card"), small.words)
        end(small)
        // a row whose figure is not a number, or one with nothing to read: no offer
        for row in ["[{\"card\":\"02card\",\"unit\":\"usd\",\"amount\":\"3\",\"sats\":0}]", "[{\"card\":\"02card\",\"unit\":\"usd\",\"sats\":0}]",
                    "[{\"card\":\"02card\",\"blind\":[{\"amount\":\"x\"}],\"sats\":1}]"] {
            try? FileManager.default.removeItem(at: webKit)
            try oldStore(history + [("foxy.flashcard.owed", row)])
            let r = launch()
            XCTAssertEqual(kind(r.outcome), "oldStore", row)
            XCTAssertNil(r.launch.stopButton, row)
            XCTAssertFalse(r.words.contains("without ."), row)
            end(r)
        }
    }

    // MARK: Second review, S2. LEAVE IT THERE covers the exact mints it named; a new one stops and is shown

    func testS2b_theChoiceCoversTheMintsItNamedAndANewOneStops() throws {
        let t0 = Date()
        let m = Mint()
        wire(m, now: t0)
        m.silent = ["a.test"]
        try oldStore(history + [
            ("foxy.cashu.outtoken", "{\"token\":\"\(Self.token("sa", mint: "https://a.test", amount: 8))\",\"sats\":8,\"hash\":\"h1\"}"),
            ("foxy.txmeta", "{\"h2\":{\"token\":\"\(Self.token("sb", mint: "https://b.test", amount: 2048))\",\"sats\":2048}}"),
        ])
        end(launch(now: t0))
        let d1 = launch(now: t0.addingTimeInterval(StoreLaunch.Answers.day + 60))
        XCTAssertEqual(d1.launch.stopButton, StoreLaunch.leaveButton)
        XCTAssertTrue(d1.launch.leaveConfirm.title.contains("8 sats") && !d1.launch.leaveConfirm.title.contains("2,048"))
        leave(d1)
        end(d1)
        // b.test closes too: its 2,048 sats stop the launch, and are shown
        m.silent = ["a.test", "b.test"]
        let d2 = launch(now: t0.addingTimeInterval(2 * StoreLaunch.Answers.day))
        XCTAssertEqual(kind(d2.outcome), "leftoversUnchecked")
        XCTAssertTrue(d2.words.contains("2,048 sats") && d2.words.contains("b.test"), d2.words)
        XCTAssertNil(d2.launch.stopButton, "b.test failed for the first time")
        end(d2)
    }

    // MARK: Second review, S3. After LEAVE IT THERE, a launch with no route opens at once

    func testS3b_afterLeavingALaunchWithNoRouteOpensAtOnce() throws {
        let t0 = Date()
        let m = Mint()
        wire(m, now: t0)
        m.silent = ["dead.test"]
        try oldStore(history + [("foxy.cashu.outtoken", "{\"token\":\"\(Self.token("s3", mint: "https://dead.test"))\",\"sats\":8,\"hash\":\"h1\"}")])
        end(launch(now: t0))
        let d1 = launch(now: t0.addingTimeInterval(StoreLaunch.Answers.day + 60))
        XCTAssertEqual(d1.launch.stopButton, StoreLaunch.leaveButton)
        leave(d1)
        end(d1)
        StoreLaunch.leftoverReady = { false }
        StoreLaunch.leftoverRouteWait = 30
        for d in [2.0, 30.0, 400.0] {
            let t = Date()
            let r = launch(now: t0.addingTimeInterval(d * StoreLaunch.Answers.day))
            XCTAssertEqual(kind(r.outcome), "load")
            XCTAssertLessThan(Date().timeIntervalSince(t), 5)
            end(r)
        }
        XCTAssertNil(fileRows()["<meta leftovers>"], "still owed: asked when online")
        StoreLaunch.leftoverReady = { true }
        m.silent = []
        m.asked = []
        end(launch(now: t0.addingTimeInterval(401 * StoreLaunch.Answers.day)))
        XCTAssertTrue(m.asked.contains("/v1/checkstate"))
        XCTAssertTrue((fileRows()["foxy.store.bringin"] ?? "").contains("foxy.cashu.outtoken"))
    }

    // MARK: Second review, S5. Words that are not a seed are not called another wallet's

    func testS5b_wordsThatAreNotASeedAreSaidAsSuch() throws {
        try oldStore(history + [("foxy.seed.v1", "not a seed at all"), ("foxy.seed.v1.toPhone", "{\"at\":1,\"answer\":\"invalid\"}")])
        let r = launch()
        end(r)
        XCTAssertEqual(kind(r.outcome), "leftBehind")
        XCTAssertFalse(r.words.contains("recovery words of another wallet"))
        XCTAssertTrue(r.words.contains("a list of words that aren't valid recovery words"))
        XCTAssertEqual(r.launch.leaveConfirm.confirm, "Leave it there")
        try? FileManager.default.removeItem(at: webKit)
        try oldStore(history + [("foxy.cashu.proofs.https://fee.test", "[{\"amount\":4,\"secret\":\"d\",\"C\":\"02aa\",\"id\":\"00aa\"}]"),
                                ("foxy.cashu.proofs.https://fee.test@usd", "[{\"amount\":1,\"secret\":\"u\",\"C\":\"02aa\",\"id\":\"00aa\"}]")])
        let two = launch()
        end(two)
        XCTAssertEqual(two.launch.leaveConfirm.confirm, "Leave them there")
        XCTAssertTrue(two.words.contains("until that version leaves TestFlight"))
    }

    // MARK: Second review, S6, and third review, T1. A host Foxy does not ask is never a mint that failed: its stop says so,
    // with the way back, no promise of an answer, and LEAVE IT THERE at once with the amount, since no wait would help

    func testS6b_aHostFoxyDoesNotAskIsNeverAMintThatFailed() throws {
        let t0 = Date()
        var asked = 0
        StoreLaunch.leftoverSend = { r, done in
            asked += 1
            DispatchQueue.main.async { done(nil, LeftoverCheck.refusedPrefix + (r.url?.host ?? "") + " is not a host Foxy was allowed to ask") }
        }
        StoreLaunch.leftoverReady = { true }
        StoreLaunch.leftoverY = { "y" + $0 }
        StoreLaunch.leftoverAnswerWait = 5
        try oldStore(history + [("foxy.cashu.outtoken", "{\"token\":\"\(Self.token("s6", mint: "https://plain.test"))\",\"sats\":8,\"hash\":\"h1\"}")])
        let r = launch(now: t0)
        XCTAssertEqual(kind(r.outcome), "leftoversUnchecked")
        XCTAssertTrue(r.words.contains("Foxy doesn't connect to plain.test"), r.words)
        XCTAssertTrue(r.words.contains("4. Install \(StoreLaunch.previousBuild)."))
        XCTAssertFalse(r.words.contains("5. "), "no step that would not clear it")
        XCTAssertFalse(r.words.contains("answer"), r.words)
        XCTAssertEqual(r.launch.stopButton, StoreLaunch.leaveButton)
        XCTAssertTrue(r.words.contains("Foxy opens without a token you sent for 8 sats."), r.words)
        XCTAssertEqual(r.launch.leaveConfirm.confirm, "Leave it there")
        leave(r)
        end(r)
        for d in [0.0, 30.0] {
            let after = launch(now: t0.addingTimeInterval(d * StoreLaunch.Answers.day))
            XCTAssertEqual(kind(after.outcome), "load", "\(after.lines)")
            end(after)
        }
        XCTAssertNil(fileRows()["<meta leftovers>"], "still owed: never named asked")
    }

    // MARK: Third review, T2 and T3. A live answer brought into the file is not asked again; with no route, a launch whose
    // only open questions are at chosen mints or invoices at a silent mint opens; anything new still stops

    func testT2_aLiveTokenBroughtInIsNotAskedAgainAndNoRouteOpens() throws {
        let t0 = Date()
        let m = Mint()
        wire(m, now: t0)
        m.silent = ["slow.test"]
        StoreLaunch.leftoverExtraAnswerWait = 0.5
        try oldStore(history + [
            ("foxy.cashu.outtoken", "{\"token\":\"\(Self.token("t2"))\",\"sats\":8,\"hash\":\"h1\"}"),
            ("foxy.cashu.quotes", "[{\"quote\":\"qx\",\"mint\":\"https://slow.test\",\"amount\":10,\"expiry\":\(Int(t0.timeIntervalSince1970) - 86400)}]"),
        ])
        let first = launch(now: t0)
        XCTAssertEqual(kind(first.outcome), "load")
        end(first)
        XCTAssertTrue((fileRows()["foxy.store.bringin"] ?? "").contains("foxy.cashu.outtoken"))
        StoreLaunch.leftoverReady = { false }
        StoreLaunch.leftoverRouteWait = 30
        StoreLaunch.leftoverExtraRouteWait = 30
        for d in [1.0, 9.0, 60.0] {
            let t = Date()
            let r = launch(now: t0.addingTimeInterval(d * StoreLaunch.Answers.day))
            XCTAssertEqual(kind(r.outcome), "load", "day \(d)")
            XCTAssertLessThan(Date().timeIntervalSince(t), 5, "no wait for a route")
            end(r)
        }
        // online again: the live token is not asked again
        StoreLaunch.leftoverReady = { true }
        m.asked = []
        end(launch(now: t0.addingTimeInterval(61 * StoreLaunch.Answers.day)))
        XCTAssertFalse(m.asked.contains("/v1/checkstate"))
        // a new token in the old store (a trip back): with no route it stops, and is shown
        try oldStore(history + [
            ("foxy.cashu.outtoken", "{\"token\":\"\(Self.token("t2-new", amount: 64))\",\"sats\":64,\"hash\":\"h9\"}"),
            ("foxy.cashu.quotes", "[{\"quote\":\"qx\",\"mint\":\"https://slow.test\",\"amount\":10,\"expiry\":\(Int(t0.timeIntervalSince1970) - 86400)}]"),
        ])
        StoreLaunch.leftoverReady = { false }
        StoreLaunch.leftoverRouteWait = 0.3
        let new = launch(now: t0.addingTimeInterval(62 * StoreLaunch.Answers.day))
        XCTAssertEqual(kind(new.outcome), "leftoversUnchecked")
        XCTAssertTrue(new.words.contains("a token you sent for 64 sats"), new.words)
        end(new)
    }

    func testT3_afterLeavingANoRouteLaunchOpensBesideAnotherMintsLiveToken() throws {
        let t0 = Date()
        let m = Mint()
        wire(m, now: t0)
        m.silent = ["a.test"]
        try oldStore(history + [
            ("foxy.cashu.outtoken", "{\"token\":\"\(Self.token("ta", mint: "https://a.test"))\",\"sats\":8,\"hash\":\"h1\"}"),
            ("foxy.txmeta", "{\"h2\":{\"token\":\"\(Self.token("tb", amount: 2048))\",\"sats\":2048}}"),
        ])
        end(launch(now: t0))
        let d1 = launch(now: t0.addingTimeInterval(StoreLaunch.Answers.day + 60))
        XCTAssertEqual(d1.launch.stopButton, StoreLaunch.leaveButton)
        leave(d1)
        end(d1)
        end(launch(now: t0.addingTimeInterval(StoreLaunch.Answers.day + 120)))
        XCTAssertTrue((fileRows()["foxy.store.bringin"] ?? "").contains("h2"))
        StoreLaunch.leftoverReady = { false }
        StoreLaunch.leftoverRouteWait = 30
        for d in [2.0, 30.0] {
            let t = Date()
            let r = launch(now: t0.addingTimeInterval(d * StoreLaunch.Answers.day))
            XCTAssertEqual(kind(r.outcome), "load")
            XCTAssertLessThan(Date().timeIntervalSince(t), 5)
            end(r)
        }
    }

    // MARK: Fourth review, U1. What a file was given is kept in that file: a new file is given it again

    private func startEmpty(_ r: Run) {
        let started = expectation(description: "start empty")
        r.launch.startEmpty { ok in XCTAssertTrue(ok); started.fulfill() }
        wait(for: [started], timeout: 10)
        drainOpens()
    }

    func testU1_aNewFileIsGivenAgainWhatTheFileSetAsideWasGiven() throws {
        for road in ["damaged", "changed words", "paid invoice"] {
            try? FileManager.default.removeItem(at: webKit)
            try? FileManager.default.removeItem(at: folder)
            defaults.removePersistentDomain(forName: suite)
            seedSays = "same"
            let t0 = Date()
            let m = Mint()
            wire(m, now: t0)
            StoreLaunch.leftoverExtraAnswerWait = 0.5
            m.silent = ["slow.test"]
            let live: (String, String)
            if road == "paid invoice" {
                m.quotes["qp"] = ["quote": "qp", "state": "PAID", "amount": 2048]
                live = ("foxy.cashu.quotes", "[{\"quote\":\"qp\",\"mint\":\"https://m.test\",\"amount\":2048,\"expiry\":\(Int(t0.timeIntervalSince1970) - 3600)}]")
            } else {
                live = ("foxy.cashu.outtoken", "{\"token\":\"\(Self.token("u1", amount: 2048))\",\"sats\":2048,\"hash\":\"h1\"}")
            }
            // an owed invoice at a silent mint keeps the stores unnamed, so the check runs at every launch
            try oldStore(history + [live, ("foxy.cashu.quotes.old", "[{\"quote\":\"qx\",\"mint\":\"https://slow.test\",\"amount\":10,\"expiry\":\(Int(t0.timeIntervalSince1970) - 86400)}]")])
            let first = launch(now: t0)
            XCTAssertEqual(kind(first.outcome), "load", road)
            end(first)
            let key = road == "paid invoice" ? "qp" : "outtoken"
            XCTAssertTrue((fileRows()["foxy.store.bringin"] ?? "").contains(key), road)
            let stop: Run
            if road == "changed words" {
                seedSays = "different"
                stop = launch(now: t0.addingTimeInterval(3600))
                XCTAssertEqual(kind(stop.outcome), "seedChanged", road)
            } else {
                try damageFile()
                stop = launch(now: t0.addingTimeInterval(3600))
                XCTAssertEqual(kind(stop.outcome), "damaged", road)
            }
            startEmpty(stop)
            seedSays = "same"
            m.asked = []
            let again = launch(now: t0.addingTimeInterval(3700))
            XCTAssertEqual(kind(again.outcome), "load", "\(road): \(again.lines)")
            end(again)
            XCTAssertTrue(m.asked.contains(road == "paid invoice" ? "/v1/mint/quote/bolt11/qp" : "/v1/checkstate"), "\(road): asked again for the new file")
            XCTAssertTrue((fileRows()["foxy.store.bringin"] ?? "").contains(key), "\(road): the new file is given it")
        }
        StoreLaunch.leftoverExtraAnswerWait = 15
    }

    // MARK: Review R10. A store whose text could not be read exactly: its lock keys are money, as everything in it is

    func testR10_aRepairedStoresLockKeysStopTheLaunch() throws {
        // a lone surrogate at the end of the store's log, which no text carries exactly
        try oldStore(history + [("foxy.req.lockkeys", "{\"old\":{\"key\":\"\(String(repeating: "1", count: 64))\",\"at\":1}}")], name: "REP", lone: "foxy.cashu.log")
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "oldStore", "\(r.lines)")
        end(r)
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

    // MARK: STR-C4 (red team 2026-11-22). A card's own rows come into the file, and once more into a file Build 27 made

    /// Build 26's rows for a card this phone set up (`cardRemember`, `cardLoadedNote`, `cardSeenNote`): no piece among them
    /// (the pieces are named by nonce and C, never a secret), so neither money nor, before, carried.
    private static let cardKey = "02" + String(repeating: "c", count: 64)
    private static let nonce1 = String(repeating: "1", count: 64), nonce2 = String(repeating: "2", count: 64)
    private static let cards = "{\"\(cardKey)\":{\"refundKey\":\"02\(String(repeating: "e", count: 64))\",\"refundIndex\":3,\"unit\":\"sat\",\"seen\":1787000000000,"
        + "\"pieces\":{\"\(nonce1)\":{\"keyset\":\"00ab\",\"amount\":8,\"C\":\"02aa\",\"date\":1787000000,\"k\":\"02ab\",\"rk\":\"02ac\"}}}}"
    private static let loaded = "{\"\(cardKey)\":{\"at\":1787000000000,\"order\":[\"\(nonce1)\"],\"pieces\":{\"\(nonce1)\":{\"keyset\":\"00ab\",\"amount\":8,\"C\":\"02aa\",\"date\":1787000000}}}}"
    private static let seen = "{\"\(cardKey)\":{\"at\":1787000000000,\"src\":\"phone\",\"usd\":0,\"sat\":8,\"unit\":\"sat\",\"units\":[\"sat\"],\"design\":\"001\",\"blocked\":false,\"locked\":false,\"date\":1787000000,\"v\":\"2.3\"}}"
    private var cardRows: [(String, String)] { [("foxy.flashcard.cards", Self.cards), ("foxy.flashcard.loaded", Self.loaded), ("foxy.flashcard.seen", Self.seen)] }
    private static let lockRow = "{\"old\":{\"key\":\"\(String(repeating: "1", count: 64))\",\"at\":1}}"

    private func meta(_ name: String) -> String? {
        drainOpens()
        guard case .good(let s) = NativeStore.open(folder: folder) else { return nil }
        defer { s.close() }
        return s.meta(name)
    }

    private func round(_ record: String?) -> [String] {
        guard let record, let o = Leftovers.json(record) as? [String: Any], let rounds = o["rounds"] as? [[String: Any]] else { return [] }
        return rounds.flatMap { (($0["items"] as? [[String]]) ?? []).map { $0[0] } }
    }

    func testC4_aCardsOwnRowsAreNotMoneyAndAreCarried() {
        let now = Date()
        for (k, v) in cardRows {
            XCTAssertFalse(WebStore.moneyLike(name: k, value: v, now: now), k)
            XCTAssertTrue(Leftovers.carried.contains(k), k)
            XCTAssertTrue(Leftovers.kept(name: k, value: v, now: now), k)
        }
        // the carry's mark, by version: Build 27's (the print alone) owes the rows carried since, and only those
        XCTAssertEqual(Leftovers.carriedOwed(mark: nil, print: "ab"), Leftovers.carried)
        XCTAssertEqual(Leftovers.carriedOwed(mark: "ab", print: "ab"), Leftovers.carriedSince2.union(Leftovers.carriedSince3).union(Leftovers.carriedCid))
        XCTAssertTrue(Leftovers.carriedOwed(mark: "ab", print: "ab").isSuperset(of: ["foxy.cid.shown", "foxy.cid.ids", "foxy.cid.any"]),
                      "a version 1 mark from before the Ecash ID's rows were carried is owed them (F2)")
        XCTAssertEqual(Leftovers.carriedOwed(mark: "2:ab", print: "ab"), Leftovers.carriedSince3, "build 2.1's mark owes build 3's rows alone")
        // build 3's rows, both halves (b30/money's two and lows-a's five): a version-2 mark is owed all seven
        XCTAssertEqual(Leftovers.carriedOwed(mark: "2:ab", print: "ab"), ["foxy.cashu.onchain.out", "foxy.flashcard.swaps", "foxy.shops",
                                                                         "foxy.shop.runs", "foxy.till.issued", "foxy.till.tips.jobs",
                                                                         "foxy.till.tips.carry"])
        XCTAssertEqual(Leftovers.carriedOwed(mark: Leftovers.carriedMark("ab"), print: "ab"), [])
        XCTAssertEqual(Leftovers.carriedOwed(mark: Leftovers.carriedMark("cd"), print: "ab"), Leftovers.carried, "other stores")
        XCTAssertEqual(Leftovers.carriedOwed(mark: nil, print: ""), [])
        XCTAssertTrue(Leftovers.carriedSince2.isSubset(of: Leftovers.carried))
        XCTAssertFalse(Leftovers.carriedSince2.contains("foxy.req.lockkeys"), "nothing Build 27 carried is carried twice")
        XCTAssertTrue(Leftovers.carriedSince2.isDisjoint(with: WebStore.alwaysMoney), "and no money key")
        XCTAssertTrue(Leftovers.carriedSince3.isSubset(of: Leftovers.carried) && Leftovers.carriedSince3.isDisjoint(with: Leftovers.carriedSince2))
        XCTAssertTrue(Leftovers.carriedSince3.isDisjoint(with: WebStore.alwaysMoney), "judged entry by entry, never always money")
        // the decision: a file that is the wallet, its leftovers asked already, is checked again only for what is owed
        var f = StoreStages.Found(file: .good)
        f.reached = 3; f.hint = 3; f.seedTag = "same"; f.old = "leftovers"; f.leftoversLight = true; f.leftoversDone = true
        XCTAssertEqual(StoreStages.decide(f), StoreStages.Plan(open: "go"))
        f.carriedOwed = true
        XCTAssertEqual(StoreStages.decide(f), StoreStages.Plan(open: "go", check: true))
    }

    /// An emptied card owner's first launch: the new file is given the card's rows, and the carry's version-2 mark.
    func testC4_aNewFileIsGivenTheCardsRows() throws {
        let now = Date()
        wire(Mint(), now: now)
        try oldStore(history + cardRows)
        let r = launch(now: now)
        end(r)
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        XCTAssertEqual(r.old.kind, "leftovers")
        let rec = fileRows()["foxy.store.bringin"]
        XCTAssertEqual(Set(round(rec)), ["foxy.flashcard.cards", "foxy.flashcard.loaded", "foxy.flashcard.seen"], rec ?? "no record")
        XCTAssertTrue(rec?.contains(Self.nonce1) ?? false)
        let print = try XCTUnwrap(meta(Leftovers.metaKey))
        XCTAssertEqual(meta(Leftovers.carriedMetaKey), Leftovers.carriedMark(print))
        // the next launch brings nothing again
        if case .good(let s) = NativeStore.open(folder: folder) { try s.put([NativeStore.Change(key: "foxy.store.bringin", value: nil)]); s.close() }
        end(launch(now: now))
        XCTAssertNil(fileRows()["foxy.store.bringin"])
    }

    /// A phone that went from Build 26 to Build 27: its file was given the carried rows of the time (a lock key) and the
    /// mark Build 27 wrote (the stores' print alone), and none of the card's rows. Build 28 gives it those, once, with
    /// nothing asked of any mint, the lock key not again, and the file's own rows and money left as they are.
    func testC4_aFileBuild27MadeIsGivenTheCardsRowsOnceMore() throws {
        let now = Date()
        let m = Mint()
        wire(m, now: now)
        let sent = Self.token("s27")
        try oldStore(history + cardRows + [("foxy.req.lockkeys", Self.lockRow), ("foxy.cashu.outtoken", "{\"token\":\"\(sent)\",\"sats\":8}")])
        m.tokenState = "SPENT"
        let first = launch(now: now)
        end(first)
        XCTAssertEqual(kind(first.outcome), "load", "\(first.lines)")
        let print = try XCTUnwrap(meta(Leftovers.metaKey))
        // as Build 27 left it: the round brought in (the lock key only), its own pile since, and the mark of version 1
        let pile = "[{\"amount\":8,\"secret\":\"mine\",\"C\":\"02aa\",\"id\":\"00ab\"}]"
        if case .good(let s) = NativeStore.open(folder: folder) {
            try s.put([NativeStore.Change(key: "foxy.store.bringin", value: nil), NativeStore.Change(key: "foxy.req.lockkeys", value: Self.lockRow as NSString),
                       NativeStore.Change(key: "foxy.cashu.proofs.https://m.test", value: pile as NSString)], meta: [Leftovers.carriedMetaKey: print])
            s.close()
        }
        let asked = m.asked.count
        let r = launch(now: now)
        end(r)
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        XCTAssertEqual(m.asked.count, asked, "no mint asked again")
        let rows = fileRows()
        XCTAssertEqual(Set(round(rows["foxy.store.bringin"])), ["foxy.flashcard.cards", "foxy.flashcard.loaded", "foxy.flashcard.seen"],
                       "the card's rows alone, never the lock key again: \(rows["foxy.store.bringin"] ?? "none")")
        XCTAssertEqual(rows["foxy.cashu.proofs.https://m.test"], pile, "the file's own money as it was")
        XCTAssertEqual(rows["foxy.req.lockkeys"], Self.lockRow)
        XCTAssertEqual(rows["<meta leftovers>"], print)
        XCTAssertEqual(meta(Leftovers.carriedMetaKey), Leftovers.carriedMark(print))
        XCTAssertTrue(r.lines.contains { $0.contains("carried since an older carry") }, "\(r.lines)")
        // once: brought in, and the next launch gives nothing
        if case .good(let s) = NativeStore.open(folder: folder) { try s.put([NativeStore.Change(key: "foxy.store.bringin", value: nil)]); s.close() }
        let again = launch(now: now)
        end(again)
        XCTAssertEqual(kind(again.outcome), "load")
        XCTAssertNil(fileRows()["foxy.store.bringin"])
        XCTAssertEqual(m.asked.count, asked)
    }

    /// Red team 2026-11-23 F2: a file whose mark is version 1, written by a local build from before the Ecash ID's rows were
    /// carried, is given `foxy.cid.shown` from the old store at the next launch, and once.
    func testF2_aVersion1MarkIsGivenTheEcashIDsRows() throws {
        let now = Date()
        wire(Mint(), now: now)
        let shown = "1763000000000"
        try oldStore(history + [("foxy.req.lockkeys", Self.lockRow), ("foxy.cid.shown", shown)])
        end(launch(now: now))
        let print = try XCTUnwrap(meta(Leftovers.metaKey))
        // as that build left it: the lock key brought in, not the ID's row, and the mark of version 1
        if case .good(let s) = NativeStore.open(folder: folder) {
            try s.put([NativeStore.Change(key: "foxy.store.bringin", value: nil), NativeStore.Change(key: "foxy.req.lockkeys", value: Self.lockRow as NSString),
                       NativeStore.Change(key: "foxy.cid.shown", value: nil)], meta: [Leftovers.carriedMetaKey: print])
            s.close()
        }
        let r = launch(now: now)
        end(r)
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        let rec = fileRows()["foxy.store.bringin"]
        XCTAssertEqual(Set(round(rec)), ["foxy.cid.shown"], "the ID's row alone, never the lock key again: \(rec ?? "none")")
        XCTAssertTrue(rec?.contains(shown) ?? false)
        XCTAssertEqual(meta(Leftovers.carriedMetaKey), Leftovers.carriedMark(print))
        // once
        if case .good(let s) = NativeStore.open(folder: folder) { try s.put([NativeStore.Change(key: "foxy.store.bringin", value: nil)]); s.close() }
        end(launch(now: now))
        XCTAssertNil(fileRows()["foxy.store.bringin"])
    }

    /// A Build 27 file over an old store of history and the card's rows (no leftovers then, so no meta at all): given them
    /// at the next launch. And a Build 27 file whose stores hold none of the rows carried since: nothing happens.
    func testC4_aFileBuild27MadeOverHistoryIsGivenTheCardsRowsAndOneWithNoneIsLeft() throws {
        let now = Date()
        wire(Mint(), now: now)
        try oldStore(history)
        end(launch(now: now))
        XCTAssertNil(meta(Leftovers.carriedMetaKey))
        try oldStore(history + cardRows)
        let r = launch(now: now)
        end(r)
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        XCTAssertEqual(Set(round(fileRows()["foxy.store.bringin"])), ["foxy.flashcard.cards", "foxy.flashcard.loaded", "foxy.flashcard.seen"])

        drainOpens()
        try? FileManager.default.removeItem(at: folder)
        try oldStore(history + [("foxy.req.lockkeys", Self.lockRow)])
        end(launch(now: now))
        let print = try XCTUnwrap(meta(Leftovers.metaKey))
        if case .good(let s) = NativeStore.open(folder: folder) {
            try s.put([NativeStore.Change(key: "foxy.store.bringin", value: nil)], meta: [Leftovers.carriedMetaKey: print])
            s.close()
        }
        let quiet = launch(now: now)
        end(quiet)
        XCTAssertEqual(kind(quiet.outcome), "load")
        XCTAssertNil(fileRows()["foxy.store.bringin"], "nothing owed: nothing written")
        XCTAssertEqual(meta(Leftovers.carriedMetaKey), print, "and the mark is left as it is")
    }

    // MARK: BKP-H3 (red team 2026-11-22). The pieces set aside, dollars too, come into the file, and once more into Build 27's

    func testBKPH3_theSetAsidePiecesAreCarriedNeverMoney() throws {
        let now = Date()
        let k = "foxy.cashu.quarantine"
        let q = "[{\"mint\":\"https://m.test\",\"unit\":\"usd\",\"proof\":{\"amount\":25,\"id\":\"00cd\",\"secret\":\"s2\",\"C\":\"02bb\"}}]"
        XCTAssertFalse(WebStore.moneyLike(name: k, value: q, now: now), "never money: the mint called every piece spent")
        XCTAssertTrue(Leftovers.carriedSince2.contains(k))
        XCTAssertTrue(Leftovers.kept(name: k, value: q, now: now))
        wire(Mint(), now: now)
        // a new file
        try oldStore(history + [(k, q)])
        let r = launch(now: now)
        end(r)
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        XCTAssertEqual(round(fileRows()["foxy.store.bringin"]), [k])
        // a file Build 27 made over the same store (the mark of version 1, the set-aside pieces never given)
        let print = try XCTUnwrap(meta(Leftovers.metaKey))
        if case .good(let s) = NativeStore.open(folder: folder) {
            try s.put([NativeStore.Change(key: "foxy.store.bringin", value: nil)], meta: [Leftovers.carriedMetaKey: print])
            s.close()
        }
        let again = launch(now: now)
        end(again)
        XCTAssertEqual(kind(again.outcome), "load", "\(again.lines)")
        XCTAssertEqual(round(fileRows()["foxy.store.bringin"]), [k], "given once more")
        XCTAssertEqual(meta(Leftovers.carriedMetaKey), Leftovers.carriedMark(print))
    }

    // MARK: STR-H12, POS-H13 (red team 2026-11-22). A shop's and a till's rows that hold no piece come into the file, and
    // once more into a file a version-2 carry made

    func testSTRH12_shopAndTillRowsAreCarriedNeverMoney() throws {
        let now = Date()
        let rows: [(String, String)] = [
            ("foxy.shops", #"[{"id":"shop1","name":"A shop","ids":["x"]}]"#),
            ("foxy.shop.runs", #"{"shop1":{"pend":{"o1":{"s":"m","o":[1],"g":"a|b"}},"owed":{"x":5}}}"#),
            ("foxy.till.issued", #"[{"k":"02aa","n":"bb","pass":"p1","exp":1,"at":1,"amount":5,"unit":"sat","tip":0}]"#),
            ("foxy.till.tips.jobs", #"[{"id":"tip1","cid":"02cc","unit":"sat","amount":50,"state":"due"}]"#),
            ("foxy.till.tips.carry", #"{"02cc|sat|https://m.test":7}"#),
        ]
        for (k, v) in rows {
            XCTAssertFalse(WebStore.moneyLike(name: k, value: v, now: now), k)
            XCTAssertTrue(Leftovers.carriedSince3.contains(k), k)
            XCTAssertTrue(Leftovers.kept(name: k, value: v, now: now), k)
        }
        XCTAssertTrue(Leftovers.carriedSince3.isDisjoint(with: WebStore.alwaysMoney), "no money key")
        XCTAssertTrue(Leftovers.carriedSince3.isDisjoint(with: Leftovers.carriedSince2))
        wire(Mint(), now: now)
        try oldStore(history + rows)
        let r = launch(now: now)
        end(r)
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        XCTAssertEqual(Set(round(fileRows()["foxy.store.bringin"])), Set(rows.map { $0.0 }))
        // a file a version-2 carry made over the same store: given these rows once more, alone
        let print = try XCTUnwrap(meta(Leftovers.metaKey))
        if case .good(let s) = NativeStore.open(folder: folder) {
            try s.put([NativeStore.Change(key: "foxy.store.bringin", value: nil)], meta: [Leftovers.carriedMetaKey: "2:" + print])
            s.close()
        }
        let again = launch(now: now)
        end(again)
        XCTAssertEqual(kind(again.outcome), "load", "\(again.lines)")
        XCTAssertEqual(Set(round(fileRows()["foxy.store.bringin"])), Set(rows.map { $0.0 }), "given once more")
        XCTAssertEqual(meta(Leftovers.carriedMetaKey), Leftovers.carriedMark(print))
    }

    // MARK: Build 3. A PAID payout still naming its change's outputs, and a card's swap row with its own change, are carried

    private let build3Rows: [(String, String)] = [
        ("foxy.cashu.onchain.out", "[{\"quote\":\"oq1\",\"state\":\"PAID\",\"proofs\":[],\"outputs\":[{\"amount\":0,\"id\":\"00ab\",\"B_\":\"02bb\"}],\"sats\":5000,\"at\":1}]"),
        ("foxy.flashcard.swaps", "[{\"id\":\"sw1\",\"keyset\":\"00ab\",\"counter\":4,\"amounts\":[8],\"digest\":\"ff\",\"at\":1,\"unit\":\"sat\",\"change\":{\"card\":\"02cc\",\"forHash\":\"h1\",\"date\":1787000000,\"mint\":\"https://m.test\",\"outs\":[{\"amount\":2,\"B_\":\"02cd\"}]}}]"),
    ]

    /// They stopped the launch ("your money is in the previous version"), the card's row for 35 days and more. Now the launch
    /// goes on and the new file is given both, with the carry's version-3 mark; a file build 2.1 made (version 2's mark) is
    /// given them once more, alone, with no mint asked.
    func testBuild3_aPaidPayoutsOutputsAndACardsOwnChangeAreCarriedNotAStop() throws {
        let now = Date()
        let m = Mint()
        wire(m, now: now)
        try oldStore(history + build3Rows)
        let r = launch(now: now)
        end(r)
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        XCTAssertEqual(r.old.kind, "leftovers")
        XCTAssertEqual(Set(round(fileRows()["foxy.store.bringin"])), ["foxy.cashu.onchain.out", "foxy.flashcard.swaps"])
        let print = try XCTUnwrap(meta(Leftovers.metaKey))
        XCTAssertEqual(meta(Leftovers.carriedMetaKey), Leftovers.carriedMark(print))
        XCTAssertTrue(Leftovers.carriedMark(print).hasPrefix("3:"))
        // a file build 2.1 made over the same stores: the mark of version 2, and none of these rows
        if case .good(let s) = NativeStore.open(folder: folder) {
            try s.put([NativeStore.Change(key: "foxy.store.bringin", value: nil)], meta: [Leftovers.carriedMetaKey: "2:" + print])
            s.close()
        }
        let asked = m.asked.count
        let again = launch(now: now)
        end(again)
        XCTAssertEqual(kind(again.outcome), "load", "\(again.lines)")
        XCTAssertEqual(Set(round(fileRows()["foxy.store.bringin"])), ["foxy.cashu.onchain.out", "foxy.flashcard.swaps"], "given once more")
        XCTAssertEqual(m.asked.count, asked, "no mint asked")
        XCTAssertEqual(meta(Leftovers.carriedMetaKey), Leftovers.carriedMark(print))
        // and once: the next launch gives nothing
        if case .good(let s) = NativeStore.open(folder: folder) { try s.put([NativeStore.Change(key: "foxy.store.bringin", value: nil)]); s.close() }
        end(launch(now: now))
        XCTAssertNil(fileRows()["foxy.store.bringin"])
    }

    /// A card's swap row whose signature is still awaited stays money: the launch stops, as before.
    func testBuild3_aCardSwapRowAwaitingASignatureStillStops() throws {
        let now = Date()
        wire(Mint(), now: now)
        try oldStore(history + [("foxy.flashcard.swaps", "[{\"id\":\"sw1\",\"counter\":4,\"asked\":{\"card\":\"02cc\"},\"change\":{\"card\":\"02cc\"}}]")])
        let r = launch(now: now)
        end(r)
        XCTAssertEqual(r.old.kind, "money")
        XCTAssertNotEqual(kind(r.outcome), "load", "\(r.lines)")
    }
}
