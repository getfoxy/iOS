import XCTest
@testable import Foxy

/// A Cashu Card 3.3's mailbox (FoxyBridge+QrBox.swift) and viewing key (CardViewKeys): what the page may ask, and how it is read.
final class QrBoxTests: XCTestCase {
    private let box = String(repeating: "ab", count: 32)
    private let now = 1_800_000_000

    func testAnAskNamesOneBoxInTheWindow() {
        let ask = QrBox.check(["box": box, "since": now - 86_400, "untils": [NSNull(), now - 3_600], "limit": 500, "most": 524_288], now: now)
        XCTAssertEqual(ask?.box, box)
        XCTAssertEqual(ask?.untils.count, QrBox.relays.count, "one until a relay, nil where the page named none")
        XCTAssertEqual(ask?.untils[1], now - 3_600)
        XCTAssertNil(ask?.untils[0])
        // never two boxes, nor a box that is not 32 lowercase hex bytes
        XCTAssertNil(QrBox.check(["box": box + box, "since": now, "limit": 1, "most": 1], now: now))
        XCTAssertNil(QrBox.check(["box": box.uppercased(), "since": now, "limit": 1, "most": 1], now: now))
        XCTAssertNil(QrBox.check(["box": [box, box], "since": now, "limit": 1, "most": 1], now: now))
        // since within the last 32 days and a day's margin; until after since; limit 1 to 500; most 1 byte to 2 MiB
        XCTAssertNil(QrBox.check(["box": box, "since": now - 40 * 86_400, "limit": 1, "most": 1], now: now))
        XCTAssertNil(QrBox.check(["box": box, "since": now, "untils": [now - 1], "limit": 1, "most": 1], now: now))
        XCTAssertNil(QrBox.check(["box": box, "since": now, "limit": 501, "most": 1], now: now))
        XCTAssertNil(QrBox.check(["box": box, "since": now, "limit": 1, "most": 3 * 1024 * 1024], now: now))
        XCTAssertNil(QrBox.check(["box": box, "since": true, "limit": 1, "most": 1], now: now))
        XCTAssertNil(QrBox.check(["box": box, "since": now, "untils": Array(repeating: NSNull(), count: QrBox.relays.count + 1), "limit": 1, "most": 1], now: now))
    }

    func testTheReqAndWhatARelaySays() {
        let ask = QrBox.check(["box": box, "since": now - 100, "limit": 500, "most": 10], now: now)!
        XCTAssertEqual(QrBox.req(subscription: "s1", ask: ask, until: now),
                       "[\"REQ\",\"s1\",{\"kinds\":[1059],\"#p\":[\"\(box)\"],\"since\":\(now - 100),\"until\":\(now),\"limit\":500}]")
        XCTAssertFalse(QrBox.req(subscription: "s1", ask: ask, until: nil).contains("until"))
        XCTAssertEqual(QrBox.heard("[\"EOSE\",\"s1\"]", subscription: "s1"), .end)
        XCTAssertEqual(QrBox.heard("[\"CLOSED\",\"s1\",\"x\"]", subscription: "s1"), .end)
        XCTAssertEqual(QrBox.heard("[\"EOSE\",\"s2\"]", subscription: "s1"), .other, "another subscription's end is not this one's")
        XCTAssertEqual(QrBox.heard("[\"EVENT\",\"s1\",{\"kind\":1,\"id\":\"x\"}]", subscription: "s1"), .other, "only kind 1059")
        if case .event(let json) = QrBox.heard("[\"EVENT\",\"s1\",{\"kind\":1059,\"id\":\"x\"}]", subscription: "s1") {
            XCTAssertTrue(json.contains("1059"))
        } else { XCTFail("an event of the box") }
        XCTAssertEqual(QrBox.answer([(true, ["{\"a\":1}"], false), (false, [], false)]),
                       "{\"relays\":[{\"ok\":true,\"full\":false,\"events\":[{\"a\":1}]},{\"ok\":false,\"full\":false,\"events\":[]}]}")
        XCTAssertEqual(QrBox.relays, ["wss://relay.minibits.cash", "wss://nostr.bitcoiner.social", "wss://relay.primal.net", "wss://purplerelay.com"],
                       "the page's four, in order")
        XCTAssertFalse(QrBox.relays.contains { $0.contains("wirednet") }, "relay.nostr.wirednet.jp refuses a nonce tag")
        XCTAssertFalse(QrBox.relays.contains { $0.contains("nos.lol") }, "nos.lol: Tor's exits cannot reach its host")
        XCTAssertFalse(QrBox.relays.contains { $0.contains("damus") }, "relay.damus.io is not among them (SPEC.md 4.1)")
        // every relay of a box on one circuit, each read to its end or `patience`: the page waits for all of them
        XCTAssertLessThan(Double(QrBox.relays.count) * QrBox.patience, 130, "the page's wait for one box (130 s) covers every relay's")
    }

    func testAViewingKeyIsKeptReadAndWipedForOneCard() {
        let card = "02" + String(repeating: "11", count: 32)
        let V = String(repeating: "22", count: 32), v = String(repeating: "33", count: 32)
        XCTAssertEqual(try? CardViewKeys.check(["op": "keep", "key": card, "V": V, "v": v]).get(), .keep(card: card, V: V, v: v))
        XCTAssertEqual(try? CardViewKeys.check(["op": "read", "key": card]).get(), .read(card: card))
        XCTAssertEqual(try? CardViewKeys.check(["op": "wipe", "key": card]).get(), .wipe(card: card))
        XCTAssertNil(try? CardViewKeys.check(["op": "keep", "key": card, "V": V, "v": String(repeating: "0", count: 64)]).get(), "never a zero key")
        XCTAssertNil(try? CardViewKeys.check(["op": "keep", "key": card, "V": V]).get())
        XCTAssertNil(try? CardViewKeys.check(["op": "read", "key": "04" + String(repeating: "11", count: 32)]).get(), "a card's key is compressed")
        XCTAssertNil(try? CardViewKeys.check(["op": "list", "key": card]).get(), "no other op: nothing lists every card's key")
        let kept = CardViewKeys.encode(V: V, v: v)
        XCTAssertEqual(CardViewKeys.decode(kept)?.v, v)
        XCTAssertNil(CardViewKeys.decode("{\"V\":\"x\"}"))
        XCTAssertNotEqual(CardViewKeys.account(card), CardSecrets.account(card), "kept apart from the card's secret c")
    }
}
