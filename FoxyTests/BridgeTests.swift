import XCTest
import WebKit
import CryptoKit
@testable import Foxy

/// The page-to-native boundary: which messages run what, and the checks on what
/// a message carries.
final class BridgeTests: XCTestCase {

    /// The action names THREAT-MODEL.md §1 says the bridge exposes, read from
    /// the document itself, so the table and the threat model cannot drift apart.
    private func documentedActions() throws -> Set<String> {
        let text = try String(contentsOf: repoRoot().appendingPathComponent("docs/THREAT-MODEL.md"), encoding: .utf8)
        let start = try XCTUnwrap(text.range(of: "The bridge exposes exactly these actions:"))
        let end = try XCTUnwrap(text.range(of: "Haptics arrive as", range: start.upperBound..<text.endIndex))
        let list = text[start.upperBound..<end.lowerBound]
        let names = list.split(separator: "`").enumerated().filter { $0.offset % 2 == 1 }.map { String($0.element) }
        return Set(names)
    }

    func testTheTableHoldsExactlyTheDocumentedActions() throws {
        let documented = try documentedActions()
        XCTAssertEqual(documented.count, 103, "THREAT-MODEL.md §1 lists \(documented.sorted())")
        XCTAssertEqual(Set(FoxyBridge.handlers.keys), documented)
    }

    func testEveryDocumentedActionRunsItsHandler() throws {
        for action in try documentedActions() {
            guard case .run(_, let id, let body) = FoxyBridge.dispatch(["action": action, "id": "7", "x": 1]) else {
                XCTFail("\(action) does not run")
                continue
            }
            XCTAssertEqual(id, "7")
            XCTAssertEqual(body["x"] as? Int, 1, "the handler gets the whole message")
        }
    }

    func testAnUnknownActionIsRefused() {
        // the review-era actions that were removed, the page's old seed actions, and near misses
        for action in ["open", "vpn", "path", "torcheck", "seedRead", "seedWrite", "seedDelete", "seedSecrets",
                       "", "SCAN", "seedstatus", "seedStatus ", "handleScan", "constructor"] {
            guard case .unknown(let named, let id) = FoxyBridge.dispatch(["action": action, "id": "9"]) else {
                XCTFail("\"\(action)\" was not refused")
                continue
            }
            XCTAssertEqual(named, action)
            XCTAssertEqual(id, "9")
        }
    }

    func testAMessageWithoutAnActionAndIdGetsNoAnswer() {
        let ignored: [Any] = [
            "seedStatus",
            ["action": "seedStatus"],                   // no id: nothing to answer
            ["id": "1"],
            ["action": 5, "id": "1"],
            ["action": "seedStatus", "id": 1],
            [["action": "seedStatus", "id": "1"]],
        ]
        for message in ignored {
            guard case .ignored = FoxyBridge.dispatch(message) else {
                XCTFail("\(message) was not ignored")
                continue
            }
        }
    }

    /// Stage 4: the words never cross the bridge. The page's own word actions are
    /// gone from the table and from THREAT-MODEL.md, and asking for one, words and
    /// replace included, runs nothing.
    func testThePagesOldWordActionsAreGone() throws {
        let documented = try documentedActions()
        for action in ["seedRead", "seedWrite", "seedDelete"] {
            XCTAssertNil(FoxyBridge.handlers[action], "\(action) is in the table")
            XCTAssertFalse(documented.contains(action), "THREAT-MODEL.md §1 still lists \(action)")
            let message: [String: Any] = ["action": action, "id": "6", "replace": true,
                                          "words": "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"]
            guard case .unknown(let named, let id) = FoxyBridge.dispatch(message) else {
                XCTFail("\(action) runs")
                continue
            }
            XCTAssertEqual(named, action)
            XCTAssertEqual(id, "6")
        }
        XCTAssertTrue(documented.contains("seedMigrate"))
    }

    /// Part A of the native store: no launch makes a store, so every action
    /// runs at once, exactly as before, and `storePut` is taken by nobody.
    func testWithNoStoreEveryActionRunsAtOnce() {
        let bridge = FoxyBridge()
        XCTAssertNil(bridge.storeLink)
        var ran: [String] = []
        for action in FoxyBridge.handlers.keys.sorted() {
            bridge.runGated(action: action, id: "1", body: ["w": 99]) { ran.append(action) }
        }
        XCTAssertEqual(ran, FoxyBridge.handlers.keys.sorted())
        bridge.handleStorePut(id: "s", body: ["gen": 1, "seq": 1, "ops": [["k", "v"]]])   // nothing to take it: ignored
    }

    /// With a store, an action passes the gate: held until the write before it
    /// is durable, and refused (answered, never run) when it cannot be.
    func testWithAStoreAGatedActionWaitsAndAFreeOneDoesNot() {
        let bridge = FoxyBridge()
        let link = StoreLink(writer: nil, evaluate: { _ in }, log: { _ in })
        bridge.storeLink = link
        let gen = link.newPage()
        bridge.handleStorePut(id: "s", body: ["gen": gen, "seq": 1, "ops": [["k", "v"]]])
        var ran: [String] = []
        bridge.runGated(action: "isDebug", id: "1", body: [:]) { ran.append("isDebug") }
        bridge.runGated(action: "mintRequest", id: "2", body: ["w": 1, "wg": gen]) { ran.append("mintRequest") }
        bridge.runGated(action: "awake", id: "3", body: [:]) { ran.append("awake") }
        bridge.runGated(action: "log", id: "4", body: [:]) { ran.append("log") }
        bridge.runGated(action: "tapSend", id: "5", body: [:]) { ran.append("tapSend") }    // no w: refused
        XCTAssertEqual(ran, ["isDebug", "log"])
        XCTAssertEqual(link.gate.heldNames, ["mintRequest", "awake"])
        link.gate.durable(gen: gen, seq: 1, now: 0)
        XCTAssertEqual(ran, ["isDebug", "log", "mintRequest", "awake"])
    }

    /// A session stopped with its page still up: the link is taken away, and until the next page is loaded every
    /// gated action is refused (answered, never run with no gate); the free ones still run.
    func testAStoppedSessionRefusesGatedActionsUntilTheNextPage() {
        let bridge = FoxyBridge()
        bridge.storeLink = StoreLink(writer: nil, evaluate: { _ in }, log: { _ in })
        bridge.storeShut = true
        bridge.storeLink = nil
        var ran: [String] = []
        bridge.runGated(action: "mintRequest", id: "1", body: ["w": 0, "wg": 1]) { ran.append("mintRequest") }
        bridge.runGated(action: "tapSend", id: "2", body: [:]) { ran.append("tapSend") }
        bridge.runGated(action: "scan", id: "3", body: [:]) { ran.append("scan") }
        bridge.runGated(action: "log", id: "4", body: [:]) { ran.append("log") }
        XCTAssertEqual(ran, ["scan", "log"])
        bridge.storeShut = false                 // the next page is loaded
        bridge.runGated(action: "mintRequest", id: "5", body: [:]) { ran.append("mintRequest") }
        XCTAssertEqual(ran, ["scan", "log", "mintRequest"])
    }

    func testHapticsComeFirst() {
        guard case .haptic(let kind) = FoxyBridge.dispatch(["haptic": "success", "action": "seedWipe", "id": "1"]) else {
            return XCTFail("a haptic message ran an action")
        }
        XCTAssertEqual(kind, "success")
    }

    func testOnlyTheStagedPagesMainFrameIsAnswered() {
        XCTAssertTrue(FoxyBridge.answers(isMainFrame: true, originProtocol: "foxy-app", originHost: "wallet"))
        XCTAssertFalse(FoxyBridge.answers(isMainFrame: false, originProtocol: "foxy-app", originHost: "wallet"))
        XCTAssertFalse(FoxyBridge.answers(isMainFrame: true, originProtocol: "foxy-app", originHost: "other"))
        XCTAssertFalse(FoxyBridge.answers(isMainFrame: true, originProtocol: "file", originHost: ""),
                       "the file:// page Foxy used to be is not answered")
        XCTAssertFalse(FoxyBridge.answers(isMainFrame: true, originProtocol: "https", originHost: "wallet"))
        XCTAssertFalse(FoxyBridge.answers(isMainFrame: true, originProtocol: "", originHost: ""))
    }

    func testMintRequestsAreGetOrPost() {
        XCTAssertEqual(FoxyBridge.mintMethod([:]), "GET")
        XCTAssertEqual(FoxyBridge.mintMethod(["method": 3]), "GET", "a method that is not text is the default, as before")
        XCTAssertEqual(FoxyBridge.mintMethod(["method": "get"]), "GET")
        XCTAssertEqual(FoxyBridge.mintMethod(["method": "Post"]), "POST")
        for method in ["PUT", "DELETE", "PATCH", "HEAD", "OPTIONS", "CONNECT", "TRACE", "", " GET", "GET\r\nX-Evil: 1"] {
            XCTAssertNil(FoxyBridge.mintMethod(["method": method]), "\(method) was allowed")
        }
    }

    func testTheScannerSaysOnlyFoxysWords() {
        XCTAssertEqual(FoxyBridge.scannerPrompt("Scan an ecash token"), "Scan an ecash token")
        XCTAssertEqual(FoxyBridge.scannerPrompt("Scan the mint address"), "Scan the mint address")
        XCTAssertEqual(FoxyBridge.scannerPrompt("Scan to claim your prize"), "")
        XCTAssertEqual(FoxyBridge.scannerPrompt(nil), "")
        XCTAssertEqual(FoxyBridge.scannerPrompt(42), "")
    }

    func testFaceIDSaysOnlyFoxysWords() {
        XCTAssertEqual(FoxyBridge.biometricReason("Leave POS mode"), "Leave POS mode")
        // the till's steps say which (POS-M7)
        XCTAssertEqual(FoxyBridge.biometricReason("To close the till"), "To close the till")
        XCTAssertEqual(FoxyBridge.biometricReason("To close the till and send 1 BTC"), "Unlock Foxy")
        XCTAssertEqual(FoxyBridge.biometricReason("Approve sending 1 BTC"), "Unlock Foxy")
        // asked once when a PIN was set, and asked by nothing now
        XCTAssertEqual(FoxyBridge.biometricReason("Use Face ID to unlock Foxy?"), "Unlock Foxy")
        XCTAssertEqual(FoxyBridge.biometricReason(nil), "Unlock Foxy")
    }

    /// I5: Orbot is named only with a stored key and a bypass.
    func testContinueWithoutTorNamesOrbotOnlyWithAKeyAndABypass() {
        let bypass = OrbotLink.State.bypass(port: 9150, onionOnly: false)
        XCTAssertTrue(FoxyBridge.unprotectedMessage(orbot: bypass, keyStored: true).contains("Orbot"))
        // an Orbot that carries onions only does not carry the rest through Tor (red team 2026-11-22 NET-H4)
        let onionOnly = OrbotLink.State.bypass(port: 9150, onionOnly: true)
        for (state, key) in [(bypass, false), (onionOnly, true), (.needsAccess, true), (.needsAccess, false), (.absent, true), (.absent, false)] as [(OrbotLink.State, Bool)] {
            let text = FoxyBridge.unprotectedMessage(orbot: state, keyStored: key)
            XCTAssertFalse(text.contains("Orbot"), "\(state), key \(key): \(text)")
            XCTAssertTrue(text.contains("will see this phone's IP address"))
        }
    }

