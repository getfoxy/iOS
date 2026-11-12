import XCTest
import WebKit
import SQLite3
import LocalAuthentication
#if canImport(FoxyWebStore)
@testable import FoxyWebStore
@testable import Foxy
#else
@testable import Foxy
#endif

/// The launch where a store comes back without what vouched for it: an old store without its tombstone holding money
/// the file lacks, a file on a phone without its seed, a copy left alone with the money at stage 1, a store a newer
/// build wrote; and the launch's own housekeeping (the open's deadline, the free-space floor, the tag written off the
/// main queue, the record of a move to the phone, the order of the offer's steps, the label of a change made by
/// another version). The real SeedStore on a keychain of the test's own, the real note, a real web view on the check
/// page and a file in a temporary folder, as StoreSeedWireTests runs them. Runs in FoxyTests and in tools/nativetests.
final class StoreLaunchGuardTests: XCTestCase {

    private let wordsA = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
    private let wordsB = "legal winner thank year wave sausage worth useful legal winner thank yellow"

    private final class Memory {
        var items: [String: (data: Data, date: Date)] = [:]
        var clock = Date(timeIntervalSince1970: 3_000)
        func calls() -> SeedStore.Calls {
            func account(_ q: CFDictionary) -> String { ((q as NSDictionary)[kSecAttrAccount as String] as? String) ?? "" }
            return SeedStore.Calls(
                update: { q, change in
                    let k = account(q)
                    guard self.items[k] != nil, let d = (change as NSDictionary)[kSecValueData as String] as? Data else { return errSecItemNotFound }
                    self.clock += 1; self.items[k] = (d, self.clock); return errSecSuccess
                },
                add: { q in
                    let k = account(q)
                    guard self.items[k] == nil, let d = (q as NSDictionary)[kSecValueData as String] as? Data else { return errSecDuplicateItem }
                    self.clock += 1; self.items[k] = (d, self.clock); return errSecSuccess
                },
                delete: { q in self.items.removeValue(forKey: account(q)) == nil ? errSecItemNotFound : errSecSuccess },
                copy: { q, out in
                    let k = account(q)
                    guard let item = self.items[k] else { return errSecItemNotFound }
                    if ((q as NSDictionary)[kSecReturnData as String] as? Bool) == true { out?.pointee = item.data as CFData; return errSecSuccess }
                    out?.pointee = [kSecAttrModificationDate as String: item.date] as CFDictionary
                    return errSecSuccess
                })
        }
        /// A build that keeps no note writes a seed item: its words, a new date, no hook.
        func olderBuildWrites(_ words: String, key: String = SeedStore.protectedKey) {
            clock += 1
            items[key] = (Data(words.utf8), clock)
        }
    }

    private var memory = Memory()
    private var savedCalls = SeedStore.systemCalls
    private var savedKeychain: StoreSeedTag.Keychain!
    private var temp: URL!
    private var defaults: UserDefaults!
    private var suite = ""
    private var savedDeadline: TimeInterval = 5

    override func setUpWithError() throws {
        memory = Memory()
        savedCalls = SeedStore.calls
        savedKeychain = StoreSeedTag.keychain
        savedDeadline = StoreLaunch.openDeadline
        SeedStore.calls = memory.calls()
        StoreSeedTag.keychain = .init(stamp: StoreSeedTag.liveStamp, read: StoreSeedTag.liveRead, write: StoreSeedTag.liveWrite)
        StoreSeedTag.forgetForTests()
        // WebHostController.wireStoreSeed, line for line
        StoreSeedTag.install()
        StoreSeedLink.against = { StoreSeedTag.against(fileTag: $0) }
        StoreSeedLink.known = { StoreSeedTag.current() }
        StoreSeedTag.sink = { StoreSeedLink.sink?($0) }
        StoreSeedTag.fill = { StoreSeedLink.fill?($0) }
        StoreSeedTag.truth = { StoreSeedLink.truthTag }
        temp = FileManager.default.temporaryDirectory.appendingPathComponent("storeguard-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
        suite = "storeguard-" + UUID().uuidString
        defaults = UserDefaults(suiteName: suite)
    }

    /// Every open, close and set-aside queued so far done, with the main queue served meanwhile (an open asks the main
    /// queue whether the phone is unlocked, so waiting with `openQueue.sync` on main would never end).
    private func drainOpens() {
        let done = expectation(description: "opens")
        StoreLaunch.openQueue.async { DispatchQueue.main.async { done.fulfill() } }
        wait(for: [done], timeout: 30)
    }

    override func tearDownWithError() throws {
        drainOpens()
        StoreLaunch.openPause = nil
        StoreLaunch.openDeadline = savedDeadline
        NativeStore.metaWritten = nil
        try? FileManager.default.removeItem(at: temp)
        UserDefaults().removePersistentDomain(forName: suite)
        SeedStore.calls = savedCalls
        StoreSeedTag.keychain = savedKeychain
        StoreSeedTag.sink = nil; StoreSeedTag.fill = nil; StoreSeedTag.truth = nil
        SeedEnvironment.seedRefused = nil
        StoreSeedLink.truthTag = nil
        SeedStore.seedItemWritten = nil; SeedStore.seedItemDeleted = nil
        SeedEnvironment.seedSeen = nil; SeedEnvironment.seedChanged = nil
        StoreSeedLink.against = { _ in "none" }
        StoreSeedLink.known = { nil }
        StoreSeedLink.sink = nil; StoreSeedLink.fill = nil
        StoreSeedTag.forgetForTests()
    }

    private final class Waiter: NSObject, WKNavigationDelegate {
        var finished: (() -> Void)?
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finished?() }
    }

