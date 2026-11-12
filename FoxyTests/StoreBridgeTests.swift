import XCTest
import WebKit
#if canImport(FoxyWebStore)
@testable import FoxyWebStore
#else
@testable import Foxy
#endif

/// The native store and the real page object (Web/foxy-store.js) in a real
/// WKWebView: the page served by WebSchemeHandler with `.store.js` armed per
/// load, the mode and `gen` by a document-start user script, and every message
/// through a StoreLink with a real StoreWriter over a temporary folder. Nothing
/// it loads leaves the handler. Runs in FoxyTests and in tools/nativetests (a
/// Mac's WebKit there), and never touches the app's own store.
final class StoreBridgeTests: XCTestCase {

    private var temp: URL!
    private var root: URL!
    /// The last `.store.js`: milliseconds to read the rows, to make the script, and its size.
    private var made: (read: Int, make: Int, bytes: Int) = (0, 0, 0)

    override func setUpWithError() throws {
        temp = FileManager.default.temporaryDirectory.appendingPathComponent("storebridge-" + UUID().uuidString, isDirectory: true)
        root = temp.appendingPathComponent("web", isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        try FileManager.default.copyItem(at: repoRoot().appendingPathComponent("Web/foxy-store.js"),
                                         to: root.appendingPathComponent("foxy-store.js"))
        try Data("""
            <!doctype html><html><head><meta charset="utf-8">
            <script src="\(WebStore.storeScriptPath.dropFirst())"></script>
            <script src="foxy-store.js"></script>
            </head><body></body></html>
            """.utf8).write(to: root.appendingPathComponent("index.html"))
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: temp)
    }

