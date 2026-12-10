import XCTest
@testable import Foxy
#if canImport(FoxyNostr)
@testable import FoxyNostr
#endif

/// SOMETHING NEW's look at the Ecash ID's inbox with no seed (Foxy/Keychain/CashuIDPeek.swift): each REQ it sends is the very
/// REQ the inbox sends that day for the same IDs (its keys, their order, its `since`), worked out from the public delivery keys
/// alone; and it sends no REQ that would need fillers. Runs in FoxyTests and in tools/nativetests.
final class CashuIDPeekTests: XCTestCase {
    let phone = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"

    /// The inbox's own REQs for `count` IDs on `today` (FoxyBridge+CashuID.swift's way: the plan, the day secrets, stable fillers).
    private func inboxAsks(count: Int, today: Int) throws -> (asks: [[[UInt8]]], since: [Int], ids: [CashuIDPeek.ID]) {
        let seed = try NUT13.seed(mnemonic: phone)
        var qs: [UInt32: [UInt8]] = [:]
        var ids: [CashuIDPeek.ID] = []
        for i in 0..<UInt32(count) {
            let q = try CashuID.secret(seed: seed, path: CashuID.deliveryPath(i))
            qs[i] = q
            ids.append(CashuIDPeek.ID(index: i, nostr: try NUT13.withContext { ctx in try NUT13.xOnlyKey(q, ctx) }))
        }
        let plan = CashuID.listenAsks(ids: ids.map { CashuID.ListenID(index: $0.index, oldest: today - 2) }, today: today)
        let wanted = try plan.map { ask -> NostrInbox.Wanted in
            var w = NostrInbox.Wanted(secrets: [], since: ask.since)
            for pair in ask.pairs { w.secrets += try CashuID.dropSecrets(base: qs[pair.index]!, days: [UInt32(pair.day)]) }
            return w
        }
        let salt = [UInt8](repeating: 7, count: 32)
        let inbox = try XCTUnwrap(NostrInbox(asks: wanted, label: "test", stablePads: true, padSalt: salt, mostOpen: Int.max, onPayment: { _ in }))
        let todays = plan.indices.filter { plan[$0].group == 0 && plan[$0].pairs.count == CashuID.pairsPerAsk }
        return (todays.map { inbox.asks[$0].pubkeys }, todays.map { plan[$0].since }, ids)
    }

    func testOneIDIsTheInboxsOwnREQ() throws {
        let today = 20_432
        let got = try inboxAsks(count: 1, today: today)
        let peek = CashuIDPeek.asks(ids: got.ids, today: today)
        XCTAssertEqual(peek.count, 1)
        XCTAssertEqual(peek.map(\.keys), got.asks, "the same 48 keys in the same order: the relay sees the inbox's REQ again")
        XCTAssertEqual(peek.map(\.since), got.since)
        XCTAssertEqual(peek[0].keys.count, 48)
    }

    func testTwoIDsAndTheNextDay() throws {
        for today in [20_432, 20_433] {
            let got = try inboxAsks(count: 2, today: today)
            XCTAssertEqual(CashuIDPeek.asks(ids: got.ids, today: today).map(\.keys), got.asks, "day \(today)")
        }
    }

    func testNoREQThatNeedsFillers() throws {
        // three IDs: four REQs in today's group, one all filler; the look sends the three full ones only
        let got = try inboxAsks(count: 3, today: 20_432)
        let peek = CashuIDPeek.asks(ids: got.ids, today: 20_432)
        XCTAssertEqual(peek.count, 3)
        XCTAssertEqual(peek.map(\.keys), got.asks)
        XCTAssertTrue(CashuIDPeek.asks(ids: [], today: 20_432).isEmpty)
        XCTAssertTrue(CashuIDPeek.asks(ids: [CashuIDPeek.ID(index: 0, nostr: [UInt8](repeating: 0, count: 32))], today: 20_432).isEmpty, "not a key: nothing")
    }
}
