import XCTest
#if canImport(FoxyTap)
@testable import FoxyTap
#else
@testable import Foxy
#endif

/// The tap link when the radio goes and comes back, a queue held by a phone that left, a door byte the radio would not
/// take, and a payment nobody answers (build 4: REL-CONN-12, REL-CONN-39, REL-CONN-57, PERF-APP-10). Runs in
/// tools/nativetests, where Foxy/Bluetooth is its own module (FoxyTap), and in FoxyTests. The radio itself needs a phone
/// (DEVICE-TESTS.md, "Bluetooth off and on mid-tap").
final class TapRadioTests: XCTestCase {

    private func source() throws -> String {
        try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bluetooth/TapLink.swift"), encoding: .utf8)
    }

    /// The part of the file between two markers.
    private func part(_ s: String, from: String, to: String) throws -> String {
        let after = try XCTUnwrap(s.components(separatedBy: from).dropFirst().first, "no \(from)")
        return try XCTUnwrap(after.components(separatedBy: to).first)
    }

    /// A service or an advertisement the radio refused is asked for again after half a second, one, two and four; then left.
    func testARefusalIsAskedAgainFourTimesAtMost() {
        XCTAssertNil(TapRadio.againAfter(tries: 0))
        XCTAssertEqual(TapRadio.againAfter(tries: 1), 0.5)
        XCTAssertEqual(TapRadio.againAfter(tries: 2), 1)
        XCTAssertEqual(TapRadio.againAfter(tries: 3), 2)
        XCTAssertEqual(TapRadio.againAfter(tries: 4), 4)
        XCTAssertNil(TapRadio.againAfter(tries: 5))
    }

    /// A payment is given thirty-five seconds and one more for every 2,000 bytes.
    func testAPaymentsClockGrowsWithItsSize() {
        XCTAssertEqual(TapRadio.sendWait(bytes: 0), 35)
        XCTAssertEqual(TapRadio.sendWait(bytes: 1), 36)
        XCTAssertEqual(TapRadio.sendWait(bytes: 4096), 38)
        XCTAssertEqual(TapRadio.sendWait(bytes: 48_000), 59)
    }

    /// The pieces of a phone that has gone are dropped and nobody else's: the head of the queue was a dead phone's, and
    /// nobody after it heard anything again.
    func testAGonePhonesPiecesHoldNobodyUp() {
        let queued: [(String, Data)] = [("a", Data([1])), ("b", Data([2])), ("a", Data([3])), ("b", Data([4]))]
        let left = TapRadio.pruned(queued) { $0 == "a" }
        XCTAssertEqual(left.map { $0.0 }, ["b", "b"])
        XCTAssertEqual(left.map { $0.1 }, [Data([2]), Data([4])])
    }

    /// The receiver: Bluetooth going takes the service and the subscribers with it, so the service is added again when it
    /// is back, and only counts as up once the radio says it took it.
    func testTheReceiverAddsItsServiceAgainAfterTheRadioWent() throws {
        let s = try source()
        let state = try part(s, from: "func peripheralManagerDidUpdateState(_ p: CBPeripheralManager) {", to: "}")
        XCTAssertTrue(state.contains("radioWentDown()"), "the receiver keeps what a Bluetooth reset took")
        let down = try part(s, from: "private func radioWentDown() {\n        added = false", to: "/// The radio refused")
        for cleared in ["adding = false", "outChar = nil", "nearChars = []", "queued.removeAll()", "subscribed.removeAll()",
                        "doorOwedTo.removeAll()", "nearCentrals.removeAll()", "handshakeTimer?.invalidate()"] {
            XCTAssertTrue(down.contains(cleared), "a Bluetooth reset leaves \(cleared) undone")
        }
        XCTAssertTrue(down.contains("if !paymentHeard {"), "a payment the page has is kept for the page to answer")
        let advertise = try part(s, from: "private func advertise() {", to: "func peripheralManagerDidUpdateState")
        XCTAssertFalse(advertise.contains("added = true"), "the service is taken for up before the radio said so")
        XCTAssertTrue(advertise.contains("guard !adding else { return }"))
        let didAdd = try part(s, from: "didAdd service: CBService, error: Error?) {", to: "func peripheralManagerDidStartAdvertising")
        XCTAssertTrue(didAdd.contains("added = true") && didAdd.contains("refusedThenAgain("), "a refused service is not asked again")
        let started = try part(s, from: "func peripheralManagerDidStartAdvertising(_ p: CBPeripheralManager, error: Error?) {", to: "onEvent(.searching")
        XCTAssertTrue(started.contains("refusedThenAgain("), "a refused advertisement is not asked again")
    }

