import XCTest
import CryptoKit
#if canImport(FoxyBetaReports)
@testable import FoxyBetaReports
#else
@testable import Foxy
#endif

/// REPORT A PROBLEM's phone check (Foxy/Debug/ProblemReports.swift): only a report of the page's shape goes, to the beta
/// collector's onion at /p, and never one holding a token, a key or an invoice. Runs in FoxyTests and in tools/nativetests
/// (module FoxyBetaReports).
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
        XCTAssertEqual(url?.host, BetaReports.destinationURL(BetaReports.destination)?.host)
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

    /// The reply's lookup carries the case's secret alone, in a body of one size, to the same onion at /q; only an answer
    /// of the collector's one size is taken.
    func testTheReplyLookupCarriesTheSecretAloneToQ() {
        let key = String(repeating: "ab", count: 32)
        let lookup = ProblemReports.replyLookup(key)
        XCTAssertEqual(lookup.map { String(decoding: $0, as: UTF8.self) }, "{\"k\":\"\(key)\"}")
        XCTAssertEqual(lookup?.count, 72)
        XCTAssertNil(ProblemReports.replyLookup(String(repeating: "AB", count: 32)), "never another shape")
        XCTAssertNil(ProblemReports.replyLookup(key + "\",\"x\":\"1"), "never anything beside it")
        XCTAssertNil(ProblemReports.replyLookup(""))
        XCTAssertEqual(ProblemReports.replyURL()?.path, "/q")
        XCTAssertEqual(ProblemReports.replyURL()?.host, ProblemReports.destinationURL()?.host)
        XCTAssertNil(ProblemReports.replyURL(""), "no beta address, no lookup")
        XCTAssertNil(ProblemReports.replyURL("https://example.com/r"), "never a clear-net address")
        let full = String(repeating: " ", count: 4096)
        XCTAssertEqual(ProblemReports.replyAnswer(status: 200, body: full), full)
        XCTAssertNil(ProblemReports.replyAnswer(status: 200, body: "{}"), "only the collector's one size")
        XCTAssertNil(ProblemReports.replyAnswer(status: 400, body: full))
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
            let bits = BetaReports.leadingZeroBits(SHA256.hash(data: Data("foxy-problem-1:\(code):\(n)".utf8)))
            if bits >= 16 && bits < 20 { break }
            n += 1
        }
        XCTAssertFalse(ProblemReports.powHolds(code: code, pow: String(n)))
    }

    func testTheAppStoreSwitchIsOneNamedLine() {
        XCTAssertTrue(ProblemReports.allowOnAppStore, "App Store builds may send while the keeper decides (board d20)")
        XCTAssertTrue(ProblemReports.maySend(isBeta: true, allowOnAppStore: false), "a beta build always may")
        XCTAssertTrue(ProblemReports.maySend(isBeta: false, allowOnAppStore: true))
        XCTAssertFalse(ProblemReports.maySend(isBeta: false, allowOnAppStore: false), "switched off: an App Store build sends nothing")
    }
}
