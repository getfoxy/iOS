import XCTest
#if canImport(FoxyCardTap)
@testable import FoxyCardTap
#else
@testable import Foxy
#endif

/// The card link's rules with no NFC in them (CardLinkRules.swift), and the link and bridge held to them by their source
/// (build 4: FOXY-HIGH-22, REL-CONN-42, PERF-CARD-08). The reader itself needs a phone: DEVICE-TESTS.md, "A card pulled away
/// mid-command".
final class CardLinkRulesTests: XCTestCase {

    private func file(_ path: String) throws -> String {
        try String(contentsOf: repoRoot().appendingPathComponent(path), encoding: .utf8)
    }

    private func part(_ s: String, from: String, to: String) throws -> String {
        let after = try XCTUnwrap(s.components(separatedBy: from).dropFirst().first, "no \(from)")
        return try XCTUnwrap(after.components(separatedBy: to).first)
    }

    // MARK: FOXY-HIGH-22: a connect becomes the card only for its own look

    /// A connect that finishes after the card was looked for again is not the card: card B under what was known of card A.
    func testAConnectForAnEarlierLookIsNotTheCard() {
        let look = CardLook()
        let a = look.mayConnect(holding: false)
        XCTAssertNotNil(a)
        look.next()                                   // `again`
        let b = look.mayConnect(holding: false)
        XCTAssertNotNil(b, "a new look may connect")
        XCTAssertFalse(look.connected(a!, holding: false), "the earlier look's connect became the card")
        XCTAssertTrue(look.connected(b!, holding: false))
    }

    /// One connect at a time, and none over a card already held.
    func testOneConnectAtATimeAndNoneOverACardHeld() {
        let look = CardLook()
        XCTAssertNil(look.mayConnect(holding: true), "a second tag connected over the card held")
        let a = look.mayConnect(holding: false)
        XCTAssertNotNil(a)
        XCTAssertNil(look.mayConnect(holding: false), "two connects out at once")
        XCTAssertFalse(look.connected(a!, holding: true), "a connect became the card over one already held")
        XCTAssertNotNil(look.mayConnect(holding: false), "a finished connect still held the way")
    }

    // MARK: REL-CONN-42: one answer, said once

    func testAnAnswerIsSaidOnceWhoeverSaysItFirst() {
        var heard = [Int]()
        let once = CardOnce<Int> { heard.append($0) }
        XCTAssertFalse(once.settled)
        XCTAssertTrue(once.settle(1))
        XCTAssertFalse(once.settle(2), "the watchdog's answer went after the card's")
        XCTAssertTrue(once.settled)
        XCTAssertEqual(heard, [1])
        XCTAssertEqual(CardLinkRules.commandWait, 10, "as long as Android's TRANSCEIVE_MS")
    }

    /// The link: Foxy put away ends the session whatever it was doing, a card held or not, and the bridge is told it has
    /// gone; every command out is answered lost; a wait a later look takes the place of is answered, and does not end the
    /// session in the bridge.
    func testTheLinkEndsWhateverItWasDoingWhenFoxyIsPutAway() throws {
        let s = try file("Foxy/Flashcard/CardLink.swift")
        let away = try part(s, from: "@objc private func wentAway() {", to: "func tagReaderSessionDidBecomeActive")
        XCTAssertFalse(away.contains("card == nil, found != nil"), "a sheet with a card held is left up when Foxy is put away")
        XCTAssertTrue(away.contains("end(error:") && away.contains("gone?()"))
        let end = try part(s, from: "func end(error: String?, text: String?, reason: CardLinkError) {", to: "@objc private func wentAway()")
        XCTAssertTrue(end.contains("settlePending()") && end.contains("look.next()"))
        let again = try part(s, from: "    func again(text: String, found: @escaping (CardLinkError?) -> Void) {", to: "restartPolling()")
        XCTAssertTrue(again.contains("older(.superseded)"), "an older wait is left for ever")
        XCTAssertTrue(again.contains("look.next()"))
        let transmit = try part(s, from: "private func transmit(_ apdu: Data, to card: NFCISO7816Tag", to: "func sendBatch(")
        XCTAssertTrue(transmit.contains("CardLinkRules.commandWait") && transmit.contains("CardOnce"), "a command is waited on for ever")
        let detect = try part(s, from: "private func detected(_ session: NFCTagReaderSession, _ tags: [NFCTag]) {", to: "#endif")
        XCTAssertTrue(detect.contains("look.mayConnect(holding: card != nil)") && detect.contains("look.connected(token, holding: self.card != nil)"))
        let bridge = try file("Foxy/Bridge/FoxyBridge+Flashcard.swift")
        XCTAssertEqual(bridge.components(separatedBy: "if why == .superseded { self.resolve(id: id, text: nil, error: why.words); return }").count - 1, 2,
                       "a superseded wait ends the session the new look is using")
    }