    /// The payer: Bluetooth going ends a payment waiting on its answer as lost, drops what was queued and lets the link go,
    /// and a scan never starts under a link.
    func testThePayerLetsGoWhenTheRadioWent() throws {
        let s = try source()
        let state = try part(s, from: "func centralManagerDidUpdateState(_ c: CBCentralManager) {", to: "}")
        XCTAssertTrue(state.contains("radioWentDown()"))
        let down = try part(s, from: "private func radioWentDown() {\n        guard !finished", to: "/// The shape an iOS app's")
        for cleared in ["outgoing.drop()", "writing = false", "finishSend(.lost(", "linked = false", "target = nil",
                        "giveUp?.invalidate()", "againTimer?.invalidate()", "tick?.invalidate()"] {
            XCTAssertTrue(down.contains(cleared), "a Bluetooth reset leaves \(cleared) undone on the payer")
        }
        let scan = try part(s, from: "    private func scan() {", to: "letSessionGo()")
        XCTAssertTrue(scan.contains("!linked"), "a scan under a link made every retry do nothing")
        XCTAssertTrue(scan.contains("outgoing.drop()"), "the last link's pieces went to the next phone")
    }

    /// A phone that unsubscribes takes its queued pieces with it, and `pump` never waits on a phone not listening.
    func testAPhoneThatLeftTakesItsPiecesWithIt() throws {
        let s = try source()
        let unsub = try part(s, from: "didUnsubscribeFrom characteristic: CBCharacteristic) {", to: "if busy {")
        XCTAssertTrue(unsub.contains("queued = TapRadio.pruned(queued)"))
        let pump = try part(s, from: "    private func pump() {", to: "while let")
        XCTAssertTrue(pump.contains("TapRadio.pruned(queued)") && pump.contains("subscribed.contains"))
    }

    /// A door byte the radio would not take as the payer subscribes is owed, and goes when the radio is ready: it was
    /// dropped, and a payer that joined on the amount screen kept its card up until its own fallback.
    func testADoorByteRefusedAtTheSubscribeIsOwed() throws {
        let s = try source()
        let sub = try part(s, from: "didSubscribeTo characteristic: CBCharacteristic) {", to: "if !linked, talkingTo == nil")
        XCTAssertFalse(sub.contains("_ = p.updateValue(doorByte"), "the door byte's refusal is thrown away")
        XCTAssertTrue(sub.contains("doorOwedTo.insert(central.identifier)"))
    }

