import XCTest
#if canImport(FoxyWebStore)
@testable import FoxyWebStore
#else
@testable import Foxy
#endif

/// The native store's gate (Foxy/WebStore/StoreGate.swift) against
/// tests/fixtures/native-store.json, the vectors the JavaScript stand-in
/// (tests/native-store.js) runs too, so the stand-in cannot drift from the
/// code it stands in for. Runs in FoxyTests and in tools/nativetests.
final class StoreGateTests: XCTestCase {

    static func vectors() throws -> [String: Any] {
        let url = repoRoot().appendingPathComponent("tests/fixtures/native-store.json")
        let data = try Data(contentsOf: url)
        return try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    func testTheFreeListIsTheVectorsAndTheThreatModels() throws {
        let v = try Self.vectors()
        let free = try XCTUnwrap(v["free"] as? [String: String])
        XCTAssertEqual(free, StoreGate.free, "tests/fixtures/native-store.json and StoreGate.free differ")
        XCTAssertEqual(Set(try XCTUnwrap(v["neverWait"] as? [String])), StoreGate.neverWait)
        XCTAssertEqual(v["refusal"] as? String, StoreGate.refusal)
        XCTAssertEqual((v["deadlineMarginMs"] as? NSNumber)?.doubleValue, StoreGate.deadlineMarginMs)
        // THREAT-MODEL.md §1: the table of free actions, each with its reason
        let doc = try String(contentsOf: repoRoot().appendingPathComponent("docs/THREAT-MODEL.md"), encoding: .utf8)
        let start = try XCTUnwrap(doc.range(of: "Free at the store's door"))
        let end = try XCTUnwrap(doc.range(of: "Every other action is gated", range: start.upperBound..<doc.endIndex))
        var documented: [String: String] = [:]
        for line in doc[start.upperBound..<end.lowerBound].split(separator: "\n") {
            let cells = line.split(separator: "|", omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .whitespaces) }
            guard cells.count >= 4, cells[1].hasPrefix("`"), cells[1].hasSuffix("`") else { continue }
            documented[String(cells[1].dropFirst().dropLast())] = cells[2]
        }
        XCTAssertEqual(documented, StoreGate.free, "THREAT-MODEL.md §1's free actions and StoreGate.free differ")
    }

    func testEveryFreeActionIsAnAction() throws {
        // FoxyBridge.handlers is in the app only; the names are read from its source instead
        let source = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/FoxyBridge.swift"), encoding: .utf8)
        for name in StoreGate.free.keys {
            XCTAssertTrue(source.contains("\"\(name)\": FoxyBridge."), "\(name) is free and is not an action")
        }
    }

