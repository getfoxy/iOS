import XCTest

/// The bridge's half of NAME CARD's field (external audit of build 3, 2026-11-23, validation NATIVE-SEED.md): which ask's
/// answer may close the field, when Foxy may lay it, and a page gone; and that the paste control is gone (the keeper,
/// 2026-11-24: every PASTE is the `clipboard` read, behind iOS's Allow Paste). FoxyBridge needs the app
/// (a web view, UIApplication), so these are read from the source, as RedTeamPostfixSourceTests reads it.
final class PasteNameBridgeSourceTests: XCTestCase {
    private func source(_ path: String) throws -> String {
        try String(contentsOf: repoRoot().appendingPathComponent(path), encoding: .utf8)
    }

    /// The function that begins with `signature`, to its closing brace at the same indent.
    private func body(_ src: String, _ signature: String, indent: String = "    ") -> String {
        guard let start = src.range(of: signature) else { return "" }
        let rest = src[start.lowerBound...]
        guard let end = rest.range(of: "\n" + indent + "}\n") else { return String(rest) }
        return String(rest[..<end.upperBound])
    }

    /// Each ask for the field is its own turn, taken before anything can refuse it, and a refusal closes the field only while
    /// its ask is the latest: an older ask's refusal coming back after a newer one was laid no longer takes the live field away.
    func testEachNameFieldAskIsItsOwnTurnAndAStaleRefusalClosesNothing() throws {
        let start = body(try source("Foxy/Bridge/FoxyBridge.swift"), "    private func startNameField(id: String, body: [String: Any]) {")
        guard let next = start.range(of: "nameTurn.next()\n        let turn = nameTurn\n"),
              let refuse = start.range(of: "func refuse(_ why: String, untilInFront: Bool = false) {"),
              let ask = start.range(of: "webView.evaluateJavaScript(NameFieldRules.script(") else {
            return XCTFail(String(start.prefix(1600)))
        }
        XCTAssertLessThan(next.lowerBound, refuse.lowerBound, "the turn is taken before any refusal")
        XCTAssertLessThan(refuse.lowerBound, ask.lowerBound)
        let refusal = body(start, "        func refuse(_ why: String, untilInFront: Bool = false) {", indent: "        ")
        XCTAssertTrue(refusal.contains("if nameTurn == turn {\n                closeNameField(tellPage: false)"), refusal)
        XCTAssertFalse(refusal.contains("\n            closeNameField(tellPage: false)\n"), "never closed unconditionally")
        XCTAssertEqual(start.components(separatedBy: "let turn = nameTurn").count, 2, "one turn per ask")
    }

    /// Laid only with Foxy in front: `.inactive` (Control Center, an iOS sheet, Face ID) is refused as `.background` was, before
    /// the page is asked and again as its answer comes back.
    func testTheNameFieldIsLaidOnlyWithFoxyInFront() throws {
        let start = body(try source("Foxy/Bridge/FoxyBridge.swift"), "    private func startNameField(id: String, body: [String: Any]) {")
        XCTAssertFalse(start.contains("applicationState != .background"), "inactive is not enough")
        XCTAssertEqual(start.components(separatedBy: "guard UIApplication.shared.applicationState == .active else { refuse(").count, 3,
                       "checked before asking and on the answer")
    }

    /// The paste control is gone: no action lays it, nothing in the bridge holds one, and PASTE reads through `clipboard`,
    /// which answers a seed phrase as nothing.
    func testThePasteControlIsGoneAndPasteIsTheClipboardRead() throws {
        let src = try source("Foxy/Bridge/FoxyBridge.swift")
        for gone in ["\"pasteStart\"", "\"pasteStop\"", "PasteHost", "PasteAffordance", "pasteGen", "pasteAgain", "_pasted("] {
            XCTAssertFalse(src.contains(gone), gone)
        }
        XCTAssertFalse(FileManager.default.fileExists(atPath: repoRoot().appendingPathComponent("Foxy/Bridge/PasteHost.swift").path))
        let read = body(src, "    private func readClipboard(id: String) {")
        XCTAssertTrue(read.contains("let text = SeedPasteboard.forPage(UIPasteboard.general.string ?? \"\", from: \"clipboard\")"), read)
        XCTAssertTrue(read.contains("resolve(id: id, text: text, error: nil)"))
    }

