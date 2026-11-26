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
        first["witness"] = "{\"signatures\":[\"" + String(repeating: "f", count: 128) + "\"]}"   // one signature at least (RT-X1c)
        first["extra"] = String(repeating: "z", count: 1000)
        let payment: [String: Any] = ["id": "abc", "mint": "https://mint.example", "unit": "sat", "memo": "lunch", "from": "0123456789abcdef",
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
        let locked = proof(0).merging(["secret": "[\"P2PK\",{\"nonce\":\"" + String(repeating: "a", count: 64) + "\",\"data\":\"02"
                                        + String(repeating: "b", count: 64) + "\",\"tags\":[[\"sigflag\",\"SIG_INPUTS\"]]}]",
                                        "witness": "{\"signatures\":[\"" + String(repeating: "f", count: 128) + "\"]}"]) { $1 }
        XCTAssertNotNil(DeliveryRules.onionPaymentBody(body(["proofs": [locked], "memo": String(repeating: "m", count: 200)])))
    }

    func testAnOnionPostIsNoLargerThanTheReceiversInbox() {
        XCTAssertEqual(DeliveryRules.onionLargest, 256 * 1024)
        XCTAssertEqual(DeliveryRules.onionPaymentProblem(Data()), "That payment is too large to send.")
        let huge = body(["proofs": [proof(0)], "memo": String(repeating: "x", count: DeliveryRules.onionLargest)])
        XCTAssertEqual(DeliveryRules.onionPaymentProblem(huge), "That payment is too large to send.")
    }

    // MARK: nostrSend: the page's own largest, and its own messages

    func testANostrSendIsHeldToThePagesOwnLargest() throws {
        XCTAssertEqual(DeliveryRules.nostrLargest, 32767, "build/wallet/08e-cashu-id.js CID_SEND_MAX")
        // a message the page sends, filled with its filler to the very limit (since B3-H11 a body must be one of its messages)
        func padded(_ size: Int) -> String {
            let bare = "{\"v\":2,\"type\":\"foxy-cashu-id\",\"token\":\"cashuBo2F0gaJhaUgA\",\"pad\":\"\"}"
            return bare.replacingOccurrences(of: "\"pad\":\"\"", with: "\"pad\":\"" + String(repeating: "0", count: size - bare.utf8.count) + "\"")
        }
        XCTAssertEqual(padded(32767).utf8.count, 32767)
        XCTAssertNil(DeliveryRules.nostrProblem(padded(32767)))
        XCTAssertEqual(DeliveryRules.nostrProblem(padded(32768)), "That payment is too large to send over Nostr.")
        XCTAssertNotNil(DeliveryRules.nostrProblem(""))
        XCTAssertNotNil(DeliveryRules.nostrProblem(String(repeating: "x", count: 32767)), "text that is no message of the page's")
    }

    // MARK: outside audit 2026-11-23, B3-H11: each field held to its shape and size

    private let hex64 = String(repeating: "a", count: 64)
    private let key66 = "02" + String(repeating: "b", count: 64)
    private let sig128 = String(repeating: "c", count: 128)

    private func lock(_ tags: String = "[]", nonce: String? = nil, data: String? = nil, kind: String = "P2PK") -> String {
        "[\"\(kind)\",{\"nonce\":\"\(nonce ?? hex64)\",\"data\":\"\(data ?? key66)\",\"tags\":\(tags)}]"
    }

    private func onionRefuses(_ payment: [String: Any], _ why: String, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertEqual(DeliveryRules.onionPaymentProblem(body(payment)), "That is not a payment Foxy will send.", why, file: file, line: line)
        XCTAssertNil(DeliveryRules.onionPaymentBody(body(payment)), why, file: file, line: line)
    }

    func testEachOfAPaymentsFieldsIsHeldToItsShapeAndSize() {
        let base: [String: Any] = ["proofs": [proof(0)]]
        // what the page sends (20-helpers.js `payRequest`): a mint as the wallet takes one, a unit, Foxy's or a till's or
        // another wallet's request id, a payer's tag
        for good: [String: Any] in [
            ["mint": "https://mint.minibits.cash/Bitcoin", "unit": "sat", "id": "0f3a9c1e", "from": "0123456789abcdef"],
            ["mint": "https://8333.space:3338", "unit": "usd", "id": "till:00ff00ff00ff00ff:12.1"],
            ["mint": "http://" + String(repeating: "m", count: 56) + ".onion", "unit": "msat", "id": "6f1b2c3d-1111-4222-8333-944445555666"],
            ["mint": "https://" + String(repeating: "a", count: 504), "memo": String(repeating: "é", count: 100)],
        ] {
            XCTAssertNil(DeliveryRules.onionPaymentProblem(body(base.merging(good) { $1 })), "\(good)")
        }
        onionRefuses(base.merging(["mint": "https://" + String(repeating: "a", count: 505)]) { $1 }, "a mint over 512 bytes")
        onionRefuses(base.merging(["mint": "http://mint.example.com"]) { $1 }, "http that is not an onion")
        onionRefuses(base.merging(["mint": "https://mint.example.com\n"]) { $1 }, "a last newline ($ would have let it by)")
        onionRefuses(base.merging(["mint": "https://user@mint.example.com"]) { $1 }, "a sign-in")
        onionRefuses(base.merging(["mint": "https://mint.example.com/?seed=abandon"]) { $1 }, "a query")
        onionRefuses(base.merging(["mint": "https://mint.example.com/#abandon"]) { $1 }, "a fragment")
        onionRefuses(base.merging(["mint": "ftp://mint.example.com"]) { $1 }, "not a web address")
        onionRefuses(base.merging(["mint": "abandon abandon abandon"]) { $1 }, "words")
        onionRefuses(base.merging(["unit": String(repeating: "s", count: 17)]) { $1 }, "a unit over 16")
        onionRefuses(base.merging(["unit": "s a t"]) { $1 }, "a unit that is not a word")
        onionRefuses(base.merging(["unit": "sat\n"]) { $1 }, "a unit with a last newline")
        onionRefuses(base.merging(["id": String(repeating: "a", count: 257)]) { $1 }, "an id over 256")
        onionRefuses(base.merging(["id": "café"]) { $1 }, "an id that is not ASCII")
        onionRefuses(base.merging(["id": "a\tb"]) { $1 }, "an id with a control character")
        onionRefuses(base.merging(["id": "abc\n"]) { $1 }, "an id with a last newline")
        onionRefuses(base.merging(["from": "Ana"]) { $1 }, "a name: the page sends a payer's tag, 16 hex")
        onionRefuses(base.merging(["from": "0123456789abcdef0"]) { $1 }, "a tag over 16")
        onionRefuses(base.merging(["from": "0123456789abcdef\n"]) { $1 }, "a tag with a last newline")
        // memo counted in bytes: 101 é are 101 characters and 202 bytes
        onionRefuses(base.merging(["memo": String(repeating: "é", count: 101)]) { $1 }, "a memo over 200 bytes")
        onionRefuses(base.merging(["changeTo": key66 + "\n"]) { $1 }, "a change key with a last newline")
    }

    func testAProofsLockIsFoxysP2PKAndNothingElse() {
        func paysWith(_ secret: String) -> Data { body(["proofs": [proof(0).merging(["secret": secret]) { $1 }]]) }
        // the locks Foxy makes: none, a date and a refund key, the one-signature flag (08a-flashcard.js `cardSecret`, cashu-ts)
        for good in [
            lock(),
            lock("[[\"locktime\",\"1767225600\"],[\"refund\",\"\(key66)\"],[\"sigflag\",\"SIG_ALL\"]]"),
            lock("[[\"sigflag\",\"SIG_INPUTS\"],[\"n_sigs\",\"1\"],[\"pubkeys\",\"\(key66)\"],[\"n_sigs_refund\",\"1\"]]"),
            "[\"P2PK\",{\"nonce\":\"\(hex64)\",\"data\":\"\(key66)\"}]",
        ] {
            XCTAssertNil(DeliveryRules.onionPaymentProblem(paysWith(good)), good)
        }
        for (bad, why) in [
            (hex64 + "\n", "a plain secret with a last newline"),
            (lock(kind: "HTLC"), "a kind Foxy does not make"),
            (lock(nonce: String(repeating: "a", count: 63)), "a nonce of 63"),
            (lock(nonce: String(repeating: "a", count: 3000)), "a nonce of 3,000"),
            (lock(nonce: "abandon abandon abandon"), "words for a nonce"),
            (lock(data: "02" + String(repeating: "b", count: 63)), "data that is not a key"),
            (lock(data: String(repeating: "b", count: 64)), "an x-only key"),
            (lock(data: String(repeating: "z", count: 3000)), "data of 3,000"),
            (lock("[[\"note\",\"abandon\"]]"), "a tag NUT-11 does not have"),
            (lock("[[\"locktime\",\"1\"],[\"locktime\",\"2\"]]"), "a tag said twice"),
            (lock("[[\"locktime\"]]"), "a tag with no value"),
            (lock("[[\"refund\",\"abandon abandon\"]]"), "a value with a space"),
            (lock("[[\"refund\",\"" + String(repeating: "a", count: 67) + "\"]]"), "a value over 66"),
            (lock("[[\"pubkeys\"" + String(repeating: ",\"\(key66)\"", count: 11) + "]]"), "eleven keys"),
            (lock("[" + ["sigflag", "n_sigs", "pubkeys", "locktime", "refund", "n_sigs_refund", "x", "y", "z"]
                .map { "[\"\($0)\",\"1\"]" }.joined(separator: ",") + "]"), "nine tags"),
            (lock("[[\"locktime\",1]]"), "a value that is not a string"),
        ] {
            XCTAssertNotNil(DeliveryRules.onionPaymentProblem(paysWith(bad)), why)
        }
    }

    /// The messages the page sends over Nostr (08e-cashu-id.js, 08j-card-delivery.js, 08k-card-dropoff.js, 08d-till.js), as
    /// it makes them, each passes; anything else, or one of them with a key it does not have or of another shape, does not.
    func testANostrBodyIsOneOfThePagesMessages() throws {
        let token = "cashuBo2FteBtodHRwczovL21pbnQubWluaWJpdHMuY2FzaGhh"
        let json = { (o: [String: Any]) in String(decoding: try! JSONSerialization.data(withJSONObject: o), as: UTF8.self) }
        let cardDrop: [String: Any] = ["v": 1, "type": "foxy-card-drop", "W": 2920, "j": 0, "id": String(hex64.prefix(32)), "D": 1767225600,
                                       "token": token, "tag": "", "sig": sig128, "own": sig128, "mark": sig128, "pad": "000"]
        let messages: [[String: Any]] = [
            ["mint": "https://mint.example", "unit": "sat", "id": "0f3a9c1e", "proofs": [proof(0), proof(1)]],
            // a till's: its pieces' amounts as their digits, as it kept them (08d-till.js `tillBodyOf`)
            ["id": "till:00ff00ff00ff00ff:3.1", "mint": "https://mint.example", "unit": "sat", "memo": "till",
             "proofs": [proof(0).merging(["amount": "16"]) { $1 }],
             "tip": 100, "base": 900, "at": 1767225600, "n": String(hex64.prefix(32)), "payHash": hex64, "forUnit": "usd", "value": 125,
             "rate": 90000, "notSale": true],
            ["v": 2, "type": "foxy-cashu-id", "token": token, "E": key66, "from": "ecashid1qqqsyqcyq5rqwzqf", "tag": hex64,
             "note": "for the café ☕", "pad": "0000"],
            ["v": 1, "type": "foxy-cashu-id-copy", "token": token, "E": key66, "contact": "ecashid1qqqsyqcyq5rqwzqf",
             "to": "nprofile1qqsrhuxx8l9ex335q7he0f09aej04zpazpl0ne2cgukyawd24mayt8g", "locktime": 1767225600, "index": 3,
             "refund": key66, "name": "Ana’s shop", "mint": "https://mint.example", "unit": "sat", "amount": 21, "at": 1767225600000,
             "sentAt": NSNull(), "pad": ""],
            ["v": 1, "type": "foxy-cashu-ids", "next": 3, "ids": [[0, "Ecash ID"], [2, "Shop"]], "at": 1767225600000, "tag": hex64, "pad": "0"],
            cardDrop,
            ["v": 1, "type": "foxy-card-pickup", "W": 2920, "j": 0, "id": String(hex64.prefix(32)), "D": 0, "token": hex64 + hex64, "sig": sig128],
            ["v": 1, "type": "foxy-card-handoff", "W": 2920, "j": 0, "id": String(hex64.prefix(32)), "D": 1767225600, "token": token,
             "sig": sig128, "pad": "00"],
            ["v": 1, "type": "foxy-card-drop-copy", "id": String(hex64.prefix(32)), "card": key66, "refundKey": key66, "index": 4, "ownerC": 0,
             "mint": "https://mint.example", "unit": "sat", "amount": 64, "D": 1767225600, "at": 1767225600000, "token": token, "from": "",
             "incoming": false, "kept": false, "checked": true, "sid": "", "stag": ""],
            ["v": 1, "type": "foxy-dropoff-grants", "card": key66, "refundKey": key66, "index": 4, "ownerC": 1, "at": 1767225600000,
             "grants": [["id": String(hex64.prefix(32)), "j": 1, "gen": 0, "name": "Grandma", "state": "active", "seq": 2, "lastWeek": 2921,
                         "deletedAt": 0, "at": 1767225600000]]],
            ["v": 1, "type": "foxy-dropoff-batch", "tag": String(hex64.prefix(32)), "seq": 2, "issued": 1767225600, "state": "active", "j": 1,
             "mint": "https://mint.example", "unit": "sat", "maxPiece": 64, "dates": [[1767225600, key66, key66]],
             "weeks": [[2920, key66, hex64]], "sig": sig128],
            ["v": 1, "type": "foxy-dropoff-got", "C": 2920, "tag": String(hex64.prefix(32)), "ids": [String(hex64.prefix(32))],
             "hs": [hex64], "sig": sig128],
            ["v": 1, "type": "foxy-dropoff-again", "C": 2920, "id": String(hex64.prefix(32)), "tag": String(hex64.prefix(32)),
             "drop": cardDrop, "sig": sig128, "pad": "0"],
        ]
        for m in messages {
            XCTAssertNil(DeliveryRules.nostrProblem(json(m)), "\(m["type"] ?? "a payment")")
        }
        let words = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
        let refused = "That is not a message Foxy will send over Nostr."
        for (bad, why) in [
            (words, "the words, as text"),
            (json(["words": words]), "an object that is no message"),
            (json(["v": 1, "type": "foxy-seed", "words": words]), "a type the page does not send"),
            (json(messages[0].merging(["note": words]) { $1 }), "a payment with a key a payment does not have"),
            (json(messages[0].merging(["mint": "https://mint.example/?" + words]) { $1 }), "a payment's mint with a query"),
            (json(messages[1].merging(["codeOf": words]) { $1 }), "a till's field of another shape"),
            (json(messages[2].merging(["words": words]) { $1 }), "an Ecash ID payment with a key it does not have"),
            (json(messages[2].merging(["note": String(repeating: "n", count: 561)]) { $1 }), "a note over its size"),
            (json(messages[2].merging(["pad": words]) { $1 }), "filler that is not zeros"),
            (json(messages[2].merging(["token": words]) { $1 }), "a token that is not one"),
            (json(messages[2].merging(["v": 3]) { $1 }), "a version the page does not send"),
            (json(messages[3].merging(["name": String(repeating: "n", count: 257)]) { $1 }), "a name over its size"),
            (json(messages[4].merging(["ids": [[0, words + words + words]]]) { $1 }), "an ID's name over its size"),
            (json(messages[5].merging(["sig": words]) { $1 }), "a signature that is not hex"),
            (json(messages[5].merging(["W": "2920"]) { $1 }), "a week that is not a number"),
            (json(messages[5].merging(["W": -1]) { $1 }), "a week below 0"),
            (json(messages[9].merging(["grants": [["id": "x", "words": words]]]) { $1 }), "a grant with a key it does not have"),
            (json(messages[10].merging(["weeks": [[2920, key66, hex64, words]]]) { $1 }), "a row longer than its shape"),
            (json(messages[12].merging(["drop": ["v": 1, "type": "foxy-card-drop", "token": token, "words": words]]) { $1 }), "a drop inside with a key it does not have"),
            (json(["v": 2, "type": "foxy-cashu-id"]), "an Ecash ID payment with no token"),
            (json(messages[1].merging(["proofs": [proof(0).merging(["amount": "016"]) { $1 }]]) { $1 }), "an amount's digits with a 0 first"),
            (json(messages[1].merging(["proofs": [proof(0).merging(["amount": "1e3"]) { $1 }]]) { $1 }), "an amount that is not digits"),
        ] {
            XCTAssertEqual(DeliveryRules.nostrProblem(bad), refused, why)
        }
    }

    /// The relays a Nostr send goes to: the request's relays Foxy ships or the person allowed (HostApprovals), the others left
    /// out; a request naming only relays of neither kind asks about its first, and one naming none goes to Foxy's own.
    func testARelayIsOneFoxyShipsOrOneThePersonAllowed() {
        let shipped = ["wss://relay.damus.io", "wss://relay.primal.net", "wss://relay.minibits.cash"]
        let allowed: (String) -> Bool = { $0 == "relay.allowed.example" }
        let mixed = DeliveryRules.relaysAllowed(["wss://relay.damus.io/", "wss://evil.example", "wss://relay.allowed.example"],
                                                shipped: shipped, isApproved: allowed)
        XCTAssertEqual(mixed.send, ["wss://relay.damus.io/", "wss://relay.allowed.example"], "the one nobody allowed is left out")
        XCTAssertNil(mixed.ask)
        let strangers = DeliveryRules.relaysAllowed(["wss://Evil.Example.", "wss://other.example"], shipped: shipped, isApproved: allowed)
        XCTAssertEqual(strangers.send, [])
        XCTAssertEqual(strangers.ask, "evil.example", "the first relay it names is asked about")
        let none = DeliveryRules.relaysAllowed([], shipped: shipped, isApproved: allowed)
        XCTAssertEqual(none.send, shipped, "no relay named: Foxy's own, nothing asked")
        XCTAssertNil(none.ask)
        let notRelays = DeliveryRules.relaysAllowed(["https://relay.damus.io", "nope"], shipped: shipped, isApproved: allowed)
        XCTAssertEqual(notRelays.send, [])
        XCTAssertNil(notRelays.ask, "nothing that is a relay: nothing to ask about, nothing sent")
        XCTAssertEqual(DeliveryRules.relaysAllowed(["wss://RELAY.PRIMAL.NET"], shipped: shipped, isApproved: { _ in false }).send,
                       ["wss://RELAY.PRIMAL.NET"], "a shipped relay in capitals is still one")
    }

    /// What the page really sent in the node suites (tests/harness.js, FOXY_DELIVERY_CAPTURE), every kind of body: none is
    /// refused (tests/fixtures/delivery-bodies.json).
    func testEveryBodyThePageSentInTheSuitesIsSent() throws {
        let url = repoRoot().appendingPathComponent("tests/fixtures/delivery-bodies.json")
        let list = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [[String: String]])
        XCTAssertGreaterThan(list.count, 20)
        var kinds = Set<String>()
        for one in list {
            let action = try XCTUnwrap(one["action"]), text = try XCTUnwrap(one["body"])
            kinds.insert(action + " " + (one["kind"] ?? ""))
            if action == "onionPost" {
                XCTAssertNil(DeliveryRules.onionPaymentProblem(Data(text.utf8)), "\(one["suite"] ?? ""): \(text.prefix(200))")
            } else {
                XCTAssertNil(DeliveryRules.nostrProblem(text), "\(one["suite"] ?? ""): \(text.prefix(200))")
            }
        }
        XCTAssertGreaterThanOrEqual(kinds.count, 6, "\(kinds.sorted())")
    }

    // MARK: review of b40/delivery-rules

    /// F1: a till forwards a payer's pieces to its keeper as they came (08d-till.js `tillOutboxAdd(... ecash: true)`), and its
    /// `readPayment` takes any NUT-10 piece. Nutshell's (a 32-hex nonce, a tag of another name, a DLEQ scalar without its leading
    /// zero) and an older wallet's (a base64 keyset id, a plain secret that is not hex, `tags: null`, an HTLC) must still go to
    /// the keeper: what is held is their size, not Foxy's own shape. An onion payment, which only Foxy makes, stays strict.
    func testATillForwardsAnotherWalletsPiecesAsTheyCame() throws {
        let json = { (o: [String: Any]) in String(decoding: try! JSONSerialization.data(withJSONObject: o), as: UTF8.self) }
        let nutshell: [String: Any] = [
            "id": "009a1f293253e41e", "amount": 8, "C": key66,
            "secret": "[\"P2PK\",{\"nonce\":\"" + String(repeating: "c", count: 32) + "\",\"data\":\"\(key66)\",\"tags\":[[\"sigflag\",\"SIG_INPUTS\"],[\"e\",\"note\"]]}]",
            "dleq": ["e": String(repeating: "1", count: 63), "s": String(repeating: "2", count: 62)],
        ]
        let older: [String: Any] = ["id": "I2yN+iRYfkzT", "amount": "4", "C": key66, "secret": "aGVsbG8gd29ybGQgdGhpcyBpcyBhIHNlY3JldA=="]
        let nullTags: [String: Any] = ["id": "009a1f293253e41e", "amount": 2, "C": key66,
                                       "secret": "[\"P2PK\",{\"nonce\":\"abc123\",\"data\":\"\(key66)\",\"tags\":null}]",
                                       "witness": "{\"signatures\":[\"" + String(repeating: "f", count: 126) + "\"]}"]
        let htlc: [String: Any] = ["id": "009a1f293253e41e", "amount": 1, "C": key66,
                                   "secret": "[\"HTLC\",{\"nonce\":\"\(hex64)\",\"data\":\"\(hex64)\",\"tags\":[[\"pubkeys\",\"\(key66)\"]]}]",
                                   "witness": ["preimage": hex64, "signatures": [sig128]]]
        let till: [String: Any] = ["id": "till:00ff00ff00ff00ff:4", "mint": "https://mint.example", "unit": "sat", "memo": "till",
                                   "codeOf": "pieces", "proofs": [nutshell, older, nullTags, htlc]]
        XCTAssertNil(DeliveryRules.nostrProblem(json(till)), "a till passes on what its payer handed it")
        // an onion payment, which only Foxy makes, is still held to Foxy's own shape
        XCTAssertNotNil(DeliveryRules.onionPaymentProblem(body(["proofs": [nutshell]])))
        // and the sizes still hold
        let refused = "That is not a message Foxy will send over Nostr."
        func with(_ piece: [String: Any]) -> String { json(till.merging(["proofs": [piece]]) { $1 }) }
        func lock(nonce: String = "abc", data: String = "02ab", tags: String = "[]") -> String {
            "[\"P2PK\",{\"nonce\":\"\(nonce)\",\"data\":\"\(data)\",\"tags\":\(tags)}]"
        }
        for (piece, why) in [
            (nutshell.merging(["secret": lock(nonce: String(repeating: "n", count: 129))]) { $1 }, "a nonce over 128"),
            (nutshell.merging(["secret": lock(nonce: "a b\\n")]) { $1 }, "a nonce with a control character"),
            (nutshell.merging(["secret": lock(data: String(repeating: "a", count: 67))]) { $1 }, "data over 66"),
            (nutshell.merging(["secret": lock(data: "abandon")]) { $1 }, "data that is not hex"),
            (nutshell.merging(["secret": lock(tags: "[" + (0..<17).map { "[\"t\($0)\",\"1\"]" }.joined(separator: ",") + "]")]) { $1 }, "17 tags"),
            (nutshell.merging(["secret": lock(tags: "[[\"e\",\"" + String(repeating: "x", count: 129) + "\"]]")]) { $1 }, "a tag value over 128"),
            (nutshell.merging(["secret": "[\"SEED\",{\"nonce\":\"a\",\"data\":\"ab\"}]"]) { $1 }, "a kind that is neither P2PK nor HTLC"),
            (nutshell.merging(["secret": String(repeating: "s", count: 257)]) { $1 }, "a plain secret over 256"),
            (nutshell.merging(["dleq": ["e": String(repeating: "1", count: 65), "s": "2"]]) { $1 }, "a DLEQ scalar over 64"),
            (nutshell.merging(["id": "not a keyset!"]) { $1 }, "a keyset id of no NUT-02 version"),
            (nutshell.merging(["witness": ["signatures": [sig128], "words": "abandon"]]) { $1 }, "a witness with a key it does not have"),
        ] {
            XCTAssertEqual(DeliveryRules.nostrProblem(with(piece)), refused, why)
        }
    }

    /// F2: an owner's "got" says up to 128 drop-offs at once (08k-card-dropoff.js `DO_ACK_IDS`).
    func testAnOwnersGotNamesUpTo128DropOffs() throws {
        let json = { (o: [String: Any]) in String(decoding: try! JSONSerialization.data(withJSONObject: o), as: UTF8.self) }
        func got(_ n: Int) -> String {
            json(["v": 1, "type": "foxy-dropoff-got", "C": 2920, "tag": String(hex64.prefix(32)),
                  "ids": Array(repeating: String(hex64.prefix(32)), count: n), "hs": Array(repeating: String(hex64.prefix(32)), count: n), "sig": sig128])
        }
        XCTAssertNil(DeliveryRules.nostrProblem(got(128)))
        XCTAssertNotNil(DeliveryRules.nostrProblem(got(129)))
    }

    /// F3: NUT-18's `i` is any string: printable ASCII up to 256 bytes is sent.
    func testARequestIdIsAnyPrintableASCIIUpTo256() {
        for id in ["abc+/=", "order #1042 for Ana", String(repeating: "i", count: 256), "~!@$%^&*()[]{}<>?,;'\"`|\\"] {
            XCTAssertNil(DeliveryRules.onionPaymentProblem(body(["proofs": [proof(0)], "id": id])), id)
        }
    }

    /// F4: for build 3 relays are not gated (as 2.1): every relay the request names is tried, nothing asked. The rule stays,
    /// switched off (`gateRelays`), for the keeper to turn on.
    func testRelaysAreNotGatedUntilTheKeeperTurnsItOn() {
        XCTAssertFalse(DeliveryRules.gateRelays)
        let shipped = ["wss://relay.damus.io"]
        let listed = ["wss://relay.cashu.me", "wss://nos.lol"]
        let pick = DeliveryRules.relaysToTry(listed, shipped: shipped, isApproved: { _ in false })
        XCTAssertEqual(pick.send, listed, "every listed relay is tried")
        XCTAssertNil(pick.ask, "and nothing is asked")
        XCTAssertEqual(DeliveryRules.relaysToTry([], shipped: shipped, isApproved: { _ in false }).send, [],
                       "none named: NostrDelivery goes to Foxy's own, as before")
    }

    /// F5: a mint's path may hold an `@`, as the wallet's own rule takes it (`mintUrlProblem`); a sign-in may not.
    func testAMintsPathMayHoldAnAt() {
        XCTAssertNil(DeliveryRules.onionPaymentProblem(body(["proofs": [proof(0)], "mint": "https://mint.example/@shop"])))
        XCTAssertNotNil(DeliveryRules.onionPaymentProblem(body(["proofs": [proof(0)], "mint": "https://ana@mint.example/x"])))
        XCTAssertNotNil(DeliveryRules.onionPaymentProblem(body(["proofs": [proof(0)], "mint": "https://@mint.example"])))
    }

    /// Review round 2: offline, a payment may hand on rows that came locked to this phone (16b-two-balances.js `exactWithLocked`,
    /// `forwardLocked`), signed for with a witness, and another wallet made them. Over an onion such a piece is held to the
    /// passed-on rules; a piece with no witness is Foxy's own and keeps Foxy's shape.
    func testAnOnionPaymentHandsOnAnotherWalletsLockedPieceWithItsWitness() {
        let foreign = "[\"P2PK\",{\"nonce\":\"" + String(repeating: "c", count: 32) + "\",\"data\":\"\(key66)\",\"tags\":[[\"e\",\"note\"]]}]"
        let signed = proof(0).merging(["secret": foreign, "witness": "{\"signatures\":[\"\(sig128)\"]}",
                                       "dleq": ["e": String(repeating: "1", count: 63), "s": String(repeating: "2", count: 64)]]) { $1 }
        XCTAssertNil(DeliveryRules.onionPaymentProblem(body(["proofs": [proof(1), signed], "mint": "https://mint.example", "unit": "sat"])))
        let sent = DeliveryRules.onionPaymentBody(body(["proofs": [signed]])).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
        XCTAssertEqual(((sent?["proofs"] as? [[String: Any]])?.first?["secret"] as? String), foreign, "sent as it came")
        XCTAssertNotNil(DeliveryRules.onionPaymentProblem(body(["proofs": [proof(0).merging(["secret": foreign]) { $1 }]])),
                        "with no witness: Foxy's own shape")
        let huge = "[\"P2PK\",{\"nonce\":\"" + String(repeating: "n", count: 129) + "\",\"data\":\"\(key66)\"}]"
        XCTAssertNotNil(DeliveryRules.onionPaymentProblem(body(["proofs": [signed.merging(["secret": huge]) { $1 }]])), "the sizes still hold")
        XCTAssertNotNil(DeliveryRules.onionPaymentProblem(body(["proofs": [signed.merging(["witness": "{\"words\":\"abandon\"}"]) { $1 }]])),
                        "and the witness is still a witness")
    }

    // MARK: red team 2026-11-24 RT-X1

    /// RT-X1a: JSONSerialization keeps one copy of a repeated key and says nothing, so the check read one copy and the raw text
    /// carried the other out. A body, at any depth, that names a key twice is refused, the key compared as it reads.
    func testABodyThatNamesAKeyTwiceIsRefused() {
        let token = "cashuBo2FteBtodHRwczovL21pbnQubWluaWJpdHMuY2FzaGhh"
        let refused = "That is not a message Foxy will send over Nostr."
        let typed = #"{"v":"2","type":"foxy-cashu-id","token":"\#(token)","type":"SEED words go here"}"#
        XCTAssertEqual(DeliveryRules.nostrProblem(typed), refused, "a second type")
        let memo = #"{"proofs":[{"id":"00ad268c4d1f5826","amount":1,"secret":"\#(hex64)","C":"\#(key66)"}],"memo":"hi","memo":"SEED"}"#
        XCTAssertEqual(DeliveryRules.nostrProblem(memo), refused, "a second memo, its name escaped")
        let inner = #"{"proofs":[{"id":"00ad268c4d1f5826","amount":1,"secret":"\#(hex64)","C":"\#(key66)","C":"\#(key66)"}]}"#
        XCTAssertEqual(DeliveryRules.nostrProblem(inner), refused, "a second C inside a proof")
        XCTAssertNotNil(DeliveryRules.onionPaymentProblem(Data(inner.utf8)), "over an onion too")
        // the same keys in different objects are not repeats
        let fine = #"{"proofs":[{"id":"00ad268c4d1f5826","amount":1,"secret":"\#(hex64)","C":"\#(key66)"},{"id":"00ad268c4d1f5826","amount":2,"secret":"\#(hex64)","C":"\#(key66)"}],"memo":"id \"C\":"}"#
        XCTAssertNil(DeliveryRules.nostrProblem(fine))
        XCTAssertFalse(DeliveryRules.hasDuplicateKey(#"{"a":{"a":[{"a":1},{"a":2}]},"b":"\"a\":"}"#))
        XCTAssertTrue(DeliveryRules.hasDuplicateKey(#"{"a":1,"b":[{"c":1,"c":2}]}"#))
        XCTAssertTrue(DeliveryRules.hasDuplicateKey(#"{"a":"never closed}"#), "not JSON: refused either way")
    }

    /// RT-X1a, review HIGH 1: what goes over Nostr is the page's own text, byte for byte, once it names no key twice and holds its
    /// shape. Written again (keys sorted), a Drop Off ID batch failed its signature at the person's phone: `doBatchDigest`
    /// (08k-card-dropoff.js) hashes the batch's own text in the page's key order. Every body the page sent in the suites, the
    /// batches built by `doBatchFor` among them, goes out unchanged.
    func testANostrSendGoesAsThePageWroteIt() throws {
        let url = repoRoot().appendingPathComponent("tests/fixtures/delivery-bodies.json")
        let list = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [[String: String]])
        var batches = 0
        for one in list where one["action"] != "onionPost" {
            let text = try XCTUnwrap(one["body"])
            XCTAssertEqual(DeliveryRules.nostrBody(text), text, "\(one["kind"] ?? ""): \(text.prefix(200))")
            if one["kind"] == "foxy-dropoff-batch" {
                batches += 1
                // the text the receiver's doBatchDigest hashes (the batch less its sig, in its own key order) is the page's own
                let sent = try XCTUnwrap(DeliveryRules.nostrBody(text))
                XCTAssertEqual(batchDigestText(sent), batchDigestText(text))
                XCTAssertTrue(sent.hasPrefix("{\"v\":1,\"type\":\"foxy-dropoff-batch\",\"tag\":"), String(sent.prefix(80)))
            }
        }
        XCTAssertGreaterThan(batches, 0, "the suites' corpus holds Drop Off ID batches")
        // escapes and spaces inside strings stay as the page wrote them; a body that is not a message goes nowhere
        let token = "cashuBo2FteBtodHRwczovL21pbnQubWluaWJpdHMuY2FzaGhh"
        let escaped = "{\"v\":\"2\",\"type\":\"foxy-cashu-id\",\"token\":\"\(token)\",\"note\":\"\\u0041 b\\/c \\\" { x\",\"pad\":\"00\"}"
        XCTAssertEqual(DeliveryRules.nostrBody(escaped), escaped)
        XCTAssertNil(DeliveryRules.nostrBody(#"{"v":"2","type":"nope"}"#))
        XCTAssertNil(DeliveryRules.nostrBody(#"{"v":"2","type":"foxy-cashu-id","token":"\#(token)","type":"foxy-cashu-id"}"#))
    }

    /// Red team 2026-11-24 (iOS round 2 INFO, Android review INFO 3): whitespace outside a string carries no value, so it was a
    /// channel of its own within the 32 KiB, a mark readable by anyone who sees the body. `JSON.stringify` never writes any, so
    /// a body with a space, tab, return or line feed between its tokens is refused; inside a string (escaped or not) it stays.
    func testANostrBodyWithWhitespaceBetweenItsTokensIsRefused() throws {
        let token = "cashuBo2FteBtodHRwczovL21pbnQubWluaWJpdHMuY2FzaGhh"
        let tight = #"{"v":"2","type":"foxy-cashu-id","token":"\#(token)","note":"a b\tc \" }","pad":"00"}"#
        XCTAssertNotNil(DeliveryRules.nostrBody(tight), "no whitespace between tokens: sent")
        for (spaced, why) in [
            (#"{ "v":"2","type":"foxy-cashu-id","token":"\#(token)","pad":"00"}"#, "a space after {"),
            (#"{"v" :"2","type":"foxy-cashu-id","token":"\#(token)","pad":"00"}"#, "a space before :"),
            (#"{"v":"2", "type":"foxy-cashu-id","token":"\#(token)","pad":"00"}"#, "a space after ,"),
            ("{\"v\":\"2\",\n\"type\":\"foxy-cashu-id\",\"token\":\"\(token)\",\"pad\":\"00\"}", "a line feed"),
            ("{\"v\":\"2\",\t\"type\":\"foxy-cashu-id\",\"token\":\"\(token)\",\"pad\":\"00\"}", "a tab"),
            ("{\"v\":\"2\",\r\"type\":\"foxy-cashu-id\",\"token\":\"\(token)\",\"pad\":\"00\"}", "a return"),
            (#"{"v":"2","type":"foxy-cashu-id","token":"\#(token)","pad":"00"} "#, "a space at the end"),
            (#" {"v":"2","type":"foxy-cashu-id","token":"\#(token)","pad":"00"}"#, "a space at the start"),
        ] {
            XCTAssertNil(DeliveryRules.nostrBody(spaced), why)
            XCTAssertNotNil(DeliveryRules.nostrProblem(spaced), why)
        }
        XCTAssertFalse(DeliveryRules.hasWhitespaceBetweenTokens(Data(tight.utf8)))
        XCTAssertTrue(DeliveryRules.hasWhitespaceBetweenTokens(Data(#"{"a":[1, 2]}"#.utf8)))
        XCTAssertFalse(DeliveryRules.hasWhitespaceBetweenTokens(Data(#"{"a":"x\\","b":" "}"#.utf8)), "an escaped backslash ends no string early")
    }

    /// The keys of a batch, in its text's order, less `sig`: what `doBatchDigest`'s JSON.stringify(copy) walks.
    private func batchDigestText(_ text: String) -> [String] {
        var keys: [String] = []
        var depth = 0, i = text.startIndex, expectKey = false
        while i < text.endIndex {
            let c = text[i]
            if c == "{" || c == "[" { depth += 1; expectKey = c == "{" && depth == 1 }
            else if c == "}" || c == "]" { depth -= 1 }
            else if c == "," && depth == 1 { expectKey = true }
            else if c == "\"" {
                var j = text.index(after: i)
                while text[j] != "\"" { if text[j] == "\\" { j = text.index(after: j) }; j = text.index(after: j) }
                if expectKey && depth == 1 { let k = String(text[text.index(after: i)..<j]); if k != "sig" { keys.append(k) }; expectKey = false }
                i = j
            }
            i = text.index(after: i)
        }
        return keys
    }

    /// RT-X1b: a secret goes out as it came (the mint hashes its text), so a key named twice inside it, or inside a witness
    /// written as a string, is refused, on both rules.
    func testASecretOrWitnessThatNamesAKeyTwiceIsRefused() {
        let twice = "[\"P2PK\",{\"nonce\":\"\(hex64)\",\"data\":\"\(key66)\",\"nonce\":\"\(hex64)\"}]"
        XCTAssertFalse(DeliveryRules.isSecret(twice))
        XCTAssertFalse(DeliveryRules.isPassedOnSecret(twice))
        XCTAssertTrue(DeliveryRules.isSecret("[\"P2PK\",{\"nonce\":\"\(hex64)\",\"data\":\"\(key66)\"}]"))
        let witness = "{\"signatures\":[\"\(sig128)\"],\"signatures\":[\"\(sig128)\"]}"
        XCTAssertFalse(DeliveryRules.isPassedOnWitness(witness))
        XCTAssertFalse(DeliveryRules.isWitness(witness))
        XCTAssertTrue(DeliveryRules.isPassedOnWitness("{\"signatures\":[\"\(sig128)\"]}"))
    }

    /// RT-X1c: a witness signs for its piece or opens its hash. `{"signatures":[]}` did neither and only moved its piece to the
    /// looser passed-on rules; an HTLC's `{"preimage":…,"signatures":[]}` still goes.
    func testAWitnessNeedsASignatureOrAPreimage() {
        XCTAssertFalse(DeliveryRules.isPassedOnWitness(["signatures": [String]()]))
        XCTAssertFalse(DeliveryRules.isPassedOnWitness("{\"signatures\":[]}"))
        XCTAssertTrue(DeliveryRules.isPassedOnWitness(["preimage": hex64, "signatures": [String]()]))
        XCTAssertTrue(DeliveryRules.isPassedOnWitness(["signatures": [sig128]]))
        let loose = proof(0).merging(["secret": "any printable text", "witness": ["signatures": [String]()]]) { $1 }
        XCTAssertNotNil(DeliveryRules.onionPaymentProblem(body(["proofs": [loose]])))
    }

    /// RT-X1e: an onion payment is written with `/` as itself (it was `\/`, up to twice its size) and is held to the inbox's
    /// size as it is built, not only as the page handed it.
    func testAnOnionPaymentIsWrittenWithoutEscapedSlashes() throws {
        let sent = try XCTUnwrap(DeliveryRules.onionPaymentBody(body(["proofs": [proof(0)], "mint": "https://mint.example/a/b"])))
        let text = String(decoding: sent, as: UTF8.self)
        XCTAssertTrue(text.contains("https://mint.example/a/b"), text)
        XCTAssertFalse(text.contains("\\/"), text)
    }
}
