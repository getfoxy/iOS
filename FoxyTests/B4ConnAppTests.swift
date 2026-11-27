import XCTest
@testable import Foxy

/// Build 4, connections that drop, in the parts that need the whole app (the bridge, Route, TorService): run in
/// FoxyTests only (sh tools/unit-tests.sh). Their source is read in tools/nativetests too (B4ConnSourceTests).
final class B4ConnAppTests: XCTestCase {

    /// REL-CONN-54: a request that never left is asked again on a fresh circuit when its label was made here, and on its
    /// own when it is a job's or the spare's.
    func testARetryRidesAFreshCircuitUnlessTheLabelIsAJobs() {
        let label = "0123456789abcdef0123456789abcdef"
        XCTAssertEqual(FoxyBridge.retryCircuit(label, job: true, warm: false), label)
        XCTAssertEqual(FoxyBridge.retryCircuit(label, job: false, warm: true), label)
        let fresh = FoxyBridge.retryCircuit(label, job: false, warm: false)
        XCTAssertNotEqual(fresh, label)
        XCTAssertEqual(MintCircuit.label(fresh), fresh, "not a label Tor would isolate by")
    }

    /// REL-CONN-33: the listen is for the page's day where it is within one of the phone's own, an ID whose oldest day is
    /// one past today is asked from today (it was dropped), and a listen that asks less than the page named is never "1".
    func testTheListensDayIsThePagesAndNoIdIsDroppedAcrossMidnight() {
        let day = 20_412
        let now = (day - 1) * 86_400 + 86_399            // the phone's clock a second before the page's midnight
        let agreed = FoxyBridge.cashuIdToday(NSNumber(value: day), now: now)
        XCTAssertEqual(agreed.today, day)
        XCTAssertTrue(agreed.agreed)
        XCTAssertFalse(FoxyBridge.cashuIdToday(NSNumber(value: day + 5), now: now).agreed, "a page days away")
        XCTAssertEqual(FoxyBridge.cashuIdToday(nil, now: now).today, day - 1, "a page that sent no day")

        // the phone's own day (D-1) and IDs asked from D: asked from today, none dropped
        let ids: [Any] = [[0, day], [1, day], [2, day]]
        let pick = FoxyBridge.cashuIdListenPick(ids, days: nil, today: day - 1)
        XCTAssertEqual(pick.ids.map { $0.index }, [0, 1, 2])
        XCTAssertEqual(pick.ids.map { $0.oldest }, [day - 1, day - 1, day - 1])
        XCTAssertFalse(pick.dropped)
        // two days ahead is no day this phone asks: dropped, and said so
        let far = FoxyBridge.cashuIdListenPick([[0, day], [1, day + 2]] as [Any], days: nil, today: day)
        XCTAssertEqual(far.ids.map { $0.index }, [0])
        XCTAssertTrue(far.dropped)
    }

    /// M2: the copies read with a relay let go before its end reports every REQ cut, so the page reads it again.
    func testACopiesReadWithARelayLetGoIsCut() {
        XCTAssertEqual(FoxyBridge.cashuIdCopiesCut(0, short: false, asks: 1), 0)
        XCTAssertEqual(FoxyBridge.cashuIdCopiesCut(0, short: true, asks: 1), 1)
        XCTAssertEqual(FoxyBridge.cashuIdCopiesCut(2, short: true, asks: 1), 2)
    }
}