    /// The bridge's dispatch, reduced to the store: storePut to the link, every
    /// other message through the gate, and a record of what ran.
    private final class Router: NSObject, WKScriptMessageHandler {
        var link: StoreLink!
        var ran: [String] = []
        var refused: [String] = []
        var messages = 0
        func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
            messages += 1
            guard let body = message.body as? [String: Any] else { return }
            if body["haptic"] != nil {
                link.arrive(action: nil, id: "", body: body, run: { self.ran.append("haptic") }, refuse: {})
                return
            }
            guard let action = body["action"] as? String, let id = body["id"] as? String else { return }
            if action == "storePut" { link.storePut(body); return }
            link.arrive(action: action, id: id, body: body, run: { self.ran.append(id) }, refuse: { self.refused.append(id) })
        }
    }

    private final class Waiter: NSObject, WKNavigationDelegate {
        var finished: (() -> Void)?
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finished?() }
    }

    private struct Rig {
        var view: WKWebView
        var waiter: Waiter
        var handler: WebSchemeHandler
        var router: Router
        var link: StoreLink
        var writer: StoreWriter
        var store: NativeStore
        var page: [String]
    }

    private func rig(mode: StoreGate.Mode) throws -> Rig {
        guard case .good(let store) = NativeStore.open(folder: temp.appendingPathComponent("FoxyStore")) else {
            throw XCTSkip("the store did not open")
        }
        let handler = WebSchemeHandler(root: { [root] in root })
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.setURLSchemeHandler(handler, forURLScheme: WebStore.scheme)
        let router = Router()
        config.userContentController.add(router, name: "foxy")
        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 100, height: 100), configuration: config)
        let waiter = Waiter()
        view.navigationDelegate = waiter
        let writer = StoreWriter(store: store)
        let link = StoreLink(mode: mode, writer: writer, evaluate: { [weak view] js in view?.evaluateJavaScript(js) }, log: { _ in })
        router.link = link
        return Rig(view: view, waiter: waiter, handler: handler, router: router, link: link, writer: writer, store: store, page: [])
    }

    /// One load of the page: a new gen, the mode script, `.store.js` armed to
    /// be made on the store's queue (after every batch before it).
    @discardableResult
    private func load(_ r: Rig, mode: Int) -> (gen: Int, served: Int) {
        let gen = r.link.newPage()
        let uc = r.view.configuration.userContentController
        uc.removeAllUserScripts()
        uc.addUserScript(WKUserScript(source: StoreScript.modeScript(mode: mode, gen: gen), injectionTime: .atDocumentStart, forMainFrameOnly: true))
        var served = 0
        r.handler.armStoreScript { done in
            r.writer.onQueue { store in
                served += 1
                let t0 = Date()
                let rows = mode >= 2 ? (try? store.readAll()) : nil
                let t1 = Date()
                let body = StoreScript.make(mode: mode, gen: gen, offered: false, report: [], data: rows)
                self.made = (Int(t1.timeIntervalSince(t0) * 1000), Int(Date().timeIntervalSince(t1) * 1000), body.count)
                done(body)
            }
        }
        let finished = expectation(description: "loaded")
        r.waiter.finished = { r.waiter.finished = nil; finished.fulfill() }
        r.view.load(URLRequest(url: WebStore.indexURL))
        wait(for: [finished], timeout: 60)
        return (gen, served)
    }

    private func js(_ view: WKWebView, _ body: String) -> Any? {
        let done = expectation(description: "script")
        var out: Any?
        view.callAsyncJavaScript(body, arguments: [:], in: nil, in: .page) { result in
            switch result {
            case .success(let v): out = v
            case .failure(let e): XCTFail("\(e)")
            }
            done.fulfill()
        }
        wait(for: [done], timeout: 120)
        return out
    }

    private func until(_ what: String, timeout: TimeInterval = 60, _ cond: () -> Bool) {
        let end = Date().addingTimeInterval(timeout)
        while !cond() && Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.01)) }
        XCTAssertTrue(cond(), "never: \(what)")
    }

    func testThePageObjectIsGivenItsStoreOnceALoad() throws {
        let r = try rig(mode: .two)
        try r.store.put([.init(key: "foxy.a", value: "1"), .init(key: "foxy.b", value: NSString(characters: [0x62, 0xD800], length: 2))])
        let (gen, _) = load(r, mode: 2)
        let state = js(r.view, "var s = FoxyStore._state(); return { mode: s.mode, gen: s.gen, a: FoxyStore.getItem('foxy.a'), b: FoxyStore.getItem('foxy.b').charCodeAt(1), given: window.__foxyStore === undefined };") as? [String: Any]
        XCTAssertEqual((state?["mode"] as? NSNumber)?.intValue, 2)
        XCTAssertEqual((state?["gen"] as? NSNumber)?.intValue, gen)
        XCTAssertEqual(state?["a"] as? String, "1")
        XCTAssertEqual((state?["b"] as? NSNumber)?.intValue, 0xD800, "a lone surrogate reached the page as its code unit")
        XCTAssertEqual(state?["given"] as? Bool, true)
        XCTAssertFalse(r.handler.storeScriptArmed, "served, and not armed for another load")
        // asked for again in the same load: refused
        let again = js(r.view, """
            return await new Promise(function (ok) {
              var s = document.createElement('script'); s.src = '.store.js';
              s.onload = function () { ok('loaded'); }; s.onerror = function () { ok('refused'); };
              document.head.appendChild(s);
            });
            """) as? String
        XCTAssertEqual(again, "refused")
    }

    /// Ten thousand writes and ten thousand gated sends in one run of script:
    /// the batches arrive in the order posted (a gap would break the store),
    /// every send waits for its own batch, and they run in the order posted.
    func testTenThousandMessagesArriveInOrderAndEachSendWaitsForItsBatch() throws {
        let r = try rig(mode: .two)
        load(r, mode: 2)
        let started = Date()
        _ = js(r.view, """
            for (var i = 0; i < 10000; i++) {
              FoxyStore.setItem('foxy.n', String(i));
              FoxyStore.post({ action: 'cardSend', id: 'c' + i });
            }
            return true;
            """)
        until("every send ran", timeout: 120) { r.router.ran.count == 10000 || r.link.gate.down != nil }
        XCTAssertNil(r.link.gate.down, "the store went down: messages out of order?")
        XCTAssertEqual(r.router.ran, (0..<10000).map { "c\($0)" })
        XCTAssertEqual(r.router.refused, [])
        XCTAssertEqual(r.link.gate.received, 10000)
        XCTAssertEqual(try r.store.readAll().first { $0.key == "foxy.n" }?.value, "9999")
        print("[store timing] 10,000 writes each followed by a held send: \(Int(Date().timeIntervalSince(started) * 1000)) ms, \(r.writer.commitTimes.count) commits")
    }

    /// The commit held back: a send posted in the same run as a write does not
    /// run until that write is on disk.
    func testASendInTheSameRunAsAWriteWaitsForItsCommit() throws {
        let r = try rig(mode: .two)
        load(r, mode: 2)
        r.writer.queue.suspend()
        _ = js(r.view, "FoxyStore.setItem('foxy.cashu.swaps', '[1]'); FoxyStore.post({ action: 'mintRequest', id: 'm' }); return true;")
        until("the batch arrived") { r.link.gate.received == 1 }
        RunLoop.main.run(until: Date().addingTimeInterval(0.2))
        XCTAssertEqual(r.router.ran, [], "sent before its write was durable")
        XCTAssertEqual(r.link.gate.heldNames, ["mintRequest"])
        r.writer.queue.resume()
        until("sent") { r.router.ran == ["m"] }
        XCTAssertEqual(r.store.rows, 1)
        let durable = js(r.view, "return FoxyStore._state().durable;") as? NSNumber
        XCTAssertEqual(durable?.intValue, 1, "the page heard _durable")
    }

    /// A reload is a new page and a new gen: it gets exactly what is durable,
    /// and a batch of the old page arriving late is ignored.
    func testAReloadGetsTheDurableState() throws {
        let r = try rig(mode: .two)
        load(r, mode: 2)
        _ = js(r.view, "FoxyStore.setItem('foxy.a', 'one'); return true;")
        until("durable") { r.store.rows == 1 }
        let (gen2, _) = load(r, mode: 2)
        XCTAssertEqual(js(r.view, "return FoxyStore.getItem('foxy.a');") as? String, "one")
        XCTAssertEqual(r.link.gate.put(gen: gen2 - 1, seq: 2), .stale, "a late batch of the old page")
        XCTAssertNil(r.link.gate.down)
    }

    /// The store breaks while the page is in a run of script, and the page is loaded again from the file at once, as
    /// FoxyWebView.reloadFromFile does: the next page's `gen` is made before the old page has gone. The rest of the
    /// old page's run (a melt's record, then the melt) must never leave: its batch is stale, so its send is refused
    /// at the door and answered, never held for the next page's commits to release, and the next page's own sends
    /// are not held behind it.
    func testAGatedSendOfThePageBeforeIsRefusedNotRunOnTheNextPagesCommits() throws {
        let r = try rig(mode: .two)
        func prepare() -> Int {
            if case .broken = r.link.gate.down { r.writer.resume() }
            let gen = r.link.newPage()
            let uc = r.view.configuration.userContentController
            uc.removeAllUserScripts()
            uc.addUserScript(WKUserScript(source: StoreScript.modeScript(mode: 2, gen: gen), injectionTime: .atDocumentStart, forMainFrameOnly: true))
            r.handler.armStoreScript(r.writer.storeScriptMaker(mode: 2, gen: gen, offered: false, report: []))
            return gen
        }
        func loadPrepared() {
            let finished = expectation(description: "loaded")
            r.waiter.finished = { r.waiter.finished = nil; finished.fulfill() }
            r.view.load(URLRequest(url: WebStore.indexURL))
            wait(for: [finished], timeout: 60)
        }
        var reloaded = false
        r.link.onBroken = { _ in _ = prepare(); reloaded = true }
        let genA = prepare()
        loadPrepared()
        _ = js(r.view, "FoxyStore.setItem('foxy.cashu.proofs.https://m.test', '[8,100]'); FoxyStore.post({ action: 'mintRequest', id: 'A-ok' }); return 1;")
        until("A-ok ran") { r.router.ran == ["A-ok"] }

        // the next commit fails as a damaged file does: the store is broken for page A
        var once = true
        r.writer.fault = { if once { once = false; return .sqlite(11, "a damaged file") }; return nil }
        var aEnded = false
        r.view.callAsyncJavaScript("""
            FoxyStore.setItem('foxy.n', '1'); FoxyStore.post({ action: 'mintRequest', id: 'A-early' });
            var t = Date.now(); while (Date.now() - t < 1500) {}
            FoxyStore.setItem('foxy.cashu.melting', '{"quote":"q1","proofs":[100]}');
            FoxyStore.setItem('foxy.cashu.proofs.https://m.test', '[8]');
            FoxyStore.post({ action: 'mintRequest', id: 'A-melt' }, { timeoutMs: 65000 });
            return 1;
            """, arguments: [:], in: nil, in: .page) { _ in aEnded = true }
        until("native broke and made the next page's gen") { reloaded }
        XCTAssertEqual(r.link.gate.gen, genA + 1)
        until("page A's run ended") { aEnded }
        until("A-melt was answered") { r.router.refused.contains("A-melt") || r.router.ran.contains("A-melt") || r.link.gate.heldCount > 0 }
        RunLoop.main.run(until: Date().addingTimeInterval(0.3))
        XCTAssertEqual(r.link.gate.heldNames, [], "a send of the page before was held for the next page")
        XCTAssertTrue(r.router.refused.contains("A-melt"), "the page before was not told its send was refused")

        loadPrepared()                                                      // page B
        for i in 0..<4 { _ = js(r.view, "FoxyStore.setItem('foxy.price.last', '\(i)'); return 1;") }
        _ = js(r.view, "FoxyStore.setItem('foxy.b', '1'); FoxyStore.post({ action: 'mintRequest', id: 'B-send' }); return 1;")
        until("page B's send ran") { r.router.ran.contains("B-send") }
        let rows = try r.store.readAll()
        XCTAssertFalse(r.router.ran.contains("A-melt"), "the page before's melt left on the next page's commits")
        XCTAssertFalse(rows.contains { $0.key == "foxy.cashu.melting" })
        XCTAssertEqual(rows.first { $0.key == "foxy.cashu.proofs.https://m.test" }?.value, "[8,100]")
        XCTAssertEqual(r.router.ran, ["A-ok", "B-send"])
    }

    /// Mode 1: the page object reads and writes localStorage and copies to the
    /// file; nothing is held.
    func testModeOneCopiesAndHoldsNothing() throws {
        let r = try rig(mode: .one)
        load(r, mode: 1)
        r.writer.queue.suspend()
        _ = js(r.view, "localStorage.clear(); FoxyStore.setItem('foxy.a', '1'); FoxyStore.post({ action: 'mintRequest', id: 'm' }); return localStorage.getItem('foxy.a');")
        until("ran") { r.router.ran == ["m"] }
        r.writer.queue.resume()
        until("copied") { r.store.rows == 1 }
        XCTAssertEqual(try r.store.readAll().first?.value, "1")
    }

    /// The largest store mode 3 holds, loaded into a page: the time is printed
    /// (a Mac's or a simulator's, not a phone's).
    func testA32MiBStoreLoads() throws {
        let r = try rig(mode: .three)
        let piece = String(repeating: "{\"amount\":1,\"id\":\"00ad268c4d1f5826\",\"secret\":\"0123456789abcdef\"},", count: 15_000)
        var changes: [NativeStore.Change] = []
        var total = 0
        var i = 0
        while total < 32 * 1024 * 1024 {
            changes.append(.init(key: "foxy.cashu.proofs.https://m\(i)" as NSString, value: piece as NSString))
            total += piece.utf8.count
            i += 1
        }
        try r.store.put(changes)
        let started = Date()
        load(r, mode: 3)
        let loadMs = Int(Date().timeIntervalSince(started) * 1000)
        let seen = js(r.view, "return [FoxyStore.length, FoxyStore.getItem('foxy.cashu.proofs.https://m0').length, FoxyStore.bytes()];") as? [NSNumber]
        XCTAssertEqual(seen?[0].intValue, changes.count)
        XCTAssertEqual(seen?[1].intValue, piece.utf16.count)
        print("[store timing] a \(total / 1024 / 1024) MiB store (\(changes.count) piles) loaded into the page in \(loadMs) ms: "
              + "rows read \(made.read) ms, .store.js made \(made.make) ms (\(made.bytes / 1024 / 1024) MiB), the rest WebKit's")
    }
}
