import XCTest
import WebKit
import SQLite3
#if canImport(FoxyWebStore)
@testable import FoxyWebStore
#else
@testable import Foxy
#endif

/// The page's fixed address, the handler that serves it, and the look at what an
/// older version left in WebKit's stores (Foxy/WebStore). Runs in FoxyTests and in
/// tools/nativetests, where the files are their own module, FoxyWebStore, and the
/// web views are a Mac's: nothing they load leaves the scheme handler.
final class WebStoreTests: XCTestCase {

    private var temp: URL!

    override func setUpWithError() throws {
        temp = FileManager.default.temporaryDirectory.appendingPathComponent("webstore-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: temp)
    }

    // MARK: Fixtures: stores laid out and written the way WebKit writes them

    enum Stored {
        case utf16(String)   // a blob of UTF-16LE code units: what WebKit writes
        case text(String)    // a TEXT value
        case loneAfter(String) // UTF-16LE with a lone surrogate after it, which no text carries exactly
    }

    /// A localstorage database with WebKit's table. With `keepOpen`, the
    /// connection is returned open in WAL mode, so the items are still only in
    /// the -wal file beside a near-empty database, as a running WebKit leaves it.
    @discardableResult
    private func makeStore(_ file: URL, _ items: [(String, Stored)], keepOpen: Bool = false) throws -> OpaquePointer? {
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        var db: OpaquePointer?
        XCTAssertEqual(sqlite3_open(file.path, &db), SQLITE_OK)
        if keepOpen {
            XCTAssertEqual(sqlite3_exec(db, "PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;", nil, nil, nil), SQLITE_OK)
        }
        XCTAssertEqual(sqlite3_exec(db, "CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB NOT NULL ON CONFLICT FAIL);", nil, nil, nil), SQLITE_OK)
        let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
        for (key, value) in items {
            var st: OpaquePointer?
            XCTAssertEqual(sqlite3_prepare_v2(db, "INSERT INTO ItemTable (key, value) VALUES (?, ?)", -1, &st, nil), SQLITE_OK)
            sqlite3_bind_text(st, 1, key, -1, transient)
            switch value {
            case .utf16(let s):
                var bytes: [UInt8] = []
                for u in s.utf16 { bytes.append(UInt8(u & 0xff)); bytes.append(UInt8(u >> 8)) }
                sqlite3_bind_blob(st, 2, bytes, Int32(bytes.count), transient)
            case .text(let s):
                sqlite3_bind_text(st, 2, s, -1, transient)
            case .loneAfter(let s):
                var bytes: [UInt8] = []
                for u in s.utf16 { bytes.append(UInt8(u & 0xff)); bytes.append(UInt8(u >> 8)) }
                bytes += [0x00, 0xD8]
                sqlite3_bind_blob(st, 2, bytes, Int32(bytes.count), transient)
            }
            XCTAssertEqual(sqlite3_step(st), SQLITE_DONE)
            sqlite3_finalize(st)
        }
        if keepOpen { return db }
        sqlite3_close(db)
        return nil
    }

    /// WebKit's `origin` file: scheme and host as length-prefixed strings, twice.
    private func originFile(_ scheme: String, _ host: String) -> Data {
        var d = Data()
        for _ in 0..<2 {
            for part in [scheme, host] {
                var n = UInt32(part.utf8.count).littleEndian
                d.append(Data(bytes: &n, count: 4))
                d.append(1)
                d.append(Data(part.utf8))
            }
            d.append(0)
        }
        return d
    }

    /// A store in the iOS 17+ layout: Default/<a>/<b>/LocalStorage/localstorage.sqlite3.
    @discardableResult
    private func bucket(_ root: URL, _ name: String, origin: (String, String), _ items: [(String, Stored)],
                        modified: Date? = nil, keepOpen: Bool = false) throws -> (URL, OpaquePointer?) {
        let folder = root.appendingPathComponent("WebsiteData/Default/\(name)/\(name)", isDirectory: true)
        let file = folder.appendingPathComponent("LocalStorage/localstorage.sqlite3")
        let db = try makeStore(file, items, keepOpen: keepOpen)
        try originFile(origin.0, origin.1).write(to: folder.appendingPathComponent("origin"))
        if let modified {
            try FileManager.default.setAttributes([.modificationDate: modified], ofItemAtPath: file.path)
        }
        return (file, db)
    }

    /// Roughly what a used wallet holds: piles, history, settings.
    private func wallet(piles: Int, extra: Int = 0) -> [(String, Stored)] {
        var items: [(String, Stored)] = [
            ("foxy.schema", .utf16("2")),
            ("foxy.cashu.mint", .utf16("https://mint.example")),
            ("foxy.cashu.log", .utf16("[{\"t\":1,\"sats\":21,\"note\":\"h\u{e9}llo \u{1F98A}\"}]")),
            ("foxy.backed.up", .text("1")),
            ("foxy.cashu.quotes", .utf16("[]")),
        ]
        for i in 0..<piles { items.append(("foxy.cashu.proofs.https://m\(i).example", .utf16("[{\"amount\":\(i + 1)}]"))) }
        for i in 0..<extra { items.append(("foxy.setting.\(i)", .utf16("on"))) }
        return items
    }

    private func scan(_ root: URL) -> WebStore.Scan {
        WebStore.scan(webKit: root, scratch: temp.appendingPathComponent("scratch"))
    }

    // MARK: Reading a store

    func testBothValueEncodingsAreReadExactly() throws {
        let file = temp.appendingPathComponent("LocalStorage/localstorage.sqlite3")
        try makeStore(file, [
            ("blob", .utf16("h\u{e9}llo \u{1F98A} {\"a\":[1,2]}")),
            ("text", .text("plain \u{e9}")),
            ("empty", .utf16("")),
            ("long", .utf16(String(repeating: "x", count: 100_000))),
        ])
        let read = try WebStore.items(of: file, scratch: temp.appendingPathComponent("s"))
        let got = Dictionary(uniqueKeysWithValues: read.items.map { ($0[0], $0[1]) })
        XCTAssertEqual(got["blob"], "h\u{e9}llo \u{1F98A} {\"a\":[1,2]}")
        XCTAssertEqual(got["text"], "plain \u{e9}")
        XCTAssertEqual(got["empty"], "")
        XCTAssertEqual(got["long"]?.count, 100_000)
        XCTAssertEqual(read.repaired, 0)
        XCTAssertFalse(FileManager.default.fileExists(atPath: temp.appendingPathComponent("s").path + "/x"),
                       "the copy it read from is gone")
    }

    func testTheWalletsKeysAreCountedAsThePageCountsThem() throws {
        let file = temp.appendingPathComponent("LocalStorage/localstorage.sqlite3")
        try makeStore(file, [
            ("foxy.schema", .utf16("2")),                      // every launch writes it: not the wallet
            ("foxy.seed.v1.toPhone", .utf16("{\"at\":1}")),   // a one-time move's record
            ("foxy.cashu.quotes", .utf16("[]")),               // empty
            ("foxy.price.last", .utf16("0")),                  // empty
            ("flash.cashu.proofs", .utf16("[{\"amount\":1}]")), // the old name of the pile
            ("foxy.cashu.proofs.https://a.example", .text("[{\"amount\":2}]")),
            ("other", .utf16("x")),                             // not the wallet's
            ("foxy-store-mark", .utf16("aaaa")),                // an older version's mark: not the wallet's
        ])
        let c = try WebStore.summary(of: file, scratch: temp.appendingPathComponent("s"))
        XCTAssertEqual(c, WebStore.Contents(items: 8, keys: 2, piles: 2))
    }

    func testEveryStoreIsFoundAndReadFromACopyEvenWhenItsItemsAreOnlyInTheLog() throws {
        let root = temp.appendingPathComponent("WebKit")
        let (liveFile, live) = try bucket(root, "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", origin: ("file", ""),
                                          wallet(piles: 3), keepOpen: true)
        defer { sqlite3_close(live) }
        XCTAssertTrue(FileManager.default.fileExists(atPath: liveFile.path + "-wal"), "the fixture keeps its items in the log")
        try bucket(root, "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB", origin: ("foxy-app", "wallet"), [])
        // the layout before iOS 17
        try makeStore(root.appendingPathComponent("WebsiteData/LocalStorage/file__0.localstorage"), wallet(piles: 1))

        func listing() -> [String: Int] {
            var out: [String: Int] = [:]
            for case let url as URL in FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil)! {
                out[url.path] = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? -1
            }
            return out
        }
        let before = listing()
        let found = scan(root)
        XCTAssertEqual(listing(), before, "nothing is written beside WebKit's own files")
        XCTAssertEqual(found.unread, [])
        XCTAssertEqual(found.buckets.map(\.path), [
            "WebsiteData/Default/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
            "WebsiteData/Default/BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB/BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
            "WebsiteData/LocalStorage/file__0.localstorage",
        ])
        XCTAssertEqual(found.buckets.map(\.origin), ["file", "foxy-app://wallet", "file"])
        XCTAssertEqual(found.buckets[0].contents.piles, 3, "the items only in the -wal are read")
        XCTAssertEqual(found.buckets[0].contents.keys, 6, "mint, history, backed-up and three piles; not the schema or the empty quotes")
        XCTAssertEqual(found.buckets[1].contents.keys, 0)
        XCTAssertEqual(found.buckets[2].contents.piles, 1)
    }

