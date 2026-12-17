import XCTest
#if canImport(FoxyWebStore)
@testable import FoxyWebStore
@testable import Foxy
#else
@testable import Foxy
#endif

/// What an older version left that its mint can say is done with (WebStore.swift `Leftovers`, StoreLaunch.swift
/// `LeftoverCheck`): which keys can be asked about, a token's pieces read from its text, their points, the mint's
/// answers, and the round brought into the file. tests/fixtures/leftovers.json holds old stores Build 26 left after
/// being emptied by a token (made by tests/store-leftovers.js on a test mint), what that mint said, and the record the
/// JavaScript side makes of each: the Swift must make the same, byte for byte. Runs in FoxyTests and tools/nativetests.
final class LeftoversTests: XCTestCase {

    /// A piece's Y, as the app gives the launch (StoreLaunch.leftoverY).
    static let yOf: (String) -> String? = { HashToCurve.y(secret: $0) }

    static func fixture() throws -> [[String: Any]] {
        let data = try Data(contentsOf: repoRoot().appendingPathComponent("tests/fixtures/leftovers.json"))
        let o = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        return try XCTUnwrap(o["cases"] as? [[String: Any]])
    }

    static func items(_ c: [String: Any]) -> [[String]] { (c["items"] as? [[String]]) ?? [] }
    static func now(_ c: [String: Any]) -> Date { Date(timeIntervalSince1970: ((c["now"] as? NSNumber)?.doubleValue ?? 0) / 1000) }

    /// A mint that answers as the fixture says it did: a piece's state by its Y (one it was not asked about is unspent,
    /// as a mint answers), an invoice by its id. Counts what it was asked.
    final class Replay {
        let said: [String: Any]?
        var asked: [URLRequest] = []
        init(_ said: [String: Any]?) { self.said = said }
        func send(_ r: URLRequest, _ done: @escaping (LeftoverCheck.Answer?, String?) -> Void) {
            asked.append(r)
            guard let said, let url = r.url else { DispatchQueue.main.async { done(nil, "the mint did not answer") }; return }
            let answer: LeftoverCheck.Answer
            if url.path.hasSuffix("/v1/checkstate") {
                let ys = ((try? JSONSerialization.jsonObject(with: r.httpBody ?? Data())) as? [String: Any])?["Ys"] as? [String] ?? []
                let table = said["checkstate"] as? [String: String] ?? [:]
                let states = ys.map { ["Y": $0, "state": table[$0.lowercased()] ?? "UNSPENT"] }
                answer = .init(status: 200, body: try! JSONSerialization.data(withJSONObject: ["states": states]))
            } else {
                let id = url.lastPathComponent
                if let q = (said["quotes"] as? [String: Any])?[id] {
                    answer = .init(status: 200, body: try! JSONSerialization.data(withJSONObject: q))
                } else {
                    answer = .init(status: 400, body: Data("{\"detail\":\"quote not found\",\"code\":20007}".utf8))
                }
            }
            DispatchQueue.main.async { done(answer, nil) }
        }
    }

    /// The launch's check on one store, against `send`, at `now`: the record it would write, or nil, or unclear.
    func checked(_ items: [[String]], now: Date, send: @escaping LeftoverCheck.Send) -> (outcome: LeftoverCheck.Outcome, record: String?) {
        let store = Leftovers.Store(items: items)
        let asks = store.asks(now: now)
        let c = LeftoverCheck(send: send, ready: { true }, yOf: { HashToCurve.y(secret: $0) })
        c.answerWait = 5
        var got: LeftoverCheck.Outcome?
        let done = expectation(description: "checked")
        c.run(asks.needed, extra: asks.extra, facts: { Leftovers.quoteFacts([store], $0) }, now: now) { got = $0; done.fulfill() }
        wait(for: [done], timeout: 30)
        guard case .answered(let v)? = got else { return (got ?? .unclear("none"), nil) }
        let round = store.round(verdicts: v, now: now, at: Int(now.timeIntervalSince1970))
        return (.answered(v), round.map { Leftovers.record(adding: [$0], to: nil)! })
    }

    // MARK: The fixture, against the JavaScript side

    func testEveryCaseTheJavaScriptSideMadeIsMadeTheSameHereByteForByte() throws {
        let cases = try Self.fixture()
        XCTAssertGreaterThanOrEqual(cases.count, 5)
        for c in cases {
            let name = c["name"] as? String ?? "?"
            let items = Self.items(c), now = Self.now(c)
            let store = Leftovers.Store(items: items)
            XCTAssertEqual(store.print, c["print"] as? String, "\(name): the print")
            let sorted = WebStore.sort(items, now: now)
            XCTAssertTrue(sorted.money.isEmpty, "\(name): \(sorted.money)")
            XCTAssertEqual(sorted.leftovers.sorted(), c["leftovers"] as? [String], "\(name): the leftovers")
            let asks = store.asks(now: now)
            XCTAssertEqual(asks.needed.count, (c["asks"] as? NSNumber)?.intValue, "\(name): the questions")
            XCTAssertEqual(asks.extra.count, (c["extra"] as? NSNumber)?.intValue, "\(name): the questions about invoices run out")
            let mint = Replay(c["mintAnswers"] as? [String: Any])
            let r = checked(items, now: now, send: mint.send)
            if c["unclear"] as? Bool == true {
                guard case .unclear = r.outcome else { return XCTFail("\(name): \(r.outcome)") }
            } else {
                guard case .answered = r.outcome else { return XCTFail("\(name): \(r.outcome)") }
                XCTAssertEqual(r.record, c["record"] as? String, "\(name): the record, byte for byte")
            }
        }
    }

