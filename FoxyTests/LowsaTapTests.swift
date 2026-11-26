import XCTest
#if canImport(FoxyTap)
@testable import FoxyTap
#else
@testable import Foxy
#endif

/// The tap link's rules against the red team's lows of 2026-11-22 (TAP-H4, TAP-M1, TAP-M2, TAP-L2). Runs in
/// tools/nativetests, where Foxy/Bluetooth is its own module, FoxyTap (nothing goes on the air), and in FoxyTests.
final class LowsaTapTests: XCTestCase {

    /// A message that will not read lets go of what it held: the next piece starts a new one. Every piece after a bad
    /// one went into the same bad message, and the link heard nothing more.
    func testABadMessageLetsGoOfItsBytes() {
        var bytes = TapProtocol.Bytes()
        bytes.limit = 64
        XCTAssertEqual(bytes.add(Data([0xff, 0xff])), .bad, "past the limit")
        XCTAssertTrue(bytes.buffer.isEmpty, "a bad message kept its bytes")
        XCTAssertEqual(bytes.add(Data([0x00, 0x02, 0x41, 0x42])), .done(Data([0x41, 0x42])), "the next message did not read")
        XCTAssertEqual(bytes.add(Data([0x00, 0x01, 0x41, 0x42])), .bad, "more than announced")
        XCTAssertTrue(bytes.buffer.isEmpty)
        XCTAssertEqual(bytes.add(Data([0x00, 0x01])), .more)
        XCTAssertEqual(bytes.add(Data([0x43])), .done(Data([0x43])))
        var text = TapProtocol.Assembler.forPayment()
        XCTAssertEqual(text.add(Data([0x00, 0x00])), .bad)
        XCTAssertTrue(text.buffer.isEmpty)
    }

    /// The payer, linked, ends a send waiting on its answer as lost when a message will not read: `retry` does nothing
    /// once linked, and the send waited out its forty seconds.
    func testALinkedPayerEndsTheSendOnABadMessage() throws {
        let source = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bluetooth/TapLink.swift"), encoding: .utf8)
        let bad = try XCTUnwrap(source.components(separatedBy: "switch incoming.add(piece) {").last)
        let step = String(bad.prefix(900))
        XCTAssertTrue(step.contains("incoming = TapProtocol.Bytes()"), "the payer keeps a bad message's bytes")
        XCTAssertTrue(step.contains("if linked {") && step.contains("finishSend(.lost("), "a linked payer's send waits out a bad message")
    }

    /// A stop while busy waits once; a second stop while the first waits waits too, on the same deadline. It let go at
    /// once, and with it the payment the first stop had waited for.
    func testASecondStopWaitsOnTheFirst() throws {
        XCTAssertEqual(TapPlace.stopStep(busy: false, stopping: false), .now)
        XCTAssertEqual(TapPlace.stopStep(busy: false, stopping: true), .now)
        XCTAssertEqual(TapPlace.stopStep(busy: true, stopping: false), .wait)
        XCTAssertEqual(TapPlace.stopStep(busy: true, stopping: true), .stillWaiting)
        let source = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bluetooth/TapLink.swift"), encoding: .utf8)
        XCTAssertEqual(source.components(separatedBy: "TapPlace.stopStep(busy: busy, stopping: stopping)").count - 1, 2,
                       "both receivers ask the rule")
        // and the payer's drain holds the payer: the bridge lets go of it as it stops it
        XCTAssertTrue(source.contains("Self.draining.append(self)"), "the payer's two-second drain holds nothing")
        XCTAssertTrue(source.contains("if closingAfterWrites, !force { return }"), "a second stop cuts the drain short")
    }

    /// The payer's two seconds' end closes the link: it called `stop()`, which saw the write still going and began another
    /// two seconds, for as long as the write hung; and a clock set for an earlier drain cut a later one short.
    func testThePayersDrainEndClosesOnlyItsOwnDrain() throws {
        XCTAssertTrue(TapPlace.drainEndCloses(closing: true, run: 3, current: 3))
        XCTAssertFalse(TapPlace.drainEndCloses(closing: false, run: 3, current: 3), "the write went out: closed already")
        XCTAssertFalse(TapPlace.drainEndCloses(closing: true, run: 2, current: 3), "an earlier drain's clock")
        let source = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bluetooth/TapLink.swift"), encoding: .utf8)
        guard let a = source.range(of: "private func stop(force: Bool) {"),
              let b = source.range(of: "Self.draining.removeAll { $0 === self }", range: a.upperBound..<source.endIndex) else {
            return XCTFail("the payer's stop")
        }
        let body = String(source[a.upperBound..<b.lowerBound])
        XCTAssertTrue(body.contains("self.stop(force: true)"), "the two seconds' end closes whatever is still going out")
        XCTAssertFalse(body.contains("self.stop()\n"), "not a stop that drains again")
        XCTAssertTrue(body.contains("TapPlace.drainEndCloses(closing: self.closingAfterWrites, run: run, current: self.drainRun)"))
    }

