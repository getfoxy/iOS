import XCTest
#if canImport(FoxyCardTap)
@testable import FoxyCardTap
#else
@testable import Foxy
#endif

/// The neon audit's card-side items of 2026-11-25 with no radio in them: the wrong PINs one card session carries
/// (FOXY-HIGH-18, CardGate) and a card's address asked of a page that went away mid-question (REL-CONN-13,
/// CardTapDelivery). In tools/nativetests (module FoxyCardTap) and FoxyTests.
final class NeonCardTapTests: XCTestCase {

    // MARK: FOXY-HIGH-18: wrong PINs capped per session

    func testWrongPinsAreCappedPerSession() {
        let verify = Data([0xB0, 0x40, 0x00, 0x00, 4, 0x30, 0x30, 0x30, 0x30])
        let other = Data([0xB0, 0x01, 0x00, 0x00, 0x00])
        XCTAssertTrue(CardGate.checksPin(verify))
        XCTAssertFalse(CardGate.checksPin(other))
        XCTAssertTrue(CardGate.wrongPin(Data([0x63, 0xC2])))
        XCTAssertTrue(CardGate.wrongPin(Data([0x63, 0xC0])))
        XCTAssertFalse(CardGate.wrongPin(Data([0x90, 0x00])))
        XCTAssertFalse(CardGate.wrongPin(Data([0x6A, 0x98])), "keep holding is not a wrong PIN")
        XCTAssertFalse(CardGate.wrongPin(Data([0x63])))
        // the page's three factory tries and a person's two more, then no PIN check is sent
        for wrong in 0..<CardGate.mostWrongPins { XCTAssertTrue(CardGate.pinCheckAllowed(verify, wrong: wrong)) }
        XCTAssertGreaterThanOrEqual(CardGate.mostWrongPins, 3)
        XCTAssertFalse(CardGate.pinCheckAllowed(verify, wrong: CardGate.mostWrongPins))
        XCTAssertTrue(CardGate.pinCheckAllowed(other, wrong: 99), "only the PIN check is held back")
        // R2: checks sent together count as wrong until answered, so five out at once is the most, whatever their answers
        XCTAssertFalse(CardGate.pinCheckAllowed(verify, wrong: 0, pending: CardGate.mostWrongPins))
        XCTAssertFalse(CardGate.pinCheckAllowed(verify, wrong: 2, pending: CardGate.mostWrongPins - 2))
        XCTAssertTrue(CardGate.pinCheckAllowed(verify, wrong: 2, pending: CardGate.mostWrongPins - 3))
        XCTAssertTrue(CardGate.pinCheckAllowed(other, wrong: 0, pending: 99))
    }

    // MARK: REL-CONN-13: a page gone takes its question with it

    func testAPageGoneMidQuestionIsAskedAgainAndItsLateAnswerMovesNothing() {
        let delivery = CardTapDelivery()
        var clock = Date(timeIntervalSince1970: 1_000_000)
        var held: [(Bool) -> Void] = []
        var timers: [() -> Void] = []
        delivery.now = { clock }
        delivery.wait = { _, run in timers.append(run) }
        delivery.say = { _ in }
        delivery.tell = { done in held.append(done) }
        delivery.pageLoaded()
        delivery.coverChanged(up: false)
        delivery.received(URL(string: "https://getfoxy.io/card"))
        XCTAssertEqual(held.count, 1, "asked")
        // the page's process ends before it answers, and the next page loads
        delivery.pageGone()
        delivery.pageLoaded()
        XCTAssertEqual(held.count, 2, "the next page is asked: the first question is not waited on for good")
        // the gone page's answer, late: nothing moves
        held[0](true)
        XCTAssertNotNil(delivery.since, "a gone page's yes is not the next page's")
        clock = clock.addingTimeInterval(1)
        // the next page's answer ends it
        held[1](true)
        XCTAssertNil(delivery.since)
        XCTAssertTrue(timers.isEmpty)
    }

    func testAnArrivalAskedOfAPageGoneIsAskedAgain() {
        let delivery = CardTapDelivery()
        var held: [(String?) -> Void] = []
        delivery.wait = { _, _ in }
        delivery.say = { _ in }
        delivery.firstRun = true
        delivery.askArrival = { _, done in held.append(done) }
        delivery.pageLoaded()
        delivery.coverChanged(up: false)
        delivery.received(URL(string: "https://getfoxy.io/card"))
        XCTAssertEqual(held.count, 1)
        delivery.pageGone()
        delivery.pageLoaded()
        XCTAssertEqual(held.count, 2, "asked of the next page")
        held[0]("shown")
        XCTAssertNotNil(delivery.arrival, "a gone page's answer is not the next page's")
        held[1]("shown")
        XCTAssertNil(delivery.arrival)
    }
}