    /// The points asked about are the ones the page's library makes: in the claimed case every piece is asked about by
    /// a Y the mint called spent (a Y it was never told of would read unspent, and the token live).
    func testThePointsAreThePagesLibrarys() throws {
        let c = try XCTUnwrap(try Self.fixture().first { ($0["name"] as? String)?.hasPrefix("claimed") == true })
        let table = try XCTUnwrap((c["mintAnswers"] as? [String: Any])?["checkstate"] as? [String: String])
        let store = Leftovers.Store(items: Self.items(c))
        let asks = store.asks(now: Self.now(c)).needed
        var n = 0
        for case .token(_, let secrets) in asks {
            for s in secrets {
                let y = try XCTUnwrap(HashToCurve.y(secret: s))
                XCTAssertEqual(table[y], "SPENT", s)
                n += 1
            }
        }
        XCTAssertGreaterThan(n, 1)
    }

    func testHashToCurveMeetsTheSpecsVectors() {
        let vectors = [
            ("0000000000000000000000000000000000000000000000000000000000000000", "024cce997d3b518f739663b757deaec95bcd9473c30a14ac2fd04023a739d1a725"),
            ("0000000000000000000000000000000000000000000000000000000000000001", "022e7158e11c9506f1aa4248bf531298daa7febd6194f003edcd9b93ade6253acf"),
            ("0000000000000000000000000000000000000000000000000000000000000002", "026cdbe15362df59cd1dd3c9c11de8aedac2106eca69236ecd9fbe117af897be4f"),
        ]
        for (m, y) in vectors {
            let bytes = stride(from: 0, to: m.count, by: 2).map { UInt8(m.dropFirst($0).prefix(2), radix: 16)! }
            XCTAssertEqual(HashToCurve.point(bytes)?.map { String(format: "%02x", $0) }.joined(), y)
        }
    }

    // MARK: What can be asked

    private static let mint = "https://m.test"
    private static let now = Date(timeIntervalSince1970: 1_800_000_000)

