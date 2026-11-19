import XCTest
#if canImport(FoxyCardTap)
@testable import FoxyCardTap
#else
@testable import Foxy
#endif

/// The rotating card tag's fragment, read for the first screen only (Foxy/Flashcard/CardTag.swift), against the card
/// program's own vectors, and every route on its way to the page (CardTapDelivery). Runs in FoxyTests and in
/// tools/nativetests, where the files are their own module, FoxyCardTap.
final class CardTagTests: XCTestCase {
    private func bytes(_ hex: String) -> [UInt8] { CardTag.hexBytes(Array(hex.utf8))! }
    private func hex(_ b: [UInt8]) -> String { b.map { String(format: "%02x", $0) }.joined() }
    private func url(_ text: String) -> URL? { URL(string: text) }

    private let c1 = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"
    private let c3 = "509bc5c1b9803489c07206216ea710d04a28f3a296d23a6332ff8c505c17fb4e"
    private let cardA = "02" + String(repeating: "a1", count: 32)
    private let cardB = "03" + String(repeating: "b2", count: 32)

    /// The three vectors of the card program's spec (TAG-SPEC, computed with Python's hashlib and hmac).
    func testTheCardProgramsVectors() {
        XCTAssertEqual(hex(CardTag.key(c: bytes(c1))), "d535d7590e7a1459ef2501f958b06e2683ca196848454ba969ac10462db7c9d0")
        XCTAssertEqual(CardTag.fragment(c: bytes(c1), random: [UInt8](repeating: 0, count: 16)),
                       "000000000000000000000000000000004fe881e85d9bc23e")
        XCTAssertEqual(CardTag.fragment(c: bytes(c1), random: bytes("0123456789abcdeffedcba9876543210")),
                       "0123456789abcdeffedcba987654321063564fb9e14298a1")
        XCTAssertEqual(hex(CardTag.key(c: bytes(c3))), "ecc8d6316ab43774812f78edc5384b2b7912fc19971216a5455369d29986900f")
        XCTAssertEqual(CardTag.fragment(c: bytes(c3), random: [UInt8](repeating: 0xff, count: 16)),
                       "ffffffffffffffffffffffffffffffffbcb614027c0522f5")
        XCTAssertEqual(String(decoding: CardTag.label, as: UTF8.self), "CashuCard/tag-address")
    }

    private var owned: [CardTag.Owned] { [CardTag.Owned(card: cardA, c: bytes(c1)), CardTag.Owned(card: cardB, c: bytes(c3))] }

    /// `#new`: the set-up, with no card looked at.
    func testNewIsTheSetUp() {
        var asked = 0
        XCTAssertEqual(CardTag.route(url("https://getfoxy.io/card#new"), owned: { asked += 1; return self.owned }), .new)
        XCTAssertEqual(CardTag.route(url("https://getfoxy.io/card/#new"), owned: { self.owned }), .new)
        XCTAssertEqual(asked, 0, "no card's secret is read for #new")
    }

    /// A fragment made with one of this phone's cards' c opens that card, whichever it is in the list.
    func testAFragmentOfOneOfThisPhonesCardsIsThatCard() {
        let a = CardTag.fragment(c: bytes(c1), random: bytes("0123456789abcdeffedcba9876543210"))
        let b = CardTag.fragment(c: bytes(c3), random: [UInt8](repeating: 0xff, count: 16))
        XCTAssertEqual(CardTag.route(url("https://getfoxy.io/card#" + a), owned: { self.owned }), .mine(cardA))
        XCTAssertEqual(CardTag.route(url("https://getfoxy.io/card#" + b), owned: { self.owned }), .mine(cardB))
        XCTAssertEqual(CardTag.route(url("https://getfoxy.io/card/#" + b), owned: { self.owned }), .mine(cardB))
    }

    /// A fragment made with another card's key, or with this phone's card's key but a check that is one bit off, or by
    /// a phone with no cards: someone else's card, so SET AMOUNT.
    func testAnotherCardsFragmentIsSomeoneElses() {
        let other = [UInt8](repeating: 0x42, count: 32)
        let theirs = CardTag.fragment(c: other, random: bytes("0123456789abcdeffedcba9876543210"))
        XCTAssertEqual(CardTag.route(url("https://getfoxy.io/card#" + theirs), owned: { self.owned }), .other)
        // this phone's card A's fragment, its check's last bit flipped
        var a = Array(CardTag.fragment(c: bytes(c1), random: bytes("0123456789abcdeffedcba9876543210")))
        a[a.count - 1] = a[a.count - 1] == "1" ? "0" : "1"
        XCTAssertEqual(CardTag.route(url("https://getfoxy.io/card#" + String(a)), owned: { self.owned }), .other)
        // the right check with another random part
        let mine = CardTag.fragment(c: bytes(c1), random: bytes("0123456789abcdeffedcba9876543210"))
        let swapped = "1123456789abcdeffedcba9876543210" + mine.suffix(16)
        XCTAssertEqual(CardTag.route(url("https://getfoxy.io/card#" + swapped), owned: { self.owned }), .other)
        XCTAssertEqual(CardTag.route(url("https://getfoxy.io/card#" + mine), owned: { [] }), .other, "a phone with no cards")
    }

