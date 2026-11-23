import XCTest
import WebKit
import SQLite3
#if canImport(FoxyWebStore)
@testable import FoxyWebStore
#else
@testable import Foxy
#endif

/// The native store's launch as the app runs it (StoreLaunch): WebKit's old stores laid out on disk as WebKit lays
/// them out and read by the app's own look (WebStore.look), the file in a temporary folder, and the page's `.store.js`
/// served by the real handler. Never Foxy's own store: every test makes its folders and removes them.
final class StoreLaunchTests: XCTestCase {

    private var temp: URL!
    private var defaults: UserDefaults!
    private var suite = ""
    private static let phoneSeed = "5eed5eed5eed5eed"

    override func setUpWithError() throws {
        temp = FileManager.default.temporaryDirectory.appendingPathComponent("storelaunch-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
        suite = "storelaunch-" + UUID().uuidString
        defaults = UserDefaults(suiteName: suite)
        // the phone's seed, as the keychain's note vouches for it: a new file is tagged with it at its making
        StoreSeedLink.known = { Self.phoneSeed }
        StoreSeedLink.against = { tag in (tag ?? "").isEmpty ? "none" : tag == Self.phoneSeed ? "same" : "different" }
    }

    override func tearDownWithError() throws {
        drainOpens()
        try? FileManager.default.removeItem(at: temp)
        UserDefaults().removePersistentDomain(forName: suite)
        StoreSeedLink.against = { _ in "none" }
        StoreSeedLink.known = { nil }
        StoreSeedLink.sink = nil; StoreSeedLink.fill = nil
        StoreSeedLink.truthTag = nil
        StoreLaunch.newFileOpened = nil
        StoreLaunch.leftoverSend = nil
        StoreLaunch.leftoverReady = { false }
        StoreLaunch.leftoverY = { _ in nil }
        StoreLaunch.leftoverNow = { Date() }
        StoreLaunch.leftoverRouteWait = 120
    }

    /// Every open, close and set-aside queued so far done, with the main queue served meanwhile (an open asks the main
    /// queue whether the phone is unlocked).
    private func drainOpens() {
        let done = expectation(description: "opens")
        StoreLaunch.openQueue.async { DispatchQueue.main.async { done.fulfill() } }
        wait(for: [done], timeout: 30)
    }

    private var folder: URL { temp.appendingPathComponent("FoxyStore", isDirectory: true) }
    private var webKit: URL { temp.appendingPathComponent("WebKit", isDirectory: true) }

    // MARK: WebKit's old stores, as WebKit writes them

    /// A store in the iOS 17+ layout for `foxy-app://wallet`, its values as UTF-16 blobs.
    /// `lone`: a key whose value ends in a lone surrogate, which no text can carry exactly.
    private func oldStore(_ items: [(String, String)], name: String = "AAAA", lone: String? = nil) throws {
        let at = webKit.appendingPathComponent("WebsiteData/Default/\(name)/\(name)", isDirectory: true)
        let file = at.appendingPathComponent("LocalStorage/localstorage.sqlite3")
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

    /// Every file under WebKit's folder, byte for byte (nil: there is no folder at all).
    private func webKitNow() -> [String: Data]? {
        guard FileManager.default.fileExists(atPath: webKit.path) else { return nil }
        var out: [String: Data] = [:]
        for case let url as URL in FileManager.default.enumerator(at: webKit, includingPropertiesForKeys: nil)! {
            var dir: ObjCBool = false
            FileManager.default.fileExists(atPath: url.path, isDirectory: &dir)
            out[url.path] = dir.boolValue ? Data() : ((try? Data(contentsOf: url)) ?? Data())
        }
        return out
    }

    private let history: [(String, String)] = [
        ("foxy.schema", "2"),
        ("foxy.cashu.log", "[{\"dir\":\"in\",\"sats\":8},{\"dir\":\"out\",\"sats\":8}]"),
        ("foxy.cashu.proofs.https://m.test", "[]"),
        ("foxy.contacts", "[{\"name\":\"Ann\"}]"),
        ("foxy.intro.seen", "1"),
        ("foxy.price.last", "{\"rate\":90000,\"at\":1}"),
    ]

    // MARK: A launch

    private struct Run {
        var launch: StoreLaunch
        var outcome: StoreLaunch.Outcome
        var lines: [String]
        var handler: WebSchemeHandler
        var view: WKWebView
    }

    @discardableResult
    private func launch(at: URL? = nil, unlocked: @escaping () -> Bool = { true }, now: Date = Date(), between: ((StoreLaunch) -> Void)? = nil) -> Run {
        let l = StoreLaunch(folder: at ?? folder, defaults: defaults)
        l.unlocked = unlocked
        var lines: [String] = []
        l.log = { lines.append($0) }
        let opened = expectation(description: "opened")
        l.begin()
        l.whenOpened { opened.fulfill() }
        wait(for: [opened], timeout: 20)
        between?(l)
        let old = WebStore.look(WebStore.Setup(webKit: webKit, scratch: temp.appendingPathComponent("scratch"), defaults: defaults), now: now)
        let handler = WebSchemeHandler(root: { [temp] in temp })
        let view = WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
        var outcome: StoreLaunch.Outcome?
        let done = expectation(description: "decided")
        l.decide(old: old, evaluate: { _ in }) { outcome = $0; done.fulfill() }
        wait(for: [done], timeout: 30)
        if case .load? = outcome { l.preparePage(webView: view, server: handler) }
        drain(l)
        return Run(launch: l, outcome: outcome ?? .wait, lines: lines, handler: handler, view: view)
    }

    private func drain(_ l: StoreLaunch) {
        guard let w = l.writer else { return }
        let done = expectation(description: "queue")
        w.onQueue { _ in DispatchQueue.main.async { DispatchQueue.main.async { done.fulfill() } } }
        wait(for: [done], timeout: 30)
    }

    private func kind(_ o: StoreLaunch.Outcome) -> String {
        switch o {
        case .load: return "load"
        case .wait: return "wait"
        case .stop(let w):
            for k in ["oldStore", "leftoversUnchecked", "seedChanged", "seedUnknown", "damaged", "cannotOpen", "newer"] where w == StoreLaunch.stopWords(k) { return k }
            // the check's own stop names what it could not check, so its words are made for it
            if w.hasPrefix("FOXY COULDN'T CHECK WITH YOUR MINT\n") { return "leftoversUnchecked" }
            return "stop"
        }
    }

    /// What the page is given at its load: `.store.js`, served by the handler as WebKit would ask for it.
    private func page(_ r: Run) throws -> (mode: Int, data: [String: String]) {
        let task = Task(URLRequest(url: URL(string: "foxy-app://wallet/.store.js")!))
        r.handler.webView(r.view, start: task)
        let served = expectation(description: "served")
        func poll() { if task.finished || task.error != nil { served.fulfill() } else { DispatchQueue.main.async(execute: poll) } }
        poll()
        wait(for: [served], timeout: 20)
        let text = String(decoding: task.body, as: UTF8.self)
        let json = try XCTUnwrap(text.range(of: "{").map { String(text[$0.lowerBound...]).replacingOccurrences(of: "};\n", with: "}") })
        let o = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        var data: [String: String] = [:]
        for case let pair as [String] in (o["data"] as? [Any]) ?? [] where pair.count == 2 { data[pair[0]] = pair[1] }
        return ((o["mode"] as? NSNumber)?.intValue ?? 0, data)
    }

    /// The page writes, as one batch, and the batch is committed.
    private func write(_ r: Run, _ ops: [(String, String?)]) {
        guard let link = r.launch.link else { return XCTFail("no store") }
        let seq = link.gate.received + 1
        link.storePut(["gen": link.gate.gen, "seq": seq, "ops": ops.map { [$0.0 as NSString, ($0.1 as NSString?) ?? NSNull()] as [Any] }])
        drain(r.launch)
    }

    private struct FileState {
        var rows: [String: String]
        var reached: Int
        var tag: String?
        var meta: [String: String]
    }

    private func fileNow(at: URL? = nil) -> FileState? {
        drainOpens()
        guard case .good(let s) = NativeStore.open(folder: at ?? folder) else { return nil }
        defer { s.close() }
        var rows: [String: String] = [:]
        for r in (try? s.readAll()) ?? [] { rows[r.key as String] = r.value as String }
        var meta: [String: String] = [:]
        for name in ["startedNew", "startedEmpty", "seedReadOther", Leftovers.metaKey, "onchain"] { if let v = s.meta(name) { meta[name] = v } }
        return FileState(rows: rows, reached: s.reached, tag: s.seedTag, meta: meta)
    }

    /// The folder's files, byte for byte, the log beside the file included.
    private func folderNow(_ at: URL? = nil) -> [String: Data] {
        drainOpens()
        var out: [String: Data] = [:]
        for name in (try? FileManager.default.contentsOfDirectory(atPath: (at ?? folder).path)) ?? [] {
            out[name] = (try? Data(contentsOf: (at ?? folder).appendingPathComponent(name))) ?? Data()
        }
        return out
    }

    private let pile = "foxy.cashu.proofs.https://m.test"
    private let piece = "[{\"amount\":8,\"secret\":\"s\",\"C\":\"02aa\",\"id\":\"00aa\"}]"

    // MARK: A new phone

    /// A phone that never had Foxy: the file is made at stage 3 at the first launch, tagged with the seed, and the
    /// page runs on it. Nothing is made, read through a page or written in WebKit's store, then or at any launch after.
    func testANewPhoneStartsOnTheFileAtStageThreeAndWebKitIsUntouched() throws {
        let first = launch()
        XCTAssertEqual(kind(first.outcome), "load", "\(first.lines)")
        XCTAssertEqual(first.launch.mode, 3)
        let given = try page(first)
        XCTAssertEqual(given.mode, 3)
        XCTAssertEqual(given.data, [:])
        write(first, [(pile, piece), ("foxy.cashu.log", "[1]")])
        first.launch.abandon()
        let f = try XCTUnwrap(fileNow())
        XCTAssertEqual(f.reached, 3)
        XCTAssertEqual(f.tag, Self.phoneSeed)
        XCTAssertEqual(f.meta["startedNew"], "1")
        XCTAssertEqual(NativeStore.readHint(folder: folder), 3)
        XCTAssertNil(webKitNow(), "nothing of WebKit's was made")
        for _ in 0..<3 {
            let again = launch()
            XCTAssertEqual(kind(again.outcome), "load")
            XCTAssertEqual(try page(again).data[pile], piece, "the same file, at every launch")
            again.launch.abandon()
        }
        XCTAssertNil(webKitNow())
        XCTAssertTrue(NativeStore.setAsideFiles(folder: folder).isEmpty)
    }

    /// STR-H15: a launch given up while its new file was still to be made makes nothing and decides nothing: the file is
    /// neither made nor left open holding its lock.
    func testALaunchGivenUpBeforeItsNewFileIsMadeMakesNothing() throws {
        let l = StoreLaunch(folder: folder, defaults: defaults)
        l.unlocked = { true }
        let opened = expectation(description: "opened")
        l.begin()
        l.whenOpened { opened.fulfill() }
        wait(for: [opened], timeout: 20)
        let old = WebStore.look(WebStore.Setup(webKit: webKit, scratch: temp.appendingPathComponent("scratch"), defaults: defaults))
        // the open's queue held, so the making is queued behind it
        let hold = DispatchSemaphore(value: 0)
        StoreLaunch.openQueue.async { hold.wait() }
        var decided = false
        l.decide(old: old, evaluate: { _ in }) { _ in decided = true }
        l.abandon()
        hold.signal()
        drainOpens()
        drainOpens()
        XCTAssertFalse(decided, "nothing decided for a launch given up")
        XCTAssertFalse(NativeStore.exists(in: folder), "and no file made")
    }

    /// STR-H14: Foxy put away writes the session's report with the writer's times, read on the writer's queue (a debug
    /// build stops a read of them anywhere else, as the main queue's read did).
    func testPutAwayReportsTheWritersTimesReadOnItsQueue() throws {
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "load")
        write(r, [(pile, piece)])
        let away = expectation(description: "away")
        r.launch.putAway { away.fulfill() }
        wait(for: [away], timeout: 30)
        r.launch.abandon()
        drainOpens()
        guard case .good(let s) = NativeStore.open(folder: folder) else { return XCTFail("no file") }
        defer { s.close() }
        let last = try XCTUnwrap(s.meta("lastSession").flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] })
        XCTAssertNotNil(last["commitP95"])
        XCTAssertNotNil(last["checkpointP95"])
        XCTAssertEqual(s.meta("quiet"), "1")
    }

    /// STR-H15: each look reads in a folder of its own; a later look takes only a folder a killed app left long ago.
    func testALookLeavesAnotherLooksCopiesAlone() throws {
        let scratch = temp.appendingPathComponent("scratch", isDirectory: true)
        let busy = scratch.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let left = scratch.appendingPathComponent(UUID().uuidString, isDirectory: true)
        for d in [busy, left] { try FileManager.default.createDirectory(at: d, withIntermediateDirectories: true) }
        try Data("x".utf8).write(to: busy.appendingPathComponent("copy"))
        try FileManager.default.setAttributes([.modificationDate: Date().addingTimeInterval(-3600)], ofItemAtPath: left.path)
        try Data("x".utf8).write(to: scratch.appendingPathComponent("older-build-copy.sqlite3"))
        _ = WebStore.look(WebStore.Setup(webKit: webKit, scratch: scratch, defaults: defaults))
        XCTAssertTrue(FileManager.default.fileExists(atPath: busy.appendingPathComponent("copy").path), "a look still reading keeps its copies")
        XCTAssertFalse(FileManager.default.fileExists(atPath: left.path), "one a killed app left an hour ago goes")
        XCTAssertFalse(FileManager.default.fileExists(atPath: scratch.appendingPathComponent("older-build-copy.sqlite3").path))
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: scratch.path), [busy.lastPathComponent], "and the look's own folder is gone")
    }

    /// The new file carries the seed's tag from its making, in the same transaction as its stage: never a file the
    /// truth for a moment with no tag.
    func testANewFileIsTaggedAtItsMaking() throws {
        var asked = 0
        StoreSeedLink.known = { asked += 1; return asked == 1 ? Self.phoneSeed : nil }
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "load")
        r.launch.abandon()
        XCTAssertEqual(fileNow()?.tag, Self.phoneSeed)
    }

    /// A phone the previous version used, emptied first: its old store holds history and settings alone. The file
    /// starts new beside it, nothing is carried, and the old store is left byte for byte, at every launch.
    func testAnOldStoreWithOnlyHistoryStartsFreshAndIsLeftAsItIs() throws {
        try oldStore(history)
        let before = webKitNow()
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        XCTAssertEqual(try page(r).data, [:], "nothing of the old store is carried")
        r.launch.abandon()
        XCTAssertEqual(fileNow()?.reached, 3)
        let again = launch()
        XCTAssertEqual(kind(again.outcome), "load")
        again.launch.abandon()
        XCTAssertEqual(webKitNow(), before, "the old store is only ever read, from a copy")
    }

    // MARK: An old store holding money

    /// Each kind of money an older version kept: the stop, with no button and nothing made, set aside or written in
    /// either store.
    func testAnOldStoreHoldingEachKindOfMoneyStopsAndChangesNothing() throws {
        for (i, (key, value)) in WebStoreTests.moneyLike.enumerated() {
            // on-chain records that may be money, as a list of records, come into the file (the on-chain tests below)
            if key == Self.onchainKey && value.hasPrefix("[") { continue }
            try oldStore(history + [(key, value)], name: "M\(i)")
            let before = webKitNow()
            let r = launch()
            XCTAssertEqual(kind(r.outcome), "oldStore", "\(key): \(r.lines)")
            XCTAssertNil(r.launch.stopButton, "no button pretends to move the money")
            XCTAssertNil(r.launch.link)
            XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path), "\(key): nothing made")
            XCTAssertEqual(webKitNow(), before, "\(key): the old store is left byte for byte")
            XCTAssertTrue(r.lines.contains { $0.contains(WebStore.said(WebStore.walletName(key) ?? key)) }, "\(key): the log names it: \(r.lines)")
            try FileManager.default.removeItem(at: webKit)
        }
    }

    /// The previous version installed again after this one, and money taken there: the stop, with the file kept
    /// byte for byte; once that money is moved out, the file opens as it was.
    func testAnOldStoreThatTakesMoneyAfterTheFileStopsAndKeepsTheFile() throws {
        let first = launch()
        write(first, [(pile, piece)])
        first.launch.abandon()
        try oldStore(history + [("foxy.cashu.proofs.https://other.test", piece)])
        let file = folderNow()
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "oldStore")
        XCTAssertEqual(folderNow(), file, "the file is left byte for byte")
        try oldStore(history)                                       // moved out with the previous version
        let after = launch()
        XCTAssertEqual(kind(after.outcome), "load")
        XCTAssertEqual(try page(after).data[pile], piece)
        after.launch.abandon()
    }

    func testAnOldStoreThatCannotBeReadStops() throws {
        let damaged = webKit.appendingPathComponent("WebsiteData/Default/DDDD/DDDD/LocalStorage/localstorage.sqlite3")
        try FileManager.default.createDirectory(at: damaged.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(repeating: 0x5a, count: 8192).write(to: damaged)
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "oldStore", "\(r.lines)")
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path))
    }

    /// A copy a build that moved the store made (stage 1): kept aside, and the file starts new; never over money.
    func testACopyAMoveBuildMadeIsKeptAsideAndTheFileStartsNew() throws {
        guard case .good(let s) = NativeStore.open(folder: folder) else { return XCTFail() }
        try s.put([.init(key: pile as NSString, value: piece as NSString)], meta: ["reached": "1"])
        s.close()
        try oldStore(history + [(pile, piece)])
        let copy = folderNow()
        XCTAssertEqual(kind(launch().outcome), "oldStore", "the old store is the truth of that copy, and holds money")
        XCTAssertEqual(folderNow(), copy)
        try oldStore(history)
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        XCTAssertEqual(try page(r).data, [:])
        r.launch.abandon()
        XCTAssertEqual(fileNow()?.reached, 3)
        XCTAssertEqual(NativeStore.setAsideFiles(folder: folder).filter { $0.name.hasSuffix(".sqlite") }.count, 1, "the copy is kept")
    }

    /// A file a stage-2 build left: the wallet, opened and moved to stage 3.
    func testAStageTwoFileOpensAndIsMovedToStageThree() throws {
        guard case .good(let s) = NativeStore.open(folder: folder) else { return XCTFail() }
        try s.put([.init(key: pile as NSString, value: piece as NSString)], meta: ["reached": "2"])
        try s.setSeedTag(Self.phoneSeed)
        s.close()
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        XCTAssertEqual(try page(r).data[pile], piece)
        r.launch.abandon()
        XCTAssertEqual(fileNow()?.reached, 3)
    }

    // MARK: The file alone

    /// A relaunch and a page loaded again both read what the page wrote.
    func testARelaunchAndAPageReloadReadTheFile() throws {
        let r = launch()
        write(r, [(pile, piece), ("foxy.b", "1")])
        r.launch.preparePage(webView: r.view, server: r.handler)        // the page loaded again
        XCTAssertEqual(try page(r).data, [pile: piece, "foxy.b": "1"])
        write(r, [("foxy.b", nil)])
        r.launch.abandon()
        let again = launch()
        XCTAssertEqual(try page(again).data, [pile: piece])
        again.launch.abandon()
    }

    /// A kill in the middle of a write: the commit cut short is dropped and every batch before it is whole. Made by
    /// copying the files while the connection is still open, which is what a kill leaves.
    func testAKillMidWriteKeepsEveryWholeBatchBeforeIt() throws {
        let r = launch()
        write(r, [(pile, piece)])
        write(r, [("foxy.cashu.log", "[1]")])
        let wal = folder.appendingPathComponent(NativeStore.fileName + "-wal")
        let afterTwo = try Data(contentsOf: wal)
        write(r, [("foxy.big", String(repeating: "3", count: 40_000))])
        let crash = temp.appendingPathComponent("crash/FoxyStore", isDirectory: true)
        try FileManager.default.createDirectory(at: crash, withIntermediateDirectories: true)
        var log = Data()
        r.launch.writer?.queue.sync {
            try? FileManager.default.copyItem(at: NativeStore.file(in: folder), to: NativeStore.file(in: crash))
            log = (try? Data(contentsOf: wal)) ?? Data()
        }
        XCTAssertGreaterThan(log.count, afterTwo.count + 4096, "the third commit is in the log")
        try log.prefix(afterTwo.count + (log.count - afterTwo.count) / 2).write(to: crash.appendingPathComponent(NativeStore.fileName + "-wal"))
        try Data("3".utf8).write(to: crash.appendingPathComponent(NativeStore.hintName))
        r.launch.abandon()
        let after = launch(at: crash)
        XCTAssertEqual(kind(after.outcome), "load", "\(after.lines)")
        XCTAssertEqual(try page(after).data, [pile: piece, "foxy.cashu.log": "[1]"])
        after.launch.abandon()
    }

    /// A damaged file: the stop, START EMPTY, the damaged file kept aside, an empty wallet at stage 3; ERASE then
    /// removes what was set aside and nothing else.
    func testADamagedFileStopsAndStartEmptyKeepsItAside() throws {
        let first = launch()
        write(first, [(pile, piece)])
        first.launch.abandon()
        drainOpens()
        let url = NativeStore.file(in: folder)
        var bytes = try Data(contentsOf: url)
        bytes[100] ^= 0xFF
        try bytes.write(to: url)
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "damaged", "\(r.lines)")
        XCTAssertEqual(r.launch.stopButton, "START EMPTY")
        XCTAssertEqual(kind(launch().outcome), "damaged", "the stop holds at every launch until the button")
        let done = expectation(description: "started empty")
        var ok = false
        r.launch.startEmpty { ok = $0; done.fulfill() }
        wait(for: [done], timeout: 20)
        XCTAssertTrue(ok)
        XCTAssertTrue(NativeStore.setAsideFiles(folder: folder).contains { $0.name.hasPrefix("wallet.bad-") && $0.bytes > 0 })
        let n = launch()
        XCTAssertEqual(kind(n.outcome), "load", "\(n.lines)")
        XCTAssertEqual(try page(n).data, [:], "an empty wallet: the restore with the words follows")
        n.launch.erased()
        drain(n.launch)
        XCTAssertTrue(NativeStore.setAsideFiles(folder: folder).isEmpty, "ERASE removes the wallets set aside")
        n.launch.abandon()
        XCTAssertEqual(fileNow()?.reached, 3, "and leaves the file")
        XCTAssertEqual(fileNow()?.meta["startedEmpty"], "1")
    }

    /// START EMPTY cut short at each step: the next launch finishes it before anything else.
    func testStartEmptyCutShortIsFinishedByTheNextLaunch() throws {
        let same: (String?) -> String = { tag in (tag ?? "").isEmpty ? "none" : tag == Self.phoneSeed ? "same" : "different" }
        for step in 0...2 {
            drainOpens()
            try? FileManager.default.removeItem(at: folder)
            let first = launch()
            write(first, [(pile, piece)])
            first.launch.abandon()
            // a seed that is not the file's: the stop with START EMPTY
            StoreSeedLink.against = { _ in "different" }
            let stop = launch()
            XCTAssertEqual(kind(stop.outcome), "seedChanged")
            let done = expectation(description: "cut short")
            stop.launch.startEmpty(stopAfter: step) { _ in done.fulfill() }
            wait(for: [done], timeout: 20)
            StoreSeedLink.against = same
            let n = launch()
            XCTAssertEqual(kind(n.outcome), "load", "step \(step): \(n.lines)")
            XCTAssertEqual(try page(n).data, [:], "step \(step): the empty wallet, never the one set aside")
            n.launch.abandon()
        }
    }

    /// The file missing under its hint was the wallet: never a new phone's empty wallet in its place.
    func testAFileMissingUnderItsHintIsNeverANewWallet() throws {
        let first = launch()
        write(first, [(pile, piece)])
        first.launch.abandon()
        drainOpens()
        for name in try FileManager.default.contentsOfDirectory(atPath: folder.path) where name.hasPrefix(NativeStore.fileName) {
            try FileManager.default.removeItem(at: folder.appendingPathComponent(name))
        }
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "damaged")
        XCTAssertFalse(FileManager.default.fileExists(atPath: NativeStore.file(in: folder).path), "nothing made")
    }

    /// A file or a hint a newer build wrote: its own stop, with no button, and nothing changed.
    func testANewerFileStopsWithNoButton() throws {
        let first = launch()
        first.launch.abandon()
        drainOpens()
        try Data("4".utf8).write(to: folder.appendingPathComponent(NativeStore.hintName))
        let before = folderNow()
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "newer")
        XCTAssertNil(r.launch.stopButton)
        XCTAssertEqual(folderNow(), before)
    }

    /// The seed on the phone against the file's: another seed stops with START EMPTY; one the keychain cannot vouch
    /// for stops with CHECK. Neither opens the file.
    func testTheSeedDecidesAtTheLaunch() throws {
        launch().launch.abandon()
        StoreSeedLink.against = { _ in "different" }
        let a = launch()
        XCTAssertEqual(kind(a.outcome), "seedChanged")
        XCTAssertEqual(a.launch.stopButton, "START EMPTY")
        XCTAssertNil(a.launch.link)
        StoreSeedLink.against = { _ in "unknown" }
        let b = launch()
        XCTAssertEqual(kind(b.outcome), "seedUnknown")
        XCTAssertEqual(b.launch.stopButton, "CHECK")
    }

    /// The phone locked during the read decides nothing, never "damaged"; three in a row say so.
    func testALockedReadDecidesNothingAndThreeInARowSaySo() throws {
        launch().launch.abandon()
        for n in 1...2 {
            let r = launch(unlocked: { false })
            XCTAssertEqual(kind(r.outcome), "wait")
            XCTAssertEqual(defaults.integer(forKey: StoreLaunch.streakKey), n)
        }
        XCTAssertEqual(kind(launch(unlocked: { false }).outcome), "cannotOpen")
        XCTAssertTrue(NativeStore.setAsideFiles(folder: folder).isEmpty, "nothing set aside")
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "load")
        XCTAssertEqual(defaults.integer(forKey: StoreLaunch.streakKey), 0)
        r.launch.abandon()
    }

    /// A launch given up anywhere starts again cleanly, a launch begun while the one before is opening waits for it,
    /// and once the writer has the connection it is used on the writer's queue alone.
    func testALaunchGivenUpAnywhereStartsAgainCleanlyOnOneThread() throws {
        let a = StoreLaunch(folder: folder, defaults: defaults)
        let opened = expectation(description: "opened")
        a.begin(); a.whenOpened { opened.fulfill() }
        wait(for: [opened], timeout: 20)
        a.abandon()
        XCTAssertFalse(FileManager.default.fileExists(atPath: NativeStore.file(in: folder).path), "a missing file is made only once a launch has decided")
        for _ in 0..<8 {
            let b = StoreLaunch(folder: folder, defaults: defaults)
            b.begin()
            b.abandon()
            let r = launch()
            XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
            var off = -1
            r.launch.writer?.queue.sync { off = r.launch.store?.offQueueUses ?? -1 }
            XCTAssertEqual(off, 0, "the file was used off its writer's queue")
            r.launch.abandon()
        }
        XCTAssertEqual(defaults.integer(forKey: StoreLaunch.streakKey), 0)
    }

    /// The stop screen as the host runs it: the old store's stop shows its words and no button; a damaged store's
    /// shows START EMPTY, which runs the launch again once done.
    func testTheStopScreenShowsTheButtonTheStopNames() throws {
        try oldStore(history + [(pile, piece)])
        var shown: [(String, String?)] = []
        var again = 0
        let r = launch()
        let stop = StoreStop(launch: r.launch, host: StoreStop.Host(
            show: { words, button, tapped in shown.append((words, button)); if button != nil { tapped() } },
            line: { XCTFail("a line: \($0)") }, readSeed: { $0(.found) }, noSeed: {}, pageGone: {}, again: { again += 1 }))
        if case .stop(let words) = r.outcome { stop.show(words) }
        XCTAssertEqual(shown.first?.0, StoreLaunch.stopWords("oldStore"))
        XCTAssertNil(shown.first?.1)
        try FileManager.default.removeItem(at: webKit)
        let first = launch()
        first.launch.abandon()
        drainOpens()
        let url = NativeStore.file(in: folder)
        var bytes = try Data(contentsOf: url)
        bytes[100] ^= 0xFF
        try bytes.write(to: url)
        let d = launch()
        let stop2 = StoreStop(launch: d.launch, host: StoreStop.Host(
            show: { words, button, tapped in shown.append((words, button)); if button != nil { tapped() } },
            line: { XCTFail("a line: \($0)") }, readSeed: { $0(.found) }, noSeed: {}, pageGone: {}, again: { again += 1 }))
        let ran = expectation(description: "again")
        func poll() { if again > 0 { ran.fulfill() } else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.01, execute: poll) } }
        if case .stop(let words) = d.outcome { stop2.show(words) }
        poll()
        wait(for: [ran], timeout: 20)
        XCTAssertEqual(shown.last?.1, "START EMPTY")
        XCTAssertEqual(kind(launch().outcome), "load")
    }
}

