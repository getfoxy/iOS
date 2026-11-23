import XCTest
#if canImport(FoxyDeliveryRules)
@testable import FoxyDeliveryRules
#else
@testable import Foxy
#endif

/// What the three payment deliveries let the page send (Foxy/Bridge/DeliveryRules.swift, red team 2026-11-22 NET-H2): a
/// website Foxy has not contacted is asked about before anything is posted to it, as a mint is; an onion post is one payment
/// and nothing else; a Nostr send is held to the page's own largest. Runs in FoxyTests and in tools/nativetests, where the
/// file is its own module, FoxyDeliveryRules. The alert itself (HostApprovals.ask) needs a phone.
final class DeliveryRulesTests: XCTestCase {
    private func proof(_ n: Int) -> [String: Any] {
        ["id": "00ad268c4d1f5826", "amount": 1 << (n % 10), "secret": String(repeating: "a", count: 64),
         "C": "02" + String(repeating: "b", count: 64)]
    }

    private func body(_ object: Any) -> Data {
        try! JSONSerialization.data(withJSONObject: object)
    }

    // MARK: httpsPost: HostApprovals first

    func testANewWebsiteIsAskedAboutAndNothingIsPostedBeforeTheAnswer() {
        var asked: [String] = []
        var answer: ((Bool) -> Void)?
        var sent = 0
        var refused: [String] = []
        DeliveryRules.askBeforePosting(host: "Shop.Example.com", shown: "shop.example.com", isApproved: { _ in false },
                                       ask: { h, done in asked.append(h); answer = done },
                                       send: { sent += 1 }, refuse: { refused.append($0) })
        XCTAssertEqual(asked, ["Shop.Example.com"], "the host is asked about")
        XCTAssertEqual(sent, 0, "nothing is posted while the alert is up")
        answer?(true)
        XCTAssertEqual(sent, 1, "Allow: the payment is posted, once")
        XCTAssertTrue(refused.isEmpty)
    }

    func testDontAllowPostsNothingAndSaysSoInTheMintRequestsWords() {
        var sent = 0
        var refused: [String] = []
        DeliveryRules.askBeforePosting(host: "evil.example", shown: "evil.example", isApproved: { _ in false },
                                       ask: { _, done in done(false) },
                                       send: { sent += 1 }, refuse: { refused.append($0) })
        XCTAssertEqual(sent, 0)
        XCTAssertEqual(refused, ["You did not allow Foxy to contact evil.example."])
    }

    func testAWebsiteAlreadyAllowedIsPostedToWithNoAlert() {
        var asked = 0
        var sent = 0
        DeliveryRules.askBeforePosting(host: "pay.example.com", shown: "pay.example.com", isApproved: { $0 == "pay.example.com" },
                                       ask: { _, _ in asked += 1 }, send: { sent += 1 }, refuse: { _ in XCTFail("refused") })
        XCTAssertEqual(asked, 0)
        XCTAssertEqual(sent, 1)
    }

    // MARK: onionPost: one payment, nothing else

    func testAPaymentAsThePageMakesItGoes() {
        let payment: [String: Any] = ["id": "abc", "mint": "https://mint.example", "unit": "sat", "proofs": (0..<64).map(proof)]
        XCTAssertNil(DeliveryRules.onionPaymentProblem(body(payment)))
        XCTAssertNil(DeliveryRules.onionPaymentProblem(body(["proofs": (0..<500).map(proof)])), "the receiver's most, 500 proofs")
    }

    func testAnythingThatIsNotAPaymentIsRefused() {
        let words = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
        for bad: Data in [
            Data(words.utf8),
            body(["seed": words]),
            body(["proofs": []]),
            body(["proofs": [["id": "x", "secret": "s"]]]),
            body(["proofs": ["cashuB..."]]),
            body(["proofs": (0..<501).map(proof)]),
            body([1, 2, 3]),
        ] {
            XCTAssertEqual(DeliveryRules.onionPaymentProblem(bad), "That is not a payment Foxy will send.", String(decoding: bad.prefix(60), as: UTF8.self))
        }
    }

