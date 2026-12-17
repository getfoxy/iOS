import XCTest
import CryptoKit
#if !canImport(FoxyDiagnostics)
import CoreTelephony
#endif
#if canImport(FoxyDiagnostics)
@testable import FoxyDiagnostics
#else
@testable import Foxy
#endif

/// Beta reports (Foxy/Debug/Diagnostics.swift): only listed fields and listed
/// values, nothing off a beta build, nothing off Tor's onion, nothing with the
/// address empty, a bounded queue that the switch empties. Runs in FoxyTests and
/// in tools/nativetests, where the file is its own module, FoxyDiagnostics.
final class DiagnosticsTests: XCTestCase {
    private var dir: URL!
    private var clock = Date(timeIntervalSince1970: 1_794_672_000)   // 2026-11-14 16:00 UTC
    private var tor = true
    private var counter: UInt8 = 0
    private var sequence: UInt32 = 0
    private var posts: [(URL, Data, String)] = []
    private var collectorTakes = true
    /// The post never reaches the collector (Tor gone, the onion not found): `.unreachable`.
    private var unreachable = false
    /// (Build 32) The time in all each post was given.
    private var timeouts: [TimeInterval] = []
    /// (Build 32) Outcomes given before the flags above, first first.
    private var answers: [Diagnostics.Outcome] = []

    /// A v3 onion address of the right shape (56 base32 characters).
    private let onion = "http://" + String(repeating: "a", count: 52) + "abcd.onion/r"

