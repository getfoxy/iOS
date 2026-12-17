import XCTest
import CryptoKit
#if canImport(FoxyDiagnostics)
@testable import FoxyDiagnostics
#else
@testable import Foxy
#endif

/// REPORT A PROBLEM's phone check (Foxy/Debug/ProblemReports.swift): only a report of the page's shape goes, to the beta
/// collector's onion at /p, and never one holding a token, a key or an invoice. Runs in FoxyTests and in tools/nativetests
/// (module FoxyDiagnostics).
final class ProblemReportsTests: XCTestCase {

    private static var pows: [String: String] = [:]
    private func pow(_ code: String) -> String {
        if let p = Self.pows[code] { return p }
        var n = 0
        while !ProblemReports.powHolds(code: code, pow: String(n)) { n += 1 }
        Self.pows[code] = String(n)
        return String(n)
    }

    private func body(_ change: (inout [String: Any]) -> Void = { _ in }) -> Data {
        let code = "FX-7K3Q9M"
        var o: [String: Any] = [
            "v": 1, "case": code, "pow": pow(code), "from": "menu", "text": "my payment is stuck", "rk": String(repeating: "e3", count: 32),
            "app": ["build": "33", "ios": "26", "lang": "en", "page": "be2bd8de", "phone": "iPhone17,1"],
            "path": [String](), "answers": [String: Any](), "notes": [String](), "pasted": NSNull(), "payment": NSNull(),
            "journal": NSNull(),
        ]
        change(&o)
        return try! JSONSerialization.data(withJSONObject: o, options: [.sortedKeys])
    }

    func testAReportOfThePagesShapeGoes() {
        XCTAssertNil(ProblemReports.check(body()))
    }

    func testTheAddressIsTheBetaCollectorsOnionAtP() {
        let url = ProblemReports.destinationURL()
        XCTAssertEqual(url?.path, "/p")
        XCTAssertEqual(url?.host, Diagnostics.destinationURL(Diagnostics.destination)?.host)
        XCTAssertNil(ProblemReports.destinationURL(""), "no beta address, no report address")
        XCTAssertNil(ProblemReports.destinationURL("https://example.com/r"), "never a clear-net address")
    }

    func testAnExtraFieldIsRefused() {
        XCTAssertEqual(ProblemReports.check(body { $0["balance"] = 50000 }), "field balance")
        XCTAssertEqual(ProblemReports.check(body { $0["words"] = "abandon ability" }), "field words")
    }

    func testTheShapesOfSecretsAreRefusedAnywhere() {
        let token = "cashuBo2FteBtodHRwczovL21pbnQubWluaWJpdHMuY2FzaGFhdWNzYXRhdIGiYWlIAJofKTJT5B5hcIOkYWEBYXN4QDdj"
        XCTAssertEqual(ProblemReports.check(body { $0["text"] = "here " + token }), "secret")
        XCTAssertEqual(ProblemReports.check(body { $0["answers"] = ["pasted": "lnbc2500u1pvjluezpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypq"] }), "secret")
        XCTAssertEqual(ProblemReports.check(body { $0["text"] = "nsec1" + String(repeating: "q", count: 58) }), "secret")
    }

    func testTheReplyKeysIdIsNeededAndOfItsShape() {
        XCTAssertEqual(ProblemReports.check(body { $0.removeValue(forKey: "rk") }), "rk")
        XCTAssertEqual(ProblemReports.check(body { $0["rk"] = String(repeating: "E3", count: 32) }), "rk")
        XCTAssertEqual(ProblemReports.check(body { $0["rk"] = String(repeating: "e3", count: 31) }), "rk")
    }

    /// The reply's lookup carries the case's secret and its proof of work alone, in a body of one size, to the same onion
    /// at /q; only an answer of the collector's one size is taken.
    func testTheReplyLookupCarriesTheSecretAndItsWorkAloneToQ() {
        let key = String(repeating: "ab", count: 32)
        let lookup = ProblemReports.replyLookup(key, hour: 493_000, isSandbox: true, start: 0)
        // the shared vector: FoxyBeta server/test/reply.test.js holds the same work for the same secret and hour
        XCTAssertEqual(lookup.map { String(decoding: $0, as: UTF8.self) }, "{\"k\":\"\(key)\",\"w\":\"000000000004bd3b\"}")
        XCTAssertEqual(lookup?.count, 95)
        XCTAssertNil(ProblemReports.replyLookup(String(repeating: "AB", count: 32), isSandbox: true), "never another shape")
        XCTAssertNil(ProblemReports.replyLookup(key + "\",\"x\":\"1", isSandbox: true), "never anything beside it")
        XCTAssertNil(ProblemReports.replyLookup("", isSandbox: true))
        XCTAssertEqual(ProblemReports.replyURL()?.path, "/q")
        XCTAssertEqual(ProblemReports.replyURL()?.host, ProblemReports.destinationURL()?.host)
        XCTAssertNil(ProblemReports.replyURL(""), "no beta address, no lookup")
        XCTAssertNil(ProblemReports.replyURL("https://example.com/r"), "never a clear-net address")
        let full = String(repeating: " ", count: 4096)
        XCTAssertEqual(ProblemReports.replyAnswer(status: 200, body: full), full)
        XCTAssertNil(ProblemReports.replyAnswer(status: 200, body: "{}"), "only the collector's one size")
        XCTAssertNil(ProblemReports.replyAnswer(status: 400, body: full))
    }