    func testTheOriginFileIsReadForTheLog() {
        XCTAssertEqual(WebStore.originLabel(originFile("file", "")), "file")
        XCTAssertEqual(WebStore.originLabel(originFile("foxy-app", "wallet")), "foxy-app://wallet")
        XCTAssertEqual(WebStore.originLabel(Data()), "?")
        XCTAssertEqual(WebStore.legacyOrigin(URL(fileURLWithPath: "/a/file__0.localstorage")), "file")
    }

    // MARK: The scheme handler

    private func webRoot() throws -> URL {
        let root = temp.appendingPathComponent("Caches/web", isDirectory: true)
        try FileManager.default.createDirectory(at: root.appendingPathComponent("img"), withIntermediateDirectories: true)
        try Data("<!doctype html><title>t</title>".utf8).write(to: root.appendingPathComponent("index.html"))
        try Data("window.ran = 1;".utf8).write(to: root.appendingPathComponent("app.js"))
        try Data((0..<100).map { UInt8($0) }).write(to: root.appendingPathComponent("img/a.png"))
        try Data("hidden".utf8).write(to: root.appendingPathComponent(".hidden.html"))
        // beside the folder, and a link out of it
        try Data("secret".utf8).write(to: temp.appendingPathComponent("Caches/outside.html"))
        try FileManager.default.createSymbolicLink(at: root.appendingPathComponent("link.html"),
                                                   withDestinationURL: temp.appendingPathComponent("Caches/outside.html"))
        return root
    }

    private func get(_ address: String, method: String = "GET", range: String? = nil, root: URL) -> WebSchemeHandler.Outcome {
        var r = URLRequest(url: URL(string: address)!)
        r.httpMethod = method
        if let range { r.setValue(range, forHTTPHeaderField: "Range") }
        return WebSchemeHandler.outcome(for: r, root: root)
    }

    func testOnlyFilesInsideTheStagedFolderAreServedAndOnlyToGET() throws {
        let root = try webRoot()
        guard case .reply(let page) = get("foxy-app://wallet/index.html", root: root) else { return XCTFail() }
        XCTAssertEqual(page.status, 200)
        XCTAssertEqual(page.headers["Content-Type"], "text/html; charset=utf-8")
        XCTAssertEqual(String(decoding: page.body, as: UTF8.self), "<!doctype html><title>t</title>")
        guard case .reply(let js) = get("foxy-app://wallet/app.js", root: root) else { return XCTFail() }
        XCTAssertEqual(js.headers["Content-Type"], "text/javascript; charset=utf-8")
        XCTAssertEqual(js.headers["X-Content-Type-Options"], "nosniff")
        guard case .reply = get("foxy-app://wallet/img/a.png", root: root) else { return XCTFail("a subfolder's file") }

        for refused in [
            "foxy-app://wallet/../outside.html",
            "foxy-app://wallet/%2e%2e/outside.html",
            "foxy-app://wallet/img/..%2f..%2foutside.html",
            "foxy-app://wallet/img/%2e%2e/%2e%2e/outside.html",
            "foxy-app://wallet/link.html",           // a link out of the folder
            "foxy-app://wallet/.hidden.html",        // the page hash leaves dot-files out
            "foxy-app://wallet/img",                  // a folder
            "foxy-app://wallet/img/",
            "foxy-app://wallet/",
            "foxy-app://wallet/missing.js",
            "foxy-app://wallet:8080/index.html",
            "foxy-app://user@wallet/index.html",
            "foxy-app://other/index.html",
            "file:///index.html",
            "https://wallet/index.html",
        ] {
            guard case .refused = get(refused, root: root) else { return XCTFail("served: \(refused)") }
        }
        for method in ["POST", "PUT", "HEAD", "DELETE", "OPTIONS"] {
            guard case .refused = get("foxy-app://wallet/index.html", method: method, root: root) else {
                return XCTFail("\(method) was served")
            }
        }
    }

    /// The task is answered on the main thread once its file is read off it (PERF-APP-01): wait for the answer.
    private func answered(_ task: FakeTask, within seconds: TimeInterval = 5) {
        let until = Date().addingTimeInterval(seconds)
        while !task.finished && task.error == nil && Date() < until {
            RunLoop.main.run(until: Date().addingTimeInterval(0.01))
        }
    }

    func testTheHandlerAnswersAWebKitTaskAndFailsARefusedOne() throws {
        let root = try webRoot()
        let handler = WebSchemeHandler(root: { root })
        let webView = WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
        let served = FakeTask(URLRequest(url: URL(string: "foxy-app://wallet/app.js")!))
        handler.webView(webView, start: served)
        answered(served)
        XCTAssertEqual(served.status, 200)
        XCTAssertEqual(served.body, Data("window.ran = 1;".utf8))
        XCTAssertTrue(served.finished)
        var post = URLRequest(url: URL(string: "foxy-app://wallet/index.html")!)
        post.httpMethod = "POST"
        let refused = FakeTask(post)
        handler.webView(webView, start: refused)
        answered(refused)
        XCTAssertNotNil(refused.error)
        XCTAssertNil(refused.status, "a refused request gets no response at all")
        let above = FakeTask(URLRequest(url: URL(string: "foxy-app://wallet/%2e%2e/outside.html")!))
        handler.webView(webView, start: above)
        answered(above)
        XCTAssertNotNil(above.error)
        XCTAssertTrue(above.body.isEmpty)
    }

    /// PERF-APP-01: the file is read off the main thread, so a task WebKit stops while it is read is never answered.
    func testATaskStoppedWhileItsFileIsReadIsNeverAnswered() throws {
        let root = try webRoot()
        let handler = WebSchemeHandler(root: { root })
        let webView = WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
        let task = FakeTask(URLRequest(url: URL(string: "foxy-app://wallet/app.js")!))
        handler.webView(webView, start: task)
        XCTAssertNil(task.status, "answered on the main thread before its file was read off it")
        handler.webView(webView, stop: task)
        RunLoop.main.run(until: Date().addingTimeInterval(0.3))
        XCTAssertNil(task.status, "a stopped task was answered")
        XCTAssertFalse(task.finished)
        XCTAssertNil(task.error)
    }