    /// M12 is answered once in two seconds, and only while the queue stays under 256 KB.
    func testSayItAgainIsRationedAndCapped() throws {
        var again = TapAgain()
        XCTAssertTrue(again.allow(now: 100, queued: 0, adding: 4000))
        XCTAssertFalse(again.allow(now: 101, queued: 0, adding: 4000), "twice in a second")
        XCTAssertTrue(again.allow(now: 102.5, queued: 0, adding: 4000))
        XCTAssertFalse(again.allow(now: 110, queued: 255 * 1024, adding: 4000), "past the cap")
        XCTAssertTrue(again.allow(now: 110, queued: 100 * 1024, adding: 4000), "a refusal does not count as said")
        let source = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bluetooth/TapLink.swift"), encoding: .utf8)
        let step = try XCTUnwrap(source.components(separatedBy: "case .again(let from):").dropFirst().first)
        XCTAssertTrue(step.prefix(600).contains("again.allow("), "M12 resends without a limit")
    }

    /// A nonce is the system generator's, checked: zeros where it failed would be every handshake's.
    func testANonceIsFreshAndItsGeneratorChecked() throws {
        let a = TapCrypto.randomNonce(), b = TapCrypto.randomNonce()
        XCTAssertEqual(a.count, TapCrypto.nonceLength)
        XCTAssertNotEqual(a, b)
        let source = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bluetooth/TapCrypto.swift"), encoding: .utf8)
        XCTAssertFalse(source.contains("_ = SecRandomCopyBytes"), "a generator's failure is ignored")
        XCTAssertTrue(source.contains("precondition(status == errSecSuccess"))
    }

    // MARK: External audit 2026-11-23 (TAP.md): the tap link's timing and its dead links

    private func tapLink() throws -> String {
        try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bluetooth/TapLink.swift"), encoding: .utf8)
    }

    /// The block that begins with `signature`, to its closing brace at the same indent.
    private func block(_ src: String, _ signature: String, indent: String = "    ") -> String {
        guard let start = src.range(of: signature) else { return "" }
        let rest = src[start.lowerBound...]
        guard let end = rest.range(of: "\n" + indent + "}\n") else { return String(rest) }
        return String(rest[..<end.upperBound])
    }

    /// A payer that lets a link go (nobody came back from asking a person, or the session refused a message once linked) is
    /// no longer `linked`, and forgets the phone it cancelled, so its disconnect starts no new look in this listen. It stayed
    /// `linked`: `didDisconnect` then neither looked again nor finished, and the payer was dead until the page's next listen.
    func testALinkLetGoIsNoLongerLinked() throws {
        let src = try tapLink()
        let gaveUp = block(src, "    private func personNeverCame() {")
        guard let off = gaveUp.range(of: "linked = false"),
              let cancel = gaveUp.range(of: "manager?.cancelPeripheralConnection(t)"),
              let forget = gaveUp.range(of: "target = nil") else { return XCTFail(gaveUp) }
        XCTAssertLessThan(off.lowerBound, cancel.lowerBound, "linked goes false before the cancel")
        XCTAssertLessThan(cancel.lowerBound, forget.lowerBound)
        guard let at = src.range(of: "            case .stop(let why):\n                made.stopped(why)\n") else {
            return XCTFail("the payer's .stop")
        }
        let stop = String(src[at.upperBound...].prefix(1400))
        guard let linkedAt = stop.range(of: "if linked {"), let retryAt = stop.range(of: "retry(why)") else { return XCTFail(stop) }
        let onLink = String(stop[linkedAt.upperBound..<retryAt.lowerBound])
        guard let off2 = onLink.range(of: "linked = false"),
              let cancel2 = onLink.range(of: "manager?.cancelPeripheralConnection(t)"),
              let forget2 = onLink.range(of: "target = nil") else { return XCTFail(onLink) }
        XCTAssertLessThan(off2.lowerBound, cancel2.lowerBound)
        XCTAssertLessThan(cancel2.lowerBound, forget2.lowerBound)
    }