    /// REVIEW-b4-paste F3: a NAME CARD field refused because Foxy was not in front is asked for again once it is (FrontAgain),
    /// and the page is asked, so it measures afresh; a stop or the page gone lets the hold go.
    func testARefusalForNotBeingInFrontIsAskedAgainOnceFoxyIs() throws {
        let src = try source("Foxy/Bridge/FoxyBridge.swift")
        XCTAssertTrue(src.contains("private lazy var nameAgain = FrontAgain(name: UIApplication.didBecomeActiveNotification)"))
        XCTAssertTrue(src.contains("window.FoxyWallet._nameAgain && window.FoxyWallet._nameAgain()"))
        let name = body(src, "    private func startNameField(id: String, body: [String: Any]) {")
        XCTAssertTrue(name.contains("if untilInFront { nameAgain.hold() }"))
        XCTAssertEqual(name.components(separatedBy: "refuse(\"Foxy is not in front.\", untilInFront: true)").count, 3)
        XCTAssertTrue(body(src, "    private func handleNameFieldStop(id: String, body: [String: Any]) {").contains("nameAgain.drop()"))
        let gone = body(src, "    func pageGone() {")
        XCTAssertTrue(gone.contains("nameAgain.drop()"))
    }

    /// The keeper's phone, 2026-11-26: a PASTE asked a moment before Foxy is active again waits for it (ClipboardAsk.onAsk,
    /// FrontAgain on didBecomeActive), runs the whole guard again in front (ClipboardAsk.onFront) before the read, and is
    /// answered empty if its time runs out, Foxy goes to the background or the page goes. The lock's Face ID is counted.
    func testAClipboardAskNotYetInFrontWaitsAndIsAskedAgainInFront() throws {
        let src = try source("Foxy/Bridge/FoxyBridge.swift")
        let ask = body(src, "    private func handleClipboard(id: String, body: [String: Any]) {")
        XCTAssertTrue(ask.contains("switch ClipboardAsk.onAsk("), ask)
        XCTAssertTrue(ask.contains("case .wait:\n            holdClipboard(id: id)"), ask)
        XCTAssertTrue(src.contains("private lazy var clipboardFront = FrontAgain(name: UIApplication.didBecomeActiveNotification)"))
        let hold = body(src, "    private func holdClipboard(id: String) {")
        XCTAssertTrue(hold.contains("clipboardFront.hold()") && hold.contains("asyncAfter(deadline: .now() + ClipboardAsk.frontWait)"), hold)
        XCTAssertTrue(hold.contains("self.clipboardWaiting?.turn == turn"), "a later hold is not ended by an earlier time-out")
        let inFront = body(src, "    private func clipboardInFront() {")
        guard let check = inFront.range(of: "ClipboardAsk.onFront("), let read = inFront.range(of: "readClipboard(id: held.id)") else {
            return XCTFail(inFront)
        }
        XCTAssertLessThan(check.lowerBound, read.lowerBound, "the guard again before the read")
        XCTAssertTrue(inFront.contains("ClipboardAsk.refusal(active: true"), inFront)
        XCTAssertTrue(body(src, "    func pageGone() {").contains("endClipboardWait(\"the page went\")"))
        let away = body(src, "    func closeForBackground() {")
        XCTAssertTrue(away.contains("endClipboardWait(\"Foxy went to the background\")") && away.contains("clipboardAway = true"), away)
        XCTAssertTrue(src.contains("private var clipboardAway = true\n"), "nothing held before Foxy's first time in front")
        let face = body(src, "    private func handleBiometric(id: String, body: [String: Any]) {")
        // the record of the prompts moved into FaceLockSeen (PagePasteGuard.swift) for the review's L2: a "no" is forgotten
        // at a trip to the background
        XCTAssertTrue(face.contains("face.began()") && face.contains("self.face.answered(ok, at: Date())"), face)
        XCTAssertTrue(away.contains("face.wentToBackground()"), away)
        let rc = body(src, "    private func readClipboard(id: String) {")
        XCTAssertTrue(rc.contains("print(\"[foxy] clipboard: nothing to read\")") && rc.contains("print(\"[foxy] clipboard: a read was made\")"), rc)
    }
}