    // MARK: Every load of the page through one gate (review L2, L3)

    func testALoadAskedBeforeThePageIsReadyWaitsAndOnlyTheLastGoes() {
        var gate = PageLoadGate()
        var ran: [String] = []
        XCTAssertEqual(gate.ask { ran.append("launch") }, .waits)
        XCTAssertEqual(gate.ask { ran.append("from the file again") }, .waits)
        XCTAssertTrue(ran.isEmpty, "a page loaded before its hash and network block were in place")
        gate.ready()
        XCTAssertEqual(ran, ["from the file again"], "the last load asked goes once ready, and only it")
        XCTAssertEqual(gate.ask { ran.append("after its process died") }, .now)
        XCTAssertEqual(ran.last, "after its process died")
    }

    func testOnceTheNetworkBlockFailsNoPageAndNoStoreScreenEver() {
        var gate = PageLoadGate()
        var ran = 0
        XCTAssertEqual(gate.ask { ran += 1 }, .waits)
        gate.refuse()
        gate.ready()
        XCTAssertEqual(ran, 0, "a load that waited went after the block failed")
        XCTAssertEqual(gate.ask { ran += 1 }, .refused)
        XCTAssertEqual(ran, 0)
        XCTAssertFalse(gate.storeScreensAllowed, "a store screen could cover the one that says why Foxy stopped")
    }

    /// The host asks the gate for every load: one `webView.load` of the page in FoxyWebView, inside `loadPage`, and
    /// the failed block refuses the gate and lets the store's launch go; CHECKING and the store's open ask it first.
    func testEveryLoadOfThePageGoesThroughTheGate() throws {
        let src = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/FoxyWebView.swift"), encoding: .utf8)
        XCTAssertEqual(src.components(separatedBy: "request(WebStore.indexURL)").count - 1, 1, "a second way to load the page")
        let lp = try XCTUnwrap(src.range(of: "private func loadPage(")), at = try XCTUnwrap(src.range(of: "request(WebStore.indexURL)"))
        XCTAssertTrue(lp.lowerBound < at.lowerBound && src[lp.lowerBound..<at.lowerBound].contains("pageGate.ask"), "the load is not inside loadPage's gate")
        for caller in ["loadPage(\"launch\")", "loadPage(\"from the file again\")", "loadPage(\"after its process died\")"] {
            XCTAssertTrue(src.contains(caller), "missing: \(caller)")
        }
        XCTAssertTrue(src.contains("self.pageGate.refuse()\n                self.storeRun += 1\n                self.storeLaunch?.abandon()"), "a failed block does not refuse the gate and drop the store's launch")
        XCTAssertTrue(src.contains("private func storeChecking(_ on: Bool) {\n        // never over the screen a failed network block left (review L3)\n        guard pageGate.storeScreensAllowed else { return }"), "CHECKING can cover the failure")
        XCTAssertTrue(src.contains("guard pageGate.storeScreensAllowed else { return }\n        guard UIApplication.shared.isProtectedDataAvailable"), "the store opens after a failed block")
    }

    func testRangesForTheVideo() throws {
        let root = try webRoot()
        guard case .reply(let part) = get("foxy-app://wallet/img/a.png", range: "bytes=10-19", root: root) else { return XCTFail() }
        XCTAssertEqual(part.status, 206)
        XCTAssertEqual(part.headers["Content-Range"], "bytes 10-19/100")
        XCTAssertEqual(part.body, Data((10..<20).map { UInt8($0) }))
        XCTAssertEqual(WebSchemeHandler.range("bytes=0-1", size: 100), .part(0, 1))
        XCTAssertEqual(WebSchemeHandler.range("bytes=90-", size: 100), .part(90, 99))
        XCTAssertEqual(WebSchemeHandler.range("bytes=-10", size: 100), .part(90, 99))
        XCTAssertEqual(WebSchemeHandler.range("bytes=50-500", size: 100), .part(50, 99))
        XCTAssertEqual(WebSchemeHandler.range("bytes=100-", size: 100), .unsatisfiable)
        XCTAssertEqual(WebSchemeHandler.range("bytes=0-1,5-6", size: 100), .whole)
        XCTAssertEqual(WebSchemeHandler.range("bytes=5-1", size: 100), .whole)
        XCTAssertEqual(WebSchemeHandler.range("bytes=+5-", size: 100), .whole)
        XCTAssertEqual(WebSchemeHandler.range(nil, size: 100), .whole)
        guard case .reply(let none) = get("foxy-app://wallet/img/a.png", range: "bytes=200-", root: root) else { return XCTFail() }
        XCTAssertEqual(none.status, 416)
    }

    func testNavigationReachesOnlyTheBlankPageOnceStoppedAndStagedPages() throws {
        let root = try webRoot()
        XCTAssertTrue(WebSchemeHandler.allowsNavigation(to: WebStore.indexURL, root: root, stopped: false))
        XCTAssertTrue(WebSchemeHandler.allowsNavigation(to: WebStore.blankURL, root: root, stopped: true))
        XCTAssertFalse(WebSchemeHandler.allowsNavigation(to: WebStore.blankURL, root: root, stopped: false),
                       "the blank page only once a session is stopped")
        XCTAssertFalse(WebSchemeHandler.allowsNavigation(to: URL(string: "foxy-app://wallet/app.js")!, root: root, stopped: true))
        XCTAssertFalse(WebSchemeHandler.allowsNavigation(to: URL(string: "foxy-app://wallet/link.html")!, root: root, stopped: true))
        XCTAssertFalse(WebSchemeHandler.allowsNavigation(to: URL(string: "foxy-app://wallet/../outside.html")!, root: root, stopped: true))
        XCTAssertFalse(WebSchemeHandler.allowsNavigation(to: root.appendingPathComponent("index.html"), root: root, stopped: true),
                       "the staged file's own file URL is not the page any more")
        XCTAssertFalse(WebSchemeHandler.allowsNavigation(to: URL(string: "https://example.com/index.html")!, root: root, stopped: true))
    }

    /// Only native puts a new page in the main frame: its loads carry this run's mark. A move within the page (the same
    /// address with a fragment) loads nothing and passes; a reload, a refresh or another address the page starts does not.
    /// The keeper's decision of 2026-12-02 (6a): no child frame loads anything, the page's own files included, and a
    /// navigation into no frame goes nowhere; only the main frame's navigations go on to the rules below.
    func testOnlyTheMainFrameNavigates() throws {
        XCTAssertTrue(PageNavigation.framesAllowed(targetIsMainFrame: true))
        XCTAssertFalse(PageNavigation.framesAllowed(targetIsMainFrame: false), "a child frame")
        XCTAssertFalse(PageNavigation.framesAllowed(targetIsMainFrame: nil), "a new window")
        let host = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/FoxyWebView.swift"), encoding: .utf8)
        let policy = try XCTUnwrap(host.range(of: "decidePolicyFor navigationAction: WKNavigationAction,"))
        let body = host[policy.upperBound...].prefix(4000)
        let rule = try XCTUnwrap(body.range(of: "PageNavigation.framesAllowed(targetIsMainFrame: navigationAction.targetFrame?.isMainFrame)"))
        let allow = try XCTUnwrap(body.range(of: "decisionHandler(.allow)"))
        XCTAssertLessThan(rule.lowerBound, allow.lowerBound, "asked before anything is allowed")
    }

