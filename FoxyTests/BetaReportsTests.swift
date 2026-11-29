import XCTest
import CryptoKit
#if canImport(FoxyBetaReports)
@testable import FoxyBetaReports
#else
@testable import Foxy
#endif

/// Beta reports (Foxy/Debug/BetaReports.swift): only listed fields and listed
/// values, nothing off a beta build, nothing off Tor's onion, nothing with the
/// address empty, a bounded queue that the switch empties. Runs in FoxyTests and
/// in tools/nativetests, where the file is its own module, FoxyBetaReports.
final class BetaReportsTests: XCTestCase {
    private var dir: URL!
    private var clock = Date(timeIntervalSince1970: 1_794_672_000)   // 2026-11-14 16:00 UTC
    private var tor = true
    private var counter: UInt8 = 0
    private var posts: [(URL, Data, String)] = []
    private var collectorTakes = true
    /// The post never reaches the collector (Tor gone, the onion not found): `.unreachable`.
    private var unreachable = false

    /// A v3 onion address of the right shape (56 base32 characters).
    private let onion = "http://" + String(repeating: "a", count: 52) + "abcd.onion/r"

    override func setUpWithError() throws {
        dir = FileManager.default.temporaryDirectory.appendingPathComponent("beta-tests-" + UUID().uuidString)
        posts = []
        collectorTakes = true
        unreachable = false
        tor = true
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: dir)
    }

    private func env(beta: Bool = true, phone: String = "iPhone17,1", build: String = "27", ios: String = "26",
                     net: String = "wifi") -> BetaReports.Env {
        BetaReports.Env(beta: beta, build: build, ios: ios, phone: phone,
                        network: { net }, torUp: { [unowned self] in self.tor }, now: { [unowned self] in self.clock },
                        random: { [unowned self] n in
                            (0..<n).map { _ in self.counter &+= 37; return self.counter }
                        })
    }

    private func reports(beta: Bool = true, destination: String? = nil, phone: String = "iPhone17,1",
                         build: String = "27", ios: String = "26") -> BetaReports {
        BetaReports(dir: dir, env: env(beta: beta, phone: phone, build: build, ios: ios),
                    destination: destination ?? onion) { [unowned self] url, body, circuit, done in
            self.posts.append((url, body, circuit))
            done(self.unreachable ? .unreachable : self.collectorTakes ? .took : .refused)
        }
    }

    private let good: [String: Any] = ["step": "mint.swap", "ms": 5635, "outcome": "ok", "code": "http.200",
                                       "mint": "minibits", "counts": ["pieces": 21, "outputs": 3]]

    // MARK: Beta only

    func testOnlyATestFlightOrXcodeReceiptIsBeta() {
        XCTAssertTrue(BetaGate.allows(receiptName: "sandboxReceipt"))
        XCTAssertFalse(BetaGate.allows(receiptName: "receipt"))
        XCTAssertFalse(BetaGate.allows(receiptName: nil))
        XCTAssertFalse(BetaGate.allows(receiptName: ""))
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
        XCTAssertEqual(r.state, BetaReports.State(beta: false, on: false, seen: false, count: 0, destination: ""))
        XCTAssertTrue(r.waiting.isEmpty)
        XCTAssertEqual(r.envelopeText, "")
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.path))
    }

    // MARK: The address

    /// The shipped address is the collector's onion (set from build 28, FoxyBeta's RUNBOOK.md), and one the app accepts.
    func testTheShippedAddressIsTheCollectorsOnion() {
        XCTAssertEqual(BetaReports.destination, "http://x27dyh5ij5keg2vyp4nom7e3k4rxn62ne7tscxvw2qbsb7rikxbcjiid.onion/r")
        XCTAssertNotNil(BetaReports.destinationURL(BetaReports.destination))
    }

    func testWithAnEmptyAddressNothingIsEverSent() {
        let r = reports(destination: "")
        r.markSeen()
        for i in 0..<1200 { r.record(["step": "mint.info", "ms": i, "outcome": "ok"]) }
        // kept on the phone, within the limit, for the screen
        XCTAssertEqual(r.state.count, BetaReports.capacity)
        for hours in [1, 7, 30, 200] {
            clock = clock.addingTimeInterval(TimeInterval(hours) * 3600)
            r.flushIfDue()
        }
        XCTAssertTrue(posts.isEmpty, "nothing goes anywhere while the address is empty")
        XCTAssertEqual(r.state.count, BetaReports.capacity)
    }

    func testOnlyAnOnionAddressIsEverAnAddress() {
        XCTAssertNotNil(BetaReports.destinationURL(onion))
        for bad in ["", "https://getfoxy.io/r", "http://getfoxy.io/r", "http://198.51.100.7/r", "http://[::1]/r",
                    "https://" + String(repeating: "a", count: 56) + ".onion/r",          // not plain http over Tor
                    "http://short.onion/r", "http://" + String(repeating: "a", count: 56) + ".onion/x",
                    "http://" + String(repeating: "a", count: 56) + ".onion:8080/r",
                    "http://user@" + String(repeating: "a", count: 56) + ".onion/r",
                    "http://" + String(repeating: "a", count: 56) + ".onion/r?who=me",
                    "http://" + String(repeating: "1", count: 56) + ".onion/r",
                    "http://" + String(repeating: "a", count: 56) + ".onion.example.com/r"] {
            XCTAssertNil(BetaReports.destinationURL(bad), bad)
        }
        // and a clear-net address given anyway sends nothing
        let r = reports(destination: "https://collector.example.com/r")
        r.markSeen()
        r.record(good)
        clock = clock.addingTimeInterval(8 * 3600)
        r.flushIfDue()
        XCTAssertTrue(posts.isEmpty)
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
        XCTAssertTrue(posts[0].2.hasPrefix("beta-"), "a circuit of its own")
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
        for i in 0..<(BetaReports.capacity + 50) { r.record(["step": "mint.info", "ms": i, "outcome": "ok"]) }
        XCTAssertEqual(r.state.count, BetaReports.capacity)
        XCTAssertEqual(r.waiting.first?.ms, 50)
        let again = reports()
        XCTAssertEqual(again.state.count, BetaReports.capacity)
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
            with("ms", BetaSchema.longestMs + 1),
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
        let steps = Array(BetaSchema.steps).sorted()
        let codes = Array(BetaSchema.codes).sorted()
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
        XCTAssertEqual(Set(top.keys), ["v", "batch", "tag", "build", "ios", "phone", "pow", "events", "pad"])
        XCTAssertEqual(top["build"] as? String, "other")
        XCTAssertEqual(top["ios"] as? String, "other")
        XCTAssertEqual(top["phone"] as? String, "other")
        XCTAssertEqual(top["v"] as? Int, 1)
        XCTAssertNotNil((top["batch"] as? String)?.range(of: "^[0-9a-f]{16}$", options: .regularExpression))
        XCTAssertNotNil((top["tag"] as? String)?.range(of: "^[0-9a-f]{16}$", options: .regularExpression))
        XCTAssertTrue((top["pad"] as? String)?.allSatisfy { $0 == "0" } ?? false)
        let events = try XCTUnwrap(top["events"] as? [[String: Any]])
        XCTAssertEqual(events.count, 40)
        for e in events {
            XCTAssertTrue(Set(e.keys).isSubset(of: ["step", "ms", "outcome", "code", "counts", "mint", "card", "hour", "net"]))
            XCTAssertTrue(BetaSchema.steps.contains(e["step"] as? String ?? ""))
            XCTAssertTrue(BetaSchema.outcomes.contains(e["outcome"] as? String ?? ""))
            XCTAssertTrue(BetaSchema.codes.contains(e["code"] as? String ?? ""))
            XCTAssertTrue(BetaSchema.mints.contains(e["mint"] as? String ?? ""))
            XCTAssertTrue(BetaSchema.cards.contains(e["card"] as? String ?? ""))
            XCTAssertTrue(BetaSchema.nets.contains(e["net"] as? String ?? ""))
            XCTAssertNotNil((e["hour"] as? String)?.range(of: "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:00Z$",
                                                            options: .regularExpression), "an hour, never a minute")
            let ms = try XCTUnwrap(e["ms"] as? Int)
            XCTAssertEqual(ms, BetaSchema.roundMs(ms), "two significant figures")
            for (k, v) in try XCTUnwrap(e["counts"] as? [String: String]) {
                XCTAssertTrue(BetaSchema.countNames.contains(k))
                XCTAssertTrue(BetaSchema.bands.contains(v))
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
        XCTAssertEqual(posts.last?.1.count, BetaReports.smallBlock)
        let top = try XCTUnwrap(JSONSerialization.jsonObject(with: posts[0].1) as? [String: Any])
        let batch = try XCTUnwrap(top["batch"] as? String), pow = try XCTUnwrap(top["pow"] as? String)
        let digest = SHA256.hash(data: Data("foxy-beta-1:\(batch):\(pow)".utf8))
        XCTAssertGreaterThanOrEqual(BetaReports.leadingZeroBits(digest), BetaReports.powBits)

        // a full batch is the large block, and what does not fit waits
        let events = (0..<BetaReports.batchMost).compactMap { i in
            BetaEvent.make(["step": "card.load.write", "ms": 5635 + i, "outcome": "failed", "code": "nfc.session_ended",
                            "mint": "macadamia", "card": "2.3", "counts": ["pieces": 30, "outputs": 9, "inputs": 9,
                                                                           "retries": 9, "tries": 9, "taps": 9]],
                           net: "cellular", now: clock, delayHours: 1, id: "x\(i)")
        }
        let (body, carried) = BetaReports.batch(events, tag: "0123456789abcdef", batchId: "fedcba9876543210",
                                                build: "27", ios: "26", phone: "iPhone17,1")
        XCTAssertEqual(body.count, BetaReports.largeBlock)
        XCTAssertGreaterThan(carried.count, 0)
        XCTAssertLessThanOrEqual(carried.count, events.count)
    }

    // MARK: Late, spaced, and kept until taken

    func testAnEventWaitsAtLeastAnHourAndBatchesAreAnHourApart() {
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
        XCTAssertEqual(r.state.count, 0, "taken, so gone")
        // a try the collector refused still counts: the next waits an hour
        r.record(good)
        clock = clock.addingTimeInterval(7 * 3600)
        collectorTakes = false
        r.flushIfDue()
        XCTAssertEqual(posts.count, 2)
        collectorTakes = true
        clock = clock.addingTimeInterval(60)
        r.flushIfDue()
        XCTAssertEqual(posts.count, 2, "at most once an hour")
        clock = clock.addingTimeInterval(3600)
        r.flushIfDue()
        XCTAssertEqual(posts.count, 3)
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
        XCTAssertEqual(posts.count, 2, "a minute on, at the next return, it is tried again")
        XCTAssertEqual(went, true)
        XCTAssertEqual(r.state.count, 0, "and taken")
        // the hour now runs from the one that reached the collector
        r.record(good)
        clock = clock.addingTimeInterval(60)
        r.flushIfDue()
        XCTAssertEqual(posts.count, 2, "at most once an hour after one that went")
        // and across a launch: what is saved is the hour of the one that went, not of the one that never did
        let later = reports()
        clock = clock.addingTimeInterval(7 * 3600)
        later.flushIfDue()
        XCTAssertEqual(posts.count, 3)
    }

    /// Red team L3: an onion that cannot be reached is tried at the next chances only `unreachedMost` times in a row; the
    /// next waits the hour, and one that reaches the collector starts the count again.
    func testUnreachedTriesBackOffAfterThreeInARow() {
        let r = reports()
        r.markSeen()
        r.record(good)
        clock = clock.addingTimeInterval(7 * 3600)
        unreachable = true
        for n in 1...BetaReports.unreachedMost {
            r.flushIfDue()
            XCTAssertEqual(posts.count, n, "try \(n) at the next chance")
            clock = clock.addingTimeInterval(60)
        }
        r.flushIfDue()
        XCTAssertEqual(posts.count, BetaReports.unreachedMost, "after three unreached in a row, the next waits the hour")
        clock = clock.addingTimeInterval(3600)
        unreachable = false
        r.flushIfDue()
        XCTAssertEqual(posts.count, BetaReports.unreachedMost + 1)
        XCTAssertEqual(r.state.count, 0, "taken")
        // the count starts again
        r.record(good)
        clock = clock.addingTimeInterval(7 * 3600)
        unreachable = true
        r.flushIfDue()
        clock = clock.addingTimeInterval(60)
        r.flushIfDue()
        XCTAssertEqual(posts.count, BetaReports.unreachedMost + 3, "after one that went, unreached ones are tried at the next chance again")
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
        XCTAssertEqual(BetaSchema.band("pieces", 0), "0")
        XCTAssertEqual(BetaSchema.band("pieces", 4), "1-4")
        XCTAssertEqual(BetaSchema.band("pieces", 5), "5-12")
        XCTAssertEqual(BetaSchema.band("pieces", 21), "13-24")
        XCTAssertEqual(BetaSchema.band("pieces", 2100), "25+")
        XCTAssertEqual(BetaSchema.band("retries", 2), "2")
        XCTAssertEqual(BetaSchema.band("retries", 5), "4-6")
        XCTAssertEqual(BetaSchema.band("retries", 2100), "7+")
        XCTAssertEqual(BetaSchema.roundMs(5635), 5600)
        XCTAssertEqual(BetaSchema.roundMs(87), 87)
        XCTAssertEqual(BetaSchema.roundMs(155), 160)
        XCTAssertEqual(BetaSchema.roundMs(123_456), 120_000)
        XCTAssertEqual(BetaSchema.hour(of: Date(timeIntervalSince1970: 1_794_674_399)), "2026-11-14T16:00Z")
    }

    func testMintsAreNamedOnlyWhenShippedAndRequestsByWhatTheyAsk() {
        XCTAssertEqual(BetaSchema.mintName(host: "mint.minibits.cash"), "minibits")
        XCTAssertEqual(BetaSchema.mintName(host: "FORGE.flashapp.me"), "forge")
        XCTAssertEqual(BetaSchema.mintName(host: "testnut.cashu.space"), "other")
        XCTAssertEqual(BetaSchema.mintName(host: "my-own-mint.example"), "other")
        XCTAssertEqual(BetaSchema.mintStep(path: "/Bitcoin/v1/swap"), "mint.swap")
        XCTAssertEqual(BetaSchema.mintStep(path: "/v1/mint/quote/bolt11/q0Xyz"), "mint.quote.mint")
        XCTAssertEqual(BetaSchema.mintStep(path: "/v1/melt/bolt11"), "mint.melt")
        XCTAssertEqual(BetaSchema.mintStep(path: "/v1/keys/00abcdef"), "mint.keys")
        XCTAssertEqual(BetaSchema.mintStep(path: "/v1/keysets"), "mint.keysets")
        XCTAssertEqual(BetaSchema.mintStep(path: "/somewhere/else"), "mint.other")
        XCTAssertTrue(BetaSchema.fromDiary("200") == ("ok", "http.200"))
        XCTAssertTrue(BetaSchema.fromDiary("429") == ("refused", "http.429"))
        XCTAssertTrue(BetaSchema.fromDiary("418") == ("refused", "http.other"))
        XCTAssertTrue(BetaSchema.fromDiary("failed: timeout [-1001] · tor ready") == ("failed", "timeout"))
        XCTAssertTrue(BetaSchema.fromDiary("failed: error [NSPOSIXErrorDomain 54]") == ("failed", "other"))
        XCTAssertTrue(BetaSchema.fromDiary("not sent (Foxy put away)") == ("cut", "put_away"))
        XCTAssertTrue(BetaSchema.fromDiary("anything at all from 203.0.113.9") == ("failed", "other"))
        for step in BetaSchema.steps where step.hasPrefix("mint.") { XCTAssertTrue(BetaSchema.steps.contains(step)) }
        XCTAssertEqual(BetaSchema.phoneField("iPhone17,1"), "iPhone17,1")
        XCTAssertEqual(BetaSchema.phoneField("iPhone of Bob"), "other")
    }

    /// Red team 2026-11-23: switched off while a batch is out, the queue's file is not written again when the collector
    /// takes that batch.
    func testSwitchedOffWhileABatchIsOutLeavesNoQueueFile() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("beta-off-" + UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        var clock = Date(timeIntervalSince1970: 1_794_672_000)
        var counter: UInt8 = 0
        let env = BetaReports.Env(beta: true, build: "27", ios: "26", phone: "iPhone17,1",
                                  network: { "wifi" }, torUp: { true }, now: { clock },
                                  random: { n in (0..<n).map { _ in counter &+= 37; return counter } })
        var held: ((BetaReports.Outcome) -> Void)?
        let onion = "http://" + String(repeating: "a", count: 52) + "abcd.onion/r"
        let r = BetaReports(dir: dir, env: env, destination: onion) { _, _, _, done in held = done }
        r.markSeen()
        XCTAssertTrue(r.record(["step": "mint.swap", "ms": 5635, "outcome": "ok", "code": "http.200",
                                "mint": "minibits", "counts": ["pieces": 21, "outputs": 3]]))
        clock = clock.addingTimeInterval(8 * 3600)
        r.flushIfDue()
        XCTAssertNotNil(held, "a batch is in flight")
        r.setOn(false)
        let q = dir.appendingPathComponent("queue.json")
        XCTAssertFalse(FileManager.default.fileExists(atPath: q.path), "off deletes the queue")
        held?(.took)
        XCTAssertFalse(FileManager.default.fileExists(atPath: q.path), "and the batch taken after it writes none")
    }
}