    /// Tor waits on these when the app is put away, and on nothing else.
    func testOnlyRequestsThatMoveMoneyHoldTorUp() {
        for path in ["/v1/swap", "/api/v1/swap", "/v1/restore", "/v1/melt/bolt11", "/v1/mint/bolt11"] {
            XCTAssertTrue(FoxyBridge.movesMoney(method: "POST", path: path), path)
        }
        for path in ["/v1/melt/quote/bolt11", "/v1/mint/quote/bolt11", "/v1/checkstate", "/v1/keys", "/v1/info"] {
            XCTAssertFalse(FoxyBridge.movesMoney(method: "POST", path: path), path)
        }
        XCTAssertFalse(FoxyBridge.movesMoney(method: "GET", path: "/v1/swap"))
    }
}

/// Where the system paste button may go: over one of the page's own paste
/// buttons, as a script in a world of the bridge's own finds the page, and
/// nowhere else (PasteAffordance). A rectangle in the lower two-thirds was all
/// that was checked, and that is where the confirm buttons are.
final class PasteAffordanceTests: XCTestCase {
    private let page = """
    <!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">
    <style>body{margin:0} div{position:absolute;left:20px;width:300px;height:60px}</style></head><body>
    <div id="paste" data-foxy-paste="1" style="top:500px"><span>PASTE</span></div>
    <div id="home" data-foxy-paste="1" aria-label="PASTE" style="top:420px;width:80px;height:82px"><div style="position:static">PASTE</div></div>
    <div id="labelled" data-foxy-paste="1" aria-label="PASTE" style="top:760px">CONFIRM</div>
    <div id="send" style="top:600px">SEND 21 SATS</div>
    <div id="lure" data-foxy-paste="1" style="top:680px">CONFIRM</div>
    <div id="faint" data-foxy-paste="1" style="top:340px;opacity:0.1">PASTE</div>
    <script>
      // a page script that tries to make the bridge's check see a paste button everywhere
      Element.prototype.getBoundingClientRect = function () { return { left: 20, top: 600, width: 300, height: 60 }; };
      document.elementFromPoint = function () { return document.getElementById('paste'); };
    </script></body></html>
    """

    /// On screen, as the app's is: a web view in no window lays nothing out, and has nothing at any point.
    private var window: UIWindow?

    override func tearDown() {
        window?.isHidden = true
        window = nil
        super.tearDown()
    }

    private func loaded(_ html: String? = nil, readyWhen: String = "send") throws -> WKWebView {
        let frame = CGRect(x: 0, y: 0, width: 390, height: 844)
        let web = WKWebView(frame: frame)
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        let window = scene.map { UIWindow(windowScene: $0) } ?? UIWindow(frame: frame)
        window.frame = frame
        window.addSubview(web)
        window.isHidden = false
        self.window = window
        web.loadHTMLString(html ?? page, baseURL: nil)
        let ready = expectation(description: "the page is up")
        func poll() {
            // this page's, not the blank one that is up before it
            web.evaluateJavaScript("document.readyState === 'complete' && !!document.getElementById('\(readyWhen)')") { state, _ in
                if (state as? Bool) == true { ready.fulfill() } else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.05, execute: poll) }
            }
        }
        poll()
        wait(for: [ready], timeout: 10)
        return web
    }

    private func check(_ rect: CGRect, in web: WKWebView) -> Bool {
        var answer: Bool?
        let done = expectation(description: "checked")
        PasteAffordance.check(rect, in: web) { ok, _ in answer = ok; done.fulfill() }
        wait(for: [done], timeout: 10)
        return answer ?? false
    }

    func testOnlyThePagesPasteButtonsTakeTheControl() throws {
        let web = try loaded()
        XCTAssertTrue(check(CGRect(x: 20, y: 500, width: 300, height: 60), in: web), "the send screen's PASTE")
        XCTAssertTrue(check(CGRect(x: 21, y: 421, width: 79, height: 81), in: web), "the home screen's PASTE, as the page rounds it")
        XCTAssertFalse(check(CGRect(x: 20, y: 600, width: 300, height: 60), in: web),
                       "a confirm button, even with the page's own functions saying otherwise")
        XCTAssertFalse(check(CGRect(x: 20, y: 680, width: 300, height: 60), in: web), "marked, but its label is not PASTE")
        XCTAssertFalse(check(CGRect(x: 20, y: 760, width: 300, height: 60), in: web),
                       "marked, named PASTE for a screen reader, but showing CONFIRM (P2-M9)")
        XCTAssertFalse(check(CGRect(x: 20, y: 340, width: 300, height: 60), in: web), "a paste button that cannot be seen")
        // and that one was found, and turned away for being faint, not for not being there
        var faint: [String: Any]?
        let read = expectation(description: "read")
        web.evaluateJavaScript(PasteAffordance.script(for: CGRect(x: 20, y: 340, width: 300, height: 60)), in: nil, in: .defaultClient) {
            if case .success(let answer) = $0 { faint = answer as? [String: Any] }
            read.fulfill()
        }
        wait(for: [read], timeout: 10)
        XCTAssertEqual(faint?["found"] as? Bool, true)
        XCTAssertEqual(faint?["shown"] as? Bool, false)
        XCTAssertFalse(check(CGRect(x: 20, y: 500, width: 300, height: 140), in: web), "a rectangle bigger than the button")
        XCTAssertFalse(check(CGRect(x: 20, y: 300, width: 300, height: 60), in: web), "nothing there at all")
    }

    /// B3-H12 (external audit 2026-11-23): only the button's own opacity was read, so a paste button a person cannot see, laid
    /// over a CONFIRM drawn under it, took the control, and a tap on CONFIRM read the clipboard with no prompt. The page here
    /// hides two that way; the app's own buttons, drawn as build/markup.html draws them, are still taken.
    private let hiding = """
    <!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">
    <style>body{margin:0;background:#111214;font-family:sans-serif}
    .b{position:absolute;left:20px;width:300px;height:60px;display:flex;align-items:center;justify-content:center;font-size:22px;font-weight:800}
    .confirm{background:#FFF204;color:#0B0B0B}</style></head><body>
    <style>.ov{pointer-events:none!important}</style>
    <div class="b" data-foxy-paste="1" style="top:20px;background:#161616;color:#fff">PASTE</div>
    <div class="b confirm ov" style="top:20px">CONFIRM</div>
    <div class="b" data-foxy-paste="1" style="top:100px;background:#161616;color:#fff" id="pseudo">PASTE</div>
    <style>#pseudo::after{content:"CONFIRM";position:absolute;inset:0;background:#FFF204;color:#0B0B0B;display:flex;align-items:center;justify-content:center}</style>
    <div class="b" data-foxy-paste="1" style="top:200px;background:#161616;color:#fff">PASTE</div>
    <div class="b confirm" style="top:200px;pointer-events:none">CONFIRM</div>
    <div class="b confirm" style="top:300px">CONFIRM</div>
    <div style="opacity:0"><div class="b" data-foxy-paste="1" style="top:300px;color:#fff">PASTE</div></div>
    <div class="b confirm" style="top:400px">CONFIRM</div>
    <div class="b" data-foxy-paste="1" style="top:400px;color:transparent">PASTE</div>
    <div class="b" data-foxy-paste="1" style="top:500px;color:#fff;-webkit-text-fill-color:transparent">PASTE</div>
    <div class="b" data-foxy-paste="1" style="top:600px;height:56px;border-radius:28px;background:#161616;border:1.5px solid rgba(255,255,255,.18);box-sizing:border-box;color:#fff;font-size:18px">PASTE</div>
    <div id="sendpaste" class="b" data-foxy-paste="1" style="top:700px;height:54px;border-radius:24px;overflow:hidden;justify-content:flex-start;gap:16px;padding:0 22px;box-sizing:border-box;background:conic-gradient(from 196deg at 50% 44%,rgba(255,255,255,.15) 0 7deg,rgba(255,255,255,0) 7deg 25deg),linear-gradient(165deg,#5CD46C 0%,#3AB54A 100%)">
      <div style="position:absolute;right:-14px;bottom:-22px;pointer-events:none;opacity:.16;width:118px;height:118px"></div>
      <div style="flex:none;width:44px;height:44px;border-radius:50%;background:linear-gradient(160deg,#1C1C1E,#050505)"></div>
      <div style="position:relative;font-size:22px;font-weight:800;color:#fff">PASTE</div>
    </div>
    </body></html>
    """

    func testAPasteButtonNobodyCanSeeIsRefused() throws {
        let web = try loaded(hiding, readyWhen: "sendpaste")
        XCTAssertFalse(check(CGRect(x: 20, y: 300, width: 300, height: 60), in: web), "inside a wrapper at opacity 0, over CONFIRM")
        XCTAssertFalse(check(CGRect(x: 20, y: 400, width: 300, height: 60), in: web), "clear text over a visible CONFIRM")
        XCTAssertFalse(check(CGRect(x: 20, y: 500, width: 300, height: 60), in: web), "clear by its fill colour")
        let page = { () -> String in
            var html = ""
            let read = self.expectation(description: "read")
            web.evaluateJavaScript("document.documentElement.outerHTML") { v, _ in html = v as? String ?? ""; read.fulfill() }
            self.wait(for: [read], timeout: 10)
            return html
        }
        let before = page()
        XCTAssertFalse(check(CGRect(x: 20, y: 20, width: 300, height: 60), in: web),
                       "CONFIRM over it in a layer a style sheet's !important lets touches through (REVIEW R2-2)")
        XCTAssertEqual(page(), before, "the check leaves the page exactly as it was: every style attribute put back, nothing added (R2-2)")
        XCTAssertFalse(check(CGRect(x: 20, y: 100, width: 300, height: 60), in: web), "CONFIRM drawn over it by its own ::after (REVIEW F2)")
        XCTAssertFalse(check(CGRect(x: 20, y: 200, width: 300, height: 60), in: web), "CONFIRM over it in a layer that lets touches through (REVIEW F2)")
        XCTAssertTrue(check(CGRect(x: 20, y: 600, width: 300, height: 56), in: web), "the bank account screen's PASTE")
        XCTAssertTrue(check(CGRect(x: 20, y: 700, width: 300, height: 54), in: web), "the send screen's PASTE, white on the GREEN accent")
    }

    func testAnAnswerIsReadStrictly() {
        let rect = CGRect(x: 20, y: 500, width: 300, height: 60)
        let good: [String: Any] = ["found": true, "word": true, "shown": true, "x": 20, "y": 500, "w": 300, "h": 60]
        XCTAssertTrue(PasteAffordance.accepts(good, rect: rect))
        for (key, value) in [("found", false), ("word", false), ("shown", false)] as [(String, Any)] {
            var bad = good
            bad[key] = value
            XCTAssertFalse(PasteAffordance.accepts(bad, rect: rect), key)
        }
        var off = good
        off["y"] = 503
        XCTAssertFalse(PasteAffordance.accepts(off, rect: rect), "three points off")
        XCTAssertFalse(PasteAffordance.accepts(nil, rect: rect))
        XCTAssertFalse(PasteAffordance.accepts("yes", rect: rect))
    }
}

