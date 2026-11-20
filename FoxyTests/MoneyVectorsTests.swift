import XCTest
@testable import Foxy

/// The restore window's money rules held to the tables Android replays too.
///
/// tests/fixtures/money-vectors.json is iOS's own answers at 4c4be9c7 (b19/integrate), written by Android's
/// tools/money-vectors/generate.sh from this repository's CounterRules, RestoreWindow and NUT13 and copied unchanged
/// from getfoxy-android's app/src/test/resources/fixtures (its MoneyVectorsTest replays the same file): the page's
/// counters merged by slot and capped, what seedAdopt raises the counters and the reach to, and the saved seed's and
/// typed words' restore windows. It leaves ties out. tests/fixtures/money-ties.json (tools/gen-money-ties.js) is the
/// ties, by Android's rule: two ids of one slot with one value keep the smaller id, and the cap keeps the highest
/// values, then the smaller ids (review 2026-11-20: iOS kept whichever id its dictionary met first, and at the 256 cap
/// dropped the slot in 9 of 20 runs). Runs in FoxyTests and in tools/nativetests.
final class MoneyVectorsTests: XCTestCase {
    private func fixture(_ name: String) throws -> [String: Any] {
        let data = try Data(contentsOf: repoRoot().appendingPathComponent("tests/fixtures/" + name))
        return try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    private func map(_ pairs: Any?) -> [String: UInt64] {
        var out: [String: UInt64] = [:]
        for p in (pairs as? [[Any]]) ?? [] {
            guard let id = p.first as? String, let n = p.last as? NSNumber else { continue }
            out[id] = n.uint64Value
        }
        return out
    }

    private func cases(_ v: [String: Any], _ name: String) -> [[String: Any]] { (v[name] as? [[String: Any]]) ?? [] }

    func testThePagesCountersAreMergedBySlotAsAndroidReplaysThem() throws {
        let v = try fixture("money-vectors.json")
        XCTAssertEqual((v["beyond"] as? NSNumber)?.uint64Value, RestoreWindow.beyond)
        let all = cases(v, "countersBySlot")
        XCTAssertGreaterThan(all.count, 300)
        for (i, c) in all.enumerated() {
            let most = (c["most"] as? NSNumber)?.intValue ?? -1
            XCTAssertEqual(RestoreWindow.countersBySlot(map(c["given"]), most: most), map(c["kept"]), "case \(i) (most \(most))")
        }
    }

    func testWhatSeedAdoptRaisesToIsWhatAndroidRaisesTo() throws {
        let all = cases(try fixture("money-vectors.json"), "adoptedCounters")
        XCTAssertGreaterThanOrEqual(all.count, 400)
        for (i, c) in all.enumerated() {
            let served = map(c["served"])
            XCTAssertEqual(RestoreWindow.adoptedCounters(served, proved: map(c["proved"])), map(c["raisedTo"]), "case \(i)")
            XCTAssertEqual(RestoreWindow.adoptedCounters(served), map(c["withoutProved"]), "case \(i), without")
        }
    }

    func testTheRestoreWindowsAreAndroids() throws {
        let all = cases(try fixture("money-vectors.json"), "window")
        XCTAssertGreaterThanOrEqual(all.count, 1500)
        for (i, c) in all.enumerated() {
            func n(_ k: String) -> UInt64 { (c[k] as? NSNumber)?.uint64Value ?? 0 }
            let count = (c["count"] as? NSNumber)?.intValue ?? 0
            XCTAssertEqual(RestoreWindow.savedSeedAllowed(start: n("start"), count: count, next: max(n("counter"), n("reach"))),
                           c["allowed"] as? Bool, "case \(i)")
            XCTAssertEqual(RestoreWindow.candidateAllowed(start: n("start"), count: count, servedEnd: n("reach")),
                           c["candidateAllowed"] as? Bool, "case \(i) (typed words)")
        }
    }

    func testTiesAreSettledAsAndroidSettlesThem() throws {
        let all = cases(try fixture("money-ties.json"), "cases")
        XCTAssertGreaterThanOrEqual(all.count, 20)
        for c in all {
            let most = (c["most"] as? NSNumber)?.intValue ?? -1
            XCTAssertEqual(RestoreWindow.countersBySlot(map(c["given"]), most: most), map(c["kept"]), c["name"] as? String ?? "?")
        }
    }

    /// The review's case, many times over: every dictionary is a new one, with its own order, and the answer is one.
    func testATieAtTheCapIsTheSameEveryTime() throws {
        let cap = try XCTUnwrap(cases(try fixture("money-ties.json"), "cases").first { ($0["name"] as? String) == "tie at the 256 cap" })
        let pairs = try XCTUnwrap(cap["given"] as? [[Any]])
        let want = map(cap["kept"])
        XCTAssertEqual(want.count, 256)
        XCTAssertEqual(want["0000000000001234"], 500, "the smaller of the two tied ids is kept, and its slot with it")
        var seen = Set<[String]>()
        for run in 0..<200 {
            var given: [String: UInt64] = [:]
            if run % 2 == 1 { given.reserveCapacity(run * 3) }
            for p in (run % 3 == 0 ? pairs : pairs.reversed()) {
                guard let id = p.first as? String, let n = p.last as? NSNumber else { continue }
                given[id] = n.uint64Value
            }
            let kept = RestoreWindow.countersBySlot(given, most: 256)
            seen.insert(kept.keys.sorted())
            XCTAssertEqual(kept, want, "run \(run)")
        }
        XCTAssertEqual(seen.count, 1)
    }

    /// raiseReach at the 256-slot cap takes the new slots in id order (Android's toSortedMap), not the dictionary's.
    func testTheReachAtItsCapTakesTheSmallerIdEveryTime() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("money-reach-" + UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        var full: [String: UInt64] = [:]
        for k in 0..<(CounterRules.mostKeysets - 1) { full["01" + String(format: "%064x", k)] = 100 }
        let small = "01" + String(repeating: "a", count: 64)
        let big = "01" + String(repeating: "b", count: 64)
        for run in 0..<60 {
            let store = CounterStore(directory: root.appendingPathComponent("\(run)"))
            store.raiseReach(full)
            var ends: [String: UInt64] = [:]
            if run % 2 == 1 { ends.reserveCapacity(run + 4) }
            if run % 3 == 0 { ends[big] = 900; ends[small] = 900 } else { ends[small] = 900; ends[big] = 900 }
            // and ids past both, which a full file has no room for either way
            for k in 0..<(run % 5) { ends["01" + String(repeating: "c", count: 60) + String(format: "%04x", k)] = 50 }
            store.raiseReach(ends)
            let reach = CounterStore(directory: store.directory).reachAll()
            XCTAssertEqual(reach.count, CounterRules.mostKeysets, "run \(run)")
            XCTAssertEqual(reach[small], 900, "run \(run): the smaller id takes the last slot")
            XCTAssertNil(reach[big], "run \(run)")
        }
    }
}