    /// The bridge takes the card as not chosen while a choosing is out, and when any command's answer is lost (AND-H11).
    func testTheBridgeTakesTheCardAsNotChosenOnALostAnswer() throws {
        let s = try file("Foxy/Bridge/FoxyBridge+Flashcard.swift")
        let send = try part(s, from: "func handleCardSend(id: String, body: [String: Any]) {", to: "func handleCardAuthNonce")
        XCTAssertTrue(send.contains("if choosing { self.cardSelected = false }"))
        XCTAssertTrue(send.contains("if current { self.cardSelected = false }"))
    }

    // MARK: PERF-CARD-08: a batch

    private let load = "b0" + "30" + "0101" + "b2" + String(repeating: "ab", count: 178) + "02"

    /// The reads, a payment's outputs and change, change put on, a load and a keyset's keys (P1 1 and 3) go many at a time;
    /// nothing else does.
    func testABatchCarriesExactlyTheListedCommands() {
        func cmd(_ ins: UInt8, _ p1: UInt8 = 0) -> String { CardGate.hex(Data([0xB0, ins, p1, 0x00, 0x01, 0xAA])) }
        let yes: [UInt8] = [0x01, 0x10, 0x16, 0x17, 0x19, 0x1A, 0x23, 0x26, 0x27, 0x30]
        for ins in yes { XCTAssertNotNil(CardGate.batch([cmd(ins)], selected: true), String(format: "%02X is batched", ins)) }
        XCTAssertNotNil(CardGate.batch([cmd(0x38, 1)], selected: true))
        XCTAssertNotNil(CardGate.batch([cmd(0x38, 3), cmd(0x27)], selected: true), "an opening's key and its piece together")
        for p1: UInt8 in [0, 2, 4] { XCTAssertNil(CardGate.batch([cmd(0x38, p1)], selected: true)) }
        for ins in CardGate.instructions.subtracting(yes + [0x38]) {
            XCTAssertNil(CardGate.batch([cmd(ins)], selected: true), String(format: "%02X goes alone", ins))
        }
        XCTAssertNil(CardGate.batch(["00a40400" + "0b" + "f043415348554341524401" + "00"], selected: true), "the choosing")
        XCTAssertNil(CardGate.batch([cmd(0x01)], selected: false), "before the applet is chosen")
    }

    /// Reads go thirty-two at a time; any batch with something else in it sixteen.
    func testReadsGoThirtyTwoAtATimeAndAnythingElseSixteen() {
        let dleq = CardGate.hex(Data([0xB0, 0x1A, 0x00, 0x00, 0x01, 0x05]))
        XCTAssertEqual(CardGate.batch(Array(repeating: dleq, count: 32), selected: true)?.count, 32)
        XCTAssertNil(CardGate.batch(Array(repeating: dleq, count: 33), selected: true))
        XCTAssertNil(CardGate.batch(Array(repeating: dleq, count: 16) + [load], selected: true))
        XCTAssertEqual(CardGate.batch(Array(repeating: dleq, count: 15) + [load], selected: true)?.count, 16)
        XCTAssertNil(CardGate.batch(Array(repeating: load, count: 17), selected: true))
    }

