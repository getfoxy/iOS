import XCTest
import WebKit
import SQLite3
#if canImport(FoxyWebStore)
@testable import FoxyWebStore
#else
@testable import Foxy
#endif

/// The native store's launch as the app runs it (StoreLaunch): a real web view on
/// the check page, a temporary website data store standing in for WebKit's store,
/// and the file in a temporary folder. Never Foxy's own store: every test makes its
/// folder and removes it.
///
/// What it does not prove: the two "processes" here are two launches in one app
/// process sharing one WebKit storage process, so what the second reads may never
/// have left the first's memory. The rule that a hand-over is confirmed only by a
/// new process is held by the vectors (`newProcess`) and the stand-in's late flush.
final class StoreLaunchTests: XCTestCase {

    private var temp: URL!
    private var temps: [URL] = []
    private var defaults: UserDefaults!
    private var suite = ""

    override func setUpWithError() throws {
        temp = FileManager.default.temporaryDirectory.appendingPathComponent("storelaunch-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
        suite = "storelaunch-" + UUID().uuidString
        defaults = UserDefaults(suiteName: suite)
        // the phone's seed, as the keychain's note vouches for it: a file is tagged with it at its making, and a
        // hand-over is confirmed only on a file with a tag so vouched for (B12 in the fix notes)
        StoreSeedLink.known = { Self.phoneSeed }
    }

    private static let phoneSeed = "5eed5eed5eed5eed"

    override func tearDownWithError() throws {
        StoreLaunch.openQueue.sync {}            // every close of this test's launches done before its folder goes
        try? FileManager.default.removeItem(at: temp)
        for t in temps { try? FileManager.default.removeItem(at: t) }      // the other phones' folders this test made
        temps = []
        UserDefaults().removePersistentDomain(forName: suite)
        StoreSeedLink.against = { _ in "none" }
        StoreSeedLink.known = { nil }
        StoreSeedLink.truthTag = nil
    }

    private final class Waiter: NSObject, WKNavigationDelegate {
        var finished: (() -> Void)?
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finished?() }
    }

