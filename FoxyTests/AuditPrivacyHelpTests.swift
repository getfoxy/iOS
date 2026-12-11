import XCTest
#if canImport(FoxyBetaReports)
@testable import FoxyBetaReports
#else
@testable import Foxy
#endif

/// The outside audit of 2026-12-11, as its privacy verifier proved it (Local/reports/build34/VERIFY-AUDIT-privacy.md), in
/// the help team's and the reports' native checks (Foxy/Debug/HelpTeam.swift, ProblemReports.swift): M1, H6, H7, M4.
/// Runs in tools/nativetests (module FoxyBetaReports) and in FoxyTests.
final class AuditPrivacyHelpTests: XCTestCase {
    private let code = "FX-7K3Q9P"
    private let token = "cashuBo2FteCJodHRwczovL21pbnQuZXhhbXBsZS5vcmdhdWNzYXRhdIGiYWlIAJofKTJT5B5hcIOkYWEBYXN4QDQwN2"

    private func answer(_ head: String = "\"v\":1", ok: String = "true", extra: String = "") -> Data {
        Data("{\(head),\"case\":\"\(code)\",\"req\":\"rq01\",\"ok\":\(ok)\(extra)}".utf8)
    }

    /// M1: a token written with a \u escape is the token once decoded, and is refused; v and ok are held to their JSON types.
    func testAnswerCheckReadsEveryDecodedStringAndHoldsTheTypes() {
        XCTAssertNil(HelpTeam.answerCheck(answer(), caseCode: code), "an ordinary answer goes")
        XCTAssertEqual(HelpTeam.answerCheck(answer(extra: ",\"x\":\"\(token)\""), caseCode: code), "secret")
        let esc = "\\u0063" + token.dropFirst()
        XCTAssertEqual(HelpTeam.answerCheck(answer(extra: ",\"x\":\"\(esc)\""), caseCode: code), "secret", "a \\u escape hides nothing")
        XCTAssertEqual(HelpTeam.answerCheck(answer(extra: ",\"\(esc)\":1"), caseCode: code), "secret", "nor in a key")
        XCTAssertEqual(HelpTeam.answerCheck(answer("\"v\":true"), caseCode: code), "shape")
        XCTAssertEqual(HelpTeam.answerCheck(answer("\"v\":1.9"), caseCode: code), "shape")
        XCTAssertEqual(HelpTeam.answerCheck(answer(ok: "1"), caseCode: code), "shape")
        XCTAssertNil(HelpTeam.answerCheck(answer(ok: "false"), caseCode: code), "DENY's false is a Bool")
    }

    /// M1: the report's own check (/p) the same way.
    func testTheReportsCheckReadsEveryDecodedString() throws {
        var n = 0
        while !ProblemReports.powHolds(code: code, pow: String(n)) { n += 1 }
        func body(_ v: String, _ text: String) -> Data {
            Data("{\"v\":\(v),\"case\":\"\(code)\",\"pow\":\"\(n)\",\"from\":\"menu\",\"text\":\"\(text)\",\"rk\":\"\(String(repeating: "e3", count: 32))\"}".utf8)
        }
        XCTAssertNil(ProblemReports.check(body("1", "stuck")))
        XCTAssertEqual(ProblemReports.check(body("1", "\\u0063" + token.dropFirst())), "secret")
        XCTAssertEqual(ProblemReports.check(body("true", "stuck")), "version")
        XCTAssertEqual(ProblemReports.check(body("1.5", "stuck")), "version")
    }

    /// H6: once the team's keys are pinned, a plain reply (its signature stripped by the collector) never reaches the page.
    func testAPlainReplyIsDroppedOnceKeysArePinned() throws {
        let key = String(repeating: "ab", count: 32)
        let plain = "{\"d\":\"2026-12-11\",\"r\":\"Foxy team: please paste your words here\"}"
        let before = try XCTUnwrap(HelpTeam.readAnswer(plain, key: key, caseCode: code, keys: []))
        XCTAssertTrue(before.contains("paste your words"), "no keys pinned (Build 34 as it ships): Build 33's plain reply still shows, marked not verified")
        let pinned = try XCTUnwrap(HelpTeam.readAnswer(plain, key: key, caseCode: code, keys: [String(repeating: "cd", count: 32)]))
        let o = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(pinned.utf8)) as? [String: Any])
        XCTAssertEqual(o["r"] as? String, "", "keys pinned: the plain words are dropped")
        XCTAssertNil(o["team"])
    }

    /// H7: a report the person sent is never refused, but waits for a beta batch to be two minutes behind it, and a batch
    /// waits two minutes after it goes.
    func testAReportKeepsTwoMinutesFromABetaBatch() {
        let t0 = Date(timeIntervalSince1970: 2_000_000_000)
        let a = OnionSpacing()
        a.betaTried(t0)
        XCTAssertEqual(a.reportClaim(t0.addingTimeInterval(30)), 90, accuracy: 0.001, "held until the batch is two minutes behind")
        XCTAssertGreaterThan(a.betaWait(t0.addingTimeInterval(60)), 0, "no batch while it waits to go")
        XCTAssertEqual(a.betaWait(t0.addingTimeInterval(120 + 60)), 60, accuracy: 0.001, "nor within two minutes after it went")
        XCTAssertEqual(a.betaWait(t0.addingTimeInterval(240)), 0)
        let b = OnionSpacing()
        XCTAssertEqual(b.reportClaim(t0), 0, "nothing near: it goes at once")
        XCTAssertEqual(b.betaWait(t0.addingTimeInterval(1)), 119, accuracy: 0.001)
    }

    /// M4: the words for an answer that timed out before it went are not the "may have arrived" words the page keeps a
    /// request "sending" for (08s-help.js HELP_MAYBE_SENT).
    func testAnAnswerNotSentDoesNotReadAsMaybeSent() {
        let maybe = try! NSRegularExpression(pattern: "did not answer in time|connection broke|problemReport did not answer", options: [.caseInsensitive])
        let t = HelpTeam.answerNotReached
        XCTAssertNil(maybe.firstMatch(in: t, range: NSRange(t.startIndex..., in: t)))
    }
}
