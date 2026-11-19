import XCTest
import Security
@testable import Foxy

/// A Cashu Card's secret c, kept in the keychain for each card whose refund key is this phone's (CardSecrets.swift): the checks
/// on what the page sends, the list kept newest last with nothing kept twice and nothing dropped, and what a keychain that does not
/// answer is told. Run on a keychain of the test's own (SeedStore.calls), never the phone's or a Mac's.
final class CardSecretsTests: XCTestCase {
    private let card = "02" + String(repeating: "ab", count: 32)
    private let refund = "03" + String(repeating: "cd", count: 32)
    private let c1 = String(repeating: "11", count: 32)
    private let c2 = String(repeating: "22", count: 32)

    private final class Keychain {
        var items: [String: Data] = [:]
        var stuck = false
        func calls() -> SeedStore.Calls {
            func account(_ q: CFDictionary) -> String { ((q as NSDictionary)[kSecAttrAccount as String] as? String) ?? "" }
            return SeedStore.Calls(
                update: { q, change in
                    if self.stuck { return errSecIO }
                    let k = account(q)
                    guard self.items[k] != nil, let d = (change as NSDictionary)[kSecValueData as String] as? Data else { return errSecItemNotFound }
                    self.items[k] = d
                    return errSecSuccess
                },
                add: { q in
                    if self.stuck { return errSecIO }
                    let k = account(q)
                    guard self.items[k] == nil, let d = (q as NSDictionary)[kSecValueData as String] as? Data else { return errSecDuplicateItem }
                    self.items[k] = d
                    return errSecSuccess
                },
                delete: { q in self.items.removeValue(forKey: account(q)) == nil ? errSecItemNotFound : errSecSuccess },
                copy: { q, out in
                    if self.stuck { return errSecIO }
                    guard let d = self.items[account(q)] else { return errSecItemNotFound }
                    out?.pointee = d as CFData
                    return errSecSuccess
                })
        }
    }

    private func withKeychain(_ body: (Keychain) throws -> Void) rethrows {
        let saved = SeedStore.calls
        let keychain = Keychain()
        SeedStore.calls = keychain.calls()
        defer { SeedStore.calls = saved }
        try body(keychain)
    }

