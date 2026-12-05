import XCTest
#if canImport(FoxyJobPool)
@testable import FoxyJobPool
#else
@testable import Foxy
#endif

/// The rules a job's connection to a host is kept by for its next request
/// (Foxy/Network/JobPool.swift, Route.start's `pool`). Runs in FoxyTests and in
/// tools/nativetests, where the file is its own module, FoxyJobPool.
final class JobPoolTests: XCTestCase {
    private final class S {}
    private typealias Pool = JobPool<S>
    private func key(_ circuit: String, _ host: String = "https://mint.test:443") -> Pool.Key {
        Pool.Key(circuit: circuit, host: host)
    }

    func testTheJobsNextRequestRidesTheConnectionItsLastOneMade() {
        let pool = Pool(idle: 3, most: 6)
        let a = S()
        XCTAssertNil(pool.take(key("job1"), port: 9050, now: 0).session, "nothing kept yet")
        XCTAssertTrue(pool.put(key("job1"), a, port: 9050, now: 0).isEmpty)
        XCTAssertTrue(pool.end(key("job1"), a, ok: true, now: 1).isEmpty)
        // the melt after its quote, 2.9 s on: the same session, so the same connection
        XCTAssertTrue(pool.take(key("job1"), port: 9050, now: 3.9).session === a)
    }

    func testNeverAnotherJobsNorAnotherHostsConnection() {
        let pool = Pool()
        let a = S()
        _ = pool.put(key("job1"), a, port: 9050, now: 0)
        _ = pool.end(key("job1"), a, ok: true, now: 0.5)
        XCTAssertNil(pool.take(key("job2"), port: 9050, now: 1).session, "another circuit is another job: never its connection")
        XCTAssertNil(pool.take(key("job1", "https://other.test:443"), port: 9050, now: 1).session, "nor the same job's at another host")
        XCTAssertNil(pool.take(key("job1", "https://mint.test:8443"), port: 9050, now: 1).session, "nor another port")
        XCTAssertTrue(pool.take(key("job1"), port: 9050, now: 1).session === a)
    }

    func testKeptThreeSecondsIdleAndNoLonger() {
        let pool = Pool(idle: 3, most: 6)
        let a = S()
        _ = pool.put(key("job1"), a, port: 9050, now: 0)
        _ = pool.end(key("job1"), a, ok: true, now: 10)
        let late = pool.take(key("job1"), port: 9050, now: 13.2)
        XCTAssertNil(late.session, "3.2 s idle: a server may be closing it")
        XCTAssertTrue(late.drop.count == 1 && late.drop[0] === a, "and the stale one is handed back to be let go")
        XCTAssertEqual(pool.count, 0)
        XCTAssertLessThanOrEqual(Pool().idle, 5, "under the five seconds a mint's server may keep an idle connection")
        XCTAssertGreaterThanOrEqual(Pool().idle, 3)
    }

    func testIdleOnesGoByThemselves() {
        let pool = Pool(idle: 3, most: 6)
        let a = S(), b = S()
        _ = pool.put(key("job1"), a, port: 9050, now: 0)
        _ = pool.end(key("job1"), a, ok: true, now: 1)
        _ = pool.put(key("job2"), b, port: 9050, now: 2)     // b has a request out
        let gone = pool.expire(now: 4.5)
        XCTAssertTrue(gone.count == 1 && gone[0] === a)
        XCTAssertEqual(pool.count, 1, "one with a request out is never let go by the clock")
        XCTAssertTrue(pool.take(key("job2"), port: 9050, now: 100).session === b, "a request out keeps it")
    }

    func testAConnectionWithARequestOutIsSharedByTheJob() {
        let pool = Pool()
        let a = S()
        _ = pool.put(key("job1"), a, port: 9050, now: 0)
        XCTAssertTrue(pool.take(key("job1"), port: 9050, now: 0.1).session === a, "a connect's three reads go side by side on one")
        _ = pool.end(key("job1"), a, ok: true, now: 1)
        XCTAssertEqual(pool.expire(now: 10).count, 0, "one still out: not idle")
        _ = pool.end(key("job1"), a, ok: true, now: 2)
        XCTAssertEqual(pool.expire(now: 10).count, 1)
    }

    func testAFailedRequestsConnectionIsNotKept() {
        let pool = Pool()
        let a = S()
        _ = pool.put(key("job1"), a, port: 9050, now: 0)
        let drop = pool.end(key("job1"), a, ok: false, now: 1)
        XCTAssertTrue(drop.count == 1 && drop[0] === a, "let go once what else it has out is over")
        XCTAssertNil(pool.take(key("job1"), port: 9050, now: 1.1).session, "the job's next request makes another")
        XCTAssertTrue(pool.end(key("job1"), a, ok: true, now: 2).isEmpty, "a late answer on one let go changes nothing")
    }

    func testTorsListenerMovedLetsItGo() {
        let pool = Pool()
        let a = S()
        _ = pool.put(key("job1"), a, port: 9050, now: 0)
        _ = pool.end(key("job1"), a, ok: true, now: 0.5)
        let moved = pool.take(key("job1"), port: 9151, now: 1)
        XCTAssertNil(moved.session, "Tor set up again on another port: the old connection is through a listener that is gone")
        XCTAssertTrue(moved.drop.first === a)
    }