    /// ASK FOXY's "Report a problem" chip (2026-12-10): a report from the chat, with no payment, goes like the others.
    func testEveryPlaceAReportComesFromGoesTheChatIncluded() {
        for from in ["menu", "payment", "findlost", "chat"] {
            XCTAssertNil(ProblemReports.check(body { $0["from"] = from }), from)
        }
    }

    func testCaseCodeProofOfWorkSizeAndVersion() {
        XCTAssertEqual(ProblemReports.check(body { $0["case"] = "FX-7K3Q9I" }), "case", "no I in a case code")
        XCTAssertEqual(ProblemReports.check(body { $0["pow"] = "x" }), "pow")
        XCTAssertEqual(ProblemReports.check(body { $0["v"] = 2 }), "version")
        XCTAssertEqual(ProblemReports.check(body { $0["from"] = "elsewhere" }), "from")
        XCTAssertEqual(ProblemReports.check(body { $0["text"] = String(repeating: "a", count: 601) }), "text")
        XCTAssertEqual(ProblemReports.check(body { $0["path"] = [String](repeating: "x", count: 70_000) }), "too large")
        XCTAssertEqual(ProblemReports.check(Data("[1]".utf8)), "not an object")
        XCTAssertEqual(ProblemReports.check(Data()), "empty")
    }

    func testTheProofOfWorkIsTwentyBits() {
        XCTAssertEqual(ProblemReports.powBits, 20)
        // a nonce with 16 to 19 leading zero bits (enough before) is refused now
        let code = "FX-7K3Q9M"
        var n = 0
        while true {
            let bits = Diagnostics.leadingZeroBits(SHA256.hash(data: Data("foxy-problem-1:\(code):\(n)".utf8)))
            if bits >= 16 && bits < 20 { break }
            n += 1
        }
        XCTAssertFalse(ProblemReports.powHolds(code: code, pow: String(n)))
    }

    func testTheAppStoreSwitchIsOneNamedLine() {
        XCTAssertTrue(ProblemReports.allowOnAppStore, "App Store builds may send while the keeper decides (board d20)")
        XCTAssertTrue(ProblemReports.maySend(isSandbox: true, allowOnAppStore: false), "a beta build always may")
        XCTAssertTrue(ProblemReports.maySend(isSandbox: false, allowOnAppStore: true))
        XCTAssertFalse(ProblemReports.maySend(isSandbox: false, allowOnAppStore: false), "switched off: an App Store build sends nothing")
    }

    /// (Build 34, the keeper's ask: a screen showing a case asks every ~10 s) The collector refuses work it has seen (and
    /// answers "no reply"): two lookups of one case in one hour must carry different work, each holding, so the second is
    /// not taken as a replay and the reply is not hidden until the hour turns.
    func testTwoLookupsOfOneCaseInOneHourCarryDifferentWork() {
        let key = String(repeating: "ab", count: 32)
        let works: [String] = (0..<4).compactMap { _ in
            guard let d = ProblemReports.replyLookup(key, hour: 493_000, isSandbox: true),
                  let o = try? JSONSerialization.jsonObject(with: d) as? [String: String] else { return nil }
            XCTAssertEqual(d.count, 95, "the same one size")
            XCTAssertEqual(Set(o.keys), ["k", "w"], "the secret and its work, nothing else")
            return o["w"]
        }
        XCTAssertEqual(works.count, 4)
        XCTAssertEqual(Set(works).count, 4, "each lookup its own work: \(works)")
        for w in works { XCTAssertTrue(ProblemReports.lookupWorkHolds(key: key, hour: 493_000, work: w)) }
    }

    /// Review L3: a lookup follows the App Store switch as sending does: switched off, an App Store build asks nothing.
    func testTheReplyLookupFollowsTheAppStoreSwitch() {
        let key = String(repeating: "cd", count: 32)
        XCTAssertNil(ProblemReports.replyLookup(key, hour: 1, isSandbox: false, allowOnAppStore: false))
        XCTAssertNotNil(ProblemReports.replyLookup(key, hour: 1, isSandbox: false, allowOnAppStore: true))
        XCTAssertNotNil(ProblemReports.replyLookup(key, hour: 1, isSandbox: true, allowOnAppStore: false))
    }