    private func secrets(_ text: String?) -> [[String: String]] {
        guard let text, let data = text.data(using: .utf8),
              let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [] }
        return (o["secrets"] as? [[String: String]]) ?? []
    }

    func testWhatThePageSendsIsCheckedFirst() {
        let good: [String: Any] = ["key": card, "refundKey": refund, "c": c1]
        XCTAssertEqual(CardSecrets.keepCheck(good), .success(.init(card: card, entry: .init(c: c1, refundKey: refund))))
        XCTAssertEqual(CardSecrets.keepCheck(["key": card, "refundKey": "", "c": c1]), .success(.init(card: card, entry: .init(c: c1, refundKey: ""))), "a card with no refund key")
        for bad: [String: Any] in [
            ["key": "04" + String(repeating: "ab", count: 32), "refundKey": refund, "c": c1],   // not a compressed key
            ["key": card.uppercased(), "refundKey": refund, "c": c1],                           // capitals
            ["key": card, "refundKey": refund, "c": String(repeating: "0", count: 64)],         // c of zeros
            ["key": card, "refundKey": refund, "c": String(repeating: "1", count: 62)],         // c short
            ["key": card, "refundKey": "05" + String(repeating: "cd", count: 32), "c": c1],     // a refund key that is no key
            ["key": card, "c": c1],                                                              // none said
            ["key": card, "refundKey": refund, "c": 7],
        ] {
            XCTAssertEqual(CardSecrets.keepCheck(bad), .failure(.init("bad request")), "\(bad)")
        }
        XCTAssertEqual(CardSecrets.readCheck(["key": card]), .success(card))
        XCTAssertEqual(CardSecrets.readCheck(["key": "nope"]), .failure(.init("bad request")))
    }

    func testKeptNewestLastNeverTwiceNeverDropped() {
        withKeychain { keychain in
            XCTAssertEqual(secrets(CardSecrets.readReply(["key": card]).text).count, 0, "none for a card before one is kept")
            XCTAssertEqual(CardSecrets.keepReply(["key": card, "refundKey": refund, "c": c1]).text, "{\"kept\":true}")
            XCTAssertEqual(CardSecrets.keepReply(["key": card, "refundKey": refund, "c": c2]).text, "{\"kept\":true}")
            XCTAssertEqual(secrets(CardSecrets.readReply(["key": card]).text).map { $0["c"] ?? "" }, [c1, c2], "a new secret beside the old, newest last")
            // the same secret again is not kept twice: it becomes the newest
            XCTAssertEqual(CardSecrets.keepReply(["key": card, "refundKey": refund, "c": c1]).text, "{\"kept\":true}")
            XCTAssertEqual(secrets(CardSecrets.readReply(["key": card]).text).map { $0["c"] ?? "" }, [c2, c1])
            XCTAssertEqual(secrets(CardSecrets.readReply(["key": card]).text).first?["refundKey"], refund, "with its refund key")
            XCTAssertEqual(keychain.items.keys.sorted(), [CardSecrets.prefix + card], "one keychain item for the card, under its key")
            // another card's are its own
            let other = "03" + String(repeating: "ef", count: 32)
            XCTAssertEqual(secrets(CardSecrets.readReply(["key": other]).text).count, 0)
        }
    }

    func testAtMostSixtyFourForOneCard() {
        withKeychain { _ in
            for i in 1...CardSecrets.most {
                let c = String(format: "%064x", i)
                XCTAssertEqual(CardSecrets.keepReply(["key": card, "refundKey": refund, "c": c]).text, "{\"kept\":true}")
            }
            let more = CardSecrets.keepReply(["key": card, "refundKey": refund, "c": String(format: "%064x", 999)])
            XCTAssertNil(more.text)
            XCTAssertEqual(more.error, "too many secrets kept for that card")
            XCTAssertEqual(secrets(CardSecrets.readReply(["key": card]).text).count, CardSecrets.most, "and none of those kept is let go for it")
        }
    }

    func testAKeychainThatDoesNotAnswerIsSaidSo() {
        withKeychain { keychain in
            keychain.stuck = true
            XCTAssertEqual(CardSecrets.keepReply(["key": card, "refundKey": refund, "c": c1]).error, "the keychain did not answer")
            XCTAssertEqual(CardSecrets.readReply(["key": card]).error, "the keychain did not answer")
            keychain.stuck = false
            keychain.items[CardSecrets.prefix + card] = Data("not a list".utf8)
            XCTAssertEqual(CardSecrets.readReply(["key": card]).error, "the card's secrets could not be read", "never read as none")
            XCTAssertEqual(CardSecrets.keepReply(["key": card, "refundKey": refund, "c": c1]).error, "the card's secrets could not be read",
                           "and never written over: what was there may be a secret a take-back needs")
        }
    }

    /// The rotating tag's check reads each card's newest c from the items already kept, at most `most` cards, and passes over
    /// every other item (the seed's among them) and every list that will not read; a keychain that does not answer is no cards.
    func testTheTagsCheckReadsEachCardsNewestC() {
        let saved = SeedStore.calls
        defer { SeedStore.calls = saved }
        let other = "03" + String(repeating: "ef", count: 32)
        let third = "02" + String(repeating: "01", count: 32)
        var items: [String: Data] = [
            CardSecrets.prefix + card: Data(CardSecrets.encode([.init(c: c1, refundKey: refund), .init(c: c2, refundKey: refund)]).utf8),
            CardSecrets.prefix + other: Data(CardSecrets.encode([.init(c: c1, refundKey: "")]).utf8),
            CardSecrets.prefix + third: Data("not a list".utf8),
            CardSecrets.prefix + "nope": Data(CardSecrets.encode([.init(c: c1, refundKey: "")]).utf8),
            "foxy.seed.v1": Data("words".utf8),
        ]
        var stuck = false
        var asked: [String] = []
        SeedStore.calls = SeedStore.Calls(
            update: { _, _ in errSecIO }, add: { _ in errSecIO }, delete: { _ in errSecIO },
            copy: { q, out in
                if stuck { return errSecIO }
                let d = q as NSDictionary
                if (d[kSecMatchLimit as String] as? String) == (kSecMatchLimitAll as String) {
                    out?.pointee = items.keys.map { [kSecAttrAccount as String: $0] } as CFArray
                    return errSecSuccess
                }
                let k = (d[kSecAttrAccount as String] as? String) ?? ""
                asked.append(k)
                guard let v = items[k] else { return errSecItemNotFound }
                out?.pointee = v as CFData
                return errSecSuccess
            })
        let hex = { (b: [UInt8]) in b.map { String(format: "%02x", $0) }.joined() }
        let found = CardSecrets.ownedForTag(most: 32)
        XCTAssertEqual(found.map { $0.card }, [card, third, other].sorted().filter { $0 != third }, "the two that read, by key")
        XCTAssertEqual(found.first { $0.card == card }.map { hex($0.c) }, c2, "the newest c")
        XCTAssertEqual(found.first { $0.card == other }.map { hex($0.c) }, c1)
        XCTAssertFalse(asked.contains("foxy.seed.v1"), "the seed is never read")
        XCTAssertEqual(CardSecrets.ownedForTag(most: 2).count, 1, "at most `most` cards tried, by key: the unreadable one and one other")
        items[CardSecrets.prefix + card] = nil
        stuck = true
        XCTAssertEqual(CardSecrets.ownedForTag(most: 32).count, 0)
    }
}