    func testTheVectors() throws {
        let v = try Self.vectors()
        let scenarios = try XCTUnwrap(v["gate"] as? [[String: Any]])
        XCTAssertGreaterThan(scenarios.count, 20)
        for s in scenarios {
            let name = s["name"] as? String ?? "?"
            let mode = StoreGate.Mode(rawValue: (s["mode"] as? NSNumber)?.intValue ?? 0)!
            let gate = StoreGate(mode: mode)
            var events: [String] = []
            var now: Double = 0
            for step in try XCTUnwrap(s["steps"] as? [[String: Any]]) {
                if let at = (step["at"] as? NSNumber)?.doubleValue { now = at }
                switch step["do"] as? String {
                case "page": gate.newPage()
                case "gone": gate.pageGone()
                case "put":
                    let got = gate.put(gen: (step["gen"] as! NSNumber).intValue, seq: (step["seq"] as! NSNumber).intValue)
                    let word: String
                    switch got {
                    case .accept: word = "accept"
                    case .stale: word = "stale"
                    case .ignored: word = "ignored"
                    case .broken: word = "broken"
                    }
                    XCTAssertEqual(word, step["expect"] as? String, "\(name): put \(step)")
                case "msg", "haptic":
                    let id = step["id"] as! String
                    let m = StoreGate.Message(action: step["do"] as? String == "haptic" ? nil : step["action"] as? String,
                                              id: id, w: (step["w"] as? NSNumber)?.intValue,
                                              wg: (step["wg"] as? NSNumber)?.intValue,
                                              dl: (step["dl"] as? NSNumber)?.doubleValue)
                    gate.arrive(m, now: now, run: { events.append("run " + id) }, refuse: { events.append("refuse " + id) })
                case "durable":
                    gate.durable(gen: (step["gen"] as! NSNumber).intValue, seq: (step["seq"] as! NSNumber).intValue, now: now)
                case "tick": gate.tick(now: now)
                case "landed": gate.landed()
                case "stall": gate.stall("test")
                case "broke": gate.broke("test")
                default: XCTFail("\(name): a step this test does not know: \(step)")
                }
            }
            XCTAssertEqual(events, s["events"] as? [String], name)
            if s.keys.contains("down") {
                let want = s["down"] as? String
                let got: String? = gate.down.map { if case .stalled = $0 { return "stalled" } else { return "broken" } }
                XCTAssertEqual(got, want, "\(name): down")
            }
            if let held = (s["held"] as? NSNumber)?.intValue { XCTAssertEqual(gate.heldCount, held, name) }
            if s["copying"] as? String == "stopped" { XCTAssertNotNil(gate.copyingStopped, name) }
            if let stats = s["stats"] as? [String: [String: NSNumber]] {
                var want: [String: StoreGate.Stat] = [:]
                for (k, o) in stats {
                    want[k] = StoreGate.Stat(count: o["count"]!.intValue, longestMs: o["longestMs"]!.doubleValue,
                                             over50: o["over50"]!.intValue, over250: o["over250"]!.intValue)
                }
                XCTAssertEqual(gate.stats, want, "\(name): stats")
            }
        }
    }

    /// With no store on the bridge every action runs, unless the session was stopped with its page still up: then
    /// only the free ones do, until the next page is loaded.
    func testWithNoStoreAStoppedSessionRefusesEveryGatedAction() {
        for action in ["mintRequest", "tapSend", "cardSend", "melt", "share"] {
            XCTAssertTrue(StoreGate.runsWithoutStore(action, shut: false), action)
            XCTAssertFalse(StoreGate.runsWithoutStore(action, shut: true), action)
        }
        for action in StoreGate.free.keys {
            XCTAssertTrue(StoreGate.runsWithoutStore(action, shut: true), action)
        }
    }

    /// The link reads the page's number from the message: the page loaded now is let through, any other refused.
    func testTheLinkRefusesAGatedSendOfAnotherPage() {
        let link = StoreLink(mode: .two, writer: nil, evaluate: { _ in }, log: { _ in })
        let old = link.newPage()
        let gen = link.newPage()
        var events: [String] = []
        link.arrive(action: "mintRequest", id: "old", body: ["w": 0, "wg": old], run: { events.append("run old") }, refuse: { events.append("refuse old") })
        link.arrive(action: "mintRequest", id: "none", body: ["w": 0], run: { events.append("run none") }, refuse: { events.append("refuse none") })
        link.arrive(action: "mintRequest", id: "late", body: ["w": 0, "wg": gen + 1], run: { events.append("run late") }, refuse: { events.append("refuse late") })
        link.arrive(action: "mintRequest", id: "now", body: ["w": 0, "wg": gen], run: { events.append("run now") }, refuse: { events.append("refuse now") })
        XCTAssertEqual(events, ["refuse old", "refuse none", "refuse late", "run now"])
        XCTAssertEqual(link.gate.heldCount, 0)
    }

    // MARK: The link, with a real writer on a temporary folder

    private var temp: URL!

    override func setUpWithError() throws {
        temp = FileManager.default.temporaryDirectory.appendingPathComponent("storegate-" + UUID().uuidString, isDirectory: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: temp)
    }