/// A WebKit task the handler can be handed directly.
private final class Task: NSObject, WKURLSchemeTask {
    let request: URLRequest
    var status: Int?
    var body = Data()
    var finished = false
    var error: Error?
    init(_ request: URLRequest) { self.request = request }
    func didReceive(_ response: URLResponse) { status = (response as? HTTPURLResponse)?.statusCode }
    func didReceive(_ data: Data) { body.append(data) }
    func didFinish() { finished = true }
    func didFailWithError(_ error: Error) { self.error = error }
}

// MARK: - The on-chain address records an older version kept

/// A phone that starts on the file over an old store whose on-chain address records are quiet (past their first week,
/// nothing owed): the records come into the new file, each with the random key a claim on that address is signed with,
/// so a payment sent later to an old address can still be claimed. Nothing else of the old store comes, and nothing
/// of it is written.
extension StoreLaunchTests {

    private static let onchainKey = "foxy.cashu.onchain"
    private static func key(_ byte: String) -> String { String(repeating: byte, count: 32) }

    /// One record as the wallet writes it (JSON.stringify: no spaces, slashes as they are).
    private static func record(_ quote: String, mint: String, key: String, issued: Int = 0, paid: Int = 0, checked: Int = 1_700_000_500_000,
                               extra: String = "") -> String {
        "{\"quote\":\"\(quote)\",\"mint\":\"\(mint)\",\"privkey\":\"\(key)\",\"address\":\"bc1q\(quote)\",\"at\":1700000000000,"
            + "\"checked\":\(checked),\"seenAt\":\(checked),\"paid\":\(paid),\"issued\":\(issued),\"seenIssued\":\(issued)\(extra)}"
    }