/// The keeper's yeses before a card session, as the bridge holds them: each is
/// for the next session to begin, ends with it or after ninety seconds, and the
/// card's own answers in a session are what a signature with no yes is held to.
final class CardApprovalTests: XCTestCase {
    /// The rates agreed (CardPegs) live in the keychain, which outlives a test and a run: every test here starts and ends with none,
    /// so one test's agreed rate for the shared card key never holds another's unasked rate.
    override func setUp() {
        super.setUp()
        SeedStore.deleteIfPresent(key: CardPegs.key)
    }
    override func tearDown() {
        SeedStore.deleteIfPresent(key: CardPegs.key)
        super.tearDown()
    }

    private func approval(_ body: [String: Any], at: TimeInterval = Date().timeIntervalSince1970) throws -> CardOwner.Approval {
        try XCTUnwrap(CardOwner.approval(body, at: at))
    }

    func testAYesIsForTheNextSessionAndEndsWithIt() throws {
        let bridge = FoxyBridge()
        bridge.cardApprovals.append((try approval(["label": "reset", "value": ""]), nil))
        bridge.cardSessionBegan()
        XCTAssertEqual(bridge.cardApprovals.first?.session, bridge.cardSession, "bound to the session that began after it")
        bridge.cardSessionEnded()
        XCTAssertTrue(bridge.cardApprovals.isEmpty, "a session that ended takes its yes with it")
        // one given while a session is open is for the next one, not that one
        bridge.cardSessionBegan()
        bridge.cardApprovals.append((try approval(["label": "reset", "value": ""]), nil))
        bridge.cardSessionBegan()
        XCTAssertEqual(bridge.cardApprovals.count, 1)
        XCTAssertEqual(bridge.cardApprovals.first?.session, bridge.cardSession)
        // and none lasts past ninety seconds
        bridge.cardApprovals = [(try approval(["label": "reset", "value": ""], at: Date().timeIntervalSince1970 - 91), nil)]
        bridge.cardSessionBegan()
        XCTAssertTrue(bridge.cardApprovals.isEmpty)
    }

    /// Red team 2026-11-22 M5: a page that is gone (its process ended, or it loads again) leaves no card session open, no card's
    /// answers and no yes for the next page.
    func testAPageGoneEndsTheCardSession() throws {
        let bridge = FoxyBridge()
        bridge.cardSessionBegan()
        bridge.cardApprovals.append((try approval(["label": "reset", "value": ""]), nil))
        bridge.cardSeen.key = [0x02] + [UInt8](repeating: 0x11, count: 32)
        let tap = bridge.cardTap
        bridge.pageGone()
        XCTAssertFalse(bridge.cardSessionOpen)
        XCTAssertNil(bridge.cardSeen.key)
        XCTAssertTrue(bridge.cardApprovals.isEmpty, "no yes outlives its page")
        XCTAssertEqual(bridge.cardTap, tap + 1, "no answer from before reaches the next page")
        XCTAssertNil(bridge.cardLink)
    }

    func testTheCardsOwnAnswersAreKeptForTheSessionOnly() {
        let bridge = FoxyBridge()
        bridge.cardSessionBegan()
        var info = [UInt8](repeating: 0, count: 51)
        info[16] = 1
        info[12...15] = [0, 0, 0x03, 0xE8]
        bridge.cardSaw(Data([0xB0, 0x01, 0x03, 0x00, 0x00]), Data(info + [0x90, 0x00]))
        XCTAssertEqual(bridge.cardSeen.limits?[.day], 1000)
        XCTAssertFalse(bridge.cardSeen.unowned)
        // a refusal says nothing of the card
        bridge.cardSaw(Data([0xB0, 0x01, 0x03, 0x00, 0x00]), Data([UInt8](repeating: 0, count: 51) + [0x69, 0x85]))
        XCTAssertEqual(bridge.cardSeen.limits?[.day], 1000)
        let mint = Array("https://mint.example.com".utf8)
        var record = [UInt8](repeating: 0, count: 106)
        record[2] = 0x01
        record[105] = UInt8(mint.count)
        record += mint
        bridge.cardSaw(Data([0xB0, 0x16, 0x00, 0x00, 0x00]), Data(record + [0x90, 0x00]))
        XCTAssertEqual(bridge.cardSeen.mint, mint)
        XCTAssertEqual(bridge.cardSeen.unit, 0x01)
        bridge.cardSessionEnded()
        XCTAssertEqual(bridge.cardSeen, CardOwner.Seen(), "forgotten when the session ends")
    }

    private let key = [UInt8]((try? NUT13.bytes(hex: "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798")) ?? [])
    private func u32(_ n: UInt32) -> [UInt8] { [UInt8(n >> 24), UInt8(n >> 16 & 0xff), UInt8(n >> 8 & 0xff), UInt8(n & 0xff)] }
    /// A limit's value: up to three figures; with a fourth, the rate, after the card's default rollover budget (7): Cashu Card 2.3's 17 bytes.
    private func limit(_ figures: UInt32...) -> CardOwner.SignRequest {
        let budget: [UInt8] = [7]
        let value: [UInt8] = figures.count == 4 ? figures.prefix(3).flatMap { u32($0) } + budget + u32(figures[3]) : figures.flatMap { u32($0) }
        return CardOwner.SignRequest(key: key, label: .setLimit, nonce: [UInt8](repeating: 7, count: 16), value: value)
    }
    /// A card of 1.23's GET_INFO answer (P1 = 3) with these limits, as the phone carries it; `quick`, a card that says its limit on one
    /// payment only after its owner's grant (0 before it). `rate`, the rate it says to its owner's grant; `owner`, read after that grant
    /// in this tap, which is given first (by default for a card that is not quick: a quick card's tests give it themselves).
    private func sawInfo(_ bridge: FoxyBridge, day: UInt32, tap: UInt32, noPin: UInt32, quick: Bool = false, length: Int = 51,
                         rate: UInt32 = 9_700, owner: Bool? = nil) {
        if owner ?? !quick { sawGrant(bridge) }
        var info = [UInt8](repeating: 0, count: length)
        info[0] = 1
        info[1] = 23
        info[6] = quick ? 31 : 15
        info[16] = 1
        info.replaceSubrange(12..<16, with: u32(day))
        if length >= 42 {
            info.replaceSubrange(30..<34, with: u32(tap))
            info.replaceSubrange(34..<38, with: u32(noPin))
        }
        if length >= 51 { info.replaceSubrange(44..<48, with: u32(rate)) }
        bridge.cardSaw(Data([0xB0, 0x01, length == 30 ? 0x00 : 0x03, 0x00, 0x00]), Data(info + [0x90, 0x00]))
        // and what its record says in the same tap (GET_CARD, Cashu Card 2.3): its rollover budget, the default 7, and the no-PIN
        // window's switch, which a limit written with nobody asked carries as they are; the unit is left to the test's own record
        if bridge.cardSeen.budget == nil { bridge.cardSeen.budget = 7; bridge.cardSeen.window = 0 }
    }
    /// The card's key (GET_KEY), and for `key` (the generator, secret 1) its proof (AUTH) over this tap's nonce from the phone, as the
    /// page's full read asks it: only a card that proved its key has its rate, figures and record kept as the keeper's (FOXY-HIGH-16).
    /// `proving: false` is a read that asks no proof (a till's, a change tap's).
    private func sawKey(_ bridge: FoxyBridge, _ k: [UInt8]? = nil, proving: Bool = true) {
        bridge.cardSaw(Data([0xB0, 0x10, 0x00, 0x00, 0x00]), Data((k ?? key) + [0x90, 0x00]))
        if proving, (k ?? key) == key { sawProof(bridge) }
    }
    /// An AUTH by the card of secret 1 (`key`) over a nonce handed out for this tap, as cardAuthNonce does.
    private func sawProof(_ bridge: FoxyBridge) {
        let mine = [UInt8](repeating: 0xA5, count: 16), theirs = [UInt8](repeating: 0x5A, count: 16)
        let tag = [UInt8](SHA256.hash(data: CardOwner.authLabel))
        let digest = [UInt8](SHA256.hash(data: tag + tag + mine + theirs + key))
        guard let sig = try? NUT13.withContext({ try NUT13.schnorr(digest: digest, key: [UInt8](repeating: 0, count: 31) + [1], $0) }) else {
            return XCTFail("no AUTH signature")
        }
        bridge.cardSeen.authNonce = mine
        bridge.cardSaw(Data([0xB0, 0x15, 0, 0, 16] + mine + [0x50]), Data(theirs + sig + [0x90, 0x00]))
        XCTAssertTrue(bridge.cardSeen.proved, "the card proved its key")
    }
    /// The card's record (GET_CARD) as the phone carries it: `unit` 0 bitcoin, 1 dollars, which says what a limit's numbers are in.
    private func sawRecord(_ bridge: FoxyBridge, unit: UInt8) {
        let mint = Array("https://mint.example.com".utf8)
        var record = [UInt8](repeating: 0, count: 106)
        record[2] = unit
        record[105] = UInt8(mint.count)
        bridge.cardSaw(Data([0xB0, 0x16, 0x00, 0x00, 0x00]), Data(record + mint + [0x90, 0x00]))
    }
    private func sawGrant(_ bridge: FoxyBridge) {
        bridge.cardSaw(Data([0xB0, 0x45, 0x00, 0x00, 0x03, 0x30, 0x01, 0x00]), Data([0x90, 0x00]))
    }
    private func given(_ bridge: FoxyBridge, _ body: [String: Any]) throws {
        for one in CardOwner.split(try approval(body)) { bridge.cardApprovals.append((one, nil)) }
    }

    /// Red team 2026-11-24: the owner keys this phone noted for cards (cardOwnerKey) go when the seed is replaced or wiped, and
    /// when the page is gone: a claim carrying the old seed's key is not taken as this phone's. A change that failed keeps them.
    func testTheOwnerKeysNotedForCardsGoWithTheSeedAndThePage() {
        let bridge = FoxyBridge()
        let pub = [0x04] + [UInt8](repeating: 0x66, count: 64)
        func settle() {
            let e = expectation(description: "main")
            DispatchQueue.main.async { e.fulfill() }
            wait(for: [e], timeout: 2)
        }
        bridge.noteOwnerKey(card: key, pub)
        bridge.endSeedChange(id: "t1", text: nil, error: "Nothing was erased.")
        settle()
        XCTAssertEqual(bridge.cardOwnerKeys[key], pub, "a change that failed keeps them")
        bridge.endSeedChange(id: "t2", text: "ok", error: nil)
        settle()
        XCTAssertTrue(bridge.cardOwnerKeys.isEmpty, "the seed changed")
        XCTAssertTrue(bridge.cardOwnerKeysOrder.isEmpty)
        bridge.noteOwnerKey(card: key, pub)
        bridge.pageGone()
        XCTAssertTrue(bridge.cardOwnerKeys.isEmpty, "the page is gone")
        XCTAssertTrue(bridge.cardOwnerKeysOrder.isEmpty)
    }