    private func openStore() throws -> NativeStore {
        guard case .good(let s) = NativeStore.open(folder: temp) else { throw XCTSkip("no store") }
        return s
    }

    /// An action posted after a write is run only once that write's commit has
    /// landed, and the page hears `_durable` for it, in mode 2; in mode 1 the
    /// same action runs at once.
    func testTheLinkHoldsAnActionUntilItsWriteIsOnDisk() throws {
        let store = try openStore()
        let writer = StoreWriter(store: store)
        var page: [String] = []
        let link = StoreLink(mode: .two, writer: writer, evaluate: { page.append($0) }, log: { _ in })
        let gen = link.newPage()
        var ran = false
        let gateWait = expectation(description: "the write's commit")
        writer.queue.suspend()        // the commit cannot land yet
        link.storePut(["gen": gen, "seq": 1, "ops": [["foxy.cashu.swaps", "[1]"]]])
        link.arrive(action: "mintRequest", id: "a", body: ["w": 1, "wg": gen], run: { ran = true; gateWait.fulfill() }, refuse: { XCTFail("refused") })
        XCTAssertFalse(ran, "the action ran before its write was durable")
        writer.queue.resume()
        wait(for: [gateWait], timeout: 5)
        XCTAssertTrue(page.contains("window.FoxyStore && FoxyStore._durable(\(gen), 1)"))
        XCTAssertEqual(store.rows, 1)
    }