    private static let q1 = record("q1", mint: "https://m.test/Bitcoin", key: key("a1"))
    private static let q2 = record("q2", mint: "https://other.test", key: key("b2"), issued: 20000, paid: 20000,
                                   extra: ",\"answer\":{\"quote\":\"q2\",\"request\":\"bc1qq2\"},\"outputs\":[{\"keysetId\":\"00aa\",\"from\":4,\"count\":3}]")
    private static let quiet = "[" + q1 + "," + q2 + "]"

    /// The records, byte for byte, and nothing else of the old store; WebKit's store untouched; again at every launch.
    func testAFreshStartCarriesTheOldStoresOnchainRecordsByteForByteAndNothingElse() throws {
        try oldStore(history + [(Self.onchainKey, Self.quiet)])
        let before = webKitNow()
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        XCTAssertEqual(try page(r).data, [Self.onchainKey: Self.quiet], "the records byte for byte, keys and all, and nothing else")
        r.launch.abandon()
        let f = try XCTUnwrap(fileNow())
        XCTAssertEqual(f.reached, 3)
        XCTAssertEqual(f.rows, [Self.onchainKey: Self.quiet])
        XCTAssertEqual(webKitNow(), before, "the old store is only ever read, from a copy")
        let again = launch()
        XCTAssertEqual(kind(again.outcome), "load")
        XCTAssertEqual(try page(again).data, [Self.onchainKey: Self.quiet], "carried once: a later launch opens the file as it is")
        again.launch.abandon()
        XCTAssertEqual(webKitNow(), before)
    }