    /// Red team 2026-11-24: a keychain that would not answer is not read as "nothing kept" where a card is signed for or set up:
    /// a lift is not signed (it was, with no lift seen kept), and a card's key is read as one that has taken an owner here.
    func testAKeychainThatWouldNotAnswerSignsNoLimitAndSetsNoCardUp() throws {
        SeedStore.deleteIfPresent(key: CardLifts.key)
        defer { SeedStore.deleteIfPresent(key: CardLifts.key) }
        let saved = SeedStore.calls
        defer { SeedStore.calls = saved }
        let refused: Set<String> = [CardLifts.key, CardPegs.key, CardsSetUp.key]
        let failing = SeedStore.Calls(update: saved.update, add: saved.add, delete: saved.delete, copy: { q, out in
            let account = ((q as NSDictionary)[kSecAttrAccount as String] as? String) ?? ""
            return refused.contains(account) ? errSecInteractionNotAllowed : saved.copy(q, out)
        })
        let bridge = FoxyBridge()
        try given(bridge, ["label": "set-limit", "lift": true])
        bridge.cardSessionBegan()
        sawKey(bridge)
        sawInfo(bridge, day: 1000, tap: 200, noPin: 50)
        SeedStore.calls = failing
        XCTAssertFalse(bridge.cardOwnerAllows(limit(0, 0, 50, 9_700)), "no lift signed from a list that was not read")
        SeedStore.calls = saved
        XCTAssertTrue(bridge.cardOwnerAllows(limit(0, 0, 50, 9_700)), "the same lift once the keychain answers")
        bridge.cardSessionEnded()
        // a card's key read while the keychain would not say whether it took an owner here: read as one that did
        let other = FoxyBridge()
        other.cardSessionBegan()
        SeedStore.calls = failing
        sawKey(other)
        SeedStore.calls = saved
        XCTAssertTrue(other.cardSeen.setUpBefore, "a key the keychain would not say about is read as set up before")
    }

    /// The tap 2026-11-06 lost three times: WITHDRAW from the keeper's own card, which lifts its limit with the owner key and puts it
    /// back. With no yes that covered the lift, the phone refused it and the tap failed. Now WITHDRAW asks one yes naming the lift, and
    /// with it the phone signs the lift and the limits put back as the card said them, and nothing else.
    func testAWithdrawalsLiftIsSignedAndPutBackAsTheCardSaidIt() throws {
        SeedStore.deleteIfPresent(key: CardLifts.key)
        defer { SeedStore.deleteIfPresent(key: CardLifts.key) }
        let bridge = FoxyBridge()
        // no yes: the lift is refused, as on the phone that morning
        bridge.cardSessionBegan()
        sawKey(bridge)
        sawInfo(bridge, day: 1000, tap: 200, noPin: 50)
        XCTAssertFalse(bridge.cardOwnerAllows(limit(0, 0, 50, 9_700)), "a lift nobody said yes to")
        bridge.cardSessionEnded()
        // the yes to the lift, before the tap
        try given(bridge, ["label": "set-limit", "lift": true])
        bridge.cardSessionBegan()
        sawKey(bridge)
        sawInfo(bridge, day: 1000, tap: 200, noPin: 50)
        XCTAssertFalse(bridge.cardOwnerAllows(limit(5000, 200, 50, 9_700)), "a limit raised is no lift")
        XCTAssertFalse(bridge.cardOwnerAllows(limit(0, 0, 999, 9_700)), "nor one with another allowance")
        XCTAssertTrue(bridge.cardOwnerAllows(limit(0, 0, 50, 9_700)), "the lift")
        XCTAssertFalse(bridge.cardOwnerAllows(limit(0, 0)), "a second lift before the first is put back")
        XCTAssertFalse(bridge.cardOwnerAllows(limit(0, 0, 0, 9_700)), "nor one that takes the allowance with it")
        XCTAssertFalse(bridge.cardOwnerAllows(limit(2000, 200, 50, 9_700)), "limits put back that are not the card's")
        XCTAssertTrue(bridge.cardOwnerAllows(limit(1000, 200, 50, 9_700)), "the card's own put back")
        XCTAssertFalse(bridge.cardOwnerAllows(limit(9000, 200, 50, 9_700)), "and nothing after that")
        // a card of two currencies: lifted for the second, and put back again, in the same tap
        XCTAssertTrue(bridge.cardOwnerAllows(limit(0, 0, 50, 9_700)))
        XCTAssertTrue(bridge.cardOwnerAllows(limit(1000, 200, 50, 9_700)))
        // the yes lasts the session it was for, past its ninety seconds: the money can take that long to come off
        bridge.cardApprovals = bridge.cardApprovals.map { (CardOwner.Approval(label: $0.approval.label, value: nil, mint: nil, units: nil, figures: nil, card: nil,
                                                                              keep: false, at: $0.approval.at - 120, lift: true), $0.session) }
        XCTAssertTrue(bridge.cardOwnerAllows(limit(0, 0, 50, 9_700)), "lifted again, the card having come back to the sheet")
        // the card leaves lifted; the next tap finds it so and puts it back, with no yes
        bridge.cardSessionEnded()
        XCTAssertTrue(bridge.cardApprovals.isEmpty, "the lift's yes went with its session")
        bridge.cardSessionBegan()
        sawKey(bridge)
        sawInfo(bridge, day: 0, tap: 0, noPin: 50)
        XCTAssertFalse(bridge.cardOwnerAllows(limit(3000, 200, 50, 9_700)), "not to other figures")
        XCTAssertFalse(bridge.cardOwnerAllows(limit(1000, 0, 50, 9_700)), "nor with the limit on one payment left lifted")
        XCTAssertTrue(bridge.cardOwnerAllows(limit(1000, 200, 50, 9_700)), "put back as it was before it was lifted")
        bridge.cardSessionEnded()
        // that put-back never reached the card (it left, or refused it): the next tap that finds it lifted is let put it back again
        bridge.cardSessionBegan()
        sawKey(bridge)
        sawInfo(bridge, day: 0, tap: 0, noPin: 50)
        XCTAssertTrue(bridge.cardOwnerAllows(limit(1000, 200, 50, 9_700)), "a put-back that did not land is asked again")
        // and once the card is seen holding its figures, the lift is done with
        sawKey(bridge)
        sawInfo(bridge, day: 1000, tap: 200, noPin: 50)
        XCTAssertTrue(CardLifts.kept().isEmpty, "seen put back")
        bridge.cardSessionEnded()
        bridge.cardSessionBegan()
        sawKey(bridge)
        sawInfo(bridge, day: 0, tap: 0, noPin: 50)
        /* The card is found lifted with no lift kept for it: put back to the figures kept as the keeper's (adopted at its first owner's
         * read, 1000 and 200), unasked, as a limit back to kept figures is (AND-H10, b30/postfix decision 4). Nothing else is. */
        XCTAssertTrue(bridge.cardOwnerAllows(limit(1000, 200, 50, 9_700)), "after that, only back to the figures kept")
        XCTAssertFalse(bridge.cardOwnerAllows(limit(3000, 200, 50, 9_700)), "and to no other figures")
        bridge.cardSessionEnded()
    }

    /// A quick card says its limit on one payment as 0 until its owner's grant in the tap. Read before the grant, that 0 is no figure
    /// the card said: neither a write of it with nobody asked, nor a lift kept from it, which would put the card back without that limit.
    func testALimitReadBeforeTheGrantIsNotTheCards() throws {
        SeedStore.deleteIfPresent(key: CardLifts.key)
        defer { SeedStore.deleteIfPresent(key: CardLifts.key) }
        let bridge = FoxyBridge()
        bridge.cardSessionBegan()
        sawKey(bridge)
        sawInfo(bridge, day: 1000, tap: 0, noPin: 50, quick: true, length: 55)
        XCTAssertFalse(bridge.cardOwnerAllows(limit(1000, 0, 50, 9_700)), "the limit on one payment written to 0 with nobody asked")
        bridge.cardSessionEnded()
        try given(bridge, ["label": "set-limit", "lift": true])
        bridge.cardSessionBegan()
        sawKey(bridge)
        sawInfo(bridge, day: 1000, tap: 0, noPin: 50, quick: true, length: 55)
        XCTAssertFalse(bridge.cardOwnerAllows(limit(0, 0, 50, 9_700)), "a lift from a figure the card has not said")
        XCTAssertTrue(CardLifts.kept().isEmpty)
        // after the grant the card says it, and the lift is from it
        sawGrant(bridge)
        sawInfo(bridge, day: 1000, tap: 200, noPin: 50, quick: true, length: 55)
        XCTAssertTrue(bridge.cardOwnerAllows(limit(0, 0, 50, 9_700)))
        XCTAssertFalse(bridge.cardOwnerAllows(limit(1000, 0, 50, 9_700)), "put back without the limit on one payment")
        XCTAssertTrue(bridge.cardOwnerAllows(limit(1000, 200, 50, 9_700)))
        // the grant is the tap's: the sheet that looks for the card again starts without it
        bridge.cardSeen = CardOwner.Seen()
        sawInfo(bridge, day: 1000, tap: 0, noPin: 50, quick: true, length: 55)
        XCTAssertNil(bridge.cardSeen.limits?[.tap])
        bridge.cardSessionEnded()
    }

    /// The lift's four ways round: a part lift then a lift, the day put back alone, the thirty bytes of P1 = 0, and a read before the
    /// grant (above). None of them leaves the card, or the phone's note of it, without the keeper's limits.
    func testALiftKeptIsNotWrittenOverOrPutBackShort() throws {
        SeedStore.deleteIfPresent(key: CardLifts.key)
        defer { SeedStore.deleteIfPresent(key: CardLifts.key) }
        let bridge = FoxyBridge()
        try given(bridge, ["label": "set-limit", "lift": true])
        bridge.cardSessionBegan()
        sawKey(bridge)
        sawInfo(bridge, day: 1000, tap: 200, noPin: 50)
        // A: the day's alone is no lift where the card has a limit on one payment; nor is a lift over a kept one
        XCTAssertFalse(bridge.cardOwnerAllows(limit(0)), "A: a part lift")
        XCTAssertTrue(bridge.cardOwnerAllows(limit(0, 0)))
        XCTAssertFalse(bridge.cardOwnerAllows(limit(0, 0)), "A: a second lift, which would keep 0 as the card's")
        XCTAssertEqual(CardLifts.kept().first?.figures, [.day: 1000, .tap: 200, .noPin: 50])
        // B: the day put back alone is no put-back
        XCTAssertFalse(bridge.cardOwnerAllows(limit(1000)), "B: the day alone")
        XCTAssertFalse(bridge.cardOwnerAllows(limit(0, 200)), "nor the limit on one payment alone")
        XCTAssertTrue(bridge.cardOwnerAllows(limit(1000, 200)))
        bridge.cardSessionEnded()
        // C: P1 = 0's thirty bytes from a card of 1.3 and on say nothing of its limits
        try given(bridge, ["label": "set-limit", "lift": true])
        bridge.cardSessionBegan()
        sawKey(bridge)
        sawInfo(bridge, day: 1000, tap: 0, noPin: 0, length: 30)
        XCTAssertNil(bridge.cardSeen.limits)
        XCTAssertFalse(bridge.cardOwnerAllows(limit(0, 0)), "C: no lift from them")
        // L3: a card that gave its key is the only one signed for
        sawKey(bridge, [0x03] + [UInt8](repeating: 0x22, count: 32))
        sawInfo(bridge, day: 1000, tap: 200, noPin: 50)
        XCTAssertFalse(bridge.cardOwnerAllows(limit(1000, 200, 50, 9_700)), "a request for another card than the one held")
        bridge.cardSessionEnded()
    }

