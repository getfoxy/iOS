import XCTest
#if canImport(FoxyNotify)
@testable import FoxyNotify
@testable import FoxyNostr
#else
@testable import Foxy
#endif

/// The outside audit of 2026-12-11 (Local/reports/build34/VERIFY-AUDIT-privacy.md) in SOMETHING NEW's rules and the Ecash
/// ID's inbox: H7, H9, H10, M11. Runs in tools/nativetests and in FoxyTests.
final class AuditPrivacyNotifyTests: XCTestCase {
    typealias R = SomethingNewRules

    /// H7: the run's beta batch goes only with no reply lookup within two minutes before it.
    func testTheRunsBetaBatchKeepsItsDistanceFromTheLookup() {
        XCTAssertTrue(R.wakeSendsDiagnostics(enabled: true, timeLeft: 10, wants: true, spacingWait: 0))
        XCTAssertFalse(R.wakeSendsDiagnostics(enabled: true, timeLeft: 10, wants: true, spacingWait: 119), "a lookup just went: not now")
        XCTAssertFalse(R.wakeSendsDiagnostics(enabled: false, timeLeft: 10, wants: true, spacingWait: 0))
        XCTAssertFalse(R.wakeSendsDiagnostics(enabled: true, timeLeft: R.diagNeeds - 0.1, wants: true, spacingWait: 0))
        XCTAssertFalse(R.wakeSendsDiagnostics(enabled: true, timeLeft: 10, wants: false, spacingWait: 0))
    }

    /// H9: a run that comes while Foxy's own putting-away still works waits for it, and does nothing past the wait.
    func testARunWaitsForThePuttingAway() {
        XCTAssertEqual(R.start(putAwayWorking: false, waited: 0), .go)
        XCTAssertEqual(R.start(putAwayWorking: true, waited: 0), .wait)
        // review R3: it waits for the whole putting-away while there is time to look, not 10 s
        XCTAssertEqual(R.start(putAwayWorking: true, waited: 15), .wait)
        XCTAssertEqual(R.start(putAwayWorking: false, waited: 15), .go, "the moment it is over, the run goes")
        XCTAssertEqual(R.start(putAwayWorking: true, waited: R.putAwayWaitMost), .skip)
        XCTAssertEqual(R.putAwayWaitMost, R.workEnds - R.lookNeeds)
    }

    /// Review R2: the deadline parks Tor only in the background, with no money in flight and no newer putting-away.
    func testTheDeadlineNeverParksUnderAPaymentOrANewerPuttingAway() {
        XCTAssertTrue(R.deadlinePark(background: true, moneyOut: false, putAwayWorking: false, newerPutAway: false))
        XCTAssertFalse(R.deadlinePark(background: false, moneyOut: false, putAwayWorking: false, newerPutAway: false))
        XCTAssertFalse(R.deadlinePark(background: true, moneyOut: true, putAwayWorking: false, newerPutAway: false), "never under a payment")
        XCTAssertFalse(R.deadlinePark(background: true, moneyOut: false, putAwayWorking: true, newerPutAway: false))
        XCTAssertFalse(R.deadlinePark(background: true, moneyOut: false, putAwayWorking: false, newerPutAway: true), "a newer putting-away parks it")
    }

    /// H10: a look kept for one plan of the IDs goes when a listen of that day has another; a look from before (no plan) too.
    func testALookKeptForAnotherPlanGoes() {
        let p1 = R.planHash("1700000000:0.100,1.100"), p2 = R.planHash("1700000000:0.100,1.101")
        XCTAssertNotEqual(p1, p2)
        let req = R.Req(since: 1, keys: [String(repeating: "a", count: 64)])
        let look = R.Look(day: 100, today: [req], tomorrow: [req], plan: p1, next: p2)
        XCTAssertFalse(R.lookStale(look, day: 100, plan: p1), "the same plan: kept")
        XCTAssertTrue(R.lookStale(look, day: 100, plan: p2), "another plan of that day: gone")
        XCTAssertFalse(R.lookStale(look, day: 101, plan: p2), "the next day's plan as it was made: kept")
        XCTAssertTrue(R.lookStale(look, day: 101, plan: p1), "another next day's plan: gone")
        XCTAssertFalse(R.lookStale(look, day: 103, plan: p1), "a day it does not cover: left alone (it sends nothing then)")
        XCTAssertTrue(R.lookStale(R.Look(day: 100, today: [req], tomorrow: []), day: 100, plan: p1), "one kept by an earlier Build 34: gone")
    }

    /// M11: an event that claims a genuine wrap's id, p-tagged to the inbox's key, does not mark that wrap read.
    func testAWrapIsMarkedReadOnlyWhenItIsTheEventItsIdNames() throws {
        let mine = try NostrCrypto.newKey()
        let inbox = try XCTUnwrap(NostrInbox(asks: [NostrInbox.Wanted(secrets: [mine], since: 1_700_000_000)],
                                             label: "test inbox", onPayment: { _ in }))
        defer { inbox.close() }
        var read: [String] = []
        inbox.onWrapRead = { read.append($0) }
        let genuine = try NostrEvent.giftWrapped(payload: #"{"n":1}"#, receiver: try NostrCrypto.publicKey(of: mine))
        var fake = genuine
        fake.content = "not the wrap"
        let sub = inbox.asks[0].subscription
        inbox.took("[\"EVENT\",\"\(sub)\"," + NostrEvent.json(fake) + "]")
        XCTAssertTrue(read.isEmpty, "a made-up event under the genuine id is not taken as read")
        inbox.took("[\"EVENT\",\"\(sub)\"," + NostrEvent.json(genuine) + "]")
        XCTAssertEqual(read, [genuine.id])
    }
}