    /// The two seconds' teardown after M6 tells every stop that waited on it (`idleWaiters`), as the stop's own deadline does.
    /// It let go of the link and told nobody, so the bridge held a finished receiver until that deadline, 27 or 92 s later.
    func testTheTeardownAfterTheAnswerTellsTheWaitingStops() throws {
        let src = try tapLink()
        let tell = block(src, "    private func letGoAndTellWaiters() {")
        XCTAssertTrue(tell.contains("reallyStop()") && tell.contains("idleWaiters = []") && tell.contains("forEach { $0() }"), tell)
        let seal = block(src, "    private func sealResult(_ code: Int, _ why: String, heard: ObjectIdentifier? = nil, from: UUID? = nil) {")
        guard let beat = seal.range(of: "DispatchQueue.main.asyncAfter(deadline: .now() + 2)") else { return XCTFail(seal) }
        let after = String(seal[beat.upperBound...])
        XCTAssertTrue(after.contains("self.letGoAndTellWaiters()"), after)
        XCTAssertFalse(after.contains("self.reallyStop()"), "a bare teardown tells nobody: \(after)")
        let stop = block(src, "    func stop(whenIdle: (() -> Void)? = nil) -> Bool {")
        // the stop's deadline tells them too, directly or once an M9 has pushed it out (`letGoAtStopUntil`)
        XCTAssertTrue(stop.contains("letGoAndTellWaiters()")
                      || (stop.contains("letGoAtStopUntil()")
                          && block(src, "    private func letGoAtStopUntil() {").contains("letGoAndTellWaiters()")), stop)
    }

    /// A payment's size sealed (its place in the count taken) and then its pieces not: nothing went, so every later word
    /// would be sealed one ahead of what the receiver expects. The link is let go, as for a word that did not get through.
    func testASizeSealedWithNoPaymentLetsTheLinkGo() throws {
        let src = try tapLink()
        let send = block(src, "    func send(_ body: String, then: @escaping (Handover) -> Void) {")
        guard let frames = send.range(of: "guard let frames = made.sealPaymentFrames(body) else {"),
              let lost = send.range(of: "then(.lost(\"That payment could not be sealed.\"))") else { return XCTFail(send) }
        let failed = String(send[frames.upperBound..<lost.lowerBound])
        guard let sized = failed.range(of: "if size != nil {") else { return XCTFail("the size's place is not let go: \(failed)") }
        let drop = String(failed[sized.upperBound...])
        guard let off = drop.range(of: "linked = false"),
              let cancel = drop.range(of: "manager?.cancelPeripheralConnection(p)"),
              let forget = drop.range(of: "target = nil") else { return XCTFail(drop) }
        XCTAssertLessThan(off.lowerBound, cancel.lowerBound)
        XCTAssertLessThan(cancel.lowerBound, forget.lowerBound)
    }

    /// The page's answer key lives `resultWait + 5` after a payment, and once a person is asked about it (M9 after the
    /// payment) `askingWait + 5` after that M9. It was dropped 30 s after the payment whatever M9 said, so a person who
    /// said yes at 35 s found no key: no M6 went, and at 90 s the payer was told 504 while this phone may have kept the money.
    func testTheAnswerKeyLivesAsLongAsTheAskingClock() throws {
        let paid: TimeInterval = 1000
        // no person asked: gone at the payment's own time
        XCTAssertEqual(TapPlace.answerKeyLeft(now: paid + TapReceiver.resultWait + 5, paidAt: paid, askingAt: nil), 0, accuracy: 0.001)
        XCTAssertEqual(TapPlace.answerKeyLeft(now: paid + 10, paidAt: paid, askingAt: nil), TapReceiver.resultWait + 5 - 10, accuracy: 0.001)
        // a person asked 10 s after the payment: kept to that M9's own clock and five seconds more
        let asked = paid + 10
        XCTAssertEqual(TapPlace.answerKeyLeft(now: paid + 30, paidAt: paid, askingAt: asked),
                       asked + TapReceiver.askingWait + 5 - (paid + 30), accuracy: 0.001)
        XCTAssertGreaterThan(TapPlace.answerKeyLeft(now: paid + 35, paidAt: paid, askingAt: asked), 0, "a yes at 35 s finds its key")
        XCTAssertLessThanOrEqual(TapPlace.answerKeyLeft(now: asked + TapReceiver.askingWait + 5, paidAt: paid, askingAt: asked), 0)
        // an M9 before the payment (the price card) is not this payment's: the payment's arrival set its clock back to 25 s
        XCTAssertLessThanOrEqual(TapPlace.answerKeyLeft(now: paid + TapReceiver.resultWait + 5, paidAt: paid, askingAt: paid - 5), 0)

        let bridge = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/FoxyBridge+Tap.swift"), encoding: .utf8)
        XCTAssertTrue(bridge.contains("TapPlace.answerKeyLeft(now:"), "the bridge drops the key at a fixed 30 s")
        XCTAssertFalse(bridge.contains("deadline: .now() + TapRx.resultWait + 5"), "the bridge drops the key at a fixed 30 s")
    }