    /// What signs unasked is looked at before any yes, so that it does not use up the yes the keeper gave the tap's own command: a
    /// rate written with the card's own figures, then the no-PIN allowance the keeper chose, in one tap.
    func testWhatSignsUnaskedUsesUpNoYes() throws {
        SeedStore.deleteIfPresent(key: CardLifts.key)
        defer { SeedStore.deleteIfPresent(key: CardLifts.key) }
        let bridge = FoxyBridge()
        try given(bridge, ["label": "set-limit", "figures": ["noPin"], "numbers": ["noPin": 800], "unit": "usd"])
        bridge.cardSessionBegan()
        sawKey(bridge)
        sawInfo(bridge, day: 1000, tap: 200, noPin: 50)
        // the card says 97,000 to its owner; with none agreed on file, that is taken as the rate agreed at this first owner's read,
        // so 98,000 is within 10% of it
        XCTAssertEqual(bridge.cardSeen.rate, 9_700)
        XCTAssertEqual(CardPegs.rate(card: key), 9_700, "the rate agreed, taken at the first owner's read")
        // a dollar card: the yes's numbers are in the card's own unit, which its record says in this tap
        sawRecord(bridge, unit: 1)
        XCTAssertTrue(bridge.cardOwnerAllows(limit(1000, 200, 50, 9_800)), "the rate, unasked")
        XCTAssertEqual(bridge.cardApprovals.count, 1, "and the keeper's yes is still there")
        XCTAssertTrue(bridge.cardOwnerAllows(limit(1000, 200, 800, 9_800)), "for the allowance the keeper set")
        XCTAssertTrue(bridge.cardApprovals.isEmpty)
        XCTAssertFalse(bridge.cardOwnerAllows(limit(1000, 200, 900, 9_800)), "once")
        bridge.cardSessionEnded()
    }

    /// A kept lift is done with only when a GET_INFO answer shows the card holding its figures: not when its put-back is signed (the
    /// card may never take it), nor on GET_KEY, nor on an answer that says nothing of them (P1 = 0's thirty bytes).
    func testALiftIsSettledOnlyByWhatTheCardSays() throws {
        SeedStore.deleteIfPresent(key: CardLifts.key)
        defer { SeedStore.deleteIfPresent(key: CardLifts.key) }
        for answer in ["key", "thirty"] {
            let bridge = FoxyBridge()
            try given(bridge, ["label": "set-limit", "lift": true])
            bridge.cardSessionBegan()
            sawKey(bridge)
            sawInfo(bridge, day: 1000, tap: 200, noPin: 50)
            XCTAssertTrue(bridge.cardOwnerAllows(limit(0, 0, 50, 9_700)))
            XCTAssertTrue(bridge.cardOwnerAllows(limit(1000, 200, 50, 9_700)), "the put-back, signed and never sent")
            if answer == "key" { sawKey(bridge) } else { sawInfo(bridge, day: 1000, tap: 200, noPin: 50, length: 30) }
            XCTAssertEqual(CardLifts.kept().count, 1, "F/G (\(answer)): the lift is still kept")
            bridge.cardSessionEnded()
            bridge.cardSessionBegan()
            sawKey(bridge)
            sawInfo(bridge, day: 0, tap: 0, noPin: 50)
            XCTAssertTrue(bridge.cardOwnerAllows(limit(1000, 200, 50, 9_700)), "F/G (\(answer)): the next tap that finds it lifted puts it back")
            bridge.cardSessionEnded()
            SeedStore.deleteIfPresent(key: CardLifts.key)
        }
    }

    /// The card held gives its key in the tap (GET_KEY), and nothing is signed for an owner's command without it.
    func testNothingIsSignedWithoutTheCardsKey() throws {
        SeedStore.deleteIfPresent(key: CardLifts.key)
        defer { SeedStore.deleteIfPresent(key: CardLifts.key) }
        let bridge = FoxyBridge()
        try given(bridge, ["label": "set-limit", "lift": true])
        bridge.cardSessionBegan()
        sawInfo(bridge, day: 1000, tap: 200, noPin: 50)
        XCTAssertFalse(bridge.cardOwnerAllows(limit(0, 0, 50, 9_700)), "no key said in this tap")
        XCTAssertFalse(bridge.cardOwnerAllows(limit(1000, 200, 50, 9_800)), "not even a rate")
        sawKey(bridge)
        XCTAssertTrue(bridge.cardOwnerAllows(limit(0, 0, 50, 9_700)))
        bridge.cardSessionEnded()
    }

    /// A move kept for a later tap is used up when the card takes its record (SET_CARD answered 9000), not when it is signed: a TRANSFER
    /// whose card left before it was told its new mint is finished by the next tap, whose record is signed against the same yes.
    func testAKeptMoveIsUsedUpWhenTheCardTakesItsRecord() throws {
        SeedStore.deleteIfPresent(key: CardMoves.key)
        defer { SeedStore.deleteIfPresent(key: CardMoves.key) }
        let mint = Array("https://mint.example.com".utf8)
        CardMoves.keep(try approval(["label": "set-card", "mint": "https://mint.example.com", "keep": true, "card": NUT13.hex(key)]))
        var record: [UInt8] = [0x00]
        record += [0x02] + [UInt8](repeating: 0x44, count: 32)
        record += [UInt8](repeating: 0, count: 65)
        record.append(UInt8(mint.count))
        record += mint
        let write = CardOwner.SignRequest(key: key, label: .setCard, nonce: [UInt8](repeating: 7, count: 16), value: record)
        let bridge = FoxyBridge()
        bridge.cardSessionBegan()
        sawKey(bridge)
        XCTAssertTrue(bridge.cardOwnerAllows(write), "the record, against the move kept for this card")
        // the card leaves before SET_CARD reaches it
        bridge.cardSessionEnded()
        XCTAssertEqual(CardMoves.kept().count, 1, "the move is still kept")
        bridge.cardSessionBegan()
        sawKey(bridge)
        XCTAssertTrue(bridge.cardOwnerAllows(write), "TAP CARD: the record signed again")
        // a refusal is not the card taking it
        bridge.cardSaw(Data([0xB0, 0x32, 0x00, 0x00, 0x01, 0x00]), Data([0x6A, 0x80]))
        XCTAssertEqual(CardMoves.kept().count, 1)
        bridge.cardSaw(Data([0xB0, 0x32, 0x00, 0x00, 0x01, 0x00]), Data([0x90, 0x00]))
        XCTAssertTrue(CardMoves.kept().isEmpty, "the card took it: done with")
        /* the record it took is its own now (kept in its peg, FOXY-HIGH-16): the same mint and unit sign with nobody asked, as at
         * the next tap's read; another mint asks again (the move is used up) */
        XCTAssertTrue(bridge.cardOwnerAllows(write), "its own record, written again")
        let other = Array("https://other.example.com".utf8)
        var elsewhere = Array(record.prefix(99))
        elsewhere.append(UInt8(other.count)); elsewhere += other
        XCTAssertFalse(bridge.cardOwnerAllows(CardOwner.SignRequest(key: key, label: .setCard, nonce: [UInt8](repeating: 7, count: 16), value: elsewhere)),
                       "and no other mint after that")
        bridge.cardSessionEnded()
        SeedStore.deleteIfPresent(key: CardPegs.key)
    }

    /// A withdraw from a card with a per-second limit alone: a card of 1.25 with no daily limit (a quick card: the limit on one
    /// payment said only after the grant). With no yes the lift is refused, as on the phone; with the yes asked before the tap it is
    /// signed and put back. A card with the no-PIN allowance alone, or no limit at all, has nothing to lift: no lift signs there.
    func testAWithdrawalFromACardWithAPerSecondLimitAlone() throws {
        SeedStore.deleteIfPresent(key: CardLifts.key)
        defer { SeedStore.deleteIfPresent(key: CardLifts.key) }
        let bridge = FoxyBridge()
        let read = { (tap: UInt32, noPin: UInt32) in
            self.sawKey(bridge)
            self.sawInfo(bridge, day: 0, tap: 0, noPin: noPin, quick: true, length: 55, rate: 1000)
            self.sawGrant(bridge)
            self.sawInfo(bridge, day: 0, tap: tap, noPin: noPin, quick: true, length: 55, rate: 1000)
        }
        bridge.cardSessionBegan()
        read(3000, 0)
        XCTAssertFalse(bridge.cardOwnerAllows(limit(0, 0, 0, 1000)), "the log: a lift nobody said yes to")
        bridge.cardSessionEnded()
        try given(bridge, ["label": "set-limit", "lift": true])
        bridge.cardSessionBegan()
        read(3000, 0)
        XCTAssertTrue(bridge.cardOwnerAllows(limit(0, 0, 0, 1000)), "the per-second limit lifted under the yes")
        XCTAssertTrue(bridge.cardOwnerAllows(limit(0, 3000, 0, 1000)), "and put back")
        bridge.cardSessionEnded()
        for (name, noPin) in [("the no-PIN allowance alone", UInt32(500)), ("no limit at all", UInt32(0))] {
            try given(bridge, ["label": "set-limit", "lift": true])
            bridge.cardSessionBegan()
            read(0, noPin)
            // (a sixteen-byte write of the figures the card holds is a rate, which signs unasked and changes nothing; a lift is not that)
            XCTAssertFalse(bridge.cardOwnerAllows(limit(0, 0)), "\(name): no lift, even with a yes")
            bridge.cardSessionEnded()
        }
    }

    /// A withdrawal's lift and a yes to the daily limit, in one session: the daily limit's yes signs only with the limit on one payment
    /// as it was before the lift (the lift kept on the phone, `CardOwner.held`), never at the 0 the lift left it at; and a yes to a
    /// limit signs only the number the keeper was shown.
    func testALiftAndADayYesInOneSessionLeaveTheOnePaymentLimit() throws {
        SeedStore.deleteIfPresent(key: CardLifts.key)
        defer { SeedStore.deleteIfPresent(key: CardLifts.key) }
        let bridge = FoxyBridge()
        try given(bridge, ["label": "set-limit", "lift": true])
        try given(bridge, ["label": "set-limit", "figures": ["day"], "numbers": ["day": 3000], "unit": "usd"])
        bridge.cardSessionBegan()
        sawKey(bridge)
        sawInfo(bridge, day: 2000, tap: 1000, noPin: 500)
        sawRecord(bridge, unit: 1)
        XCTAssertTrue(bridge.cardOwnerAllows(limit(0, 0, 500, 9_700)), "the lift")
        XCTAssertFalse(bridge.cardOwnerAllows(limit(3000, 0, 500, 9_700)), "the daily limit's yes does not take the one payment's off")
        XCTAssertFalse(bridge.cardOwnerAllows(limit(0xFFFF_FFFF, 1000, 500, 9_700)), "nor sign a daily limit the keeper was not shown")
        XCTAssertEqual(CardLifts.kept().count, 1, "and the lift is still kept, to be put back")
        XCTAssertTrue(bridge.cardOwnerAllows(limit(3000, 1000, 500, 9_700)), "the daily limit chosen, the one payment's as it was")
        XCTAssertTrue(CardLifts.kept().isEmpty)
        bridge.cardSessionEnded()
    }