    private func answer(_ sw: [UInt8]) -> Data { Data([0x01] + sw) }

    /// Each command is asked of the gate just before it goes, in order; the batch stops at the first answer that is not
    /// 9000, which is its last.
    func testABatchStopsAtTheFirstAnswerThatIsNot9000() {
        let apdus = (0..<4).map { Data([0xB0, 0x30, UInt8($0), 0x00]) }
        var sent = [Data](), asked = [Data]()
        var result: ([Data], Bool)?
        CardLinkRules.runBatch(apdus, allows: { asked.append($0); return true }, still: { true }, transmit: { apdu, done in
            sent.append(apdu)
            done(self.answer(apdu[2] == 1 ? [0x6A, 0x80] : [0x90, 0x00]))
        }, done: { result = ($0, $1) })
        XCTAssertEqual(sent, Array(apdus.prefix(2)))
        XCTAssertEqual(asked, Array(apdus.prefix(2)), "the gate was not asked of each in order, just before it went")
        XCTAssertEqual(result?.0.count, 2)
        XCTAssertEqual(result?.1, false)
    }

    /// A card that leaves ends the batch as lost; a look that changes sends nothing more; a command the gate refuses is not sent.
    func testABatchStopsWhenTheCardLeavesOrIsLookedForAgain() {
        let apdus = (0..<4).map { Data([0xB0, 0x30, UInt8($0), 0x00]) }
        var result: ([Data], Bool)?
        CardLinkRules.runBatch(apdus, allows: { _ in true }, still: { true }, transmit: { apdu, done in
            done(apdu[2] == 2 ? nil : self.answer([0x90, 0x00]))
        }, done: { result = ($0, $1) })
        XCTAssertEqual(result?.0.count, 2)
        XCTAssertEqual(result?.1, true)

        let look = CardLook()
        let token = look.now
        var sent = 0
        CardLinkRules.runBatch(apdus, allows: { _ in true }, still: { look.still(token) }, transmit: { _, done in
            sent += 1
            if sent == 2 { look.next() }
            done(self.answer([0x90, 0x00]))
        }, done: { result = ($0, $1) })
        XCTAssertEqual(sent, 2, "a command went after the card was looked for again")
        XCTAssertEqual(result?.1, true)

        sent = 0
        CardLinkRules.runBatch(apdus, allows: { $0[2] != 1 }, still: { true }, transmit: { _, done in
            sent += 1
            done(self.answer([0x90, 0x00]))
        }, done: { result = ($0, $1) })
        XCTAssertEqual(sent, 1, "a command the gate refused went")
    }

    /// Review of b4/radio M2: nothing goes beside a batch. What comes while one is out waits, and runs in order once it is
    /// answered, as Android's one card thread runs it; a SELECT sent mid-batch reached the card in the middle of it.
    func testNothingGoesBesideABatch() {
        let turn = CardBatchTurn()
        var ran = [String]()
        turn.whenIdle { ran.append("before") }
        XCTAssertEqual(ran, ["before"], "nothing out: it runs at once")
        turn.begin()
        turn.whenIdle { ran.append("select") }
        turn.whenIdle { ran.append("verify") }
        XCTAssertEqual(ran, ["before"], "a command went beside the batch")
        turn.end()
        XCTAssertEqual(ran, ["before", "select", "verify"], "what waited did not run in order once the batch was answered")
        // one that sends a batch of its own holds the rest behind it
        turn.begin()
        turn.whenIdle { ran.append("many"); turn.begin() }
        turn.whenIdle { ran.append("after") }
        turn.end()
        XCTAssertEqual(ran.suffix(1), ["many"])
        turn.end()
        XCTAssertEqual(ran.suffix(2), ["many", "after"])
    }

