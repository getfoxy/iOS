import XCTest
import CryptoKit
@testable import Foxy

/// Red team 2026-11-23 H3: the holder's numbers a set-up writes (SET_LIMIT_PIN, 0x33) are pegged for a card only once it takes
/// this phone as its owner (SET_OWNER P1 = 0 answered 9000) and only for a card that proved its key (AUTH). A device that gives
/// another card's key and says "no owner" pegs nothing for that card. And "no owner" is never held beside "an owner".
final class CardClaimPegTests: XCTestCase {
    private func u32(_ n: UInt32) -> [UInt8] { [UInt8(n >> 24), UInt8(n >> 16 & 255), UInt8(n >> 8 & 255), UInt8(n & 255)] }
    private func sha(_ b: [UInt8]) -> [UInt8] { Array(SHA256.hash(data: b)) }

    /// The card's secret key in these tests, and its public key.
    private let secret = [UInt8](repeating: 0x11, count: 31) + [0x01]
    private func cardKey() throws -> [UInt8] { try NUT13.withContext { try NUT13.publicKey(secret, $0) } }

    /// The phone's own SET_LIMIT_PIN value at a set-up: day 0, 20,000 a tap, 5,000 no-PIN, budget 7, rate 1,000, window off.
    private var setUpValue: [UInt8] {
        var v: [UInt8] = u32(0)
        v += u32(20_000); v += u32(5_000); v.append(7); v += u32(1_000); v.append(1)
        return v
    }

    /// An AUTH as the page sends it (b0 15 00 00 10 <16 bytes> 50) and the card's answer, signed by `signer`.
    private func auth(signer: [UInt8], key: [UInt8]) throws -> (command: [UInt8], answer: [UInt8]) {
        let mine = [UInt8](repeating: 0xA5, count: 16), theirs = [UInt8](repeating: 0x5A, count: 16)
        let tag = sha(CardOwner.authLabel)
        var said: [UInt8] = tag
        said += tag; said += mine; said += theirs; said += key
        let digest = sha(said)
        let sig = try NUT13.withContext { try NUT13.schnorr(digest: digest, key: signer, $0) }
        var command: [UInt8] = [0xB0, 0x15, 0, 0, 16]
        command += mine; command.append(0x50)
        return (command, theirs + sig)
    }

    /// A set-up tap as the bridge keeps it: the key given, "no owner", the numbers held at the SET_LIMIT_PIN.
    private func setUpSeen(_ key: [UInt8]) -> CardOwner.Seen {
        var seen = CardOwner.Seen()
        seen.key = key
        var info = [UInt8](repeating: 0, count: 59); info[16] = 0
        seen = CardOwner.seenAfterInfo(seen, info)
        XCTAssertTrue(CardOwner.pegsAtSetUp(seen: seen, pegs: []))
        seen.heldPegs = setUpValue
        return seen
    }

    func testTheCardsOwnAuthProvesItsKey() throws {
        let key = try cardKey()
        let good = try auth(signer: secret, key: key)
        XCTAssertTrue(CardOwner.authProved(command: good.command, answer: good.answer, key: key))
        // a device that gives K's key cannot sign for it
        let fake = try auth(signer: [UInt8](repeating: 0x22, count: 32), key: key)
        XCTAssertFalse(CardOwner.authProved(command: fake.command, answer: fake.answer, key: key))
        // the signature for other nonces than the phone's
        var other = good.command; other[6] ^= 1
        XCTAssertFalse(CardOwner.authProved(command: other, answer: good.answer, key: key))
        XCTAssertFalse(CardOwner.authProved(command: good.command, answer: Array(good.answer.prefix(79)), key: key))
        XCTAssertFalse(CardOwner.authProved(command: [0xB0, 0x10, 0, 0], answer: good.answer, key: key), "not an AUTH")
    }

    /// The report's chain: a fake that gives K's key and says "no owner", SET UP run on it. Nothing is pegged for K.
    func testAFakeThatNeverProvedTheKeyPegsNothingAtItsClaim() throws {
        let key = try cardKey()
        let seen = setUpSeen(key)
        XCTAssertNil(CardOwner.pegsAtClaim(seen: seen, pegs: [], proved: false))
    }

