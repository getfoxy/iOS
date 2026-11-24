import XCTest

/// The bridge's half of the paste control and NAME CARD's field (external audit of build 3, 2026-11-23, validation
/// NATIVE-SEED.md): which ask's answer may close the field, when Foxy may lay either, and a page gone. FoxyBridge needs the app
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
              let refuse = start.range(of: "func refuse(_ why: String) {"),
              let ask = start.range(of: "webView.evaluateJavaScript(NameFieldRules.script(") else {
            return XCTFail(String(start.prefix(1600)))
        }
        XCTAssertLessThan(next.lowerBound, refuse.lowerBound, "the turn is taken before any refusal")
        XCTAssertLessThan(refuse.lowerBound, ask.lowerBound)
        let refusal = body(start, "        func refuse(_ why: String) {", indent: "        ")
        XCTAssertTrue(refusal.contains("if nameTurn == turn { closeNameField(tellPage: false) }"), refusal)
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

    /// The paste control too: not placed while Foxy is not in front, checked before the page is asked.
    func testThePasteControlIsPlacedOnlyWithFoxyInFront() throws {
        let start = body(try source("Foxy/Bridge/FoxyBridge.swift"), "    private func startPasteControl(id: String, body: [String: Any]) {")
        guard let active = start.range(of: "guard UIApplication.shared.applicationState == .active else {"),
              let check = start.range(of: "PasteAffordance.check(") else { return XCTFail(String(start.prefix(1200))) }
        XCTAssertLessThan(active.lowerBound, check.lowerBound)
    }

    /// A page gone (reloaded, its process ended) moves the paste control's turn on, as the background does: a check of the old
    /// page's that answers after it places nothing at the old rectangle over the new page.
    func testAPageGoneMakesALateChecksAnswerPlaceNothing() throws {
        let src = try source("Foxy/Bridge/FoxyBridge.swift")
        let gone = body(src, "    func pageGone() {")
        XCTAssertTrue(gone.contains("pasteGen += 1"), String(gone.prefix(1200)))
        XCTAssertTrue(gone.contains("pasteHost?.removeFromSuperview()"))
        // and the check's answer is held to the turn it was asked in
        let start = body(src, "    private func startPasteControl(id: String, body: [String: Any]) {")
        XCTAssertTrue(start.contains("let gen = pasteGen\n        PasteAffordance.check(") && start.contains("guard gen == self.pasteGen else {"))
    }
}