    /// Review M2: each lookup carries 18 bits of work over its secret and the hour; measured here (the phone's older
    /// models are a few times slower than a Mac, so under a second there).
    func testTheLookupsWorkIsEighteenBitsAndQuick() {
        XCTAssertEqual(ProblemReports.lookupPowBits, 18)
        let key = String(repeating: "ab", count: 32)
        XCTAssertTrue(ProblemReports.lookupWorkHolds(key: key, hour: 493_000, work: "000000000004bd3b"))
        XCTAssertFalse(ProblemReports.lookupWorkHolds(key: key, hour: 493_001, work: "000000000004bd3b"), "another hour, another work")
        XCTAssertFalse(ProblemReports.lookupWorkHolds(key: key, hour: 493_000, work: "000000000004BD3B"))
        var total: TimeInterval = 0
        let runs = 12
        for i in 0..<runs {
            let k = String(repeating: String(format: "%02x", i + 16), count: 32)
            let start = Date()
            let w = ProblemReports.lookupWork(key: k, hour: 493_000 + i)
            total += Date().timeIntervalSince(start)
            XCTAssertTrue(ProblemReports.lookupWorkHolds(key: k, hour: 493_000 + i, work: w))
        }
        print("lookup work: \(Int(total / Double(runs) * 1000)) ms on average over \(runs)")
        XCTAssertLessThan(total / Double(runs), 0.5)
    }

    /// (Build 34 review of reply-fast, M1 and M2) A screen's watch of one case: its own circuit name for the visit (16 hex
    /// from the page), bound to the first case asked on it and never another, ended once the screen goes (nothing more
    /// posted on it), and nothing posted on it while money moves or the card sheet is up.
    func testAWatchKeepsOneCircuitToOneCaseAndEndsWithTheScreen() {
        let w = ReplyWatches()
        XCTAssertTrue(ReplyWatches.isLabel("0123456789abcdef"))
        for bad in ["", "0123456789ABCDEF", "0123456789abcde", "0123456789abcdef0", "reply-0123456789"] {
            XCTAssertFalse(ReplyWatches.isLabel(bad), bad)
        }
        XCTAssertEqual(w.circuit("0123456789abcdef", caseCode: "FX-AB12CD"), "reply-w-0123456789abcdef", "the visit's one circuit")
        XCTAssertEqual(w.circuit("0123456789abcdef", caseCode: "FX-AB12CD"), "reply-w-0123456789abcdef", "the same again for the same case")
        XCTAssertNil(w.circuit("0123456789abcdef", caseCode: "FX-7K3Q9M"), "never a second case on one circuit")
        XCTAssertNil(w.circuit("0123456789ABCDEF", caseCode: "FX-AB12CD"), "never a name of another shape")
        XCTAssertNil(w.circuit("1123456789abcdef", caseCode: "not a code"))
        XCTAssertTrue(w.mayPost("0123456789abcdef", moneyOut: false, cardUp: false))
        XCTAssertFalse(w.mayPost("0123456789abcdef", moneyOut: true, cardUp: false), "money moving: the lookup is not sent")
        XCTAssertFalse(w.mayPost("0123456789abcdef", moneyOut: false, cardUp: true), "a card sheet up: not sent")
        XCTAssertEqual(w.end("0123456789abcdef"), "reply-w-0123456789abcdef", "the screen went: the circuit to close")
        XCTAssertFalse(w.mayPost("0123456789abcdef", moneyOut: false, cardUp: false), "ended: nothing more posted on it")
        XCTAssertNil(w.circuit("0123456789abcdef", caseCode: "FX-AB12CD"), "an ended watch is never asked on again")
        XCTAssertNil(w.end("fedcba9876543210"), "a watch never begun: nothing to close")
        // bounded: a long life of screens keeps a few hundred names at most
        for i in 0..<1000 { _ = w.circuit(String(format: "%016x", i + 1_000_000), caseCode: "FX-AB12CD") }
        XCTAssertLessThanOrEqual(w.count, ReplyWatches.most)
    }

    /// Review M1: a lookup and a beta batch never within two minutes of each other, either side.
    func testLookupsAndBetaBatchesKeepTwoMinutesApart() {
        let t0 = Date(timeIntervalSince1970: 2_000_000_000)
        let a = OnionSpacing()
        XCTAssertTrue(a.replyClaim(t0), "nothing near: the lookup goes")
        XCTAssertEqual(a.diagWait(t0.addingTimeInterval(30)), 90, accuracy: 0.001, "a batch 30 s after it waits 90 s more")
        XCTAssertEqual(a.diagWait(t0.addingTimeInterval(120)), 0, "two minutes on, it goes")
        let b = OnionSpacing()
        b.diagTried(t0)
        XCTAssertFalse(b.replyClaim(t0.addingTimeInterval(119)), "a lookup within two minutes after a batch: not now")
        XCTAssertTrue(b.replyClaim(t0.addingTimeInterval(121)))
        let c = OnionSpacing()
        c.diagPlanned(t0.addingTimeInterval(100))
        XCTAssertFalse(c.replyClaim(t0), "a batch planned within two minutes: not now")
        c.diagPlanned(nil)
        XCTAssertTrue(c.replyClaim(t0), "the plan dropped (Foxy put away): it goes")
        let d = OnionSpacing()
        d.diagPlanned(t0.addingTimeInterval(200))
        XCTAssertTrue(d.replyClaim(t0), "a batch planned more than two minutes on: the lookup goes, and the batch will wait")
        XCTAssertEqual(d.diagWait(t0.addingTimeInterval(200)), 0)
        XCTAssertEqual(ProblemReports.replyNotNow, "Not now: asked again later.", "the page's PROBLEM_REPLY_SPACING")
    }
}
