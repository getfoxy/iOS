import XCTest
#if canImport(FoxyParsers)
@testable import FoxyParsers
#else
@testable import Foxy
#endif

/// PERF-APP-06: the phone's NUT-17 socket for a mint quote, its words only (Foxy/Network/MintPush.swift; the sockets are
/// MintPushesTests'). On (instant pay); what it reads is one quote's state on one subscription, nothing else.
final class MintPushTests: XCTestCase {
    /// Instant pay is on (build 4); off is MintPushesTests' `testOffNothingOpensAndOnWithNoTorNothingOpens`.
    func testItIsOn() {
        XCTAssertTrue(MintPush.enabled)
    }

    func testTheSocketIsTheMintsOwnHostOverWssAtV1Ws() {
        XCTAssertEqual(MintPush.socketURL(mint: "https://mint.example")?.absoluteString, "wss://mint.example/v1/ws")
        XCTAssertEqual(MintPush.socketURL(mint: "https://mint.example:3338/cashu/")?.absoluteString, "wss://mint.example:3338/cashu/v1/ws")
        XCTAssertNil(MintPush.socketURL(mint: "http://mint.example"))
        XCTAssertNil(MintPush.socketURL(mint: "wss://mint.example"))
        XCTAssertNil(MintPush.socketURL(mint: "https://user:pw@mint.example"))
        XCTAssertNil(MintPush.socketURL(mint: "https://mint.example/?x=1"))
        XCTAssertNil(MintPush.socketURL(mint: "https://mint.example/#f"))
    }

    func testTheSubscribeNamesOneQuote() throws {
        let text = try XCTUnwrap(MintPush.subscribe(quote: "q-1_A", subId: "s1"))
        let o = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any])
        XCTAssertEqual(o["method"] as? String, "subscribe")
        let params = try XCTUnwrap(o["params"] as? [String: Any])
        XCTAssertEqual(params["kind"] as? String, "bolt11_mint_quote")
        XCTAssertEqual(params["filters"] as? [String], ["q-1_A"])
        XCTAssertNil(MintPush.subscribe(quote: "q\"],\"x", subId: "s1"), "a quote id is letters, digits, - and _ only")
        XCTAssertNil(MintPush.subscribe(quote: "", subId: "s1"))
        XCTAssertNil(MintPush.subscribe(quote: String(repeating: "a", count: 129), subId: "s1"))
    }

    func testOnlyThatQuotesStateOnThatSubscriptionIsRead() {
        func note(_ sub: String, _ quote: String, _ state: String) -> String {
            "{\"jsonrpc\":\"2.0\",\"method\":\"subscribe\",\"params\":{\"subId\":\"\(sub)\",\"payload\":{\"quote\":\"\(quote)\",\"state\":\"\(state)\"}}}"
        }
        XCTAssertEqual(MintPush.state(in: note("s1", "q1", "PAID"), subId: "s1", quote: "q1"), "PAID")
        XCTAssertEqual(MintPush.state(in: note("s1", "q1", "ISSUED"), subId: "s1", quote: "q1"), "ISSUED")
        XCTAssertNil(MintPush.state(in: note("s2", "q1", "PAID"), subId: "s1", quote: "q1"), "another subscription")
        XCTAssertNil(MintPush.state(in: note("s1", "q2", "PAID"), subId: "s1", quote: "q1"), "another quote")
        XCTAssertNil(MintPush.state(in: note("s1", "q1", "paid!"), subId: "s1", quote: "q1"), "a state NUT-04 does not name")
        XCTAssertNil(MintPush.state(in: "{\"jsonrpc\":\"2.0\",\"result\":{\"status\":\"OK\",\"subId\":\"s1\"},\"id\":0}", subId: "s1", quote: "q1"),
                     "the subscribe's own answer")
        XCTAssertNil(MintPush.state(in: "not json", subId: "s1", quote: "q1"))
        let big = note("s1", "q1", "PAID").replacingOccurrences(of: "\"state\"", with: "\"pad\":\"" + String(repeating: "x", count: 17_000) + "\",\"state\"")
        XCTAssertNil(MintPush.state(in: big, subId: "s1", quote: "q1"), "a frame over 16 KB")
    }
}