    private func checkView() -> (WKWebView, WebSchemeHandler) {
        let handler = WebSchemeHandler(root: { [temp] in temp! })
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.setURLSchemeHandler(handler, forURLScheme: WebStore.scheme)
        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 100, height: 100), configuration: config)
        let waiter = Waiter()
        view.navigationDelegate = waiter
        let done = expectation(description: "check page")
        waiter.finished = { waiter.finished = nil; done.fulfill() }
        view.load(URLRequest(url: WebStore.checkURL))
        wait(for: [done], timeout: 20)
        objc_setAssociatedObject(view, "w", waiter, .OBJC_ASSOCIATION_RETAIN)
        return (view, handler)
    }

    private var folder: URL { temp.appendingPathComponent("FoxyStore", isDirectory: true) }

    private struct Run {
        var launch: StoreLaunch
        var outcome: StoreLaunch.Outcome
        var lines: [String]
    }

    private func launch(_ view: WKWebView, _ handler: WebSchemeHandler, build: Int = 2, cold: Bool = true,
                        configure: ((StoreLaunch) -> Void)? = nil) -> Run {
        if cold { StoreSeedTag.forgetForTests() }
        let l = StoreLaunch(folder: folder, defaults: defaults)
        l.build = build
        l.newProcess = true
        var lines: [String] = []
        l.log = { lines.append($0) }
        configure?(l)
        let opened = expectation(description: "opened")
        l.begin()
        l.whenOpened { opened.fulfill() }
        wait(for: [opened], timeout: 20)
        var outcome: StoreLaunch.Outcome?
        let done = expectation(description: "decided")
        l.afterCheck(in: view) { outcome = $0; done.fulfill() }
        wait(for: [done], timeout: 30)
        if case .load? = outcome { l.preparePage(webView: view, server: handler) }
        if let w = l.writer {
            let q = expectation(description: "queue")
            w.onQueue { _ in DispatchQueue.main.async { DispatchQueue.main.async { q.fulfill() } } }
            wait(for: [q], timeout: 30)
        }
        return Run(launch: l, outcome: outcome ?? .wait, lines: lines)
    }

    @discardableResult
    private func js(_ view: WKWebView, _ body: String, _ args: [String: Any] = [:]) -> Any? {
        let done = expectation(description: "script")
        var out: Any?
        view.callAsyncJavaScript(body, arguments: args, in: nil, in: .page) { r in if case .success(let v) = r { out = v }; done.fulfill() }
        wait(for: [done], timeout: 20)
        return out
    }

    private func oldStore(_ view: WKWebView) -> [String: String] {
        js(view, "var o = {}; for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); o[k] = localStorage.getItem(k); } return o;") as? [String: String] ?? [:]
    }

    private func seedOld(_ view: WKWebView, _ items: [String: String]) {
        js(view, "for (var k in items) localStorage.setItem(k, items[k]); return true;", ["items": items])
    }

    private struct FileState {
        var rows: [String: String]
        var reached: Int
        var tag: String?
        var reports: [String]
        var meta: [String: String]
    }

    private func fileNow(at url: URL? = nil) -> FileState? {
        drainOpens()
        let at = url ?? folder
        guard case .good(let s) = NativeStore.open(folder: at) else { return nil }
        defer { s.close() }
        var rows: [String: String] = [:]
        for r in (try? s.readAll()) ?? [] { rows[r.key as String] = r.value as String }
        var meta: [String: String] = [:]
        for name in [StoreLaunch.readSinceOfferKey, "seedReadOther"] { if let v = s.meta(name) { meta[name] = v } }
        return FileState(rows: rows, reached: s.reached, tag: s.seedTag, reports: s.reports(), meta: meta)
    }

    @discardableResult
    private func sql(_ text: String) -> Int32 {
        drainOpens()
        var db: OpaquePointer?
        guard sqlite3_open(NativeStore.file(in: folder).path, &db) == SQLITE_OK else { return -1 }
        defer { sqlite3_close(db) }
        return sqlite3_exec(db, text, nil, nil, nil)
    }

    private func tag(_ words: String) throws -> String { try XCTUnwrap(StoreSeedTag.tag(try NUT13.seed(mnemonic: words))) }
    private func seed(_ words: String) throws -> NUT13.Seed { try NUT13.seed(mnemonic: words) }
    private func kind(_ o: StoreLaunch.Outcome) -> String {
        switch o {
        case .load: return "load"
        case .wait: return "wait"
        case .stop(let w):
            for k in ["seedChanged", "seedUnknown", "twoWallets", "damaged", "cannotOpen", "newer"] where w == StoreLaunch.stopWords(k) { return k }
            return "stop"
        }
    }

    private let pile = "foxy.cashu.proofs.https://m.test"
    private func proofs(_ sats: [Int]) -> String {
        "[" + sats.map { "{\"amount\":\($0),\"secret\":\"s\($0)\",\"C\":\"02aa\",\"id\":\"00aa\"}" }.joined(separator: ",") + "]"
    }
    private var wallet: [String: String] {
        ["foxy.schema": "2", pile: proofs([8]), "foxy.cashu.log": "[{\"dir\":\"in\",\"sats\":8}]",
         "foxy.store.reserve": String(repeating: "r", count: 200)]
    }

    private func stageTwo(_ view: WKWebView, _ handler: WebSchemeHandler) {
        XCTAssertTrue(SeedStore.saveProtected(wordsA, key: SeedStore.protectedKey, context: LAContext()))
        seedOld(view, wallet)
        for _ in 0..<3 { launch(view, handler).launch.abandon() }
        let r = launch(view, handler)
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        XCTAssertEqual(r.launch.mode, 2)
        r.launch.abandon()
    }

    /// Build 26 put back over the phone, its ERASE (every foxy.* key, the tombstone too, and a new seed), the same words
    /// restored there and money taken: 100 swapped in, a token of 21 kept unclaimed.
    private func build26EraseThenTheSameWords(_ view: WKWebView, clear: Bool = false) {
        memory.items.removeValue(forKey: SeedStore.protectedKey)
        memory.items.removeValue(forKey: SeedStore.mnemonicKey)
        memory.olderBuildWrites(wordsB)
        if clear { js(view, "localStorage.clear(); return true;") }
        else { js(view, "var g = []; for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k && k.indexOf('foxy.') === 0) g.push(k); } g.forEach(function (k) { localStorage.removeItem(k); }); return g.length;") }
        memory.olderBuildWrites(wordsA)
        seedOld(view, ["foxy.schema": "2", pile: proofs([8, 100]), "foxy.cashu.log": "[{\"dir\":\"in\",\"sats\":8},{\"dir\":\"in\",\"sats\":100}]",
                       "foxy.req.unclaimed": "[{\"token\":\"cashuBunclaimed21\",\"sats\":21}]",
                       "foxy.store.reserve": String(repeating: "r", count: 200)])
    }

    // MARK: An old store back without its tombstone, holding what the file lacks

    /// Under the same words the launch brings the old store in by itself: the record in the file, the file opened in its
    /// mode, and the old store left exactly as it is at every launch until the page has brought it in. Never the rollback
    /// road, whose next launch would make the old store the file's spare (stage 2) or clear it (stage 3).
    func testAnOldStoreBackWithoutItsTombstoneHoldingMoneyTheFileLacksIsNeverWrittenOver() throws {
        for stage in [2, 3] {
            if stage == 3 { try tearDownWithError(); try setUpWithError() }
            let (view, handler) = checkView()
            stageTwo(view, handler)
            if stage == 3 {
                launch(view, handler, build: 3).launch.abandon()          // reached 3, the old store cleared
                launch(view, handler, build: 3).launch.abandon()          // seen cleared
            }
            let fileBefore = try XCTUnwrap(fileNow())
            build26EraseThenTheSameWords(view, clear: stage == 3)
            let before = oldStore(view)

            let a = launch(view, handler, build: stage)
            XCTAssertEqual(kind(a.outcome), "seedUnknown", "stage \(stage): a seed item an older build wrote: one read first")
            a.launch.abandon()
            SeedEnvironment.seedSeen?(try seed(wordsA))                     // CHECK: the words are the file's
            var record: String?
            for n in 1...2 {
                let b = launch(view, handler, build: stage, cold: n > 1)
                XCTAssertEqual(kind(b.outcome), "load", "stage \(stage), launch \(n): \(b.lines)")
                XCTAssertNil(b.launch.stopButton)
                XCTAssertEqual(b.launch.mode, stage)
                XCTAssertNotNil(b.launch.link)
                b.launch.abandon()
                let after = oldStore(view)
                XCTAssertEqual(after, before, "stage \(stage), launch \(n): the old store is left exactly as it is")
                XCTAssertEqual(after[pile], proofs([8, 100]))
                XCTAssertNotNil(after["foxy.req.unclaimed"], "the unclaimed token stays on the phone")
                XCTAssertNil(after[StoreStages.followKey])
                let f = try XCTUnwrap(fileNow())
                let rec = try XCTUnwrap(f.rows[StoreStages.bringInKey], "stage \(stage), launch \(n): the record is in the file")
                XCTAssertEqual(StoreStages.bringInPrints(rec as NSString).count, 1, "one round, never a second for the same old store")
                if n > 1 { XCTAssertEqual(rec, record, "the second launch leaves it as it was") }
                record = rec
                var rest = f.rows
                rest.removeValue(forKey: StoreStages.bringInKey)
                XCTAssertEqual(rest, fileBefore.rows, "nothing else in the file changed")
                XCTAssertEqual(f.reached, stage)
            }
        }
    }

    /// The rollback road stays for an old store back without its tombstone that holds nothing the file lacks (a
    /// flush undone, a replaced store): only a price or the reserve differ. The tombstone is written again.
    func testAnOldStoreBackHoldingNothingTheFileLacksIsTheRollbackRoad() throws {
        let (view, handler) = checkView()
        stageTwo(view, handler)
        js(view, "localStorage.clear(); return true;")
        var back = wallet
        back["foxy.price.last"] = "{\"usd\":1}"
        back["foxy.store.reserve"] = String(repeating: "r", count: 150)
        seedOld(view, back)
        let r = launch(view, handler)
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        XCTAssertEqual(r.launch.mode, 2)
        r.launch.abandon()
        XCTAssertEqual(oldStore(view)[StoreStages.tombstoneKey], StoreStages.tombstone)
        XCTAssertEqual(oldStore(view)[StoreStages.followKey], StoreStages.stale)
        // and a pile of the old store that is not the file's is something the file lacks
        js(view, "localStorage.clear(); return true;")
        back[pile] = proofs([8, 100])
        seedOld(view, back)
        let s = launch(view, handler)
        XCTAssertEqual(kind(s.outcome), "load", "\(s.lines)")
        s.launch.abandon()
        XCTAssertNotNil(try XCTUnwrap(fileNow()).rows[StoreStages.bringInKey], "brought in by the launch")
        XCTAssertNotEqual(oldStore(view)[StoreStages.tombstoneKey], StoreStages.tombstone, "and the old store left as it is")
    }

    // MARK: BRING IN

    /// A launch killed before the record's commit: the write is left out (StoreLaunch.bringInHold), as a kill there leaves it.
    private func killedBeforeTheRecord(_ run: () -> Void) {
        StoreLaunch.bringInHold = { false }
        defer { StoreLaunch.bringInHold = nil }
        run()
    }

    /// The page brought the old store in (build/wallet/09-bring-in.js): one batch removes the record and writes the mark.
    private func pageBroughtItIn() throws {
        drainOpens()
        guard case .good(let s) = NativeStore.open(folder: folder) else { return XCTFail("the file") }
        defer { s.close() }
        let print = try XCTUnwrap(StoreStages.bringInPrints(s.value(StoreStages.bringInKey)).last)
        try s.put([.init(key: StoreStages.bringInKey as NSString, value: nil),
                   .init(key: pile as NSString, value: proofs([8, 100]) as NSString),
                   .init(key: StoreStages.broughtInKey as NSString, value: "{\"fp\":\"\(print)\"}" as NSString)])
    }

    /// The old store back with money over the file, to the end, at stage 2 and 3: the launch puts the old store's rows in
    /// the file (one row, the old store untouched) and opens the file with them for the page; a kill before that commit
    /// leaves nothing written and the next launch writes it; every launch while the page has not finished opens the same
    /// way, the old store still untouched; once the page has brought it in, the tombstone is written again and the old
    /// store is then the file's spare or cleared.
    func testBringInTakesTheOldStoreIntoTheFileAndOnlyThenWritesTheTombstone() throws {
        for stage in [2, 3] {
            if stage == 3 { try tearDownWithError(); try setUpWithError() }
            let (view, handler) = checkView()
            stageTwo(view, handler)
            if stage == 3 {
                launch(view, handler, build: 3).launch.abandon()
                launch(view, handler, build: 3).launch.abandon()
            }
            build26EraseThenTheSameWords(view, clear: stage == 3)
            // a row of the store's own an earlier build left there: never brought
            seedOld(view, ["foxy.store.hold.old": "[1]"])
            let a = launch(view, handler, build: stage)
            XCTAssertEqual(kind(a.outcome), "seedUnknown")
            a.launch.abandon()
            SeedEnvironment.seedSeen?(try seed(wordsA))
            let oldBefore = oldStore(view)
            let fileBefore = try XCTUnwrap(fileNow())

            // a kill before the record's commit: nothing in the file, and the next launch writes it
            killedBeforeTheRecord {
                let b = launch(view, handler, build: stage)
                b.launch.abandon()
            }
            XCTAssertEqual(try XCTUnwrap(fileNow()).rows, fileBefore.rows, "stage \(stage): a kill before the commit writes nothing")
            XCTAssertEqual(oldStore(view), oldBefore)
            let c = launch(view, handler, build: stage, cold: false)
            XCTAssertEqual(kind(c.outcome), "load", "stage \(stage): \(c.lines)")
            c.launch.abandon()                                            // a kill after the commit
            let f = try XCTUnwrap(fileNow())
            let record = try XCTUnwrap(f.rows[StoreStages.bringInKey], "the record is in the file")
            XCTAssertEqual(StoreStages.bringInPrints(record as NSString).count, 1)
            XCTAssertTrue(record.contains("foxy.req.unclaimed") && record.contains("cashuBunclaimed21"), "the unclaimed token is in it")
            XCTAssertTrue(record.contains(pile), "and the pile")
            XCTAssertFalse(record.contains("foxy.store.reserve") || record.contains("foxy.store.hold.old"), "never the store's own keys")
            XCTAssertEqual(f.rows[pile], fileBefore.rows[pile], "the file's own pile is the page's to change")
            XCTAssertEqual(oldStore(view), oldBefore, "the old store untouched")

            // the launches while the page has not finished: the file opens, with the record for the page, the old store untouched
            for n in 1...2 {
                let d = launch(view, handler, build: stage, cold: n > 1)
                XCTAssertEqual(kind(d.outcome), "load", "stage \(stage), launch \(n): \(d.lines)")
                XCTAssertEqual(d.launch.mode, stage)
                XCTAssertNotNil(d.launch.link)
                d.launch.abandon()
                XCTAssertEqual(oldStore(view), oldBefore, "stage \(stage), launch \(n): the old store untouched while it waits")
                XCTAssertNotEqual(oldStore(view)[StoreStages.tombstoneKey], StoreStages.tombstone)
            }
            // the same old store at every launch adds no second round
            XCTAssertEqual(StoreStages.bringInPrints(try XCTUnwrap(fileNow()).rows[StoreStages.bringInKey].map { $0 as NSString }).count, 1)

            // the page brought it in: the tombstone again, then the spare (stage 2) or cleared (stage 3)
            try pageBroughtItIn()
            let e = launch(view, handler, build: stage)
            XCTAssertEqual(kind(e.outcome), "load", "stage \(stage): \(e.lines)")
            XCTAssertEqual(e.launch.mode, stage)
            e.launch.abandon()
            XCTAssertTrue(try XCTUnwrap(fileNow()).reports.contains { $0.contains("was brought into the file") }, "said in the report")
            XCTAssertEqual(oldStore(view)[StoreStages.tombstoneKey], StoreStages.tombstone, "stage \(stage): the tombstone is back")
            let g = launch(view, handler, build: stage)
            XCTAssertEqual(kind(g.outcome), "load", "\(g.lines)")
            g.launch.abandon()
            let h = launch(view, handler, build: stage)
            h.launch.abandon()
            let old = oldStore(view)
            if stage == 2 {
                XCTAssertEqual(old[StoreStages.followKey], StoreStages.live, "stage 2: the spare follows the file again: \(old)")
                XCTAssertEqual(old[pile], proofs([8, 100]), "the spare is the file's now")
                XCTAssertNil(old["foxy.req.unclaimed"], "the old store's own rows are gone from it")
            } else {
                XCTAssertNil(old[pile], "stage 3: the old store cleared: \(old)")
                XCTAssertEqual(old[StoreStages.followKey], StoreStages.gone)
            }
            XCTAssertNil(try XCTUnwrap(fileNow()).rows[StoreStages.bringInKey])
        }
    }

    /// No stop has a BRING IN button, and no stop's words ask for one: the launch brings the money in.
    func testNoStopAsksToBringIn() throws {
        for k in ["seedChanged", "seedUnknown", "twoWallets", "bringIn", "damaged", "cannotOpen", "newer", nil] as [String?] {
            XCTAssertFalse(StoreLaunch.stopWords(k).contains("BRING IN"), "\(String(describing: k))")
        }
        let (view, handler) = checkView()
        stageTwo(view, handler)
        build26EraseThenTheSameWords(view)
        launch(view, handler).launch.abandon()
        SeedEnvironment.seedSeen?(try seed(wordsA))
        let r = launch(view, handler)
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        XCTAssertNil(r.launch.stopButton)
        r.launch.abandon()
    }

    /// The same old store back under other words: two wallets with no button, and nothing brought in.
    func testBringInIsNeverOfferedUnderOtherWords() throws {
        let (view, handler) = checkView()
        stageTwo(view, handler)
        build26EraseThenTheSameWords(view)
        memory.olderBuildWrites(wordsB)
        let a = launch(view, handler)
        XCTAssertNotEqual(kind(a.outcome), "load")
        a.launch.abandon()
        SeedEnvironment.seedSeen?(try seed(wordsB))
        let b = launch(view, handler)
        XCTAssertTrue(["twoWallets", "seedChanged"].contains(kind(b.outcome)), "\(b.lines)")
        XCTAssertNil(b.launch.link, "never opened")
        b.launch.abandon()
        XCTAssertNil(try XCTUnwrap(fileNow()).rows[StoreStages.bringInKey])
    }

    /// The old store changed again after it was put in the file (another round of the other version): a second round
    /// beside the first, both for the page.
    func testAnOldStoreChangedAfterBringInIsASecondRound() throws {
        let (view, handler) = checkView()
        stageTwo(view, handler)
        build26EraseThenTheSameWords(view)
        launch(view, handler).launch.abandon()
        SeedEnvironment.seedSeen?(try seed(wordsA))
        let b = launch(view, handler)
        XCTAssertEqual(kind(b.outcome), "load", "\(b.lines)")
        b.launch.abandon()
        seedOld(view, [pile: proofs([8, 100, 300])])
        let c = launch(view, handler, cold: false)
        XCTAssertEqual(kind(c.outcome), "load", "\(c.lines)")
        c.launch.abandon()
        let rec = try XCTUnwrap(fileNow()?.rows[StoreStages.bringInKey])
        XCTAssertEqual(StoreStages.bringInPrints(rec as NSString).count, 2)
        XCTAssertTrue(rec.contains("cashuBunclaimed21"), "the first round is kept as it was")
        let d = launch(view, handler, cold: false)
        XCTAssertEqual(kind(d.outcome), "load", "\(d.lines)")
        d.launch.abandon()
    }

    /// The record's text: every key and value escaped as `.store.js` escapes them (a quote, a lone surrogate), earlier
    /// rounds kept character for character, and the prints read back off it.
    func testTheBringInRecordKeepsEveryCodeUnit() throws {
        let odd = NSString(characters: [0x22, 0xD800, 0x41, 0x7B], length: 4)
        let first = try XCTUnwrap(StoreStages.bringInRecord(adding: [("foxy.a" as NSString, odd)], print: String(repeating: "1", count: 32),
                                                            at: Date(timeIntervalSince1970: 5), to: nil))
        let both = try XCTUnwrap(StoreStages.bringInRecord(adding: [("foxy.b" as NSString, "{\"fp\":\"x\"}" as NSString)],
                                                           print: String(repeating: "2", count: 32), at: Date(timeIntervalSince1970: 6), to: first))
        XCTAssertEqual(StoreStages.bringInPrints(both), [String(repeating: "1", count: 32), String(repeating: "2", count: 32)])
        XCTAssertTrue((both as String).hasPrefix((first as String).dropLast(2)), "the first round as it was")
        XCTAssertTrue((both as String).allSatisfy { $0.isASCII })
        XCTAssertNil(StoreStages.bringInRecord(adding: [], print: "3", at: Date(), to: "not a record"), "never over another shape")
        // the old store's print is of the old store alone, whatever the file holds
        let items: [(key: NSString, value: NSString)] = [("foxy.cashu.log", "[1]"), ("foxy.price.last", "{}"), (pile as NSString, proofs([8]) as NSString)]
        XCTAssertEqual(StoreStages.oldPrint(items), StoreStages.oldPrint(items.reversed()))
        XCTAssertEqual(StoreStages.oldPrint(items), StoreStages.oldPrint(items + [("foxy.price.last", "{\"usd\":2}")]), "a price says nothing")
        XCTAssertNotEqual(StoreStages.oldPrint(items), StoreStages.oldPrint([items[0], items[2], ("foxy.req.unclaimed", "{\"a\":1}")]))
    }

    // MARK: A store on a phone without its seed

    /// The file and the old store reach a phone with no seed and no note (the keychain stays behind): the stop for a
    /// seed that is not the file's, at every launch. The page never starts, so no seed is made and the file keeps its
    /// tag.
    func testAStoreOnAPhoneWithoutItsSeedStopsAndKeepsItsTag() throws {
        let (view, handler) = checkView()
        stageTwo(view, handler)
        let tagA = try tag(wordsA)
        XCTAssertEqual(fileNow()?.tag, tagA)
        memory.items = [:]
        XCTAssertEqual(StoreSeedTag.against(fileTag: tagA), "different", "no note and no seed: the file's seed is not here")
        for _ in 0..<2 {
            let r = launch(view, handler)
            XCTAssertEqual(kind(r.outcome), "seedChanged", "\(r.lines)")
            XCTAssertNil(r.launch.link)
            XCTAssertNil(StoreSeedLink.sink, "nothing follows a seed made now")
            r.launch.abandon()
            XCTAssertEqual(fileNow()?.tag, tagA)
            XCTAssertEqual(fileNow()?.rows[pile], proofs([8]))
        }
        // a phone with a seed and no note (an older build's) still says nothing: the first read decides
        memory.olderBuildWrites(wordsA)
        XCTAssertEqual(StoreSeedTag.against(fileTag: tagA), "none")
    }

    // MARK: Stage 1, the old store lost

    /// The old store (the truth at stage 1) comes back with no money or history while the file holds the copy: the
    /// file is set aside and kept, the report says so, and the session runs on the old store as Build 26 does.
    func testAtStageOneACopyHoldingMoneyTheOldStoreLostIsKept() throws {
        let (view, handler) = checkView()
        XCTAssertTrue(SeedStore.saveProtected(wordsA, key: SeedStore.protectedKey, context: LAContext()))
        seedOld(view, ["foxy.schema": "2", pile: proofs([8, 100]), "foxy.req.unclaimed": "[{\"token\":\"cashuBx\"}]"])
        launch(view, handler, build: 1).launch.abandon()
        launch(view, handler, build: 1).launch.abandon()
        js(view, "localStorage.clear(); return true;")
        let r = launch(view, handler, build: 1)
        XCTAssertEqual(kind(r.outcome), "load")
        XCTAssertEqual(r.launch.mode, 1)
        XCTAssertNotNil(r.launch.link, "the copy goes on, from the old store")
        r.launch.abandon()
        let aside = NativeStore.setAsideFiles(folder: folder).map(\.name).filter { $0.hasSuffix(".sqlite") }
        XCTAssertEqual(aside.count, 1, "the copy is kept: \(r.lines)")
        let kept = try XCTUnwrap(fileNow(at: try keptFolder(try XCTUnwrap(aside.first))))
        XCTAssertEqual(kept.rows[pile], proofs([8, 100]), "with the money in it")
        let live = try XCTUnwrap(fileNow())
        XCTAssertNil(live.rows[pile], "the new copy follows the old store, the truth")
        XCTAssertTrue(live.reports.last?.contains("it is kept as " + aside[0]) == true, "said in the report: \(live.reports.last ?? "")")
        XCTAssertEqual(oldStore(view).count, 0, "the old store is not written at stage 1")
    }

    /// The same after ERASE (the copy had stopped, so the file still held the money): nothing is kept, the file is
    /// corrected to empty as the person asked, and ERASE's mark is used once.
    func testAtStageOneAfterEraseACopyHoldingMoneyIsCorrected() throws {
        let (view, handler) = checkView()
        XCTAssertTrue(SeedStore.saveProtected(wordsA, key: SeedStore.protectedKey, context: LAContext()))
        seedOld(view, ["foxy.schema": "2", pile: proofs([8, 100])])
        let a = launch(view, handler, build: 1)
        js(view, "localStorage.clear(); return true;")
        a.launch.erased()
        a.launch.abandon()
        XCTAssertTrue(defaults.bool(forKey: StoreLaunch.erasedKey))
        let r = launch(view, handler, build: 1)
        r.launch.abandon()
        XCTAssertEqual(NativeStore.setAsideFiles(folder: folder).count, 0, "\(r.lines)")
        XCTAssertNil(fileNow()?.rows[pile])
        XCTAssertFalse(defaults.bool(forKey: StoreLaunch.erasedKey), "used once")
    }

    /// A set-aside file is a folder of its own when read here: copied beside, under the store's name.
    private func keptFolder(_ name: String) throws -> URL {
        let other = temp.appendingPathComponent("kept-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: other, withIntermediateDirectories: true)
        for side in [""] + NativeStore.sideFiles {
            let from = folder.appendingPathComponent(name + side)
            if FileManager.default.fileExists(atPath: from.path) {
                try FileManager.default.copyItem(at: from, to: other.appendingPathComponent(NativeStore.fileName + side))
            }
        }
        return other
    }

    // MARK: A store a newer build wrote

    /// A file at a stage past 3, or a hint past 3, is a newer build's: its own stop with no button, nothing set aside,
    /// no hint written; and no stage outside 2 to 3 is ever given to the hint.
    func testAStoreANewerBuildWroteStopsWithNoButton() throws {
        let (view, handler) = checkView()
        XCTAssertTrue(SeedStore.saveProtected(wordsA, key: SeedStore.protectedKey, context: LAContext()))
        seedOld(view, wallet)
        launch(view, handler, build: 1).launch.abandon()
        XCTAssertEqual(sql("UPDATE meta SET value = '4' WHERE name = 'reached'"), SQLITE_OK)
        for _ in 0..<2 {
            let r = launch(view, handler, build: 1)
            XCTAssertEqual(kind(r.outcome), "newer", "\(r.lines)")
            XCTAssertNil(r.launch.stopButton, "no button: START EMPTY would make a file the newer build cannot read")
            r.launch.abandon()
        }
        XCTAssertEqual(NativeStore.setAsideFiles(folder: folder).count, 0)
        XCTAssertNil(NativeStore.readHint(folder: folder))
        // the hint alone past 3, the file gone
        drainOpens()
        for side in [""] + NativeStore.sideFiles { try? FileManager.default.removeItem(at: folder.appendingPathComponent(NativeStore.fileName + side)) }
        NativeStore.writeHint(folder: folder, reached: 5)
        let h = launch(view, handler, build: 1)
        XCTAssertEqual(kind(h.outcome), "newer", "\(h.lines)")
        XCTAssertNil(h.launch.stopButton)
        h.launch.abandon()
        XCTAssertFalse(NativeStore.exists(in: folder), "no file is made")
        // the hint never takes a stage this build does not know
        try FileManager.default.removeItem(at: folder.appendingPathComponent(NativeStore.hintName))
        guard case .good(let s) = NativeStore.open(folder: folder) else { return XCTFail("no file") }
        try s.setMeta(["reached": "4"])
        XCTAssertNil(NativeStore.readHint(folder: folder))
        try s.setMeta(["reached": "3"])
        XCTAssertEqual(NativeStore.readHint(folder: folder), 3)
        s.close()
    }

    // MARK: The open's deadline

    /// An open that does not answer: a phone whose old store is the truth goes on as Build 26 without the file after
    /// the deadline; a phone whose hint says the file is the truth waits for the open.
    func testAnOpenThatDoesNotAnswerRunsAStageOnePhoneWithoutTheFile() throws {
        let (view, handler) = checkView()
        XCTAssertTrue(SeedStore.saveProtected(wordsA, key: SeedStore.protectedKey, context: LAContext()))
        seedOld(view, wallet)
        launch(view, handler, build: 1).launch.abandon()
        StoreLaunch.openDeadline = 0.3
        StoreLaunch.openPause = { Thread.sleep(forTimeInterval: 1.5) }
        let started = Date()
        let r = launch(view, handler, build: 1)
        XCTAssertLessThan(Date().timeIntervalSince(started), 1.4, "the launch did not wait for the open")
        XCTAssertEqual(kind(r.outcome), "load")
        XCTAssertNil(r.launch.link, "no copy this session")
        XCTAssertNil(r.launch.store)
        XCTAssertTrue(r.lines.contains { $0.contains("DID NOT ANSWER IN TIME") }, "\(r.lines)")
        r.launch.abandon()
        StoreLaunch.openPause = nil
        XCTAssertEqual(fileNow()?.rows[pile], proofs([8]), "the file is left as it is")
        XCTAssertEqual(defaults.integer(forKey: StoreLaunch.streakKey), 0, "not counted as unreadable")
        // the hint says the file is the truth: the launch waits for the open
        NativeStore.writeHint(folder: folder, reached: 2)
        StoreLaunch.openPause = { Thread.sleep(forTimeInterval: 0.8) }
        let w = launch(view, handler, build: 1)
        XCTAssertFalse(w.lines.contains { $0.contains("DID NOT ANSWER IN TIME") }, "\(w.lines)")
        XCTAssertNotEqual(kind(w.outcome), "load", "a good file at reached 1 under a hint of 2 is never run without")
        w.launch.abandon()
    }

    // MARK: The free-space floor

    /// At stage 1 no file is made under the floor: the session runs as Build 26, and the first copy made later says
    /// how many launches went without.
    func testAtStageOneNoFileIsMadeUnderTheFreeSpaceFloor() throws {
        let (view, handler) = checkView()
        XCTAssertTrue(SeedStore.saveProtected(wordsA, key: SeedStore.protectedKey, context: LAContext()))
        seedOld(view, wallet)
        for n in 1...2 {
            let r = launch(view, handler, build: 1) { $0.freeBytes = { 10 * 1024 * 1024 } }
            XCTAssertEqual(kind(r.outcome), "load")
            XCTAssertNil(r.launch.link)
            XCTAssertTrue(r.lines.contains { $0.contains("too little free space") }, "\(r.lines)")
            r.launch.abandon()
            drainOpens()
            XCTAssertFalse(NativeStore.exists(in: folder), "no file made")
            XCTAssertEqual(defaults.integer(forKey: StoreLaunch.lowSpaceKey), n)
        }
        let r = launch(view, handler, build: 1) { $0.freeBytes = { 10 * 1024 * 1024 * 1024 } }
        XCTAssertNotNil(r.launch.link)
        r.launch.abandon()
        let line = try XCTUnwrap(fileNow()?.reports.last)
        XCTAssertTrue(line.contains("\"lowSpaceBefore\":2"), line)
        XCTAssertEqual(defaults.integer(forKey: StoreLaunch.lowSpaceKey), 0)
        // a phone that will not say goes on as before
        let q = launch(view, handler, build: 1) { $0.freeBytes = { nil } }
        XCTAssertNotNil(q.launch.link)
        q.launch.abandon()
    }

    // MARK: The seed's tag, off the main queue

    /// The tag of a new file, and a tag the file had refused, are written on the open's queue, never by a forced
    /// commit on the main queue before the page.
    func testTheLaunchWritesNoSeedTagOnTheMainQueue() throws {
        var onMain: [[String]] = []
        let lock = NSLock()
        NativeStore.metaWritten = { names in
            if Thread.isMainThread && names.contains("seedTag") { lock.lock(); onMain.append(names); lock.unlock() }
        }
        let (view, handler) = checkView()
        XCTAssertTrue(SeedStore.saveProtected(wordsA, key: SeedStore.protectedKey, context: LAContext()))
        seedOld(view, wallet)
        let a = launch(view, handler, build: 1)                    // a new file, tagged
        a.launch.abandon()
        XCTAssertEqual(fileNow()?.tag, try tag(wordsA))
        // a tag the file refused at a seed change, pending: written by the next launch's open
        XCTAssertEqual(sql("UPDATE meta SET value = 'ffffffffffffffff' WHERE name = 'seedTag'"), SQLITE_OK)
        defaults.set(try tag(wordsA), forKey: StoreLaunch.pendingTagKey)
        let b = launch(view, handler, build: 1)
        b.launch.abandon()
        XCTAssertEqual(fileNow()?.tag, try tag(wordsA))
        XCTAssertNil(defaults.string(forKey: StoreLaunch.pendingTagKey))
        lock.lock(); let seen = onMain; lock.unlock()
        XCTAssertEqual(seen, [], "a seed tag committed on the main queue")
    }

    // MARK: Before stage 2: the record of a move, and the offer's order

    /// The record that words were moved to the phone (`foxy.seed.v1.toPhone`, kept for good) is not words: the
    /// hand-over is offered. Words still in the page are: it is not.
    func testTheRecordOfAMoveIsNotWordsAndTheHandOverIsOffered() throws {
        for words in [false, true] {
            if words { try tearDownWithError(); try setUpWithError() }
            let (view, handler) = checkView()
            XCTAssertTrue(SeedStore.saveProtected(wordsA, key: SeedStore.protectedKey, context: LAContext()))
            var old = wallet
            old["foxy.seed.v1.toPhone"] = "{\"at\":1,\"answer\":\"migrated\"}"
            if words { old["foxy.seed.v1"] = wordsB }
            seedOld(view, old)
            launch(view, handler).launch.abandon()                 // the first copy
            let r = launch(view, handler)                           // the offer
            r.launch.abandon()
            let offered = oldStore(view)[StoreStages.tombstoneKey] == StoreStages.tombstone
            XCTAssertEqual(offered, !words, "words \(words): \(r.lines)")
            XCTAssertEqual(r.launch.offered, !words)
        }
    }

    /// At the offer launch the tag the keychain's note vouches for (no person approved it) is given to the file before
    /// the step that forgets every read from before the offer: the file holds no read since the offer.
    func testTheOfferLaunchKeepsNoReadSinceTheOffer() throws {
        let (view, handler) = checkView()
        XCTAssertTrue(SeedStore.saveProtected(wordsA, key: SeedStore.protectedKey, context: LAContext()))
        seedOld(view, wallet)
        launch(view, handler).launch.abandon()                     // the first copy
        XCTAssertNotNil(StoreSeedLink.known(), "the note vouches for the seed")
        let r = launch(view, handler)                               // the offer
        XCTAssertTrue(r.launch.offered, "\(r.lines)")
        r.launch.abandon()
        XCTAssertNil(fileNow()?.meta[StoreLaunch.readSinceOfferKey], "a read since the offer that no one made")
        XCTAssertEqual(fileNow()?.tag, try tag(wordsA))
    }

    // MARK: A change made by another version

    /// A change made while another version of Foxy ran (it ran a WebKit check this build did not) is said as that, not
    /// as a stop mid-write or a quiet stop.
    func testAChangeMadeByAnotherVersionIsSaidSo() throws {
        let (view, handler) = checkView()
        XCTAssertTrue(SeedStore.saveProtected(wordsA, key: SeedStore.protectedKey, context: LAContext()))
        seedOld(view, wallet)
        defaults.set(Date(timeIntervalSince1970: 1_000), forKey: WebStore.lastCheckKey)       // this build's check
        launch(view, handler, build: 1).launch.abandon()
        // another version runs: its own check, and a change
        defaults.set(Date(timeIntervalSince1970: 2_000), forKey: WebStore.lastCheckKey)
        seedOld(view, ["foxy.cashu.log": "[{\"dir\":\"in\",\"sats\":8},{\"dir\":\"in\",\"sats\":100}]"])
        launch(view, handler, build: 1).launch.abandon()
        let said = try XCTUnwrap(fileNow()?.reports.last)
        XCTAssertTrue(said.contains("1 key differed after another version of Foxy used the phone"), said)
        XCTAssertTrue(said.contains("\"otherVersion\":true"), said)
        // a change this build's own session missed is still a stop mid-write
        seedOld(view, ["foxy.cashu.log": "[]"])
        launch(view, handler, build: 1).launch.abandon()
        let again = try XCTUnwrap(fileNow()?.reports.last)
        XCTAssertTrue(again.contains("1 key differed after a stop mid-write"), again)
    }
}