    /// Several old stores (an older layout's, and the flash.* name an older build used): merged by quote at its mint, no
    /// record twice, every key kept; of two copies of one record, the one that says more was issued.
    func testSeveralOldStoresAreMergedByQuoteAndEveryKeyIsKept() throws {
        let q2early = Self.record("q2", mint: "https://other.test", key: Self.key("b2"))
        let q1there = Self.record("q1", mint: "https://third.test", key: Self.key("c3"))
        let q3 = Self.record("q3", mint: "https://m.test/Bitcoin", key: Self.key("d4"))
        try oldStore(history + [(Self.onchainKey, "[" + Self.q1 + "," + q2early + "]")], name: "AAAA")
        try oldStore([("flash.cashu.onchain", "[" + Self.q2 + "," + q1there + "," + q3 + "]"), ("foxy.contacts", "[{\"name\":\"Bo\"}]")], name: "BBBB")
        let before = webKitNow()
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        let data = try page(r).data
        XCTAssertEqual(Array(data.keys), [Self.onchainKey], "nothing else is carried")
        XCTAssertEqual(data[Self.onchainKey], "[" + Self.q1 + "," + Self.q2 + "," + q1there + "," + q3 + "]")
        r.launch.abandon()
        let list = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data((data[Self.onchainKey] ?? "").utf8)) as? [[String: Any]])
        XCTAssertEqual(Set(list.compactMap { $0["privkey"] as? String }), Set(["a1", "b2", "c3", "d4"].map(Self.key)), "every key")
        XCTAssertEqual(webKitNow(), before)
    }

    /// An on-chain record that may still be money (its first week, or paid more than issued) beside quiet ones in
    /// another store: every record comes into the new file, merged as quiet ones are, and nothing else.
    func testAnOnchainRecordThatMayBeMoneyComesWithQuietOnesBesideIt() throws {
        let now = Int(Date().timeIntervalSince1970 * 1000)
        let young = "{\"quote\":\"y\",\"mint\":\"https://m.test\",\"privkey\":\"\(Self.key("e5"))\",\"at\":\(now - 86_400_000)}"
        let owed = Self.record("o", mint: "https://m.test", key: Self.key("f6"), paid: 500)
        for (i, bad) in [young, owed].enumerated() {
            drainOpens()
            try? FileManager.default.removeItem(at: folder)
            try? FileManager.default.removeItem(at: webKit)
            try oldStore(history + [(Self.onchainKey, Self.quiet)], name: "AAAA")
            try oldStore([(Self.onchainKey, "[" + bad + "]")], name: "BB\(i)B")
            let before = webKitNow()
            let r = launch()
            XCTAssertEqual(kind(r.outcome), "load", "\(i): \(r.lines)")
            XCTAssertEqual(try page(r).data, [Self.onchainKey: "[" + Self.q1 + "," + Self.q2 + "," + bad + "]"], "\(i)")
            r.launch.abandon()
            XCTAssertEqual(webKitNow(), before)
        }
    }

    // MARK: Records that may still be money

    private static var nowMs: Int { Int(Date().timeIntervalSince1970 * 1000) }
    /// A record given out a while ago and shown again an hour ago, with its key: what a phone emptied in the previous
    /// version and opened here at once holds.
    private static func shownLately(_ quote: String = "s1", key: String = key("e5")) -> String {
        record(quote, mint: "https://m.test", key: key, extra: ",\"shown\":\(nowMs - 3_600_000)")
    }

    /// The previous version emptied, with an address shown an hour ago and no piece left: the launch goes, the record
    /// comes into the new file byte for byte with its key in the transaction that makes it the wallet, the old store
    /// is left as it is, and the next launch opens the file as it is with nothing written again.
    func testAnEmptiedWalletWithAnAddressShownLatelyStartsOnTheFileWithTheRecord() throws {
        let list = "[" + Self.shownLately() + "]"
        try oldStore(history + [(Self.onchainKey, list)])
        let before = webKitNow()
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        XCTAssertEqual(try page(r).data, [Self.onchainKey: list], "the record byte for byte, its key with it, and nothing else")
        r.launch.abandon()
        let f = try XCTUnwrap(fileNow())
        XCTAssertEqual(f.reached, 3)
        XCTAssertEqual(f.tag, Self.phoneSeed)
        XCTAssertEqual(f.rows, [Self.onchainKey: list])
        XCTAssertNotNil(f.meta["onchain"], "the file names the records it was given")
        XCTAssertEqual(webKitNow(), before, "the old store is only ever read, from a copy")
        let file = folderNow()
        for _ in 0..<2 {
            let again = launch()
            XCTAssertEqual(kind(again.outcome), "load", "\(again.lines)")
            XCTAssertEqual(try page(again).data, [Self.onchainKey: list], "once, never twice")
            again.launch.abandon()
            XCTAssertEqual(folderNow(), file, "nothing is written again")
        }
        XCTAssertEqual(webKitNow(), before)
    }

    /// A record the mint said was paid more than it issued, with its key: carried the same way, for the page to collect.
    func testARecordPaidMoreThanIssuedIsCarried() throws {
        let list = "[" + Self.record("o1", mint: "https://m.test", key: Self.key("f6"), paid: 5000) + "]"
        try oldStore(history + [(Self.onchainKey, list)])
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        XCTAssertEqual(try page(r).data, [Self.onchainKey: list])
        r.launch.abandon()
        XCTAssertEqual(kind(launch().outcome), "load")
        XCTAssertEqual(fileNow()?.rows, [Self.onchainKey: list])
    }

    /// Anything else that may be money beside such a record stops the launch as before, with nothing made.
    func testARecordShownLatelyBesideMoneyStillStops() throws {
        try oldStore(history + [(Self.onchainKey, "[" + Self.shownLately() + "]"), (pile, piece)])
        let before = webKitNow()
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "oldStore", "\(r.lines)")
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path), "nothing made")
        XCTAssertEqual(webKitNow(), before)
    }

    /// Records the launch cannot carry whole stop it as before: a value that is not a list of records, an entry that is
    /// not a record, two different copies of one record that may be money, and a store whose text was repaired.
    func testRecordsThatCannotBeCarriedWholeStillStop() throws {
        let young = Self.shownLately()
        let youngLater = Self.shownLately().replacingOccurrences(of: "\"checked\":1700000500000", with: "\"checked\":1700000900000")
        let cases: [([(String, String)], String?)] = [
            ([(Self.onchainKey, "7")], nil),
            ([(Self.onchainKey, "{\"quote\":\"q\"}")], nil),
            ([(Self.onchainKey, "[" + young + ",7]")], nil),
            ([(Self.onchainKey, "[" + young + ",\"" + young.replacingOccurrences(of: "\"", with: "\\\"") + "\"]")], nil),
            ([(Self.onchainKey, "[" + young + "]"), ("flash.cashu.onchain", "[" + youngLater + "]")], nil),
            ([(Self.onchainKey, "[" + young + "]"), ("foxy.contacts", "[{\"name\":\"A\"}]")], "foxy.contacts"),
        ]
        for (i, (items, lone)) in cases.enumerated() {
            drainOpens()
            try? FileManager.default.removeItem(at: folder)
            try? FileManager.default.removeItem(at: webKit)
            try oldStore(history + items, lone: lone)
            let before = webKitNow()
            let r = launch()
            XCTAssertEqual(kind(r.outcome), "oldStore", "\(i): \(r.lines)")
            XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path), "\(i): nothing made")
            XCTAssertEqual(webKitNow(), before, "\(i)")
        }
    }

    /// A file that is the wallet already and was not given these records (the previous version used again after it,
    /// and an address shown there): the stop as before, the file left byte for byte. Never a merge into the wallet.
    /// A record made on a trip back to the previous version, after the file was made: it comes into the wallet as a
    /// bring-in round, with the meta naming it, and the wallet is as it was (red team 2026-11-19, S4).
    func testARecordShownLatelyAfterTheFileWasMadeComesInAsARound() throws {
        let first = launch()
        write(first, [(pile, piece)])
        first.launch.abandon()
        let list = "[" + Self.shownLately() + "]"
        try oldStore(history + [(Self.onchainKey, list)])
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        r.launch.abandon()
        let f = try XCTUnwrap(fileNow())
        XCTAssertEqual(f.rows[pile], piece, "the wallet as it was")
        XCTAssertTrue((f.rows[Leftovers.recordKey] ?? "").contains(StoreScript.jsonString(list as NSString)), "\(f.rows)")
        XCTAssertEqual(f.meta["onchain"], WebStore.onchainGiven([list]))
        let file = folderNow()
        let again = launch()
        XCTAssertEqual(kind(again.outcome), "load")
        again.launch.abandon()
        XCTAssertEqual(folderNow(), file, "given once")
    }

    /// A kill at each write of the first launch over a record shown lately: the file is either not yet the wallet (set
    /// aside and made again at the next launch) or the wallet with the record and the meta naming it. Then once only.
    func testAKillAtEachWriteOverARecordShownLatelyLeavesNoWalletWithoutIt() throws {
        let list = "[" + Self.shownLately() + "]"
        for n in 0...2 {
            drainOpens()
            try? FileManager.default.removeItem(at: folder)
            try? FileManager.default.removeItem(at: webKit)
            try oldStore(history + [(Self.onchainKey, list)])
            StoreLaunch.newFileOpened = { $0.refuseWritesAfter = n }
            let r = launch()
            StoreLaunch.newFileOpened = nil
            r.launch.abandon()
            let f = try XCTUnwrap(fileNow())
            if f.reached >= 3 {
                XCTAssertEqual(f.rows, [Self.onchainKey: list], "\(n): the wallet has the record")
                XCTAssertNotNil(f.meta["onchain"], "\(n): and names it")
            } else {
                XCTAssertEqual(kind(r.outcome), "cannotOpen", "\(n): \(r.lines)")
                XCTAssertTrue(f.rows.isEmpty && f.meta["onchain"] == nil, "\(n): a file that is not the wallet holds nothing")
            }
            for _ in 0..<2 {
                let again = launch()
                XCTAssertEqual(kind(again.outcome), "load", "\(n): \(again.lines)")
                XCTAssertEqual(try page(again).data, [Self.onchainKey: list], "\(n): once")
                again.launch.abandon()
            }
        }
    }

    /// A kill at each write of the first launch: the file is either not yet the wallet (below stage 3, set aside and
    /// made again at the next launch) or the wallet with every record. The records, the stage and the seed's tag are one
    /// transaction.
    func testAKillAtEachWriteOfTheFirstLaunchLeavesNoWalletWithoutTheRecords() throws {
        for n in 0...2 {
            drainOpens()
            try? FileManager.default.removeItem(at: folder)
            try? FileManager.default.removeItem(at: webKit)
            try oldStore(history + [(Self.onchainKey, Self.quiet)])
            StoreLaunch.newFileOpened = { $0.refuseWritesAfter = n }
            let r = launch()
            StoreLaunch.newFileOpened = nil
            r.launch.abandon()
            let f = try XCTUnwrap(fileNow())
            if f.reached >= 3 {
                XCTAssertEqual(f.rows, [Self.onchainKey: Self.quiet], "\(n): the wallet has every record")
                XCTAssertEqual(f.tag, Self.phoneSeed, "\(n)")
            } else {
                XCTAssertEqual(kind(r.outcome), "cannotOpen", "\(n): \(r.lines)")
                XCTAssertTrue(f.rows.isEmpty, "\(n): a file that is not the wallet holds nothing")
            }
            let again = launch()
            XCTAssertEqual(kind(again.outcome), "load", "\(n): \(again.lines)")
            XCTAssertEqual(try page(again).data, [Self.onchainKey: Self.quiet], "\(n)")
            again.launch.abandon()
        }
    }

    /// A kill after the new file was opened and before its first write leaves an empty file at stage 0, which is not
    /// the wallet: the next launch sets it aside and makes the file with every record.
    func testAKillBeforeTheNewFileIsWrittenCarriesTheRecordsAtTheNextLaunch() throws {
        try oldStore(history + [(Self.onchainKey, Self.quiet)])
        guard case .good(let s) = NativeStore.open(folder: folder) else { return XCTFail() }
        s.close()
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        XCTAssertEqual(try page(r).data, [Self.onchainKey: Self.quiet])
        r.launch.abandon()
    }
}