    func testTheBridgeWaitsForABatchBeforeAnythingElse() throws {
        let s = try file("Foxy/Bridge/FoxyBridge+Flashcard.swift")
        for sig in ["func handleCardSend(id: String, body: [String: Any]) {", "func handleCardSendMany(id: String, body: [String: Any]) {"] {
            let b = try part(s, from: sig, to: "    func handle")
            XCTAssertTrue(b.contains("held.whenIdle {") && b.contains("link === held"), "\(sig) goes beside a batch")
        }
        let link = try file("Foxy/Flashcard/CardLink.swift")
        XCTAssertEqual(link.components(separatedBy: "turn.begin()").count - 1, 2, "a link's batch is not marked out")
        XCTAssertEqual(link.components(separatedBy: "done(answers, lost); turn.end()").count - 1, 2, "a batch's end runs nothing that waited")
    }

    /// The bridge sends a batch through the link's own run, and reads every answer in order before the page hears any.
    func testTheBridgeSendsTheBatchInOneRunAndReadsTheAnswersInOrder() throws {
        let s = try file("Foxy/Bridge/FoxyBridge+Flashcard.swift")
        let many = try part(s, from: "func handleCardSendMany(id: String, body: [String: Any]) {", to: "func handleCardAgain")
        XCTAssertTrue(many.contains("link.sendBatch(apdus, selected: self.cardSelected)"))
        XCTAssertTrue(many.contains("zip(apdus, answers).forEach { self.cardSaw($0, $1) }"))
        XCTAssertFalse(many.contains("link.send(apdus[i])"), "a trip to the main queue for every command")
        let link = try file("Foxy/Flashcard/CardLink.swift")
        XCTAssertTrue(link.contains("delegate: self, queue: Self.queue"), "the reader answers on the main queue")
    }
}

// MARK: a sheet opened once the last has gone (SheetOpening; phone logs 2026-11-26, the refused change sheet)

extension CardLinkRulesTests {

    private final class Session {}

    /// The first sheet, and one long after the last ended, begin at once: not a millisecond of wait.
    func testASheetWithNothingGoingDownBeginsAtOnce() {
        var o = SheetOpening()
        XCTAssertEqual(o.wait(at: 100), .now, "the first sheet waited")
        let a = Session()
        o.closed(ObjectIdentifier(a), at: 100)
        XCTAssertTrue(o.gone(ObjectIdentifier(a), at: 102.66))
        XCTAssertEqual(o.wait(at: 103.2), .now, "settled already")
        XCTAssertEqual(o.wait(at: 200), .now, "long after the last ended")
    }

    /// Payment 1: the change sheet asked for 2.3 s after the pay sheet closed, its end 0.32 s later. It waits for that end
    /// and `settle`, not a fixed retry; an end that never comes is waited on no longer than the cap from the close.
    func testASheetAskedForWhileTheLastGoesDownWaitsForItsEnd() {
        var o = SheetOpening()
        let a = Session()
        o.closed(ObjectIdentifier(a), at: 16.0)
        guard case .untilGone(let left) = o.wait(at: 18.345) else { return XCTFail("begun under the last sheet's end") }
        XCTAssertEqual(left, SheetOpening.cap - 2.345, accuracy: 1e-9)
        XCTAssertTrue(o.gone(ObjectIdentifier(a), at: 18.663), "the end waited on was not taken as it")
        guard case .after(let s) = o.wait(at: 18.663) else { return XCTFail("not settling after the end") }
        XCTAssertEqual(s, SheetOpening.settle, accuracy: 1e-9)
        var never = SheetOpening()
        never.closed(ObjectIdentifier(a), at: 16.0)
        XCTAssertEqual(never.wait(at: 16.0 + SheetOpening.cap), .now, "an end that never came held the sheet past the cap")
        XCTAssertEqual(SheetOpening.cap, 3.0)
        XCTAssertGreaterThan(SheetOpening.cap, 2.70, "the logs' ends come up to 2.70 s after the close")
    }