    /// A limit the keeper chose is not undone by a lift kept from before it.
    func testALimitTheKeeperChoseDropsALiftFromBeforeIt() throws {
        SeedStore.deleteIfPresent(key: CardLifts.key)
        defer { SeedStore.deleteIfPresent(key: CardLifts.key) }
        let bridge = FoxyBridge()
        try given(bridge, ["label": "set-limit", "lift": true])
        bridge.cardSessionBegan()
        sawKey(bridge)
        sawInfo(bridge, day: 1000, tap: 200, noPin: 0)
        XCTAssertTrue(bridge.cardOwnerAllows(limit(0, 0)))
        bridge.cardSessionEnded()
        try given(bridge, ["label": "set-limit", "figures": ["tap"], "numbers": ["tap": 500], "unit": "sat"])
        bridge.cardSessionBegan()
        sawKey(bridge)
        sawRecord(bridge, unit: 0)
        sawInfo(bridge, day: 0, tap: 0, noPin: 0)
        // the card left lifted, its lift kept: the figure the keeper did not name is held to what it was before the lift
        XCTAssertFalse(bridge.cardOwnerAllows(limit(0, 500)), "the daily limit left lifted under a yes that named only the one payment's")
        XCTAssertTrue(bridge.cardOwnerAllows(limit(1000, 500)), "the daily limit as it was, and 500 on one payment, as the keeper set")
        XCTAssertTrue(CardLifts.kept().isEmpty, "the lift let go: nothing of it is left lifted")
        XCTAssertFalse(bridge.cardOwnerAllows(limit(1000, 200)), "and the old limits are not put back over it")
        bridge.cardSessionEnded()
    }

    /// The keeper's rule (2026-11-19, "10% everywhere"): every rate signed without a yes that named it is within 10% of the rate
    /// agreed for the card (taken at the first owner's read where none was kept, whichever of the key and the rate the tap read first),
    /// the card's own included; a rate a yes named is signed and becomes the one agreed. A rate signed in the tap is never taken as agreed.
    func testARateIsHeldWithinTenPercentOfTheRateAgreed() throws {
        SeedStore.deleteIfPresent(key: CardLifts.key)
        defer { SeedStore.deleteIfPresent(key: CardLifts.key) }
        let bridge = FoxyBridge()
        bridge.cardSessionBegan()
        sawKey(bridge)
        sawInfo(bridge, day: 1000, tap: 200, noPin: 50, owner: false)
        XCTAssertNil(bridge.cardSeen.rate, "read before the grant")
        XCTAssertFalse(bridge.cardOwnerAllows(limit(1000, 200, 50, 9_700)), "no rate said to its owner: nothing unasked")
        sawInfo(bridge, day: 1000, tap: 200, noPin: 50)
        XCTAssertEqual(bridge.cardSeen.rate, 9_700)
        XCTAssertEqual(CardPegs.rate(card: key), 9_700, "taken as agreed at this first owner's read")
        XCTAssertFalse(bridge.cardOwnerAllows(limit(1000, 200, 50, 0xFFFF_FFFF)), "a rate that would make every limit nothing")
        XCTAssertFalse(bridge.cardOwnerAllows(limit(1000, 200, 50, 1)), "or every payment too large")
        XCTAssertFalse(bridge.cardOwnerAllows(limit(1000, 200, 50, 10_778)), "a price a little more than 10% under the agreed")
        XCTAssertFalse(bridge.cardOwnerAllows(limit(1000, 200, 50, 8_818)), "a price a little more than 10% over it")
        XCTAssertTrue(bridge.cardOwnerAllows(limit(1000, 200, 50, 10_400)), "the price moved 7%")
        XCTAssertFalse(bridge.cardOwnerAllows(limit(1000, 200, 50, 11_000)), "and 10% on top of that, in the same tap")
        XCTAssertTrue(bridge.cardOwnerAllows(limit(1000, 200, 50, 10_777)), "a price 10% under the agreed one, to the sat")
        XCTAssertEqual(CardPegs.rate(card: key), 9_700, "a rate signed is not agreed")
        bridge.cardSessionEnded()
        // a card with no rate yet: its first is asked
        bridge.cardSessionBegan()
        sawKey(bridge)
        sawInfo(bridge, day: 1000, tap: 200, noPin: 50, rate: 0)
        XCTAssertEqual(bridge.cardSeen.rate, 0)
        XCTAssertFalse(bridge.cardOwnerAllows(limit(1000, 200, 50, 9_700)), "a first rate, unasked")
        bridge.cardSessionEnded()
        try given(bridge, ["label": "set-limit", "rate": 2_000])
        bridge.cardSessionBegan()
        sawKey(bridge)
        sawInfo(bridge, day: 1000, tap: 200, noPin: 50)
        XCTAssertFalse(bridge.cardOwnerAllows(limit(1000, 200, 50, 2_100)), "not the rate the keeper was shown")
        XCTAssertFalse(bridge.cardOwnerAllows(limit(1000, 9, 50, 2_000)), "nor with a figure changed")
        XCTAssertTrue(bridge.cardOwnerAllows(limit(1000, 200, 50, 2_000)), "the rate the keeper was shown")
        XCTAssertTrue(bridge.cardApprovals.isEmpty, "used up")
        XCTAssertEqual(CardPegs.rate(card: key), 2_000, "and agreed")
        bridge.cardSessionEnded()
        // a lift and its put-back: within 10% of the agreed rate, the card's own included
        try given(bridge, ["label": "set-limit", "lift": true])
        bridge.cardSessionBegan()
        sawKey(bridge)
        sawInfo(bridge, day: 1000, tap: 200, noPin: 50, rate: 9_700)
        XCTAssertFalse(bridge.cardOwnerAllows(limit(0, 0, 50, 9_700)), "a lift at the card's own rate, more than 10% from the agreed one")
        sawInfo(bridge, day: 1000, tap: 200, noPin: 50, rate: 2_000)
        XCTAssertFalse(bridge.cardOwnerAllows(limit(0, 0, 50, 0xFFFF_FFFF)), "a lift with a rate far off")
        XCTAssertTrue(CardLifts.kept().isEmpty)
        XCTAssertTrue(bridge.cardOwnerAllows(limit(0, 0, 50, 2_000)), "the lift")
        XCTAssertFalse(bridge.cardOwnerAllows(limit(1000, 200, 50, 0xFFFF_FFFF)), "put back with a rate far off")
        XCTAssertFalse(bridge.cardOwnerAllows(limit(1000, 200, 50, 4_000)), "put back at twice, from the lift's yes")
        XCTAssertTrue(bridge.cardOwnerAllows(limit(1000, 200, 50, 2_000)), "put back as it was")
        bridge.cardSessionEnded()
        // the rate read before the key: taken as agreed all the same
        SeedStore.deleteIfPresent(key: CardPegs.key)
        bridge.cardSessionBegan()
        sawInfo(bridge, day: 1000, tap: 200, noPin: 50, rate: 9_800)
        XCTAssertEqual(CardPegs.rate(card: key), 0, "no key yet")
        sawKey(bridge)
        XCTAssertEqual(CardPegs.rate(card: key), 9_800, "the key after the rate")
        bridge.cardSessionEnded()
    }

    /// Review R1 (2026-11-19): a SET_LIMIT_PIN answered 9000 pegs only in the tap that sets the card up (it said no owner, its key never
    /// set up here); a RESET_CARD answered 9000 forgets the card only after this phone signed a reset for it in the tap.
    func testOnlyASetUpPegsAndOnlyASignedResetForgets() throws {
        SeedStore.deleteIfPresent(key: CardsSetUp.key)
        defer { SeedStore.deleteIfPresent(key: CardsSetUp.key) }
        let bridge = FoxyBridge()
        let pin: (UInt32) -> Data = { r in Data([0xB0, 0x33, 0x00, 0x00, 17] + self.limit(0, 0, 1_000_000_000, r).value) }
        bridge.cardSessionBegan()
        sawKey(bridge)
        sawInfo(bridge, day: 1000, tap: 200, noPin: 50)
        XCTAssertEqual(CardPegs.rate(card: key), 9_700)
        bridge.cardSaw(pin(190_000), Data([0x90, 0x00]))
        XCTAssertEqual(CardPegs.rate(card: key), 9_700, "an owned card's SET_LIMIT_PIN answered 9000 pegs nothing")
        bridge.cardSaw(Data([0xB0, 0x51, 0x00, 0x00, 0x00]), Data([0x90, 0x00]))
        XCTAssertEqual(CardPegs.rate(card: key), 9_700, "a reset nobody signed forgets nothing")
        bridge.cardSessionEnded()
        // the tap that sets a card up: it said no owner, and its key never took one here
        SeedStore.deleteIfPresent(key: CardPegs.key)
        bridge.cardSessionBegan()
        sawKey(bridge)
        var info = [UInt8](repeating: 0, count: 59)
        info[0] = 2; info[1] = 3
        bridge.cardSaw(Data([0xB0, 0x01, 0x04, 0x00, 0x00]), Data(info + [0x90, 0x00]))
        XCTAssertTrue(bridge.cardSeen.unowned)
        bridge.cardSaw(pin(1_000), Data([0x90, 0x00]))
        // a set-up's numbers are pegged only once the card takes this phone as its owner and proves its key (H3, CardClaimPegTests)
        XCTAssertEqual(CardPegs.rate(card: key), 0, "the set-up's rate waits for its claim")
        bridge.cardSessionEnded()
        // a reset this phone signed in the tap, then the card's 9000: forgotten
        try given(bridge, ["label": "reset", "value": ""])
        bridge.cardSessionBegan()
        sawKey(bridge)
        sawInfo(bridge, day: 1000, tap: 200, noPin: 50, rate: 1_000)
        XCTAssertTrue(bridge.cardOwnerAllows(CardOwner.SignRequest(key: key, label: .reset, nonce: [UInt8](repeating: 7, count: 16), value: [])))
        bridge.cardSaw(Data([0xB0, 0x51, 0x00, 0x00, 0x00]), Data([0x90, 0x00]))
        XCTAssertEqual(CardPegs.rate(card: key), 0, "a reset signed and taken: the card is forgotten")
        bridge.cardSessionEnded()
    }