    /// A fragment read before and handed over again opens the same card again. Allowed: it is only a hint for the first
    /// screen, the screen is the owner's own, and the card is read before anything is done.
    func testAReplayedFragmentIsTheSameHintAgain() {
        let a = "https://getfoxy.io/card#" + CardTag.fragment(c: bytes(c1), random: bytes("0123456789abcdeffedcba9876543210"))
        XCTAssertEqual(CardTag.route(url(a), owned: { self.owned }), .mine(cardA))
        XCTAssertEqual(CardTag.route(url(a), owned: { self.owned }), .mine(cardA))
    }

    /// The plain address of an older card, and every fragment that is not exactly `new` or 48 lowercase hex characters:
    /// plain, what the address has always done, and no card's secret is read for any of them.
    func testEverythingElseIsPlainAndReadsNoSecret() {
        let good = CardTag.fragment(c: bytes(c1), random: bytes("0123456789abcdeffedcba9876543210"))
        let base = "https://getfoxy.io/card"
        let rest: String = String(good.dropFirst())
        let fragments: [String] = [
            "", "#", "#top", "#NEW", "#new2", "#ne",
            // wrong lengths: one short, one long, odd, far too long
            "#" + String(good.dropLast()), "#" + good + "0", "#" + good + "00", "#" + String(repeating: "ab", count: 4096),
            // upper case
            "#" + good.uppercased(), "#A" + rest,
            // percent signs: the hex spelled another way, the fragment's own mark, and new spelled another way
            "#%30" + rest, "%23" + good, "#%6eew",
            // script-like and markup-like text
            "#%3Cscript%3Ealert(1)%3C/script%3E", "#');alert(1);('", "#javascript:alert(1)", "#new');alert('",
            // a query, and a second fragment mark
            "?x=1#" + good, "?#new", "##" + good, "#" + String(good.prefix(47)) + "#",
            // the right check with a separator
            "#" + String(good.prefix(32)) + "-" + String(good.suffix(16)),
        ]
        var texts: [String] = fragments.map { base + $0 }
        texts += ["https://getfoxy.io/card/", "https://getfoxy.io/card/#"]
        for text in texts {
            var asked = 0
            let u = URL(string: text)
            XCTAssertEqual(CardTag.route(u, owned: { asked += 1; return self.owned }), .plain, String(text.prefix(80)))
            XCTAssertEqual(asked, 0, "no secret read for " + String(text.prefix(80)))
        }
        XCTAssertEqual(CardTag.route(nil, owned: { self.owned }), .plain)
    }

    /// At most `mostCards` cards are tried, and a card whose key or c is not one is passed over.
    func testTheWorkIsBounded() {
        let mine = "https://getfoxy.io/card#" + CardTag.fragment(c: bytes(c1), random: bytes("0123456789abcdeffedcba9876543210"))
        let filler = (0..<CardTag.mostCards).map { i in CardTag.Owned(card: "02" + String(format: "%064x", i + 1), c: [UInt8](repeating: UInt8(i), count: 32)) }
        XCTAssertEqual(CardTag.route(url(mine), owned: { filler + [CardTag.Owned(card: self.cardA, c: self.bytes(self.c1))] }), .other,
                       "the card past the cap is not tried")
        XCTAssertEqual(CardTag.route(url(mine), owned: { [CardTag.Owned(card: "zz", c: self.bytes(self.c1))] }), .other, "not a card's key")
        XCTAssertEqual(CardTag.route(url(mine), owned: { [CardTag.Owned(card: self.cardA, c: [1, 2, 3])] }), .other, "not a c")
    }

    /// Constant-time comparison gives the same answers as ==.
    func testSameIsEquality() {
        XCTAssertTrue(CardTag.same([1, 2, 3], [1, 2, 3]))
        XCTAssertFalse(CardTag.same([1, 2, 3], [1, 2, 4]))
        XCTAssertFalse(CardTag.same([1, 2, 3], [1, 2]))
        XCTAssertTrue(CardTag.same([], []))
    }

