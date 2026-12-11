import XCTest
@testable import Foxy
#if canImport(FoxyNostr)
@testable import FoxyNostr
#endif
#if canImport(FoxyNotify)
@testable import FoxyNotify
#endif

/// SOMETHING NEW's look at the Ecash ID's inbox with no seed (Foxy/Keychain/CashuIDPeek.swift, review M1): it resends only the
/// REQs the inbox itself sends, fillers and all. The next day's REQs, made at a full listen with the seed in hand
/// (`NostrInbox.stableREQs`), are the very REQs a real inbox (`NostrInbox.init(asks:…)`, as FoxyBridge+CashuID.swift makes it)
/// sends that day for the IDs and days the page really asks then: those come from the page's own code (`cidIdsNext`,
/// `cidIdsOldest`), written to tests/fixtures/something-new-next.json by tests/something-new.js and held to that code there.
/// Runs in FoxyTests and in tools/nativetests.
final class CashuIDPeekTests: XCTestCase {
    let phone = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
    let today = 20_432
    let salt = [UInt8](repeating: 7, count: 32)

    /// The page's listen today and its `next`, by day offset from today (the fixture the page's code wrote).
    private func fixture() throws -> (ids: [CashuID.ListenID], next: [CashuID.ListenID]) {
        let url = repoRoot().appendingPathComponent("tests/fixtures/something-new-next.json")
        let obj = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: [[Int]]])
        let read = { (l: [[Int]]?, day: Int) in (l ?? []).map { CashuID.ListenID(index: UInt32($0[0]), oldest: day + $0[1]) } }
        return (read(obj["ids"], today), read(obj["next"], today))
    }

    /// The IDs' delivery secrets, by index, from the test words.
    private func secrets(_ indexes: [UInt32]) throws -> [UInt32: [UInt8]] {
        let seed = try NUT13.seed(mnemonic: phone)
        var out: [UInt32: [UInt8]] = [:]
        for i in indexes { out[i] = try CashuID.secret(seed: seed, path: CashuID.deliveryPath(i)) }
        return out
    }

    /// A listen's REQ secrets in the plan's order, as FoxyBridge+CashuID.swift `cashuIdWanted` makes them.
    private func wanted(_ plan: [CashuID.ListenAsk], _ qs: [UInt32: [UInt8]]) throws -> [NostrInbox.Wanted] {
        try plan.map { ask in
            var w = NostrInbox.Wanted(secrets: [], since: ask.since)
            for pair in ask.pairs {
                let made = try CashuID.dropSecrets(base: qs[pair.index]!, days: [UInt32(pair.day)])
                w.secrets += made
                w.whose += Array(repeating: Int(pair.index), count: made.count)
            }
            return w
        }
    }

    /// A real inbox for `plan` (stable fillers, the ID inbox's salt, every REQ built): its REQs of today's group, as sent.
    private func inboxToday(_ plan: [CashuID.ListenAsk], _ qs: [UInt32: [UInt8]]) throws -> [CashuIDPeek.Ask] {
        let inbox = try XCTUnwrap(NostrInbox(asks: try wanted(plan, qs), label: "test", stablePads: true, padSalt: salt,
                                             mostOpen: Int.max, onPayment: { _ in }))
        return plan.indices.filter { plan[$0].group == 0 }.map { CashuIDPeek.Ask(keys: inbox.asks[$0].pubkeys, since: inbox.asks[$0].since) }
    }

    /// What the phone keeps at today's listen for tomorrow (FoxyBridge+CashuID.swift `cashuIdLookREQs`), read back as the look reads it.
    private func keptTomorrow(_ plan: [CashuID.ListenAsk], _ qs: [UInt32: [UInt8]]) throws -> [CashuIDPeek.Ask] {
        let made = try XCTUnwrap(NostrInbox.stableREQs(try wanted(plan, qs), salt: salt, places: plan.indices.filter { plan[$0].group == 0 }))
        return try made.map { try XCTUnwrap(CashuIDPeek.ask(since: $0.since, keys: $0.keys.map { CashuIDPeek.hex($0) })) }
    }

    func testTheNextDaysREQsAreTheInboxsOwnFillersAndAll() throws {
        let fx = try fixture()
        XCTAssertFalse(fx.next.isEmpty)
        XCTAssertTrue(fx.next.allSatisfy { $0.oldest == today + 1 }, "the page asks each ID heard today from the next day on")
        let qs = try secrets(Array(Set((fx.ids + fx.next).map(\.index))))
        let plan = CashuID.listenAsks(ids: fx.next, today: today + 1)
        let kept = try keptTomorrow(plan, qs)
        let sent = try inboxToday(plan, qs)
        XCTAssertFalse(kept.isEmpty)
        XCTAssertEqual(kept, sent, "the next day's REQs kept today are the very REQs the inbox sends that day: keys, order, since")
        XCTAssertTrue(kept.allSatisfy { $0.keys.count == NostrInbox.askKeys })
        // three IDs of one day each: one REQ of 48 real keys
        XCTAssertEqual(kept.count, 1)
    }

    func testOneIDHeardTodayHasFillersAndTheyAreTheInboxs() throws {
        // one ID, heard today: tomorrow's REQ is 16 real keys and 32 stable fillers only the seed can make
        let qs = try secrets([0])
        let plan = CashuID.listenAsks(ids: [CashuID.ListenID(index: 0, oldest: today + 1)], today: today + 1)
        let kept = try keptTomorrow(plan, qs)
        XCTAssertEqual(kept, try inboxToday(plan, qs))
        let nostr = try NUT13.withContext { ctx in try NUT13.xOnlyKey(qs[0]!, ctx) }
        let real = Set(try (0..<UInt8(CashuID.dropSlots)).map { try CashuID.dropKey(nostr: nostr, day: UInt32(today + 1), slot: $0) })
        XCTAssertEqual(kept.count, 1)
        XCTAssertEqual(kept[0].keys.filter { real.contains($0) }.count, 16)
        XCTAssertEqual(kept[0].keys.count, 48)
        // the review's case: the old look's 3-day REQ of the same ID shared only its real keys with the inbox's, showing the fillers
        let threeDays = CashuID.listenAsks(ids: [CashuID.ListenID(index: 0, oldest: today - 1)], today: today + 1)
        XCTAssertNotEqual(try inboxToday(threeDays, qs), kept, "a REQ the inbox does not send that day is never what the look sends")
    }

    func testTodaysAreWhatTheListenSentFillerREQsIncluded() throws {
        // today's: the inbox's own asks of today's group, taken from it after the listen; resent the same day only
        let fx = try fixture()
        let qs = try secrets(Array(Set(fx.ids.map(\.index))))
        let plan = CashuID.listenAsks(ids: fx.ids, today: today)
        let sent = try inboxToday(plan, qs)
        // seven (ID, day) pairs: three real REQs and one all filler, to four, every one resent as sent
        XCTAssertEqual(sent.count, 4)
        let look = SomethingNewRules.Look(day: today,
                                          today: sent.map { SomethingNewRules.Req(since: $0.since, keys: $0.keys.map { CashuIDPeek.hex($0) }) },
                                          tomorrow: [])
        let back = SomethingNewRules.lookReqs(look, day: today).compactMap { CashuIDPeek.ask(since: $0.since, keys: $0.keys) }
        XCTAssertEqual(back, sent)
        XCTAssertTrue(SomethingNewRules.lookReqs(look, day: today + 1).isEmpty)
        XCTAssertTrue(SomethingNewRules.lookReqs(look, day: today - 1).isEmpty)
    }

    func testAKeptREQReadBackIsExactlyOne() {
        let key = String(repeating: "ab", count: 32)
        XCTAssertNotNil(CashuIDPeek.ask(since: 100, keys: Array(repeating: key, count: 48)))
        XCTAssertNil(CashuIDPeek.ask(since: 100, keys: Array(repeating: key, count: 47)), "not 48 keys: not a REQ the inbox sends")
        XCTAssertNil(CashuIDPeek.ask(since: 100, keys: Array(repeating: "zz" + key.dropFirst(2), count: 48)))
        XCTAssertNil(CashuIDPeek.ask(since: -1, keys: Array(repeating: key, count: 48)))
    }
}