    override func setUpWithError() throws {
        dir = FileManager.default.temporaryDirectory.appendingPathComponent("beta-tests-" + UUID().uuidString)
        posts = []
        timeouts = []
        answers = []
        collectorTakes = true
        unreachable = false
        tor = true
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: dir)
    }

    private func env(beta: Bool = true, phone: String = "iPhone17,1", build: String = "27", ios: String = "26",
                     net: String = "wifi") -> Diagnostics.Env {
        Diagnostics.Env(enabled: beta, build: build, ios: ios, phone: phone,
                        network: { net }, torUp: { [unowned self] in self.tor }, now: { [unowned self] in self.clock },
                        random: { [unowned self] n in
                            var b: [UInt8] = (0..<n).map { _ in self.counter &+= 37; return self.counter }
                            // (Build 33) ids stay apart past 256 steps: the cycle alone repeats every 256 values
                            if n >= 8 {
                                self.sequence &+= 1
                                for k in 0..<4 { b[n - 1 - k] ^= UInt8(truncatingIfNeeded: self.sequence >> (8 * k)) }
                            }
                            return b
                        })
    }

    private func reports(beta: Bool = true, destination: String? = nil, phone: String = "iPhone17,1",
                         build: String = "27", ios: String = "26") -> Diagnostics {
        Diagnostics(dir: dir, env: env(beta: beta, phone: phone, build: build, ios: ios),
                    destination: destination ?? onion) { [unowned self] url, body, circuit, timeout, done in
            self.posts.append((url, body, circuit))
            self.timeouts.append(timeout)
            if !self.answers.isEmpty { done(self.answers.removeFirst()); return }
            done(self.unreachable ? .unreachable : self.collectorTakes ? .took : .refused)
        }
    }

    private let good: [String: Any] = ["step": "mint.swap", "ms": 5635, "outcome": "ok", "code": "http.200",
                                       "mint": "minibits", "counts": ["pieces": 21, "outputs": 3]]

    // MARK: Beta only

    func testOnlyATestFlightOrXcodeReceiptIsBeta() {
        XCTAssertTrue(DiagnosticsGate.allows(receiptName: "sandboxReceipt"))
        XCTAssertFalse(DiagnosticsGate.allows(receiptName: "receipt"))
        XCTAssertFalse(DiagnosticsGate.allows(receiptName: nil))
        XCTAssertFalse(DiagnosticsGate.allows(receiptName: ""))
    }

    func testOffBetaNothingIsKeptOrSentAndAnEarlierQueueIsDeleted() throws {
        // a beta install kept something
        let b = reports()
        b.markSeen()
        XCTAssertTrue(b.record(good))
        XCTAssertTrue(FileManager.default.fileExists(atPath: dir.path))
        // the same phone, now an App Store build
        let r = reports(beta: false)
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.path), "an App Store build keeps no beta file")
        r.markSeen()
        r.setOn(true)
        XCTAssertFalse(r.record(good))
        clock = clock.addingTimeInterval(8 * 3600)
        var went = true
        r.flushIfDue { went = $0 }
        XCTAssertFalse(went)
        XCTAssertTrue(posts.isEmpty)
        XCTAssertEqual(r.state, Diagnostics.State(enabled: false, on: false, seen: false, count: 0, destination: ""))
        XCTAssertTrue(r.waiting.isEmpty)
        XCTAssertEqual(r.envelopeText, "")
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.path))
    }

    // MARK: The address

    /// The shipped address is the collector's onion (set from build 28, FoxyBeta's RUNBOOK.md), and one the app accepts.
    func testTheShippedAddressIsTheCollectorsOnion() {
        XCTAssertEqual(Diagnostics.destination, "http://x27dyh5ij5keg2vyp4nom7e3k4rxn62ne7tscxvw2qbsb7rikxbcjiid.onion/r")
        XCTAssertNotNil(Diagnostics.destinationURL(Diagnostics.destination))
    }

    func testWithAnEmptyAddressNothingIsEverSent() {
        let r = reports(destination: "")
        r.markSeen()
        for i in 0..<(Diagnostics.capacity + 1) { r.record(["step": "mint.info", "ms": i, "outcome": "ok"]) }
        // kept on the phone, within the limit, for the screen
        let kept = Diagnostics.capacity - Diagnostics.trimSlack
        XCTAssertEqual(r.state.count, kept)
        for hours in [1, 7, 30, 200] {
            clock = clock.addingTimeInterval(TimeInterval(hours) * 3600)
            r.flushIfDue()
        }
        XCTAssertTrue(posts.isEmpty, "nothing goes anywhere while the address is empty")
        XCTAssertEqual(r.state.count, kept)
    }

    func testOnlyAnOnionAddressIsEverAnAddress() {
        XCTAssertNotNil(Diagnostics.destinationURL(onion))
        for bad in ["", "https://getfoxy.io/r", "http://getfoxy.io/r", "http://198.51.100.7/r", "http://[::1]/r",
                    "https://" + String(repeating: "a", count: 56) + ".onion/r",          // not plain http over Tor
                    "http://short.onion/r", "http://" + String(repeating: "a", count: 56) + ".onion/x",
                    "http://" + String(repeating: "a", count: 56) + ".onion:8080/r",
                    "http://user@" + String(repeating: "a", count: 56) + ".onion/r",
                    "http://" + String(repeating: "a", count: 56) + ".onion/r?who=me",
                    "http://" + String(repeating: "1", count: 56) + ".onion/r",
                    "http://" + String(repeating: "a", count: 56) + ".onion.example.com/r"] {
            XCTAssertNil(Diagnostics.destinationURL(bad), bad)
        }
        // and a clear-net address given anyway sends nothing
        let r = reports(destination: "https://collector.example.com/r")
        r.markSeen()
        r.record(good)
        clock = clock.addingTimeInterval(8 * 3600)
        r.flushIfDue()
        XCTAssertTrue(posts.isEmpty)
    }

    /// Build 34 audit review R1: the spacing hears of a batch only when one leaves: never on an App Store build, never with
    /// beta reports off, so a report the person sends is held for nothing then.
    func testOnlyABatchThatLeavesHoldsAReport() {
        let store = reports(beta: false)
        let s1 = OnionSpacing()
        store.spacing = s1
        store.markSeen()
        store.record(good)
        clock = clock.addingTimeInterval(8 * 3600)
        store.flushIfDue()
        XCTAssertTrue(posts.isEmpty)
        XCTAssertEqual(s1.reportClaim(clock), 0, "an App Store build: nothing left, nothing held")
        let off = reports()
        let s2 = OnionSpacing()
        off.spacing = s2
        off.markSeen()
        off.record(good)
        off.setOn(false)
        clock = clock.addingTimeInterval(8 * 3600)
        off.flushIfDue()
        XCTAssertTrue(posts.isEmpty)
        XCTAssertEqual(s2.reportClaim(clock), 0, "beta reports off: nothing held")
        let on = reports()
        let s3 = OnionSpacing()
        on.spacing = s3
        on.setOn(true)
        on.markSeen()
        on.record(good)
        clock = clock.addingTimeInterval(8 * 3600)
        on.flushIfDue()
        XCTAssertEqual(posts.count, 1)
        XCTAssertEqual(s3.reportClaim(clock.addingTimeInterval(30)), 90, accuracy: 0.001, "a batch that left 30 s ago: 90 s more")
    }

    func testWithTorDownNothingIsSentEvenWhenDue() {
        let r = reports()
        r.markSeen()
        r.record(good)
        clock = clock.addingTimeInterval(8 * 3600)
        tor = false
        r.flushIfDue()
        XCTAssertTrue(posts.isEmpty)
        tor = true
        r.flushIfDue()
        XCTAssertEqual(posts.count, 1)
        XCTAssertEqual(posts[0].0.host?.hasSuffix(".onion"), true)
        XCTAssertTrue(posts[0].2.hasPrefix("diag-"), "a circuit of its own")
    }

    // MARK: The notice and the switch

    func testNothingIsKeptBeforeTheNoticeHasBeenSeen() {
        let r = reports()
        XCTAssertFalse(r.record(good))
        XCTAssertEqual(r.state.count, 0)
        r.markSeen()
        XCTAssertTrue(r.record(good))
    }

    func testTurningItOffDeletesEverythingWaitingAndKeepsNothingAfter() {
        let r = reports()
        r.markSeen()
        for _ in 0..<5 { r.record(good) }
        clock = clock.addingTimeInterval(8 * 3600)
        r.record(good)
        _ = r.envelopeText
        XCTAssertEqual(r.state.count, 6)
        r.setOn(false)
        XCTAssertEqual(r.state.count, 0)
        XCTAssertFalse(r.state.on)
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.appendingPathComponent("queue.json").path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.appendingPathComponent("queue.jsonl").path))
        XCTAssertFalse(r.record(good))
        r.flushIfDue()
        XCTAssertTrue(posts.isEmpty)
        // and it stays off across a launch
        let again = reports()
        XCTAssertFalse(again.state.on)
        XCTAssertEqual(again.state.count, 0)
        XCTAssertFalse(again.record(good))
        again.setOn(true)
        XCTAssertTrue(again.record(good))
    }

    func testDeleteEmptiesTheQueueAndLeavesTheSwitchOn() {
        let r = reports()
        r.markSeen()
        r.record(good)
        r.clear()
        XCTAssertEqual(r.state.count, 0)
        XCTAssertTrue(r.state.on)
    }

    func testTheQueueIsBoundedAndKeepsTheNewestAcrossALaunch() {
        let r = reports()
        r.markSeen()
        for i in 0..<(Diagnostics.capacity + 50) { r.record(["step": "mint.info", "ms": i, "outcome": "ok"]) }
        // (Build 33) past the cap the oldest go down to `trimSlack` below it at once, then the queue fills again
        let kept = Diagnostics.capacity - Diagnostics.trimSlack + 49
        XCTAssertEqual(r.state.count, kept)
        XCTAssertLessThanOrEqual(r.state.count, Diagnostics.capacity)
        XCTAssertEqual(r.waiting.last?.ms, DiagnosticsSchema.roundMs(Diagnostics.capacity + 49))
        let again = reports()
        XCTAssertEqual(again.state.count, kept)
        XCTAssertEqual(again.waiting, r.waiting)
    }

    // MARK: Nothing but the list

    /// Every way a private thing could ride along: each is refused whole.
    func testAnythingNotOnTheListIsRefusedWhole() {
        let r = reports()
        r.markSeen()
        var hostile: [[String: Any]] = []
        func with(_ k: String, _ v: Any) -> [String: Any] { var g = good; g[k] = v; return g }
        // fields that are not on the list
        for extra in ["amount", "sats", "mintUrl", "host", "key", "token", "invoice", "cardId", "name", "note",
                      "error", "message", "ip", "at", "time", "hour", "net", "stack", "file"] {
            hostile.append(with(extra, extra == "amount" ? 2100 : "x"))
        }
        // values that are not on their lists
        hostile += [
            with("step", "mint.swap https://mint.minibits.cash"), with("step", "Mint.Swap"), with("step", ""),
            with("outcome", "ok: paid 2,100 sat"), with("outcome", "OK"),
            with("code", "connection reset by 203.0.113.9"), with("code", "The mint said: token already spent"),
            with("code", "cashuBo2FteCJodHRwczovL21pbnQ"), with("code", "lnbc21u1pjexample"), with("code", "6A8F"),
            with("code", "sw.6A8G"), with("code", "http.2100"),
            with("mint", "mint.minibits.cash"), with("mint", "https://forge.flashapp.me"), with("mint", "Bob's mint"),
            with("card", "04a1b2c3d4e5f6"), with("card", "2.3.1"),
            with("counts", ["amount": 2100]), with("counts", ["pieces": "21"]), with("counts", ["pieces": true]),
            with("counts", ["pieces": -1]), with("counts", "pieces 21"), with("counts", ["pieces": 21, "sats": 5]),
            with("ms", "5635"), with("ms", true), with("ms", -1), with("ms", 1e12), with("ms", Double.nan),
            with("ms", DiagnosticsSchema.longestMs + 1),
            // (Build 32) a race's saved time: a whole number of ms within the hour, nothing else
            with("saved", "1-499"), with("saved", -1), with("saved", true), with("saved", 1.5e12), with("saved", DiagnosticsSchema.longestMs + 1),
            with("counts", ["writes": "7"]), with("counts", ["relays": -2]), with("card", "3.4"), with("card", "3.x"),
            with("code", "race.third"), with("step", "store.read"),
        ]
        // a missing required field
        for k in ["step", "ms", "outcome"] { var g = good; g.removeValue(forKey: k); hostile.append(g) }
        for g in hostile {
            XCTAssertFalse(r.record(g), "\(g)")
        }
        XCTAssertEqual(r.state.count, 0)
    }

    /// The bridge's own fields are dropped, not refused: a page's message carries them.
    func testTheBridgesOwnFieldsAreNotTheEvents() {
        let r = reports()
        r.markSeen()
        var g = good
        g["action"] = "betaStep"; g["id"] = "b123"; g["w"] = 4; g["wg"] = "g"; g["dl"] = 99
        XCTAssertTrue(r.record(g))
        XCTAssertEqual(Set(r.waiting[0].wire.keys), ["step", "ms", "outcome", "code", "counts", "mint", "hour", "net"])
    }

    /// What goes out, read back as the collector would: these keys, these values, nothing else.
    func testTheBatchCarriesOnlyListedKeysAndValues() throws {
        // and what the phone says of itself is held to its own shapes
        let r = reports(phone: "Alice's iPhone 15", build: "27 (beta, 203.0.113.9)", ios: "26.1.2")
        r.markSeen()
        let steps = Array(DiagnosticsSchema.steps).sorted()
        let codes = Array(DiagnosticsSchema.codes).sorted()
        for i in 0..<40 {
            r.record(["step": steps[i % steps.count], "ms": 1234 + i * 977, "outcome": ["ok", "refused", "failed", "cut"][i % 4],
                      "code": codes[i % codes.count], "mint": ["forge", "minibits", "macadamia", "other"][i % 4],
                      "card": "2.3", "counts": ["pieces": i, "retries": i % 9]])
        }
        clock = clock.addingTimeInterval(7 * 3600)
        r.flushIfDue()
        XCTAssertEqual(posts.count, 1)
        let body = posts[0].1
        let top = try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? [String: Any])
        XCTAssertEqual(Set(top.keys), ["v", "batch", "tag", "build", "ios", "phone", "platform", "pow", "events", "pad"])
        XCTAssertEqual(top["build"] as? String, "other")
        XCTAssertEqual(top["ios"] as? String, "other")
        XCTAssertEqual(top["phone"] as? String, "other")
        XCTAssertEqual(top["platform"] as? String, "ios")
        XCTAssertEqual(top["v"] as? Int, 1)
        XCTAssertNotNil((top["batch"] as? String)?.range(of: "^[0-9a-f]{16}$", options: .regularExpression))
        XCTAssertNotNil((top["tag"] as? String)?.range(of: "^[0-9a-f]{16}$", options: .regularExpression))
        XCTAssertTrue((top["pad"] as? String)?.allSatisfy { $0 == "0" } ?? false)
        let events = try XCTUnwrap(top["events"] as? [[String: Any]])
        XCTAssertEqual(events.count, 40)
        for e in events {
            XCTAssertTrue(Set(e.keys).isSubset(of: ["step", "ms", "outcome", "code", "counts", "mint", "card", "hour", "net"]))
            XCTAssertTrue(DiagnosticsSchema.steps.contains(e["step"] as? String ?? ""))
            XCTAssertTrue(DiagnosticsSchema.outcomes.contains(e["outcome"] as? String ?? ""))
            XCTAssertTrue(DiagnosticsSchema.codes.contains(e["code"] as? String ?? ""))
            XCTAssertTrue(DiagnosticsSchema.mints.contains(e["mint"] as? String ?? ""))
            XCTAssertTrue(DiagnosticsSchema.cards.contains(e["card"] as? String ?? ""))
            XCTAssertTrue(DiagnosticsSchema.nets.contains(e["net"] as? String ?? ""))
            XCTAssertNotNil((e["hour"] as? String)?.range(of: "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:00Z$",
                                                            options: .regularExpression), "an hour, never a minute")
            let ms = try XCTUnwrap(e["ms"] as? Int)
            XCTAssertEqual(ms, DiagnosticsSchema.roundMs(ms), "two significant figures")
            for (k, v) in try XCTUnwrap(e["counts"] as? [String: String]) {
                XCTAssertTrue(DiagnosticsSchema.countNames.contains(k))
                XCTAssertTrue(DiagnosticsSchema.bands.contains(v))
            }
        }
        // nothing local rides along
        let text = String(decoding: body, as: UTF8.self)
        for never in ["sendAfter", "\"id\"", "Alice", "203.0.113.9", "beta,"] {
            XCTAssertFalse(text.contains(never), never)
        }
    }

    func testABatchIsExactlyOneBlockAndCarriesAProofOfWork() throws {
        let r = reports()
        r.markSeen()
        r.record(good)
        clock = clock.addingTimeInterval(7 * 3600)
        r.flushIfDue()
        XCTAssertEqual(posts.last?.1.count, Diagnostics.smallBlock)
        let top = try XCTUnwrap(JSONSerialization.jsonObject(with: posts[0].1) as? [String: Any])
        let batch = try XCTUnwrap(top["batch"] as? String), pow = try XCTUnwrap(top["pow"] as? String)
        let digest = SHA256.hash(data: Data("foxy-beta-1:\(batch):\(pow)".utf8))
        XCTAssertGreaterThanOrEqual(Diagnostics.leadingZeroBits(digest), Diagnostics.powBits)

        // a full batch is the large block, and what does not fit waits
        let events = (0..<Diagnostics.batchMost).compactMap { i in
            DiagnosticsEvent.make(["step": "card.load.write", "ms": 5635 + i, "outcome": "failed", "code": "nfc.session_ended",
                            "mint": "macadamia", "card": "2.3", "counts": ["pieces": 30, "outputs": 9, "inputs": 9,
                                                                           "retries": 9, "tries": 9, "taps": 9]],
                           net: "cellular", now: clock, delayHours: 1, id: "x\(i)")
        }
        let (body, carried) = Diagnostics.batch(events, tag: "0123456789abcdef", batchId: "fedcba9876543210",
                                                build: "27", ios: "26", phone: "iPhone17,1")
        // (Build 33) a full batch is the 64 KB block now, and what does not fit waits
        XCTAssertEqual(body.count, Diagnostics.hugeBlock)
        XCTAssertGreaterThan(carried.count, 0)
        XCTAssertLessThanOrEqual(carried.count, events.count)
        // and one that fits in 16 KB still goes in 16 KB, as Build 32's did
        let (mid, _) = Diagnostics.batch(Array(events.prefix(60)), tag: "0123456789abcdef", batchId: "fedcba9876543210",
                                         build: "27", ios: "26", phone: "iPhone17,1")
        XCTAssertEqual(mid.count, Diagnostics.largeBlock)
    }

    // MARK: Late, spaced, and kept until taken

    func testAnEventWaitsAtLeastAnHourAndBatchesAreFiveMinutesApart() {
        let r = reports()
        r.markSeen()
        r.record(good)
        let e = r.waiting[0]
        let hourNow = Int(clock.timeIntervalSince1970 / 3600)
        XCTAssertTrue((hourNow + 1...hourNow + 6).contains(e.sendAfter))
        clock = clock.addingTimeInterval(30 * 60)
        r.flushIfDue()
        XCTAssertTrue(posts.isEmpty, "not within the hour it happened")
        clock = clock.addingTimeInterval(7 * 3600)
        r.flushIfDue()
        XCTAssertEqual(posts.count, 1)
        XCTAssertEqual(timeouts, [Diagnostics.frontTimeout])
        XCTAssertEqual(r.state.count, 0, "taken, so gone")
        // a try the collector refused counts for the five minutes, and holds the rest of its stretch
        r.record(good)
        clock = clock.addingTimeInterval(7 * 3600)
        collectorTakes = false
        r.flushIfDue()
        XCTAssertEqual(posts.count, 2)
        collectorTakes = true
        clock = clock.addingTimeInterval(Diagnostics.spacing)
        r.newStretch()
        r.flushIfDue()
        XCTAssertEqual(posts.count, 2, "a refusal: not before the next clock hour (the collector's caps are by the hour)")
        clock = Date(timeIntervalSince1970: (floor(clock.timeIntervalSince1970 / 3600) + 1) * 3600)
        r.newStretch()
        r.flushIfDue()
        XCTAssertEqual(posts.count, 3, "the next clock hour")
        XCTAssertEqual(posts[1].1, posts[2].1, "the same batch: a refused one was not kept, nothing is lost")
        XCTAssertEqual(r.state.count, 0)
    }

    /// Build 29: a batch that never reached the collector (Tor left the network as Foxy was put away) is not a try: the next
    /// chance sends it, not an hour on. One the collector answered and refused still waits the hour.
    func testABatchThatNeverReachedTheCollectorIsTriedAtTheNextChance() {
        let r = reports()
        r.markSeen()
        r.record(good)
        clock = clock.addingTimeInterval(7 * 3600)
        unreachable = true
        r.flushIfDue()
        XCTAssertEqual(posts.count, 1)
        XCTAssertEqual(r.state.count, 1, "kept")
        unreachable = false
        clock = clock.addingTimeInterval(60)
        var went: Bool?
        r.flushIfDue { went = $0 }
        XCTAssertEqual(posts.count, 1, "not again in the same stretch")
        r.newStretch()
        r.flushIfDue { went = $0 }
        XCTAssertEqual(posts.count, 2, "a minute on, at the next return, it is tried again")
        XCTAssertEqual(went, true)
        XCTAssertEqual(r.state.count, 0, "and taken")
        // the hour now runs from the one that reached the collector
        r.record(good)
        clock = clock.addingTimeInterval(60)
        r.flushIfDue()
        XCTAssertEqual(posts.count, 2, "at most once in five minutes after one that went")
        // and across a launch: what is saved is the hour of the one that went, not of the one that never did
        let later = reports()
        clock = clock.addingTimeInterval(7 * 3600)
        later.flushIfDue()
        XCTAssertEqual(posts.count, 3)
    }

    /// (Build 32, the keeper's 2026-12-04 decision, which replaces red team L3's three-then-the-hour) An onion that cannot be
    /// reached is tried once a stretch, at every coming to the front and every put-away, and never starts a wait.
    func testAnUnreachedOnionIsTriedOnceAStretchAndNeverWaitsAnHour() {
        let r = reports()
        r.markSeen()
        r.record(good)
        clock = clock.addingTimeInterval(7 * 3600)
        unreachable = true
        for n in 1...6 {
            r.newStretch()
            r.flushIfDue()
            r.flushIfDue()
            XCTAssertEqual(posts.count, n, "stretch \(n): one try, not two")
            clock = clock.addingTimeInterval(30)
        }
        XCTAssertEqual(r.state.count, 1, "kept whole")
        unreachable = false
        r.newStretch()
        r.flushIfDue()
        XCTAssertEqual(posts.count, 7)
        XCTAssertEqual(r.state.count, 0, "taken")
        XCTAssertEqual(Set(posts.map { $0.1 }).count, 1, "the same batch each time: nothing of it ever went")
    }

    func testARefusedBatchIsKeptForLater() {
        let r = reports()
        r.markSeen()
        r.record(good)
        collectorTakes = false
        clock = clock.addingTimeInterval(7 * 3600)
        r.flushIfDue()
        XCTAssertEqual(posts.count, 1)
        XCTAssertEqual(r.state.count, 1)
    }

    func testTheTagIsRandomAndNewEachWeek() throws {
        let r = reports()
        r.markSeen()
        func tagSent() throws -> String {
            r.record(good)
            clock = clock.addingTimeInterval(7 * 3600)
            r.flushIfDue()
            let top = try XCTUnwrap(JSONSerialization.jsonObject(with: posts.last!.1) as? [String: Any])
            return try XCTUnwrap(top["tag"] as? String)
        }
        let a = try tagSent()
        let b = try tagSent()
        XCTAssertEqual(a, b, "the same within a week")
        clock = clock.addingTimeInterval(7 * 86400)
        let c = try tagSent()
        XCTAssertNotEqual(a, c, "a new one the next week")
    }

    // MARK: The shapes

    func testCountsAreBandedAndTimesRounded() {
        XCTAssertEqual(DiagnosticsSchema.band("pieces", 0), "0")
        XCTAssertEqual(DiagnosticsSchema.band("pieces", 4), "1-4")
        XCTAssertEqual(DiagnosticsSchema.band("pieces", 5), "5-12")
        XCTAssertEqual(DiagnosticsSchema.band("pieces", 21), "13-24")
        XCTAssertEqual(DiagnosticsSchema.band("pieces", 2100), "25+")
        XCTAssertEqual(DiagnosticsSchema.band("retries", 2), "2")
        XCTAssertEqual(DiagnosticsSchema.band("retries", 5), "4-6")
        XCTAssertEqual(DiagnosticsSchema.band("retries", 2100), "7+")
        XCTAssertEqual(DiagnosticsSchema.roundMs(5635), 5600)
        XCTAssertEqual(DiagnosticsSchema.roundMs(87), 87)
        XCTAssertEqual(DiagnosticsSchema.roundMs(155), 160)
        XCTAssertEqual(DiagnosticsSchema.roundMs(123_456), 120_000)
        XCTAssertEqual(DiagnosticsSchema.hour(of: Date(timeIntervalSince1970: 1_794_674_399)), "2026-11-14T16:00Z")
    }

    func testMintsAreNamedOnlyWhenShippedAndRequestsByWhatTheyAsk() {
        XCTAssertEqual(DiagnosticsSchema.mintName(host: "mint.minibits.cash"), "minibits")
        XCTAssertEqual(DiagnosticsSchema.mintName(host: "FORGE.flashapp.me"), "forge")
        XCTAssertEqual(DiagnosticsSchema.mintName(host: "testnut.cashu.space"), "other")
        XCTAssertEqual(DiagnosticsSchema.mintName(host: "my-own-mint.example"), "other")
        XCTAssertEqual(DiagnosticsSchema.mintStep(path: "/Bitcoin/v1/swap"), "mint.swap")
        XCTAssertEqual(DiagnosticsSchema.mintStep(path: "/v1/mint/quote/bolt11/q0Xyz"), "mint.quote.mint")
        XCTAssertEqual(DiagnosticsSchema.mintStep(path: "/v1/melt/bolt11"), "mint.melt")
        XCTAssertEqual(DiagnosticsSchema.mintStep(path: "/v1/keys/00abcdef"), "mint.keys")
        XCTAssertEqual(DiagnosticsSchema.mintStep(path: "/v1/keysets"), "mint.keysets")
        XCTAssertEqual(DiagnosticsSchema.mintStep(path: "/somewhere/else"), "mint.other")
        XCTAssertTrue(DiagnosticsSchema.fromDiary("200") == ("ok", "http.200"))
        XCTAssertTrue(DiagnosticsSchema.fromDiary("429") == ("refused", "http.429"))
        XCTAssertTrue(DiagnosticsSchema.fromDiary("418") == ("refused", "http.other"))
        XCTAssertTrue(DiagnosticsSchema.fromDiary("failed: timeout [-1001] · tor ready") == ("failed", "timeout"))
        XCTAssertTrue(DiagnosticsSchema.fromDiary("failed: error [NSPOSIXErrorDomain 54]") == ("failed", "other"))
        XCTAssertTrue(DiagnosticsSchema.fromDiary("not sent (Foxy put away)") == ("cut", "put_away"))
        XCTAssertTrue(DiagnosticsSchema.fromDiary("anything at all from 203.0.113.9") == ("failed", "other"))
        for step in DiagnosticsSchema.steps where step.hasPrefix("mint.") { XCTAssertTrue(DiagnosticsSchema.steps.contains(step)) }
        XCTAssertEqual(DiagnosticsSchema.phoneField("iPhone17,1"), "iPhone17,1")
        XCTAssertEqual(DiagnosticsSchema.phoneField("iPhone of Bob"), "other")
    }

    // MARK: Build 32

    /// Every new step, code, count and the `saved` field is kept, banded, and goes out as the collector expects.
    func testBuild32StepsCountsAndSavedAreKeptAndBanded() throws {
        let r = reports()
        r.markSeen()
        let given: [[String: Any]] = [
            ["step": "pay.tap", "ms": 4210, "outcome": "ok"],
            ["step": "receive.ln", "ms": 12_345, "outcome": "ok", "counts": ["checks": 5]],
            ["step": "card.pay", "ms": 6100, "outcome": "cut", "counts": ["sheets": 2, "taps": 3], "card": "3.3"],
            ["step": "card.pickup", "ms": 9100, "outcome": "ok", "counts": ["sheets": 2, "taps": 2], "card": "3.0"],
            ["step": "deliver.id", "ms": 3_600_000, "outcome": "ok", "counts": ["relays": 4]],
            ["step": "deliver.qr", "ms": 61_000, "outcome": "cut", "counts": ["relays": 2]],
            ["step": "mint.race", "ms": 930, "outcome": "ok", "code": "race.twin", "mint": "forge", "saved": 1234],
            ["step": "mint.race", "ms": 800, "outcome": "ok", "code": "race.first", "mint": "other", "saved": 0],
            ["step": "mint.race", "ms": 4400, "outcome": "ok", "code": "race.second", "mint": "minibits", "saved": 30_000],
            ["step": "store.write", "ms": 41, "outcome": "ok", "counts": ["writes": 8]],
            ["step": "tor.return", "ms": 7300, "outcome": "ok", "code": "via.direct", "counts": ["nudges": 1]],
            ["step": "tap.ble.deliver", "ms": 380, "outcome": "failed", "code": "timeout"],
            ["step": "clock.header", "ms": 2200, "outcome": "ok"],
            ["step": "price.fetch", "ms": 1500, "outcome": "failed", "code": "timeout"],
            ["step": "app.page.reload", "ms": 3100, "outcome": "ok"],
            ["step": "card.read", "ms": 700, "outcome": "ok", "card": "3.1"],
            ["step": "card.read", "ms": 700, "outcome": "ok", "card": "3.2"],
        ]
        for g in given { XCTAssertTrue(r.record(g), "\(g)") }
        let w = r.waiting
        XCTAssertEqual(w.count, given.count)
        XCTAssertEqual(w[1].counts, ["checks": "4-6"])
        XCTAssertEqual(w[2].counts, ["sheets": "2", "taps": "3"])
        XCTAssertEqual(w[6].saved, "500-1999")
        XCTAssertEqual(w[7].saved, "0")
        XCTAssertEqual(w[8].saved, "5000+")
        XCTAssertEqual(w[9].counts, ["writes": "7-9"])
        XCTAssertEqual(w[10].counts, ["nudges": "1"])
        XCTAssertEqual(w[6].wireText, "{\"code\":\"race.twin\",\"hour\":\"2026-11-14T16:00Z\",\"mint\":\"forge\",\"ms\":930,\"net\":\"wifi\",\"outcome\":\"ok\",\"saved\":\"500-1999\",\"step\":\"mint.race\"}")
        XCTAssertNil(w[0].saved)
        XCTAssertFalse(w[0].wireText.contains("saved"), "no saved where none was given")
        // and the batch carries them
        clock = clock.addingTimeInterval(7 * 3600)
        r.flushIfDue()
        XCTAssertEqual(posts.count, 1)
        let top = try XCTUnwrap(JSONSerialization.jsonObject(with: posts[0].1) as? [String: Any])
        let events = try XCTUnwrap(top["events"] as? [[String: Any]])
        XCTAssertEqual(events.count, given.count)
        for e in events {
            XCTAssertTrue(Set(e.keys).isSubset(of: ["step", "ms", "outcome", "code", "counts", "mint", "card", "saved", "hour", "net"]))
            if let sv = e["saved"] { XCTAssertTrue(DiagnosticsSchema.savedBands.contains(sv as? String ?? "")) }
            for (_, v) in (e["counts"] as? [String: String]) ?? [:] { XCTAssertTrue(DiagnosticsSchema.bands.contains(v)) }
        }
    }

    func testBuild32Bands() {
        XCTAssertEqual(DiagnosticsSchema.band("writes", 0), "0")
        XCTAssertEqual(DiagnosticsSchema.band("writes", 3), "3")
        XCTAssertEqual(DiagnosticsSchema.band("writes", 5), "4-6")
        XCTAssertEqual(DiagnosticsSchema.band("writes", 8), "7-9")
        XCTAssertEqual(DiagnosticsSchema.band("writes", 12), "10-14")
        XCTAssertEqual(DiagnosticsSchema.band("writes", 40), "15+")
        XCTAssertEqual(DiagnosticsSchema.band("checks", 40), "7+")
        XCTAssertEqual(DiagnosticsSchema.savedBand(0), "0")
        XCTAssertEqual(DiagnosticsSchema.savedBand(499), "1-499")
        XCTAssertEqual(DiagnosticsSchema.savedBand(500), "500-1999")
        XCTAssertEqual(DiagnosticsSchema.savedBand(4999), "2000-4999")
        XCTAssertEqual(DiagnosticsSchema.savedBand(5000), "5000+")
        for n in [0, 1, 499, 500, 1999, 2000, 4999, 5000, 3_600_000] { XCTAssertTrue(DiagnosticsSchema.savedBands.contains(DiagnosticsSchema.savedBand(n))) }
        for n in 0...40 { XCTAssertTrue(DiagnosticsSchema.bands.contains(DiagnosticsSchema.band("writes", n))) }
    }

    /// (The keeper, 2026-12-04, board d9, option A) Long steps past ten seconds go as the floor of a doubling band; under ten
    /// seconds, and every other step, as fine as before. Every floor is a two-figure number, so the collector's check takes it.
    func testLongStepsGoInDoublingBandsPastTenSeconds() throws {
        XCTAssertTrue(DiagnosticsSchema.longStepsInBands, "the keeper decided: on")
        XCTAssertEqual(DiagnosticsSchema.logBandFloorsMs,
                       [10_000, 20_000, 40_000, 80_000, 160_000, 320_000, 640_000, 1_300_000, 2_600_000, 3_600_000])
        // a long step past ten seconds: its band's floor
        XCTAssertEqual(DiagnosticsSchema.msFor(step: "receive.ln", ms: 34_123), 20_000)
        XCTAssertEqual(DiagnosticsSchema.msFor(step: "receive.ln", ms: 10_000), 10_000)
        XCTAssertEqual(DiagnosticsSchema.msFor(step: "deliver.qr", ms: 61_000), 40_000)
        XCTAssertEqual(DiagnosticsSchema.msFor(step: "card.pay", ms: 79_999), 40_000)
        XCTAssertEqual(DiagnosticsSchema.msFor(step: "card.pickup", ms: 80_000), 80_000)
        XCTAssertEqual(DiagnosticsSchema.msFor(step: "deliver.id", ms: 1_299_999), 640_000)
        XCTAssertEqual(DiagnosticsSchema.msFor(step: "deliver.id", ms: 2_599_999), 1_300_000)
        XCTAssertEqual(DiagnosticsSchema.msFor(step: "deliver.id", ms: 3_599_999), 2_600_000)
        XCTAssertEqual(DiagnosticsSchema.msFor(step: "deliver.id", ms: DiagnosticsSchema.longestMs), DiagnosticsSchema.longestMs)
        // a long step under ten seconds: as fine as any step
        XCTAssertEqual(DiagnosticsSchema.msFor(step: "pay.tap", ms: 4_210), 4_200)
        XCTAssertEqual(DiagnosticsSchema.msFor(step: "pay.tap", ms: 9_949), 9_900)
        XCTAssertEqual(DiagnosticsSchema.msFor(step: "pay.tap", ms: 450), 450)
        XCTAssertEqual(DiagnosticsSchema.msFor(step: "card.pickup", ms: 999), 1_000)
        // a short step is never banded, however long
        XCTAssertEqual(DiagnosticsSchema.msFor(step: "mint.swap", ms: 34_123), 34_000)
        XCTAssertEqual(DiagnosticsSchema.msFor(step: "tor.bootstrap", ms: 61_234), 61_000)
        // the switch still says what off would do
        XCTAssertEqual(DiagnosticsSchema.msFor(step: "receive.ln", ms: 34_123, inBands: false), 34_000)
        for f in DiagnosticsSchema.logBandFloorsMs { XCTAssertEqual(DiagnosticsSchema.roundMs(f), f, "\(f) is a two-figure number") }
        for f in DiagnosticsSchema.logBandFloorsMs.dropLast(2) { XCTAssertEqual(DiagnosticsSchema.logBandMs(f), f) }
        for st in DiagnosticsSchema.longSteps { XCTAssertTrue(DiagnosticsSchema.steps.contains(st)) }
        // and as kept and sent
        let r = reports()
        r.markSeen()
        r.record(["step": "receive.ln", "ms": 34_123, "outcome": "ok"])
        r.record(["step": "pay.tap", "ms": 4_210, "outcome": "ok"])
        r.record(["step": "mint.swap", "ms": 34_123, "outcome": "ok"])
        XCTAssertEqual(r.waiting.map { $0.ms }, [20_000, 4_200, 34_000])
        clock = clock.addingTimeInterval(7 * 3600)
        r.flushIfDue()
        let top = try XCTUnwrap(JSONSerialization.jsonObject(with: posts[0].1) as? [String: Any])
        // (sent in step order, M14 a: mint.swap, pay.tap, receive.ln)
        XCTAssertEqual((top["events"] as? [[String: Any]])?.compactMap { $0["ms"] as? Int }, [34_000, 4_200, 20_000])
    }

    /// A queue kept by Build 31 (no `saved` anywhere) is read back whole by Build 32.
    func testAnEarlierBuildsQueueIsStillRead() throws {
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let old = #"[{"id":"0011223344556677","step":"mint.swap","ms":5600,"outcome":"ok","code":"http.200","mint":"minibits","hour":"2026-11-14T16:00Z","net":"wifi","sendAfter":498520}]"#
        try Data(old.utf8).write(to: dir.appendingPathComponent("queue.json"))
        try Data(#"{"off":false,"seen":true}"#.utf8).write(to: dir.appendingPathComponent("state.json"))
        let r = reports()
        XCTAssertEqual(r.waiting.count, 1)
        XCTAssertNil(r.waiting[0].saved)
    }

    /// Red team 2026-11-23: switched off while a batch is out, the queue's file is not written again when the collector
    /// takes that batch.
    func testSwitchedOffWhileABatchIsOutLeavesNoQueueFile() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("beta-off-" + UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        var clock = Date(timeIntervalSince1970: 1_794_672_000)
        var counter: UInt8 = 0
        let env = Diagnostics.Env(enabled: true, build: "27", ios: "26", phone: "iPhone17,1",
                                  network: { "wifi" }, torUp: { true }, now: { clock },
                                  random: { n in (0..<n).map { _ in counter &+= 37; return counter } })
        var held: ((Diagnostics.Outcome) -> Void)?
        let onion = "http://" + String(repeating: "a", count: 52) + "abcd.onion/r"
        let r = Diagnostics(dir: dir, env: env, destination: onion) { _, _, _, _, done in held = done }
        r.markSeen()
        XCTAssertTrue(r.record(["step": "mint.swap", "ms": 5635, "outcome": "ok", "code": "http.200",
                                "mint": "minibits", "counts": ["pieces": 21, "outputs": 3]]))
        clock = clock.addingTimeInterval(8 * 3600)
        r.flushIfDue()
        XCTAssertNotNil(held, "a batch is in flight")
        r.setOn(false)
        for q in [dir.appendingPathComponent("queue.json"), dir.appendingPathComponent("queue.jsonl")] {
            XCTAssertFalse(FileManager.default.fileExists(atPath: q.path), "off deletes the queue")
        }
        held?(.took)
        for q in [dir.appendingPathComponent("queue.json"), dir.appendingPathComponent("queue.jsonl")] {
            XCTAssertFalse(FileManager.default.fileExists(atPath: q.path), "and the batch taken after it writes none")
        }
    }

    // MARK: Build 32: sent as Foxy is put away, made ahead, never an hour's wait

    /// The batch is made ahead (`prepare`): the put-away's try sends exactly it, within its give-up, and the steps go.
    func testThePutAwaySendsTheBatchMadeAhead() throws {
        let r = reports()
        r.markSeen()
        r.record(good)
        clock = clock.addingTimeInterval(7 * 3600)
        XCTAssertFalse(r.hasPrepared)
        r.prepare()
        XCTAssertTrue(r.hasPrepared, "made ahead, proof of work and all")
        XCTAssertTrue(posts.isEmpty, "making it sends nothing")
        r.newStretch()
        XCTAssertTrue(r.wantsBackgroundSend())
        var outcome: Diagnostics.Outcome??
        r.flushInBackground(timeout: Diagnostics.backgroundGiveUp) { outcome = $0 }
        XCTAssertEqual(outcome, .some(.took))
        XCTAssertEqual(posts.count, 1)
        XCTAssertEqual(timeouts, [Diagnostics.backgroundGiveUp])
        XCTAssertEqual(posts[0].1.count, Diagnostics.smallBlock)
        let top = try XCTUnwrap(JSONSerialization.jsonObject(with: posts[0].1) as? [String: Any])
        let batch = try XCTUnwrap(top["batch"] as? String), pow = try XCTUnwrap(top["pow"] as? String)
        XCTAssertGreaterThanOrEqual(Diagnostics.leadingZeroBits(SHA256.hash(data: Data("foxy-beta-1:\(batch):\(pow)".utf8))),
                                    Diagnostics.powBits)
        XCTAssertEqual(r.state.count, 0)
        XCTAssertFalse(r.hasPrepared, "a batch taken is not sent again")
        // nothing waiting: the put-away asks iOS for nothing
        clock = clock.addingTimeInterval(Diagnostics.spacing)
        r.newStretch()
        XCTAssertFalse(r.wantsBackgroundSend())
        r.flushInBackground { outcome = $0 }
        XCTAssertEqual(outcome, .some(nil))
        XCTAssertEqual(posts.count, 1)
    }

    /// The give-up (or Tor gone) before the batch went: kept whole, the same batch next time, nothing counted as sent, no wait.
    func testAPutAwayOutOfTimeKeepsTheBatchWhole() {
        let r = reports()
        r.markSeen()
        for _ in 0..<3 { r.record(good) }
        clock = clock.addingTimeInterval(7 * 3600)
        r.prepare()
        unreachable = true
        r.newStretch()
        var outcome: Diagnostics.Outcome??
        r.flushInBackground { outcome = $0 }
        XCTAssertEqual(outcome, .some(.unreachable))
        XCTAssertEqual(r.state.count, 3, "nothing lost")
        XCTAssertTrue(r.hasPrepared, "the batch kept whole, ready for the next chance")
        XCTAssertFalse(r.wantsBackgroundSend(), "not again in this put-away")
        // Foxy opened ten seconds later: tried at once, the same batch, and taken
        unreachable = false
        clock = clock.addingTimeInterval(10)
        r.newStretch()
        r.flushIfDue()
        XCTAssertEqual(posts.count, 2)
        XCTAssertEqual(posts[0].1, posts[1].1, "the same batch, the same number: the collector never saw it")
        XCTAssertEqual(r.state.count, 0)
    }

    /// A failure in front holds only that visit; the put-away tries again, and the next opening after a failed put-away too.
    func testAFailureDoesNotHoldTheNextPutAwayOrOpening() {
        let r = reports()
        r.markSeen()
        r.record(good)
        clock = clock.addingTimeInterval(7 * 3600)
        unreachable = true
        r.flushIfDue()                                   // in front: fails
        r.flushIfDue()                                   // a later route opening in the same visit: held
        XCTAssertEqual(posts.count, 1)
        clock = clock.addingTimeInterval(40)
        r.newStretch()                                   // put away
        XCTAssertTrue(r.wantsBackgroundSend())
        r.flushInBackground { _ in }
        XCTAssertEqual(posts.count, 2, "the put-away tries again")
        clock = clock.addingTimeInterval(120)
        r.newStretch()                                   // opened again two minutes later
        unreachable = false
        r.flushIfDue()
        XCTAssertEqual(posts.count, 3, "and the next opening too, not an hour on")
        XCTAssertEqual(r.state.count, 0)
        // a refused batch (or one that went with no answer) is made again with a new number: the collector may have it
        r.record(good)
        clock = clock.addingTimeInterval(7 * 3600)
        collectorTakes = false
        r.newStretch()
        r.flushIfDue()
        XCTAssertEqual(posts.count, 4)
        XCTAssertTrue(r.hasPrepared, "refused, kept whole")
        collectorTakes = true
        clock = Date(timeIntervalSince1970: (floor(clock.timeIntervalSince1970 / 3600) + 1) * 3600)
        r.newStretch()
        r.flushInBackground { _ in }
        XCTAssertEqual(posts.count, 5)
        XCTAssertEqual(posts[3].1, posts[4].1, "the same batch after the next clock hour")
        XCTAssertEqual(r.state.count, 0)
    }

    /// At most one batch in five minutes however often Foxy is switched in and out, and two the collector took a clock hour.
    func testFastSwitchingSendsAtMostOnceInFiveMinutes() {
        let r = reports()
        r.markSeen()
        for i in 0..<(Diagnostics.batchMost * 5 / 2) { r.record(["step": "mint.info", "ms": i, "outcome": "ok"]) }
        clock = clock.addingTimeInterval(7 * 3600)       // 23:00 UTC
        r.flushIfDue()
        XCTAssertEqual(posts.count, 1)
        // switched in and out every fifteen seconds for four and a half minutes
        for _ in 0..<18 {
            clock = clock.addingTimeInterval(15)
            r.newStretch()
            r.flushInBackground { _ in }
            r.newStretch()
            r.flushIfDue()
        }
        XCTAssertEqual(posts.count, 1, "none within five minutes")
        clock = clock.addingTimeInterval(Diagnostics.spacing - 18 * 15)
        r.newStretch()
        r.flushInBackground { _ in }
        XCTAssertEqual(posts.count, 2, "five minutes on")
        // the collector keeps two a tag in a clock hour: the third waits for the next hour
        clock = clock.addingTimeInterval(Diagnostics.spacing)
        r.newStretch()
        r.flushIfDue()
        XCTAssertEqual(posts.count, 2, "two taken this clock hour")
        clock = Date(timeIntervalSince1970: (floor(clock.timeIntervalSince1970 / 3600) + 1) * 3600)
        r.newStretch()
        r.flushIfDue()
        XCTAssertEqual(posts.count, 3, "the next clock hour")
        XCTAssertEqual(r.state.count, 0)
        XCTAssertEqual(Diagnostics.spacing, 300)
        XCTAssertEqual(Diagnostics.perClockHour, 2)
    }

    /// A batch made ahead stays right as steps are kept: a new step is never due yet, so it is the same batch, and the new step
    /// waits. A step it carries that is gone (DELETE) makes it wrong, and so does a new week.
    func testABatchMadeAheadStaysRightAsStepsArrive() throws {
        let r = reports()
        r.markSeen()
        r.record(good)
        clock = clock.addingTimeInterval(7 * 3600)
        r.prepare()
        XCTAssertTrue(r.hasPrepared)
        for _ in 0..<5 { r.record(["step": "mint.info", "ms": 120, "outcome": "ok"]) }
        XCTAssertTrue(r.hasPrepared, "steps kept later are not due, so the batch is still right")
        r.newStretch()
        r.flushInBackground { _ in }
        let top = try XCTUnwrap(JSONSerialization.jsonObject(with: posts[0].1) as? [String: Any])
        XCTAssertEqual((top["events"] as? [[String: Any]])?.count, 1, "the batch made ahead, as it was")
        XCTAssertEqual(r.state.count, 5, "the later steps wait for their own hour")
        // DELETE after making it: nothing of it may go
        clock = clock.addingTimeInterval(7 * 3600)
        r.prepare()
        XCTAssertTrue(r.hasPrepared)
        r.clear()
        XCTAssertFalse(r.hasPrepared)
        r.newStretch()
        r.flushIfDue()
        XCTAssertEqual(posts.count, 1, "nothing waiting, nothing sent")
        // the week turns: made again with the new week's tag
        r.record(good)
        clock = clock.addingTimeInterval(7 * 3600)
        r.prepare()
        XCTAssertTrue(r.hasPrepared)
        clock = clock.addingTimeInterval(7 * 86400)
        XCTAssertFalse(r.hasPrepared, "last week's tag never goes in a new week")
        r.newStretch()
        r.flushIfDue()
        XCTAssertEqual(posts.count, 2)
    }

    /// The put-away waits on a batch already out from the front, and hears how it ended, rather than sending a second.
    func testThePutAwayWaitsOnABatchAlreadyOut() {
        var held: ((Diagnostics.Outcome) -> Void)?
        var sent = 0
        let r = Diagnostics(dir: dir, env: env(), destination: onion) { _, _, _, _, done in sent += 1; held = done }
        r.markSeen()
        r.record(good)
        clock = clock.addingTimeInterval(7 * 3600)
        r.flushIfDue()
        XCTAssertEqual(sent, 1)
        r.newStretch()
        XCTAssertTrue(r.wantsBackgroundSend())
        var heard: Diagnostics.Outcome??
        r.flushInBackground { heard = $0 }
        XCTAssertEqual(sent, 1, "no second post")
        XCTAssertTrue(heard == nil, "not heard before it ends")
        held?(.took)
        XCTAssertEqual(heard, .some(.took))
        XCTAssertEqual(r.state.count, 0)
    }

    /// Open-time: a visit twenty seconds in sends what is due even when the last batch went ten minutes ago (it was an hour).
    func testAnOpeningSendsWithoutAnHoursWait() throws {
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let hourNow = Int(clock.timeIntervalSince1970 / 3600)
        let step = #"[{"id":"0011223344556677","step":"mint.swap","ms":5600,"outcome":"ok","hour":"2026-11-14T10:00Z","net":"wifi","sendAfter":\#(hourNow)}]"#
        try Data(step.utf8).write(to: dir.appendingPathComponent("queue.json"))
        let lastBatch = clock.timeIntervalSince1970 - 600
        try Data(#"{"off":false,"seen":true,"seenVersion":33,"lastTry":\#(lastBatch)}"#.utf8).write(to: dir.appendingPathComponent("state.json"))
        let r = reports()
        XCTAssertEqual(r.waiting.count, 1)
        r.flushIfDue()
        XCTAssertEqual(posts.count, 1, "ten minutes after the last batch, not an hour")
        XCTAssertEqual(r.state.count, 0)
    }

    #if !canImport(FoxyDiagnostics)
    /// The app's clocks: the front's try twenty seconds after Foxy comes to the front or Tor's route opens (not an hour), the
    /// batch made before it, and the put-away's give-up inside what iOS allows and before Tor leaves the network.
    func testTheAppsClocks() {
        XCTAssertEqual(Diagnostics.afterWake, 20)
        XCTAssertGreaterThan(Diagnostics.prepareAhead, 0)
        XCTAssertLessThan(Diagnostics.prepareAhead, Diagnostics.afterWake, "made before the try")
        XCTAssertGreaterThanOrEqual(Diagnostics.afterWake - Diagnostics.prepareAhead, 5, "and not in launch's first seconds")
        XCTAssertLessThan(Diagnostics.afterWake, Diagnostics.spacing)
        XCTAssertTrue((20...25).contains(Diagnostics.backgroundGiveUp), "about 25 s")
        XCTAssertLessThan(Diagnostics.backgroundGiveUp + Route.holdReserve, 30, "inside iOS's half minute, with Tor's reserve")
        XCTAssertLessThan(Diagnostics.backgroundGiveUp, Route.holdAtMost, "ends before Tor is taken off the network")
    }
    #endif

    // MARK: Build 32 review: a batch that went with no answer, refusals by the hour, stretches, the put-away's ways out

    /// (L3) A batch that went with no answer goes again as it is: the same number and body. The collector refuses a number
    /// it holds (a bare 400): a first 400 to it is not trusted (it may be an hourly refusal), and it goes once more after the
    /// next clock hour; a second 400 means it was kept: its steps go, never counted twice.
    func testABatchWithNoAnswerGoesAgainAsItIsAndA400ToItIsTaken() {
        let r = reports()
        r.markSeen()
        for _ in 0..<3 { r.record(good) }
        clock = clock.addingTimeInterval(7 * 3600)
        answers = [.answerLost]
        r.flushIfDue()
        XCTAssertEqual(r.state.count, 3, "kept: not known to be taken")
        XCTAssertTrue(r.hasPrepared)
        // a new step comes due meanwhile: the batch that may be held is never remade with it
        r.record(good)
        clock = clock.addingTimeInterval(7 * 3600)
        r.prepare()
        r.newStretch()
        answers = [.refused]
        r.flushInBackground { _ in }
        XCTAssertEqual(posts.count, 2)
        XCTAssertEqual(posts[0].1, posts[1].1, "the same number and body")
        XCTAssertEqual(r.state.count, 4, "a first 400 is not trusted: kept")
        clock = clock.addingTimeInterval(Diagnostics.spacing)
        r.newStretch()
        r.flushIfDue()
        XCTAssertEqual(posts.count, 2, "not in the same clock hour")
        clock = Date(timeIntervalSince1970: (floor(clock.timeIntervalSince1970 / 3600) + 1) * 3600)
        r.newStretch()
        answers = [.refused]
        r.flushIfDue()
        XCTAssertEqual(posts.count, 3)
        XCTAssertEqual(posts[1].1, posts[2].1, "once more, as it is")
        XCTAssertEqual(r.state.count, 1, "a second 400, an hour on, is read as seen: its three steps go, the later one waits")
        // and a 204 to the repeat: taken too
        r.record(good)
        clock = clock.addingTimeInterval(7 * 3600)
        r.newStretch()
        answers = [.answerLost]
        r.flushIfDue()
        clock = clock.addingTimeInterval(Diagnostics.spacing)
        r.newStretch()
        r.flushIfDue()
        XCTAssertEqual(posts[posts.count - 2].1, posts[posts.count - 1].1)
        XCTAssertEqual(r.state.count, 0)
    }

    /// (L3) Across a launch: a batch that had no answer, or was out when the app was ended, goes again as it is.
    func testABatchThatMayBeHeldGoesAgainAsItIsAfterALaunch() {
        var held: ((Diagnostics.Outcome) -> Void)?
        var bodies: [Data] = []
        let first = Diagnostics(dir: dir, env: env(), destination: onion) { _, body, _, _, done in bodies.append(body); held = done }
        first.markSeen()
        first.record(good)
        clock = clock.addingTimeInterval(7 * 3600)
        first.flushIfDue()
        XCTAssertNotNil(held, "out, and the app is ended here")
        // the next launch
        let again = reports()
        XCTAssertTrue(again.hasPrepared, "read back from its file")
        clock = clock.addingTimeInterval(Diagnostics.spacing)
        answers = [.refused]
        again.flushIfDue()
        XCTAssertEqual(posts.count, 1)
        XCTAssertEqual(posts[0].1, bodies[0], "the same number and body")
        XCTAssertEqual(again.state.count, 1, "a first 400: kept, and the doubt kept with it across a launch")
        let third = reports()
        clock = Date(timeIntervalSince1970: (floor(clock.timeIntervalSince1970 / 3600) + 1) * 3600)
        answers = [.refused]
        third.flushIfDue()
        XCTAssertEqual(posts.count, 2)
        XCTAssertEqual(posts[1].1, bodies[0])
        XCTAssertEqual(third.state.count, 0, "the second 400 to a batch that was out is read as seen")
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.appendingPathComponent("batch.json").path), "its file goes with it")
        // DELETE drops a held batch and its file too
        third.record(good)
        clock = clock.addingTimeInterval(7 * 3600)
        answers = [.answerLost]
        clock = clock.addingTimeInterval(Diagnostics.spacing)
        third.newStretch()
        third.flushIfDue()
        XCTAssertTrue(FileManager.default.fileExists(atPath: dir.appendingPathComponent("batch.json").path))
        third.clear()
        XCTAssertFalse(third.hasPrepared)
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.appendingPathComponent("batch.json").path))
    }

    /// (Re-review N2) A batch the collector may hold goes as it is whatever has changed since: a week turned, a step in it
    /// gone from the queue. Remade, it would carry a new number, and its steps could be kept twice.
    func testABatchThatMayBeHeldGoesAsItIsAcrossAWeekAndATrim() {
        let r = reports()
        r.markSeen()
        for _ in 0..<3 { r.record(good) }
        clock = clock.addingTimeInterval(7 * 3600)
        answers = [.answerLost]
        r.flushIfDue()
        // a week on, and more steps than the queue holds pushing the batch's own steps out
        clock = clock.addingTimeInterval(7 * 86400)
        for i in 0..<(Diagnostics.capacity + 1) { r.record(["step": "mint.info", "ms": i, "outcome": "ok"]) }
        clock = clock.addingTimeInterval(7 * 3600)
        r.prepare()
        XCTAssertTrue(r.hasPrepared)
        XCTAssertEqual(r.preparedBody, posts[0].1, "not remade")
        r.newStretch()
        r.flushIfDue()
        XCTAssertEqual(posts.count, 2)
        XCTAssertEqual(posts[0].1, posts[1].1, "the same body a week later")
    }

    /// (Re-review N2) The same batch with no answer twice is one batch for the clock hour, not two.
    func testARepeatedNoAnswerCountsOnceForTheHour() {
        let r = reports()
        r.markSeen()
        for i in 0..<(Diagnostics.batchMost * 3 / 2) { r.record(["step": "mint.info", "ms": i, "outcome": "ok"]) }
        clock = clock.addingTimeInterval(7 * 3600)       // 23:00
        answers = [.answerLost, .answerLost]
        r.flushIfDue()
        clock = clock.addingTimeInterval(Diagnostics.spacing)
        r.newStretch()
        r.flushIfDue()                                   // the same batch, no answer again: still one this hour
        XCTAssertEqual(posts.count, 2)
        clock = clock.addingTimeInterval(Diagnostics.spacing)
        r.newStretch()
        r.flushIfDue()                                   // the same batch, taken: still one
        XCTAssertEqual(posts.count, 3)
        XCTAssertEqual(r.state.count, Diagnostics.batchMost / 2)
        clock = clock.addingTimeInterval(Diagnostics.spacing)
        r.newStretch()
        r.flushIfDue()                                   // the second batch of the hour goes
        XCTAssertEqual(posts.count, 4)
        XCTAssertEqual(r.state.count, 0)
    }

    /// (Re-review) Only an exact 400 may be "seen": a 408, 413 or 5xx to a batch the collector may hold never drops it,
    /// and never counts as its first 400.
    func testOnlyAnExact400MayMeanSeen() {
        let r = reports()
        r.markSeen()
        r.record(good)
        clock = clock.addingTimeInterval(7 * 3600)
        answers = [.answerLost]
        r.flushIfDue()
        for _ in 0..<3 {
            clock = Date(timeIntervalSince1970: (floor(clock.timeIntervalSince1970 / 3600) + 1) * 3600)
            r.newStretch()
            answers = [.refusedOther]
            r.flushIfDue()
            XCTAssertEqual(r.state.count, 1, "the server's own error: kept")
        }
        clock = Date(timeIntervalSince1970: (floor(clock.timeIntervalSince1970 / 3600) + 1) * 3600)
        r.newStretch()
        answers = [.refused]
        r.flushIfDue()
        XCTAssertEqual(r.state.count, 1, "the first 400")
        clock = Date(timeIntervalSince1970: (floor(clock.timeIntervalSince1970 / 3600) + 1) * 3600)
        r.newStretch()
        r.flushIfDue()                                   // taken this time (204)
        XCTAssertEqual(r.state.count, 0)
        XCTAssertEqual(Set(posts.map { $0.1 }).count, 1, "one batch, one number, throughout")
    }

    /// (L2) A refusal is not a loss: the same batch after the next clock hour. And one that went with no answer counts for
    /// the clock hour's two, as the collector would count it if it kept it.
    func testRefusalsWaitForTheNextClockHourAndNoAnswerCountsForTheHour() {
        let r = reports()
        r.markSeen()
        for i in 0..<(Diagnostics.batchMost * 5 / 2) { r.record(["step": "mint.info", "ms": i, "outcome": "ok"]) }
        clock = clock.addingTimeInterval(7 * 3600)       // 23:00 UTC
        r.flushIfDue()                                   // taken: one this hour
        clock = clock.addingTimeInterval(Diagnostics.spacing)
        r.newStretch()
        answers = [.answerLost]
        r.flushIfDue()                                   // no answer: two this hour (perhaps)
        clock = clock.addingTimeInterval(Diagnostics.spacing)
        r.newStretch()
        r.flushIfDue()
        XCTAssertEqual(posts.count, 2, "a third would meet the collector's two a tag an hour")
        // a refusal near the hour's end: the next clock hour, same batch
        clock = Date(timeIntervalSince1970: (floor(clock.timeIntervalSince1970 / 3600) + 1) * 3600 - 30)  // 23:59:30
        XCTAssertEqual(r.state.count, Diagnostics.batchMost * 3 / 2)
        clock = clock.addingTimeInterval(30)             // 00:00
        r.newStretch()
        r.flushIfDue()                                   // the no-answer batch again, taken
        XCTAssertEqual(posts.count, 3)
        XCTAssertEqual(posts[1].1, posts[2].1)
        XCTAssertEqual(r.state.count, Diagnostics.batchMost / 2)
        clock = clock.addingTimeInterval(Diagnostics.spacing)
        r.newStretch()
        collectorTakes = false
        r.flushIfDue()
        XCTAssertEqual(posts.count, 4)
        XCTAssertEqual(r.state.count, Diagnostics.batchMost / 2, "refused: nothing lost")
        collectorTakes = true
        clock = clock.addingTimeInterval(20 * 60)
        r.newStretch()
        r.flushIfDue()
        XCTAssertEqual(posts.count, 4, "not in the hour of the refusal")
        clock = Date(timeIntervalSince1970: (floor(clock.timeIntervalSince1970 / 3600) + 1) * 3600)
        r.newStretch()
        r.flushIfDue()
        XCTAssertEqual(posts.count, 5)
        XCTAssertEqual(posts[3].1, posts[4].1, "the same batch, the same number")
        XCTAssertEqual(r.state.count, 0)
    }

    /// (L4) A put-away's try that fails after Foxy is back in front does not hold that visit's try.
    func testATryThatEndsInALaterStretchDoesNotHoldIt() {
        var held: ((Diagnostics.Outcome) -> Void)?
        var sent = 0
        let r = Diagnostics(dir: dir, env: env(), destination: onion) { _, _, _, _, done in sent += 1; held = done }
        r.markSeen()
        r.record(good)
        clock = clock.addingTimeInterval(7 * 3600)
        r.newStretch()                                   // put away
        r.flushInBackground { _ in }
        XCTAssertEqual(sent, 1)
        r.newStretch()                                   // back in front while it is out
        held?(.unreachable)                              // and then it fails
        clock = clock.addingTimeInterval(20)
        r.flushIfDue()
        XCTAssertEqual(sent, 2, "the visit's own try goes")
        held?(.took)
        XCTAssertEqual(r.state.count, 0)
    }

    // MARK: The put-away's ways out (DiagnosticsPutAway, with iOS's hooks stood in)

    private final class FakeIOS {
        var begun: [Int] = []
        var ended: [Int] = []
        var expire: (() -> Void)?
        var timers: [(TimeInterval, () -> Void)] = []
        var remaining: TimeInterval = 29.5
        var givesTask = true
        var lines: [String] = []
        func hooks() -> DiagnosticsPutAway.Hooks {
            DiagnosticsPutAway.Hooks(
                beginTask: { [unowned self] expired in
                    guard self.givesTask else { return nil }
                    let id = self.begun.count + 1
                    self.begun.append(id)
                    self.expire = expired
                    return id
                },
                endTask: { [unowned self] in self.ended.append($0) },
                remaining: { [unowned self] in self.remaining },
                after: { [unowned self] seconds, work in self.timers.append((seconds, work)) },
                onQueue: { $0() },
                onMain: { $0() },
                log: { [unowned self] in self.lines.append($0) })
        }
        func fireTimers() { let t = timers; timers = []; for (_, w) in t { w() } }
    }

    private func dueReports(transport: @escaping Diagnostics.Transport) -> Diagnostics {
        let r = Diagnostics(dir: dir, env: env(), destination: onion, transport: transport)
        r.markSeen()
        r.record(good)
        clock = clock.addingTimeInterval(7 * 3600)
        return r
    }

    func testThePutAwayEndsItsTaskOnceAtTheAnswer() {
        let ios = FakeIOS()
        let r = dueReports { [unowned self] url, body, circuit, timeout, done in
            self.posts.append((url, body, circuit)); self.timeouts.append(timeout); done(.took)
        }
        DiagnosticsPutAway(reports: r, reserve: 6, hooks: ios.hooks()).putAway()
        XCTAssertEqual(posts.count, 1)
        XCTAssertEqual(timeouts, [Diagnostics.backgroundGiveUp], "23 s: iOS has 29.5 s, less the reserve is more")
        XCTAssertEqual(ios.ended, [1], "ended at the answer")
        XCTAssertEqual(ios.timers.map { $0.0 }, [Diagnostics.backgroundGiveUp + 1])
        ios.fireTimers()
        ios.expire?()
        XCTAssertEqual(ios.ended, [1], "and never twice")
        XCTAssertEqual(r.state.count, 0)
    }

    func testThePutAwayEndsItsTaskAtTheGiveUpAndOnceOnly() {
        let ios = FakeIOS()
        ios.remaining = 20                               // iOS has less: 20 - 6 = 14 s
        var held: ((Diagnostics.Outcome) -> Void)?
        let r = dueReports { [unowned self] _, _, _, timeout, done in self.timeouts.append(timeout); held = done }
        DiagnosticsPutAway(reports: r, reserve: 6, hooks: ios.hooks()).putAway()
        XCTAssertEqual(timeouts, [14])
        XCTAssertEqual(ios.timers.map { $0.0 }, [15], "the give-up a second after the try's own")
        XCTAssertTrue(ios.ended.isEmpty, "out")
        ios.fireTimers()
        XCTAssertEqual(ios.ended, [1], "ended by the give-up")
        // the try's own end then: out of time before it went, which counts for nothing
        held?(.unreachable)
        ios.expire?()
        XCTAssertEqual(ios.ended, [1], "never twice")
        XCTAssertEqual(r.state.count, 1, "kept whole")
        XCTAssertTrue(r.hasPrepared, "the same batch for the next chance, not a refused one")
    }

    func testThePutAwayEndsItsTaskWhenIOSCallsTime() {
        let ios = FakeIOS()
        var held: ((Diagnostics.Outcome) -> Void)?
        let r = dueReports { _, _, _, _, done in held = done }
        DiagnosticsPutAway(reports: r, reserve: 6, hooks: ios.hooks()).putAway()
        ios.expire?()
        XCTAssertEqual(ios.ended, [1], "ended when iOS calls time")
        held?(.took)
        ios.fireTimers()
        XCTAssertEqual(ios.ended, [1], "never twice")
        XCTAssertEqual(r.state.count, 0)
    }

    func testThePutAwayTriesNothingWhenThereIsNothingOrNoTime() {
        // nothing due: the task ends at once, nothing posted
        var ios = FakeIOS()
        let none = Diagnostics(dir: dir, env: env(), destination: onion) { [unowned self] url, body, circuit, _, done in
            self.posts.append((url, body, circuit)); done(.took)
        }
        none.markSeen()
        DiagnosticsPutAway(reports: none, reserve: 6, hooks: ios.hooks()).putAway()
        XCTAssertEqual(ios.ended, [1])
        XCTAssertTrue(posts.isEmpty)
        // too little of iOS's time left
        ios = FakeIOS()
        ios.remaining = 13                               // 7 s, under 8
        let r = dueReports { [unowned self] url, body, circuit, _, done in self.posts.append((url, body, circuit)); done(.took) }
        DiagnosticsPutAway(reports: r, reserve: 6, hooks: ios.hooks()).putAway()
        XCTAssertEqual(ios.ended, [1])
        XCTAssertTrue(posts.isEmpty)
        // iOS gave no task: nothing tried
        ios = FakeIOS()
        ios.givesTask = false
        DiagnosticsPutAway(reports: r, reserve: 6, hooks: ios.hooks()).putAway()
        XCTAssertTrue(posts.isEmpty)
        XCTAssertTrue(ios.timers.isEmpty)
        // not a beta build: not even a task
        ios = FakeIOS()
        let app = Diagnostics(dir: dir, env: env(beta: false), destination: onion) { _, _, _, _, done in done(.took) }
        DiagnosticsPutAway(reports: app, reserve: 6, hooks: ios.hooks()).putAway()
        XCTAssertTrue(ios.begun.isEmpty)
    }

    /// A second put-away while the first's try is still out: its own task, no second post, both ended once.
    func testASecondPutAwayWhileTheFirstIsOut() {
        let ios = FakeIOS()
        var held: ((Diagnostics.Outcome) -> Void)?
        var sent = 0
        let r = dueReports { _, _, _, _, done in sent += 1; held = done }
        let p = DiagnosticsPutAway(reports: r, reserve: 6, hooks: ios.hooks())
        p.putAway()
        p.putAway()
        XCTAssertEqual(ios.begun, [1, 2])
        XCTAssertEqual(sent, 1, "no second post")
        held?(.took)
        XCTAssertEqual(ios.ended.sorted(), [1, 2])
        ios.fireTimers()
        XCTAssertEqual(ios.ended.count, 2)
    }

    /// The front's try: skipped once Foxy is not in front, moved on while busy (six times at most), else tried.
    func testTheFrontsTryHonoursBusy() {
        XCTAssertEqual(DiagnosticsPutAway.frontStep(active: false, busy: false, postponed: 0), .skip)
        XCTAssertEqual(DiagnosticsPutAway.frontStep(active: false, busy: true, postponed: 0), .skip)
        XCTAssertEqual(DiagnosticsPutAway.frontStep(active: true, busy: true, postponed: 0), .postpone)
        XCTAssertEqual(DiagnosticsPutAway.frontStep(active: true, busy: true, postponed: DiagnosticsPutAway.mostPostponed - 1), .postpone)
        XCTAssertEqual(DiagnosticsPutAway.frontStep(active: true, busy: true, postponed: DiagnosticsPutAway.mostPostponed), .skip)
        XCTAssertEqual(DiagnosticsPutAway.frontStep(active: true, busy: false, postponed: 3), .send)
    }

    #if !canImport(FoxyDiagnostics)
    /// How OnionPost's ends map: an answer by its status; one that went with no whole answer may be held; anything before
    /// it went counts for nothing.
    func testOnionPostEndsMapToOutcomes() {
        typealias R = Result<(status: Int, body: String), OnionPost.Failure>
        XCTAssertEqual(Diagnostics.outcomeFor(R.success((204, ""))), .took)
        XCTAssertEqual(Diagnostics.outcomeFor(R.success((200, ""))), .took)
        XCTAssertEqual(Diagnostics.outcomeFor(R.success((400, ""))), .refused)
        for status in [408, 413, 429, 500, 503, 302] {
            XCTAssertEqual(Diagnostics.outcomeFor(R.success((status, ""))), .refusedOther, "\(status) is never the collector's seen")
        }
        XCTAssertEqual(Diagnostics.outcomeFor(R.failure(.answerLost)), .answerLost)
        XCTAssertEqual(Diagnostics.outcomeFor(R.failure(.broken)), .answerLost)
        for f: OnionPost.Failure in [.timedOut, .lostBeforeSending, .noTor, .notOnion, .refusedBySocks, .unreachable(0xF0),
                                     .unreachable(0xF6)] {
            XCTAssertEqual(Diagnostics.outcomeFor(R.failure(f)), .unreachable, "\(f): nothing of it went")
        }
        // with the answer clock given, a timeout once it went is answerLost, before it went a timeout: never "refused"
        XCTAssertEqual(OnionPost.failure(.timedOut, sent: true, paying: true), .answerLost)
        XCTAssertEqual(OnionPost.failure(.timedOut, sent: false, paying: true), .timedOut)
    }
    #endif

    /// Outside review of Build 32, M14 (a): a batch's steps went in the order they were kept, which within one hour told
    /// the sequence of a person's steps. They go in the order of (hour, step, ms) now, whatever order they were kept in.
    func testABatchCarriesItsStepsInHourStepAndTimeOrderNotTheOrderKept() throws {
        let r = reports()
        r.markSeen()
        for (st, ms) in [("receive.ln", 900), ("mint.swap", 4000), ("mint.info", 300), ("mint.swap", 1200), ("mint.quote.mint", 700)] {
            r.record(["step": st, "ms": ms, "outcome": "ok"])
        }
        clock = clock.addingTimeInterval(7 * 3600)
        r.flushIfDue()
        XCTAssertEqual(posts.count, 1)
        let o = try XCTUnwrap(try JSONSerialization.jsonObject(with: XCTUnwrap(posts.first).1) as? [String: Any])
        let events = try XCTUnwrap(o["events"] as? [[String: Any]])
        let steps = events.map { $0["step"] as? String ?? "" }
        let hours = events.map { $0["hour"] as? String ?? "" }
        XCTAssertEqual(steps.count, 5)
        for (a, b) in zip(events.indices.dropLast(), events.indices.dropFirst()) {
            XCTAssertTrue(hours[a] < hours[b] || (hours[a] == hours[b] && steps[a] <= steps[b]), "\(hours) \(steps)")
        }
        XCTAssertEqual(Set(hours).count == 1 ? steps : steps.sorted(), ["mint.info", "mint.quote.mint", "mint.swap", "mint.swap", "receive.ln"])
        let swaps = events.filter { $0["step"] as? String == "mint.swap" }.map { ($0["ms"] as? Int) ?? -1 }
        XCTAssertEqual(swaps, swaps.sorted(), "the same step in one hour goes shortest first")
    }

    // MARK: Build 33: field testers

    /// A reports object whose phone says these things (heat, generation, low data, the session's start).
    private func reports33(net: String = "cellular", heat: String? = "fair", gen: String? = "5g", low: Bool = true,
                           began: Date? = nil) -> Diagnostics {
        var e = env(net: net)
        e.heat = { heat }
        e.gen = { gen }
        e.lowData = { low }
        let start = began ?? clock.addingTimeInterval(-42.7)
        e.sessionBegan = { start }
        return Diagnostics(dir: dir, env: e, destination: onion) { [unowned self] url, body, circuit, timeout, done in
            self.posts.append((url, body, circuit))
            done(.took)
        }
    }

    /// The new steps and the page's new fields, each only from its list: anything else and the whole step goes.
    func testBuild33StepsAndFieldsAreListedOrTheStepGoes() {
        let r = reports()
        r.markSeen()
        XCTAssertTrue(r.record(["step": "screen.view", "ms": 5_635, "outcome": "ok", "code": "nav.back", "screen": "sendConfirm"]))
        XCTAssertTrue(r.record(["step": "pay.offline", "ms": 3_600_000, "outcome": "ok", "code": "offline.locked", "counts": ["days": 3]]))
        XCTAssertTrue(r.record(["step": "restore.scan", "ms": 12_345, "outcome": "ok", "code": "restore.part"]))
        XCTAssertTrue(r.record(["step": "help.find", "ms": 61_000, "outcome": "ok", "path": "receive.ln", "answer": "fixable"]))
        XCTAssertTrue(r.record(["step": "help.report", "ms": 4_000, "outcome": "failed", "code": "timeout"]))
        XCTAssertTrue(r.record(["step": "pin.wrong", "ms": 9_000, "outcome": "refused", "counts": ["tries": 5]]))
        // a screen, a path or an answer off its list, or not a word at all: refused whole
        for bad: [String: Any] in [
            ["screen": "Send 2,100 sats to Bob"], ["screen": "lnbc21u1p"], ["screen": 7], ["screen": ["home"]],
            ["path": "sent.paypal"], ["path": "history 3 words"], ["answer": "the mint lied"], ["answer": true],
            ["since": 12], ["heat": "nominal"], ["gen": "5g"], ["low": "on"], ["tester": "T7K3QR"], ["pair": "P4M9XC"],
            ["minute": "2026-11-14T16:07Z"], ["amount": 2100], ["counts": ["days": "three"]], ["counts": ["sats": 2100]],
        ] {
            var g: [String: Any] = ["step": "screen.view", "ms": 100, "outcome": "ok"]
            for (k, v) in bad { g[k] = v }
            XCTAssertFalse(r.record(g), "\(bad)")
        }
        XCTAssertEqual(r.state.count, 6)
        let w = r.waiting
        XCTAssertEqual(w[0].screen, "sendConfirm")
        XCTAssertEqual(w[0].code, "nav.back")
        XCTAssertEqual(w[1].counts, ["days": "3"])
        XCTAssertEqual(w[1].ms, 3_600_000)
        XCTAssertEqual(w[3].path, "receive.ln")
        XCTAssertEqual(w[3].answer, "fixable")
        XCTAssertEqual(w[3].ms, 40_000, "FIND LOST MONEY is a long step: its band's floor")
        XCTAssertEqual(w[5].counts, ["tries": "4-6"])
        // and with nothing set by the phone, none of the phone's own fields
        for e in w { XCTAssertNil(e.heat); XCTAssertNil(e.gen); XCTAssertNil(e.low); XCTAssertNil(e.since) }
    }

    /// The phone's heat, cellular generation, low data and seconds since the session began ride on each step it keeps.
    func testThePhoneAddsHeatGenerationLowDataAndSecondsSinceTheSessionBegan() throws {
        let r = reports33()
        r.markSeen()
        XCTAssertTrue(r.record(good))
        let e = try XCTUnwrap(r.waiting.first)
        XCTAssertEqual(e.heat, "fair")
        XCTAssertEqual(e.gen, "5g")
        XCTAssertEqual(e.low, "on")
        XCTAssertEqual(e.since, 42, "whole seconds since the session began")
        XCTAssertEqual(Set(e.wire.keys), ["step", "ms", "outcome", "hour", "net", "code", "counts", "mint", "heat", "gen", "low", "since"])

        // on wifi there is no generation; an unknown heat or generation is never sent as given
        try? FileManager.default.removeItem(at: dir)
        let w = reports33(net: "wifi", heat: "melting", gen: "6g", low: false, began: clock.addingTimeInterval(-200_000))
        w.markSeen()
        XCTAssertTrue(w.record(good))
        let f = try XCTUnwrap(w.waiting.first)
        XCTAssertNil(f.heat)
        XCTAssertNil(f.gen)
        XCTAssertNil(f.low)
        XCTAssertEqual(f.since, DiagnosticsSchema.longestSince, "a day at most")
        try? FileManager.default.removeItem(at: dir)
        let c = reports33(net: "cellular", gen: "6g")
        c.markSeen()
        XCTAssertTrue(c.record(good))
        XCTAssertEqual(c.waiting.first?.gen, "unknown")
        // a session that began after the step (a clock moved back): none below zero
        XCTAssertEqual(DiagnosticsEvent.make(good, net: "wifi", now: clock, delayHours: 1, id: "x", context: DiagnosticsContext(since: -5))?.since, 0)
    }

    /// (The keeper, 2026-12-12) TESTER CODE and PAIR CODE are gone: nothing of a code is kept or sent. A code an earlier build
    /// kept in its state, steps kept with a code or a minute, and a batch made with one are all wiped at this build's first launch.
    func testNothingOfATesterOrPairingCodeIsKeptOrSent() throws {
        let fm = FileManager.default
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        try Data(#"{"off":false,"seen":true,"seenVersion":33,"tester":"T7K3QR","pair":"P4M9XC","testerAt":1794672000,"pairAt":1794672000}"#.utf8)
            .write(to: dir.appendingPathComponent("state.json"))
        let old = #"{"id":"0011aabbccddeeff","step":"mint.swap","ms":5600,"outcome":"ok","hour":"2026-11-14T16:00Z","net":"wifi","sendAfter":0,"tester":"T7K3QR","pair":"P4M9XC","minute":"2026-11-14T16:07Z"}"#
        try Data((old + "\n").utf8).write(to: dir.appendingPathComponent("queue.jsonl"))
        let r = reports()
        let state = try String(contentsOf: dir.appendingPathComponent("state.json"), encoding: .utf8)
        XCTAssertFalse(state.contains("T7K3QR") || state.contains("P4M9XC") || state.contains("tester") || state.contains("pair"),
                       "the earlier build's codes are gone from the file at the first launch: \(state)")
        XCTAssertTrue(r.state.seen, "and nothing else of the state with them")
        r.warm()
        let lines = try String(contentsOf: dir.appendingPathComponent("queue.jsonl"), encoding: .utf8)
        XCTAssertFalse(lines.contains("T7K3QR") || lines.contains("P4M9XC") || lines.contains("minute"), "the waiting steps, written again without")
        let e = try XCTUnwrap(r.waiting.first)
        XCTAssertEqual(Set(e.wire.keys), ["step", "ms", "outcome", "hour", "net"], "and never sent with them")
        XCTAssertTrue(r.record(good))
        XCTAssertNil(r.waiting.last?.wire["tester"])
        XCTAssertNil(r.waiting.last?.wire["minute"])
        r.flushIfDue()
        let body = try XCTUnwrap(posts.last?.1)
        XCTAssertFalse(String(decoding: body, as: UTF8.self).contains("T7K3QR"))
        // a batch an earlier build made with a code in it, held to go again as it is: never sent, made again without
        posts = []
        let held = Diagnostics.Prepared(body: Data(#"{"v":1,"events":[{"step":"mint.swap","tester":"T7K3QR"}]}"#.utf8), ids: ["x"], from: ["x"],
                                        week: 0, tag: "t", mayBeKept: true)
        try JSONEncoder().encode(held).write(to: dir.appendingPathComponent("batch.json"))
        let later = reports()
        XCTAssertFalse(later.hasPrepared)
        XCTAssertFalse(fm.fileExists(atPath: dir.appendingPathComponent("batch.json").path), "its file goes")
        // the page's old asks change nothing (the bridge reads only: FoxyBridge `handleDiagnostics`)
        let bridge = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/FoxyBridge.swift"), encoding: .utf8)
        XCTAssertFalse(bridge.contains("case \"tester\"") || bridge.contains("case \"pair\"") || bridge.contains("pairMake"))
    }

    /// (Review M1) The reviewer's attack: a session that began 16:08:47 with no tester code, screens every 19 s across 17:00. With
    /// each step's own hour, the steps either side of the hour line pinned the session's start to 20 s, and every step's clock time
    /// with it. Each step now says the hour its session began: the start is known only to the hour, as before `since`.
    func testSinceNoLongerPinsTheClockAcrossAnHour() throws {
        let start = Date(timeIntervalSince1970: 1_794_672_000 + 8 * 60 + 47)
        let r = reports33(net: "wifi", began: start)
        r.markSeen()
        var t = 1_794_672_000.0 + 58 * 60
        while t < 1_794_672_000.0 + 62 * 60 {
            clock = Date(timeIntervalSince1970: t)
            XCTAssertTrue(r.record(["step": "screen.view", "ms": 20_000, "outcome": "ok", "code": "nav.on", "screen": "home"]))
            t += 19
        }
        XCTAssertEqual(Set(r.waiting.map { $0.hour }), ["2026-11-14T16:00Z"], "every step says the hour its session began")
        // the collector's view: hour + since only. Each step allows a start in [hour, hour + 3600) and nothing narrower
        var lo = -Double.infinity, hi = Double.infinity
        for e in r.waiting {
            let h = ISO8601DateFormatter().date(from: e.hour.replacingOccurrences(of: "Z", with: ":00Z"))!.timeIntervalSince1970
            let s = Double(try XCTUnwrap(e.since))
            // the reviewer's reading (each step inside its hour): a start in [h - s, h + 3600 - s)
            lo = max(lo, h - s - 1); hi = min(hi, h + 3600 - s)
        }
        // (before the fix this window was 20 s; now it is the hour less the four minutes the steps themselves span)
        XCTAssertGreaterThan(hi - lo, 3_000, "the reviewer's reading no longer finds a 20 s window: [\(lo), \(hi)]")
        // the right reading: the session's start is somewhere in the stated hour, an hour wide
        for e in r.waiting {
            let h = ISO8601DateFormatter().date(from: e.hour.replacingOccurrences(of: "Z", with: ":00Z"))!.timeIntervalSince1970
            XCTAssertTrue(h <= start.timeIntervalSince1970 && start.timeIntervalSince1970 < h + 3600)
        }
        // with no session to count from, a step says its own hour as before
        let own = try XCTUnwrap(DiagnosticsEvent.make(good, net: "wifi", now: clock, delayHours: 1, id: "x"))
        XCTAssertEqual(own.hour, "2026-11-14T17:00Z")
        XCTAssertNil(own.since)
        // a session over a day long: `since` at its cap, which says only "a day or more", and the step's own hour
        let long = try XCTUnwrap(DiagnosticsEvent.make(good, net: "wifi", now: clock, delayHours: 1, id: "x", context: DiagnosticsContext(since: 200_000)))
        XCTAssertEqual(long.since, DiagnosticsSchema.longestSince)
        XCTAssertEqual(long.hour, "2026-11-14T17:00Z")
    }

    /// (Review M3) A tester who saw the older notice (Build 32's words) is shown the new one, and nothing new is kept or sent until its
    /// PROCEED: the steps waiting from before stay, and go only after it.
    func testAnOlderNoticeIsNotEnoughUntilTheNewOnesProceed() throws {
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        // a Build 32 phone: notice seen (no version), one step waiting
        let old = #"{"id":"0011223344556677","step":"mint.swap","ms":5600,"outcome":"ok","code":"http.200","mint":"minibits","hour":"2026-11-14T15:00Z","net":"wifi","sendAfter":498520}"#
        try Data((old + "\n").utf8).write(to: dir.appendingPathComponent("queue.jsonl"))
        try Data(#"{"off":false,"seen":true}"#.utf8).write(to: dir.appendingPathComponent("state.json"))
        let r = reports()
        XCTAssertFalse(r.state.seen, "the older notice is not this build's")
        XCTAssertFalse(r.notice.seen, "so the opening screen shows the new one")
        XCTAssertTrue(r.state.on)
        XCTAssertFalse(r.record(good), "nothing new kept")
        clock = clock.addingTimeInterval(8 * 3600)
        r.prepare()
        r.flushIfDue()
        XCTAssertTrue(posts.isEmpty, "nothing sent")
        XCTAssertEqual(r.state.count, 1, "what was waiting stays")
        // PROCEED on the new notice
        r.markSeen()
        XCTAssertTrue(r.state.seen)
        XCTAssertTrue(r.notice.seen)
        XCTAssertTrue(r.record(good))
        r.flushIfDue()
        XCTAssertEqual(posts.count, 1)
        // kept across a launch, as this build's
        XCTAssertTrue(reports().notice.seen)
        let saved = try String(contentsOf: dir.appendingPathComponent("state.json"), encoding: .utf8)
        XCTAssertTrue(saved.contains(#""seenVersion":33"#), saved)
        XCTAssertEqual(Diagnostics.noticeVersion, 33)
    }

    /// (Review L1) At launch only the small state file is read: the queue's file waits for the reports' own queue (`warm`), or the first
    /// use that needs it. The reviewer measured 14 to 18 ms for a full queue on the main thread; making the object is now a state read.
    func testAFullQueueIsNotReadWhenTheObjectIsMade() throws {
        let r = reports33()
        r.markSeen()
        for i in 0..<2_000 { _ = r.record(["step": "help.find", "ms": i, "outcome": "ok", "path": "history", "answer": "settled", "code": "nav.on"]) }
        let n = r.state.count
        var made = 1e9, read = 1e9
        for _ in 0..<5 {
            let t0 = Date()
            let again = reports33()
            made = min(made, Date().timeIntervalSince(t0) * 1000)
            XCTAssertFalse(again.queueReadYet, "making it does not read the queue")
            XCTAssertEqual(again.notice.enabled, true)
            XCTAssertTrue(again.notice.seen)
            XCTAssertFalse(again.queueReadYet, "nor does the opening screen's question")
            let t1 = Date()
            again.warm()
            read = min(read, Date().timeIntervalSince(t1) * 1000)
            XCTAssertTrue(again.queueReadYet)
            XCTAssertEqual(again.state.count, n)
        }
        print("[beta] a queue of \(n): made in \(String(format: "%.2f", made)) ms (state file only), read by warm() in \(String(format: "%.1f", read)) ms off the main thread")
        // whatever needs the queue first reads it: a step kept before warm() is added to what was there, not written over it
        let cold = reports33()
        XCTAssertTrue(cold.record(good))
        XCTAssertEqual(cold.state.count, n < Diagnostics.capacity ? n + 1 : Diagnostics.capacity - Diagnostics.trimSlack)
    }

    /// Rush hour: many steps at once are all kept (none dropped below the cap), across a launch, at a line each.
    func testARushOfStepsIsKeptWholeAndCheaply() throws {
        let r = reports33()
        r.markSeen()
        let n = 1_500
        let t0 = Date()
        for i in 0..<n { XCTAssertTrue(r.record(["step": "screen.view", "ms": i, "outcome": "ok", "screen": "home"])) }
        let per = Date().timeIntervalSince(t0) / Double(n) * 1000
        print("[beta] \(n) steps kept in a row: \(String(format: "%.3f", per)) ms each")
        XCTAssertEqual(r.state.count, n, "none dropped")
        XCTAssertLessThan(per, 5, "a step costs a line, not the whole queue")
        let again = reports33()
        XCTAssertEqual(again.state.count, n, "and all read back after a launch")
        XCTAssertEqual(again.waiting, r.waiting)
        let lines = try String(contentsOf: dir.appendingPathComponent("queue.jsonl"), encoding: .utf8)
        XCTAssertEqual(lines.split(separator: "\n").count, n)
        // a step cut short by a kill mid-write is let go, the rest kept, and the next step is a whole line of its own
        let h = try FileHandle(forWritingTo: dir.appendingPathComponent("queue.jsonl"))
        _ = try h.seekToEnd()
        try h.write(contentsOf: Data(#"{"id":"0011","step":"screen.vi"#.utf8))
        try h.close()
        let cut = reports33()
        XCTAssertEqual(cut.state.count, n)
        XCTAssertTrue(cut.record(good))
        XCTAssertEqual(reports33().state.count, n + 1)
    }

    /// An earlier build's queue (one JSON list) is read once and kept as lines from then on.
    func testAnEarlierQueueFileBecomesLines() throws {
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let old = #"[{"id":"0011223344556677","step":"mint.swap","ms":5600,"outcome":"ok","code":"http.200","mint":"minibits","hour":"2026-11-14T16:00Z","net":"wifi","sendAfter":498520,"saved":"0"}]"#
        try Data(old.utf8).write(to: dir.appendingPathComponent("queue.json"))
        try Data(#"{"off":false,"seen":true,"seenVersion":33}"#.utf8).write(to: dir.appendingPathComponent("state.json"))
        let r = reports()
        XCTAssertEqual(r.waiting.count, 1)
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.appendingPathComponent("queue.json").path))
        XCTAssertTrue(r.record(good))
        XCTAssertEqual(reports().waiting.count, 2)
    }

    /// Whatever the page hands over, a batch holds only listed words and rounded numbers: never an amount, an
    /// id, an address, a mint's URL, a token, a key or a screen's words.
    func testABatchCanNeverCarryAmountsIdsAddressesOrScreenContents() throws {
        let r = reports33()
        r.markSeen()
        let secrets: [Any] = ["2100", "2,100 sats", "$12.50", "cashuBo2FteCJodHRwczovL21pbnQ", "lnbc21u1p3xyz", "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh",
                              "npub1abcdefgh", "https://mint.example.com", "mint.minibits.cash", "abandon abandon about",
                              "02a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90", "Bob", "0123456789abcdef", 2100, 12.5]
        let keys = ["step", "outcome", "code", "mint", "card", "screen", "path", "answer", "saved", "heat", "gen", "low", "since",
                    "tester", "pair", "minute", "amount", "sats", "address", "token", "text"]
        // (the bridge's own fields, `id` among them, are taken off before a step is read: testTheBridgesOwnFieldsAreNotTheEvents)
        var kept = 0
        for k in keys {
            for v in secrets {
                var g: [String: Any] = ["step": "help.find", "ms": 61_000, "outcome": "ok", "path": "history", "answer": "settled"]
                g[k] = v
                if r.record(g) { kept += 1 }
                var c = g
                c[k] = nil
                c["counts"] = [k: v]
                if r.record(c) { kept += 1 }
            }
        }
        // only `saved` takes a number, as a time it bands ("2000-4999", "1-499"): the two numbers there
        XCTAssertEqual(kept, 2)
        clock = clock.addingTimeInterval(7 * 3600)
        r.flushIfDue()
        let body = try XCTUnwrap(posts.last?.1)
        let text = String(decoding: body, as: UTF8.self)
        for v in secrets.compactMap({ $0 as? String }) where v != "2100" { XCTAssertFalse(text.contains(v), v) }
        // every string in it is a listed word, a band or a shape the batch defines; never a minute (the codes are gone)
        let o = try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? [String: Any])
        let words = DiagnosticsSchema.steps.union(DiagnosticsSchema.outcomes).union(DiagnosticsSchema.codes).union(DiagnosticsSchema.mints).union(DiagnosticsSchema.cards)
            .union(DiagnosticsSchema.nets).union(DiagnosticsSchema.bands).union(DiagnosticsSchema.savedBands).union(DiagnosticsSchema.screens)
            .union(DiagnosticsSchema.findPaths).union(DiagnosticsSchema.findAnswers).union(DiagnosticsSchema.heats).union(DiagnosticsSchema.gens).union(["on"])
        for e in try XCTUnwrap(o["events"] as? [[String: Any]]) {
            for (k, v) in e {
                if k == "counts" { for (_, b) in try XCTUnwrap(v as? [String: String]) { XCTAssertTrue(DiagnosticsSchema.bands.contains(b)) }; continue }
                if let n = v as? Int { XCTAssertTrue(["ms", "since"].contains(k), k); XCTAssertTrue(n >= 0); continue }
                let s = try XCTUnwrap(v as? String, k)
                XCTAssertFalse(["tester", "pair", "minute"].contains(k), k)
                if k == "hour" { XCTAssertNotNil(s.range(of: "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}Z$", options: .regularExpression)); continue }
                XCTAssertTrue(words.contains(s), "\(k): \(s)")
            }
        }
    }

    /// (Build 35) Renaming internal beta identifiers to Diagnostics MUST NOT lose a Build 34 user's
    /// saved SHARE DIAGNOSTICS choice (ON or OFF) on upgrade: the on-disk directory (`foxy-beta`),
    /// state.json fields (`off`, `seen`, `seenVersion`, `tag`, `week`), and collector PoW prefix stay intact.
    func testBuild34ShareDiagnosticsChoiceSurvivesUpgrade() throws {
        // 1. Build 34 user who turned SHARE DIAGNOSTICS OFF stays OFF on upgrade (privacy invariant)
        let offDir = dir.appendingPathComponent("upgrade-off", isDirectory: true)
        try FileManager.default.createDirectory(at: offDir, withIntermediateDirectories: true)
        try Data(#"{"off":true,"seen":true,"seenVersion":33}"#.utf8)
            .write(to: offDir.appendingPathComponent("state.json"))
        let env = Diagnostics.Env(enabled: true, build: "35", ios: "26", phone: "iPhone17,1",
                                  network: { "wifi" }, torUp: { true }, now: { self.clock },
                                  random: { n in [UInt8](repeating: 0x22, count: n) })
        var sentOff = 0
        let offStore = Diagnostics(dir: offDir, env: env, destination: onion) { _, _, _, _, done in sentOff += 1; done(.took) }
        XCTAssertFalse(offStore.state.on, "Build 34 OFF choice must survive upgrade to Build 35")
        XCTAssertTrue(offStore.state.seen, "Build 34 seen state must survive upgrade")
        XCTAssertTrue(offStore.notice.seen, "Build 34 noticeSeen must survive upgrade")
        XCTAssertFalse(offStore.record(good), "nothing recorded while OFF")
        clock = clock.addingTimeInterval(7 * 3600)
        offStore.flushIfDue()
        XCTAssertEqual(sentOff, 0, "nothing sent while OFF")

        // 2. Build 34 user who kept SHARE DIAGNOSTICS ON stays ON on upgrade, with their saved tag
        let onDir = dir.appendingPathComponent("upgrade-on", isDirectory: true)
        try FileManager.default.createDirectory(at: onDir, withIntermediateDirectories: true)
        let currentWeek = Diagnostics.week(of: clock)
        try Data(#"{"off":false,"seen":true,"seenVersion":33,"tag":"0123456789abcdef","week":\#(currentWeek)}"#.utf8)
            .write(to: onDir.appendingPathComponent("state.json"))
        let onStore = Diagnostics(dir: onDir, env: env, destination: onion) { _, _, _, _, done in done(.took) }
        XCTAssertTrue(onStore.state.on, "Build 34 ON choice must survive upgrade to Build 35")
        XCTAssertTrue(onStore.state.seen, "Build 34 seen state must survive upgrade")
        XCTAssertTrue(onStore.notice.seen, "Build 34 noticeSeen must survive upgrade")
        XCTAssertTrue(onStore.envelopeText.contains(#""tag":"0123456789abcdef""#), "saved weekly tag preserved")
        XCTAssertTrue(onStore.record(good), "steps still recorded while ON")

        // 3. The app still opens Application Support/foxy-beta (persisted storage path never changed)
        let appSrc = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Debug/DiagnosticsApp.swift"), encoding: .utf8)
        XCTAssertTrue(appSrc.contains(#"appendingPathComponent("foxy-beta", isDirectory: true)"#),
                      "persisted foxy-beta directory path must not change on upgrade")
    }

    /// (Build 36, keeper D5 override) Diagnostics batches carry top-level `"platform": "ios"` in Env, envelopeText, and batch().
    func testPlatformFieldIsIosInEnvEnvelopeAndBatch() throws {
        let e = env()
        XCTAssertEqual(e.platform, "ios", "Env defaults platform to ios")
        XCTAssertEqual(DiagnosticsSchema.platformField("ios"), "ios")
        XCTAssertEqual(DiagnosticsSchema.platformField("android"), "android")
        XCTAssertEqual(DiagnosticsSchema.platformField("Alice's iPhone"), "other")
        XCTAssertEqual(DiagnosticsSchema.platformField(""), "other")

        let r = reports()
        r.markSeen()
        XCTAssertTrue(r.envelopeText.contains(#""platform":"ios""#), "envelopeText carries platform:ios")
        XCTAssertTrue(r.record(good))

        // Direct Diagnostics.batch() call
        let event = try XCTUnwrap(DiagnosticsEvent.make(good, net: "wifi", now: clock, delayHours: 1, id: "p1"))
        let (directBody, carried) = Diagnostics.batch([event], tag: "0123456789abcdef", batchId: "fedcba9876543210",
                                                      build: "36", ios: "26", phone: "iPhone17,1", platform: e.platform)
        XCTAssertEqual(carried.count, 1)
        let directTop = try XCTUnwrap(JSONSerialization.jsonObject(with: directBody) as? [String: Any])
        XCTAssertEqual(directTop["platform"] as? String, "ios")

        // Sanitization of off-list platform values in batch()
        let (badBody, _) = Diagnostics.batch([event], tag: "0123456789abcdef", batchId: "fedcba9876543210",
                                             build: "36", ios: "26", phone: "iPhone17,1", platform: "custom-os")
        let badTop = try XCTUnwrap(JSONSerialization.jsonObject(with: badBody) as? [String: Any])
        XCTAssertEqual(badTop["platform"] as? String, "other")

        // Flushed batch via Diagnostics
        clock = clock.addingTimeInterval(7 * 3600)
        r.flushIfDue()
        XCTAssertEqual(posts.count, 1)
        let flushedTop = try XCTUnwrap(JSONSerialization.jsonObject(with: posts[0].1) as? [String: Any])
        XCTAssertEqual(flushedTop["platform"] as? String, "ios")
    }

    #if !canImport(FoxyDiagnostics)
    /// (Build 33) The cellular generation from the radio's technology, the best of the phone's lines; the heat as its word.
    func testTheAppsGenerationAndHeatWords() {
        XCTAssertEqual(Diagnostics.generationWord([]), "unknown")
        XCTAssertEqual(Diagnostics.generationWord(["something new"]), "unknown")
        XCTAssertEqual(Diagnostics.generationWord([CTRadioAccessTechnologyEdge]), "2g")
        XCTAssertEqual(Diagnostics.generationWord([CTRadioAccessTechnologyHSDPA]), "3g")
        XCTAssertEqual(Diagnostics.generationWord([CTRadioAccessTechnologyLTE, CTRadioAccessTechnologyWCDMA]), "4g")
        XCTAssertEqual(Diagnostics.generationWord([CTRadioAccessTechnologyNRNSA]), "5g")
        XCTAssertEqual(Diagnostics.generationWord([CTRadioAccessTechnologyNR]), "5g")
        for g in ["2g", "3g", "4g", "5g", "unknown"] { XCTAssertTrue(DiagnosticsSchema.gens.contains(g)) }
        XCTAssertEqual(Diagnostics.heatWord(.nominal), "nominal")
        XCTAssertEqual(Diagnostics.heatWord(.critical), "critical")
        for h in [ProcessInfo.ThermalState.nominal, .fair, .serious, .critical] {
            XCTAssertTrue(DiagnosticsSchema.heats.contains(Diagnostics.heatWord(h)))
        }
    }
    #endif
}
