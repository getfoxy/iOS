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

    /// The sixteen bytes this phone handed the page for the tap's AUTH (cardAuthNonce) in these tests.
    private let nonce = [UInt8](repeating: 0xA5, count: 16)

    /// An AUTH as the page sends it (b0 15 00 00 10 <16 bytes> 50) and the card's answer, signed by `signer`, over `mine`.
    private func auth(signer: [UInt8], key: [UInt8], mine: [UInt8]? = nil) throws -> (command: [UInt8], answer: [UInt8]) {
        let mine = mine ?? nonce, theirs = [UInt8](repeating: 0x5A, count: 16)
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
        XCTAssertTrue(CardOwner.authProved(command: good.command, answer: good.answer, key: key, nonce: nonce))
        // a device that gives K's key cannot sign for it
        let fake = try auth(signer: [UInt8](repeating: 0x22, count: 32), key: key)
        XCTAssertFalse(CardOwner.authProved(command: fake.command, answer: fake.answer, key: key, nonce: nonce))
        // the signature for other nonces than the phone's
        var other = good.command; other[6] ^= 1
        XCTAssertFalse(CardOwner.authProved(command: other, answer: good.answer, key: key, nonce: nonce))
        XCTAssertFalse(CardOwner.authProved(command: good.command, answer: Array(good.answer.prefix(79)), key: key, nonce: nonce))
        XCTAssertFalse(CardOwner.authProved(command: [0xB0, 0x10, 0, 0], answer: good.answer, key: key, nonce: nonce), "not an AUTH")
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
        seen.proved = CardOwner.authProved(command: a.command, answer: a.answer, key: key, nonce: nonce)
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

    /// B3-H7 (external audit 2026-11-23): the numbers pegged at a claim are ones the keeper could have set here. Each figure 0 (off)
    /// or 1...mostFigure, and the rate, where the value carries one, 0 (none) or rateLowest...rateHighest; anything else pegs nothing.
    func testB3H7_aClaimPegsOnlyNumbersTheKeeperCouldHaveSet() throws {
        let key = try cardKey()
        var seen = setUpSeen(key)
        seen.proved = true
        func held(_ d: UInt32, _ t: UInt32, _ n: UInt32, _ r: UInt32) -> [UInt8] {
            var v: [UInt8] = u32(d)
            v += u32(t); v += u32(n); v.append(7); v += u32(r); v.append(1)
            return v
        }
        for (value, ok, why) in [
            (held(0, 20_000, 5_000, 1_000), true, "the keeper's own numbers"),
            (held(CardOwner.mostFigure, 1, 0, CardOwner.rateLowest), true, "the largest figure and the lowest rate"),
            (held(0, 0, 0, CardOwner.rateHighest), true, "every figure off, the highest rate"),
            (held(0, 20_000, 5_000, 0), true, "no rate"),
            (held(0, CardOwner.mostFigure + 1, 5_000, 1_000), false, "a figure past the largest the keypad sets"),
            (held(0x7FFF_FFFF, 20_000, 5_000, 1_000), false, "no limit in all but name"),
            (held(0, 20_000, 0xFFFF_FFFF, 1_000), false, "0xFFFFFFFF without a PIN"),
            (held(0, 20_000, 5_000, CardOwner.rateLowest - 1), false, "a rate under the lowest"),
            (held(0, 20_000, 5_000, CardOwner.rateHighest + 1), false, "a rate over the highest"),
            (held(0, 20_000, 5_000, 1), false, "a rate of 1"),
        ] {
            seen.heldPegs = value
            XCTAssertEqual(CardOwner.pegsAtClaim(seen: seen, pegs: [], proved: true) != nil, ok, why)
        }
        // figures alone (12 bytes, no rate): bounded the same
        seen.heldPegs = u32(0) + u32(CardOwner.mostFigure + 1) + u32(0)
        XCTAssertNil(CardOwner.pegsAtClaim(seen: seen, pegs: [], proved: true), "twelve bytes, a figure past the largest")
        seen.heldPegs = u32(0) + u32(CardOwner.mostFigure) + u32(0)
        XCTAssertNotNil(CardOwner.pegsAtClaim(seen: seen, pegs: [], proved: true))
    }

    /// B3-H7: a rate a card says at its first owner's read is taken as the one agreed only where it is one the keeper could agree to.
    func testB3H7_aRateSaidOutOfBoundsIsNotAdopted() {
        let key: [UInt8] = [0x02] + [UInt8](repeating: 0x5C, count: 32)
        var s = CardOwner.Seen()
        s.key = key; s.owned = true; s.granted = true; s.proved = true
        for (rate, ok) in [(1_000, true), (CardOwner.rateLowest, true), (CardOwner.rateHighest, true),
                           (CardOwner.rateLowest - 1, false), (CardOwner.rateHighest + 1, false), (1, false), (0xFFFF_FFFF, false)] as [(UInt32, Bool)] {
            s.said = rate
            XCTAssertEqual(CardOwner.seedsAgreed(card: key, seen: s, pegs: []), ok, "rate \(rate)")
        }
    }

    /// A claim (SET_OWNER P1 = 0) as the page sends it: the owner key (65 bytes), an anchor (80 bytes) where given, the check (16).
    private func claim(_ owner: [UInt8], anchor: Bool = false, p1: UInt8 = 0) -> [UInt8] {
        let data = owner + (anchor ? [UInt8](repeating: 0x0A, count: 80) : []) + [UInt8](repeating: 0xC0, count: 16)
        return [0xB0, 0x43, p1, 0x00, UInt8(data.count)] + data
    }

    /// B3-H7: a claim is this phone's only when the owner key it gave the card is the one this phone derives for that card key
    /// (cardOwnerKey's answer, noted by the bridge). A claim for any other key is somebody else's: the card is not noted as set up
    /// here, and nothing is pegged for it.
    func testB3H7_aClaimIsThisPhonesOnlyForItsOwnOwnerKey() throws {
        let card = try cardKey()
        let seed = try NUT13.seed(mnemonic: "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about")
        let ours = try CardOwner.publicKey(seed: seed, cardKey: card)
        let another = try NUT13.seed(mnemonic: "legal winner thank year wave sausage worth useful legal winner thank yellow")
        let other = try CardOwner.publicKey(seed: another, cardKey: card)
        XCTAssertEqual(CardOwner.claimOwner(claim(ours)), ours)
        XCTAssertTrue(CardOwner.claimIsOurs(claim(ours), ours: ours))
        XCTAssertTrue(CardOwner.claimIsOurs(claim(ours, anchor: true), ours: ours), "with the clock's anchor")
        XCTAssertTrue(CardOwner.claimIsOurs([0xB0, 0x43, 0, 0, 65] + ours, ours: ours), "the key alone, 65 bytes")
        XCTAssertFalse(CardOwner.claimIsOurs(claim(other), ours: ours), "another phone's owner key")
        XCTAssertFalse(CardOwner.claimIsOurs(claim([0x04] + [UInt8](repeating: 0x55, count: 64)), ours: ours), "a key the page made up")
        XCTAssertFalse(CardOwner.claimIsOurs(claim(ours), ours: nil), "no owner key derived for that card on this phone")
        XCTAssertFalse(CardOwner.claimIsOurs(claim(ours, p1: 1), ours: ours), "SET_OWNER P1 = 1 is the c's seal, not the claim")
        XCTAssertFalse(CardOwner.claimIsOurs(Array(claim(ours).prefix(60)), ours: ours), "cut short")
        XCTAssertFalse(CardOwner.claimIsOurs([0xB0, 0x43, 0, 0], ours: ours), "the claim with no data")
        // the bridge's note of cardOwnerKey's answer: its 65-byte key, and nothing for any other answer
        XCTAssertEqual(CardOwner.ownerKeyAnswered("{\"pub\":\"\(NUT13.hex(ours))\"}"), ours)
        XCTAssertNil(CardOwner.ownerKeyAnswered(nil))
        XCTAssertNil(CardOwner.ownerKeyAnswered("{\"pub\":\"04\"}"))
        XCTAssertNil(CardOwner.ownerKeyAnswered("{\"pub\":\"\(NUT13.hex(card))\"}"), "a compressed key is no owner key")
    }

    /// B3-H7: the bridge notes the owner key it derived for each card (cardOwnerKey), and at the claim notes the card as set up and
    /// pegs its numbers only where the claim gave the card that key.
    func testB3H7_theBridgeKeepsAndPegsOnlyAClaimForItsOwnKey() throws {
        let src = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/NativeSeedBridge.swift"), encoding: .utf8)
        guard let claimAt = src.range(of: "        case 0x43 where c[2] == 0x00:"), let next = src[claimAt.upperBound...].range(of: "\n        case ") else {
            return XCTFail("no claim branch")
        }
        let branch = String(src[claimAt.lowerBound..<next.lowerBound])
        guard let ours = branch.range(of: "CardOwner.claimIsOurs(c, ours: cardOwnerKeys[key])"), let kept = branch.range(of: "CardsSetUp.keep(key)"),
              let pegged = branch.range(of: "CardOwner.pegsAtClaim(") else {
            return XCTFail("the claim branch checks the owner key, then keeps and pegs")
        }
        XCTAssertLessThan(ours.lowerBound, kept.lowerBound, "the owner key is checked before the card is noted as set up")
        XCTAssertLessThan(ours.lowerBound, pegged.lowerBound, "and before anything is pegged")
        XCTAssertTrue(branch.contains("cardSeen = CardOwner.seenAfterClaim(cardSeen)"), "a claim for any key leaves the card owned")
        guard let ask = src.range(of: "    func handleCardOwnerKey("), let end = src[ask.upperBound...].range(of: "\n    }\n") else {
            return XCTFail("no handleCardOwnerKey")
        }
        let handler = String(src[ask.lowerBound..<end.upperBound])
        XCTAssertTrue(handler.contains("CardOwner.ownerKeyAnswered(reply.text)") && handler.contains("self.noteOwnerKey(card: key, pub)"),
                      "the owner key derived is noted before the page hears it")
    }

    /// B3-H7: an AUTH proves the card's key only over the sixteen bytes this phone handed out for this tap's AUTH (cardAuthNonce),
    /// never over bytes the page chose: a proof recorded once, from the card or from any page, is no proof again.
    func testB3H7_anAuthProvesOnlyOverThisTapsNativeNonce() throws {
        let key = try cardKey()
        let fresh = try auth(signer: secret, key: key)
        XCTAssertTrue(CardOwner.authProved(command: fresh.command, answer: fresh.answer, key: key, nonce: nonce))
        // the card's own genuine proof, over bytes the page chose and the phone never handed out: replayed, it proves nothing
        let chosen = try auth(signer: secret, key: key, mine: [UInt8](repeating: 0x3C, count: 16))
        XCTAssertFalse(CardOwner.authProved(command: chosen.command, answer: chosen.answer, key: key, nonce: nonce), "a page's own nonce")
        XCTAssertFalse(CardOwner.authProved(command: fresh.command, answer: fresh.answer, key: key, nonce: nil), "no nonce handed out in the tap")
        XCTAssertFalse(CardOwner.authProved(command: fresh.command, answer: fresh.answer, key: key, nonce: Array(nonce.prefix(15))))
    }

    /// B3-H7: the bridge hands the page a fresh native nonce for each AUTH, only for the card held in an open session, keeps it in the
    /// tap's `cardSeen` (gone with the tap) and uses it once; a key proved in another tap pegs nothing (no `provedKeep`).
    func testB3H7_theBridgeChecksAuthAgainstItsOwnNonceForThisTapOnly() throws {
        let src = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/NativeSeedBridge.swift"), encoding: .utf8)
        let card = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/FoxyBridge+Flashcard.swift"), encoding: .utf8)
        let bridge = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/FoxyBridge.swift"), encoding: .utf8)
        let nut13 = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Keychain/NUT13.swift"), encoding: .utf8)
        XCTAssertFalse(src.contains("cardProvedAt") || bridge.contains("cardProvedAt") || nut13.contains("provedKeep"), "no proof stands for a later tap")
        guard let auth = src.range(of: "        case 0x15:"), let next = src[auth.upperBound...].range(of: "\n        case ") else { return XCTFail("no AUTH branch") }
        let branch = String(src[auth.lowerBound..<next.lowerBound])
        XCTAssertTrue(branch.contains("let nonce = cardSeen.authNonce") && branch.contains("cardSeen.authNonce = nil"), "the tap's nonce, used once")
        guard let claim = src.range(of: "        case 0x43 where c[2] == 0x00:"), let end = src[claim.upperBound...].range(of: "\n        case ") else { return XCTFail("no claim branch") }
        XCTAssertTrue(String(src[claim.lowerBound..<end.lowerBound]).contains("CardOwner.pegsAtClaim(seen: cardSeen, pegs: pegs, proved: cardSeen.proved)"))
        XCTAssertTrue(bridge.contains("\"cardAuthNonce\": FoxyBridge.handleCardAuthNonce,"))
        guard let ask = card.range(of: "    func handleCardAuthNonce("), let stop = card[ask.upperBound...].range(of: "\n    }\n") else { return XCTFail("no handleCardAuthNonce") }
        let handler = String(card[ask.lowerBound..<stop.upperBound])
        XCTAssertTrue(handler.contains("self.cardLink") && handler.contains("self.cardSessionOpen") && handler.contains("self.cardSeen.key"))
        XCTAssertTrue(handler.contains("SecRandomCopyBytes") && handler.contains("self.cardSeen.authNonce = nonce"))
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
        XCTAssertTrue(src.contains("case 0x15:") && src.contains("CardOwner.authProved(command: c, answer: body, key: key, nonce: nonce)"))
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

    // MARK: AND-H10 (2026-11-23): a limit signed with nobody asked is held to the keeper's kept figures, never to GET_INFO's

    private func limit(_ d: UInt32, _ t: UInt32, _ n: UInt32, _ r: UInt32) -> [UInt8] {
        var v: [UInt8] = u32(d)
        v += u32(t); v += u32(n); v.append(7); v += u32(r); v.append(1)
        return v
    }

    func testAND_H10_aRelayedGetInfoSignsNoLimitUnasked() {
        let key: [UInt8] = [0x02] + [UInt8](repeating: 0xAB, count: 32)
        func req(_ v: [UInt8]) -> CardOwner.SignRequest {
            CardOwner.SignRequest(key: key, label: .setLimit, nonce: [UInt8](repeating: 1, count: CardOwner.nonceLength), value: v)
        }
        let pegs = [CardOwner.Peg(card: key).with(CardOwner.figures(limit(100_000, 5_000, 2_000, 1_000))).with(rate: 1_000)]
        for unit: UInt8 in [0x00, 0x01] {
            var s = CardOwner.Seen()
            s.key = key; s.owned = true; s.granted = true; s.unit = unit; s.proved = true
            s.rate = 1_000; s.said = 1_000; s.budget = 7; s.window = 1
            s.limits = [.day: 0, .tap: 0, .noPin: 0]
            XCTAssertFalse(CardOwner.signsUnasked(req(limit(0, 0, 0, 1_020)), seen: s, pegs: pegs), "unit \(unit): the relay's zeros")
            s.limits = [.day: 0x7FFF_FFFF, .tap: 0x7FFF_FFFF, .noPin: 0x7FFF_FFFF]
            XCTAssertFalse(CardOwner.signsUnasked(req(limit(0x7FFF_FFFF, 0x7FFF_FFFF, 0x7FFF_FFFF, 1_020)), seen: s, pegs: pegs), "unit \(unit): 0x7FFFFFFF")
            s.limits = [.day: 100_000, .tap: 5_000, .noPin: 2_000]
            XCTAssertTrue(CardOwner.signsUnasked(req(limit(100_000, 5_000, 2_000, 1_020)), seen: s, pegs: pegs), "unit \(unit): the routine rate update")
            XCTAssertFalse(CardOwner.signsUnasked(req(limit(100_000, 5_000, 2_000, 1_020)), seen: s, pegs: [CardOwner.Peg(card: key).with(rate: 1_000)]),
                           "unit \(unit): with no figures kept, the card's own figures ask the keeper")
        }
        // the same with the figures held as the card had them at its first owner's read (`held`): exact on either unit
        let held = [CardOwner.Peg(card: key).with(rate: 1_000).holding([.day: 100_000, .tap: 5_000, .noPin: 2_000])]
        for unit: UInt8 in [0x00, 0x01] {
            var s = CardOwner.Seen()
            s.key = key; s.owned = true; s.granted = true; s.unit = unit; s.proved = true
            s.rate = 1_000; s.said = 1_000; s.budget = 7; s.window = 1
            s.limits = [.day: 0, .tap: 0, .noPin: 0]
            XCTAssertFalse(CardOwner.signsUnasked(req(limit(0, 0, 0, 1_020)), seen: s, pegs: held), "unit \(unit), held: the relay's zeros")
            s.limits = [.day: 100_000, .tap: 9_000, .noPin: 2_000]
            XCTAssertFalse(CardOwner.signsUnasked(req(limit(100_000, 9_000, 2_000, 1_020)), seen: s, pegs: held), "unit \(unit), held: never re-pegged")
            s.limits = [.day: 100_000, .tap: 5_000, .noPin: 2_000]
            XCTAssertTrue(CardOwner.signsUnasked(req(limit(100_000, 5_000, 2_000, 1_020)), seen: s, pegs: held), "unit \(unit), held: the routine update")
        }
        // a bitcoin card's re-peg band still holds around the sats a figure was set at; a dollar card's figures never move
        var btc = CardOwner.Seen()
        btc.key = key; btc.owned = true; btc.granted = true; btc.unit = 0x00; btc.rate = 1_000; btc.said = 1_000; btc.budget = 7; btc.window = 1
        btc.limits = [.day: 100_000, .tap: 5_000, .noPin: 2_000]
        XCTAssertTrue(CardOwner.repegged(req(limit(100_000, 9_000, 2_000, 1_000)), seen: btc, pegs: pegs))
        XCTAssertFalse(CardOwner.repegged(req(limit(100_000, 10_001, 2_000, 1_000)), seen: btc, pegs: pegs))
        var usd = btc; usd.unit = 0x01
        XCTAssertFalse(CardOwner.repegged(req(limit(100_000, 5_001, 2_000, 1_000)), seen: usd, pegs: pegs))
    }

    func testAND_H10_theFirstOwnersReadKeepsTheCardsFigures() {
        let key: [UInt8] = [0x03] + [UInt8](repeating: 0x44, count: 32)
        var s = CardOwner.Seen()
        s.key = key; s.owned = true; s.granted = true; s.proved = true
        s.limits = [.day: 9, .tap: 8, .noPin: 7]
        XCTAssertEqual(CardOwner.figuresAdopted(card: key, seen: s, pegs: [], lifted: false), [.day: 9, .tap: 8, .noPin: 7])
        let some = [CardOwner.Peg(card: key, day: 1, tap: nil, noPin: nil, rate: 1_000)]
        XCTAssertEqual(CardOwner.figuresAdopted(card: key, seen: s, pegs: some, lifted: false), [.tap: 8, .noPin: 7], "only figures none is kept for")
        XCTAssertNil(CardOwner.figuresAdopted(card: key, seen: s, pegs: [], lifted: true), "a lifted card's figures are not the keeper's")
        var notGranted = s; notGranted.granted = false
        XCTAssertNil(CardOwner.figuresAdopted(card: key, seen: notGranted, pegs: [], lifted: false))
        var unowned = s; unowned.owned = false
        XCTAssertNil(CardOwner.figuresAdopted(card: key, seen: unowned, pegs: [], lifted: false))
        var signed = s; signed.rateSigned = true
        XCTAssertNil(CardOwner.figuresAdopted(card: key, seen: signed, pegs: [], lifted: false))
        let full = (0..<CardOwner.mostPegs).map { n in CardOwner.Peg(card: [0x02, UInt8(n >> 8), UInt8(n & 0xff)] + [UInt8](repeating: 0x33, count: 30)) }
        XCTAssertNil(CardOwner.figuresAdopted(card: key, seen: s, pegs: full, lifted: false), "never once the pegs kept are full")
        // a figure that is off (0) or no limit (0x7FFFFFFF and over) is not taken as the keeper's: kept as none, so an update asks
        var open = s; open.limits = [.day: 0, .tap: 0x7FFF_FFFF, .noPin: 7]
        XCTAssertEqual(CardOwner.figuresAdopted(card: key, seen: open, pegs: [], lifted: false), [.noPin: 7])
        var allOpen = s; allOpen.limits = [.day: 0, .tap: 0xFFFF_FFFF, .noPin: 0]
        XCTAssertNil(CardOwner.figuresAdopted(card: key, seen: allOpen, pegs: [], lifted: false), "a card of no limits adopts nothing")
        /* nor a figure above the largest the keeper can set here (`mostFigure`, the keypad's nine digits): a relay that rewrote GET_INFO
         * at the first owner's read to one below "no limit" had it kept as the keeper's, and signed unasked later (review 2026-11-23, 1) */
        var huge = s; huge.limits = [.day: 0x7FFF_FFFE, .tap: 0x7FFF_FF00, .noPin: 7]
        XCTAssertEqual(CardOwner.figuresAdopted(card: key, seen: huge, pegs: [], lifted: false), [.noPin: 7], "a figure past any the keeper can set is not adopted")
        var edge = s; edge.limits = [.day: CardOwner.mostFigure, .tap: CardOwner.mostFigure + 1, .noPin: 0]
        XCTAssertEqual(CardOwner.figuresAdopted(card: key, seen: edge, pegs: [], lifted: false), [.day: CardOwner.mostFigure])
        XCTAssertEqual(CardOwner.mostFigure, 999_999_999, "the keypad's nine digits: 999,999,999 sats, or $9,999,999.99 in cents")
        // kept as none, the routine update that would write that figure back asks
        let peg = CardOwner.Peg(card: key).with(rate: 1_000).holding(CardOwner.figuresAdopted(card: key, seen: huge, pegs: [], lifted: false) ?? [:])
        XCTAssertNil(peg.heldFigures[.tap], "the rewritten figure is not held as the keeper's")
        // the bridge adopts at GET_INFO and at GET_KEY, keeps a yes's figures on either unit, and starts afresh on another key
        let src = (try? String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/NativeSeedBridge.swift"), encoding: .utf8)) ?? ""
        XCTAssertTrue(src.contains("if let key = cardSeen.key { adoptFigures(key) }") && src.contains("adoptRate(body)\n            adoptFigures(body)"))
        XCTAssertTrue(src.contains("if let held = cardSeen.key, held != body { cardSeen = CardOwner.Seen() }"))
        XCTAssertTrue(src.contains("if request.label == .setLimit, let numbers = cardApprovals[i].approval.numbers, !CardPegs.keep(card: request.key, numbers) {"))
    }

    /// External audit 2026-11-23, B3-H6: a card's pegs read from a keychain that would not answer are not taken as none. Every
    /// write of CardPegs refuses on nil (CRD-H4), the figures a card holds included, and the adopting reads take nothing on nil,
    /// so one card's figures are never saved over every other card's pegs and agreed rates.
    func testCardPegsAreNeverWrittenFromAListThatWasNotRead() throws {
        let src = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/NativeSeedBridge.swift"), encoding: .utf8)
        guard let start = src.range(of: "enum CardPegs {"), let end = src[start.upperBound...].range(of: "\n}\n") else {
            return XCTFail("CardPegs")
        }
        let pegs = String(src[start.lowerBound..<end.lowerBound])
        XCTAssertFalse(pegs.contains("let list = kept()"), "a write reads its list with stored(), never kept()")
        let holding = pegs.range(of: "static func keep(card: [UInt8], holding figures:").map { String(pegs[$0.lowerBound...].prefix(400)) } ?? ""
        XCTAssertTrue(holding.contains("guard let list = stored() else { return false }"), holding)
        for f in ["func adoptFigures(_ key: [UInt8]) {", "func adoptRate(_ key: [UInt8]) {"] {
            let body = src.range(of: f).map { String(src[$0.lowerBound...].prefix(500)) } ?? ""
            XCTAssertTrue(body.contains("guard let pegs = CardPegs.stored() else { return }")
                          || body.contains("guard let pegs = CardPegs.stored(), let lifts = CardLifts.stored() else { return }"), body)
            XCTAssertFalse(body.contains("CardLifts.kept()"), body)
            XCTAssertFalse(body.contains("CardPegs.kept()"), body)
        }
    }
}