// MARK: - What an older version left that its mint can say is done with

/// A phone emptied in Build 26 by sending a token (tests/fixtures/leftovers.json, made by Build 26's own wallet on a test
/// mint): its old store laid out as WebKit lays it out, the mint answering as the fixture says, the launch run as the app
/// runs it. The token claimed: the wallet opens with nothing brought. Not claimed: it opens with the token in the file
/// as a bring-in round. The mint silent: the stop, nothing made or written. A kill at each write of the launch: the
/// stop's road again, or the file whole with its round.
extension StoreLaunchTests {

    private func leftoverCase(_ name: String) throws -> (items: [(String, String)], now: Date, mint: LeftoversTests.Replay, c: [String: Any]) {
        let c = try XCTUnwrap(try LeftoversTests.fixture().first { $0["name"] as? String == name }, name)
        let items = LeftoversTests.items(c).map { ($0[0], $0[1]) }
        return (items, LeftoversTests.now(c), LeftoversTests.Replay(c["mintAnswers"] as? [String: Any]), c)
    }

    private func wireMint(_ m: LeftoversTests.Replay?, now: Date) {
        StoreLaunch.leftoverSend = m.map { r in { r.send($0, $1) } }
        StoreLaunch.leftoverReady = { true }
        StoreLaunch.leftoverY = LeftoversTests.yOf
        StoreLaunch.leftoverNow = { now }
        StoreLaunch.leftoverAnswerWait = 5
    }

    func testATokenNobodyClaimedComesIntoTheNewFileAndTheOldStoreIsLeft() throws {
        let k = try leftoverCase("unclaimed")
        try oldStore(k.items)
        let before = webKitNow()
        wireMint(k.mint, now: k.now)
        let r = launch(now: k.now)
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        XCTAssertGreaterThan(k.mint.asked.count, 0)
        let data = try page(r).data
        XCTAssertEqual(Array(data.keys), [Leftovers.recordKey], "the round alone")
        XCTAssertEqual(data[Leftovers.recordKey], k.c["record"] as? String, "byte for byte as the JavaScript side makes it")
        r.launch.abandon()
        let f = try XCTUnwrap(fileNow())
        XCTAssertEqual(f.reached, 3)
        XCTAssertEqual(f.meta[Leftovers.metaKey], k.c["print"] as? String)
        XCTAssertEqual(webKitNow(), before, "the old store is only ever read, from a copy")
        // the next launch asks nobody: the file names the old store asked about
        let asked = k.mint.asked.count
        let again = launch(now: k.now)
        XCTAssertEqual(kind(again.outcome), "load", "\(again.lines)")
        XCTAssertEqual(k.mint.asked.count, asked)
        again.launch.abandon()
    }

    func testATokenClaimedOpensTheWalletWithNothingBrought() throws {
        let k = try leftoverCase("claimed, the invoice run out")
        try oldStore(k.items)
        wireMint(k.mint, now: k.now)
        let r = launch(now: k.now)
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        XCTAssertEqual(try page(r).data, [:], "nothing brought")
        r.launch.abandon()
        XCTAssertEqual(fileNow()?.meta[Leftovers.metaKey], k.c["print"] as? String)
    }