    func testOnlyNativeLoadsANewPageIntoTheMainFrame() {
        let index = WebStore.indexURL
        let withHash = URL(string: "foxy-app://wallet/index.html#foxy=receive&amt=5")!
        XCTAssertTrue(PageNavigation.allows(PageNavigation.request(index), current: index, type: .other))
        XCTAssertTrue(PageNavigation.allows(PageNavigation.request(WebStore.blankURL), current: nil, type: .other))
        XCTAssertTrue(PageNavigation.allows(PageNavigation.request(index), current: withHash, type: .reload))
        XCTAssertFalse(PageNavigation.allows(URLRequest(url: index), current: index, type: .other), "a load with no mark")
        XCTAssertFalse(PageNavigation.allows(URLRequest(url: index), current: index, type: .reload), "the page's own reload")
        XCTAssertFalse(PageNavigation.allows(URLRequest(url: withHash), current: index, type: .reload),
                       "a refresh to the same page with a fragment reloads it")
        XCTAssertFalse(PageNavigation.allows(URLRequest(url: index), current: withHash, type: .other), "no fragment: a new load")
        XCTAssertFalse(PageNavigation.allows(URLRequest(url: URL(string: "foxy-app://wallet/index.html?x=1#a")!), current: index, type: .other))
        XCTAssertFalse(PageNavigation.allows(URLRequest(url: URL(string: "foxy-app://wallet/other.html#a")!), current: index, type: .other))
        XCTAssertFalse(PageNavigation.allows(URLRequest(url: withHash), current: nil, type: .other))
        var marked = URLRequest(url: index)
        marked.setValue("not the mark", forHTTPHeaderField: PageNavigation.header)
        XCTAssertFalse(PageNavigation.allows(marked, current: index, type: .other))
        var post = URLRequest(url: withHash)
        post.httpMethod = "POST"
        XCTAssertFalse(PageNavigation.allows(post, current: index, type: .formSubmitted))
        // moves within the page: a fragment set by script (type other) or a link (type linkActivated), the same one again
        XCTAssertTrue(PageNavigation.allows(URLRequest(url: withHash), current: index, type: .other))
        XCTAssertTrue(PageNavigation.allows(URLRequest(url: URL(string: "foxy-app://wallet/index.html#b")!), current: withHash, type: .linkActivated))
        XCTAssertTrue(PageNavigation.allows(URLRequest(url: withHash), current: withHash, type: .other))
    }

    // MARK: A real web view (on the Mac, no network: everything is answered by the handler)