    /// Payment 3: the end heard 55 ms before the change sheet was asked for, and that sheet was still refused. It waits out
    /// the rest of `settle` (begun 495 and 638 ms after an end, sheets were accepted).
    func testASheetAskedForJustAfterAnEndWaitsOutTheSettle() {
        var o = SheetOpening()
        let a = Session()
        o.closed(ObjectIdentifier(a), at: 33.8)
        o.gone(ObjectIdentifier(a), at: 36.417)
        guard case .after(let s) = o.wait(at: 36.472) else { return XCTFail("begun 55 ms after an end") }
        XCTAssertEqual(s, 0.445, accuracy: 1e-9)
        XCTAssertGreaterThanOrEqual(SheetOpening.settle, 0.495, "shorter than any settle the logs show accepted")
        XCTAssertLessThan(SheetOpening.settle, 0.8, "no sooner than the retry after a refusal")
    }

    /// Another session's end (a refused sheet's own) does not end the wait on the one closing.
    func testAnotherSessionsEndIsNotTheOneWaitedOn() {
        var o = SheetOpening()
        let a = Session(), b = Session()
        o.closed(ObjectIdentifier(a), at: 10)
        XCTAssertFalse(o.gone(ObjectIdentifier(b), at: 10.1))
        guard case .untilGone(let left) = o.wait(at: 10.2) else { return XCTFail("another session's end let the sheet go") }
        XCTAssertEqual(left, SheetOpening.cap - 0.2, accuracy: 1e-9)
    }

    /// The link: `begin` opens through the wait, the close is marked before `invalidate`, the end lets the waiting sheet go,
    /// the wait is said in the log, and a refusal is still opened again.
    func testTheLinkOpensASheetOnceTheLastHasGone() throws {
        let s = try file("Foxy/Flashcard/CardLink.swift")
        let begin = try part(s, from: "func begin(text: String, found: @escaping (CardLinkError?) -> Void) {", to: "private func openWhenFree()")
        XCTAssertTrue(begin.contains("openWhenFree()") && !begin.contains("        open()\n"), "a sheet begun under the last one's end")
        let when = try part(s, from: "private func openWhenFree() {", to: "private var opening = \"\"")
        XCTAssertTrue(when.contains("case .now: open()"), "the first sheet goes through a queue")
        XCTAssertTrue(when.contains("[card] sheet: waited "), "the wait is not in the log")
        let end = try part(s, from: "func end(error: String?, text: String?, reason: CardLinkError) {", to: "@objc private func wentAway()")
        let marked = try XCTUnwrap(end.range(of: "Self.opening.closed(ObjectIdentifier(session)"))
        let invalidate = try XCTUnwrap(end.range(of: "session.invalidate("))
        XCTAssertLessThan(marked.lowerBound, invalidate.lowerBound, "the close marked after the session went down")
        let gone = try part(s, from: "private func invalidated(_ session: NFCTagReaderSession, _ error: Error) {", to: "if Self.openLink === self")
        XCTAssertTrue(gone.contains("Self.opening.gone(ObjectIdentifier(session)") && gone.contains("waiting.forEach { $0() }"))
        let retry = try part(s, from: "iOS refused it as it opened; asking again", to: "let ended = self.session == nil")
        XCTAssertTrue(retry.contains("self.open()"), "the retry after a refusal is gone")
    }
}

// MARK: B4-H02: a command that waited for a batch is not sent to a card looked for since

extension CardLinkRulesTests {