    func testACardThatProvedItsKeyIsPeggedAtItsClaim() throws {
        let key = try cardKey()
        var seen = setUpSeen(key)
        let a = try auth(signer: secret, key: key)
        seen.proved = CardOwner.authProved(command: a.command, answer: a.answer, key: key)
        XCTAssertEqual(CardOwner.pegsAtClaim(seen: seen, pegs: [], proved: seen.proved), setUpValue)
        // never over a peg kept for its key since, and nothing held is nothing pegged
        XCTAssertNil(CardOwner.pegsAtClaim(seen: seen, pegs: [CardOwner.Peg(card: key).with(rate: 900)], proved: true))
        var none = seen; none.heldPegs = nil
        XCTAssertNil(CardOwner.pegsAtClaim(seen: none, pegs: [], proved: true))
        // after the claim, the card is no longer one being set up, and nothing stays held
        let after = CardOwner.seenAfterClaim(seen)
        XCTAssertFalse(after.unowned)
        XCTAssertNil(after.heldPegs)
        XCTAssertNil(CardOwner.pegsAtClaim(seen: after, pegs: [], proved: true))
    }

    /// The bridge holds the 0x33 figures and pegs them only at the claim, and checks AUTH itself.
    func testTheBridgePegsAtTheClaimNotAtTheSetLimitPin() throws {
        let src = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/NativeSeedBridge.swift"), encoding: .utf8)
        guard let start = src.range(of: "        case 0x33:"), let end = src[start.upperBound...].range(of: "        case ") else {
            return XCTFail("no 0x33 branch")
        }
        let branch = String(src[start.lowerBound..<end.lowerBound])
        XCTAssertTrue(branch.contains("cardSeen.heldPegs ="))
        XCTAssertFalse(branch.contains("CardPegs.keep"), "nothing pegged on a SET_LIMIT_PIN's 9000")
        guard let claim = src.range(of: "        case 0x43 where c[2] == 0x00:"), let next = src[claim.upperBound...].range(of: "        case ") else {
            return XCTFail("no claim branch")
        }
        let claimBranch = String(src[claim.lowerBound..<next.lowerBound])
        XCTAssertTrue(claimBranch.contains("CardOwner.pegsAtClaim(seen: cardSeen"))
        XCTAssertTrue(claimBranch.contains("cardSeen = CardOwner.seenAfterClaim(cardSeen)"))
        XCTAssertTrue(src.contains("case 0x15:") && src.contains("CardOwner.authProved(command: c, answer: body, key: key)"))
    }

    /// "No owner" and "an owner" are never both held: a GET_INFO that says an owner clears "no owner", and the other way round.
    func testNoOwnerAndAnOwnerAreNeverBothHeld() {
        var seen = CardOwner.Seen()
        var unowned = [UInt8](repeating: 0, count: 59); unowned[16] = 0
        var owned = unowned; owned[16] = 1
        seen = CardOwner.seenAfterInfo(seen, unowned)
        XCTAssertTrue(seen.unowned); XCTAssertFalse(seen.owned)
        seen = CardOwner.seenAfterInfo(seen, owned)
        XCTAssertTrue(seen.owned); XCTAssertFalse(seen.unowned, "a card that says it has an owner is no longer one being set up")
        seen = CardOwner.seenAfterInfo(seen, [1, 2, 3])
        XCTAssertTrue(seen.owned, "an answer of no known length changes nothing")
        let src = (try? String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/NativeSeedBridge.swift"), encoding: .utf8)) ?? ""
        XCTAssertTrue(src.contains("cardSeen = CardOwner.seenAfterInfo(cardSeen, body)"))
        XCTAssertFalse(src.contains("if CardOwner.ownedSeen(body) { cardSeen.owned = true }"))
    }

    /// A SELECT whose answer was lost leaves nothing of the grant: the card is taken as not chosen (CARD LOW, `cardSeen.granted`).
    func testALostSelectAnswerLeavesNoGrant() throws {
        let src = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/FoxyBridge+Flashcard.swift"), encoding: .utf8)
        guard let start = src.range(of: "    func handleCardSend("), let end = src[start.upperBound...].range(of: "\n    }\n") else {
            return XCTFail("no handleCardSend")
        }
        let body = String(src[start.lowerBound..<end.upperBound])
        guard let lost = body.range(of: "guard let answer else {"), let rest = body[lost.upperBound...].range(of: "return\n") else {
            return XCTFail("no lost-answer path")
        }
        let path = String(body[lost.upperBound..<rest.lowerBound])
        XCTAssertTrue(path.contains("if choosing, current {"))
        XCTAssertTrue(path.contains("self.cardSelected = false"))
        XCTAssertTrue(path.contains("self.cardSeen = CardOwner.seenAfterSelect(self.cardSeen, chosen: false)"))
        XCTAssertEqual(CardOwner.seenAfterSelect({ var s = CardOwner.Seen(); s.granted = true; s.key = [2]; return s }(), chosen: false), CardOwner.Seen())
    }
}
