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
}