    /// A cashuA token of one piece at `mint`.
    private static func tokenA(_ secret: String, mint: String = mint) -> String {
        let o: [String: Any] = ["token": [["mint": mint, "proofs": [["amount": 8, "id": "00aa", "secret": secret, "C": "02" + String(repeating: "ab", count: 32)]]]], "unit": "sat"]
        let d = try! JSONSerialization.data(withJSONObject: o)
        return "cashuA" + d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    func testTokensAreReadWholeOrNotAtAll() throws {
        let fromFixture = try XCTUnwrap(try Self.fixture().compactMap { c -> String? in
            Self.items(c).first { $0[0] == Leftovers.outtoken }.flatMap { (Leftovers.json($0[1]) as? [String: Any])?["token"] as? String }
        }.first)
        XCTAssertTrue(fromFixture.hasPrefix("cashuB"))
        let parts = try XCTUnwrap(Leftovers.tokens(fromFixture))
        XCTAssertEqual(parts.count, 1)
        XCTAssertEqual(parts[0].mint, Self.mint)
        XCTAssertGreaterThan(parts[0].secrets.count, 1)
        XCTAssertEqual(Leftovers.tokens(Self.tokenA("s1")), [Leftovers.TokenPart(mint: Self.mint, secrets: ["s1"])])
        XCTAssertEqual(Leftovers.tokens(Self.tokenA("s1", mint: "https://m.test/")), [Leftovers.TokenPart(mint: Self.mint, secrets: ["s1"])], "no trailing slash")
        for bad in ["cashuBo2FteBtodHRwczovL20uZXhhbXBsZQ", "cashuA", "cashuAe30", String(fromFixture.dropLast(6)), fromFixture + "AA",
                    "cashuC" + fromFixture.dropFirst(6), Self.tokenA("s1", mint: "ftp://m.test"), Self.tokenA("", mint: Self.mint), "lnbc1"] {
            XCTAssertNil(Leftovers.tokens(bad), bad.prefix(40) + "")
        }
    }

    func testOnlyTheFourKeysAndOnlyWhenEveryPartCanBeAskedAreLeftovers() {
        let t = Self.tokenA("s1")
        let ms = Self.now.timeIntervalSince1970
        let yes: [(String, String)] = [
            (Leftovers.outtoken, "{\"token\":\"\(t)\",\"sats\":8,\"hash\":\"token-1\",\"mint\":\"https://m.test\"}"),
            (Leftovers.txmeta, "{\"h1\":{\"to\":\"ecash\",\"token\":\"\(t)\"},\"h2\":{\"note\":\"lunch\"}}"),
            (Leftovers.quotes, "[{\"quote\":\"q1\",\"mint\":\"https://m.test\",\"expiry\":\(Int(ms) + 600)}]"),
            (Leftovers.quotesOld, "[{\"quote\":\"q1\",\"mint\":\"https://m.test\",\"expiry\":1,\"unclaimed\":{\"tries\":1}}]"),
            (Leftovers.quotes, "[{\"quote\":\"q1\",\"mint\":\"https://m.test\",\"expiry\":1,\"outputs\":[{\"from\":4,\"count\":3}]},{\"quote\":\"q2\",\"expiry\":1}]"),
        ]
        for (k, v) in yes {
            XCTAssertTrue(WebStore.moneyLike(name: k, value: v, now: Self.now), "\(k) = \(v)")
            XCTAssertTrue(Leftovers.checkable(name: k, value: v, now: Self.now), "\(k) = \(v)")
        }
        let no: [(String, String)] = [
            (Leftovers.outtoken, "{\"sats\":21,\"reminded\":true}"),
            (Leftovers.outtoken, "{\"token\":\"cashuBo2FteBtodHRwczovL20uZXhhbXBsZQ\"}"),
            (Leftovers.outtoken, "{\"token\":\"\(t)\",\"change\":[{\"secret\":\"s\",\"C\":\"02aa\"}]}"),
            (Leftovers.outtoken, "\"\(t)\""),
            (Leftovers.txmeta, "{\"h1\":{\"token\":\"cashuBo2FteBtodHRwczovL20uZXhhbXBsZQ\"}}"),
            (Leftovers.quotes, "[{\"quote\":\"q1\",\"expiry\":\(Int(ms) + 600)}]"),
            (Leftovers.quotes, "[{\"mint\":\"https://m.test\",\"expiry\":\(Int(ms) + 600)}]"),
            (Leftovers.quotes, "[{\"quote\":\"q1\",\"mint\":\"https://m.test\",\"proofs\":[{\"secret\":\"s\",\"C\":\"02aa\"}]}]"),
            (Leftovers.quotes, "{not json"),
            ("foxy.req.unclaimed", "{\"r1\":{\"token\":\"\(t)\"}}"),
            ("foxy.cashu.proofs.https://m.test", "[{\"amount\":8,\"secret\":\"s\",\"C\":\"02aa\"}]"),
            ("foxy.cashu.onchain", "[{\"quote\":\"q\",\"privkey\":\"k\",\"at\":\(Int(ms * 1000) - 86_400_000)}]"),
        ]
        for (k, v) in no {
            XCTAssertTrue(WebStore.moneyLike(name: k, value: v, now: Self.now), "\(k) = \(v)")
            XCTAssertFalse(Leftovers.checkable(name: k, value: v, now: Self.now), "\(k) = \(v): money now")
        }
        // and a store with any of those beside a leftover is money: one money-like key is enough
        let s = WebStore.sort([[yes[0].0, yes[0].1], [no[9].0, no[9].1]], now: Self.now)
        XCTAssertEqual(s.money, ["foxy.req.unclaimed"])
        XCTAssertEqual(s.leftovers, [Leftovers.outtoken])
    }

    // MARK: What an answer says

    func testATokenIsDoneOnlyWhenEveryPieceIsSpent() {
        XCTAssertEqual(Leftovers.tokenVerdict(ys: ["0a", "0b"], states: ["0a": "SPENT", "0b": "SPENT"]), .done)
        XCTAssertEqual(Leftovers.tokenVerdict(ys: ["0A", "0b"], states: ["0a": "SPENT", "0b": "UNSPENT"]), .live)
        XCTAssertEqual(Leftovers.tokenVerdict(ys: ["0a", "0b"], states: ["0a": "SPENT", "0b": "PENDING"]), .live)
        XCTAssertNil(Leftovers.tokenVerdict(ys: ["0a", "0b"], states: ["0a": "SPENT"]), "a piece left out of the answer")
        XCTAssertNil(Leftovers.tokenVerdict(ys: ["0a"], states: ["0a": "spent?"]))
        XCTAssertNil(Leftovers.tokenVerdict(ys: [], states: [:]))
    }

    func testAnInvoiceIsDoneWhenIssuedOrRunOutUnpaid() {
        let now = Self.now.timeIntervalSince1970
        let none = Leftovers.QuoteFacts()
        XCTAssertEqual(Leftovers.quoteVerdict(["state": "ISSUED"], facts: none, now: Self.now), .done)
        XCTAssertEqual(Leftovers.quoteVerdict(["state": "ISSUED"], facts: .init(outputs: true), now: Self.now), .live, "a claim whose answer may not have come")
        XCTAssertEqual(Leftovers.quoteVerdict(["state": "PAID"], facts: none, now: Self.now), .live)
        XCTAssertEqual(Leftovers.quoteVerdict(["state": "UNPAID", "expiry": now - 301], facts: none, now: Self.now), .done)
        XCTAssertEqual(Leftovers.quoteVerdict(["state": "UNPAID", "expiry": now - 299], facts: none, now: Self.now), .live, "five minutes past it still settles")
        XCTAssertEqual(Leftovers.quoteVerdict(["state": "UNPAID", "expiry": NSNull()], facts: .init(expiry: now - 400), now: Self.now), .done, "the record's expiry when the mint gives none")
        XCTAssertEqual(Leftovers.quoteVerdict(["state": "UNPAID"], facts: none, now: Self.now), .live, "no expiry anywhere: it can still be paid")
        XCTAssertEqual(Leftovers.quoteVerdict(["paid": true, "issued": true], facts: none, now: Self.now), .done)
        XCTAssertEqual(Leftovers.quoteVerdict(["paid": true], facts: none, now: Self.now), .live)
        XCTAssertNil(Leftovers.quoteVerdict(["state": "WHAT"], facts: none, now: Self.now))
        XCTAssertNil(Leftovers.quoteVerdict([:], facts: none, now: Self.now))
    }

    // MARK: The check

    func testAMintThatDoesNotAnswerOrAnswersWrongIsUnclear() throws {
        let c = try XCTUnwrap(try Self.fixture().first { $0["name"] as? String == "unclaimed" })
        let items = Self.items(c), now = Self.now(c)
        let silent: LeftoverCheck.Send = { _, _ in }
        let answers: [(String, LeftoverCheck.Send)] = [
            ("no answer at all", silent),
            ("an error", { _, done in done(nil, "refused") }),
            ("503", { _, done in done(.init(status: 503, body: Data("{}".utf8)), nil) }),
            ("not JSON", { _, done in done(.init(status: 200, body: Data("<html>".utf8)), nil) }),
            ("a piece left out", { _, done in done(.init(status: 200, body: Data("{\"states\":[]}".utf8)), nil) }),
        ]
        for (name, send) in answers {
            let r = checked(items, now: now, send: send)
            guard case .unclear = r.outcome else { XCTFail("\(name): \(r.outcome)"); continue }
            XCTAssertNil(r.record, name)
        }
    }

    func testNoRouteInTimeIsUnclearAndNothingIsSent() {
        let store = Leftovers.Store(items: [[Leftovers.outtoken, "{\"token\":\"\(Self.tokenA("s1"))\"}"]])
        var sent = 0
        let c = LeftoverCheck(send: { _, _ in sent += 1 }, ready: { false }, yOf: { HashToCurve.y(secret: $0) })
        c.routeWait = 0.3
        var got: LeftoverCheck.Outcome?
        let done = expectation(description: "checked")
        c.run(store.asks(now: Self.now).needed, facts: { _ in .init() }, now: Self.now) { got = $0; done.fulfill() }
        wait(for: [done], timeout: 10)
        guard case .unclear? = got else { return XCTFail("\(String(describing: got))") }
        XCTAssertEqual(sent, 0)
    }

    /// An invoice whose own record says it ran out is asked about too, once the rest is clear: paid, it comes in;
    /// a mint that does not answer about it leaves it out, without stopping, and is not asked again.
    func testAnInvoiceRunOutIsAskedAboutWithoutStoppingAnything() {
        let t = Self.tokenA("s1")
        let items = [
            [Leftovers.outtoken, "{\"token\":\"\(t)\",\"hash\":\"h\"}"],
            [Leftovers.quotes, "[{\"quote\":\"q1\",\"mint\":\"https://m.test\",\"expiry\":1},{\"quote\":\"q2\",\"mint\":\"https://m.test\",\"expiry\":2}]"],
        ]
        let store = Leftovers.Store(items: items)
        XCTAssertEqual(store.asks(now: Self.now).needed.count, 1)
        XCTAssertEqual(store.asks(now: Self.now).extra.count, 2)
        let y = HashToCurve.y(secret: "s1")!
        var quoteAsks = 0
        let paid: LeftoverCheck.Send = { r, done in
            if r.url!.path.hasSuffix("checkstate") { return done(.init(status: 200, body: Data("{\"states\":[{\"Y\":\"\(y)\",\"state\":\"SPENT\"}]}".utf8)), nil) }
            quoteAsks += 1
            done(.init(status: 200, body: Data((r.url!.lastPathComponent == "q1" ? "{\"state\":\"PAID\"}" : "{\"state\":\"UNPAID\",\"expiry\":2}").utf8)), nil)
        }
        let r = checked(items, now: Self.now, send: paid)
        XCTAssertEqual(quoteAsks, 2)
        XCTAssertEqual(r.record, "{\"rounds\":[{\"fp\":\"\(store.print)\",\"at\":1800000000,\"items\":[[\"foxy.cashu.quotes\","
            + StoreScript.jsonString("[{\"quote\":\"q1\",\"mint\":\"https://m.test\",\"expiry\":1}]" as NSString) + "]]}]}")
        quoteAsks = 0
        let quiet: LeftoverCheck.Send = { r, done in
            if r.url!.path.hasSuffix("checkstate") { return done(.init(status: 200, body: Data("{\"states\":[{\"Y\":\"\(y)\",\"state\":\"SPENT\"}]}".utf8)), nil) }
            quoteAsks += 1
            done(nil, "no answer")
        }
        let q = checked(items, now: Self.now, send: quiet)
        guard case .answered = q.outcome else { return XCTFail("\(q.outcome)") }
        XCTAssertNil(q.record, "nothing live, nothing stopped")
        XCTAssertEqual(quoteAsks, 1, "a mint silent once is not asked again")
    }

    // MARK: The record

    func testARoundIsAddedAfterTheRoundsAlreadyThereAndAStrangeRecordIsLeft() {
        XCTAssertEqual(Leftovers.record(adding: ["{\"fp\":\"a\"}"], to: nil), "{\"rounds\":[{\"fp\":\"a\"}]}")
        XCTAssertEqual(Leftovers.record(adding: ["{\"fp\":\"b\"}"], to: "{\"rounds\":[{\"fp\":\"a\"}]}"), "{\"rounds\":[{\"fp\":\"a\"},{\"fp\":\"b\"}]}")
        XCTAssertNil(Leftovers.record(adding: ["{\"fp\":\"b\"}"], to: "{\"rounds\":[{\"fp\":\"a\"}],\"x\":1}"))
        XCTAssertNil(Leftovers.record(adding: ["{\"fp\":\"b\"}"], to: "{\"rounds\":[{\"fp\":\"a\"}]}x"))
        XCTAssertEqual(Leftovers.record(adding: [], to: "{\"rounds\":[]}"), "{\"rounds\":[]}")
    }

    func testAMapIsCutIntoItsEntriesAsWritten() {
        let m = "{\"a\":{\"x\":[1,{\"y\":\"},\\\"\"}]},\"b\\\"c\" : 2 , \"d\":\"e:f\"}"
        let parts = Leftovers.splitMap(m)
        XCTAssertEqual(parts?.map(\.key), ["a", "b\"c", "d"])
        XCTAssertEqual(parts?.map(\.value), ["{\"x\":[1,{\"y\":\"},\\\"\"}]}", "2", "\"e:f\""])
        XCTAssertNil(Leftovers.splitMap("[1]"))
        XCTAssertNil(Leftovers.splitMap("{\"a\":1,\"a\":2}"), "a map whose cut does not give it back whole")
    }
}

/// Rows Build 26 keeps after they are finished, as its own writers leave them (git show 34b338a6:Web/foxy-wallet.js), and
/// the launch's reading of each (red team 2026-11-22, STR-C1 to C5 and H13): a finished row is not money, so a wallet
/// emptied in Build 26 opens on the file instead of stopping at "YOUR MONEY IS IN THE PREVIOUS VERSION" for ever; a row
/// still holding money keeps the stop.
final class UpgradeRowsTests: XCTestCase {
    let now = Date()
    var ms: Int { Int(now.timeIntervalSince1970 * 1000) }
    var oldMs: Int { ms - 90 * 86_400_000 }
    func money(_ k: String, _ v: String) -> Bool { WebStore.moneyLike(name: k, value: v, now: now) }
    func stops(_ items: [[String]]) -> Bool { !WebStore.sort(items, now: now).money.isEmpty }