    /// What the page is told: the plain address's call as it always was, and fixed words for the others, with the card's
    /// key only where it is a card's key.
    func testThePageCalls() {
        XCTAssertEqual(CardTag.pageCall(.plain), CardAddress.pageCall)
        XCTAssertEqual(CardTag.pageCall(.new), "window.FoxyWallet && window.FoxyWallet._cardTapped && window.FoxyWallet._cardTapped('new')")
        XCTAssertEqual(CardTag.pageCall(.other), "window.FoxyWallet && window.FoxyWallet._cardTapped && window.FoxyWallet._cardTapped('other')")
        XCTAssertEqual(CardTag.pageCall(.mine(cardA)),
                       "window.FoxyWallet && window.FoxyWallet._cardTapped && window.FoxyWallet._cardTapped('mine', '\(cardA)')")
        XCTAssertEqual(CardTag.pageCall(.mine("02');alert('x")), CardAddress.pageCall)
    }

    // ---- on its way to the page (CardTapDelivery) ----

    private final class Rig {
        let delivery = CardTapDelivery()
        var calls: [String] = []
        var lines: [String] = []
        var secretsRead = 0
        init(owned: [CardTag.Owned]) {
            delivery.say = { [unowned self] in self.lines.append($0) }
            delivery.wait = { _, _ in }
            delivery.ownedCards = { [unowned self] in self.secretsRead += 1; return owned }
            delivery.tell = { [unowned self] done in self.calls.append(self.delivery.pageCall); done(true) }
            delivery.pageLoaded()
            delivery.coverChanged(up: false)
        }
    }

    /// Each route reaches the page as its own call, and the next plain address is plain again.
    func testEachRouteReachesThePage() {
        let rig = Rig(owned: owned)
        let a = CardTag.fragment(c: bytes(c1), random: bytes("0123456789abcdeffedcba9876543210"))
        let theirs = CardTag.fragment(c: [UInt8](repeating: 9, count: 32), random: bytes("0123456789abcdeffedcba9876543210"))
        rig.delivery.received(url("https://getfoxy.io/card#new"))
        rig.delivery.received(url("https://getfoxy.io/card#" + a))
        rig.delivery.received(url("https://getfoxy.io/card#" + theirs))
        rig.delivery.received(url("https://getfoxy.io/card"))
        rig.delivery.received(url("https://getfoxy.io/card#%3Cscript%3E"))
        XCTAssertEqual(rig.calls, [CardTag.pageCall(.new), CardTag.pageCall(.mine(cardA)), CardTag.pageCall(.other),
                                   CardAddress.pageCall, CardAddress.pageCall])
        XCTAssertEqual(rig.secretsRead, 2, "secrets read only for the two tagged addresses")
        XCTAssertEqual(rig.delivery.route, .plain, "back to plain once told")
        for line in rig.lines {
            XCTAssertFalse(line.contains(a) || line.contains(theirs) || line.contains(cardA) || line.contains("mine") || line.contains("other"),
                           "the log names no fragment, card or route: " + line)
        }
    }

    /// A launch from the banner: the address comes before the controller has said which cards this phone owns, and is
    /// read against them when the page is first asked, not against none (which would have sent the owner to SET AMOUNT).
    func testTheRouteIsReadWhenThePageIsFirstAsked() {
        let delivery = CardTapDelivery()
        var calls: [String] = []
        delivery.say = { _ in }
        delivery.wait = { _, _ in }
        delivery.received(url("https://getfoxy.io/card#" + CardTag.fragment(c: bytes(c1), random: bytes("0123456789abcdeffedcba9876543210"))))
        delivery.ownedCards = { self.owned }
        delivery.tell = { done in calls.append(delivery.pageCall); done(true) }
        delivery.pageLoaded()
        XCTAssertTrue(calls.isEmpty, "the launch image is still up")
        delivery.coverChanged(up: false)
        XCTAssertEqual(calls, [CardTag.pageCall(.mine(cardA))])
        XCTAssertEqual(delivery.route, .plain)
    }

    /// On a first run the card's address is the arrival it always was, whatever its fragment, and no secret is read.
    func testAFirstRunIsTheArrivalAsBefore() {
        let rig = Rig(owned: owned)
        rig.delivery.firstRun = true
        var arrivals: [Arrival] = []
        rig.delivery.askArrival = { found, done in arrivals.append(found); done("keep") }
        rig.delivery.received(url("https://getfoxy.io/card#" + CardTag.fragment(c: bytes(c1), random: bytes("0123456789abcdeffedcba9876543210"))))
        XCTAssertEqual(arrivals.first, .card)
        XCTAssertEqual(rig.secretsRead, 0)
        XCTAssertEqual(rig.delivery.route, .plain)
    }
}