    /// B3 audit: the spare's own request failed after its job took the session: the job's next request gets a new one.
    func testAFailureOfTheSparesQuestionLetsItsSessionGo() {
        let pool = Pool(idle: 3, most: 6)
        let a = S(), b = S()
        _ = pool.put(key("job1"), a, port: 9050, now: 0)
        XCTAssertTrue(pool.failed(b).isEmpty, "a session the pool does not hold is not its to let go")
        XCTAssertEqual(pool.count, 1)
        let gone = pool.failed(a)
        XCTAssertEqual(gone.count, 1)
        XCTAssertTrue(gone[0] === a)
        XCTAssertNil(pool.take(key("job1"), port: 9050, now: 0.5).session, "the next request is not sent on it")
        XCTAssertEqual(pool.count, 0)
    }

    func testPutAwayLetsEveryOneGo() {
        let pool = Pool()
        let a = S(), b = S()
        _ = pool.put(key("job1"), a, port: 9050, now: 0)
        _ = pool.put(key("job2"), b, port: 9050, now: 0)
        XCTAssertEqual(pool.drain().count, 2)
        XCTAssertEqual(pool.count, 0)
        XCTAssertNil(pool.take(key("job1"), port: 9050, now: 0.1).session)
    }

    func testNoMoreThanMostTheOneIdleLongestGoesFirst() {
        let pool = Pool(idle: 3, most: 2)
        let a = S(), b = S(), c = S()
        _ = pool.put(key("job1"), a, port: 9050, now: 0)
        _ = pool.end(key("job1"), a, ok: true, now: 0.2)
        _ = pool.put(key("job2"), b, port: 9050, now: 0.3)
        _ = pool.end(key("job2"), b, ok: true, now: 0.5)
        let out = pool.put(key("job3"), c, port: 9050, now: 0.6)
        XCTAssertTrue(out.count == 1 && out[0] === a)
        XCTAssertEqual(pool.count, 2)
        XCTAssertTrue(pool.take(key("job2"), port: 9050, now: 0.7).session === b)
    }

    // MARK: where Route lets them go (its source: Route needs the app)

    private func route() throws -> String {
        try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Network/Route.swift"), encoding: .utf8)
    }
    private func body(_ src: String, _ signature: String) -> String {
        guard let start = src.range(of: signature) else { return "" }
        let rest = src[start.lowerBound...]
        guard let end = rest.range(of: "\n    }\n") else { return String(rest) }
        return String(rest[..<end.upperBound])
    }

    /// Put away, a job's request still out (a melt Tor is held on the network for) is never cut: the pool is emptied and each
    /// session finishes what it has out. Only Tor's network going off cancels them; a NEWNYM lets them go the same gentle way.
    func testPuttingFoxyAwayNeverCutsARequestStillOut() throws {
        let src = try route()
        let shut = body(src, "static func shutDoor(")
        XCTAssertTrue(shut.contains("letJobsGo()"), "put away empties the pool")
        let letGo = body(src, "static func letJobsGo()")
        XCTAssertTrue(letGo.contains("jobs.drain().forEach { $0.finishTasksAndInvalidate() }"))
        XCTAssertFalse(letGo.contains("invalidateAndCancel"), "never cancelled when put away")
        XCTAssertFalse(body(src, "static func dropWarm()").contains("jobs."), "the spare's drop, which put away calls, leaves the jobs alone")
        XCTAssertTrue(body(src, "static func dropAllForNetworkOff()").contains("jobs.drain().forEach { $0.invalidateAndCancel() }"),
                      "Tor's network going off takes every connection with it")
        let tor = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Tor/TorService.swift"), encoding: .utf8)
        XCTAssertTrue(tor.contains("if args.contains(\"DisableNetwork=1\") { Route.dropAllForNetworkOff() }"))
        XCTAssertTrue(tor.contains("if c.first == 250 { Route.letJobsGo() }"), "Tor's new circuits empty the pool")
        // outside review of Build 31, M3: and let the spare go, here and in the page
        XCTAssertTrue(tor.contains("if c.first == 250 { Route.dropWarm(); newCircuits?() }"), "Tor's new circuits drop the kept spare")
        let bridge = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/FoxyBridge.swift"), encoding: .utf8)
        XCTAssertTrue(bridge.contains("TorService.newCircuits = { [weak self] in")
                      && bridge.contains("window.FoxyWallet._newCircuits && window.FoxyWallet._newCircuits()"), "and the page is told")
    }

    func testTwoRequestsRacingForOneJobLeaveOneKept() {
        let pool = Pool()
        let a = S(), b = S()
        _ = pool.put(key("job1"), a, port: 9050, now: 0)
        let out = pool.put(key("job1"), b, port: 9050, now: 0)
        XCTAssertTrue(out.count == 1 && out[0] === a, "the one replaced is handed back: it finishes what it has out and goes")
        XCTAssertTrue(pool.end(key("job1"), a, ok: true, now: 1).isEmpty)
        XCTAssertTrue(pool.take(key("job1"), port: 9050, now: 1).session === b)
    }
}
