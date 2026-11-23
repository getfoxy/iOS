import XCTest

/// Build 3's fixes from the red team of 2026-11-23 (REPORT-POSTFIX) that live in native code needing a phone, Bluetooth, the
/// camera or Tor to run (TapLink, the bridge, the web view, the scanners, TorService). Read from the sources, as
/// RedTeamLowsSourceTests reads them; what each does is said in the comment beside it in the source.
final class RedTeamPostfixSourceTests: XCTestCase {
    private func source(_ path: String) throws -> String {
        try String(contentsOf: repoRoot().appendingPathComponent(path), encoding: .utf8)
    }

    /// The function or block that begins with `signature`, to its closing brace at the same indent.
    private func body(_ src: String, _ signature: String, indent: String = "    ") -> String {
        guard let start = src.range(of: signature) else { return "" }
        let rest = src[start.lowerBound...]
        guard let end = rest.range(of: "\n" + indent + "}\n") else { return String(rest) }
        return String(rest[..<end.upperBound])
    }

    // MARK: TapLink (TAP.md)

    /// P2 `personWait`: a person asked on the other phone who never answers ends the send as lost and lets the link go;
    /// `retry`, a no-op while linked, is only for a link not made yet.
    func testAPersonNeverAnsweringEndsTheSendAndLetsTheLinkGo() throws {
        let src = try source("Foxy/Bluetooth/TapLink.swift")
        XCTAssertTrue(src.contains("withTimeInterval: Self.personWait,") && src.contains("self?.personNeverCame()"))
        XCTAssertFalse(src.contains("self?.retry(\"they never came back from asking a person\")"))
        let gaveUp = body(src, "    private func personNeverCame() {")
        XCTAssertTrue(gaveUp.contains("guard linked else { retry("), gaveUp)
        XCTAssertTrue(gaveUp.contains("if sendDone != nil { finishSend(.lost("))
        XCTAssertTrue(gaveUp.contains("manager?.cancelPeripheralConnection(t)"))
    }

    /// `sealResult`'s stale path touches the clock and the answer only when the clock is that stale session's own.
    func testAStaleAnswerLeavesTheCurrentSessionsClockAlone() throws {
        let src = try source("Foxy/Bluetooth/TapLink.swift")
        let seal = body(src, "    private func sealResult(_ code: Int, _ why: String, heard: ObjectIdentifier? = nil, from: UUID? = nil) {")
        guard let stale = seal.range(of: "if let heard, !TapPlace.answerGoesTo("),
              let clock = seal.range(of: "resultTimer?.invalidate(); resultTimer = nil\n        guard let made = session") else {
            return XCTFail("sealResult's order: \(seal.prefix(400))")
        }
        XCTAssertLessThan(stale.lowerBound, clock.lowerBound, "the stale check comes before the clock is stopped")
        let path = String(seal[stale.lowerBound..<clock.lowerBound])
        XCTAssertTrue(path.contains("if clockFor == heard {"), path)
        XCTAssertTrue(src.contains("clockFor = heard\n                    resultTimer = Timer.scheduledTimer(withTimeInterval: Self.resultWait,"))
    }

    /// `sendAsking`'s clock answers to its own session and payer, as the payment's does.
    func testTheAskingClockAnswersItsOwnSession() throws {
        let src = try source("Foxy/Bluetooth/TapLink.swift")
        let asking = body(src, "    func sendAsking() -> Bool {")
        XCTAssertTrue(asking.contains("let heard = ObjectIdentifier(made), heardFrom = talkingTo"))
        XCTAssertTrue(asking.contains("self?.sealResult(504, \"They did not answer in time.\", heard: heard, from: heardFrom)"))
    }

    /// P2 `stop(whenIdle:)`: a stop while a person is asked (M9 sent) waits the asking clock, not the payment's 27 s.
    func testAStopWaitsTheAskingClockOnceAPersonIsAsked() throws {
        let src = try source("Foxy/Bluetooth/TapLink.swift")
        let stop = body(src, "    func stop(whenIdle: (() -> Void)? = nil) -> Bool {")
        XCTAssertTrue(stop.contains(".now() + (askingSent ? Self.askingWait : Self.resultWait) + 2"), stop)
        XCTAssertTrue(body(src, "    func sendAsking() -> Bool {").contains("askingSent = true"))
    }
}
