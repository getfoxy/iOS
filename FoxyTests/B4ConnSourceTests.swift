import XCTest
@testable import Foxy

/// Build 4, connections that drop, in files that need the whole app (the bridge, Route, TorService), read as source
/// here; FoxyTests runs them (B4ConnAppTests). In tools/nativetests and FoxyTests alike.
final class B4ConnSourceTests: XCTestCase {

    private func source(_ path: String) throws -> String {
        try String(contentsOf: repoRoot().appendingPathComponent(path), encoding: .utf8)
    }

    /// REL-CONN-54: the retry of a request that never left takes its circuit from `retryCircuit`, not the one refused.
    func testTheMintRetryAsksForItsCircuitAgain() throws {
        let bridge = try source("Foxy/Bridge/FoxyBridge.swift")
        XCTAssertTrue(bridge.contains("again.circuit = Self.retryCircuit(sent.circuit, job: sent.job, warm: sent.warm)"))
        XCTAssertTrue(bridge.contains("self.sendMintRequest(id: id, mreq, sent: again, triesLeft: triesLeft - 1)"),
                      "the retry is sent on the circuit it was refused on")
    }

    /// REL-CONN-33: the listen answers "1" only where it asked every ID the page named on the page's own day.
    func testAShortListenIsNeverTheOne() throws {
        let bridge = try source("Foxy/Bridge/FoxyBridge+CashuID.swift")
        XCTAssertTrue(bridge.contains("let day = Self.cashuIdToday(body[\"today\"], now: now)"))
        XCTAssertTrue(bridge.contains("let short = pick.dropped || !day.agreed"))
        // (Build 34, SOMETHING NEW) the answer is worked out once, short listens included, and kept for the look
        XCTAssertTrue(bridge.contains("let heardAll = !short && Self.cashuIdHeardAll("))
        XCTAssertTrue(bridge.contains("waiting?(heardAll ? 1 : 0)"))
        let page = try source("build/wallet/08e-cashu-id.js")
        XCTAssertTrue(page.contains("{ days: plan.days, any: plan.any, ids: plan.ids, today: plan.today }"), "the page sends no day")
    }
}