    private final class Waiter: NSObject, WKNavigationDelegate {
        var finished: (() -> Void)?
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finished?() }
    }

    private func webView(root: URL) -> (WKWebView, Waiter, WebSchemeHandler) {
        let handler = WebSchemeHandler(root: { root })
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.setURLSchemeHandler(handler, forURLScheme: WebStore.scheme)
        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 100, height: 100), configuration: config)
        let waiter = Waiter()
        view.navigationDelegate = waiter
        return (view, waiter, handler)
    }

    private func load(_ view: WKWebView, _ waiter: Waiter, _ url: URL) {
        let done = expectation(description: "loaded \(url)")
        waiter.finished = { waiter.finished = nil; done.fulfill() }
        view.load(URLRequest(url: url))
        wait(for: [done], timeout: 20)
    }

    private func js(_ view: WKWebView, _ body: String, _ args: [String: Any] = [:]) -> Any? {
        let done = expectation(description: "script")
        var out: Any?
        view.callAsyncJavaScript(body, arguments: args, in: nil, in: .page) { result in
            if case .success(let v) = result { out = v } else { XCTFail("\(result)") }
            done.fulfill()
        }
        wait(for: [done], timeout: 20)
        return out
    }

    /// The rule FoxyWebView's decidePolicyFor keeps, in a real web view: a main-frame navigation native did not start
    /// is refused unless it stays in the page, then the staged files only.
    private final class Policy: NSObject, WKNavigationDelegate {
        let root: URL
        var refused: [String] = []
        var finished: (() -> Void)?
        init(root: URL) { self.root = root }
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = action.request.url else { return decisionHandler(.cancel) }
            if action.targetFrame?.isMainFrame == true,
               !PageNavigation.allows(action.request, current: webView.url, type: action.navigationType) {
                refused.append(url.absoluteString)
                return decisionHandler(.cancel)
            }
            decisionHandler(WebSchemeHandler.allowsNavigation(to: url, root: root, stopped: false) ? .allow : .cancel)
        }
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finished?() }
    }

    /// A refresh put into the page's markup, a reload and a new address the page starts are all refused and the page
    /// stays as it is (nothing of it is lost, and nothing loads without native's preparation); a fragment set by
    /// script moves within the page as the Debug links do; native's own loads go through.
    func testAReloadOrRefreshThePageStartsIsRefusedAndAMoveWithinThePageIsNot() throws {
        let root = try webRoot()
        try Data("window.addEventListener('hashchange', function () { window.moved = (window.moved || 0) + 1; });".utf8)
            .write(to: root.appendingPathComponent("app.js"))
        try Data("<!doctype html><html><head><script src=\"app.js\"></script></head><body></body></html>".utf8)
            .write(to: root.appendingPathComponent("index.html"))
        let handler = WebSchemeHandler(root: { root })
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.setURLSchemeHandler(handler, forURLScheme: WebStore.scheme)
        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 100, height: 100), configuration: config)
        let policy = Policy(root: root)
        view.navigationDelegate = policy
        func nativeLoad() {
            let done = expectation(description: "loaded")
            policy.finished = { policy.finished = nil; done.fulfill() }
            view.load(PageNavigation.request(WebStore.indexURL))
            wait(for: [done], timeout: 20)
        }
        func settle() { RunLoop.main.run(until: Date().addingTimeInterval(0.6)) }
        nativeLoad()
        _ = js(view, "window.kept = 'this page'; return 1;")

        _ = js(view, "document.body.innerHTML = '<p>x</p><meta http-equiv=\"refresh\" content=\"0;url=index.html#foxy=receive&amt=5\">'; return 1;")
        settle()
        _ = js(view, "setTimeout(function () { location.reload(); }, 0); return 1;")
        settle()
        _ = js(view, "setTimeout(function () { location.href = 'index.html'; }, 0); return 1;")
        settle()
        XCTAssertEqual(js(view, "return window.kept || 'gone';") as? String, "this page", "the page was replaced")
        XCTAssertEqual(policy.refused.count, 3, "\(policy.refused)")

        _ = js(view, "location.hash = 'foxy=receive'; return 1;")
        settle()
        XCTAssertEqual(js(view, "return [window.kept || 'gone', window.moved || 0, location.hash];") as? [AnyHashable],
                       ["this page", 1, "#foxy=receive"], "a move within the page was stopped")
        XCTAssertEqual(policy.refused.count, 3)

        nativeLoad()
        XCTAssertEqual(js(view, "return window.kept || 'gone';") as? String, "gone", "native's own load did not go through")
    }

    func testThePagesOriginIsTheFixedSchemeAndItsPolicyStillLetsItsOwnScriptsRun() throws {
        let root = try webRoot()
        // the page's own policy, as build/shell/head.html writes it
        let head = try String(contentsOf: repoRoot().appendingPathComponent("build/shell/head.html"), encoding: .utf8)
        let policy = try XCTUnwrap(head.range(of: #"<meta http-equiv="Content-Security-Policy"[^>]*>"#, options: .regularExpression))
        try Data(("<!doctype html><html><head>" + head[policy] + "<script src=\"app.js\"></script></head><body></body></html>").utf8)
            .write(to: root.appendingPathComponent("index.html"))
        let (view, waiter, _) = webView(root: root)
        load(view, waiter, WebStore.indexURL)
        let seen = js(view, """
            localStorage.setItem('k', 'v');
            return { origin: location.origin, own: window.origin, secure: window.isSecureContext,
                     ran: window.ran === 1, stored: localStorage.getItem('k'), subtle: typeof crypto.subtle };
            """) as? [String: Any]
        XCTAssertEqual(seen?["origin"] as? String, WebStore.origin)
        XCTAssertEqual(seen?["own"] as? String, "foxy-app://wallet")
        XCTAssertEqual(seen?["secure"] as? Bool, true, "a secure context, as file:// was: clipboard and WebCrypto need it")
        XCTAssertEqual(seen?["ran"] as? Bool, true, "'self' in the page's policy covers the handler's files")
        XCTAssertEqual(seen?["stored"] as? String, "v")
        XCTAssertEqual(seen?["subtle"] as? String, "object")
    }

    func testADamagedStoreIsUnreadAndAStoreWithNoTableIsEmpty() throws {
        let root = temp.appendingPathComponent("WebKit")
        let damaged = root.appendingPathComponent("WebsiteData/Default/DDDD/DDDD/LocalStorage/localstorage.sqlite3")
        try FileManager.default.createDirectory(at: damaged.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(repeating: 0x5a, count: 8192).write(to: damaged)
        let bare = root.appendingPathComponent("WebsiteData/Default/EEEE/EEEE/LocalStorage/localstorage.sqlite3")
        try FileManager.default.createDirectory(at: bare.deletingLastPathComponent(), withIntermediateDirectories: true)
        var db: OpaquePointer?
        XCTAssertEqual(sqlite3_open(bare.path, &db), SQLITE_OK)
        XCTAssertEqual(sqlite3_exec(db, "CREATE TABLE other (a);", nil, nil, nil), SQLITE_OK)
        sqlite3_close(db)
        let found = scan(root)
        XCTAssertEqual(found.unread.count, 1, "\(found.unread)")
        XCTAssertTrue(found.unread.first?.hasPrefix("WebsiteData/Default/DDDD/DDDD") == true)
        XCTAssertEqual(found.buckets.map(\.path), ["WebsiteData/Default/EEEE/EEEE"])
        XCTAssertEqual(found.buckets.first?.contents.keys, 0)
    }

}

// MARK: - The native store's pieces here: .store.js and the three check-page scripts

extension WebStoreTests {

    func testTheStoreScriptIsServedOnlyWhenArmedAndOnlyOnceALoad() throws {
        let root = try webRoot()
        // never from the folder, whatever is staged there
        try Data("window.__foxyStore = {forged: 1};".utf8).write(to: root.appendingPathComponent(".store.js"))
        guard case .refused = get("foxy-app://wallet/.store.js", root: root) else { return XCTFail("served as a file") }
        let handler = WebSchemeHandler(root: { root })
        let webView = WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
        let request = URLRequest(url: URL(string: "foxy-app://wallet/.store.js")!)
        let early = FakeTask(request)
        handler.webView(webView, start: early)
        XCTAssertNotNil(early.error, "served before it was armed")
        let body = StoreScript.make(gen: 3, report: [], data: [("foxy.a", "1")])
        var made = 0
        handler.armStoreScript { done in made += 1; done(body) }
        XCTAssertTrue(handler.storeScriptArmed)
        let first = FakeTask(request)
        handler.webView(webView, start: first)
        let answered = expectation(description: "answered")
        DispatchQueue.main.async { answered.fulfill() }
        wait(for: [answered], timeout: 5)
        XCTAssertEqual(first.status, 200)
        XCTAssertEqual(first.body, body)
        XCTAssertTrue(first.finished)
        XCTAssertFalse(handler.storeScriptArmed)
        let second = FakeTask(request)
        handler.webView(webView, start: second)
        XCTAssertNotNil(second.error, "served twice for one load")
        XCTAssertEqual(made, 1)
        // a task WebKit stopped is never answered
        handler.armStoreScript { done in DispatchQueue.main.async { done(body) } }
        let stopped = FakeTask(request)
        handler.webView(webView, start: stopped)
        handler.webView(webView, stop: stopped)
        let later = expectation(description: "later")
        DispatchQueue.main.async { DispatchQueue.main.async { later.fulfill() } }
        wait(for: [later], timeout: 5)
        XCTAssertNil(stopped.status)
        XCTAssertFalse(stopped.finished)
    }

}

/// A WebKit task the handler can be handed directly.
private final class FakeTask: NSObject, WKURLSchemeTask {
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

// MARK: - What the previous version left in WebKit's stores

extension WebStoreTests {

    private static let piece = "[{\"amount\":8,\"secret\":\"s1\",\"C\":\"02aa\",\"id\":\"00aa\"}]"
    private static let token = "cashuBo2FteBtodHRwczovL20uZXhhbXBsZQ"
    private static let now = Date(timeIntervalSince1970: 1_800_000_000)
    private static let nowMs = 1_800_000_000_000.0

    /// Every kind of money, or of what may be money, that an older version kept in WebKit's store.
    static let moneyLike: [(String, String)] = [
        ("foxy.cashu.proofs.https://m.example", piece),
        ("foxy.cashu.proofs.https://m.example@usd", piece),
        ("foxy.cashu.proofs", piece),
        ("flash.cashu.proofs", piece),
        ("foxy.seed.v1", "abandon abandon abandon"),
        ("foxy.cashu.held", "{\"sw1\":{\"mint\":\"https://m\",\"unit\":\"sat\",\"proofs\":" + piece + "}}"),
        ("foxy.cashu.melting", "[{\"quote\":\"q\",\"proofs\":" + piece + "}]"),
        ("foxy.cashu.swaps", "[{\"id\":\"a\",\"kind\":\"receive\",\"outputs\":[]}]"),
        ("foxy.cashu.move", "{\"quote\":\"q\"}"),
        ("foxy.cashu.onchain.out", "[{\"quote\":\"q\"}]"),
        ("foxy.cashu.unitswap", "[{\"id\":\"u\"}]"),
        ("foxy.cashu.convert", "[{\"id\":\"r\",\"state\":\"claimed\",\"proofs\":" + piece + "}]"),
        ("foxy.cashu.carry", "[{\"id\":\"c\",\"state\":\"asked\"}]"),
        ("foxy.cashu.outtoken", "{\"token\":\"" + token + "\"}"),
        ("foxy.req.unclaimed", "{\"r1\":{\"token\":\"" + token + "\"}}"),
        // the always-money keys count whatever they hold, a piece or a token in it or not
        ("foxy.req.unclaimed", "{\"r1\":{\"sats\":21,\"at\":1}}"),
        ("foxy.flashcard.owed", "[{\"card\":\"02ab\",\"B_\":\"02cd\",\"C_\":\"03ef\",\"stuck\":true}]"),
        ("foxy.cashu.outtoken", "{\"sats\":21,\"reminded\":true}"),
        ("foxy.flashcard.owed", "[{\"token\":\"" + token + "\"}]"),
        ("foxy.flashcard.taken", "[\"" + token + "\"]"),
        ("foxy.flashcard.swaps", "[{\"at\":1,\"asked\":{\"card\":\"02ab\"}}]"),
        ("foxy.cid.inbox", "[{\"mint\":\"https://m\"}]"),
        ("foxy.cid.offers", "[{\"mint\":\"https://x\"}]"),
        ("foxy.till.outbox", "[{\"token\":\"" + token + "\"}]"),
        ("foxy.till.inbox", "[{\"t\":1}]"),
        ("foxy.store.bringin", "{\"rounds\":[]}x"),
        ("foxy.cashu.quotes", "[{\"quote\":\"q\",\"expiry\":\(Int(nowMs / 1000) + 600)}]"),
        ("foxy.cashu.quotes", "[{\"quote\":\"q\"}]"),
        ("foxy.cashu.quotes.old", "[{\"quote\":\"q\",\"expiry\":1,\"unclaimed\":{\"tries\":1}}]"),
        ("foxy.cashu.quotes", "[{\"quote\":\"q\",\"expiry\":1,\"outputs\":[]}]"),
        ("foxy.cashu.onchain", "[{\"quote\":\"q\",\"privkey\":\"k\",\"at\":\(Int(nowMs) - 86_400_000)}]"),
        ("foxy.cashu.onchain", "[{\"quote\":\"q\",\"privkey\":\"k\",\"at\":1,\"paid\":500,\"issued\":0,\"seenIssued\":0}]"),
        ("foxy.txmeta", "{\"h1\":{\"note\":\"lunch\",\"token\":\"" + token + "\"}}"),
        ("foxy.cid.outbox", "[{\"id\":\"o\",\"state\":\"out\"}]"),
        ("foxy.cid.outbox", "[{\"id\":\"o\"}]"),
        ("foxy.some.new.key", "{\"kept\":" + piece + "}"),
        ("foxy.some.new.key", "\"" + token + "\""),
        ("foxy.some.new.key", "\"{\\\"inner\\\":" + piece.replacingOccurrences(of: "\"", with: "\\\"") + "}\""),
        // values the wallet would never write are taken as money
        ("foxy.cashu.proofs.https://m.example", "not json"),
        ("foxy.cashu.quotes", "{not json"),
        ("foxy.cashu.onchain", "7"),
    ]

    /// History, settings, and records whose money is done with.
    static let notMoney: [(String, String)] = [
        ("foxy.cashu.proofs.https://m.example", "[]"),
        ("foxy.cashu.proofs.https://m.example", " [ ] "),
        ("foxy.cashu.held", "{}"),
        ("foxy.req.unclaimed", "null"),
        ("foxy.cashu.outtoken", ""),
        ("foxy.cashu.log", "[{\"dir\":\"in\",\"sats\":8,\"proofs\":" + piece + "}]"),
        ("foxy.cashu.audit", "[{\"inputs\":" + piece + "}]"),
        ("foxy.cashu.quarantine", piece),
        ("foxy.cashu.quotes", "[{\"quote\":\"q\",\"expiry\":\(Int(nowMs / 1000) - 600)}]"),
        ("foxy.cashu.quotes.old", "[]"),
        // a bill's record holds no money: its invoices' keys are in foxy.cashu.quotes, judged on their own
        ("foxy.split.pending", "{\"total\":10}"),
        ("foxy.split.pending", "{\"ways\":3,\"done\":true,\"rows\":[{\"hash\":\"q1\",\"sats\":100,\"paid\":true}]}"),
        ("foxy.split.pending", "{\"ways\":3,\"rows\":[{\"hash\":\"q1\",\"bolt11\":\"lnbc1\",\"sats\":100,\"paid\":false}]}"),
        ("foxy.cashu.onchain", "[{\"quote\":\"q\",\"privkey\":\"k\",\"at\":1,\"shown\":2,\"paid\":500,\"issued\":500,\"seenIssued\":500}]"),
        ("foxy.txmeta", "{\"h1\":{\"note\":\"lunch\",\"kept\":\"" + token + "\"},\"h2\":{\"note\":\"tip\",\"token\":\"\"}}"),
        ("foxy.cid.outbox", "[{\"id\":\"o\",\"state\":\"collected\",\"token\":\"" + token + "\"},{\"id\":\"p\",\"state\":\"back\"}]"),
        ("foxy.contacts", "[{\"name\":\"Ann\",\"address\":\"ann@example.com\"}]"),
        ("foxy.price.last", "{\"rate\":90000,\"at\":1}"),
        ("foxy.intro.seen", "1"),
        ("foxy.cashu.mints", "[\"https://m.example\"]"),
        ("foxy.cashu.taken", "[{\"fp\":\"ab\",\"sats\":8}]"),
        ("foxy.cashu.imported", "[\"s1\"]"),
        ("foxy.flashcard.cards", "{\"02ab\":{\"i\":3,\"pieces\":{\"n\":{\"amount\":8}}}}"),
        ("foxy.pin.v1", "{\"salt\":\"aa\",\"hash\":\"bb\"}"),
        // a card swap's row of outputs alone, its signature in hand (STR-H13), and a keeper's sale note, carried instead
        ("foxy.flashcard.swaps", "[{\"id\":\"p\",\"counter\":4,\"amounts\":[8],\"at\":1}]"),
        ("foxy.till.sales", "{\"02ab\":{\"L\":\"02cd\",\"t\":\"ef\",\"at\":1}}"),
        // a conversion's record, finished or not: its money is in a pile or a melt (red team 2026-11-22, STR-C2)
        ("foxy.cashu.convert", "[{\"id\":\"r\",\"state\":\"done\",\"mint\":\"https://m\",\"sats\":100}]"),
    ]

    func testEveryKindOfMoneyAnOlderVersionKeptIsMoney() {
        for (key, value) in Self.moneyLike {
            let name = WebStore.walletName(key) ?? key
            XCTAssertTrue(WebStore.moneyLike(name: name, value: value, now: Self.now), "\(key) = \(value.prefix(80))")
        }
    }

    func testHistorySettingsAndFinishedRecordsAreNotMoney() {
        for (key, value) in Self.notMoney {
            XCTAssertFalse(WebStore.moneyLike(name: key, value: value, now: Self.now), "\(key) = \(value.prefix(80))")
        }
    }

    /// A store laid out as WebKit lays it out, for the look: `foxy-app://wallet`'s own.
    private func oldStore(_ root: URL, _ name: String, _ items: [(String, Stored)]) throws {
        try bucket(root, name, origin: ("foxy-app", "wallet"), items)
    }

    private func listing(_ root: URL) -> [String: Data] {
        var out: [String: Data] = [:]
        guard let walk = FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil) else { return out }
        for case let url as URL in walk { out[url.path] = (try? Data(contentsOf: url)) ?? Data() }
        return out
    }

    private func look(_ root: URL, taken: [String] = [], pending: String? = nil) throws -> WebStore.Old {
        let suite = "webstore-" + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { UserDefaults().removePersistentDomain(forName: suite) }
        if !taken.isEmpty { defaults.set(taken, forKey: WebStore.takenKey) }
        if let pending { defaults.set(pending, forKey: WebStore.pendingKey) }
        return WebStore.look(WebStore.Setup(webKit: root, scratch: temp.appendingPathComponent("scratch"), defaults: defaults), now: Self.now)
    }

    func testNoStoreAtAllIsEmpty() throws {
        let old = try look(temp.appendingPathComponent("WebKit"))
        XCTAssertEqual(old.kind, "empty")
        XCTAssertEqual(old.stores, 0)
    }

    func testAStoreHoldingEachKindOfMoneyStopsAndIsLeftByteForByte() throws {
        for (i, (key, value)) in Self.moneyLike.enumerated() {
            let root = temp.appendingPathComponent("WebKit\(i)")
            try oldStore(root, "AAAA", [("foxy.schema", .utf16("2")), ("foxy.cashu.log", .utf16("[{\"sats\":1}]")),
                                       (key, .utf16(value))])
            let before = listing(root)
            let old = try look(root)
            if key == WebStore.onchainKey && value.hasPrefix("[") {
                // records that may be money, carried whole into a new file: not money now, and said apart
                XCTAssertEqual(old.kind, "history", "\(key) = \(value.prefix(60))")
                XCTAssertTrue(old.onchainLive, "\(key) = \(value.prefix(60))")
                XCTAssertEqual(old.onchain, [value])
                XCTAssertEqual(listing(root), before)
                continue
            }
            XCTAssertEqual(old.kind, "money", "\(key) = \(value.prefix(60))")
            XCTAssertFalse(old.onchainLive)
            XCTAssertEqual(listing(root), before, "the store is only read, from a copy: \(key)")
            XCTAssertFalse(old.money.contains { $0.contains("https://") }, "no mint is named in the log: \(old.money)")
        }
    }

    func testAStoreOfHistoryAndSettingsAloneIsHistory() throws {
        let root = temp.appendingPathComponent("WebKit")
        // (rows the new file is given, `Leftovers.carried`, make a store of leftovers that stops nothing: StoreLaunchTests)
        try oldStore(root, "AAAA", Self.notMoney.filter { !Leftovers.carried.contains($0.0) }.map { ($0.0, .utf16($0.1)) } + [("foxy.schema", .utf16("2"))])
        let old = try look(root)
        XCTAssertEqual(old.kind, "history", "\(old.money)")
        XCTAssertEqual(old.withWallet, 1)
    }

    func testAStoreAnOlderVersionCopiedTheWalletOutOfIsPassedOverUnlessItsCopyWasNeverSeen() throws {
        let root = temp.appendingPathComponent("WebKit")
        try bucket(root, "FFFF", origin: ("file", ""), [("foxy.cashu.proofs.https://m.example", .utf16(Self.piece))])
        try oldStore(root, "AAAA", [("foxy.cashu.log", .utf16("[{\"sats\":1}]"))])
        let path = "WebsiteData/Default/FFFF/FFFF"
        XCTAssertEqual(try look(root).kind, "money")
        XCTAssertEqual(try look(root, taken: [path]).kind, "history")
        XCTAssertEqual(try look(root, taken: [path], pending: path).kind, "money", "a copy never seen on disk: the store may be the wallet")
    }

    func testAStoreThatCannotBeReadStopsAsIfItHeldMoney() throws {
        let root = temp.appendingPathComponent("WebKit")
        let damaged = root.appendingPathComponent("WebsiteData/Default/DDDD/DDDD/LocalStorage/localstorage.sqlite3")
        try FileManager.default.createDirectory(at: damaged.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(repeating: 0x5a, count: 8192).write(to: damaged)
        let old = try look(root)
        XCTAssertEqual(old.kind, "unread")
        XCTAssertTrue(StoreStages.oldStops(old.kind))
        XCTAssertFalse(StoreStages.oldStops("history"))
        XCTAssertFalse(StoreStages.oldStops("empty"))
    }

    func testMoneyOnlyInTheLogBesideTheDatabaseIsFound() throws {
        let root = temp.appendingPathComponent("WebKit")
        let (_, live) = try bucket(root, "AAAA", origin: ("foxy-app", "wallet"),
                                   [("foxy.cashu.proofs.https://m.example", .utf16(Self.piece))], keepOpen: true)
        defer { sqlite3_close(live) }
        XCTAssertEqual(try look(root).kind, "money")
    }
}

// MARK: - What a new file carries: the on-chain address records

extension WebStoreTests {

    private static func onchain(_ quote: String, mint: String = "https://m.example", key: String, issued: Int = 0, seenAt: Int = 1_700_000_500_000,
                                extra: String = "") -> String {
        "{\"quote\":\"\(quote)\",\"mint\":\"\(mint)\",\"privkey\":\"\(String(repeating: key, count: 32))\",\"address\":\"bc1q\(quote)\","
            + "\"at\":1700000000000,\"checked\":\(seenAt),\"seenAt\":\(seenAt),\"paid\":\(issued),\"issued\":\(issued),\"seenIssued\":\(issued)\(extra)}"
    }

    /// The look keeps each store's on-chain records as the store holds them, under either name, from every store it
    /// reads and none it passes over; it writes nothing.
    func testTheLookKeepsTheOnchainRecordsOfEveryStoreItReads() throws {
        let root = temp.appendingPathComponent("WebKit")
        let a = "[" + Self.onchain("q1", key: "a1") + "]"
        let b = "[" + Self.onchain("q2", key: "b2") + "]"
        let c = "[" + Self.onchain("q3", key: "c3") + "]"
        try oldStore(root, "AAAA", [("foxy.cashu.log", .utf16("[]")), (WebStore.onchainKey, .utf16(a))])
        try oldStore(root, "BBBB", [("flash.cashu.onchain", .text(b))])
        try bucket(root, "CCCC", origin: ("file", ""), [(WebStore.onchainKey, .utf16(c))])
        let before = listing(root)
        let old = try look(root)
        XCTAssertEqual(old.kind, "history")
        XCTAssertEqual(old.onchain, [a, b, c])
        XCTAssertEqual(try look(root, taken: ["WebsiteData/Default/CCCC/CCCC"]).onchain, [a, b], "a store passed over gives nothing")
        XCTAssertEqual(listing(root), before)
        XCTAssertTrue(old.money.isEmpty)
    }

    /// Records that may be money (an address in its first week, or paid more than issued) are not money now when every
    /// such value can be carried whole: `onchainLive`, with a meta that is the same at every look. A value that is not
    /// a list of records, a store whose text was repaired, or two different copies of one record either of which may be
    /// money, is money as before; quiet records alone are never live.
    func testOnchainRecordsThatMayBeMoneyAreCarriedWholeOrAreMoney() throws {
        let young = Self.onchain("y1", key: "e5", extra: ",\"shown\":\(Int(Self.nowMs) - 3_600_000)")
        let youngOther = Self.onchain("y1", key: "e5", seenAt: 1_700_000_900_000, extra: ",\"shown\":\(Int(Self.nowMs) - 3_600_000)")
        let owed = "{\"quote\":\"o1\",\"mint\":\"https://m.example\",\"privkey\":\"" + String(repeating: "f6", count: 32) + "\",\"at\":1,\"paid\":500,\"issued\":0}"
        let quiet = Self.onchain("q1", key: "a1")
        func at(_ name: String, _ stores: [(String, [(String, Stored)])]) throws -> WebStore.Old {
            let root = temp.appendingPathComponent(name)
            for (n, items) in stores { try oldStore(root, n, [("foxy.cashu.log", .utf16("[]"))] + items) }
            return try look(root)
        }
        // carried: alone, beside quiet ones, owed, the same text in two stores, and the flash. name
        for (i, stores) in [
            [("AAAA", [(WebStore.onchainKey, Stored.utf16("[" + young + "]"))])],
            [("AAAA", [(WebStore.onchainKey, .utf16("[" + quiet + "," + young + ",null]"))])],
            [("AAAA", [(WebStore.onchainKey, .utf16("[" + owed + "]"))])],
            [("AAAA", [(WebStore.onchainKey, .utf16("[" + young + "]"))]), ("BBBB", [("flash.cashu.onchain", .text("[" + young + "," + quiet + "]"))])],
        ].enumerated() {
            let old = try at("L\(i)", stores)
            XCTAssertEqual(old.kind, "history", "\(i): \(old.money)")
            XCTAssertTrue(old.onchainLive, "\(i)")
            XCTAssertEqual(old.onchainGiven, try at("L\(i)", []).onchainGiven, "\(i): the same meta at every look")
            XCTAssertTrue(WebStore.onchainHas(old.onchainGiven, old.onchain), "\(i)")
            XCTAssertNotNil(WebStore.carryOnchain(old.onchain), "\(i)")
        }
        // quiet alone: carried as before, never live
        let calm = try at("Q", [("AAAA", [(WebStore.onchainKey, .utf16("[" + quiet + "]"))])])
        XCTAssertEqual(calm.kind, "history")
        XCTAssertFalse(calm.onchainLive)
        // money as before
        for (i, stores) in [
            [("AAAA", [(WebStore.onchainKey, Stored.utf16("[" + young + ",7]"))])],
            [("AAAA", [(WebStore.onchainKey, .utf16("{\"quote\":\"y1\"}"))])],
            [("AAAA", [(WebStore.onchainKey, .utf16("[" + young + "]"))]), ("BBBB", [(WebStore.onchainKey, .utf16("[" + youngOther + "]"))])],
            [("AAAA", [(WebStore.onchainKey, .utf16("[" + young + "]")), ("foxy.contacts", .loneAfter("[{\"name\":\"A"))])],
        ].enumerated() {
            let old = try at("M\(i)", stores)
            XCTAssertEqual(old.kind, "money", "\(i)")
            XCTAssertEqual(old.money, [WebStore.onchainKey], "\(i)")
        }
        // the meta follows the records: a record added is one the file was not given
        let one = try at("P1", [("AAAA", [(WebStore.onchainKey, .utf16("[" + young + "]"))])])
        let two = try at("P2", [("AAAA", [(WebStore.onchainKey, .utf16("[" + young + "," + quiet + "]"))])])
        XCTAssertNotEqual(one.onchainGiven, two.onchainGiven)
        XCTAssertFalse(WebStore.onchainHas(one.onchainGiven, two.onchain))
    }

    /// A file has the old stores' records when every record they hold, by what it says, is one it was given: however
    /// many stores hold them, in whatever order, with spaces between entries or not, and whenever the address was last
    /// asked about (`checked`, `seenAt`). A record new in them, or one changed in anything else, is one it does not
    /// have; a record gone from them takes nothing from it.
    func testAFileHasTheRecordsItWasGivenByRecord() {
        let a = Self.onchain("q1", key: "a1"), b = Self.onchain("q2", key: "b2"), c = Self.onchain("q3", key: "c3")
        let aAsked = Self.onchain("q1", key: "a1", seenAt: 1_700_000_900_000)
        let aLater = Self.onchain("q1", key: "a1", issued: 5)
        let given = WebStore.onchainGiven(["[" + a + "," + b + "]"])
        XCTAssertEqual(given, WebStore.onchainGiven(["[" + b + "]", "[ " + a + " , " + b + " ]", "[null," + a + "]"]), "the same records, the same meta")
        for has in [["[" + a + "," + b + "]"], ["[" + a + "," + b + "]", "[" + a + "," + b + "]"], ["[" + b + "]", "[" + a + "]"], ["[" + a + "]"], ["[]"], [],
                    ["[" + aAsked + "," + b + "]"]] {
            XCTAssertTrue(WebStore.onchainHas(given, has), "\(has)")
        }
        for hasNot in [["[" + a + "," + b + "," + c + "]"], ["[" + a + "," + b + "]", "[" + c + "]"], ["[" + aLater + "," + b + "]"]] {
            XCTAssertFalse(WebStore.onchainHas(given, hasNot), "\(hasNot)")
        }
        XCTAssertFalse(WebStore.onchainHas(nil, ["[" + a + "]"]))
        XCTAssertFalse(WebStore.onchainHas("", ["[" + a + "]"]))
        XCTAssertFalse(WebStore.onchainHas("[]", ["[" + a + "]"]))
        // a meta that is one print over every value read: had only when it is that print
        let values = ["[" + a + "]", "[" + b + "]"]
        let print = Leftovers.Store.print(values.map { [WebStore.onchainKey, $0] })
        XCTAssertTrue(WebStore.onchainHas(print, values))
        XCTAssertFalse(WebStore.onchainHas(print, values + values))
    }

    func testWhatCanBeCarriedWhole() {
        let r = Self.onchain("q1", key: "a1")
        for good in ["[]", "[" + r + "]", "[null," + r + "]", " [ " + r + " , " + r + " ] "] {
            XCTAssertTrue(WebStore.onchainCarriable(good), good)
        }
        for bad in ["", "7", "null", "{\"quote\":\"q\"}", "[" + r + ",7]", "[" + r + ",\"s\"]", "[[" + r + "]]", "[" + r, "not json"] {
            XCTAssertFalse(WebStore.onchainCarriable(bad), bad)
        }
    }

    /// One store's list comes exactly as it is, spaces and escapes and all; nothing comes from values with no record.
    func testOneStoresListIsCarriedAsItIs() {
        let list = "[" + Self.onchain("q1", key: "a1", extra: ",\"note\":\"h\\u00e9, ]} \\\" \u{1F98A}\"") + " , " + Self.onchain("q2", key: "b2") + "]"
        XCTAssertEqual(WebStore.carryOnchain(["", "[]", "null", "{}", list, "[ ]"])?.value, list)
        XCTAssertEqual(WebStore.carryOnchain(["", "[]", "null", "{}", "[null]"])?.value, nil, "no record, nothing carried")
        XCTAssertEqual(WebStore.carryOnchain([])?.records, nil)
        XCTAssertEqual(WebStore.carryOnchain([list])?.records, 2)
        XCTAssertEqual(WebStore.carryOnchain(["[null," + Self.onchain("q1", key: "a1") + "]"])?.value, "[" + Self.onchain("q1", key: "a1") + "]")
    }

    /// Lists from several stores: joined in order, a record once for its quote at its mint with its key; every
    /// different key kept; of two copies, the one that says more was issued, then the one asked about last; each
    /// record's text as its store wrote it.
    func testListsFromSeveralStoresAreMergedByQuoteAndEveryKeyIsKept() throws {
        let q1 = Self.onchain("q1", key: "a1")
        let q1slash = Self.onchain("q1", mint: "https://m.example/", key: "a1")
        let q1later = Self.onchain("q1", key: "a1", seenAt: 1_700_000_900_000)
        let q2 = Self.onchain("q2", key: "b2")
        let q2issued = Self.onchain("q2", key: "b2", issued: 5000, extra: ",\"outputs\":[{\"keysetId\":\"00aa\",\"from\":1,\"count\":2}]")
        let q2otherKey = Self.onchain("q2", key: "c3")
        let q2otherMint = Self.onchain("q2", mint: "https://n.example", key: "b2")
        let bare = "{\"mint\":\"https://m.example\",\"privkey\":\"" + String(repeating: "d4", count: 32) + "\"}"
        let got = try XCTUnwrap(WebStore.carryOnchain([
            "[" + q1 + "," + q2issued + "," + bare + "]",
            "[" + q2 + "," + q1slash + "," + q2otherKey + "," + bare + "]",
            "[" + q1later + "," + q2otherMint + "]",
        ]))
        XCTAssertEqual(got.value, "[" + q1later + "," + q2issued + "," + bare + "," + q2otherKey + "," + q2otherMint + "]")
        XCTAssertEqual(got.records, 5)
        let list = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(got.value.utf8)) as? [[String: Any]])
        XCTAssertEqual(Set(list.compactMap { $0["privkey"] as? String }), Set(["a1", "b2", "c3", "d4"].map { String(repeating: $0, count: 32) }))
        // a copy that says less, or the same, never replaces the one kept
        XCTAssertEqual(WebStore.carryOnchain(["[" + q2issued + "]", "[" + q2 + "]"])?.value, "[" + q2issued + "]")
        XCTAssertEqual(WebStore.carryOnchain(["[" + q1 + "]", "[" + q1slash + "]"])?.value, "[" + q1 + "]")
    }

    /// The list reader: entries cut at their top-level commas only, the text of each as written; anything that is not
    /// a list is none. A list it cannot cut is written again entry by entry, every field kept.
    func testTheListReaderCutsOnlyAtTheTopLevel() {
        XCTAssertEqual(WebStore.splitList(" [ {\"a\":\"x,]}\\\"\"} ,[1,[2]] ,\"s\",3 ] "), ["{\"a\":\"x,]}\\\"\"}", "[1,[2]]", "\"s\"", "3"])
        XCTAssertEqual(WebStore.splitList("[]"), [])
        for bad in ["", "{}", "7", "[", "[1,", "[1]x", "[,1]", "[1,]", "[\"open]"] {
            XCTAssertNil(WebStore.splitList(bad), bad)
        }
        XCTAssertNil(WebStore.recordTexts("{\"quote\":\"q\"}"))
        XCTAssertEqual(WebStore.recordTexts("[{\"b\":1,\"a\":\"https://m\"}]"), ["{\"b\":1,\"a\":\"https://m\"}"])
    }
}

