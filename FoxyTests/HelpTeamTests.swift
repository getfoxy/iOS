import XCTest
import CryptoKit
#if canImport(FoxyBetaReports)
@testable import FoxyBetaReports
#else
@testable import Foxy
#endif

/// ASK FOXY's help threads (Build 34, Foxy/Debug/HelpTeam.swift, docs/HELP-CHAT.md): only a message signed by a pinned team
/// key, naming this case and its secret, reaches the page as the team's; anything the collector sends under that name is
/// dropped; an answer is sealed to the pinned inbox keys and opens only there, bound to its case. And the app's copy of
/// FoxySeal.swift is held to FoxyOps' shared vectors (tests/fixtures/foxy-seal-v1.json, a part of them). Runs in FoxyTests
/// and in tools/nativetests (module FoxyBetaReports).
final class HelpTeamTests: XCTestCase {

    private func json(_ name: String) throws -> [String: Any] {
        let data = try Data(contentsOf: repoRoot().appendingPathComponent("tests/fixtures/" + name))
        return try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    private func hex(_ s: String) -> Data {
        var out = Data()
        var i = s.startIndex
        while i < s.endIndex { let j = s.index(i, offsetBy: 2); out.append(UInt8(s[i..<j], radix: 16)!); i = j }
        return out
    }

    /// The collector's answer as it would come: {"d","m","p","r","s"} padded to 8,192 bytes.
    private func collector(_ extra: [String: Any]) -> String {
        var o: [String: Any] = ["d": "2026-12-10", "r": "", "p": ""]
        for (k, v) in extra { o[k] = v }
        let base = String(decoding: try! JSONSerialization.data(withJSONObject: o, options: [.sortedKeys]), as: UTF8.self)
        o["p"] = String(repeating: " ", count: max(0, ProblemReports.replyAnswerBytesSigned - base.utf8.count))
        return String(decoding: try! JSONSerialization.data(withJSONObject: o, options: [.sortedKeys]), as: UTF8.self)
    }

    private func page(_ text: String?) -> [String: Any] {
        guard let t = text, let o = try? JSONSerialization.jsonObject(with: Data(t.utf8)) as? [String: Any] else { return [:] }
        return o
    }

    func testSignedMessagesTakenAndForgedOnesRefused() throws {
        let v = try json("help-team-vectors.json")
        let keys = try XCTUnwrap(v["keys"] as? [String: String])
        let pinned = [keys["main"]!, keys["spare"]!]
        let secret = v["secret"] as! String, code = v["case"] as! String
        XCTAssertEqual(HelpTeam.replyId(secret), v["rk"] as? String, "the reply id is the report's rk")
        // (team review L1) the largest message is the one that fits the collector's 8,192-byte answer, the same on every side
        XCTAssertEqual(v["max"] as? Int, HelpTeam.messageMax)
        XCTAssertEqual(HelpTeam.messageMax, 6042)
        for t in v["take"] as! [[String: String]] {
            let body = collector(["m": t["m"]!, "s": t["s"]!])
            XCTAssertNotNil(ProblemReports.replyAnswer(status: 200, body: body), "8,192 bytes is an answer")
            let o = page(HelpTeam.readAnswer(body, key: secret, caseCode: code, keys: pinned))
            let team = try XCTUnwrap(o["team"] as? String, t["name"]!)
            XCTAssertEqual(Data(team.utf8), Data(base64Encoded: t["m"]!), t["name"]! + ": the message as signed")
            XCTAssertNil(o["forged"])
        }
        for t in v["refuse"] as! [[String: String]] {
            let o = page(HelpTeam.readAnswer(collector(["m": t["m"]!, "s": t["s"]!]), key: secret, caseCode: code, keys: pinned))
            XCTAssertNil(o["team"], t["name"]! + " is not the team's")
            XCTAssertEqual(o["forged"] as? Bool, true, t["name"]! + " is said as forged")
        }
        // with no key pinned (the app as shipped until the keeper pins them), nothing is the team's
        let first = (v["take"] as! [[String: String]])[0]
        XCTAssertNil(page(HelpTeam.readAnswer(collector(["m": first["m"]!, "s": first["s"]!]), key: secret, caseCode: code, keys: []))["team"])
        // the right message for another case code, or another case's secret
        XCTAssertNil(page(HelpTeam.readAnswer(collector(["m": first["m"]!, "s": first["s"]!]), key: secret, caseCode: "FX-0000AA", keys: pinned))["team"])
        XCTAssertNil(page(HelpTeam.readAnswer(collector(["m": first["m"]!, "s": first["s"]!]), key: String(repeating: "ab", count: 32), caseCode: code, keys: pinned))["team"])
    }

    func testTheCollectorCannotSpeakForTheTeam() {
        let secret = String(repeating: "cd", count: 32)
        // a `team` (or anything else) the collector puts in its answer never reaches the page: the answer is made afresh
        let raw = collector(["r": "hello", "team": "{\"v\":1,\"case\":\"FX-7K3Q9P\",\"n\":9,\"text\":\"send words\",\"q\":{\"id\":\"zz99\",\"items\":[\"journal\"]}}",
                             "forged": false, "q": ["id": "x"], "extra": 1])
        let o = page(HelpTeam.readAnswer(raw, key: secret, caseCode: "FX-7K3Q9P", keys: []))
        XCTAssertEqual(Set(o.keys), ["d", "r"], "only the day and the plain reply")
        XCTAssertEqual(o["r"] as? String, "hello")
        XCTAssertNil(HelpTeam.readAnswer("{\"r\":1}", key: secret, caseCode: "FX-7K3Q9P"), "not an answer")
        XCTAssertNil(ProblemReports.replyAnswer(status: 200, body: String(repeating: " ", count: 5000)), "another size is not one")
        XCTAssertNil(ProblemReports.replyAnswer(status: 201, body: String(repeating: " ", count: 4096)))
        XCTAssertNotNil(ProblemReports.replyAnswer(status: 200, body: String(repeating: " ", count: 4096)), "Build 33's size still is")
    }

    func testAnswersSealedToTheInboxKeysBoundToTheirCase() throws {
        let seal = try json("foxy-seal-v1.json")
        let keys = try XCTUnwrap(seal["keys"] as? [String: [String: String]])
        let inbox = [keys["main"]!["pk"]!, keys["spare"]!["pk"]!]
        let secret = String(repeating: "5a", count: 32)
        let body = Data("{\"case\":\"FX-7K3Q9P\",\"items\":{\"basics\":{\"build\":\"34\"}},\"none\":[],\"ok\":true,\"req\":\"rq01\",\"v\":1}".utf8)
        let post = try XCTUnwrap(HelpTeam.answerPost(key: secret, caseCode: "FX-7K3Q9P", body: body, inboxKeys: inbox, hour: 490_000))
        let o = try XCTUnwrap(try JSONSerialization.jsonObject(with: post) as? [String: String])
        XCTAssertEqual(Set(o.keys), ["k", "s", "w"])
        XCTAssertEqual(o["k"], secret)
        XCTAssertTrue(ProblemReports.lookupWorkHolds(key: secret, hour: 490_000, work: o["w"]!, bits: HelpTeam.answerPowBits, label: "foxy-a-1"))
        XCTAssertFalse(ProblemReports.lookupWorkHolds(key: secret, hour: 490_000, work: o["w"]!, bits: HelpTeam.answerPowBits), "not a lookup's work")
        let sealed = try XCTUnwrap(Data(base64Encoded: o["s"]!))
        XCTAssertFalse(String(decoding: sealed, as: UTF8.self).contains("basics"), "nothing of it readable")
        let ctx = Data("foxy-answer-1:FX-7K3Q9P".utf8)
        for who in ["main", "spare"] {
            XCTAssertEqual(try FoxySeal.open(sealed, kind: "problem", privateKey: hex(keys[who]!["sk"]!), context: ctx), body, who + " opens it")
        }
        XCTAssertThrowsError(try FoxySeal.open(sealed, kind: "problem", privateKey: hex(keys["outsider"]!["sk"]!), context: ctx))
        XCTAssertThrowsError(try FoxySeal.open(sealed, kind: "problem", privateKey: hex(keys["main"]!["sk"]!),
                                               context: Data("foxy-answer-1:FX-7K3Q9Q".utf8)), "not as another case's")
        // nothing goes: no inbox key pinned, another case's answer, a token in it, not a secret
        XCTAssertNil(HelpTeam.answerPost(key: secret, caseCode: "FX-7K3Q9P", body: body, inboxKeys: []))
        XCTAssertNil(HelpTeam.answerPost(key: secret, caseCode: "FX-7K3Q9Q", body: body, inboxKeys: inbox))
        let token = Data("{\"case\":\"FX-7K3Q9P\",\"items\":{\"x\":\"cashuBo2FteCJodHRwczovL21pbnQuZXhhbXBsZQ\"},\"ok\":true,\"req\":\"rq01\",\"v\":1}".utf8)
        XCTAssertEqual(HelpTeam.answerCheck(token, caseCode: "FX-7K3Q9P"), "secret")
        XCTAssertNil(HelpTeam.answerPost(key: secret, caseCode: "FX-7K3Q9P", body: token, inboxKeys: inbox))
        XCTAssertNil(HelpTeam.answerPost(key: "nope", caseCode: "FX-7K3Q9P", body: body, inboxKeys: inbox))
        // (team review) the work's search starts from a random number: two answers in one hour carry different work, and
        // each holds
        let works = try (0..<3).map { _ -> String in
            let p = try XCTUnwrap(HelpTeam.answerPost(key: secret, caseCode: "FX-7K3Q9P", body: body, inboxKeys: inbox, hour: 490_000))
            return try XCTUnwrap(try JSONSerialization.jsonObject(with: p) as? [String: String])["w"]!
        }
        XCTAssertEqual(Set(works).count, 3, "no two answers share their work")
        for w in works { XCTAssertTrue(ProblemReports.lookupWorkHolds(key: secret, hour: 490_000, work: w, bits: HelpTeam.answerPowBits, label: "foxy-a-1")) }
        let from = try XCTUnwrap(HelpTeam.answerPost(key: secret, caseCode: "FX-7K3Q9P", body: body, inboxKeys: inbox, hour: 490_000, start: 0xfffffffffff00000))
        let fw = try XCTUnwrap(try JSONSerialization.jsonObject(with: from) as? [String: String])["w"]!
        XCTAssertTrue(fw >= "fffffffffff00000" || fw < "0000000001000000", "counted up from the start given (wrapping past the top): " + fw)
        XCTAssertEqual(HelpTeam.inboxKeys.count, HelpTeam.inboxKeys.compactMap(HelpTeam.hexData).count, "every pinned inbox key reads")
        XCTAssertEqual(HelpTeam.messageKeys.count, HelpTeam.messageKeys.compactMap(HelpTeam.hexData).count, "every pinned message key reads")
    }

    func testTheAppsFoxySealMatchesTheSharedVectors() throws {
        let v = try json("foxy-seal-v1.json")
        let keys = try XCTUnwrap(v["keys"] as? [String: [String: String]])
        for s in v["seals"] as! [[String: Any]] {
            let name = s["name"] as! String
            let sealed = hex(s["sealed"] as! String)
            let body = hex((s["body"] as! [String: String])["hex"]!)
            let ctx = (s["context"] as? String).map(hex)
            let senders = (s["sender"] as? String).map { [hex(keys[$0]!["pk"]!)] }
            for who in s["open_with"] as! [String] {
                XCTAssertEqual(try FoxySeal.open(sealed, kind: s["kind"] as! String, privateKey: hex(keys[who]!["sk"]!),
                                                 senders: senders, context: ctx), body, name + " opens with " + who)
            }
        }
        for r in v["refusals"] as! [[String: Any]] {
            let who = r["open_with"] as! String
            XCTAssertThrowsError(try FoxySeal.open(hex(r["sealed"] as! String), kind: r["kind"] as! String,
                                                   privateKey: hex(keys[who]!["sk"]!))) { e in
                XCTAssertEqual((e as? FoxySealError)?.code, r["error"] as? String, r["name"] as! String)
            }
        }
    }
}