    /// The payer's own clock on a payment's answer, handed to the person's clock at M9 and to the six seconds after Foxy
    /// came back, and stopped with the send; a payment with nowhere to be written is lost at once.
    func testThePayersPaymentHasItsOwnClock() throws {
        let s = try source()
        let payer = try XCTUnwrap(s.components(separatedBy: "final class TapPayer:").dropFirst().first?
            .components(separatedBy: "final class SimTapPayer").first)
        let send = try part(payer, from: "func send(_ body: String, then: @escaping (Handover) -> Void) {", to: "if let size { write(size")
        XCTAssertTrue(send.contains("TapRadio.sendWait(bytes:") && send.contains("sendAway = Self.away"))
        let clock = try part(payer, from: "private func armSendClock(", to: "/// Hand the payment")
        XCTAssertTrue(clock.contains("TapRadio.lateSend(") && clock.contains("askingAgain: self.againTimer != nil"))
        // a clock that says lost looks again: `target` cleared there left the payer listening to nobody (L1)
        XCTAssertTrue(clock.contains("self.retry(") && !clock.contains("self.target = nil"))
        let web = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/FoxyWebView.swift"), encoding: .utf8)
        XCTAssertTrue(web.contains("TapPayer.appWentAway()"), "Foxy put away is not told to the payment's clock")
        let finish = try part(payer, from: "private func finishSend(_ how: Handover) {", to: "tell?(how)")
        XCTAssertTrue(finish.contains("sendTimer?.invalidate()"))
        let asking = try part(payer, from: "waitingOnPerson = true", to: "onStage(.asking)")
        XCTAssertTrue(asking.contains("sendTimer?.invalidate()"))
        let pump = try part(payer, from: "private func pumpWrites(to p: CBPeripheral) {", to: "guard let piece")
        XCTAssertTrue(pump.contains("finishSend(.lost("), "a payment with no door to write to waits for ever")
    }

    /// Review of b4/radio M1: Foxy away for longer than the payment's clock. The receiver answered while iOS held Foxy, and
    /// the clock, overdue, fires the moment Foxy is back, before the ask-again (0.4 s later) can ask: it said the payment was
    /// lost, let the link go, and the ask-again found nothing to ask over. Now it gives the ask-again its room first.
    func testAClockOverdueAfterFoxyWasAwayWaitsForTheAskAgain() {
        // sent at away-count 3; put away (4); back after 40 s, more than sendWait's 35 s: the clock fires at once
        XCTAssertGreaterThan(40, TapRadio.sendWait(bytes: 4096) - 0)
        let first = TapRadio.lateSend(sending: true, person: false, askingAgain: false, awayAtSend: 3, awayNow: 4, alreadyGaveTime: false)
        XCTAssertEqual(first, .giveAskAgainTime(TapRadio.askAgainRoom), "an overdue clock said lost before the ask-again could ask")
        XCTAssertGreaterThan(TapRadio.askAgainRoom, 0.4 + 6, "less room than the ask-again's own wait")
        // 0.4 s later the ask-again goes out: its own six seconds decide, and the clock coming round again says nothing
        XCTAssertEqual(TapRadio.lateSend(sending: true, person: false, askingAgain: true, awayAtSend: 3, awayNow: 4, alreadyGaveTime: true), .nothing)
        // the receiver answers within them: the send is over
        XCTAssertEqual(TapRadio.lateSend(sending: false, person: false, askingAgain: false, awayAtSend: 3, awayNow: 4, alreadyGaveTime: true), .nothing)
        // no ask-again could go (the link went while away): lost once its room is up, not for ever
        XCTAssertEqual(TapRadio.lateSend(sending: true, person: false, askingAgain: false, awayAtSend: 3, awayNow: 4, alreadyGaveTime: true), .lost)
        // never away: a receiver that does not answer is lost when the clock comes due, as before
        XCTAssertEqual(TapRadio.lateSend(sending: true, person: false, askingAgain: false, awayAtSend: 4, awayNow: 4, alreadyGaveTime: false), .lost)
        // a person being asked (M9) has their own clock
        XCTAssertEqual(TapRadio.lateSend(sending: true, person: true, askingAgain: false, awayAtSend: 3, awayNow: 4, alreadyGaveTime: false), .nothing)
    }

    /// A receiver serving no model (no 180A or 2A24) is not waited on for a second and a half before the card goes up.
    func testNoModelToReadIsNotWaitedFor() throws {
        let s = try source()
        XCTAssertTrue(s.contains("if !theirModel.isEmpty || modelAbsent || waited { announce(true) }"))
        let found = try part(s, from: "func peripheral(_ p: CBPeripheral, didDiscoverServices error: Error?) {", to: "func peripheral(_ p: CBPeripheral, didDiscoverCharacteristicsFor")
        XCTAssertTrue(found.contains("modelAbsent = true"))
    }
}