    func testAMintThatDoesNotAnswerKeepsTheStopAndNothingIsWritten() throws {
        let k = try leftoverCase("the mint offline")
        try oldStore(k.items)
        let before = webKitNow()
        wireMint(LeftoversTests.Replay(nil), now: k.now)
        let r = launch(now: k.now)
        // a check that could not be made says so, and asks for another try online, with the way back below it
        XCTAssertEqual(kind(r.outcome), "leftoversUnchecked", "\(r.lines)")
        XCTAssertTrue(StoreLaunch.stopWords("leftoversUnchecked").contains("Open Foxy again when you're online."))
        XCTAssertTrue(StoreLaunch.stopWords("leftoversUnchecked").contains("Install \(StoreLaunch.previousBuild)."))
        // a mint that failed once: no LEAVE IT THERE (only a day on, a route up: StoreLeftBehindTests)
        XCTAssertNil(r.launch.stopButton)
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path), "nothing made")
        XCTAssertEqual(webKitNow(), before)
        // no route in time: the same
        StoreLaunch.leftoverReady = { false }
        StoreLaunch.leftoverRouteWait = 0.3
        XCTAssertEqual(kind(launch(now: k.now).outcome), "leftoversUnchecked")
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path))
        // and with nothing that can ask at all
        StoreLaunch.leftoverSend = nil
        XCTAssertEqual(kind(launch(now: k.now).outcome), "oldStore")
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path))
    }

    func testMoneyBesideTheLeftoversStopsWithNothingAsked() throws {
        let k = try leftoverCase("unclaimed")
        try oldStore(k.items + [(pile, piece)])
        wireMint(k.mint, now: k.now)
        let r = launch(now: k.now)
        XCTAssertEqual(kind(r.outcome), "oldStore", "\(r.lines)")
        XCTAssertEqual(k.mint.asked.count, 0, "nobody asked")
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path))
    }

    /// A kill at each write of the first launch: the file is not yet the wallet (set aside and made again, the mint
    /// asked again, at the next launch) or the wallet with its round and its meta. Never one without the other.
    func testAKillAtEachWriteLeavesTheStopsRoadOrTheWholeFile() throws {
        let k = try leftoverCase("unclaimed")
        for n in 0...2 {
            drainOpens()
            try? FileManager.default.removeItem(at: folder)
            try? FileManager.default.removeItem(at: webKit)
            try oldStore(k.items)
            wireMint(k.mint, now: k.now)
            StoreLaunch.newFileOpened = { $0.refuseWritesAfter = n }
            let r = launch(now: k.now)
            StoreLaunch.newFileOpened = nil
            r.launch.abandon()
            let f = try XCTUnwrap(fileNow())
            if f.reached >= 3 {
                XCTAssertEqual(f.rows, [Leftovers.recordKey: k.c["record"] as? String ?? "?"], "\(n): the wallet has its round")
                XCTAssertEqual(f.meta[Leftovers.metaKey], k.c["print"] as? String, "\(n): and the meta")
            } else {
                XCTAssertEqual(kind(r.outcome), "cannotOpen", "\(n): \(r.lines)")
                XCTAssertTrue(f.rows.isEmpty && f.meta[Leftovers.metaKey] == nil, "\(n): a file that is not the wallet holds nothing")
            }
            let asked = k.mint.asked.count
            let again = launch(now: k.now)
            XCTAssertEqual(kind(again.outcome), "load", "\(n): \(again.lines)")
            XCTAssertEqual(try page(again).data[Leftovers.recordKey], k.c["record"] as? String, "\(n)")
            if f.reached >= 3 { XCTAssertEqual(k.mint.asked.count, asked, "\(n): asked once") } else { XCTAssertGreaterThan(k.mint.asked.count, asked, "\(n): asked again") }
            again.launch.abandon()
        }
    }

    /// The previous version put back after the file was the wallet, and emptied by a token there: the file is kept, its
    /// rows as they were, and the live token joins it as a round in one transaction of its own.
    func testLeftoversAfterTheFileJoinTheWalletsOwnFile() throws {
        let k = try leftoverCase("unclaimed")
        let first = launch()
        write(first, [(pile, piece)])
        first.launch.abandon()
        try oldStore(k.items)
        wireMint(k.mint, now: k.now)
        let r = launch(now: k.now)
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        let data = try page(r).data
        XCTAssertEqual(data[pile], piece, "the wallet's own rows as they were")
        XCTAssertEqual(data[Leftovers.recordKey], k.c["record"] as? String)
        r.launch.abandon()
        XCTAssertEqual(fileNow()?.meta[Leftovers.metaKey], k.c["print"] as? String)
        // a strange record already in the file: nothing added, and the stop
        drainOpens()
        try? FileManager.default.removeItem(at: folder)
        try? FileManager.default.removeItem(at: webKit)
        let other = launch()
        write(other, [(Leftovers.recordKey, "{\"rounds\":[]}x")])
        other.launch.abandon()
        try oldStore(k.items)
        let s = launch(now: k.now)
        XCTAssertEqual(kind(s.outcome), "oldStore", "\(s.lines)")
        XCTAssertEqual(fileNow()?.rows[Leftovers.recordKey], "{\"rounds\":[]}x")
        XCTAssertNil(fileNow()?.meta[Leftovers.metaKey])
    }

    /// Leftovers beside an address shown lately: the mint is asked about the leftovers, and the round and the record
    /// come into the new file in the one transaction that makes it the wallet. The next launch asks nobody and writes
    /// nothing.
    func testLeftoversBesideARecordShownLatelyComeInTogether() throws {
        let k = try leftoverCase("unclaimed")
        let nowMs = Int(k.now.timeIntervalSince1970 * 1000)
        let list = "[{\"quote\":\"s1\",\"mint\":\"https://m.test\",\"privkey\":\"" + String(repeating: "e5", count: 32)
            + "\",\"address\":\"bc1qs1\",\"at\":\(nowMs - 30 * 86_400_000),\"shown\":\(nowMs - 3_600_000),\"checked\":\(nowMs - 60_000)}]"
        let items = k.items + [("foxy.cashu.onchain", list)]
        try oldStore(items)
        let before = webKitNow()
        wireMint(k.mint, now: k.now)
        let r = launch(now: k.now)
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        XCTAssertGreaterThan(k.mint.asked.count, 0, "the mint is asked about the leftovers")
        let data = try page(r).data
        XCTAssertEqual(Set(data.keys), [Leftovers.recordKey, "foxy.cashu.onchain"])
        XCTAssertEqual(data["foxy.cashu.onchain"], list)
        let store = Leftovers.Store(items: items.map { [$0.0, $0.1] })
        XCTAssertTrue((data[Leftovers.recordKey] ?? "").contains(store.print), "the round names its store")
        XCTAssertTrue((data[Leftovers.recordKey] ?? "").contains(Leftovers.outtoken), "and brings the token nobody claimed")
        r.launch.abandon()
        let f = try XCTUnwrap(fileNow())
        XCTAssertEqual(f.reached, 3)
        XCTAssertEqual(f.meta[Leftovers.metaKey], store.print)
        XCTAssertNotNil(f.meta["onchain"])
        XCTAssertEqual(webKitNow(), before)
        let asked = k.mint.asked.count
        let file = folderNow()
        let again = launch(now: k.now)
        XCTAssertEqual(kind(again.outcome), "load", "\(again.lines)")
        XCTAssertEqual(k.mint.asked.count, asked, "nobody asked again")
        XCTAssertEqual(try page(again).data, data)
        again.launch.abandon()
        XCTAssertEqual(folderNow(), file, "nothing written again")
    }

    /// The same, with a kill at each write of the first launch: the stop's road again, or the file whole with the round,
    /// the record and both metas. Never one without the other.
    func testAKillAtEachWriteOverLeftoversAndARecordLeavesTheWholeFileOrNone() throws {
        let k = try leftoverCase("unclaimed")
        let nowMs = Int(k.now.timeIntervalSince1970 * 1000)
        let list = "[{\"quote\":\"s1\",\"mint\":\"https://m.test\",\"privkey\":\"" + String(repeating: "e5", count: 32)
            + "\",\"at\":\(nowMs - 3_600_000)}]"
        for n in 0...2 {
            drainOpens()
            try? FileManager.default.removeItem(at: folder)
            try? FileManager.default.removeItem(at: webKit)
            try oldStore(k.items + [("foxy.cashu.onchain", list)])
            wireMint(k.mint, now: k.now)
            StoreLaunch.newFileOpened = { $0.refuseWritesAfter = n }
            let r = launch(now: k.now)
            StoreLaunch.newFileOpened = nil
            r.launch.abandon()
            let f = try XCTUnwrap(fileNow())
            if f.reached >= 3 {
                XCTAssertEqual(Set(f.rows.keys), [Leftovers.recordKey, "foxy.cashu.onchain"], "\(n)")
                XCTAssertEqual(f.rows["foxy.cashu.onchain"], list, "\(n)")
                XCTAssertTrue(f.meta[Leftovers.metaKey] != nil && f.meta["onchain"] != nil, "\(n)")
            } else {
                XCTAssertEqual(kind(r.outcome), "cannotOpen", "\(n): \(r.lines)")
                XCTAssertTrue(f.rows.isEmpty && f.meta[Leftovers.metaKey] == nil && f.meta["onchain"] == nil, "\(n)")
            }
            let again = launch(now: k.now)
            XCTAssertEqual(kind(again.outcome), "load", "\(n): \(again.lines)")
            let data = try page(again).data
            XCTAssertEqual(data["foxy.cashu.onchain"], list, "\(n): once")
            XCTAssertNotNil(data[Leftovers.recordKey], "\(n)")
            again.launch.abandon()
        }
    }
}

// MARK: - A wallet that was given the records

/// A wallet whose file was made with the old store's on-chain records keeps every stop a file has, with its button,
/// whatever those records are: a damaged file, a file gone under its hint, a changed seed, a seed to check. START EMPTY
/// gives its new file the records, so the next launch opens. A second copy of the same store asks for nothing; a record
/// new or changed in it is the old store's stop as before.
extension StoreLaunchTests {

    /// The cases a file is made with: an address shown lately, and one the mint said was paid more than it issued.
    private static var given: [(name: String, list: String)] {
        [("shown lately", "[" + shownLately() + "]"),
         ("owed", "[" + record("o1", mint: "https://m.test", key: key("f6"), paid: 5000) + "]")]
    }

    /// The first launch over an old store holding `list`, then a piece written by the page: the wallet's own money.
    private func carriedWallet(_ list: String) throws {
        drainOpens()
        try? FileManager.default.removeItem(at: folder)
        try? FileManager.default.removeItem(at: webKit)
        try oldStore(history + [(Self.onchainKey, list)])
        let first = launch()
        XCTAssertEqual(kind(first.outcome), "load", "\(first.lines)")
        write(first, [(pile, piece)])
        first.launch.abandon()
        drainOpens()
    }