    func testModeOneRunsAtOnceAndMeasures() throws {
        let store = try openStore()
        let writer = StoreWriter(store: store)
        let link = StoreLink(mode: .one, writer: writer, evaluate: { _ in }, log: { _ in })
        let gen = link.newPage()
        writer.queue.suspend()
        link.storePut(["gen": gen, "seq": 1, "ops": [["k", "v"]]])
        var ran = false
        link.arrive(action: "mintRequest", id: "a", body: ["w": 1, "wg": gen], run: { ran = true }, refuse: { XCTFail("refused") })
        XCTAssertTrue(ran, "mode 1 held an action")
        writer.queue.resume()
        let done = expectation(description: "measured")
        func poll() {
            if link.gate.stats["mintRequest"]?.count == 1 { done.fulfill() } else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.01, execute: poll) }
        }
        poll()
        wait(for: [done], timeout: 5)
    }

    /// A failed commit that may pass is a stall: the held action is refused,
    /// nothing is lost, and once a commit lands sending is allowed again.
    func testAFailedCommitStallsAndRecovers() throws {
        let store = try openStore()
        let writer = StoreWriter(store: store)
        writer.retryAfter = 0.05
        var failures = 1
        writer.fault = { failures > 0 ? { failures -= 1; return .sqlite(13, "database or disk is full") }() : nil }
        var page: [String] = []
        let link = StoreLink(mode: .two, writer: writer, evaluate: { page.append($0) }, log: { _ in })
        let gen = link.newPage()
        let refused = expectation(description: "refused")
        link.storePut(["gen": gen, "seq": 1, "ops": [["foxy.flashcard.taken", "[signed]"]]])
        link.arrive(action: "mintRequest", id: "a", body: ["w": 1, "wg": gen], run: { XCTFail("sent while the write was not on disk") },
                    refuse: { refused.fulfill() })
        wait(for: [refused], timeout: 5)
        XCTAssertTrue(page.contains { $0.contains("FoxyStore._stalled(\(gen), true)") })
        let durable = expectation(description: "landed")
        func poll() {
            if page.contains("window.FoxyStore && FoxyStore._durable(\(gen), 1)") { durable.fulfill() }
            else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.01, execute: poll) }
        }
        poll()
        wait(for: [durable], timeout: 5)
        XCTAssertNil(link.gate.down)
        XCTAssertTrue(page.contains { $0.contains("FoxyStore._stalled(\(gen), false)") })
        XCTAssertEqual(try store.readAll().map { $0.value as String }, ["[signed]"], "the stalled batch was kept and landed")
        var ran = false
        link.arrive(action: "mintRequest", id: "b", body: ["w": 1, "wg": gen], run: { ran = true }, refuse: { XCTFail("refused after the commit") })
        XCTAssertTrue(ran)
    }

    private func until(_ seconds: Double, _ done: @escaping () -> Bool) {
        let e = expectation(description: "until")
        func poll() { if done() { e.fulfill() } else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.01, execute: poll) } }
        poll()
        wait(for: [e], timeout: seconds)
    }

    /// A page loaded again while the store is stalled (its process ended, or it was loaded from the file). The stall
    /// is the store's, not the page's: the new page is told of it as it loads (its `.store.js` says so), and the first
    /// commit to land lifts it and is told to the new page, whichever page's batches it carried. Before, the new page
    /// heard nothing, showed no card, and every send it made was refused until a write of its own committed.
    func testAPageLoadedAgainWhileStalledIsToldAndTheStallEndsWithTheFirstCommit() throws {
        for diskStaysFull in [false, true] {
            let folder = temp.appendingPathComponent(diskStaysFull ? "full" : "room", isDirectory: true)
            guard case .good(let store) = NativeStore.open(folder: folder) else { throw XCTSkip("no store") }
            let writer = StoreWriter(store: store)
            writer.retryAfter = 0.05
            var full = true
            writer.fault = { full ? .sqlite(13, "database or disk is full") : nil }
            var page: [String] = []
            let link = StoreLink(mode: .two, writer: writer, evaluate: { page.append($0) }, log: { _ in })
            let gen1 = link.newPage()
            var refused = false
            link.storePut(["gen": gen1, "seq": 1, "ops": [["foxy.cashu.swaps", "[1]"]]])
            link.arrive(action: "mintRequest", id: "a", body: ["w": 1, "wg": gen1], run: { XCTFail("sent before its write was on disk") },
                        refuse: { refused = true })
            until(5) { refused }
            XCTAssertTrue(link.stalledNow)

            // the page is loaded again: its store script says the store is stalled
            link.pageGone()
            let gen2 = link.newPage()
            let told = page.count
            var script: Data?
            let made = expectation(description: "the new page's script")
            writer.storeScriptMaker(mode: 2, gen: gen2, offered: false, report: [], stalled: { link.stalledNow })({ d in
                script = d; made.fulfill()
            })
            wait(for: [made], timeout: 5)
            let text = String(decoding: try XCTUnwrap(script), as: UTF8.self)
            XCTAssertTrue(text.contains("\"gen\":\(gen2)") && text.contains("\"stalled\":true"),
                          "the new page's store script does not say the store is stalled: \(text.prefix(120))")

            if !diskStaysFull {
                // the disk has room: the old page's batch lands, and that alone ends the stall for the new page
                full = false
                until(5) { store.rows == 1 }
                until(5) { link.gate.down == nil }
                XCTAssertTrue(page[told...].contains { $0.contains("FoxyStore._stalled(\(gen2), false)") },
                              "the new page was not told the stall ended: \(Array(page[told...]))")
                XCTAssertFalse(link.stalledNow)
                var ran = false
                link.arrive(action: "mintRequest", id: "b", body: ["w": 0, "wg": gen2], run: { ran = true }, refuse: { XCTFail("refused after a commit landed") })
                XCTAssertTrue(ran, "a send with nothing of its own unwritten was not run once the store could save")
            } else {
                // the disk stays full: the new page writes and asks; refused, and its card was up from its first script
                var refused2 = false
                link.storePut(["gen": gen2, "seq": 1, "ops": [["foxy.cashu.pending", "[]"]]])
                link.arrive(action: "mintRequest", id: "c", body: ["w": 1, "wg": gen2], run: { XCTFail("sent while stalled") }, refuse: { refused2 = true })
                until(5) { refused2 }
                full = false
                until(5) { link.gate.down == nil && store.rows == 2 }
                XCTAssertTrue(page[told...].contains { $0.contains("FoxyStore._stalled(\(gen2), false)") })
                XCTAssertTrue(page[told...].contains("window.FoxyStore && FoxyStore._durable(\(gen2), 1)"))
            }
            writer.stop()
        }
    }

    /// A batch past a ceiling is broken: refused whole, and the page told.
    func testABatchPastACeilingIsBroken() throws {
        let store = try openStore()
        let writer = StoreWriter(store: store)
        var page: [String] = []
        let link = StoreLink(mode: .three, writer: writer, evaluate: { page.append($0) }, log: { _ in })
        let gen = link.newPage()
        let big = String(repeating: "x", count: NativeStore.valueCeiling + 1)
        let refused = expectation(description: "refused")
        link.storePut(["gen": gen, "seq": 1, "ops": [["k", big]]])
        link.arrive(action: "tapSend", id: "a", body: ["w": 1, "wg": gen], run: { XCTFail("sent") }, refuse: { refused.fulfill() })
        wait(for: [refused], timeout: 5)
        XCTAssertTrue(page.contains { $0.hasPrefix("window.FoxyStore && FoxyStore._down(\(gen), ") })
        XCTAssertEqual(store.rows, 0)
        if case .broken = link.gate.down {} else { XCTFail("not broken: \(String(describing: link.gate.down))") }
    }

    func testABatchThatCannotBeReadIsBroken() {
        let link = StoreLink(mode: .two, writer: nil, evaluate: { _ in }, log: { _ in })
        let gen = link.newPage()
        for bad: [String: Any] in [
            ["gen": gen, "seq": 1],
            ["gen": gen, "seq": 1, "ops": [["k"]]],
            ["gen": gen, "seq": 1, "ops": [["k", 5]]],
            ["gen": gen, "seq": 1.5, "ops": []],
            ["gen": "1", "seq": 1, "ops": []],
        ] {
            XCTAssertNil(StoreLink.storeBatch(bad), "\(bad)")
        }
        XCTAssertNotNil(StoreLink.storeBatch(["gen": gen, "seq": 1, "ops": [["k", NSNull()], ["j", "v"]]]))
        link.storePut(["gen": gen, "seq": 1, "ops": [["k"]]])
        if case .broken = link.gate.down {} else { XCTFail("a batch that could not be read did not break the store") }
    }

    /// The deadline is the page's: a held action never outlives it.
    func testTheClockRefusesAtThePagesDeadline() {
        let link = StoreLink(mode: .two, writer: nil, evaluate: { _ in }, log: { _ in })
        var t: Double = 1_000_000
        link.now = { t }
        let gen = link.newPage()
        link.storePut(["gen": gen, "seq": 1, "ops": [["k", "v"]]])
        var refused = false
        link.arrive(action: "inboxAnswer", id: "a", body: ["w": 1, "wg": gen, "dl": t + 5000], run: { XCTFail("ran") }, refuse: { refused = true })
        t += 4400; link.tick()
        XCTAssertFalse(refused)
        t += 100; link.tick()
        XCTAssertTrue(refused)
    }

    /// No commit for 10 s is a stall, in mode 2; in mode 1 it only stops the copying.
    func testTenSecondsWithNoCommitIsAStall() {
        for mode in [StoreGate.Mode.one, .two] {
            let link = StoreLink(mode: mode, writer: nil, evaluate: { _ in }, log: { _ in })
            var t: Double = 0
            link.now = { t }
            let gen = link.newPage()
            link.storePut(["gen": gen, "seq": 1, "ops": [["k", "v"]]])
            t = 9_999; link.tick()
            XCTAssertNil(link.gate.down)
            XCTAssertNil(link.gate.copyingStopped)
            t = 10_000; link.tick()
            if mode == .one {
                XCTAssertNil(link.gate.down)
                XCTAssertNotNil(link.gate.copyingStopped)
            } else {
                if case .stalled = link.gate.down {} else { XCTFail("not stalled") }
            }
        }
    }
}