    /// tests/fixtures/upgrade-rows.json, which tests/store-leftovers.js holds the JavaScript side to as well.
    func testEveryRowOfTheSharedTableIsReadAsItSays() throws {
        let data = try Data(contentsOf: repoRoot().appendingPathComponent("tests/fixtures/upgrade-rows.json"))
        let o = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        let at = Date(timeIntervalSince1970: try XCTUnwrap(o["now"] as? NSNumber).doubleValue / 1000)
        let rows = try XCTUnwrap(o["rows"] as? [[String: Any]])
        XCTAssertGreaterThanOrEqual(rows.count, 5)
        for r in rows {
            let key = try XCTUnwrap(r["key"] as? String), value = try XCTUnwrap(r["value"] as? String), why = r["why"] as? String ?? "?"
            XCTAssertEqual(WebStore.moneyLike(name: key, value: value, now: at), try XCTUnwrap(r["money"] as? Bool), "\(why) (\(key))")
            if let carried = r["carried"] as? Bool {
                XCTAssertEqual(Leftovers.kept(name: key, value: value, now: at), carried, "\(why) (\(key)): carried")
            }
        }
    }

    // MARK: STR-C5 a cashier's invoice with locked outputs

    /// Build 26 `tillQuoteNote` writes the claim's outputs, random and locked to the keeper, as `tillLocked` on the
    /// invoice's record before the claim leaves; a lost answer is rebuilt from them alone (`restoreLocked`).
    func testACashiersInvoiceWithLockedOutputsIsMoneyAndAnIssuedAnswerKeepsItLive() throws {
        let locked = #"[{"amount":8,"id":"00ab","B_":"02bb","secret":"aa","r":"1f"}]"#
        let q = #"{"quote":"tq1","mint":"https://m.test","amount":8,"expiry":1,"till":true,"tillLocked":\#(locked)}"#
        XCTAssertTrue(WebStore.quoteMayBeMoney(try XCTUnwrap(Leftovers.json(q)), nowMs: Double(ms)), "its time ran out, the outputs are on it")
        XCTAssertTrue(money(Leftovers.quotes, "[" + q + "]"))
        XCTAssertFalse(WebStore.quoteMayBeMoney(try XCTUnwrap(Leftovers.json(#"{"quote":"tq1","mint":"https://m.test","expiry":1,"tillLocked":[]}"#)), nowMs: Double(ms)))
        let store = Leftovers.Store(items: [[Leftovers.quotes, "[" + q + "]"]])
        let ask = Leftovers.Ask.quote(mint: "https://m.test", id: "tq1")
        XCTAssertEqual(store.asks(now: now).needed, [ask], "asked about, as one that may be money")
        let facts = Leftovers.quoteFacts([store], ask)
        XCTAssertTrue(facts.outputs)
        XCTAssertEqual(Leftovers.quoteVerdict(["state": "ISSUED"], facts: facts, now: now), .live, "ISSUED: the claim's answer may be lost, so it comes in")
    }

    // MARK: STR-H13 foxy.flashcard.swaps and foxy.till.sales

    /// Build 26 `cardSwapWrite` writes {id, keyset, counter, amounts, digest, at, unit} with `asked` until the signature
    /// is in hand (`cardSwapSettled` takes it off) and `change` for a card that makes its own; a row leaves only at a
    /// later card swap write, 35 days and more after it. `tillSaleKeep` writes {<x>: {L, t, at}}, and a sale whose swap the
    /// mint refused keeps its note.
    func testACardSwapRowIsMoneyOnlyWhileASignatureOrTheCardsChangeIsOnIt() {
        let k = "foxy.flashcard.swaps"
        let plain = #"{"id":"p1","keyset":"00ab","counter":4,"amounts":[8],"digest":"ff","at":\#(oldMs),"unit":"sat"}"#
        XCTAssertFalse(WebStore.alwaysMoney.contains(k))
        XCTAssertFalse(money(k, "[" + plain + "]"))
        XCTAssertFalse(stops([[k, "[" + plain + "]"]]))
        XCTAssertTrue(money(k, #"[{"id":"p1","counter":4,"asked":{"card":"02cc","pieces":[]}}]"#), "asked")
        // build 3: the card's own change with no signature awaited is carried into the file, and stops nothing (kept 35 days and more)
        let change = #"[{"id":"p1","counter":4,"at":\#(oldMs),"change":{"card":"02cc","outs":[{"amount":2,"B_":"02bb"}]}}]"#
        XCTAssertFalse(money(k, change), "change, no signature awaited")
        XCTAssertFalse(stops([[k, change], ["foxy.cashu.log", "[]"]]))
        XCTAssertTrue(Leftovers.carriedSince3.contains(k))
        XCTAssertTrue(Leftovers.kept(name: k, value: change, now: now), "carried")
        XCTAssertFalse(Leftovers.kept(name: k, value: "[" + plain + "]", now: now), "an outputs-only row is not carried")
        XCTAssertEqual(WebStore.sort([[k, change]], now: now).light, [k], "a row the new file is given, which stops nothing")
        XCTAssertTrue(Leftovers.Store(items: [[k, change]]).round(verdicts: [:], now: now, at: 1)?.contains("foxy.flashcard.swaps") ?? false, "in the round")
        XCTAssertTrue(money(k, #"[{"id":"p1","counter":4,"asked":{"card":"02cc"},"change":{"card":"02cc","outs":[]}}]"#), "change and a signature awaited")
        XCTAssertNil(Leftovers.Store(items: [[k, #"[{"id":"p1","asked":{"card":"02cc"},"change":{"card":"02cc"}}]"#]]).round(verdicts: [:], now: now, at: 1),
                     "a value that is money is never carried: it stops")
        XCTAssertTrue(money(k, "[" + plain + ",7]"))
        XCTAssertTrue(money(k, "{not json"))
        XCTAssertFalse(money(k, "[]"))
    }

    func testATillSaleNoteIsCarriedNotMoney() {
        let k = "foxy.till.sales"
        let v = #"{"\#(String(repeating: "aa", count: 32))":{"L":"02\#(String(repeating: "bb", count: 32))","t":"\#(String(repeating: "cc", count: 32))","at":\#(oldMs)}}"#
        XCTAssertFalse(WebStore.alwaysMoney.contains(k))
        XCTAssertTrue(Leftovers.carried.contains(k))
        XCTAssertFalse(money(k, v))
        XCTAssertTrue(Leftovers.kept(name: k, value: v, now: now))
        let s = WebStore.sort([[k, v], ["foxy.cashu.log", "[]"]], now: now)
        XCTAssertTrue(s.money.isEmpty)
        XCTAssertEqual(s.light, [k], "a row the new file is given, which stops nothing")
        let round = Leftovers.Store(items: [[k, v]]).round(verdicts: [:], now: now, at: 1)
        XCTAssertTrue(round?.contains("foxy.till.sales") ?? false, round ?? "no round")
        XCTAssertTrue(money(k, #"{"x":{"proofs":[{"secret":"s","C":"02aa"}]}}"#), "a piece in it is money, as anywhere")
    }

    // MARK: POS-H13 foxy.till.outbox

    /// Build 35: `tillDeliverAll` sets `sentAt` when a relay accepts, which is NOT enough — the copy stays money until
    /// the keeper's phone confirms (`confirmedAt`). Only confirmed rows are not money; unconfirmed or stranded rows are money.
    func testAConfirmedTillOutboxRowIsNotMoneyAndAnUnconfirmedOrStrandedOneIs() {
        let k = "foxy.till.outbox"
        func row(_ extra: String) -> String {
            #"{"n":1,"passId":"pass-1","to":"02ee","mint":"https://m.test","unit":"sat","amount":8,"proofs":[{"amount":8,"id":"00ab","secret":"[\"P2PK\",{}]","C":"02aa"}],"hash":"h1","exp":1794500000,"at":\#(oldMs),"tries":1\#(extra)}"#
        }
        let sent = row(#","sentAt":\#(oldMs)"#)
        let confirmed = row(#","sentAt":\#(oldMs),"confirmedAt":\#(oldMs)"#)
        XCTAssertFalse(WebStore.alwaysMoney.contains(k))
        XCTAssertTrue(money(k, "[" + sent + "]"), "sent to relay but not confirmed by keeper: still money")
        XCTAssertFalse(money(k, "[" + confirmed + "]"), "confirmed by keeper: not money")
        XCTAssertFalse(money(k, "[" + confirmed + "," + confirmed.replacingOccurrences(of: #""n":1"#, with: #""n":2"#) + "]"))
        XCTAssertFalse(stops([[k, "[" + confirmed + "]"], ["foxy.cashu.log", "[]"]]), "the launch goes on once confirmed")
        XCTAssertTrue(money(k, "[" + row(#","sentAt":null"#) + "]"), "not yet sent")
        XCTAssertTrue(money(k, "[" + row("") + "]"), "no sentAt")
        XCTAssertTrue(money(k, "[" + row(#","sentAt":0"#) + "]"), "sentAt 0 is not sent")
        XCTAssertTrue(money(k, "[" + row(#","sentAt":null,"stranded":true"#) + "]"), "stranded")
        XCTAssertTrue(money(k, "[" + confirmed + "," + row(#","sentAt":null"#) + "]"), "one confirmed, one not")
        XCTAssertTrue(money(k, "[" + confirmed + ",7]"), "an entry that is not a record")
        XCTAssertTrue(money(k, "{not json"))
        XCTAssertFalse(money(k, "[]"))
        XCTAssertTrue(stops([[k, "[" + row(#","sentAt":null"#) + "]"]]))
    }

    // MARK: STR-C3 foxy.flashcard.kept

    /// Build 26 `cardKeepSigned` writes {state: kept, request: {inputs, outputs}, swap, ...}; `cardKeptSettled` and its
    /// kin set settled, spent, retired or unwound and keep the signed inputs (secret and C) on the row for 60 days.
    func testAKeptCardPaymentIsMoneyOnlyWhileKeptOrPosting() {
        let k = "foxy.flashcard.kept"
        func row(_ state: String?) -> String {
            let st = state.map { #""state":"\#($0)","# } ?? ""
            return #"[{"id":"card-p1","at":\#(oldMs),\#(st)"card":"02cc","mint":"https://m.test","unit":"sat","amount":8,"request":{"inputs":[{"amount":8,"id":"00ab","secret":"[\"P2PK\",{}]","C":"02aa"}],"outputs":[]},"endedAt":\#(oldMs)}]"#
        }
        for over in ["settled", "spent", "retired", "unwound"] {
            XCTAssertFalse(money(k, row(over)), over)
            XCTAssertFalse(stops([[k, row(over)]]), over)
        }
        XCTAssertTrue(money(k, row("kept")))
        XCTAssertTrue(money(k, row("posting")))
        XCTAssertTrue(money(k, row(nil)), "no state")
        XCTAssertTrue(money(k, #"[{"id":"card-p1","state":7}]"#), "a state that is not text")
        XCTAssertTrue(money(k, #"[7]"#))
        XCTAssertTrue(money(k, "{not json"))
        XCTAssertFalse(money(k, "[]"))
    }

    // MARK: STR-C2 foxy.cashu.convert

    /// Build 26 `putConvert` keeps one record a payment ({id, hash, mint, at, state, from, to, sats, got, ...}), and
    /// `convertPruned` drops finished ones only when another is written. No state of it holds money: the sats are in a
    /// pile, a melt or `foxy.req.unclaimed`, each money on its own.
    func testAConversionsRecordIsNotMoneyUnlessItHoldsAPiece() {
        let k = "foxy.cashu.convert"
        XCTAssertFalse(WebStore.alwaysMoney.contains(k))
        for state in ["done", "kept", "failed", "owed", "claimed", "quoting", "swapping"] {
            let v = #"[{"id":"r1","hash":"req-r1","mint":"https://m.test","at":\#(oldMs),"state":"\#(state)","from":"sat","to":"usd","sats":1000,"got":1000,"usd":95,"asked":95,"triedAt":\#(oldMs),"tries":1,"swap":"sw-1"}]"#
            XCTAssertFalse(money(k, v), state)
            XCTAssertFalse(stops([[k, v]]), state)
        }
        XCTAssertTrue(money(k, #"[{"id":"r1","state":"claimed","proofs":[{"amount":8,"id":"00ab","secret":"s1","C":"02aa"}]}]"#), "a piece in it")
        XCTAssertTrue(money(k, #"[{"id":"r1","kept":"cashuBo2FteBtodHRwczovL20uZXhhbXBsZQ"}]"#), "a token in it")
    }

    // MARK: STR-C1 foxy.cashu.onchain.out

    /// Build 26 `onchainPay` writes the row SENDING with the proofs it melts; `noteOnchainOut` adds `outputs` before the
    /// melt, and on PAID (`onchainFollow`) sets `{state: PAID, proofs: [], outputs: []}` and keeps up to 30 such rows.
    func testASettledOnchainPayoutIsNotMoneyAndOneUnderWayIs() {
        let k = "foxy.cashu.onchain.out"
        let piece = #"{"amount":8,"id":"00ab","secret":"s1","C":"02aa"}"#
        let settled = #"{"quote":"q1","address":"bc1qx","sats":5000,"feeSats":312,"splitFee":0,"proofs":[],"at":\#(oldMs),"mint":"https://m.test","state":"PAID","outputs":[]}"#
        XCTAssertFalse(money(k, "[" + settled + "]"), "a payout the mint says confirmed, its proofs and outputs cleared")
        XCTAssertFalse(money(k, "[" + settled + "," + settled.replacingOccurrences(of: "q1", with: "q2") + "]"))
        XCTAssertFalse(stops([[k, "[" + settled + "]"], ["foxy.cashu.log", "[]"]]), "the launch goes on")
        // under way, or not readable: money
        XCTAssertTrue(money(k, #"[{"quote":"q3","state":"SENDING","proofs":[\#(piece)],"at":\#(ms)}]"#))
        XCTAssertTrue(money(k, #"[{"quote":"q3","state":"PENDING","proofs":[],"outputs":[]}]"#), "PENDING: the mint has not said")
        XCTAssertTrue(money(k, #"[{"quote":"q3","state":"UNKNOWN","proofs":[]}]"#))
        XCTAssertTrue(money(k, #"[{"quote":"q3","proofs":[]}]"#), "no state")
        XCTAssertTrue(money(k, #"[{"quote":"q3","state":"PAID","proofs":[\#(piece)]}]"#), "PAID with proofs still on it")
        // build 3: PAID with its change's outputs still on it is carried into the file, and stops nothing
        let paidOuts = #"[{"quote":"q3","state":"PAID","proofs":[],"outputs":[{"amount":0,"B_":"02bb"}]}]"#
        XCTAssertFalse(money(k, paidOuts), "PAID, change outputs not yet cleared")
        XCTAssertFalse(stops([[k, paidOuts], ["foxy.cashu.log", "[]"]]))
        XCTAssertTrue(Leftovers.carriedSince3.contains(k))
        XCTAssertTrue(Leftovers.kept(name: k, value: paidOuts, now: now), "carried")
        XCTAssertFalse(Leftovers.kept(name: k, value: "[" + settled + "]", now: now), "a settled payout is not carried")
        XCTAssertTrue(Leftovers.Store(items: [[k, paidOuts]]).round(verdicts: [:], now: now, at: 1)?.contains("foxy.cashu.onchain.out") ?? false, "in the round")
        XCTAssertTrue(money(k, #"[{"quote":"q3","state":"PENDING","proofs":[],"outputs":[{"amount":0,"B_":"02bb"}]}]"#), "PENDING with outputs: still money")
        XCTAssertTrue(money(k, #"[{"quote":"q3","state":"PAID","proofs":"x"}]"#), "proofs that are not a list")
        XCTAssertTrue(money(k, "[" + settled + ",7]"), "an entry that is not a record")
        XCTAssertTrue(money(k, "{not json"))
        XCTAssertTrue(money(k, #"{"q":1}"#))
        XCTAssertFalse(money(k, "[]"))
        XCTAssertTrue(stops([[k, #"[{"quote":"q3","state":"SENDING","proofs":[\#(piece)]}]"#]]))
    }
}