    /// A keychain in memory behind SeedStore's own calls, whose writes and deletes of the items named in `stuck` fail.
    private final class Keychain {
        var items: [String: Data] = [:]
        var stuck: Set<String> = []
        /// Items whose reads fail (errSecInteractionNotAllowed).
        var unreadable: Set<String> = []
        func calls() -> SeedStore.Calls {
            func account(_ q: CFDictionary) -> String { ((q as NSDictionary)[kSecAttrAccount as String] as? String) ?? "" }
            return SeedStore.Calls(
                update: { q, change in
                    let k = account(q)
                    if self.stuck.contains(k) { return errSecIO }
                    guard self.items[k] != nil, let d = (change as NSDictionary)[kSecValueData as String] as? Data else { return errSecItemNotFound }
                    self.items[k] = d
                    return errSecSuccess
                },
                add: { q in
                    let k = account(q)
                    if self.stuck.contains(k) { return errSecIO }
                    guard self.items[k] == nil, let d = (q as NSDictionary)[kSecValueData as String] as? Data else { return errSecDuplicateItem }
                    self.items[k] = d
                    return errSecSuccess
                },
                delete: { q in
                    let k = account(q)
                    if self.stuck.contains(k) { return errSecIO }
                    return self.items.removeValue(forKey: k) == nil ? errSecItemNotFound : errSecSuccess
                },
                copy: { q, out in
                    if self.unreadable.contains(account(q)) { return errSecInteractionNotAllowed }
                    guard let d = self.items[account(q)] else { return errSecItemNotFound }
                    out?.pointee = d as CFData
                    return errSecSuccess
                })
        }
    }

    private func withKeychain(_ body: (Keychain) throws -> Void) rethrows {
        let saved = SeedStore.calls
        let keychain = Keychain()
        SeedStore.calls = keychain.calls()
        defer { SeedStore.calls = saved }
        try body(keychain)
    }

    /// CRD-H4: a card store whose list the keychain will not give saves nothing over the other cards' records.
    /// (App test: needs Foxy.app, sh tools/unit-tests.sh.)
    func testACardStoreTheKeychainWillNotReadSavesNothingOverOtherCards() {
        withKeychain { keychain in
            let a = [UInt8]([0x02] + [UInt8](repeating: 0x11, count: 32))
            let b = [UInt8]([0x02] + [UInt8](repeating: 0x22, count: 32))
            XCTAssertTrue(CardPegs.keep(card: a, rate: 100))
            XCTAssertTrue(CardsSetUp.keep(a))
            let pegs = keychain.items[CardPegs.key], setUp = keychain.items[CardsSetUp.key]
            keychain.unreadable = [CardPegs.key, CardsSetUp.key]
            XCTAssertFalse(CardPegs.keep(card: b, rate: 200))
            XCTAssertFalse(CardsSetUp.keep(b))
            XCTAssertFalse(CardPegs.drop(card: a))
            XCTAssertEqual(keychain.items[CardPegs.key], pegs, "card a's peg is still there")
            XCTAssertEqual(keychain.items[CardsSetUp.key], setUp)
            keychain.unreadable = []
            XCTAssertEqual(CardPegs.rate(card: a), 100)
        }
    }

    /// A lift is signed only once what the card's limits were is kept on the phone to put them back from: a lift with nothing
    /// kept would leave the card with no limit. And a limit the keeper chose signs only once a lift kept from before it is let go.
    func testALiftIsSignedOnlyWithItsPutBackKept() throws {
        try withKeychain { keychain in
            let bridge = FoxyBridge()
            keychain.stuck = [CardLifts.key]
            try given(bridge, ["label": "set-limit", "lift": true])
            bridge.cardSessionBegan()
            sawKey(bridge)
            sawInfo(bridge, day: 1000, tap: 200, noPin: 50)
            XCTAssertFalse(bridge.cardOwnerAllows(limit(0, 0, 50, 9_700)), "nothing kept to put it back from: no lift")
            XCTAssertTrue(CardLifts.kept().isEmpty)
            keychain.stuck = []
            XCTAssertTrue(bridge.cardOwnerAllows(limit(0, 0, 50, 9_700)), "kept, and lifted")
            XCTAssertEqual(CardLifts.kept().first?.figures, [.day: 1000, .tap: 200, .noPin: 50])
            bridge.cardSessionEnded()
            // the keeper sets a limit while that lift is kept, and the phone cannot let the lift go
            try given(bridge, ["label": "set-limit", "figures": ["tap"], "numbers": ["tap": 500], "unit": "usd"])
            bridge.cardSessionBegan()
            sawKey(bridge)
            sawInfo(bridge, day: 0, tap: 0, noPin: 50)
            sawRecord(bridge, unit: 1)
            keychain.stuck = [CardLifts.key]
            XCTAssertFalse(bridge.cardOwnerAllows(limit(1000, 500, 50, 9_700)), "a lift that stays kept would be put back over it")
            XCTAssertEqual(bridge.cardApprovals.count, 1, "and the yes is kept for a try that works")
            keychain.stuck = []
            XCTAssertFalse(bridge.cardOwnerAllows(limit(0, 500, 50, 9_700)), "the daily limit is held to what it was before the lift")
            XCTAssertTrue(bridge.cardOwnerAllows(limit(1000, 500, 50, 9_700)))
            XCTAssertTrue(CardLifts.kept().isEmpty)
            bridge.cardSessionEnded()
        }
    }

    /// A GET_INFO answer of a card with no owner (byte 16 zero), with these limits.
    private func sawUnowned(_ bridge: FoxyBridge) {
        var info = [UInt8](repeating: 0, count: 51)
        info[0] = 1
        info[1] = 23
        info[6] = 15
        bridge.cardSaw(Data([0xB0, 0x01, 0x03, 0x00, 0x00]), Data(info + [0x90, 0x00]))
    }
    /// The claim, answered 9000: the owner key this phone derived for the card held (noted as cardOwnerKey notes it), unless `ours`
    /// is false, when it is a key this phone never derived for that card (B3-H7).
    private func sawOwnerTaken(_ bridge: FoxyBridge, ours: Bool = true) {
        let pub = [UInt8]([0x04]) + [UInt8](repeating: 0x55, count: 64)
        if ours, let card = bridge.cardSeen.key { bridge.noteOwnerKey(card: card, pub) }
        bridge.cardSaw(Data([0xB0, 0x43, 0x00, 0x00, 0x41] + pub), Data([0x90, 0x00]))
    }

    /// B3-H7 (external audit 2026-11-23): a claim that gave the card an owner key this phone did not derive for it made the card
    /// somebody else's. It is not noted as set up here, nothing is pegged for it, and it is no longer taken as one being set up.
    func testB3H7_aClaimForAnotherOwnerKeyIsNotNotedOrPegged() throws {
        try withKeychain { _ in
            let bridge = FoxyBridge()
            let card = [UInt8]((try? NUT13.bytes(hex: "03" + String(repeating: "5d", count: 32))) ?? [])
            // this phone derived its own owner key for the card, and the claim gave another
            bridge.noteOwnerKey(card: card, [0x04] + [UInt8](repeating: 0x66, count: 64))
            bridge.cardSessionBegan()
            sawKey(bridge, card)
            sawUnowned(bridge)
            bridge.cardSeen.proved = true
            bridge.cardSeen.heldPegs = [0, 0, 0, 0, 0, 0, 0x4E, 0x20, 0, 0, 0x13, 0x88, 7, 0, 0, 0x03, 0xE8, 1]
            sawOwnerTaken(bridge, ours: false)
            XCTAssertFalse(bridge.cardSeen.unowned, "the card has an owner now, whoever it is")
            XCTAssertNil(bridge.cardSeen.heldPegs)
            bridge.cardSessionEnded()
            XCTAssertFalse(CardsSetUp.has(card), "a card claimed for another key is not noted as set up here")
            XCTAssertFalse(CardPegs.kept().contains { $0.card == card }, "and nothing is pegged for it")
            // a claim with no owner key derived for the card at all: the same
            let none = [UInt8]((try? NUT13.bytes(hex: "02" + String(repeating: "5e", count: 32))) ?? [])
            bridge.cardSessionBegan()
            sawKey(bridge, none)
            sawUnowned(bridge)
            sawOwnerTaken(bridge, ours: false)
            bridge.cardSessionEnded()
            XCTAssertFalse(CardsSetUp.has(none))
            // this phone's own key: noted, and its numbers pegged
            bridge.cardSessionBegan()
            sawKey(bridge, card)
            sawUnowned(bridge)
            bridge.cardSeen.proved = true
            bridge.cardSeen.heldPegs = [0, 0, 0, 0, 0, 0, 0x4E, 0x20, 0, 0, 0x13, 0x88, 7, 0, 0, 0x03, 0xE8, 1]
            sawOwnerTaken(bridge)
            bridge.cardSessionEnded()
            XCTAssertTrue(CardsSetUp.has(card))
            XCTAssertEqual(CardPegs.kept().first { $0.card == card }?.rate, 1_000)
            _ = CardPegs.drop(card: card)
            _ = CardsSetUp.drop(card)
        }
    }

    /// "No owner" signs nothing unasked, from any card (1a7de815, b19/cardapp, red team 2026-11-19): a phone restored from the words
    /// has no list of the cards it set up, so a relay of its own card saying it has none was signed any limit. A card of 2.3 takes
    /// its first numbers under its PIN (SET_LIMIT_PIN) before the claim. A card that takes its owner here (SET_OWNER answered 9000)
    /// is still noted as set up, and one that cannot be noted signs nothing.
    func testNoOwnerSignsNothingAndATakenOwnerIsNoted() throws {
        try withKeychain { keychain in
            let bridge = FoxyBridge()
            let wide = limit(0, 0xFFFF_FFFF, 0xFFFF_FFFF)
            // an older card's set-up: no owner, then SET_OWNER, then its first limits with the owner key, in one tap
            bridge.cardSessionBegan()
            sawKey(bridge)
            sawUnowned(bridge)
            sawOwnerTaken(bridge)
            sawKey(bridge)
            XCTAssertFalse(bridge.cardOwnerAllows(limit(0, 500, 100)), "a set-up's limits are not signed on the card's word that it has no owner")
            bridge.cardSessionEnded()
            XCTAssertTrue(CardsSetUp.has(key))
            // later, something gives that card's key and says it has no owner
            bridge.cardSessionBegan()
            sawKey(bridge)
            sawUnowned(bridge)
            XCTAssertFalse(bridge.cardOwnerAllows(wide), "a card that took an owner here is not set up again under its key")
            bridge.cardSessionEnded()
            // a card never seen here, saying it has no owner, before SET_OWNER: nothing signed, so nothing noted
            let other = [UInt8]((try? NUT13.bytes(hex: "03" + String(repeating: "11", count: 32))) ?? [])
            let first = CardOwner.SignRequest(key: other, label: .setLimit, nonce: [UInt8](repeating: 7, count: 16), value: [0, 0, 1, 0])
            bridge.cardSessionBegan()
            sawKey(bridge, other)
            sawUnowned(bridge)
            XCTAssertFalse(bridge.cardOwnerAllows(first), "a card never seen here, saying it has no owner")
            XCTAssertFalse(bridge.cardOwnerAllows(first), "nor again in the same tap")
            bridge.cardSessionEnded()
            XCTAssertFalse(CardsSetUp.has(other), "a card no owner took here is not noted as set up")
            bridge.cardSessionBegan()
            sawKey(bridge, other)
            sawUnowned(bridge)
            XCTAssertFalse(bridge.cardOwnerAllows(first), "and not in a later tap")
            bridge.cardSessionEnded()
            // a newer card takes its owner with no limit signed at all (SET_OWNER answered 9000): kept from that answer alone
            let fourth = [UInt8]((try? NUT13.bytes(hex: "03" + String(repeating: "44", count: 32))) ?? [])
            bridge.cardSessionBegan()
            sawKey(bridge, fourth)
            sawUnowned(bridge)
            sawOwnerTaken(bridge)
            bridge.cardSessionEnded()
            XCTAssertTrue(CardsSetUp.has(fourth))
            bridge.cardSessionBegan()
            sawKey(bridge, fourth)
            sawUnowned(bridge)
            XCTAssertFalse(bridge.cardOwnerAllows(CardOwner.SignRequest(key: fourth, label: .setLimit, nonce: [UInt8](repeating: 7, count: 16),
                                                                        value: [0, 0, 1, 0])), "a card that took its owner here, saying it has none")
            bridge.cardSessionEnded()
            // a set-up whose card cannot be noted on the phone signs nothing unasked
            let third = [UInt8]((try? NUT13.bytes(hex: "02" + String(repeating: "33", count: 32))) ?? [])
            keychain.stuck = [CardsSetUp.key]
            bridge.cardSessionBegan()
            sawKey(bridge, third)
            sawUnowned(bridge)
            XCTAssertFalse(bridge.cardOwnerAllows(CardOwner.SignRequest(key: third, label: .setLimit, nonce: [UInt8](repeating: 7, count: 16),
                                                                        value: [0, 0, 1, 0])))
            bridge.cardSessionEnded()
        }
    }