    /// A stop already waiting when M9 goes is pushed out to `askingWait + 2` from that M9; it is never brought in.
    /// `stop(whenIdle:)` picked 27 or 92 s by whether M9 had gone when the stop began, and an M9 after it moved nothing.
    func testAnAskingSentWhileAStopWaitsPushesTheStopOut() throws {
        XCTAssertEqual(TapPlace.stopUntil(now: 100, askingSent: false, waiting: nil), 100 + TapReceiver.resultWait + 2, accuracy: 0.001)
        XCTAssertEqual(TapPlace.stopUntil(now: 100, askingSent: true, waiting: nil), 100 + TapReceiver.askingWait + 2, accuracy: 0.001)
        let waiting = 100 + TapReceiver.resultWait + 2
        XCTAssertEqual(TapPlace.stopUntil(now: 110, askingSent: true, waiting: waiting), 110 + TapReceiver.askingWait + 2, accuracy: 0.001)
        XCTAssertEqual(TapPlace.stopUntil(now: 110, askingSent: false, waiting: 500), 500, accuracy: 0.001, "never brought in")

        let src = try tapLink()
        let asking = block(src, "    func sendAsking() -> Bool {")
        XCTAssertTrue(asking.contains("if stopping { stopUntil = TapPlace.stopUntil(now: now, askingSent: true, waiting: stopUntil) }"), asking)
        XCTAssertTrue(asking.contains("askingAt = now"), asking)
        let stop = block(src, "    func stop(whenIdle: (() -> Void)? = nil) -> Bool {")
        XCTAssertTrue(stop.contains("stopUntil = TapPlace.stopUntil(now:"), stop)
        XCTAssertTrue(stop.contains("letGoAtStopUntil()"), stop)
        let atUntil = block(src, "    private func letGoAtStopUntil() {")
        XCTAssertTrue(atUntil.contains("stopUntil") && atUntil.contains("letGoAndTellWaiters()"), atUntil)
    }

    /// A new session for a new link starts with no payment handed over and nobody asked: `paymentSent` and
    /// `waitingOnPerson` belonged to the last link, and a second link in the same listen read them as its own (a price
    /// card taken for a person asked about a payment, a second M9 ignored).
    func testANewLinksSessionStartsWithNoPaymentAndNobodyAsked() throws {
        let src = try tapLink()
        guard let at = src.range(of: "        session = TapSession(role: .payer, service: s)\n") else { return XCTFail("the payer's new session") }
        let after = String(src[at.upperBound...].prefix(400))
        XCTAssertTrue(after.contains("paymentSent = false"), after)
        XCTAssertTrue(after.contains("waitingOnPerson = false"), after)
    }

    // MARK: red team 2026-11-24

    /// RT-TAP-H1: an M9 before the payment (the price card, carry-home) arms no clock and sets no `askingSent`: its 90 s clock
    /// sealed "did not answer" before the payment and dropped or failed it, and a stop waited 92 s. The payment clears
    /// `askingSent`, so a stop after it waits for the payment's own clock. The stand-in does the same.
    func testAnAskingBeforeThePaymentArmsNoClock() throws {
        let src = try tapLink()
        let asking = block(src, "    func sendAsking() -> Bool {")
        let gate = try XCTUnwrap(asking.range(of: "if paymentHeard {"), asking)
        for armed in ["askingSent = true", "resultTimer = Timer.scheduledTimer(withTimeInterval: Self.askingWait", "askingAt = now"] {
            let at = try XCTUnwrap(asking.range(of: armed), armed)
            XCTAssertGreaterThan(at.lowerBound, gate.upperBound, "\(armed) is only for a payment heard")
        }
        XCTAssertTrue(asking.contains("push(sealed, to: central)"), "M9 still goes")
        let payment = try XCTUnwrap(src.components(separatedBy: "case .payment(let text):").dropFirst().first)
        XCTAssertTrue(payment.prefix(1600).contains("paymentHeard = true\n                    // the asking clock is a payment's: a stop waits for this payment's own clock from here (RT-TAP-H1)\n                    askingSent = false"),
                      String(payment.prefix(1600)))
        let sim = try XCTUnwrap(src.components(separatedBy: "final class SimTapReceiver {").last)
        let simAsking = block(sim, "    func sendAsking() -> Bool {")
        let simGate = try XCTUnwrap(simAsking.range(of: "if paymentHeard {"), simAsking)
        let simClock = try XCTUnwrap(simAsking.range(of: "TapReceiver.askingWait"))
        XCTAssertGreaterThan(simClock.lowerBound, simGate.upperBound)
    }

