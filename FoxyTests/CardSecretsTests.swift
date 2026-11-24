import XCTest
import Security
import LocalAuthentication
@testable import Foxy
#if canImport(FoxyCardTap)
@testable import FoxyCardTap
#endif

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
        /// When each item was made, as the keychain's own kSecAttrCreationDate; none for an item whose age is not known.
        var created: [String: Date] = [:]
        /// When each was last changed, as kSecAttrModificationDate; none for an item whose change is not known.
        var modified: [String: Date] = [:]
        var stuck = false
        /// Adds refused (a keychain full, say), reads and updates still answered.
        var refuseAdds = false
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
                    if self.stuck || self.refuseAdds { return errSecIO }
                    let k = account(q)
                    guard self.items[k] == nil, let d = (q as NSDictionary)[kSecValueData as String] as? Data else { return errSecDuplicateItem }
                    self.items[k] = d
                    return errSecSuccess
                },
                delete: { q in
                    // no account named: every item of the service (SeedStore.forgetInstallation)
                    if (q as NSDictionary)[kSecAttrAccount as String] == nil {
                        guard (q as NSDictionary)[kSecAttrService as String] as? String == SeedStore.service else { return errSecParam }
                        if self.items.isEmpty { return errSecItemNotFound }
                        self.items.removeAll()
                        return errSecSuccess
                    }
                    return self.items.removeValue(forKey: account(q)) == nil ? errSecItemNotFound : errSecSuccess
                },
                copy: { q, out in
                    if self.stuck { return errSecIO }
                    // no account named: the name of every item of the service (SeedStore.accountNames)
                    if (q as NSDictionary)[kSecAttrAccount as String] == nil {
                        guard (q as NSDictionary)[kSecAttrService as String] as? String == SeedStore.service else { return errSecParam }
                        if self.items.isEmpty { return errSecItemNotFound }
                        out?.pointee = self.items.keys.map { k -> [String: Any] in
                            var a: [String: Any] = [kSecAttrAccount as String: k]
                            if let d = self.created[k] { a[kSecAttrCreationDate as String] = d }
                            if let d = self.modified[k] { a[kSecAttrModificationDate as String] = d }
                            return a
                        } as CFArray
                        return errSecSuccess
                    }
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

    // ---- the rotating tag's check (CardSecrets.forTag, CardTag.route) ----

    /// A keychain for the tag's check that fails the test if the service is ever listed, if anything but one card's own item
    /// is asked for, if the seed's item is touched, or if a read may ask the person anything.
    private final class StrictKeychain {
        var items: [String: Data] = ["foxy.seed.v1": Data("words".utf8), "foxy.seed.protected.v1": Data("words".utf8)]
        var reads: [String] = []
        var broken: Set<String> = []
        func calls() -> SeedStore.Calls {
            SeedStore.Calls(
                update: { _, _ in XCTFail("the check writes nothing"); return errSecIO },
                add: { _ in XCTFail("the check writes nothing"); return errSecIO },
                delete: { _ in XCTFail("the check deletes nothing"); return errSecIO },
                copy: { q, out in
                    let d = q as NSDictionary
                    let limit = d[kSecMatchLimit as String] as? String
                    guard limit == (kSecMatchLimitOne as String) else { XCTFail("the service was listed"); return errSecIO }
                    guard let k = d[kSecAttrAccount as String] as? String, k.hasPrefix(CardSecrets.prefix) else {
                        XCTFail("an item that is not a card's was asked for: " + String(describing: d[kSecAttrAccount as String]))
                        return errSecIO
                    }
                    guard (d[kSecAttrService as String] as? String) == "io.getfoxi.foxy" else { XCTFail("another service"); return errSecIO }
                    guard let ctx = d[kSecUseAuthenticationContext as String] as? LAContext, ctx.interactionNotAllowed else {
                        XCTFail("a read that may ask the person"); return errSecIO
                    }
                    self.reads.append(String(k.dropFirst(CardSecrets.prefix.count)))
                    if self.broken.contains(k) { return errSecIO }
                    guard let v = self.items[k] else { return errSecItemNotFound }
                    out?.pointee = v as CFData
                    return errSecSuccess
                })
        }
    }

    private func key(_ i: Int, _ first: String = "02") -> String { first + String(format: "%064x", i + 1) }
    private func cHex(_ i: Int) -> String { String(format: "%064x", 0x5000 + i) }
    private func bytes(_ hex: String) -> [UInt8] {
        var out: [UInt8] = []
        var i = hex.startIndex
        while i < hex.endIndex { let j = hex.index(i, offsetBy: 2); out.append(UInt8(hex[i..<j], radix: 16)!); i = j }
        return out
    }
    private func keepFor(_ keychain: StrictKeychain, _ card: String, _ cs: [String]) {
        keychain.items[CardSecrets.prefix + card] = Data(CardSecrets.encode(cs.map { .init(c: $0, refundKey: "") }).utf8)
    }
    /// The route the app finds for a tag made with `c`, the page listing `listed` as this phone's cards (as the controller wires it).
    private func route(_ c: String, listed: [String]) -> CardTag.Route {
        let fragment = CardTag.fragment(c: bytes(c), random: Array(repeating: 0x11, count: 16))
        return CardTag.route(URL(string: "https://getfoxy.io/card#" + fragment), mine: {
            let found = CardSecrets.forTag(cards: listed, most: CardTag.mostCards)
            return CardTag.Mine(owned: found.owned.map { CardTag.Owned(card: $0.card, c: $0.c) }, unsure: found.unsure)
        })
    }

    /// Each listed card's newest c, read by its own name, in the order listed; never a list of the service, never the seed.
    func testTheTagsCheckReadsEachListedCardByName() {
        let saved = SeedStore.calls
        defer { SeedStore.calls = saved }
        let k = StrictKeychain()
        SeedStore.calls = k.calls()
        let other = "03" + String(repeating: "ef", count: 32)
        keepFor(k, card, [c1, c2])
        keepFor(k, other, [c1])
        let found = CardSecrets.forTag(cards: [other, card, "nope", other], most: 32)
        XCTAssertEqual(found.owned.map { $0.card }, [other, card], "in the order listed, a key that is not one passed over, none twice")
        XCTAssertEqual(found.owned.last.map { $0.c }, bytes(c2), "the newest c")
        XCTAssertFalse(found.unsure)
        XCTAssertEqual(k.reads, [other, card], "one read a card, by name")
    }

    /// The owner's card, reset many times or one of many cards set up and handed on: the keychain keeps every old key's list
    /// (take-backs need them), 33 or 100 of them, and the owner's card is still found, since only the cards listed now are tried.
    func testOldListsNeverHideTheOwnersCard() {
        let saved = SeedStore.calls
        defer { SeedStore.calls = saved }
        for kept in [33, 100] {
            let k = StrictKeychain()
            SeedStore.calls = k.calls()
            for i in 0..<kept { keepFor(k, key(i), [cHex(i)]) }   // old keys, all sorting before the owner's
            let owners = "03" + String(repeating: "ff", count: 32)
            keepFor(k, owners, [String(repeating: "5c", count: 32)])
            XCTAssertEqual(route(String(repeating: "5c", count: 32), listed: [owners]), .mine(owners), "\(kept) old lists")
            XCTAssertEqual(k.reads, [owners], "only the listed card is read")
            // somebody else's card, every card of this phone's tried: SET AMOUNT
            XCTAssertEqual(route(String(repeating: "77", count: 32), listed: [owners]), .other)
        }
    }

    /// Newest seen first, and capped: of 100 cards listed, the first 32 are read and no more; the owner's card first in the list
    /// is found; one past the cap is not tried, and the address is then the plain one, never SET AMOUNT.
    func testNewestFirstAndCapped() {
        let saved = SeedStore.calls
        defer { SeedStore.calls = saved }
        let k = StrictKeychain()
        SeedStore.calls = k.calls()
        let listed = (0..<100).map { key($0, $0 % 2 == 0 ? "02" : "03") }
        for (i, card) in listed.enumerated() { keepFor(k, card, [cHex(i)]) }
        XCTAssertEqual(route(cHex(0), listed: listed), .mine(listed[0]))
        XCTAssertEqual(k.reads.count, CardTag.mostCards, "the work is bounded before any of it is done")
        XCTAssertEqual(route(cHex(31), listed: listed), .mine(listed[31]))
        XCTAssertEqual(route(cHex(32), listed: listed), .plain, "past the cap: not tried, so not taken for somebody else's")
        XCTAssertEqual(route(cHex(32), listed: Array(listed[32...]) + Array(listed[..<32])), .mine(listed[32]), "seen last, tried first")
    }

    /// A phone restored from its words keeps no c until it reads its card again: its own card's tag is the plain address (today's
    /// tap, which reads the card), never SET AMOUNT; and a list that does not read is the same.
    func testNoKeptSecretIsThePlainAddress() {
        let saved = SeedStore.calls
        defer { SeedStore.calls = saved }
        let k = StrictKeychain()
        SeedStore.calls = k.calls()
        let restored = String(repeating: "5c", count: 32)
        XCTAssertEqual(route(restored, listed: [card]), .plain, "no c kept for the card")
        XCTAssertTrue(CardSecrets.forTag(cards: [card], most: 32).unsure)
        XCTAssertEqual(route(restored, listed: []), .other, "a phone with no cards: somebody else's")
        k.items[CardSecrets.prefix + card] = Data("not a list".utf8)
        XCTAssertEqual(route(restored, listed: [card]), .plain, "a list that does not read")
        keepFor(k, card, [c1])
        k.broken = [CardSecrets.prefix + card]
        XCTAssertEqual(route(restored, listed: [card]), .plain, "a keychain that does not answer")
        k.broken = []
        XCTAssertEqual(route(restored, listed: [card]), .other)
    }

    /// CRD-H4: a list kept in one item reads as nil, never [], when the keychain does not answer, so the card stores that
    /// change it (CardMoves, CardLifts, CardPegs, CardsSetUp) refuse rather than save over every other card's record.
    func testAListTheKeychainWillNotGiveIsNotTakenAsEmpty() {
        withKeychain { keychain in
            let key = "foxy.tests.list"
            XCTAssertEqual(SeedStore.readList(key: key, of: String.self), [], "no item: an empty list")
            XCTAssertTrue(SeedStore.save(#"["a","b"]"#, key: key))
            XCTAssertEqual(SeedStore.readList(key: key, of: String.self), ["a", "b"])
            keychain.stuck = true
            XCTAssertNil(SeedStore.readList(key: key, of: String.self), "a keychain that will not answer: not known")
            keychain.stuck = false
            /* an item this build cannot read as such a list (a downgrade after a change of shape, a damaged item) is kept aside, whole,
             * under `<key>.broken`, and the list starts afresh: read as [] in place, a guarded write saved one entry over every other
             * card's (external audit 2026-11-23); read as nil for good, no card could be set up on the phone again (review of the audit
             * fixes, 4) */
            XCTAssertTrue(SeedStore.save("not a list", key: key))
            XCTAssertEqual(SeedStore.readList(key: key, of: String.self), [], "an item that is no such list: set aside, the list starts afresh")
            XCTAssertNil(keychain.items[key], "the unreadable item is no longer under its own name")
            XCTAssertEqual(keychain.items[key + ".broken"].flatMap { String(data: $0, encoding: .utf8) }, "not a list", "it is kept, whole, beside it")
            XCTAssertTrue(SeedStore.save(#"["c"]"#, key: key))
            XCTAssertEqual(SeedStore.readList(key: key, of: String.self), ["c"], "and a write to the list works again")
            // a second unreadable item does not write over the first one kept aside
            XCTAssertTrue(SeedStore.save(#"[1,2]"#, key: key))
            XCTAssertEqual(SeedStore.readList(key: key, of: String.self), [], "a list of another shape: set aside too")
            XCTAssertEqual(keychain.items[key + ".broken"].flatMap { String(data: $0, encoding: .utf8) }, "not a list", "the first copy kept aside stays")
            // one that cannot be set aside (the keychain will not write) stays where it is, and is not known
            XCTAssertTrue(SeedStore.save("still not a list", key: key))
            keychain.items.removeValue(forKey: key + ".broken")
            keychain.refuseAdds = true
            XCTAssertNil(SeedStore.readList(key: key, of: String.self), "not set aside: not known, never none")
            XCTAssertNotNil(keychain.items[key], "and the item is left as it was")
            keychain.refuseAdds = false
        }
    }

    /// P2-M5, STR-M7, POS-M6: a new installation removes everything a deleted one left in the keychain: the items it names,
    /// and with them a till's Nostr keys and the store's seed note, which no list named. A card's secret stays (the keeper,
    /// 2026-11-23): pieces locked under a secret from before a reset are still taken back with it.
    func testANewInstallationRemovesEveryItemALastOneLeftButACardsSecret() {
        withKeychain { keychain in
            for k in ["foxy.seed.v1", "foxy.card.pegs", "foxy.store.seedtag", "till.nostr.abc", CardSecrets.account(card)] {
                keychain.items[k] = Data("x".utf8)
            }
            let gone = SeedStore.forgetInstallation(named: ["foxy.seed.v1", "foxy.seed.v2", "foxy.card.pegs", CardSecrets.account(card)])
            XCTAssertEqual(gone.named, ["foxy.seed.v1", "foxy.card.pegs"], "the named items there, deleted one by one; never a card's secret")
            XCTAssertTrue(gone.swept)
            XCTAssertEqual(keychain.items.keys.sorted(), [CardSecrets.account(card)], "every other item goes, the card's secret stays")
            XCTAssertTrue(SeedStore.forgetInstallation(named: []).swept, "a card's secret alone left is no failure")
            XCTAssertEqual(keychain.items.keys.sorted(), [CardSecrets.account(card)])
            keychain.items.removeAll()
            XCTAssertTrue(SeedStore.forgetInstallation(named: []).swept, "nothing left is no failure")
            // a keychain that will not list its names: nothing more is deleted, and the sweep says so
            keychain.items["till.nostr.abc"] = Data("x".utf8)
            keychain.stuck = true
            XCTAssertFalse(SeedStore.forgetInstallation(named: []).swept)
            keychain.stuck = false
            XCTAssertNotNil(keychain.items["till.nostr.abc"])
        }
    }

    /// L7 (review of lows-a): a new installation's sweep the keychain would not list is owed, and noted beside the marker;
    /// a later launch tries it again for what was made before the installation first ran, never what it made since.
    func testASweepTheKeychainWouldNotListIsTriedAgainForOldItemsOnly() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("sweep-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        try withKeychain { keychain in
            let firstRan = Date(timeIntervalSince1970: 1_800_000_000)
            keychain.items["till.nostr.old"] = Data("x".utf8); keychain.created["till.nostr.old"] = firstRan.addingTimeInterval(-86_400); keychain.modified["till.nostr.old"] = firstRan.addingTimeInterval(-86_400)
            keychain.items[CardSecrets.account(card)] = Data("x".utf8); keychain.created[CardSecrets.account(card)] = firstRan.addingTimeInterval(-86_400)
            XCTAssertNil(SeedStore.retrySweepIfPending(in: folder), "no note: nothing owed")
            keychain.stuck = true
            XCTAssertFalse(SeedStore.forgetInstallation(named: []).swept)
            keychain.stuck = false
            SeedStore.noteSweepPending(in: folder, since: firstRan)
            // this installation's own items, made since it first ran, and one whose age is not known
            keychain.items["foxy.seed.v2"] = Data("new".utf8); keychain.created["foxy.seed.v2"] = firstRan.addingTimeInterval(60)
            keychain.items["till.nostr.unknown"] = Data("x".utf8)
            keychain.stuck = true
            XCTAssertEqual(SeedStore.retrySweepIfPending(in: folder), false, "still not listed: still owed")
            XCTAssertTrue(FileManager.default.fileExists(atPath: folder.appendingPathComponent(SeedStore.sweepPendingName).path))
            keychain.stuck = false
            XCTAssertEqual(SeedStore.retrySweepIfPending(in: folder), true)
            XCTAssertEqual(keychain.items.keys.sorted(), [CardSecrets.account(card), "foxy.seed.v2", "till.nostr.unknown"].sorted(),
                           "only the old installation's leftover goes; a card's secret, the new seed and an item of no known age stay")
            XCTAssertFalse(FileManager.default.fileExists(atPath: folder.appendingPathComponent(SeedStore.sweepPendingName).path), "the note goes")
            XCTAssertNil(SeedStore.retrySweepIfPending(in: folder))
        }
        let host = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/FoxyWebView.swift"), encoding: .utf8)
        XCTAssertTrue(host.contains("if !gone.swept { SeedStore.noteSweepPending(in: support, since: firstRan) }"), "the first launch notes a sweep owed")
        XCTAssertTrue(host.contains("if check == .marked { SeedStore.retrySweepIfPending(in: support) }"), "a later launch tries it again")
    }

    /// External audit 2026-11-23, B3-H1: a sweep tried again at a later launch never deletes a seed item or the held mark,
    /// whatever their age (an old seed that survived the first launch may be the wallet's seed now), and an old item changed
    /// since the installation first ran (a seed or a list updated in place keeps its creation date) is this installation's.
    func testASweepTriedAgainNeverTakesASeedOrAnItemChangedSince() {
        withKeychain { keychain in
            let firstRan = Date(timeIntervalSince1970: 1_800_000_000)
            let old = firstRan.addingTimeInterval(-86_400), since = firstRan.addingTimeInterval(60)
            for k in [SeedStore.mnemonicKey, SeedStore.protectedKey, SeedStore.heldKey, "till.nostr.old", "foxy.card.pegs", "till.nostr.same"] {
                keychain.items[k] = Data("x".utf8); keychain.created[k] = old; keychain.modified[k] = old
            }
            keychain.modified[SeedStore.mnemonicKey] = since   // words restored over it, in place
            keychain.modified["foxy.card.pegs"] = since        // a list this installation saved over
            keychain.modified["till.nostr.same"] = nil         // a change of no known date
            XCTAssertTrue(SeedStore.forgetInstallation(named: [], createdBefore: firstRan).swept)
            XCTAssertEqual(keychain.items.keys.sorted(),
                           [SeedStore.mnemonicKey, SeedStore.protectedKey, SeedStore.heldKey, "foxy.card.pegs", "till.nostr.same"].sorted(),
                           "only the old leftover that nobody changed since goes")
            // the first launch's sweep (no date) still takes every item but a card's secret, seeds included
            XCTAssertTrue(SeedStore.forgetInstallation(named: []).swept)
            XCTAssertTrue(keychain.items.isEmpty)
        }
    }
}