    /// Both senders take the tap before `whenIdle` and send only while it is still that tap; the link's `again` answers every
    /// command still out to the last card at once, not at its 10 s wait.
    func testAQueuedCommandIsNotSentToACardLookedForSince() throws {
        let s = try file("Foxy/Bridge/FoxyBridge+Flashcard.swift")
        for sig in ["func handleCardSend(id: String, body: [String: Any]) {", "func handleCardSendMany(id: String, body: [String: Any]) {"] {
            let b = try part(s, from: sig, to: "    func handle")
            let taken = try XCTUnwrap(b.range(of: "let queuedTap = self.cardTap"), "\(sig) reads the tap only once it has waited")
            let idle = try XCTUnwrap(b.range(of: "held.whenIdle {"))
            XCTAssertLessThan(taken.lowerBound, idle.lowerBound, "\(sig) takes the tap after it waited")
            XCTAssertTrue(b.contains("link === held, self.cardTap == queuedTap else {"), "\(sig) sends to a card looked for since")
        }
        let link = try file("Foxy/Flashcard/CardLink.swift")
        let again = try part(link, from: "    func again(text: String, found: @escaping (CardLinkError?) -> Void) {\n        guard let session", to: "restartPolling()")
        let next = try XCTUnwrap(again.range(of: "look.next()"))
        let settled = try XCTUnwrap(again.range(of: "settlePending()"), "a command out to the last card waits its 10 s")
        XCTAssertLessThan(next.lowerBound, settled.lowerBound)
    }
}

// MARK: review of b5/sheet-and-card-lows: the cap, Foxy put away

extension CardLinkRulesTests {

    /// Payment 1's figures: closed at 16.0, the end 2.66 s later (18.66), the cap at 19.0. The open comes the full settle
    /// after the end (19.16), not at the cap 0.34 s after it, where no log shows a sheet accepted.
    func testAnEndHeardOpensTheFullSettleAfterItWhateverTheCap() {
        let closed = 16.0, end = 18.66
        XCTAssertGreaterThan(end + SheetOpening.settle, closed + SheetOpening.cap, "the race this pins is not there")
        XCTAssertEqual(SheetOpening.opensAt(closedAt: closed, goneAt: end), end + SheetOpening.settle, accuracy: 1e-9)
        XCTAssertEqual(SheetOpening.opensAt(closedAt: closed, goneAt: nil), closed + SheetOpening.cap, accuracy: 1e-9)
        var o = SheetOpening()
        let a = Session()
        o.closed(ObjectIdentifier(a), at: closed)
        o.gone(ObjectIdentifier(a), at: end)
        guard case .after(let s) = o.wait(at: closed + SheetOpening.cap) else { return XCTFail("opened at the cap after an end") }
        XCTAssertEqual(s, end + SheetOpening.settle - (closed + SheetOpening.cap), accuracy: 1e-9)
        let s2 = try? file("Foxy/Flashcard/CardLink.swift")
        let when = try? part(s2 ?? "", from: "private func openWhenFree() {", to: "private var opening = \"\"")
        XCTAssertTrue(when?.contains("{ if heard == nil { once.settle(\"its end never came: the cap\") } }") == true,
                      "the cap settles an open whose end was heard")
    }

    /// A sheet closed because Foxy was put away is not waited on: iOS often never says it has gone.
    func testASheetClosedWhenFoxyWasPutAwayIsNotWaitedOn() throws {
        var o = SheetOpening()
        let a = Session()
        o.closed(ObjectIdentifier(a), at: 10, interrupted: true)
        XCTAssertEqual(o.wait(at: 10.1), .now, "the next sheet waits the cap for an end that may never come")
        let s = try file("Foxy/Flashcard/CardLink.swift")
        XCTAssertTrue(s.contains("Self.opening.closed(ObjectIdentifier(session), at: Self.now(), interrupted: reason == .interrupted)"))
    }

    /// A waiting open ends as interrupted when Foxy is put away, as an open sheet does; it is never opened afterwards.
    func testAWaitingOpenEndsWhenFoxyIsPutAway() throws {
        let s = try file("Foxy/Flashcard/CardLink.swift")
        let when = try part(s, from: "private func openWhenFree() {", to: "private var opening = \"\"")
        XCTAssertTrue(when.contains("forName: UIApplication.didEnterBackgroundNotification") && when.contains("once.settle(Self.putAway)"))
        let put = try part(when, from: "guard how != Self.putAway else {", to: "self.open()")
        XCTAssertTrue(put.contains("self.end(error: nil, text: nil, reason: .interrupted)") && put.contains("gone?()") && put.contains("return"))
        XCTAssertTrue(when.contains("if let away { NotificationCenter.default.removeObserver(away) }"))
    }
}