    /// Red team 2026-11-23 F9: what goes on the wire is the payment made again from what a payment holds, and nothing else the
    /// page put in it; a proof whose keyset id or C is not one is refused.
    func testOnlyWhatAPaymentHoldsGoesToAnOnion() throws {
        var first = proof(0)
        first["dleq"] = ["e": String(repeating: "1", count: 64), "s": String(repeating: "2", count: 64), "r": String(repeating: "3", count: 64)]
        first["witness"] = "{\"signatures\":[]}"
        first["extra"] = String(repeating: "z", count: 1000)
        let payment: [String: Any] = ["id": "abc", "mint": "https://mint.example", "unit": "sat", "memo": "lunch", "from": "Ana",
                                      "changeTo": "02" + String(repeating: "c", count: 64), "overpaid": true,
                                      "proofs": [first, proof(1)], "exfil": String(repeating: "x", count: 200_000)]
        XCTAssertNil(DeliveryRules.onionPaymentProblem(body(payment)))
        let sent = try XCTUnwrap(DeliveryRules.onionPaymentBody(body(payment)))
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: sent) as? [String: Any])
        XCTAssertEqual(Set(object.keys), ["id", "mint", "unit", "memo", "from", "changeTo", "overpaid", "proofs"], "no exfil")
        XCTAssertEqual(object["overpaid"] as? Bool, true)
        let proofs = try XCTUnwrap(object["proofs"] as? [[String: Any]])
        XCTAssertEqual(Set(proofs[0].keys), ["id", "amount", "secret", "C", "dleq", "witness"], "no extra")
        XCTAssertEqual(Set(proofs[1].keys), ["id", "amount", "secret", "C"])
        XCTAssertEqual(proofs[0]["amount"] as? Int, 1)
        XCTAssertLessThan(sent.count, 2_000)
        // a keyset id of v2 (66 hex) is a keyset id too
        XCTAssertNotNil(DeliveryRules.onionPaymentBody(body(["proofs": [proof(0).merging(["id": "01" + String(repeating: "a", count: 64)]) { $1 }]])))
        for bad: [String: Any] in [
            proof(0).merging(["id": "not-hex-at-all!!"]) { $1 },
            proof(0).merging(["C": "zz"]) { $1 },
            proof(0).merging(["amount": 0]) { $1 },
            proof(0).merging(["amount": 1.5]) { $1 },
            proof(0).merging(["amount": "1"]) { $1 },
            proof(0).merging(["secret": ""]) { $1 },
            proof(0).merging(["dleq": "e"]) { $1 },
            // review of 2026-11-23: each field held to its shape
            proof(0).merging(["secret": String(repeating: "z", count: 5000)]) { $1 },
            proof(0).merging(["secret": "[\"P2PK\",{\"nonce\":\"n\",\"data\":\"d\",\"extra\":\"x\"}]"]) { $1 },
            proof(0).merging(["witness": "{\"signatures\":[\"zz\"]}"]) { $1 },
            proof(0).merging(["witness": ["signatures": [], "extra": String(repeating: "x", count: 100)]]) { $1 },
            proof(0).merging(["dleq": ["e": String(repeating: "1", count: 64), "s": "not hex"]]) { $1 },
            proof(0).merging(["dleq": ["e": String(repeating: "1", count: 64), "s": String(repeating: "2", count: 64), "x": "1"]]) { $1 },
        ] {
            XCTAssertEqual(DeliveryRules.onionPaymentProblem(body(["proofs": [bad]])), "That is not a payment Foxy will send.", "\(bad)")
        }
        XCTAssertNotNil(DeliveryRules.onionPaymentProblem(body(["proofs": [proof(0)], "mint": 5])), "a key of a payment with another type")
        XCTAssertNotNil(DeliveryRules.onionPaymentProblem(body(["proofs": [proof(0)], "memo": String(repeating: "m", count: 201)])), "a memo over 200")
        XCTAssertNotNil(DeliveryRules.onionPaymentProblem(body(["proofs": [proof(0)], "changeTo": "02abc"])), "a change key that is not a point")
        // what the page sends: a NUT-10 secret, a witness of one signature as its JSON, a dleq of e, s and r
        let locked = proof(0).merging(["secret": "[\"P2PK\",{\"nonce\":\"aa\",\"data\":\"02bb\",\"tags\":[[\"sigflag\",\"SIG_INPUTS\"]]}]",
                                        "witness": "{\"signatures\":[\"" + String(repeating: "f", count: 128) + "\"]}"]) { $1 }
        XCTAssertNotNil(DeliveryRules.onionPaymentBody(body(["proofs": [locked], "memo": String(repeating: "m", count: 200)])))
    }

    func testAnOnionPostIsNoLargerThanTheReceiversInbox() {
        XCTAssertEqual(DeliveryRules.onionLargest, 256 * 1024)
        XCTAssertEqual(DeliveryRules.onionPaymentProblem(Data()), "That payment is too large to send.")
        let huge = body(["proofs": [proof(0)], "memo": String(repeating: "x", count: DeliveryRules.onionLargest)])
        XCTAssertEqual(DeliveryRules.onionPaymentProblem(huge), "That payment is too large to send.")
    }

    // MARK: nostrSend: the page's own largest

    func testANostrSendIsHeldToThePagesOwnLargest() {
        XCTAssertEqual(DeliveryRules.nostrLargest, 32767, "build/wallet/08e-cashu-id.js CID_SEND_MAX")
        XCTAssertNil(DeliveryRules.nostrProblem(String(repeating: "x", count: 32767)))
        XCTAssertNotNil(DeliveryRules.nostrProblem(String(repeating: "x", count: 32768)))
        XCTAssertNotNil(DeliveryRules.nostrProblem(""))
    }
}
