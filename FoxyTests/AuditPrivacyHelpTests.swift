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

    /// H7 (review R1): a report waits only for a batch that LEFT under two minutes ago; it is noted as it goes, so a batch
    /// waits two minutes after it; a report the phone answers "not yet" is noted as nothing.
    func testAReportKeepsTwoMinutesFromABetaBatch() {
        let t0 = Date(timeIntervalSince1970: 2_000_000_000)
        let a = OnionSpacing()
        a.betaTried(t0)
        XCTAssertEqual(a.reportClaim(t0.addingTimeInterval(30)), 90, accuracy: 0.001, "a batch left 30 s ago: not yet, 90 s more")
        XCTAssertEqual(a.betaWait(t0.addingTimeInterval(31)), 0, "a report told not yet is noted as nothing")
        XCTAssertEqual(a.reportClaim(t0.addingTimeInterval(121)), 0, "two minutes on, it goes")
        XCTAssertEqual(a.betaWait(t0.addingTimeInterval(122)), 119, accuracy: 0.001, "and a batch waits two minutes after it")
        let b = OnionSpacing()
        XCTAssertEqual(b.reportClaim(t0), 0, "no batch ever left: it goes at once")
        XCTAssertEqual(ProblemReports.reportNotYet(89.2), "Not yet: 90 s", "the page's PROBLEM_NOT_YET")
    }

    /// Review R5: the never-list compiled once, and it finds what the patterns find.
    func testTheNeverListIsCompiledOnce() {
        XCTAssertEqual(ProblemReports.neverCompiled.count, ProblemReports.never.count)
        XCTAssertTrue(ProblemReports.holdsNever("x " + token))
        XCTAssertTrue(ProblemReports.holdsNever("NSEC1" + String(repeating: "q", count: 58)), "(?i) kept")
        XCTAssertFalse(ProblemReports.holdsNever("cashu is nice and " + String(repeating: "ab", count: 32)))
        var rows: [[String: Any]] = []
        for i in 0..<2000 { rows.append(["k": "swap", "m": "https://mint.minibits.cash/Bitcoin", "i": i, "why": "row \(i)"]) }
        let began = Date()
        XCTAssertFalse(ProblemReports.neverIn(["rows": rows]))
        print("MEASURE  the never-list over 8,000 strings in \(Int(Date().timeIntervalSince(began) * 1000)) ms")
    }

    /// M4: the words for an answer that timed out before it went are not the "may have arrived" words the page keeps a
    /// request "sending" for (08s-help.js HELP_MAYBE_SENT).
    func testAnAnswerNotSentDoesNotReadAsMaybeSent() {
        let maybe = try! NSRegularExpression(pattern: "did not answer in time|connection broke|problemReport did not answer", options: [.caseInsensitive])
        let t = HelpTeam.answerNotReached
        XCTAssertNil(maybe.firstMatch(in: t, range: NSRange(t.startIndex..., in: t)))
    }
}
