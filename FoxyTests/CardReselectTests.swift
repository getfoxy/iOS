import XCTest
@testable import Foxy

/// NFC-H1: a card chosen again (a second SELECT in one tap) has dropped its owner's grant and answers its limit on one
/// payment as 0 to anyone without it. What this phone keeps of the card must drop the grant too, or the masked 0 is read
/// as the card's own figure and a SET_LIMIT with that limit off signs with nobody asked.
final class CardReselectTests: XCTestCase {
    private func be(_ n: UInt32) -> [UInt8] { [UInt8(n >> 24), UInt8(n >> 16 & 255), UInt8(n >> 8 & 255), UInt8(n & 255)] }

    /// A quick card's GET_INFO (P1 = 1, 42 bytes): owned, day 100,000, one payment `tap`, no-PIN 2,000.
    private func info(tap: UInt32) -> [UInt8] {
        var a = [UInt8](repeating: 0, count: 42)
        a[6] = 16; a[16] = 1
        a.replaceSubrange(12..<16, with: be(100_000))
        a.replaceSubrange(30..<34, with: be(tap))
        a.replaceSubrange(34..<38, with: be(2_000))
        return a
    }

    private let key: [UInt8] = [0x02] + [UInt8](repeating: 7, count: 32)

    /// The seen of a tap that had the grant and read the card's figures, tap limit 5,000.
    private func grantedSeen() -> CardOwner.Seen {
        var seen = CardOwner.Seen()
        seen.key = key; seen.unit = 0; seen.owned = true; seen.granted = true
        seen.rate = 1_000; seen.said = 1_000; seen.budget = 7; seen.window = 0
        seen.limits = CardOwner.limitsSeen(info(tap: 5_000), granted: true)
        return seen
    }

    /// A SET_LIMIT with the day and no-PIN figures as pegged and the limit on one payment off (0).
    private func tapOff() -> CardOwner.SignRequest {
        var value: [UInt8] = be(100_000); value += be(0); value += be(2_000); value.append(7); value += be(1_000); value.append(0)
        return CardOwner.SignRequest(key: key, label: .setLimit, nonce: [UInt8](repeating: 1, count: CardOwner.nonceLength), value: value)
    }

    private var pegs: [CardOwner.Peg] { [CardOwner.Peg(card: [0x02] + [UInt8](repeating: 7, count: 32), day: 100_000, tap: 5_000, noPin: 2_000, rate: 1_000)] }

    func testAReselectDropsTheGrantAndTheLimitsAndKeepsTheKey() {
        let after = CardOwner.seenAfterSelect(grantedSeen(), chosen: true)
        XCTAssertFalse(after.granted)
        XCTAssertNil(after.limits)
        XCTAssertEqual(after.key, key, "the card's key stays: cardLook does not ask for it again")
        XCTAssertTrue(after.owned)
        XCTAssertEqual(after.rate, 1_000)
    }

    func testTheMaskedTapLimitAfterAReselectSignsNothingUnasked() {
        XCTAssertTrue(tapOff().isWellFormed)
        // the card chosen again, then its GET_INFO with the one-payment limit masked to 0, read as cardSaw reads it
        var seen = CardOwner.seenAfterSelect(grantedSeen(), chosen: true)
        let masked = info(tap: 0)
        if let limits = CardOwner.limitsSeen(masked, granted: seen.granted) { seen.limits = limits }
        XCTAssertNotEqual(seen.limits?[.tap], 0, "a masked 0 is not the card's own figure")
        XCTAssertFalse(CardOwner.signsUnasked(tapOff(), seen: seen, pegs: pegs), "the limit on one payment turned off with nobody asked")
        XCTAssertNotEqual(CardOwner.way(tapOff(), seen: seen, yeses: [], lifts: [], pegs: pegs), .unasked)
    }

    func testARefusedSelectLeavesNothingOfTheCard() {
        XCTAssertEqual(CardOwner.seenAfterSelect(grantedSeen(), chosen: false), CardOwner.Seen())
    }
}