    private func damageFile() throws {
        let url = NativeStore.file(in: folder)
        var bytes = try Data(contentsOf: url)
        bytes[100] ^= 0xFF
        try bytes.write(to: url)
    }

    private func startEmpty(_ r: Run, stopAfter: Int? = nil) -> Bool {
        let done = expectation(description: "started empty")
        var ok = false
        r.launch.startEmpty(stopAfter: stopAfter) { ok = $0; done.fulfill() }
        wait(for: [done], timeout: 20)
        return ok
    }

    /// The new file START EMPTY made: the records, and nothing else; then once only.
    private func opensWithTheRecords(_ list: String, now: Date = Date(), _ what: String) throws {
        let n = launch(now: now)
        XCTAssertEqual(kind(n.outcome), "load", "\(what): \(n.lines)")
        XCTAssertEqual(try page(n).data, [Self.onchainKey: list], "\(what): the records and their keys, and nothing else")
        n.launch.abandon()
        let f = try XCTUnwrap(fileNow(), what)
        XCTAssertEqual(f.meta["startedEmpty"], "1", what)
        XCTAssertNotNil(f.meta["onchain"], "\(what): the file names the records it was given")
        let file = folderNow()
        let again = launch(now: now)
        XCTAssertEqual(kind(again.outcome), "load", "\(what): \(again.lines)")
        again.launch.abandon()
        XCTAssertEqual(folderNow(), file, "\(what): nothing is written again")
    }

    /// The wallet's file damaged after the carry: the damaged stop with START EMPTY, at every launch and on any day,
    /// never the old store's; START EMPTY keeps the damaged file aside and the next launch opens with the records.
    func testADamagedFileThatWasGivenTheRecordsKeepsItsStopAndStartEmptyOpens() throws {
        let later = Date().addingTimeInterval(400 * 86400)
        for (name, list) in Self.given {
            for now in [Date(), later] where name == "owed" || now != later {
                try carriedWallet(list)
                try damageFile()
                let r = launch(now: now)
                XCTAssertEqual(kind(r.outcome), "damaged", "\(name): \(r.lines)")
                XCTAssertEqual(r.launch.stopButton, "START EMPTY", name)
                XCTAssertEqual(kind(launch(now: now).outcome), "damaged", "\(name): the stop holds until the button")
                XCTAssertTrue(startEmpty(r), name)
                XCTAssertTrue(NativeStore.setAsideFiles(folder: folder).contains { $0.name.hasPrefix("wallet.bad-") && $0.bytes > 0 }, name)
                try opensWithTheRecords(list, now: now, name)
            }
        }
    }

    /// The wallet's file gone under its hint after the carry: the damaged stop with START EMPTY, never a new wallet in
    /// its place and never the old store's stop; START EMPTY opens with the records.
    func testAFileGoneUnderItsHintAfterTheCarryKeepsItsStopAndStartEmptyOpens() throws {
        for (name, list) in Self.given {
            try carriedWallet(list)
            for file in try FileManager.default.contentsOfDirectory(atPath: folder.path) where file.hasPrefix(NativeStore.fileName) {
                try FileManager.default.removeItem(at: folder.appendingPathComponent(file))
            }
            let r = launch()
            XCTAssertEqual(kind(r.outcome), "damaged", "\(name): \(r.lines)")
            XCTAssertEqual(r.launch.stopButton, "START EMPTY", name)
            XCTAssertFalse(FileManager.default.fileExists(atPath: NativeStore.file(in: folder).path), "\(name): nothing made")
            XCTAssertTrue(startEmpty(r), name)
            try opensWithTheRecords(list, name)
        }
    }

    /// A seed changed after the carry: the seed's own stop with START EMPTY, which opens with the records at the next
    /// launch and at every launch after, on any day. A seed to check: CHECK.
    func testASeedChangedAfterTheCarryKeepsItsStopAndStartEmptyOpens() throws {
        let same: (String?) -> String = { tag in (tag ?? "").isEmpty ? "none" : tag == Self.phoneSeed ? "same" : "different" }
        for (name, list) in Self.given {
            try carriedWallet(list)
            StoreSeedLink.against = { _ in "unknown" }
            let u = launch()
            XCTAssertEqual(kind(u.outcome), "seedUnknown", "\(name): \(u.lines)")
            XCTAssertEqual(u.launch.stopButton, "CHECK", name)
            StoreSeedLink.against = { _ in "different" }
            let r = launch()
            XCTAssertEqual(kind(r.outcome), "seedChanged", "\(name): \(r.lines)")
            XCTAssertEqual(r.launch.stopButton, "START EMPTY", name)
            XCTAssertTrue(startEmpty(r), name)
            StoreSeedLink.against = same
            try opensWithTheRecords(list, name)
            if name == "owed" { try opensWithTheRecords(list, now: Date().addingTimeInterval(400 * 86400), "\(name), 400 days on") }
        }
    }

    /// START EMPTY over a wallet given the records, cut short at each step: the next launch finishes it with the
    /// records, and opens.
    func testStartEmptyCutShortAfterTheCarryIsFinishedWithTheRecords() throws {
        let list = Self.given[1].list
        for step in 0...2 {
            try carriedWallet(list)
            try damageFile()
            let r = launch()
            XCTAssertEqual(kind(r.outcome), "damaged", "step \(step): \(r.lines)")
            _ = startEmpty(r, stopAfter: step)
            try opensWithTheRecords(list, "step \(step)")
        }
    }

    /// A store of history alone (no record that may be money) under a damaged wallet: START EMPTY gives the new file
    /// its quiet records too, as a new file is given them.
    func testStartEmptyGivesTheNewFileTheQuietRecordsToo() throws {
        try carriedWallet(Self.quiet)
        try damageFile()
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "damaged", "\(r.lines)")
        XCTAssertTrue(startEmpty(r))
        try opensWithTheRecords(Self.quiet, "quiet")
    }

    /// A second copy of the same store, read after the carry, asks for nothing: the file has every record in it. A
    /// record new in that copy, or one changed in what it says of the address (shown, paid, issued, seen issued, its
    /// counters), is the old store's stop, with the file left byte for byte.
    func testASecondCopyOfTheSameStoreOpensAndANewOrChangedRecordStops() throws {
        let list = Self.given[0].list
        try carriedWallet(list)
        try oldStore(history + [(Self.onchainKey, list)], name: "BBBB")
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        XCTAssertEqual(try page(r).data[pile], piece, "the wallet as it is")
        r.launch.abandon()
        var others = [("new", "[" + Self.shownLately("s2", key: Self.key("c7")) + "]")]
        for (field, from, to) in [("paid", "\"paid\":0", "\"paid\":1000"), ("issued", "\"issued\":0", "\"issued\":1000"),
                                  ("seenIssued", "\"seenIssued\":0", "\"seenIssued\":1000"),
                                  ("shown", "\"shown\":", "\"shown\":1"),
                                  ("outputs", "\"seenIssued\":0", "\"seenIssued\":0,\"outputs\":[{\"keysetId\":\"00aa\",\"from\":4,\"count\":3}]")] {
            let changed = list.replacingOccurrences(of: from, with: to)
            XCTAssertNotEqual(changed, list, field)
            others.append(("changed " + field, changed))
        }
        for (what, other) in others {
            // the store the file was given, as it is now (a second copy with the other text would be two copies of one record):
            // a record new or changed since comes in as a round, which the page joins by its quote (red team 2026-11-19, S4)
            try FileManager.default.removeItem(at: webKit)
            try oldStore(history + [(Self.onchainKey, other)])
            let s = launch()
            XCTAssertEqual(kind(s.outcome), "load", "\(what): \(s.lines)")
            s.launch.abandon()
            let f = try XCTUnwrap(fileNow())
            XCTAssertEqual(f.rows[pile], piece, "\(what): the wallet as it was")
            XCTAssertTrue((f.rows[Leftovers.recordKey] ?? "").contains(StoreScript.jsonString(other as NSString)), what)
            XCTAssertEqual(f.meta["onchain"], WebStore.onchainGiven([other]), what)
        }
    }

    /// The launch's line about the records says the file could not be read to check them when it cannot be, never
    /// that it was not made with them.
    func testTheLineSaysTheFileCannotBeReadToCheck() throws {
        try carriedWallet(Self.given[0].list)
        try damageFile()
        let r = launch()
        XCTAssertTrue(r.lines.contains { $0.contains("on-chain") && $0.contains("the file cannot be read to check") }, "\(r.lines)")
        XCTAssertFalse(r.lines.contains { $0.contains("was not made with them") }, "\(r.lines)")
        // a damaged file nothing says was ever the wallet (no hint, no stage readable): the old store's stop, as before
        try FileManager.default.removeItem(at: folder.appendingPathComponent(NativeStore.hintName))
        let url = NativeStore.file(in: folder)
        var bytes = try Data(contentsOf: url)
        for i in 0..<16 { bytes[i] = 0 }
        try bytes.write(to: url)
        let s = launch()
        XCTAssertEqual(kind(s.outcome), "oldStore", "\(s.lines)")
        XCTAssertTrue(s.lines.contains { $0.contains("on-chain") && $0.contains("the file cannot be read to check") }, "\(s.lines)")
    }

    /// A launch that decided to make a new file and finds one there by then that is not empty (another launch's: one
    /// holding rows, or a wallet with none yet) puts nothing into it: it stops, and the file is left byte for byte.
    func testANewFileThatIsNotEmptyByThenIsNotWrittenInto() throws {
        let list = Self.given[0].list
        let held: [NativeStore.Change] = [NativeStore.Change(key: "foxy.cashu.onchain", value: "[]"),
                                          NativeStore.Change(key: "foxy.cashu.proofs.https://m.test", value: "[1]")]
        for (what, rows) in [("rows", held), ("a wallet with none", [])] {
            drainOpens()
            try? FileManager.default.removeItem(at: folder)
            try? FileManager.default.removeItem(at: webKit)
            try oldStore(history + [(Self.onchainKey, list)])
            var made: [String: Data] = [:]
            let r = launch(between: { [folder] _ in
                guard case .good(let s) = NativeStore.open(folder: folder) else { return XCTFail("a file") }
                try? s.put(rows, meta: ["reached": "3"])
                s.close()
                made = self.folderNow()
            })
            XCTAssertEqual(kind(r.outcome), "cannotOpen", "\(what): \(r.lines)")
            r.launch.abandon()
            XCTAssertEqual(folderNow(), made, "\(what): the file is left byte for byte")
            let f = try XCTUnwrap(fileNow())
            XCTAssertEqual(f.rows.count, rows.count, "\(what): nothing put into it")
            XCTAssertNil(f.meta["onchain"], what)
            XCTAssertNil(f.meta["startedNew"], what)
        }
    }
}