    /// Every card question takes no tap on its yes for a moment after it is up, and is not asked for a while after any card
    /// question was answered no: a limit, a lift alone, and those that ask Face ID or the passcode after the yes (a PIN, a new
    /// owner, a record, a reset) alike.
    func testEveryCardQuestionWaitsAndIsNotRepeatedAfterANo() throws {
        let bridge = FoxyBridge()
        FoxyBridge.cardOwnerPause = RetryPause(span: 10)
        defer { FoxyBridge.cardOwnerPause = RetryPause(span: 10) }
        func q(_ body: [String: Any]) throws -> CardOwner.Question {
            try XCTUnwrap(CardOwner.question(for: try XCTUnwrap(CardOwner.approval(body, at: 0))))
        }
        let limitQ = try q(["label": "set-limit", "figures": ["tap"], "numbers": ["tap": 500], "unit": "usd"]), liftQ = try q(["label": "set-limit", "lift": true])
        let pinQ = try q(["label": "change-pin", "value": "31323334"])
        let ownerQ = try q(["label": "set-owner", "value": "046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c2964fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5"])
        let recordQ = try q(["label": "set-card", "mint": "https://mint.example.com"]), resetQ = try q(["label": "reset", "value": ""])
        let letGoQ = try q(["label": "reset", "value": "03"])
        let asked = [limitQ, liftQ, pinQ, ownerQ, recordQ, resetQ, letGoQ]
        for question in asked { XCTAssertEqual(FoxyBridge.cardOwnerArmAfter(question), FoxyBridge.cardOwnerArm, question.title) }
        XCTAssertGreaterThanOrEqual(FoxyBridge.cardOwnerArm, 0.5)
        let now = Date()
        XCTAssertNil(bridge.cardOwnerRefusal(limitQ, at: now))
        // a no: from here a question in the alert alone waits ten seconds
        let answered = expectation(description: "the no is in")
        bridge.handleCardOwnerApprove(id: "1", body: ["label": "set-limit", "figures": ["tap"], "numbers": ["tap": 500], "unit": "usd"])
        DispatchQueue.main.async { DispatchQueue.main.async { answered.fulfill() } }
        wait(for: [answered], timeout: 2)
        let after = Date()
        XCTAssertEqual(bridge.cardOwnerRefusal(limitQ, at: after), FoxyBridge.cardOwnerPaused, "nobody to answer it is a no")
        for question in asked { XCTAssertEqual(bridge.cardOwnerRefusal(question, at: after), FoxyBridge.cardOwnerPaused, question.title) }
        for question in asked { XCTAssertNil(bridge.cardOwnerRefusal(question, at: after.addingTimeInterval(10.5)), question.title) }
        bridge.cardOwnerAsking = true
        XCTAssertEqual(bridge.cardOwnerRefusal(pinQ, at: after), FoxyBridge.cardOwnerBusy)
        bridge.cardOwnerAsking = false
        // the alert's yes, held back and then let take a tap
        let yes = UIAlertAction(title: "Change", style: .destructive) { _ in }
        PromptQueue.arm(yes, after: 0.2)
        XCTAssertFalse(yes.isEnabled)
        let armed = expectation(description: "armed")
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { armed.fulfill() }
        wait(for: [armed], timeout: 2)
        XCTAssertTrue(yes.isEnabled)
        let atOnce = UIAlertAction(title: "Allow", style: .default) { _ in }
        PromptQueue.arm(atOnce, after: 0)
        XCTAssertTrue(atOnce.isEnabled)
    }

    /// A batch of commands stops when the sheet looks for the card again, or the session ends: the rest are not sent to
    /// whatever card is held next.
    func testABatchStopsWhenTheCardIsLookedForAgain() {
        let bridge = FoxyBridge()
        let link = CardReader()
        bridge.cardLink = link
        bridge.cardSelected = true
        let tap = bridge.cardTap
        XCTAssertTrue(bridge.cardBatchGoesOn(link, tap: tap))
        bridge.cardLookedAgain()
        XCTAssertFalse(bridge.cardBatchGoesOn(link, tap: tap), "looked for again")
        XCTAssertFalse(bridge.cardSelected)
        XCTAssertEqual(bridge.cardSeen, CardOwner.Seen())
        bridge.cardSelected = true
        XCTAssertFalse(bridge.cardBatchGoesOn(link, tap: tap), "a batch begun before it, though the applet is chosen again")
        XCTAssertTrue(bridge.cardBatchGoesOn(link, tap: bridge.cardTap), "a batch begun after it, with the applet chosen again")
        bridge.cardSelected = false
        XCTAssertFalse(bridge.cardBatchGoesOn(link, tap: bridge.cardTap), "the applet not chosen")
        bridge.cardSelected = true
        bridge.cardLink = nil
        XCTAssertFalse(bridge.cardBatchGoesOn(link, tap: bridge.cardTap), "the session over")
    }
}

/// The route, to a page that may have started after it last changed: given on
/// the page's "covered" until the page has taken it, then not again until the
/// next page. A page with no wallet yet does not use it up.
final class RouteToPageTests: XCTestCase {

    /// A wallet that writes down every route it is given.
    private static let wallet = "window.told = []; window.FoxyWallet = { _privacy: function (p) { window.told.push(p); }, _scanResult: function () {} };"

    private var window: UIWindow?

    override func tearDown() {
        window?.isHidden = true
        window = nil
        super.tearDown()
    }

    private func page(withWallet: Bool) -> WKWebView {
        let frame = CGRect(x: 0, y: 0, width: 390, height: 844)
        let web = WKWebView(frame: frame)
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        let window = scene.map { UIWindow(windowScene: $0) } ?? UIWindow(frame: frame)
        window.frame = frame
        window.addSubview(web)
        window.isHidden = false
        self.window = window
        web.loadHTMLString("<html><body><div id=\"up\"></div><script>"
                           + (withWallet ? Self.wallet : "") + "</script></body></html>", baseURL: nil)
        let ready = expectation(description: "the page is up")
        func poll() {
            web.evaluateJavaScript("document.readyState === 'complete' && !!document.getElementById('up')") { state, _ in
                if (state as? Bool) == true { ready.fulfill() } else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.05, execute: poll) }
            }
        }
        poll()
        wait(for: [ready], timeout: 10)
        return web
    }

    @discardableResult
    private func run(_ js: String, in web: WKWebView) -> Any? {
        var answer: Any?
        let done = expectation(description: "ran")
        web.evaluateJavaScript(js) { value, _ in answer = value; done.fulfill() }
        wait(for: [done], timeout: 10)
        return answer
    }

    private func told(_ web: WKWebView) -> Int {
        (run("window.told ? window.told.length : -1", in: web) as? Int) ?? -2
    }

    /// The page says "covered", and everything the bridge sends for it has run.
    private func covered(_ bridge: FoxyBridge) {
        guard let handler = FoxyBridge.handlers["covered"] else { return XCTFail("no covered in the table") }
        handler(bridge)("c", [:])
        let settled = expectation(description: "settled")
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { settled.fulfill() }
        wait(for: [settled], timeout: 5)
    }

    func testAPageIsGivenTheRouteOnceAndTheNextPageAgain() {
        let web = page(withWallet: true)
        let bridge = FoxyBridge()
        bridge.webView = web
        covered(bridge)
        XCTAssertEqual(told(web), 1, "the page is given the route on its first covered")
        XCTAssertEqual(run("typeof window.told[0].tor", in: web) as? String, "string", "the whole snapshot, as a push gives it")
        covered(bridge)
        covered(bridge)
        XCTAssertEqual(told(web), 1, "and not again for every screen it draws")
        bridge.pageGone()
        run(Self.wallet, in: web)
        covered(bridge)
        XCTAssertEqual(told(web), 1, "the next page is given it")
        covered(bridge)
        XCTAssertEqual(told(web), 1, "once")
    }

    /// Review 2026-11-20 (c), Android 493f87b: the page going closes a card's box being looked in and the Ecash ID's
    /// inboxes, as Foxy leaving the foreground does. Before, both stayed open for a page that was gone.
    func testThePageGoingClosesACardsBoxAndTheEcashIdInbox() throws {
        let bridge = FoxyBridge()
        func inbox() throws -> NostrInbox {
            let secret = [UInt8](repeating: 0x11, count: 32)
            return try XCTUnwrap(NostrInbox(asks: [.init(secrets: [secret], since: Int(Date().timeIntervalSince1970) - 3600)],
                                            label: "test", onPayment: { _ in }))
        }
        var mail: [String] = [], id: [Int] = [], copies: [Int] = []
        bridge.cardMailInbox = try inbox()
        bridge.cardMailAnswer = { mail.append($0) }
        bridge.cashuIdInbox = try inbox()
        bridge.cashuIdAnswer = { id.append($0) }
        bridge.cashuIdCopies = try inbox()
        bridge.cashuIdCopiesAnswer = { copies.append($0) }
        bridge.pageGone()
        XCTAssertNil(bridge.cardMailInbox, "the card's box is closed with the page")
        XCTAssertNil(bridge.cashuIdInbox, "and the Ecash ID's inbox")
        XCTAssertNil(bridge.cashuIdCopies, "and its copies' inbox")
        XCTAssertEqual(mail, ["0"])
        XCTAssertEqual(id, [0])
        XCTAssertEqual(copies, [0])
    }

    func testAPageWithNoWalletYetIsGivenItOnceItHasOne() {
        let web = page(withWallet: false)
        let bridge = FoxyBridge()
        bridge.webView = web
        covered(bridge)
        XCTAssertEqual(told(web), -1, "nothing there to take it")
        run(Self.wallet, in: web)
        covered(bridge)
        XCTAssertEqual(told(web), 1, "a covered after the wallet is there gives it")
        covered(bridge)
        XCTAssertEqual(told(web), 1, "and only that once")
    }
}