    /// The payer's person clock (`giveUp`, `personWait`) is let go when its send is over and when a linked link stops or
    /// reads a bad message: firing later, it cancelled a link already answered or looked again in a listen whose offer the page has.
    func testThePayersPersonClockGoesWithItsSend() throws {
        let src = try tapLink()
        let finish = block(src, "    private func finishSend(_ how: Handover) {")
        XCTAssertTrue(finish.contains("giveUp?.invalidate(); giveUp = nil"), finish)
        let bad = try XCTUnwrap(src.components(separatedBy: "print(\"[tap] pay: a message from the receiver would not read\")").dropFirst().first)
        XCTAssertTrue(bad.prefix(300).contains("giveUp?.invalidate(); giveUp = nil"), String(bad.prefix(300)))
        let stopped = try XCTUnwrap(src.components(separatedBy: "print(\"[tap] pay: the link stopped (\\(why)); letting it go\")").dropFirst().first)
        XCTAssertTrue(stopped.prefix(400).contains("giveUp?.invalidate(); giveUp = nil"), String(stopped.prefix(400)))
    }

    /// RT-TAP-H3: a change leg's 7 s wait puts its door back for a late "kept" only while no later leg has started: put back
    /// over a later leg, that leg's M8 answered the earlier one.
    func testAnExpiredChangeLegLeavesALaterLegsDoorAlone() throws {
        let src = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/FoxyBridge+Tap.swift"), encoding: .utf8)
        let change = block(src, "    func handleTapChange(id: String, body: [String: Any]) {")
        XCTAssertTrue(change.contains("self.tapChangeLeg += 1\n            let leg = self.tapChangeLeg"), change)
        let late = try XCTUnwrap(change.components(separatedBy: "answer(false)\n").last)
        let guardAt = try XCTUnwrap(late.range(of: "guard self?.tapChangeLeg == leg else { return }"), late)
        let doorAt = try XCTUnwrap(late.range(of: "r?.onChangeAnswered = answer"), late)
        XCTAssertLessThan(guardAt.lowerBound, doorAt.lowerBound)
    }

    /// Review of b31/rt2-ios-native, MEDIUM 2: the receiver sends no terms once the payment came (TapReceiver and the stand-in),
    /// and the stand-in payer drops terms after its payment, as TapSession does.
    func testNoTermsAreSentAfterThePayment() throws {
        let src = try tapLink()
        let terms = block(src, "    func sendTerms(_ text: String) -> Bool {")
        XCTAssertTrue(terms.contains("guard !paymentHeard else {"), terms)
        let sim = try XCTUnwrap(src.components(separatedBy: "final class SimTapReceiver {").last)
        XCTAssertTrue(block(sim, "    func sendTerms(_ text: String) -> Bool {").contains("guard !paymentHeard, push(\"terms\", text)"))
        let simPay = try XCTUnwrap(src.components(separatedBy: "        case \"terms\":\n").last)
        XCTAssertTrue(simPay.prefix(300).contains("guard !paymentSent else"), String(simPay.prefix(300)))
    }

    /// Review of b31/rt2-ios-native, LOW 3: a stop pressed while a payment's parts were crossing waited 27 s from the press, and
    /// let go before the payment's own 25 s result clock, armed later, had run. The payment's arrival pushes it out.
    func testAPaymentArrivingPushesAWaitingStopOut() throws {
        let pressed = 100.0
        let waiting = TapPlace.stopUntil(now: pressed, askingSent: false, waiting: nil)
        XCTAssertEqual(TapPlace.stopUntil(now: pressed + 20, askingSent: false, waiting: waiting), pressed + 20 + TapReceiver.resultWait + 2,
                       accuracy: 0.001)
        let src = try tapLink()
        let payment = try XCTUnwrap(src.components(separatedBy: "case .payment(let text):").dropFirst().first)
        let body = String(payment.prefix(2400))
        let push = try XCTUnwrap(body.range(of: "if stopping {\n                        stopUntil = TapPlace.stopUntil(now: ProcessInfo.processInfo.systemUptime, askingSent: false, waiting: stopUntil)"), body)
        let clock = try XCTUnwrap(body.range(of: "resultTimer = Timer.scheduledTimer(withTimeInterval: Self.resultWait"))
        XCTAssertLessThan(push.lowerBound, clock.lowerBound)
    }
}