// MARK: - A trip back to the previous version, an older START EMPTY, a changed seed

/// After the carry the previous version may be opened again: its watcher writes when it last asked about each address,
/// and nothing else. That is no change to the records. A START EMPTY an older build left unfinished is finished with the
/// records this launch reads. After a changed seed, START EMPTY gives the new file the records without the counter
/// ranges another seed's claims reserved.
extension StoreLaunchTests {

    /// The previous version opened after the carry: the asking times it writes (`checked`, `seenAt`) change no record,
    /// so the wallet opens as it is, writes nothing, on any day.
    func testATripBackToThePreviousVersionDoesNotStopTheWallet() throws {
        let later = Date().addingTimeInterval(400 * 86400)
        for (name, list) in Self.given {
            try carriedWallet(list)
            let paced = list.replacingOccurrences(of: "\"checked\":1700000500000", with: "\"checked\":\(Self.nowMs)")
                .replacingOccurrences(of: "\"seenAt\":1700000500000", with: "\"seenAt\":\(Self.nowMs)")
            XCTAssertNotEqual(paced, list, name)
            try oldStore(history + [(Self.onchainKey, paced)])
            for now in [Date(), Date().addingTimeInterval(6 * 86400), later] where name == "owed" || now != later {
                let file = folderNow()
                let r = launch(now: now)
                XCTAssertEqual(kind(r.outcome), "load", "\(name): \(r.lines)")
                XCTAssertEqual(try page(r).data[pile], piece, "\(name): the wallet as it is")
                r.launch.abandon()
                XCTAssertEqual(folderNow(), file, "\(name): nothing written")
            }
        }
    }

    /// A START EMPTY an older build cut short (its mark names no records): this launch finishes it, and the new file
    /// takes the records this launch reads in the old stores, with their counters left out, as after a changed seed.
    /// The next launch writes nothing; a mark that names records, even none, is finished as it says.
    func testAStartEmptyAnOlderBuildLeftTakesTheRecordsThisLaunchReads() throws {
        let list = Self.given[1].list
        for now in [Date(), Date().addingTimeInterval(400 * 86400)] {
            try carriedWallet(list)
            try damageFile()
            let r = launch(now: now)
            XCTAssertEqual(kind(r.outcome), "damaged", "\(r.lines)")
            _ = startEmpty(r, stopAfter: 0)
            let markURL = folder.appendingPathComponent(StoreLaunch.startingEmptyName)
            var o = try XCTUnwrap(try JSONSerialization.jsonObject(with: try Data(contentsOf: markURL)) as? [String: Any])
            o.removeValue(forKey: StoreLaunch.markOnchain)
            o.removeValue(forKey: StoreLaunch.markOnchainGiven)
            try JSONSerialization.data(withJSONObject: o).write(to: markURL)
            try opensWithTheRecords(list, now: now, "an older build's mark")
        }
    }

    /// The file such a mark leaves, as the launch finds it: given the records, without their counter ranges, while it
    /// holds nothing; given nothing when it holds rows by then, or when the old stores stop the launch.
    func testAFileAnOlderMarkMadeIsGivenTheRecordsOnlyWhileEmpty() throws {
        let ranged = Self.record("o3", mint: "https://m.test", key: Self.key("f8"), paid: 5000,
                                 extra: ",\"outputs\":[{\"keysetId\":\"00aa\",\"from\":4,\"count\":3}],\"outputsMint\":\"https://m.test\"")
        let list = "[" + ranged + "]"
        func flagged(_ rows: [NativeStore.Change]) throws {
            drainOpens()
            try? FileManager.default.removeItem(at: folder)
            try? FileManager.default.removeItem(at: webKit)
            guard case .good(let s) = NativeStore.open(folder: folder) else { return XCTFail("a file") }
            try s.put(rows, meta: ["reached": "3", "startedEmpty": "1", "seedTag": Self.phoneSeed, StoreLaunch.fromLookKey: "1"])
            s.close()
        }
        // empty: the records, without their ranges, and the meta; once
        try flagged([])
        try oldStore(history + [(Self.onchainKey, list)])
        let r = launch()
        XCTAssertEqual(kind(r.outcome), "load", "\(r.lines)")
        let carried = try XCTUnwrap(try page(r).data[Self.onchainKey])
        r.launch.abandon()
        let rec = try XCTUnwrap((try JSONSerialization.jsonObject(with: Data(carried.utf8)) as? [[String: Any]])?.first)
        XCTAssertNil(rec["outputs"])
        XCTAssertNil(rec["outputsMint"])
        XCTAssertEqual(rec["privkey"] as? String, Self.key("f8"))
        XCTAssertEqual(fileNow()?.meta["onchain"], WebStore.onchainGiven([list]))
        let file = folderNow()
        let again = launch()
        XCTAssertEqual(kind(again.outcome), "load", "\(again.lines)")
        again.launch.abandon()
        XCTAssertEqual(folderNow(), file, "nothing written again")
        // rows by then: nothing given in place, and the records come as a round, as to any wallet not given them
        try flagged([NativeStore.Change(key: pile as NSString, value: piece as NSString)])
        try oldStore(history + [(Self.onchainKey, list)])
        let h = launch()
        XCTAssertEqual(kind(h.outcome), "load", "\(h.lines)")
        h.launch.abandon()
        XCTAssertEqual(fileNow()?.rows[pile], piece, "nothing put over a file that holds rows")
        XCTAssertNil(fileNow()?.rows[Self.onchainKey])
        XCTAssertTrue((fileNow()?.rows[Leftovers.recordKey] ?? "").contains(Self.key("f8")))
        XCTAssertEqual(fileNow()?.meta["onchain"], WebStore.onchainGiven([list]))
        // money in the old stores: nothing written at all
        try flagged([])
        try oldStore(history + [(Self.onchainKey, list), (pile, piece)])
        let before = folderNow()
        let m = launch()
        XCTAssertEqual(kind(m.outcome), "oldStore", "\(m.lines)")
        m.launch.abandon()
        XCTAssertEqual(folderNow(), before, "nothing written over old stores that hold money")
    }

    /// A record with the counter ranges of a claim (its `outputs`), given to a wallet whose seed then changed: START
    /// EMPTY gives the new file the record, its key and every other field, without those ranges, at once and when cut
    /// short. Over a damaged file (the same seed) the record comes byte for byte.
    func testAfterASeedChangeStartEmptyLeavesOutAnotherSeedsCounters() throws {
        let same: (String?) -> String = { tag in (tag ?? "").isEmpty ? "none" : tag == Self.phoneSeed ? "same" : "different" }
        let owed = Self.record("o2", mint: "https://m.test", key: Self.key("f7"), issued: 1000, paid: 5000,
                               extra: ",\"outputs\":[{\"keysetId\":\"00aa\",\"from\":4,\"count\":3}],\"outputsMint\":\"https://m.test\"")
        let list = "[" + owed + "]"
        for step in [nil, 0] as [Int?] {
            try carriedWallet(list)
            StoreSeedLink.against = { _ in "different" }
            let r = launch()
            XCTAssertEqual(kind(r.outcome), "seedChanged", "\(r.lines)")
            _ = startEmpty(r, stopAfter: step)
            if step == 0 {
                let mark = try Data(contentsOf: folder.appendingPathComponent(StoreLaunch.startingEmptyName))
                let o = try XCTUnwrap(try JSONSerialization.jsonObject(with: mark) as? [String: Any])
                XCTAssertNotNil(o[StoreLaunch.markOnchainGiven], "the mark names what the file is given")
                XCTAssertFalse((o[StoreLaunch.markOnchain] as? String ?? "").contains("outputs"), "and holds no counter ranges")
            }
            StoreSeedLink.against = same
            let n = launch()
            XCTAssertEqual(kind(n.outcome), "load", "\(String(describing: step)): \(n.lines)")
            let carried = try XCTUnwrap(try page(n).data[Self.onchainKey])
            n.launch.abandon()
            let records = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(carried.utf8)) as? [[String: Any]])
            XCTAssertEqual(records.count, 1)
            let rec = try XCTUnwrap(records.first)
            XCTAssertNil(rec["outputs"], "another seed's counters are not the new seed's")
            XCTAssertNil(rec["outputsMint"])
            let want = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(owed.utf8)) as? [String: Any])
            for (k, v) in want where k != "outputs" && k != "outputsMint" {
                XCTAssertEqual("\(rec[k] ?? "none")", "\(v)", "\(k) kept")
            }
            let file = folderNow()
            let again = launch()
            XCTAssertEqual(kind(again.outcome), "load", "\(again.lines)")
            again.launch.abandon()
            XCTAssertEqual(folderNow(), file, "nothing written again")
        }
        // the same seed: the record as it was
        try carriedWallet(list)
        try damageFile()
        let d = launch()
        XCTAssertEqual(kind(d.outcome), "damaged", "\(d.lines)")
        XCTAssertTrue(startEmpty(d))
        try opensWithTheRecords(list, "a damaged file")
    }
}