    private func webView() -> (WKWebView, Waiter, WebSchemeHandler) {
        let handler = WebSchemeHandler(root: { [temp] in temp })
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.setURLSchemeHandler(handler, forURLScheme: WebStore.scheme)
        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 100, height: 100), configuration: config)
        let waiter = Waiter()
        view.navigationDelegate = waiter
        return (view, waiter, handler)
    }

    private func loadCheck(_ view: WKWebView, _ waiter: Waiter) {
        let done = expectation(description: "check page")
        waiter.finished = { waiter.finished = nil; done.fulfill() }
        view.load(URLRequest(url: WebStore.checkURL))
        wait(for: [done], timeout: 20)
    }

    @discardableResult
    private func js(_ view: WKWebView, _ body: String, _ args: [String: Any] = [:]) -> Any? {
        let done = expectation(description: "script")
        var out: Any?
        view.callAsyncJavaScript(body, arguments: args, in: nil, in: .page) { result in
            if case .success(let v) = result { out = v }
            done.fulfill()
        }
        wait(for: [done], timeout: 20)
        return out
    }

    private var folder: URL { temp.appendingPathComponent("FoxyStore", isDirectory: true) }

    /// One launch, L1 to L7, after the WebKit check (which these tests do not repeat: WebStoreTests has it).
    @discardableResult
    private func launch(_ view: WKWebView, _ handler: WebSchemeHandler, build: Int = 1, newProcess: Bool = true,
                        unlocked: @escaping () -> Bool = { true },
                        between: ((StoreLaunch) -> Void)? = nil) -> (StoreLaunch, StoreLaunch.Outcome, [String]) {
        let l = StoreLaunch(folder: folder, defaults: defaults)
        l.build = build
        l.newProcess = newProcess
        l.unlocked = unlocked
        var lines: [String] = []
        l.log = { lines.append($0) }
        let opened = expectation(description: "opened")
        l.begin()
        l.whenOpened { opened.fulfill() }
        wait(for: [opened], timeout: 20)
        between?(l)
        var outcome: StoreLaunch.Outcome?
        let done = expectation(description: "decided")
        l.afterCheck(in: view) { outcome = $0; done.fulfill() }
        wait(for: [done], timeout: 30)
        if case .load? = outcome { l.preparePage(webView: view, server: handler) }
        drain(l)
        return (l, outcome ?? .wait, lines)
    }

    /// Waits for every item put on the writer's queue so far.
    private func drain(_ l: StoreLaunch) {
        guard let w = l.writer else { return }
        let done = expectation(description: "queue")
        w.onQueue { _ in DispatchQueue.main.async { done.fulfill() } }
        wait(for: [done], timeout: 30)
    }

    private func oldStore(_ view: WKWebView) -> [String: String] {
        let got = js(view, "var o = {}; for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); o[k] = localStorage.getItem(k); } return o;")
        return got as? [String: String] ?? [:]
    }

    private func fileRows(_ l: StoreLaunch) -> [String: String] {
        guard let w = l.writer else { return [:] }
        var rows: [String: String] = [:]
        w.queue.sync {
            for r in (try? l.store?.readAll()) ?? [] { rows[r.key as String] = r.value as String }
        }
        return rows
    }

    private func said(_ l: StoreLaunch) -> String? {
        guard let w = l.writer else { return nil }
        var last: String?
        w.queue.sync { last = l.store?.reports().last }
        guard let line = last, let d = line.data(using: .utf8), let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { return nil }
        return o["said"] as? String
    }

    private let wallet: [String: String] = [
        "foxy.schema": "2",
        "foxy.cashu.proofs.https://m.test": "[{\"amount\":8,\"secret\":\"s\",\"C\":\"02aa\",\"id\":\"00aa\"}]",
        "foxy.cashu.log": "[{\"dir\":\"in\",\"sats\":8}]",
        "foxy.store.reserve": String(repeating: "r", count: 1000),
    ]

    private func seedOld(_ view: WKWebView, _ items: [String: String]) {
        js(view, "for (var k in items) localStorage.setItem(k, items[k]); return true;", ["items": items])
    }

    func testAStageOneLaunchOverBuild26CopiesTheOldStoreAndThenFindsTheStoresAgree() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        seedOld(view, wallet)
        let (first, outcome, _) = launch(view, handler)
        guard case .load = outcome else { return XCTFail("the launch did not go on to the page") }
        XCTAssertEqual(first.mode, 1)
        XCTAssertNotNil(first.link, "mode 1 copies: the page is given a store")
        XCTAssertEqual(fileRows(first), wallet, "the file is the old store, key for key")
        XCTAssertEqual(said(first), "first copy made")
        XCTAssertEqual(oldStore(view), wallet, "and the old store is untouched: it is the truth")
        XCTAssertTrue(handler.storeScriptArmed, ".store.js is armed for the page's load")
        XCTAssertTrue(view.configuration.userContentController.userScripts.contains { $0.source.contains("__foxyStoreMode") })
        first.abandon()

        let (second, _, _) = launch(view, handler)
        XCTAssertEqual(said(second), "stores agree")
        XCTAssertEqual(second.store?.reached, 1)
        second.abandon()
    }

    func testAWriteTheFileMissedIsReportedAndCorrectedFromTheOldStore() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        seedOld(view, wallet)
        launch(view, handler).0.abandon()
        // Build 26 put back for a while: the old store moves on, the file does not
        seedOld(view, ["foxy.cashu.log": "[{\"dir\":\"in\",\"sats\":8},{\"dir\":\"in\",\"sats\":100}]", "foxy.extra": "1"])
        let (l, _, _) = launch(view, handler)
        XCTAssertEqual(said(l), "2 keys differed after a stop mid-write")
        XCTAssertEqual(fileRows(l)["foxy.cashu.log"], oldStore(view)["foxy.cashu.log"], "the old store is the truth; the file is corrected")
        XCTAssertEqual(fileRows(l)["foxy.extra"], "1")
        l.abandon()
    }

    func testAStageOneBuildNeverOffersAndNeverWritesTheOldStore() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        seedOld(view, wallet)
        for _ in 0..<3 { launch(view, handler).0.abandon() }
        XCTAssertNil(oldStore(view)[StoreStages.followKey])
        XCTAssertEqual(oldStore(view)[StoreStages.tombstoneKey], "2", "no tombstone at stage 1: Build 26 put back works fully")
    }

    func testTheHandOverAcrossTwoLaunchesThenModeTwo() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        seedOld(view, wallet)
        launch(view, handler, build: 2).0.abandon()                       // first copy made
        let (offer, _, _) = launch(view, handler, build: 2)                // stores agree: offered
        offer.abandon()
        let old = oldStore(view)
        XCTAssertEqual(old[StoreStages.tombstoneKey], StoreStages.tombstone)
        XCTAssertEqual(old[StoreStages.schemaKeptKey], "2")
        XCTAssertEqual(old[StoreStages.followKey], StoreStages.live)
        XCTAssertNil(old[StoreStages.reserveKey], "the reserve moved with the tombstone")
        XCTAssertEqual(old[StoreStages.reserveKeptKey], wallet["foxy.store.reserve"])
        // a reload of the page alone confirms nothing
        let (reload, _, _) = launch(view, handler, build: 2, newProcess: false)
        XCTAssertEqual(reload.mode, 1)
        reload.abandon()
        let (confirm, _, _) = launch(view, handler, build: 2)
        XCTAssertEqual(confirm.mode, 2, "confirmed at a new process's launch: this launch is the first in mode 2")
        XCTAssertEqual(confirm.store?.reached, 2)
        XCTAssertEqual(confirm.link?.gate.mode, .two)
        confirm.abandon()
        XCTAssertEqual(NativeStore.readHint(folder: folder), 2, "the hint is written with reached 2")
        // a stage-1 build after it runs the phone's mode: a phone never moves back
        let (later, _, _) = launch(view, handler, build: 1)
        XCTAssertEqual(later.mode, 2)
        later.abandon()
    }

    func testALockBetweenTheGateAndTheOpenIsUnreadableNeverBad() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        seedOld(view, wallet)
        launch(view, handler).0.abandon()
        let (l, outcome, _) = launch(view, handler, unlocked: { false })
        guard case .wait = outcome else { return XCTFail("a locked read decided something") }
        XCTAssertNil(l.link)
        XCTAssertTrue(NativeStore.setAsideFiles(folder: folder).isEmpty, "nothing set aside")
        XCTAssertEqual(defaults.integer(forKey: StoreLaunch.streakKey), 1)
        // the next launch, unlocked, reads it and the streak goes
        let (again, _, _) = launch(view, handler)
        XCTAssertEqual(said(again), "stores agree")
        XCTAssertEqual(defaults.integer(forKey: StoreLaunch.streakKey), 0)
        again.abandon()
    }

    func testAFileThatCannotBeReadTwiceRunsTheSessionAsBuild26WithoutIt() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        seedOld(view, wallet)
        launch(view, handler).0.abandon()
        _ = launch(view, handler, unlocked: { false })
        // unlocked before and after, and still unreadable: here the phone says locked during the read only
        var calls = 0
        let (l, outcome, lines) = launch(view, handler, unlocked: { calls += 1; return calls != 2 })
        guard case .load = outcome else { return XCTFail("stage 1 must not stop a wallet Build 26 would run: \(lines)") }
        XCTAssertNil(l.link, "no store this session: plain localStorage, no copy")
        XCTAssertNil(l.modeScript, "no mode script: the page object runs as plain localStorage")
        XCTAssertFalse(handler.storeScriptArmed, "and nothing an earlier launch armed is served")
        XCTAssertFalse(view.configuration.userContentController.userScripts.contains { $0.source.hasPrefix(StoreLaunch.modeScriptPrefix) })
        XCTAssertTrue(FileManager.default.fileExists(atPath: NativeStore.file(in: folder).path), "the file is left where it is")
    }

    func testADamagedFileAtStageOneIsSetAsideAndANewOneFilledFromTheOldStore() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        seedOld(view, wallet)
        launch(view, handler).0.abandon()
        StoreLaunch.openQueue.sync {}            // the launch's close has run (it is on the open queue)
        // a flipped byte deep in the file
        let url = NativeStore.file(in: folder)
        var bytes = try Data(contentsOf: url)
        XCTAssertGreaterThan(bytes.count, 3000)
        bytes[100] ^= 0xFF
        try bytes.write(to: url)
        let (l, outcome, lines) = launch(view, handler)
        guard case .load = outcome else { return XCTFail("\(lines)") }
        XCTAssertEqual(NativeStore.setAsideFiles(folder: folder).count >= 1, true, "the damaged file is kept aside, never deleted")
        XCTAssertEqual(fileRows(l), wallet, "a new file, filled from the old store, which is the truth at stage 1")
        l.abandon()
    }

    func testALaunchAbandonedAtEveryStepStartsAgainCleanly() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        seedOld(view, wallet)
        // abandoned after L1 (the file opened, nothing decided)
        let a = StoreLaunch(folder: folder, defaults: defaults)
        let opened = expectation(description: "opened")
        a.begin(); a.whenOpened { opened.fulfill() }
        wait(for: [opened], timeout: 20)
        a.abandon()
        XCTAssertFalse(FileManager.default.fileExists(atPath: NativeStore.file(in: folder).path), "a missing file is made only once a launch has decided")
        // abandoned after L4 was queued, before the page
        let (b, _, _) = launch(view, handler)
        b.abandon()
        let (c, _, _) = launch(view, handler)
        XCTAssertEqual(said(c), "stores agree")
        XCTAssertEqual(fileRows(c), wallet)
        c.abandon()
    }

    func testTheReportNamesNoMintAndNoValue() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        seedOld(view, wallet)
        launch(view, handler).0.abandon()
        seedOld(view, ["foxy.cashu.proofs.https://m.test": "[]"])
        let (l, _, _) = launch(view, handler)
        var rows: [String] = []
        l.writer?.queue.sync { rows = l.store?.reports() ?? [] }
        let all = rows.joined(separator: "\n")
        XCTAssertFalse(all.contains("m.test"), "no mint's host in a report")
        XCTAssertFalse(all.contains("02aa"), "no value in a report")
        l.abandon()
    }

    // MARK: Stages 2 and 3 (fix round 1: each test failed on the code before it)

    private let pile = "foxy.cashu.proofs.https://m.test"
    private func proofs(_ sats: [Int]) -> String {
        "[" + sats.map { "{\"amount\":\($0),\"secret\":\"s\($0)\",\"C\":\"02aa\",\"id\":\"00aa\"}" }.joined(separator: ",") + "]"
    }

    /// The file read by a connection of its own, once every launch's close has run.
    private func fileNow() -> (rows: [String: String], reached: Int, reports: [String], tag: String?, meta: (String) -> String?)? {
        StoreLaunch.openQueue.sync {}
        guard case .good(let s) = NativeStore.open(folder: folder) else { return nil }
        defer { s.close() }
        var rows: [String: String] = [:]
        for r in (try? s.readAll()) ?? [] { rows[r.key as String] = r.value as String }
        var meta: [String: String] = [:]
        for name in ["seedReadOther", "startedEmpty", "fromSpare", StoreLaunch.startedEmptyJobKey] { meta[name] = s.meta(name) }
        return (rows, s.reached, s.reports(), s.seedTag, { meta[$0] })
    }

    /// The file replaced as the launches never leave it (emptied, or another app's), with every launch closed first.
    private func replaceFile(_ make: (URL) throws -> Void) throws {
        StoreLaunch.openQueue.sync {}
        for side in ["", "-wal", "-shm", "-journal"] {
            try? FileManager.default.removeItem(at: folder.appendingPathComponent(NativeStore.fileName + side))
        }
        try make(NativeStore.file(in: folder))
    }

    private func reachStageTwo(_ view: WKWebView, _ handler: WebSchemeHandler) {
        seedOld(view, wallet)
        launch(view, handler, build: 2).0.abandon()            // first copy
        launch(view, handler, build: 2).0.abandon()            // offered
        let (c, _, _) = launch(view, handler, build: 2)        // confirmed
        XCTAssertEqual(c.mode, 2)
        c.abandon()
    }

    private func reachStageThree(_ view: WKWebView, _ handler: WebSchemeHandler) {
        reachStageTwo(view, handler)
        let (a, _, _) = launch(view, handler, build: 3)        // reached 3, the old store cleared
        XCTAssertEqual(a.mode, 3)
        a.abandon()
        launch(view, handler, build: 3).0.abandon()            // seen cleared
    }

    private func failTheExportOnce(_ view: WKWebView) {
        js(view, "var real = Storage.prototype.key; Storage.prototype.key = function (i) { Storage.prototype.key = real; throw new Error('the old store did not answer'); }; return true;")
    }

    private func isLoad(_ o: StoreLaunch.Outcome) -> Bool { if case .load = o { return true }; return false }
    private func isWait(_ o: StoreLaunch.Outcome) -> Bool { if case .wait = o { return true }; return false }
    private func stopWords(_ o: StoreLaunch.Outcome) -> String? { if case .stop(let w) = o { return w }; return nil }

    /// B1. At stage 2 or 3 the old store is a spare or a tombstone: a launch whose export of it fails must not start
    /// the page without the file (it took money into a store nobody reads, or the next launch's clearing deleted it).
    /// It waits, with a report row, and after three in a row says so. At stage 1 the old store is the truth and the
    /// launch runs as Build 26, with the file closed (m21).
    func testAnOldStoreThatCannotBeReadNeverStartsThePageWithoutTheFile() throws {
        for stage in [2, 3] {
            setUpForAnotherPhone()
            let (view, waiter, handler) = webView()
            loadCheck(view, waiter)
            if stage == 2 { reachStageTwo(view, handler) } else { reachStageThree(view, handler) }
            failTheExportOnce(view)
            let (l, outcome, lines) = launch(view, handler, build: stage)
            XCTAssertTrue(isWait(outcome), "stage \(stage): the page was started with no store: \(lines)")
            XCTAssertNil(l.link)
            XCTAssertTrue(fileNow()?.reports.last?.contains("the page was not started") == true, "stage \(stage): no report row")
            let (n, again, _) = launch(view, handler, build: stage)
            XCTAssertTrue(isLoad(again))
            XCTAssertEqual(n.mode, stage, "the next launch runs on the file")
            n.abandon()
            for i in 1...3 {
                failTheExportOnce(view)
                let (k, o, _) = launch(view, handler, build: stage)
                if i < 3 { XCTAssertTrue(isWait(o)) } else { XCTAssertEqual(stopWords(o), StoreLaunch.stopWords("cannotOpen"), "three in a row: the message") }
                XCTAssertNil(k.link)
            }
        }
        // stage 1: Build 26, no copy, and the file closed for the session
        setUpForAnotherPhone()
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        seedOld(view, wallet)
        launch(view, handler).0.abandon()
        failTheExportOnce(view)
        let (l, outcome, _) = launch(view, handler)
        XCTAssertTrue(isLoad(outcome))
        XCTAssertNil(l.link)
        XCTAssertNotNil(fileNow(), "the file was left open (locked) for a session that runs without it")
    }

    /// Each phone of a test with several: its own folder and defaults.
    private func setUpForAnotherPhone() {
        StoreLaunch.openQueue.sync {}
        temps.append(temp)
        temp = FileManager.default.temporaryDirectory.appendingPathComponent("storelaunch-" + UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
        defaults.removePersistentDomain(forName: suite)
        defaults = UserDefaults(suiteName: suite)
    }

    /// B2. A good file that says less than the phone has reached (emptied, cut back, or another app's under the
    /// store's name) is a damaged file, never a new phone's: with a live spare, the spare rule (and its own new file
    /// is not taken for damaged again: m15, the hint read); with a stale spare or at stage 3, the stop.
    func testAFileThatSaysLessThanThePhoneHasReachedIsNeverANewPhone() throws {
        // stage 2, the spare live: the spare rule
        do {
            let (view, waiter, handler) = webView()
            loadCheck(view, waiter)
            reachStageTwo(view, handler)
            try replaceFile { try Data().write(to: $0) }
            let (l, outcome, lines) = launch(view, handler, build: 2)
            XCTAssertTrue(isLoad(outcome), "\(lines)")
            XCTAssertEqual(l.mode, 1)
            XCTAssertEqual(l.plan?.card, "damagedSpare", "the person is told an earlier copy is in use")
            XCTAssertEqual(fileRows(l)[pile], wallet[pile], "the new file is filled from the spare")
            l.abandon()
            let aside = NativeStore.setAsideFiles(folder: folder).count
            XCTAssertGreaterThanOrEqual(aside, 1, "the empty file is kept aside")
            let (n, _, _) = launch(view, handler, build: 2)
            XCTAssertNil(n.plan?.card, "the spare rule's own file is not damaged again")
            n.abandon()
            XCTAssertEqual(NativeStore.setAsideFiles(folder: folder).count, aside)
        }
        // stage 2, the spare stale: the stop
        setUpForAnotherPhone()
        do {
            let (view, waiter, handler) = webView()
            loadCheck(view, waiter)
            reachStageTwo(view, handler)
            js(view, "localStorage.setItem(followKey, 'stale'); return true;", WebStore.storeArguments())
            try replaceFile { try Data().write(to: $0) }
            let (l, outcome, lines) = launch(view, handler, build: 2)
            XCTAssertEqual(stopWords(outcome), StoreLaunch.stopWords("damaged"), "\(lines)")
            XCTAssertEqual(l.startEmptyStage, 2)
        }
        // stage 3: the stop, never an empty wallet
        setUpForAnotherPhone()
        do {
            let (view, waiter, handler) = webView()
            loadCheck(view, waiter)
            reachStageThree(view, handler)
            try replaceFile { try Data().write(to: $0) }
            let (_, outcome, lines) = launch(view, handler, build: 3)
            XCTAssertEqual(stopWords(outcome), StoreLaunch.stopWords("damaged"), "\(lines)")
        }
        // stage 1, another app's file: set aside, a new file from the old store
        setUpForAnotherPhone()
        do {
            let (view, waiter, handler) = webView()
            loadCheck(view, waiter)
            seedOld(view, wallet)
            launch(view, handler).0.abandon()
            try replaceFile { url in
                var db: OpaquePointer?
                XCTAssertEqual(sqlite3_open(url.path, &db), SQLITE_OK)
                sqlite3_exec(db, "CREATE TABLE photos(x); INSERT INTO photos VALUES (1)", nil, nil, nil)
                sqlite3_close(db)
            }
            let (l, outcome, _) = launch(view, handler)
            XCTAssertTrue(isLoad(outcome))
            XCTAssertEqual(fileRows(l), wallet)
            XCTAssertGreaterThanOrEqual(NativeStore.setAsideFiles(folder: folder).count, 1, "another app's file is kept aside, never written over")
            l.abandon()
        }
    }

    /// B3. The seed's answer reaches the decision at a launch: the same seed over a rolled-back old store goes on
    /// from the file and writes the tombstone again (m19, m20: the spare marked stale); with nothing to vouch for the
    /// seed, money in that old store is two wallets (m17); another seed is a stop whether the tombstone is there or
    /// (an older build's ERASE and a new wallet) not (m13).
    func testTheSeedDecidesAtTheLaunch() throws {
        StoreSeedLink.known = { "aaaaaaaaaaaaaaaa" }
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        reachStageTwo(view, handler)
        // the old store rolled back to before the offer: no tombstone, money in it
        js(view, "localStorage.clear(); return true;")
        seedOld(view, wallet)
        StoreSeedLink.against = { _ in "none" }
        let (a, oa, _) = launch(view, handler, build: 2)
        // nothing vouches for the seed: one approved read decides before the two-wallets stop (fix round 3, B22)
        XCTAssertEqual(stopWords(oa), StoreLaunch.stopWords("seedUnknown"))
        XCTAssertEqual(a.stopButton, "CHECK")
        a.abandon()
        StoreSeedLink.against = { $0 == "aaaaaaaaaaaaaaaa" ? "same" : "different" }
        let (b, ob, lines) = launch(view, handler, build: 2)
        XCTAssertTrue(isLoad(ob), "\(lines)")
        XCTAssertEqual(b.mode, 2)
        let old = oldStore(view)
        XCTAssertEqual(old[StoreStages.tombstoneKey], StoreStages.tombstone, "the tombstone is written again")
        XCTAssertEqual(old[StoreStages.followKey], StoreStages.stale, "and the spare marked stale")
        b.abandon()
        // another seed, the tombstone there: the stop
        StoreSeedLink.against = { _ in "different" }
        let (_, oc, _) = launch(view, handler, build: 2)
        XCTAssertEqual(stopWords(oc), StoreLaunch.stopWords("seedChanged"))
        // another seed, the old store emptied by an older build's ERASE: the stop, never the erased wallet
        js(view, "localStorage.clear(); return true;")
        let (d, od, _) = launch(view, handler, build: 2)
        XCTAssertEqual(stopWords(od), StoreLaunch.stopWords("seedChanged"))
        XCTAssertNil(d.link)
    }

    /// B4. A commit that fails is never acted on: stage 3 does not clear the old store when reached 3 was not
    /// written (and the launch runs in mode 2), and a hand-over whose reached 2 was not written stays in mode 1. And
    /// with nothing failing, reached 3 is on disk before the old store is cleared (m11).
    func testACommitThatFailsIsNeverActedOn() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        reachStageTwo(view, handler)
        let (a, oa, lines) = launch(view, handler, build: 3, between: { $0.store?.refuseWrites = true })
        XCTAssertTrue(isLoad(oa), "\(lines)")
        XCTAssertEqual(a.mode, 2, "reached 3 was not written: mode 2")
        a.abandon()
        XCTAssertEqual(oldStore(view)[pile], wallet[pile], "the old store was cleared though reached 3 was not written")
        XCTAssertEqual(fileNow()?.reached, 2)
        let (b, _, _) = launch(view, handler, build: 3)
        XCTAssertEqual(b.mode, 3)
        b.abandon()
        XCTAssertEqual(fileNow()?.reached, 3, "reached 3 is on disk")
        XCTAssertNil(oldStore(view)[pile], "and the old store cleared after it")

        setUpForAnotherPhone()
        let (v2, w2, h2) = webView()
        loadCheck(v2, w2)
        seedOld(v2, wallet)
        launch(v2, h2, build: 2).0.abandon()
        launch(v2, h2, build: 2).0.abandon()                     // offered
        let (c, _, _) = launch(v2, h2, build: 2, between: { $0.store?.refuseWrites = true })
        XCTAssertEqual(c.mode, 1, "reached 2 was not written: mode 1")
        c.abandon()
        XCTAssertEqual(fileNow()?.reached, 1)
        XCTAssertNil(NativeStore.readHint(folder: folder))
    }

    /// B5. A launch begun while the one before it is still opening the file waits for it: the file is never found
    /// locked by this process's own launch, and nothing is counted as unreadable.
    func testALaunchBegunWhileTheOneBeforeIsOpeningWaitsForIt() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        seedOld(view, wallet)
        launch(view, handler).0.abandon()
        for _ in 0..<12 {
            let a = StoreLaunch(folder: folder, defaults: defaults)
            a.begin()
            a.abandon()
            let b = StoreLaunch(folder: folder, defaults: defaults)
            let opened = expectation(description: "opened")
            b.begin(); b.whenOpened { opened.fulfill() }
            wait(for: [opened], timeout: 20)
            XCTAssertEqual(b.checkKind, "today")
            XCTAssertNotNil(b.store, "the file was found locked by the launch before")
            b.abandon()
        }
        let (l, _, _) = launch(view, handler)
        XCTAssertEqual(defaults.integer(forKey: StoreLaunch.streakKey), 0)
        XCTAssertEqual(said(l), "stores agree")
        l.abandon()
    }

    /// B6. Once the writer has the connection, it is used on the writer's queue alone, with the seed known (its tag
    /// queued for the file) at stage 1 and 2. Before, the launch went on reading on main beside it: 12 of 12
    /// processes died.
    func testTheFileIsUsedOnOneThreadAtATime() throws {
        StoreSeedLink.known = { "bbbbbbbbbbbbbbbb" }
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        seedOld(view, wallet)
        for build in [1, 1, 2, 2, 2, 2] {
            let (l, _, _) = launch(view, handler, build: build)
            var off = -1
            l.writer?.queue.sync { off = l.store?.offQueueUses ?? -1 }
            XCTAssertEqual(off, 0, "build \(build): the file was used off its writer's queue")
            l.abandon()
        }
        XCTAssertEqual(fileNow()?.reached, 2)
    }

    /// B7. The stop screen's START EMPTY: the file set aside (never deleted), a new empty one at the stage the phone
    /// had reached, and the next launch opens it as a new phone's would. A stale spare is not written over by it.
    func testStartEmptyAfterTheStop() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        reachStageTwo(view, handler)
        js(view, "localStorage.setItem(followKey, 'stale'); return true;", WebStore.storeArguments())
        StoreLaunch.openQueue.sync {}
        let url = NativeStore.file(in: folder)
        var bytes = try Data(contentsOf: url)
        bytes[100] ^= 0xFF
        try bytes.write(to: url)
        let (l, outcome, _) = launch(view, handler, build: 2)
        XCTAssertEqual(stopWords(outcome), StoreLaunch.stopWords("damaged"))
        XCTAssertEqual(launch(view, handler, build: 2).0.startEmptyStage, 2, "the stop holds at every launch until the button")
        let done = expectation(description: "started empty")
        var ok = false
        l.startEmpty { ok = $0; done.fulfill() }
        wait(for: [done], timeout: 20)
        XCTAssertTrue(ok)
        XCTAssertTrue(NativeStore.setAsideFiles(folder: folder).contains { $0.name.hasPrefix("wallet.bad-") && $0.name.hasSuffix(".sqlite") && $0.bytes > 0 },
                      "the damaged file is kept: \(NativeStore.setAsideFiles(folder: folder))")
        let (n, on, lines) = launch(view, handler, build: 2)
        XCTAssertTrue(isLoad(on), "\(lines)")
        XCTAssertEqual(n.mode, 2)
        XCTAssertNil(fileRows(n)[pile], "an empty wallet: the restore with the words follows")
        n.abandon()
        XCTAssertEqual(oldStore(view)[pile], wallet[pile], "the stale spare is left as it was")
    }

    /// m16, m18: the launch decides with the phone's lock as it was (an unreadable file twice while locked is a wait,
    /// never a session without it), and a stale spare is made live again from the file at a new process.
    func testTheLockAndTheStaleSpareReachTheDecision() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        seedOld(view, wallet)
        launch(view, handler).0.abandon()
        _ = launch(view, handler, unlocked: { false })
        let (_, o, _) = launch(view, handler, unlocked: { false })
        XCTAssertTrue(isWait(o), "locked twice: a wait")

        setUpForAnotherPhone()
        let (v2, w2, h2) = webView()
        loadCheck(v2, w2)
        reachStageTwo(v2, h2)
        js(v2, "localStorage.setItem(followKey, 'stale'); localStorage.setItem('foxy.cashu.log', 'behind'); return true;", WebStore.storeArguments())
        let (l, _, _) = launch(v2, h2, build: 2)
        XCTAssertEqual(l.mode, 2)
        l.abandon()
        let old = oldStore(v2)
        XCTAssertEqual(old[StoreStages.followKey], StoreStages.live, "the stale spare is live again")
        XCTAssertEqual(old["foxy.cashu.log"], wallet["foxy.cashu.log"], "and follows the file")
    }

    // MARK: Fix round 2

    /// B12 (and n15). A new file takes the seed's tag at its making, and a phone is moved to stage 2 only on a file
    /// with a tag: with no seed known the hand-over waits (mode 1, reached 1) and is confirmed at the first launch
    /// after the seed is known. A tag the keychain says is another seed's, or cannot vouch for, waits too; a file at
    /// stage 1 whose tag is another seed's (the old store, the truth, used under a new seed) takes the seed read, so
    /// it is never handed over under the wrong tag.
    func testAFileIsTheTruthOnlyWithASeedTag() throws {
        StoreSeedLink.known = { nil }
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        seedOld(view, wallet)
        for _ in 0..<4 { launch(view, handler, build: 2).0.abandon() }
        XCTAssertEqual(fileNow()?.reached, 1, "no seed known: never handed over")
        XCTAssertNil(fileNow()?.tag)
        StoreSeedLink.known = { Self.phoneSeed }
        let (l, _, _) = launch(view, handler, build: 2)
        XCTAssertEqual(l.mode, 2, "the seed known: the tag filled, then confirmed")
        l.abandon()
        XCTAssertEqual(fileNow()?.tag, Self.phoneSeed)

        setUpForAnotherPhone()
        let (v2, w2, h2) = webView()
        loadCheck(v2, w2)
        seedOld(v2, wallet)
        launch(v2, h2, build: 2).0.abandon()
        XCTAssertEqual(fileNow()?.tag, Self.phoneSeed, "a new file is tagged at its making")
        launch(v2, h2, build: 2).0.abandon()                     // offered
        // an older build made another seed; the old store is its wallet: the keychain cannot vouch for the tag
        StoreSeedLink.known = { nil }
        StoreSeedLink.against = { _ in "unknown" }
        let (a, _, _) = launch(v2, h2, build: 2)
        XCTAssertEqual(a.mode, 1, "a tag the keychain cannot vouch for is never handed over")
        StoreSeedLink.fill?("0ther0ther0ther0")                  // the page reads the seed
        drain(a)
        a.abandon()
        XCTAssertEqual(fileNow()?.tag, "0ther0ther0ther0", "at stage 1 the file follows the seed read")
        StoreSeedLink.against = { $0 == "0ther0ther0ther0" ? "same" : "different" }
        let (c, _, _) = launch(v2, h2, build: 2)
        XCTAssertEqual(c.mode, 2)
        c.abandon()
    }

    /// B11 (and n14). The file follows a seed this build changes; a tag write the file refused (a full disk) is made
    /// again by the next read of that seed in the session, or by the next launch when the note vouches for it. Before,
    /// it was never made again and the next cold launch stopped on the holder's own new words.
    func testATagTheFileRefusedAtASeedChangeIsWrittenAgain() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        reachStageTwo(view, handler)
        let (l, _, _) = launch(view, handler, build: 2)
        XCTAssertEqual(StoreSeedLink.truthTag, Self.phoneSeed, "the file is the truth: its tag is published before the page")
        StoreSeedLink.sink?("dddddddddddddddd")
        XCTAssertEqual(StoreSeedLink.truthTag, "dddddddddddddddd", "and follows a seed this build changes at once")
        drain(l)
        XCTAssertEqual(tagNow(l), "dddddddddddddddd", "the file follows the seed")
        l.writer?.queue.sync { l.store?.refuseWrites = true }
        StoreSeedLink.sink?("eeeeeeeeeeeeeeee")
        drain(l)
        l.writer?.queue.sync { l.store?.refuseWrites = false }
        XCTAssertEqual(tagNow(l), "dddddddddddddddd")
        StoreSeedLink.fill?("eeeeeeeeeeeeeeee")
        drain(l)
        XCTAssertEqual(tagNow(l), "eeeeeeeeeeeeeeee", "the next read of the new seed writes it again")
        XCTAssertNil(defaults.string(forKey: StoreLaunch.pendingTagKey))

        l.writer?.queue.sync { l.store?.refuseWrites = true }
        StoreSeedLink.sink?("ffffffffffffffff")
        drain(l)
        l.abandon()
        XCTAssertEqual(fileNow()?.tag, "eeeeeeeeeeeeeeee")
        StoreSeedLink.known = { "ffffffffffffffff" }
        StoreSeedLink.against = { $0 == "ffffffffffffffff" ? "same" : "different" }
        let (n, o, lines) = launch(view, handler, build: 2)
        XCTAssertTrue(isLoad(o), "the holder's own new words are not another seed: \(lines)")
        XCTAssertEqual(n.mode, 2)
        n.abandon()
        XCTAssertEqual(fileNow()?.tag, "ffffffffffffffff")
    }

    /// n19. A launch closed for the session leaves no sink and no fill behind: a seed changed later is never written
    /// into a file this launch no longer holds.
    func testAClosedLaunchLeavesNoSeedSink() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        seedOld(view, wallet)
        let (l, _, _) = launch(view, handler)
        XCTAssertNotNil(StoreSeedLink.sink)
        XCTAssertNotNil(StoreSeedLink.fill)
        XCTAssertNil(StoreSeedLink.truthTag, "mode 1: the old store is the truth, no seed is refused")
        l.abandon()
        XCTAssertNil(StoreSeedLink.sink)
        XCTAssertNil(StoreSeedLink.fill)
        setUpForAnotherPhone()
        let (v2, w2, h2) = webView()
        loadCheck(v2, w2)
        reachStageTwo(v2, h2)
        let (m, _, _) = launch(v2, h2, build: 2)
        XCTAssertNotNil(StoreSeedLink.truthTag)
        m.abandon()
        XCTAssertNil(StoreSeedLink.truthTag, "a closed launch refuses nothing")
    }

    /// B10 at the launch: a seed item written that the note did not see stops the launch with CHECK (no START EMPTY,
    /// nothing set aside), and once a read says the seed is the file's the launch opens the file as before.
    func testAnUnknownSeedStopsForOneCheckAndThenOpens() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        reachStageTwo(view, handler)
        StoreSeedLink.against = { _ in "unknown" }
        for _ in 0..<2 {
            let (l, o, _) = launch(view, handler, build: 2)
            XCTAssertEqual(stopWords(o), StoreLaunch.stopWords("seedUnknown"))
            XCTAssertEqual(l.stopKind, "seedUnknown")
            XCTAssertNil(l.startEmptyStage, "nothing to start empty from: the check decides")
            XCTAssertNil(l.link)
        }
        XCTAssertTrue(NativeStore.setAsideFiles(folder: folder).isEmpty)
        StoreSeedLink.against = { $0 == Self.phoneSeed ? "same" : "different" }
        let (n, o, lines) = launch(view, handler, build: 2)
        XCTAssertTrue(isLoad(o), "\(lines)")
        XCTAssertEqual(n.mode, 2)
        XCTAssertEqual(fileRows(n)[pile], wallet[pile])
        n.abandon()
    }

    /// B3 when the keychain keeps the seed item's date back ("none" at every launch): the first read of the seed in
    /// the session that is not the file's stops the session there (the host is told, the store closed, START EMPTY
    /// offered), and the next launch stops too, though the keychain still says nothing. Before, it was logged as "the
    /// next launch stops" and the next launch loaded the file.
    func testASeedReadInTheSessionThatIsNotTheFilesStopsItAndTheNextLaunch() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        reachStageTwo(view, handler)
        StoreSeedLink.against = { _ in "none" }
        StoreSeedLink.known = { nil }
        let (l, o, _) = launch(view, handler, build: 2)
        XCTAssertTrue(isLoad(o))
        var told: [String] = []
        l.sessionStopped = { told.append($0) }
        StoreSeedLink.fill?(Self.phoneSeed)                      // the file's own seed: nothing happens
        drain(l)
        XCTAssertEqual(told, [])
        let w = l.writer
        StoreSeedLink.fill?("0ther0ther0ther0")
        let e = expectation(description: "stopped")
        w?.onQueue { _ in DispatchQueue.main.async { DispatchQueue.main.async { e.fulfill() } } }
        wait(for: [e], timeout: 20)
        XCTAssertEqual(told, [StoreLaunch.stopWords("seedChanged")])
        XCTAssertNil(l.link, "the store is closed for the session")
        XCTAssertEqual(l.startEmptyStage, 2)
        XCTAssertEqual(fileNow()?.meta("seedReadOther"), "0ther0ther0ther0")
        let (n, on, _) = launch(view, handler, build: 2)
        XCTAssertEqual(stopWords(on), StoreLaunch.stopWords("seedUnknown"), "the next launch stops though the keychain says nothing")
        XCTAssertEqual(n.stopButton, "CHECK", "the words may have been put back since: one read decides (fix round 3, B20)")
        // the seed that is the file's, read again (words restored): the stop lifts
        StoreSeedLink.against = { $0 == Self.phoneSeed ? "same" : "different" }
        let (m, om, _) = launch(view, handler, build: 2)
        XCTAssertTrue(isLoad(om))
        StoreSeedLink.fill?(Self.phoneSeed)
        drain(m)
        m.abandon()
        XCTAssertNil(fileNow()?.meta("seedReadOther"))
    }

    /// B13 (and n12). START EMPTY cut short at every step (a kill, or a step that failed) is finished by the next
    /// launch: never the file set aside opened again, never a first copy of the other seed's wallet from the old
    /// store. The new file carries the seed's tag and the stage.
    func testStartEmptyCutShortIsFinishedByTheNextLaunch() throws {
        for cut in [0, 1, 2, nil] as [Int?] {
            setUpForAnotherPhone()
            StoreSeedLink.known = { "0ld0ld0ld0ld0ld0" }
            StoreSeedLink.against = { _ in "none" }
            let (view, waiter, handler) = webView()
            loadCheck(view, waiter)
            reachStageTwo(view, handler)                          // the file is the other seed's wallet
            StoreSeedLink.known = { Self.phoneSeed }
            StoreSeedLink.against = { $0 == Self.phoneSeed ? "same" : "different" }
            let (l, o, _) = launch(view, handler, build: 2)
            XCTAssertEqual(stopWords(o), StoreLaunch.stopWords("seedChanged"))
            let done = expectation(description: "start empty")
            var ok = false
            l.startEmpty(stopAfter: cut) { ok = $0; done.fulfill() }
            wait(for: [done], timeout: 20)
            XCTAssertEqual(ok, cut == nil)
            let (n, on, lines) = launch(view, handler, build: 2)
            XCTAssertTrue(isLoad(on), "cut after \(String(describing: cut)): \(lines)")
            XCTAssertEqual(n.mode, 2, "cut after \(String(describing: cut)): never mode 1 from the old store")
            XCTAssertNil(fileRows(n)[pile], "cut after \(String(describing: cut)): the other seed's wallet is not opened")
            n.abandon()
            XCTAssertEqual(fileNow()?.tag, Self.phoneSeed, "the new file carries the seed's tag")
            XCTAssertEqual(fileNow()?.meta("startedEmpty"), "1")
            XCTAssertEqual(NativeStore.setAsideFiles(folder: folder).filter { $0.name.hasSuffix(".sqlite") }.count, 1, "the other wallet kept, once")
            XCTAssertFalse(FileManager.default.fileExists(atPath: folder.appendingPathComponent(StoreLaunch.startingEmptyName).path))
        }
    }

    /// B16 (and n17). After START EMPTY the old store's live spare holds the wallet left behind: the next launch marks
    /// it stale before the empty wallet's page loads, so the page never writes into it and a later damaged file
    /// stops instead of opening a mix of the two wallets. At stage 3 START EMPTY makes its file at stage 3.
    func testStartEmptyNeverLeavesALiveSpareOfTheWalletLeftBehind() throws {
        StoreSeedLink.known = { "0ld0ld0ld0ld0ld0" }
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        reachStageTwo(view, handler)
        StoreSeedLink.known = { Self.phoneSeed }
        StoreSeedLink.against = { $0 == Self.phoneSeed ? "same" : "different" }
        let (l, _, _) = launch(view, handler, build: 2)
        XCTAssertEqual(oldStore(view)[StoreStages.followKey], StoreStages.live)
        let done = expectation(description: "start empty")
        l.startEmpty { _ in done.fulfill() }
        wait(for: [done], timeout: 20)
        let (n, on, _) = launch(view, handler, build: 2)
        XCTAssertTrue(isLoad(on))
        n.abandon()
        XCTAssertEqual(oldStore(view)[StoreStages.followKey], StoreStages.stale, "the spare of the wallet left behind is stale before the page")
        StoreLaunch.openQueue.sync {}
        let url = NativeStore.file(in: folder)
        var bytes = try Data(contentsOf: url)
        bytes[100] ^= 0xFF
        try bytes.write(to: url)
        let (_, od, lines) = launch(view, handler, build: 2)
        XCTAssertEqual(stopWords(od), StoreLaunch.stopWords("damaged"), "never a mix of the two wallets: \(lines)")

        setUpForAnotherPhone()
        StoreSeedLink.known = { "0ld0ld0ld0ld0ld0" }
        StoreSeedLink.against = { _ in "none" }
        let (v3, w3, h3) = webView()
        loadCheck(v3, w3)
        reachStageThree(v3, h3)
        StoreSeedLink.known = { Self.phoneSeed }
        StoreSeedLink.against = { $0 == Self.phoneSeed ? "same" : "different" }
        let (t, ot, _) = launch(v3, h3, build: 3)
        XCTAssertEqual(stopWords(ot), StoreLaunch.stopWords("seedChanged"))
        XCTAssertEqual(t.startEmptyStage, 3)
        let d3 = expectation(description: "start empty at 3")
        t.startEmpty { _ in d3.fulfill() }
        wait(for: [d3], timeout: 20)
        XCTAssertEqual(fileNow()?.reached, 3, "START EMPTY on a stage 3 phone makes its file at stage 3")
    }

    /// n16 and B14. The hint alone makes the file the truth: with the file gone (the hint still beside it) and the
    /// old store not answering, the launch waits rather than start the page on the old store; and with the old store
    /// answering but saying nothing of a hand-over, the phone is never a new one (a stop, not a first copy).
    func testTheHintAloneKeepsAStageTwoPhoneFromStartingAsANewOne() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        reachStageTwo(view, handler)
        StoreLaunch.openQueue.sync {}
        for side in ["", "-wal", "-shm", "-journal"] {
            try? FileManager.default.removeItem(at: folder.appendingPathComponent(NativeStore.fileName + side))
        }
        XCTAssertEqual(NativeStore.readHint(folder: folder), 2)
        failTheExportOnce(view)
        let (_, o, _) = launch(view, handler, build: 2)
        XCTAssertTrue(isWait(o), "the hint says the file is the truth: never the page on the old store alone")
        js(view, "localStorage.clear(); return true;")          // and the old store's keys gone with it
        let (_, o2, lines) = launch(view, handler, build: 2)
        XCTAssertEqual(stopWords(o2), StoreLaunch.stopWords("damaged"), "\(lines)")
        XCTAssertFalse(NativeStore.exists(in: folder), "no new phone's file was made")
    }

    private func tagNow(_ l: StoreLaunch) -> String? {
        var t: String?
        l.writer?.queue.sync { t = l.store?.seedTag }
        return t
    }

    // MARK: Fix round 3

    private func startEmpty(_ l: StoreLaunch) -> Bool {
        let done = expectation(description: "start empty")
        var ok = false
        l.startEmpty { ok = $0; done.fulfill() }
        wait(for: [done], timeout: 20)
        StoreLaunch.openQueue.sync {}
        return ok
    }

    private var setAsideWallets: Int { NativeStore.setAsideFiles(folder: folder).filter { $0.name.hasSuffix(".sqlite") }.count }
    private var markLeft: Bool { FileManager.default.fileExists(atPath: folder.appendingPathComponent(StoreLaunch.startingEmptyName).path) }

    private func damageTheFile() throws {
        StoreLaunch.openQueue.sync {}
        let url = NativeStore.file(in: folder)
        var bytes = try Data(contentsOf: url)
        bytes[100] ^= 0xFF
        try bytes.write(to: url)
    }

    /// B18 (and v13, v14). A second START EMPTY, on a wallet that was itself started empty (used since, or not), sets
    /// that wallet aside and makes a new one: "done already" is only for the job its own mark started. Before, it
    /// answered done, changed nothing, and the stop came back at every launch.
    func testASecondStartEmptySetsTheFirstEmptyWalletAside() throws {
        for used in [true, false] {
            setUpForAnotherPhone()
            StoreSeedLink.known = { "0ld0ld0ld0ld0ld0" }
            StoreSeedLink.against = { _ in "none" }
            let (view, waiter, handler) = webView()
            loadCheck(view, waiter)
            reachStageTwo(view, handler)
            StoreSeedLink.known = { Self.phoneSeed }
            StoreSeedLink.against = { $0 == Self.phoneSeed ? "same" : "different" }
            let (l, o, _) = launch(view, handler, build: 2)
            XCTAssertEqual(stopWords(o), StoreLaunch.stopWords("seedChanged"))
            XCTAssertTrue(startEmpty(l))
            XCTAssertEqual(setAsideWallets, 1)
            let (n, on, _) = launch(view, handler, build: 2)
            XCTAssertTrue(isLoad(on))
            if used { n.writer?.queue.sync { try? n.store?.put([NativeStore.Change(key: pile as NSString, value: proofs([32, 2]) as NSString)]) } }
            n.abandon()
            // the words change again under an older build: the stop, and START EMPTY a second time
            StoreSeedLink.known = { "c0c0c0c0c0c0c0c0" }
            StoreSeedLink.against = { $0 == "c0c0c0c0c0c0c0c0" ? "same" : "different" }
            let (m, om, _) = launch(view, handler, build: 2)
            XCTAssertEqual(stopWords(om), StoreLaunch.stopWords("seedChanged"), "used \(used)")
            XCTAssertTrue(startEmpty(m))
            XCTAssertEqual(setAsideWallets, 2, "used \(used): the first empty wallet is kept aside, a new one made")
            XCTAssertFalse(markLeft)
            XCTAssertEqual(fileNow()?.tag, "c0c0c0c0c0c0c0c0", "used \(used)")
            XCTAssertNil(fileNow()?.rows[pile], "used \(used)")
            for _ in 0..<2 {
                let (k, ok, lines) = launch(view, handler, build: 2)
                XCTAssertTrue(isLoad(ok), "used \(used): the launch opens the new empty wallet: \(lines)")
                k.abandon()
            }
        }
    }

    /// B18, the other half. START EMPTY killed after its new file is whole and before its mark went: the next launch
    /// knows the file as this job's own (its id is in both) and only removes the mark; nothing more is set aside.
    func testStartEmptyKilledBeforeItsMarkWentKeepsItsOwnNewFile() throws {
        StoreSeedLink.known = { "0ld0ld0ld0ld0ld0" }
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        reachStageTwo(view, handler)
        StoreSeedLink.known = { Self.phoneSeed }
        StoreSeedLink.against = { $0 == Self.phoneSeed ? "same" : "different" }
        let (l, o, _) = launch(view, handler, build: 2)
        XCTAssertEqual(stopWords(o), StoreLaunch.stopWords("seedChanged"))
        XCTAssertTrue(startEmpty(l))
        let job = try XCTUnwrap(fileNow()?.meta(StoreLaunch.startedEmptyJobKey), "the new file carries its job's id")
        let mark = folder.appendingPathComponent(StoreLaunch.startingEmptyName)
        try NativeStore.writeForced(try JSONSerialization.data(withJSONObject: ["stage": 2, "job": job, "tag": Self.phoneSeed]), to: mark)
        let (n, on, lines) = launch(view, handler, build: 2)
        XCTAssertTrue(isLoad(on), "\(lines)")
        XCTAssertTrue(lines.contains { $0.contains("the new file was whole already") }, "\(lines)")
        n.abandon()
        XCTAssertEqual(setAsideWallets, 1, "the job's own new file is not set aside")
        XCTAssertFalse(markLeft)
        XCTAssertEqual(fileNow()?.meta(StoreLaunch.startedEmptyJobKey), job)
    }

    /// B23. START EMPTY never makes a truth with no seed tag while the tag cannot be known without asking (the keychain
    /// keeps the date back): it does nothing, leaves no mark, and says so, until one read of the seed has told the tag.
    func testStartEmptyNeverMakesATruthWithNoSeedTag() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        reachStageTwo(view, handler)
        js(view, "localStorage.setItem(followKey, 'stale'); return true;", WebStore.storeArguments())
        try damageTheFile()
        StoreSeedLink.known = { nil }
        let (l, o, _) = launch(view, handler, build: 2)
        XCTAssertEqual(stopWords(o), StoreLaunch.stopWords("damaged"))
        XCTAssertEqual(l.stopButton, "START EMPTY")
        XCTAssertTrue(l.startEmptyNeedsRead, "the host reads the seed once first")
        XCTAssertFalse(startEmpty(l), "no tag to give the new truth: nothing is done")
        XCTAssertEqual(setAsideWallets, 0)
        XCTAssertFalse(markLeft, "and no mark a later launch would carry out untagged")
        let (again, oa, _) = launch(view, handler, build: 2)
        XCTAssertEqual(stopWords(oa), StoreLaunch.stopWords("damaged"), "the stop holds")
        StoreSeedLink.known = { Self.phoneSeed }                 // one read of the seed told the tag
        XCTAssertFalse(again.startEmptyNeedsRead)
        XCTAssertTrue(startEmpty(again))
        XCTAssertEqual(fileNow()?.tag, Self.phoneSeed)
        XCTAssertEqual(fileNow()?.reached, 2)

        // the host's read found no seed on the phone: the new file waits for the seed this build makes, which tags it
        setUpForAnotherPhone()
        StoreSeedLink.known = { Self.phoneSeed }
        let (v2, w2, h2) = webView()
        loadCheck(v2, w2)
        reachStageTwo(v2, h2)
        js(v2, "localStorage.setItem(followKey, 'stale'); return true;", WebStore.storeArguments())
        try damageTheFile()
        StoreSeedLink.known = { nil }
        let (n, on, _) = launch(v2, h2, build: 2)
        XCTAssertEqual(stopWords(on), StoreLaunch.stopWords("damaged"))
        let done = expectation(description: "start empty, no seed")
        var ok = false
        n.startEmpty(noSeed: true) { ok = $0; done.fulfill() }
        wait(for: [done], timeout: 20)
        XCTAssertTrue(ok)
        let (k, ok2, _) = launch(v2, h2, build: 2)
        XCTAssertTrue(isLoad(ok2))
        XCTAssertNil(tagNow(k))
        StoreSeedLink.sink?("dddddddddddddddd")                  // the seed this build makes
        drain(k)
        XCTAssertEqual(tagNow(k), "dddddddddddddddd")
        k.abandon()
    }

    /// B19. Where the keychain cannot vouch ("none" at every launch), the hand-over is confirmed only after a read of
    /// the seed since the offer agreed with the file's tag. Before, the offer's tag was taken as it stood, and a wallet
    /// an older build made since was handed over under the first wallet's tag.
    func testAHandOverTheKeychainCannotVouchForWaitsForASeedReadSinceTheOffer() throws {
        StoreSeedLink.known = { nil }
        StoreSeedLink.against = { _ in "none" }
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        seedOld(view, wallet)
        let (first, _, _) = launch(view, handler, build: 2)       // the first copy, untagged
        StoreSeedLink.fill?("aaaaaaaaaaaaaaaa")                  // the session reads the seed: the file takes its tag
        drain(first)
        first.abandon()
        XCTAssertEqual(fileNow()?.tag, "aaaaaaaaaaaaaaaa")
        launch(view, handler, build: 2).0.abandon()              // offered; no seed read in that session
        let (c, _, lines) = launch(view, handler, build: 2)
        XCTAssertEqual(c.mode, 1, "no read since the offer has vouched for the tag: \(lines)")
        var reachedNow: Int?
        c.writer?.queue.sync { reachedNow = c.store?.reached }
        XCTAssertEqual(reachedNow, 1)
        StoreSeedLink.fill?("bbbbbbbbbbbbbbbb")                  // the seed on the phone is another one now: the file follows
        drain(c)
        c.abandon()
        let (d, _, _) = launch(view, handler, build: 2)
        XCTAssertEqual(d.mode, 2, "the read since the offer vouches for the tag the file now has")
        d.abandon()
        XCTAssertEqual(fileNow()?.tag, "bbbbbbbbbbbbbbbb")
    }

    /// B20 (and v16). A stop kept only by an earlier session's read of another seed (the keychain keeps the date back)
    /// is the CHECK stop: a read of the file's own words opens the file and forgets the read kept; a read of another
    /// seed is the seedChanged stop with START EMPTY. A kept read equal to the file's own tag stops nothing.
    func testAStopKeptByAnEarlierReadIsCheckedOnce() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        reachStageTwo(view, handler)
        StoreSeedLink.against = { _ in "none" }
        StoreSeedLink.known = { nil }
        let (l, _, _) = launch(view, handler, build: 2)
        l.sessionStopped = { _ in }
        let w = l.writer
        StoreSeedLink.fill?("0ther0ther0ther0")
        let e = expectation(description: "stopped")
        w?.onQueue { _ in DispatchQueue.main.async { DispatchQueue.main.async { e.fulfill() } } }
        wait(for: [e], timeout: 20)
        XCTAssertTrue(fileNow()?.reports.last?.contains("the session was stopped") == true, "v20: the session stop leaves a report row")
        for _ in 0..<2 {
            let (n, on, _) = launch(view, handler, build: 2)
            XCTAssertEqual(stopWords(on), StoreLaunch.stopWords("seedUnknown"), "the words may be the file's again: CHECK")
            XCTAssertEqual(n.stopKind, "seedUnknown")
            XCTAssertEqual(n.stopButton, "CHECK")
            XCTAssertNil(n.startEmptyStage)
        }
        // CHECK reads the file's own words: this process knows the seed now
        StoreSeedLink.known = { Self.phoneSeed }
        StoreSeedLink.against = { $0 == Self.phoneSeed ? "same" : "different" }
        let (m, om, lines) = launch(view, handler, build: 2)
        XCTAssertTrue(isLoad(om), "\(lines)")
        m.abandon()
        XCTAssertNil(fileNow()?.meta("seedReadOther"), "the read kept is forgotten")
        StoreSeedLink.against = { _ in "none" }
        StoreSeedLink.known = { nil }
        let (k, ok, _) = launch(view, handler, build: 2)
        XCTAssertTrue(isLoad(ok), "and the next cold launch opens")
        k.abandon()
        // CHECK reading another seed instead
        StoreLaunch.openQueue.sync {}
        if case .good(let s) = NativeStore.open(folder: folder) { try s.setMeta(["seedReadOther": "0ther0ther0ther0"]); s.close() }
        StoreSeedLink.against = { $0 == "0ther0ther0ther0" ? "same" : "different" }
        let (x, ox, _) = launch(view, handler, build: 2)
        XCTAssertEqual(stopWords(ox), StoreLaunch.stopWords("seedChanged"))
        XCTAssertEqual(x.startEmptyStage, 2)
        XCTAssertEqual(x.stopButton, "START EMPTY")
        // v16: a kept read equal to the file's own tag
        StoreLaunch.openQueue.sync {}
        if case .good(let s) = NativeStore.open(folder: folder) { try s.setMeta(["seedReadOther": Self.phoneSeed]); s.close() }
        StoreSeedLink.against = { _ in "none" }
        let (y, oy, _) = launch(view, handler, build: 2)
        XCTAssertTrue(isLoad(oy), "a kept read of the file's own seed stops nothing")
        y.abandon()
    }

    /// B21. After the session stop every seed read is refused until the next launch: a read already waiting when the
    /// stop landed is never handed to its caller. Before, the stop cleared the truth tag the refusal needs.
    func testAfterTheSessionStopEverySeedReadIsRefusedUntilTheNextLaunch() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        reachStageTwo(view, handler)
        StoreSeedLink.against = { _ in "none" }
        StoreSeedLink.known = { nil }
        let (l, _, _) = launch(view, handler, build: 2)
        XCTAssertEqual(StoreSeedLink.truthTag, Self.phoneSeed)
        var told = 0
        l.sessionStopped = { _ in told += 1 }
        let w = l.writer
        StoreSeedLink.fill?("0ther0ther0ther0")
        let e = expectation(description: "stopped")
        w?.onQueue { _ in DispatchQueue.main.async { DispatchQueue.main.async { e.fulfill() } } }
        wait(for: [e], timeout: 20)
        XCTAssertEqual(told, 1)
        let refusing = StoreSeedLink.truthTag
        XCTAssertNotNil(refusing, "a read still in flight is refused")
        XCTAssertNotEqual(refusing, "0ther0ther0ther0")
        XCTAssertNotEqual(refusing, Self.phoneSeed, "every read: the session is over")
        let (n, _, _) = launch(view, handler, build: 2)
        XCTAssertNil(StoreSeedLink.truthTag, "the next launch refuses nothing until it has decided")
        n.abandon()
    }

    /// B22 (and v19). An old store rolled back with money in it, over a file whose seed the keychain cannot vouch for
    /// (a write the note missed, or a date kept back), is the CHECK stop: one read says "same" and the file goes on (the
    /// rollback road). Before, it was the two-wallets stop with no button.
    func testARolledBackOldStoreTheKeychainCannotVouchForIsCheckedFirst() throws {
        for verdict in ["unknown", "none"] {
            setUpForAnotherPhone()
            let (view, waiter, handler) = webView()
            loadCheck(view, waiter)
            reachStageTwo(view, handler)
            js(view, "localStorage.clear(); return true;")
            seedOld(view, wallet)                                 // as before the offer: money, no tombstone
            StoreSeedLink.known = { nil }
            StoreSeedLink.against = { _ in verdict }
            let (l, o, lines) = launch(view, handler, build: 2)
            XCTAssertEqual(stopWords(o), StoreLaunch.stopWords("seedUnknown"), "\(verdict): \(lines)")
            XCTAssertEqual(l.stopKind, "seedUnknown")
            XCTAssertEqual(l.stopButton, "CHECK")
            StoreSeedLink.against = { _ in "different" }        // CHECK read another seed: two wallets, both kept
            let (d, od, _) = launch(view, handler, build: 2)
            XCTAssertEqual(stopWords(od), StoreLaunch.stopWords("twoWallets"), verdict)
            XCTAssertNil(d.stopButton, "two wallets: no button, as decided")
            StoreSeedLink.known = { Self.phoneSeed }
            StoreSeedLink.against = { $0 == Self.phoneSeed ? "same" : "different" }
            let (n, on, more) = launch(view, handler, build: 2)
            XCTAssertTrue(isLoad(on), "\(verdict): \(more)")
            XCTAssertEqual(n.mode, 2)
            n.abandon()
            XCTAssertEqual(oldStore(view)[StoreStages.tombstoneKey], StoreStages.tombstone, "the rollback road: the tombstone again")
        }
    }

    /// v7 and v8. A pending seed tag belongs to the file it was pending for: START EMPTY and a new file both forget it.
    func testANewFileForgetsThePendingTagOfTheFileItReplaces() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        seedOld(view, wallet)
        defaults.set("eeeeeeeeeeeeeeee", forKey: StoreLaunch.pendingTagKey)
        launch(view, handler).0.abandon()                         // the first copy: a new file
        XCTAssertNil(defaults.string(forKey: StoreLaunch.pendingTagKey), "v8")

        setUpForAnotherPhone()
        let (v2, w2, h2) = webView()
        loadCheck(v2, w2)
        reachStageTwo(v2, h2)
        try damageTheFile()
        js(v2, "localStorage.setItem(followKey, 'stale'); return true;", WebStore.storeArguments())
        let (l, o, _) = launch(v2, h2, build: 2)
        XCTAssertEqual(stopWords(o), StoreLaunch.stopWords("damaged"))
        defaults.set("eeeeeeeeeeeeeeee", forKey: StoreLaunch.pendingTagKey)
        XCTAssertTrue(startEmpty(l))
        XCTAssertNil(defaults.string(forKey: StoreLaunch.pendingTagKey), "v7")
    }

    /// v9 and v15. A START EMPTY mark the launch cannot carry out yet keeps the file shut (the phone locked for the
    /// finishing alone), and a mark of a stage START EMPTY never writes is removed and changes nothing.
    func testAStartEmptyMarkIsCarriedOutOrKeepsTheFileShut() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        reachStageTwo(view, handler)
        StoreLaunch.openQueue.sync {}
        let mark = folder.appendingPathComponent(StoreLaunch.startingEmptyName)
        try NativeStore.writeForced(Data(#"{"stage":1}"#.utf8), to: mark)
        let (l, o, lines) = launch(view, handler, build: 2)
        XCTAssertTrue(isLoad(o), "v15: \(lines)")
        XCTAssertEqual(l.mode, 2)
        XCTAssertEqual(fileRows(l)[pile], wallet[pile], "v15: a mark of stage 1 changes nothing")
        l.abandon()
        XCTAssertFalse(markLeft)
        XCTAssertEqual(setAsideWallets, 0)

        // a mark of stage 2, and the phone locked while it is carried out (unlocked at the launch's own two asks)
        try NativeStore.writeForced(Data(#"{"stage":2}"#.utf8), to: mark)
        var asked = 0
        let (k, ok, more) = launch(view, handler, build: 2, unlocked: { asked += 1; return asked != 2 })
        XCTAssertGreaterThanOrEqual(asked, 3)
        XCTAssertTrue(isWait(ok), "v9: the file is not opened while START EMPTY is not finished: \(more)")
        XCTAssertNil(k.link)
        XCTAssertTrue(markLeft)
        let (j, oj, _) = launch(view, handler, build: 2)
        XCTAssertTrue(isLoad(oj))
        XCTAssertNil(fileRows(j)[pile], "finished at the next launch: the empty wallet")
        j.abandon()
    }

    /// v18. A launch closed before its tag is published publishes nothing: a seed read later is judged by no file
    /// this launch no longer holds.
    func testALaunchClosedBeforeItsTagIsPublishedPublishesNothing() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        reachStageTwo(view, handler)
        let hold = DispatchSemaphore(value: 0)
        var armed = false
        StoreSeedLink.known = {
            // called in L5 once the writer exists: the open queue held (so the file stays open), the launch closed
            if !armed, let l = StoreLaunch.current, l.writer != nil {
                armed = true
                StoreLaunch.openQueue.async { hold.wait() }
                DispatchQueue.main.async { l.abandon() }
            }
            return Self.phoneSeed
        }
        let (_, o, _) = launch(view, handler, build: 2)
        hold.signal()
        XCTAssertTrue(armed)
        XCTAssertTrue(isLoad(o))
        XCTAssertNil(StoreSeedLink.truthTag, "a closed launch published its tag")
    }

    // MARK: The offer, the session stop and the stop screen

    /// The file's meta by a connection of its own, once every launch's close has run.
    private func metaNow(_ name: String) -> String? {
        StoreLaunch.openQueue.sync {}
        guard case .good(let s) = NativeStore.open(folder: folder) else { return nil }
        defer { s.close() }
        return s.meta(name)
    }

    /// Runs one statement on the file by a connection of its own, once every launch's close has run.
    @discardableResult
    private func sql(_ text: String) -> Int32 {
        StoreLaunch.openQueue.sync {}
        var db: OpaquePointer?
        guard sqlite3_open(NativeStore.file(in: folder).path, &db) == SQLITE_OK else { return -1 }
        defer { sqlite3_close(db) }
        return sqlite3_exec(db, text, nil, nil, nil)
    }

    /// The write that forgets a seed read kept before an offer fails while this is in the file.
    private func failTheForgetting() {
        XCTAssertEqual(sql("CREATE TRIGGER forget_fails BEFORE DELETE ON meta WHEN OLD.name = '\(StoreLaunch.readSinceOfferKey)' BEGIN SELECT RAISE(ABORT, 'this write fails'); END"), SQLITE_OK)
    }

    /// The hand-over is offered only in a launch whose write that forgets an earlier read of the seed is known
    /// written. Before, the offer was made whatever became of that write, and the next launch confirmed the hand-over
    /// on the read kept from before the offer.
    func testNoOfferIsMadeWhileAReadFromBeforeItCannotBeForgotten() throws {
        StoreSeedLink.known = { nil }
        StoreSeedLink.against = { _ in "none" }
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        seedOld(view, wallet)
        let (first, _, _) = launch(view, handler, build: 2)       // the first copy
        StoreSeedLink.fill?("aaaaaaaaaaaaaaaa")                  // a read of the seed before any offer
        drain(first)
        first.abandon()
        XCTAssertEqual(metaNow(StoreLaunch.readSinceOfferKey), "aaaaaaaaaaaaaaaa")
        failTheForgetting()
        let (o, _, lines) = launch(view, handler, build: 2)
        o.abandon()
        XCTAssertNotEqual(oldStore(view)[StoreStages.tombstoneKey], StoreStages.tombstone, "no offer while the read kept stands: \(lines)")
        XCTAssertTrue(lines.contains { $0.contains("no offer this launch") }, "\(lines)")
        XCTAssertEqual(o.mode, 1)
        XCTAssertFalse(o.offered, "the page is not told of an offer that was not made")
        XCTAssertEqual(sql("DROP TRIGGER forget_fails"), SQLITE_OK)
        let (c, _, more) = launch(view, handler, build: 2)       // the offer, now the read is forgotten
        XCTAssertEqual(c.mode, 1, "\(more)")
        XCTAssertTrue(c.offered, "the page is told of the offer made")
        c.abandon()
        XCTAssertEqual(oldStore(view)[StoreStages.tombstoneKey], StoreStages.tombstone, "offered at the next launch")
        XCTAssertNil(metaNow(StoreLaunch.readSinceOfferKey))
        let (d, _, last) = launch(view, handler, build: 2)
        XCTAssertEqual(d.mode, 1, "no read since the offer: nothing vouches for the tag \(last)")
        d.abandon()
    }

    /// An offer made again (a half-made one finished) forgets a seed read kept before it, as the first offer does.
    func testAnOfferMadeAgainForgetsASeedReadMadeBeforeIt() throws {
        StoreSeedLink.known = { nil }
        StoreSeedLink.against = { _ in "none" }
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        seedOld(view, wallet)
        let (first, _, _) = launch(view, handler, build: 2)       // the first copy
        StoreSeedLink.fill?("aaaaaaaaaaaaaaaa")
        drain(first)
        first.abandon()
        let (offer, _, _) = launch(view, handler, build: 2)       // offered
        StoreSeedLink.fill?("aaaaaaaaaaaaaaaa")                  // a read in the offered session
        drain(offer)
        offer.abandon()
        XCTAssertEqual(metaNow(StoreLaunch.readSinceOfferKey), "aaaaaaaaaaaaaaaa")
        js(view, "localStorage.removeItem(followKey); return true;", WebStore.storeArguments())     // the offer half made
        let (again, _, lines) = launch(view, handler, build: 2)
        XCTAssertTrue(lines.contains { $0.contains("hand-over reoffer") }, "\(lines)")
        again.abandon()
        XCTAssertNotNil(oldStore(view)[StoreStages.followKey], "made again")
        XCTAssertNil(metaNow(StoreLaunch.readSinceOfferKey), "the read before the offer made again is forgotten")
        let (c, _, more) = launch(view, handler, build: 2)
        XCTAssertEqual(c.mode, 1, "no read since the offer made again: \(more)")
        c.abandon()
    }

    /// The session stop goes from the file's tag straight to refusing every read: never nil in between, when a seed
    /// read asking would be handed over. Before, the close set it to nil and only then the stop set it.
    func testTheSessionStopNeverLeavesTheTruthTagEmpty() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        reachStageTwo(view, handler)
        StoreSeedLink.against = { $0 == Self.phoneSeed ? "same" : "different" }
        let (l, o, _) = launch(view, handler, build: 2)
        XCTAssertTrue(isLoad(o))
        XCTAssertEqual(StoreSeedLink.truthTag, Self.phoneSeed)
        var seen: [String?] = []
        StoreSeedLink.truthWatch = { seen.append($0) }
        defer { StoreSeedLink.truthWatch = nil }
        l.sessionStopped = { _ in }
        let w = l.writer
        StoreSeedLink.fill?("0ther0ther0ther0")
        let e = expectation(description: "stopped")
        w?.onQueue { _ in DispatchQueue.main.async { DispatchQueue.main.async { e.fulfill() } } }
        wait(for: [e], timeout: 20)
        XCTAssertEqual(seen, [StoreSeedLink.refuseEvery], "the truth tag's values across the stop")
        l.abandon()
        XCTAssertEqual(StoreSeedLink.truthTag, StoreSeedLink.refuseEvery, "a later close changes nothing")
    }

    /// The same, as a thread beside the stop sees it, over many stops.
    func testAThreadBesideManySessionStopsNeverSeesTheTruthTagEmpty() throws {
        final class Box {
            let lock = NSLock(); var trail: [String] = []; var run = true
            func add(_ s: String) { lock.lock(); trail.append(s); lock.unlock() }
            var going: Bool { lock.lock(); defer { lock.unlock() }; return run }
        }
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        reachStageTwo(view, handler)
        StoreSeedLink.against = { $0 == Self.phoneSeed ? "same" : "different" }
        var gaps = 0, stops = 0
        for _ in 0..<16 {
            let (l, o, _) = launch(view, handler, build: 2)
            guard isLoad(o) else { l.abandon(); continue }
            let box = Box()
            let t = Thread {
                var last = "?"
                while box.going { let v = StoreSeedLink.truthTag ?? "nil"; if v != last { last = v; box.add(v) } }
            }
            t.start()
            var stopped = false
            l.sessionStopped = { _ in stopped = true }
            let w = l.writer
            StoreSeedLink.fill?("0ther0ther0ther0")
            let e = expectation(description: "stopped")
            w?.onQueue { _ in DispatchQueue.main.async { DispatchQueue.main.async { e.fulfill() } } }
            wait(for: [e], timeout: 20)
            box.lock.lock(); box.run = false; let trail = box.trail; box.lock.unlock()
            if stopped { stops += 1 }
            if trail.contains("nil") { gaps += 1 }
            l.abandon()
        }
        XCTAssertEqual(stops, 16)
        XCTAssertEqual(gaps, 0, "stops where a thread beside saw no truth tag")
    }

    /// The host's side of the stop screen, as the app gives it, with every call written down.
    private final class StopHost {
        var shown: [(words: String, button: String?)] = []
        var tap: (() -> Void)?
        var lines: [String] = []
        var answers: [StoreStop.Read] = []
        var reads = 0
        var calls: [String] = []
        var onFound: () -> Void = {}
        var onNoSeed: () -> Void = {}
        var onAgain: () -> Void = {}
        func host(stale: @escaping (@escaping () -> Void) -> Void) -> StoreStop.Host {
            StoreStop.Host(
                show: { [unowned self] w, b, t in shown.append((w, b)); tap = t; calls.append("show") },
                line: { [unowned self] in lines.append($0); calls.append("line") },
                readSeed: { [unowned self] answer in
                    reads += 1
                    calls.append("read")
                    let a = answers.isEmpty ? .failed : answers.removeFirst()
                    DispatchQueue.main.async { [unowned self] in
                        if a == .found { onFound() }                  // the seed's side heard the words
                        answer(a)
                    }
                },
                noSeed: { [unowned self] in calls.append("noSeed"); onNoSeed() },
                markStale: { [unowned self] then in calls.append("stale"); stale(then) },
                pageGone: { [unowned self] in calls.append("pageGone") },
                again: { [unowned self] in calls.append("again"); onAgain() })
        }
    }

    /// Taps the stop screen's button and waits for what it does to settle.
    private func tapStop(_ h: StopHost) {
        h.tap?()
        let e = expectation(description: "settled")
        DispatchQueue.main.async { DispatchQueue.main.async { DispatchQueue.main.async { e.fulfill() } } }
        wait(for: [e], timeout: 20)
        StoreLaunch.openQueue.sync {}
        let f = expectation(description: "answered")
        DispatchQueue.main.async { f.fulfill() }
        wait(for: [f], timeout: 20)
    }

    /// The stop a session's read leaves, then CHECK. A read that fails says why and what to do and decides nothing.
    /// A read that answers no seed at all is told to the seed's side and the launch runs again: the seedChanged stop
    /// with START EMPTY, which makes an untagged empty wallet. Before, both gave the same line and no way out.
    func testCheckThatFindsNoSeedOffersStartEmptyAndAFailedReadSaysWhy() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        reachStageTwo(view, handler)
        StoreSeedLink.against = { _ in "none" }
        StoreSeedLink.known = { nil }
        let (l, _, _) = launch(view, handler, build: 2)
        l.sessionStopped = { _ in }
        let w = l.writer
        StoreSeedLink.fill?("0ther0ther0ther0")
        let e = expectation(description: "stopped")
        w?.onQueue { _ in DispatchQueue.main.async { DispatchQueue.main.async { e.fulfill() } } }
        wait(for: [e], timeout: 20)
        l.abandon()

        let (n, on, _) = launch(view, handler, build: 2)
        XCTAssertEqual(stopWords(on), StoreLaunch.stopWords("seedUnknown"))
        let h = StopHost()
        let stop = StoreStop(launch: n, host: h.host(stale: { $0() }))
        stop.show(StoreLaunch.stopWords("seedUnknown"))
        XCTAssertEqual(h.shown.last?.button, "CHECK")
        // the read fails: the line says why and what to do, and nothing else happens
        h.answers = [.failed]
        tapStop(h)
        XCTAssertEqual(h.lines, [StoreStop.checkFailedLine])
        XCTAssertTrue(StoreStop.checkFailedLine.contains("passcode"), "the line says to set a passcode")
        XCTAssertTrue(StoreStop.checkFailedLine.contains("CHECK"))
        XCTAssertEqual(h.calls, ["show", "read", "line"], "a failed read is never taken as no seed")
        // the read answers no seed at all
        h.onNoSeed = { StoreSeedLink.against = { _ in "different" } }       // as StoreSeedTag.seenNone makes it
        h.answers = [.absent]
        tapStop(h)
        XCTAssertEqual(Array(h.calls.suffix(3)), ["read", "noSeed", "again"])
        let (m, om, _) = launch(view, handler, build: 2)          // the launch run again
        XCTAssertEqual(stopWords(om), StoreLaunch.stopWords("seedChanged"))
        XCTAssertEqual(m.stopButton, "START EMPTY")
        XCTAssertEqual(m.startEmptyStage, 2)
        // START EMPTY: the read before it finds no seed again, so the new wallet waits for the seed this build makes
        let h2 = StopHost()
        var stale = 0
        let stop2 = StoreStop(launch: m, host: h2.host(stale: { stale += 1; $0() }))
        stop2.show(StoreLaunch.stopWords("seedChanged"))
        XCTAssertEqual(h2.shown.last?.button, "START EMPTY")
        XCTAssertTrue(m.startEmptyNeedsRead)
        h2.answers = [.absent]
        let made = expectation(description: "made")
        h2.onAgain = { made.fulfill() }
        h2.tap?()
        wait(for: [made], timeout: 20)
        XCTAssertEqual(h2.calls, ["show", "read", "stale", "again"])
        XCTAssertEqual(stale, 1)
        XCTAssertEqual(setAsideWallets, 1, "the wallet of the file's words is kept, set aside")
        XCTAssertNil(fileNow()?.tag, "no seed: untagged, until the seed this build makes")
        XCTAssertEqual(fileNow()?.reached, 2)
        _ = (stop, stop2)
    }

    /// No seed on the phone over a rolled-back old store holding money: the launch run again gives two wallets, with
    /// no button, never START EMPTY over the money in the old store.
    func testCheckThatFindsNoSeedOverAnOldStoreWithMoneyIsTwoWallets() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        reachStageTwo(view, handler)
        js(view, "localStorage.clear(); return true;")
        seedOld(view, wallet)                                     // money, no tombstone
        StoreSeedLink.known = { nil }
        StoreSeedLink.against = { _ in "unknown" }
        let (l, o, _) = launch(view, handler, build: 2)
        XCTAssertEqual(stopWords(o), StoreLaunch.stopWords("seedUnknown"))
        let h = StopHost()
        let stop = StoreStop(launch: l, host: h.host(stale: { $0() }))
        stop.show(StoreLaunch.stopWords("seedUnknown"))
        h.onNoSeed = { StoreSeedLink.against = { _ in "different" } }
        h.answers = [.absent]
        tapStop(h)
        XCTAssertEqual(h.calls, ["show", "read", "noSeed", "again"])
        let (m, om, _) = launch(view, handler, build: 2)          // the launch run again
        XCTAssertEqual(stopWords(om), StoreLaunch.stopWords("twoWallets"))
        XCTAssertNil(m.stopButton)
        XCTAssertEqual(setAsideWallets, 0)
        _ = stop
    }

    /// CHECK whose read finds the words runs the launch again, and nothing else.
    func testCheckThatReadsTheWordsRunsTheLaunchAgain() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        reachStageTwo(view, handler)
        StoreSeedLink.known = { nil }
        StoreSeedLink.against = { _ in "unknown" }
        let (l, _, _) = launch(view, handler, build: 2)
        XCTAssertEqual(l.stopButton, "CHECK")
        let h = StopHost()
        let stop = StoreStop(launch: l, host: h.host(stale: { $0() }))
        stop.show("words")
        h.answers = [.found]
        tapStop(h)
        XCTAssertEqual(h.calls, ["show", "read", "again"])
        XCTAssertEqual(h.reads, 1)
        _ = stop
    }

    /// START EMPTY: no read where the tag is known; a read that fails changes nothing and says so; a read that
    /// finds the words tags the new wallet; a failed START EMPTY says so. The stop with no button shows none.
    func testStartEmptyReadsOnlyWhenItMustAndAFailedReadChangesNothing() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        reachStageTwo(view, handler)
        js(view, "localStorage.setItem(followKey, 'stale'); return true;", WebStore.storeArguments())
        try damageTheFile()
        StoreSeedLink.known = { nil }
        let (l, o, _) = launch(view, handler, build: 2)
        XCTAssertEqual(stopWords(o), StoreLaunch.stopWords("damaged"))
        let h = StopHost()
        let stop = StoreStop(launch: l, host: h.host(stale: { $0() }))
        stop.show("words")
        XCTAssertEqual(h.shown.last?.button, "START EMPTY")
        h.answers = [.failed]
        tapStop(h)
        XCTAssertEqual(h.calls, ["show", "read", "line"])
        XCTAssertEqual(h.lines, [StoreStop.startEmptyReadFailedLine])
        XCTAssertEqual(setAsideWallets, 0)
        // the read found the words: the seed's side heard them, so the tag is known now
        h.answers = [.found]
        h.onFound = { StoreSeedLink.known = { Self.phoneSeed } }
        let made = expectation(description: "made")
        h.onAgain = { made.fulfill() }
        h.tap?()
        wait(for: [made], timeout: 20)
        XCTAssertEqual(Array(h.calls.suffix(3)), ["read", "stale", "again"])
        XCTAssertEqual(fileNow()?.tag, Self.phoneSeed)
        XCTAssertEqual(setAsideWallets, 1)

        // the tag known already: no read at all
        setUpForAnotherPhone()
        StoreSeedLink.known = { Self.phoneSeed }
        let (v2, w2, h2v) = webView()
        loadCheck(v2, w2)
        reachStageTwo(v2, h2v)
        js(v2, "localStorage.setItem(followKey, 'stale'); return true;", WebStore.storeArguments())
        try damageTheFile()
        let (k, ok, _) = launch(v2, h2v, build: 2)
        XCTAssertEqual(stopWords(ok), StoreLaunch.stopWords("damaged"))
        let g = StopHost()
        let stopK = StoreStop(launch: k, host: g.host(stale: { $0() }))
        stopK.show("words")
        let done = expectation(description: "made")
        g.onAgain = { done.fulfill() }
        g.tap?()
        wait(for: [done], timeout: 20)
        XCTAssertEqual(g.calls, ["show", "stale", "again"])
        XCTAssertEqual(g.reads, 0)

        // START EMPTY that cannot be done (the stop it was for is gone): the line, and the launch is not run again
        let (z, oz, _) = launch(v2, h2v, build: 2)
        XCTAssertTrue(isLoad(oz))
        let gz = StopHost()
        let stopZ = StoreStop(launch: z, host: gz.host(stale: { $0() }))
        stopZ.show("words")
        XCTAssertNil(gz.shown.last?.button, "a launch with no stop shows no button")
        stopZ.startEmpty()
        let settle = expectation(description: "settled")
        DispatchQueue.main.async { DispatchQueue.main.async { settle.fulfill() } }
        wait(for: [settle], timeout: 20)
        XCTAssertEqual(gz.calls, ["show", "stale", "line"])
        XCTAssertEqual(gz.lines, [StoreStop.startEmptyFailedLine])
        z.abandon()
        _ = (stop, stopK)
    }

    /// The session stop as the host is wired: the page goes first, then the stop with START EMPTY; a stop of a launch
    /// that is no longer the host's changes nothing.
    func testTheSessionStopTakesThePageAwayThenShowsTheStop() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        reachStageTwo(view, handler)
        StoreSeedLink.against = { _ in "none" }
        StoreSeedLink.known = { nil }
        for current in [true, false] {
            let (l, o, _) = launch(view, handler, build: 2)
            XCTAssertTrue(isLoad(o))
            let h = StopHost()
            let stop = StoreStop(launch: l, host: h.host(stale: { $0() }))
            stop.wire(current: { current })
            let w = l.writer
            StoreSeedLink.fill?("0ther0ther0ther0")
            let e = expectation(description: "stopped")
            w?.onQueue { _ in DispatchQueue.main.async { DispatchQueue.main.async { e.fulfill() } } }
            wait(for: [e], timeout: 20)
            if current {
                XCTAssertEqual(h.calls, ["pageGone", "show"])
                XCTAssertEqual(h.shown.last?.words, StoreLaunch.stopWords("seedChanged"))
                XCTAssertEqual(h.shown.last?.button, "START EMPTY")
            } else {
                XCTAssertEqual(h.calls, [], "an older launch's stop")
            }
            l.abandon()
            // the read kept is forgotten before the next pass
            StoreLaunch.openQueue.sync {}
            if case .good(let s) = NativeStore.open(folder: folder) { try s.setMeta(["seedReadOther": nil]); s.close() }
            _ = stop
        }
    }

    // MARK: A new wallet at stage 2 or 3

    /// A phone as new: the install's first launch or not, a seed or its note in the keychain or not. Put back after.
    private func newPhone(firstLaunch: Bool, seedKept: Bool) {
        StoreLaunch.firstLaunch = firstLaunch
        StoreSeedLink.seedKept = { seedKept }
        StoreSeedLink.known = { nil }
        addTeardownBlock {
            StoreLaunch.firstLaunch = false
            StoreSeedLink.seedKept = { true }
        }
    }

    /// L1, then the new wallet's road (StoreLaunch.startNew) as the host runs it before any check page.
    private func startNew(_ view: WKWebView, _ handler: WebSchemeHandler, build: Int, oldEmpty: Bool = true) -> (StoreLaunch, StoreLaunch.Outcome?, [String]) {
        let l = StoreLaunch(folder: folder, defaults: defaults)
        l.build = build
        var lines: [String] = []
        l.log = { lines.append($0) }
        let opened = expectation(description: "opened")
        l.begin()
        l.whenOpened { opened.fulfill() }
        wait(for: [opened], timeout: 20)
        var outcome: StoreLaunch.Outcome?
        let done = expectation(description: "new wallet or not")
        l.startNew(oldEmpty: oldEmpty, webView: view) { outcome = $0; done.fulfill() }
        wait(for: [done], timeout: 30)
        if case .load? = outcome { l.preparePage(webView: view, server: handler) }
        drain(l)
        return (l, outcome, lines)
    }

    private func meta(_ l: StoreLaunch, _ key: String) -> String? {
        var v: String?
        l.writer?.queue.sync { v = l.store?.meta(key) }
        return v
    }

    func testANewPhoneAtStageThreeStartsOnTheFileFromTheFirstLaunch() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)                          // only to look at WebKit's store: nothing must be written there
        newPhone(firstLaunch: true, seedKept: true)      // the flag alone says new (a reinstall's old note may be left)
        let (l, o, lines) = startNew(view, handler, build: 3)
        guard case .load? = o else { return XCTFail("not a new wallet: \(lines)") }
        XCTAssertEqual(l.plan?.genesis, true)
        XCTAssertEqual(l.mode, 3, "mode 3 from the first launch")
        XCTAssertEqual(l.store?.reached, 3)
        XCTAssertEqual(NativeStore.readHint(folder: folder), 3, "the hint is written beside the file")
        XCTAssertNil(l.store?.seedTag, "no seed yet: the tag is filled at the first seed")
        XCTAssertEqual(meta(l, "startedEmpty"), nil)
        XCTAssertEqual(said(l), "a new wallet, started on the file at stage 3")
        XCTAssertEqual(oldStore(view), [:], "nothing written to WebKit's store: no mark, no tombstone, no follow, no kept keys")
        XCTAssertNotNil(l.link)
        XCTAssertTrue(handler.storeScriptArmed)
        XCTAssertTrue(view.configuration.userContentController.userScripts.contains { $0.source.contains("\"mode\":3") })
        XCTAssertNil(StoreSeedLink.truthTag, "a file with no tag publishes none")
        // the first seed made: the file takes its tag in the same step
        StoreSeedLink.sink?("a1b2c3d4e5f60718")
        drain(l)
        XCTAssertEqual(tagNow(l), "a1b2c3d4e5f60718")
        // money written in this session lands in the file only (with the schema row the page writes first)
        l.writer?.onQueue { st in try? st.put([.init(key: "foxy.cashu.log", value: "[{\"dir\":\"in\",\"sats\":8}]"), .init(key: "foxy.schema", value: "2")]) }
        drain(l)
        XCTAssertEqual(fileRows(l)["foxy.cashu.log"], "[{\"dir\":\"in\",\"sats\":8}]")
        XCTAssertEqual(oldStore(view), [:])
        l.abandon()

        // the next launch is an ordinary one of a stage 3 phone: the same file, mode 3, no stop
        StoreLaunch.firstLaunch = false
        StoreSeedLink.seedKept = { true }
        StoreSeedLink.known = { "a1b2c3d4e5f60718" }
        StoreSeedLink.against = { $0 == "a1b2c3d4e5f60718" ? "same" : "different" }
        let (l2, o2, lines2) = launch(view, handler, build: 3)
        XCTAssertTrue(isLoad(o2), "\(lines2)")
        XCTAssertEqual(l2.mode, 3)
        XCTAssertEqual(fileRows(l2)["foxy.cashu.log"], "[{\"dir\":\"in\",\"sats\":8}]", "the wallet is the file's")
        XCTAssertNil(oldStore(view)["foxy.cashu.log"], "and never WebKit's")
        l2.abandon()
    }

    func testANewPhoneAtStageTwoStartsInModeTwoWithNoSpare() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        newPhone(firstLaunch: true, seedKept: false)
        let (l, o, lines) = startNew(view, handler, build: 2)
        guard case .load? = o else { return XCTFail("not a new wallet: \(lines)") }
        XCTAssertEqual(l.mode, 2)
        XCTAssertEqual(l.store?.reached, 2)
        XCTAssertEqual(NativeStore.readHint(folder: folder), 2)
        XCTAssertEqual(oldStore(view), [:], "no tombstone and no follow: the page's spare follows nothing")
        l.abandon()
    }

    /// A backup put on a new phone brings the install marker (so not the first launch) and neither the seed, its note,
    /// the file, its hint nor WebKit's store (all kept out of backups or to this phone): a new wallet.
    func testABackupPutOnANewPhoneIsANewWallet() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        newPhone(firstLaunch: false, seedKept: false)
        let (l, o, lines) = startNew(view, handler, build: 3)
        guard case .load? = o else { return XCTFail("not a new wallet: \(lines)") }
        XCTAssertEqual(l.store?.reached, 3)
        XCTAssertEqual(oldStore(view), [:])
        l.abandon()
    }

    /// Stage 1 is what ships: a new phone runs as before, the old store the truth, a file made only by the launch
    /// after the check.
    func testAtStageOneANewPhoneRunsAsBefore() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        newPhone(firstLaunch: true, seedKept: false)
        let (l0, o0, _) = startNew(view, handler, build: 1)
        XCTAssertNil(o0, "never a new wallet at stage 1")
        XCTAssertFalse(l0.mayStartNew, "and the host loads the check page at once, as before")
        StoreLaunch.openQueue.sync {}
        XCTAssertFalse(NativeStore.exists(in: folder), "nothing made")
        XCTAssertNil(NativeStore.readHint(folder: folder))
        l0.abandon()
        let (l, o, _) = launch(view, handler)
        XCTAssertTrue(isLoad(o))
        XCTAssertEqual(l.mode, 1)
        XCTAssertEqual(l.store?.reached, 1)
        XCTAssertEqual(said(l), "first copy made")
        l.abandon()
    }

    /// At stage 2 or 3 a missing file with no hint on a phone that is not new (a seed or its note there) is not a new
    /// wallet: no file made by this road, and the launch after the check takes the road it always took.
    func testASeedOnThePhoneIsNeverANewWallet() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        for build in [2, 3] {
            newPhone(firstLaunch: false, seedKept: true)
            let (l0, o0, _) = startNew(view, handler, build: build)
            XCTAssertNil(o0, "stage \(build)")
            XCTAssertFalse(l0.mayStartNew)
            StoreLaunch.openQueue.sync {}
            XCTAssertFalse(NativeStore.exists(in: folder), "stage \(build): nothing made")
            l0.abandon()
        }
        seedOld(view, wallet)
        let (l, o, _) = launch(view, handler, build: 3)
        XCTAssertTrue(isLoad(o))
        XCTAssertEqual(l.mode, 1, "the copy from the old store, as before")
        XCTAssertEqual(fileRows(l), wallet)
        XCTAssertNil(NativeStore.readHint(folder: folder))
        l.abandon()
    }

    func testAHintOrSomethingInWebKitsStoresIsNeverANewWallet() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        newPhone(firstLaunch: true, seedKept: false)
        // something in one of WebKit's stores
        let (l1, o1, _) = startNew(view, handler, build: 3, oldEmpty: false)
        XCTAssertNil(o1)
        StoreLaunch.openQueue.sync {}
        XCTAssertFalse(NativeStore.exists(in: folder))
        l1.abandon()
        // a hint beside a missing file: the phone had reached 2 or 3
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        for h in [0, 3] {
            NativeStore.writeHint(folder: folder, reached: h)
            let (l2, o2, _) = startNew(view, handler, build: 3)
            XCTAssertNil(o2, "hint \(h)")
            StoreLaunch.openQueue.sync {}
            XCTAssertFalse(NativeStore.exists(in: folder), "hint \(h)")
            l2.abandon()
        }
        let (_, o3, _) = launch(view, handler, build: 3)
        XCTAssertEqual(stopWords(o3), StoreLaunch.stopWords("damaged"), "the stop it always was")
        XCTAssertEqual(oldStore(view), [:])
    }

    func testAPhoneIsAskedWhetherItMayBeNewOnlyAtStageTwoOrThree() {
        addTeardownBlock { StoreLaunch.firstLaunch = false; StoreSeedLink.seedKept = { true } }
        let l = StoreLaunch(folder: folder, defaults: defaults)
        for build in 1...3 { for first in [false, true] { for kept in [false, true] {
            l.build = build
            StoreLaunch.firstLaunch = first
            StoreSeedLink.seedKept = { kept }
            XCTAssertEqual(l.mayStartNew, build >= 2 && (first || !kept), "build \(build) first \(first) kept \(kept)")
        } } }
    }

    // MARK: A new wallet's later launches

    /// The launches after the first of a phone a new wallet started on the file: not the first launch any more, the
    /// seed on the phone and vouched for.
    private func laterLaunches(tag: String) {
        StoreLaunch.firstLaunch = false
        StoreSeedLink.seedKept = { true }
        StoreSeedLink.known = { tag }
        StoreSeedLink.against = { $0 == tag ? "same" : ($0 == nil || $0 == "" ? "none" : "different") }
    }

    /// A new wallet at stage 3, then launches 2 to 5 with WebKit's stores still empty: each opens the file in mode 3
    /// before any check page, and nothing at all is written to WebKit's store (no mark, tombstone, follow or kept key).
    func testANewWalletsLaterLaunchesNeverTouchTheOldStore() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)                          // only to look at WebKit's store
        newPhone(firstLaunch: true, seedKept: false)
        let (l, o, lines) = startNew(view, handler, build: 3)
        guard case .load? = o else { return XCTFail("not a new wallet: \(lines)") }
        XCTAssertEqual(meta(l, "startedNew"), "1", "the file says a new wallet started it")
        let tag = "a1b2c3d4e5f60718"
        StoreSeedLink.sink?(tag)
        l.writer?.onQueue { st in try? st.put([.init(key: "foxy.cashu.log", value: "[{\"dir\":\"in\",\"sats\":8}]"), .init(key: "foxy.schema", value: "2")]) }
        drain(l)
        l.abandon()
        laterLaunches(tag: tag)
        for n in 2...5 {
            let ahead = StoreLaunch(folder: folder, defaults: defaults)
            ahead.build = 3
            XCTAssertFalse(ahead.mayStartNew, "launch \(n): not a new phone")
            XCTAssertTrue(ahead.waitsBeforeCheck, "launch \(n): the host waits for the file and the scan, no check page first")
            let (ln, on, linesN) = startNew(view, handler, build: 3)
            guard case .load? = on else { return XCTFail("launch \(n): not opened before a check page: \(linesN)") }
            XCTAssertEqual(ln.mode, 3, "launch \(n)")
            XCTAssertEqual(ln.checkKind, "none", "launch \(n)")
            XCTAssertEqual(ln.store?.reached, 3, "launch \(n)")
            XCTAssertEqual(fileRows(ln)["foxy.cashu.log"], "[{\"dir\":\"in\",\"sats\":8}]", "launch \(n)")
            XCTAssertEqual(tagNow(ln), tag, "launch \(n)")
            XCTAssertNotNil(ln.link, "launch \(n)")
            XCTAssertTrue(handler.storeScriptArmed, "launch \(n)")
            XCTAssertTrue(view.configuration.userContentController.userScripts.contains { $0.source.contains("\"mode\":3") }, "launch \(n)")
            XCTAssertEqual(oldStore(view), [:], "launch \(n): nothing written to WebKit's store")
            ln.abandon()
        }
        XCTAssertEqual(NativeStore.readHint(folder: folder), 3)
    }

    /// A new wallet at stage 2: its later launches run mode 2 with no spare and write nothing to WebKit's store; a
    /// stage 3 build then commits reached 3 and runs mode 3, with nothing to clear and still nothing written there.
    func testANewWalletAtStageTwoMovesToThreeWithoutTouchingTheOldStore() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        newPhone(firstLaunch: true, seedKept: false)
        let (l, o, lines) = startNew(view, handler, build: 2)
        guard case .load? = o else { return XCTFail("not a new wallet: \(lines)") }
        let tag = "b1b2c3d4e5f60718"
        StoreSeedLink.sink?(tag)
        drain(l)
        l.abandon()
        laterLaunches(tag: tag)
        let (l2, o2, lines2) = startNew(view, handler, build: 2)
        guard case .load? = o2 else { return XCTFail("launch 2: not opened before a check page: \(lines2)") }
        XCTAssertEqual(l2.mode, 2)
        XCTAssertEqual(l2.store?.reached, 2)
        XCTAssertEqual(oldStore(view), [:], "no tombstone and no follow")
        l2.abandon()
        let (l3, o3, lines3) = startNew(view, handler, build: 3)
        guard case .load? = o3 else { return XCTFail("launch 3: not opened before a check page: \(lines3)") }
        XCTAssertFalse(lines3.contains { $0.hasPrefix("the old store cleared") }, "no clearing run in WebKit's store: \(lines3)")
        XCTAssertEqual(l3.mode, 3)
        XCTAssertEqual(l3.store?.reached, 3, "reached 3 committed")
        XCTAssertEqual(NativeStore.readHint(folder: folder), 3)
        XCTAssertEqual(oldStore(view), [:], "nothing cleared because nothing was there, and nothing written")
        l3.abandon()
        let (l4, o4, _) = startNew(view, handler, build: 3)
        XCTAssertTrue(o4.map(isLoad) ?? false)
        XCTAssertEqual(l4.mode, 3)
        XCTAssertEqual(oldStore(view), [:])
        l4.abandon()
    }

    /// A phone a new wallet started on, put back to an older version that took money into WebKit's store: that store
    /// is not empty, so the launch takes the check and the roads it always took. Under the same words the launch brings
    /// it in (the record in the file), under other words two wallets; the old store is left as it is either way.
    func testANewWalletWhoseOldStoreTookMoneyLaterTakesTheStopsAsBefore() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        newPhone(firstLaunch: true, seedKept: false)
        let (l, o, lines) = startNew(view, handler, build: 3)
        guard case .load? = o else { return XCTFail("not a new wallet: \(lines)") }
        let tag = "c1b2c3d4e5f60718"
        StoreSeedLink.sink?(tag)
        drain(l)
        l.abandon()
        laterLaunches(tag: tag)
        seedOld(view, wallet)                            // an older version took money into WebKit's store
        let (l2, o2, _) = startNew(view, handler, build: 3, oldEmpty: false)
        XCTAssertNil(o2, "not without the check: the old store holds something")
        l2.abandon()
        let (l3, o3, lines3) = launch(view, handler, build: 3)
        XCTAssertTrue(isLoad(o3), "\(lines3)")
        XCTAssertEqual(l3.plan?.bringInNow, true)
        XCTAssertNotNil(fileRows(l3)[StoreStages.bringInKey], "the record for the page")
        l3.abandon()
        XCTAssertEqual(oldStore(view), wallet, "left exactly as it is")
        StoreSeedLink.against = { _ in "different" }
        let (_, o4, _) = launch(view, handler, build: 3)
        XCTAssertEqual(stopWords(o4), StoreLaunch.stopWords("twoWallets"))
        XCTAssertEqual(oldStore(view), wallet)
    }

    /// An older version that wrote only its intro: the old store is not empty, so the check and the tombstone's road,
    /// as for any stage 3 file whose old store came back.
    func testANewWalletWhoseOldStoreHoldsAnIntroTakesTheTombstoneAsBefore() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        newPhone(firstLaunch: true, seedKept: false)
        let (l, o, _) = startNew(view, handler, build: 3)
        XCTAssertTrue(o.map(isLoad) ?? false)
        let tag = "d1b2c3d4e5f60718"
        StoreSeedLink.sink?(tag)
        l.writer?.onQueue { st in try? st.put([.init(key: "foxy.schema", value: "2")]) }     // the page's first row
        drain(l)
        l.abandon()
        laterLaunches(tag: tag)
        seedOld(view, ["foxy.intro.seen": "1"])
        let (l2, o2, _) = startNew(view, handler, build: 3, oldEmpty: false)
        XCTAssertNil(o2)
        l2.abandon()
        let (l3, o3, _) = launch(view, handler, build: 3)
        XCTAssertTrue(isLoad(o3))
        XCTAssertEqual(l3.mode, 3)
        XCTAssertEqual(l3.plan?.rewriteTombstone, true, "the tombstone's road, as before")
        XCTAssertEqual(l3.plan?.oldUntouched, false)
        XCTAssertEqual(oldStore(view)["foxy.intro.seen"], "1")
        l3.abandon()
    }

    /// When the host loaded the check page all the same (its sign for the next launch lost), a new wallet's file over
    /// empty stores is still not checked and nothing is written to WebKit's store; the export only reads it. With the
    /// scan seeing something there, the check and the roads as before.
    func testANewWalletsFileWithTheCheckPageLoadedStillWritesNothingThere() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        newPhone(firstLaunch: true, seedKept: false)
        let (l, o, _) = startNew(view, handler, build: 3)
        XCTAssertTrue(o.map(isLoad) ?? false)
        let tag = "e1b2c3d4e5f60718"
        StoreSeedLink.sink?(tag)
        l.writer?.onQueue { st in try? st.put([.init(key: "foxy.schema", value: "2")]) }
        drain(l)
        l.abandon()
        laterLaunches(tag: tag)
        defaults.removeObject(forKey: StoreLaunch.startedNewKey)
        XCTAssertFalse(StoreLaunch(folder: folder, defaults: defaults).waitsBeforeCheck, "the host loads the check page at once")
        let (l2, o2, _) = launch(view, handler, build: 3, between: { l in
            l.oldSeenEmpty = true
            XCTAssertEqual(l.checkKind, "none", "no check, no mark")
        })
        XCTAssertTrue(isLoad(o2))
        XCTAssertEqual(l2.plan?.oldUntouched, true)
        XCTAssertEqual(l2.mode, 3)
        XCTAssertEqual(oldStore(view), [:])
        XCTAssertTrue(defaults.bool(forKey: StoreLaunch.startedNewKey), "the sign is back for the next launch")
        l2.abandon()
        // the scan said empty but the store was written since (the read at the launch finds it): as before
        seedOld(view, ["foxy.intro.seen": "1"])
        let (l3, o3, _) = launch(view, handler, build: 3, between: { $0.oldSeenEmpty = true })
        XCTAssertTrue(isLoad(o3))
        XCTAssertEqual(l3.plan?.oldUntouched, false)
        XCTAssertEqual(l3.plan?.rewriteTombstone, true)
        XCTAssertFalse(defaults.bool(forKey: StoreLaunch.startedNewKey), "no sign: the next launch loads the check page at once")
        l3.abandon()
        // the scan finds something: the check about the spare, as for any stage 3 file
        let (l4, _, _) = launch(view, handler, build: 3, between: { l in
            l.oldSeenEmpty = false
            XCTAssertEqual(l.checkKind, "spare")
        })
        XCTAssertEqual(l4.plan?.oldUntouched, false)
        l4.abandon()
    }

    /// A file no new wallet started is never opened without the check, whatever the scan says.
    func testOnlyANewWalletsFileSkipsTheCheck() throws {
        let (view, waiter, handler) = webView()
        loadCheck(view, waiter)
        reachStageThree(view, handler)
        js(view, "localStorage.clear(); return true;")    // WebKit's store lost
        let (l, o, _) = startNew(view, handler, build: 3)
        XCTAssertNil(o, "not a new wallet's file: the check page, as before")
        XCTAssertNil(l.plan, "nothing decided or done without the check")
        l.abandon()
        XCTAssertFalse(StoreLaunch(folder: folder, defaults: defaults).waitsBeforeCheck)
    }
}
