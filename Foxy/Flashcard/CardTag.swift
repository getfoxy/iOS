import CryptoKit
import Foundation

/// Where a card's address sends the person, read from the address's fragment: a hint, never a fact.
///
/// A Cashu Card 2.3 with the rotating tag answers a phone's background read with
/// `https://getfoxy.io/card#new` while it has no owner (or no record), and with
/// `https://getfoxy.io/card#<R><M>` once it is set up: R sixteen fresh random bytes for each
/// read, M the first eight bytes of HMAC-SHA256(k, R), k = SHA-256("CashuCard/tag-address" || c), c the
/// owner's secret for that card. Both are lowercase hex, 48 characters in all. Only the phone
/// that keeps that card's c can tell M from noise, so to everybody else each read is new random
/// bytes and the card cannot be followed by its address.
///
/// The phone uses it to choose the first screen, and for nothing else:
///
///   `new`     `#new`: the card's set-up (the phone's sheet, the card read, its set-up);
///   `mine`    M is right for one of the cards whose c this phone keeps: that card's screen as last seen;
///   `other`   a well-formed R and M that no card here answers to, every card of this phone's tried: SET AMOUNT,
///             someone paying this phone (where one may have gone untried, the address is `plain` instead);
///   `plain`   no fragment, or anything else (another length, upper case, percent signs, a query, text): what the
///             card's address has always done, the card's screen and the phone's sheet.
///
/// Nothing is kept, claimed or written because of it, and the card read that follows decides everything about money
/// and ownership. A fragment copied from an earlier read opens the same screen again (a replay): there is nothing to
/// gain from that, since the screen is the owner's own and the card itself is read before anything moves.
///
/// The work is bounded before any of it is done: the fragment's length is checked first, and at most `mostCards`
/// cards are tried (the cards MY CARDS lists as this phone's now, newest seen first: never the keys of cards reset or
/// handed on, which the keychain keeps for take-backs), each with the same work whether it matched or not, and the eight bytes compared in constant
/// time. Nothing of the fragment, the key or the card that matched is logged. Nothing here touches the keychain,
/// NFC or the web view, so it is tested on its own (tools/nativetests, FoxyCardTap).
enum CardTag {
    /// The label the tag key is made under.
    static let label = Array("CashuCard/tag-address".utf8)
    /// The random part and the check, in bytes.
    static let randomBytes = 16
    static let macBytes = 8
    /// The fragment of a set-up card: lowercase hex of R then M.
    static var fragmentLength: Int { 2 * (randomBytes + macBytes) }
    /// The fragment of a card with no owner.
    static let newFragment = "new"
    /// The most cards whose keys are tried for one address.
    static let mostCards = 32

    enum Route: Equatable {
        case plain
        case new
        case other
        /// The card's key, 33 bytes as lowercase hex (66 characters, 02 or 03 first).
        case mine(String)
    }

    /// A card this phone owns: its key (lowercase hex, as the page names it) and its c (32 bytes).
    struct Owned {
        let card: String
        let c: [UInt8]
    }

    /// What the fragment is, before any card is looked at.
    enum Shape: Equatable {
        case plain
        case new
        case tagged(random: [UInt8], mac: [UInt8])
    }

    /// The fragment as the tag wrote it, read from the address as it was handed over, letter by letter: the address must
    /// be exactly `https://getfoxy.io/card#…` or `https://getfoxy.io/card/#…` (a query makes it plain: the tag writes
    /// none), and what follows `#` either `new` or 48 lowercase hex characters. Anything else, of any length, is plain.
    /// The caller has already found it to be the card's address (CardAddress.isCard).
    static func shape(of url: URL?) -> Shape {
        guard let url else { return .plain }
        let text = Array(url.absoluteString.utf8)
        let head = Array((CardAddress.scheme + "://" + CardAddress.host + CardAddress.path).utf8)
        guard text.count > head.count, text.count <= head.count + 2 + fragmentLength else { return .plain }
        var at = head.count
        if text[at] == UInt8(ascii: "/") { at += 1 }
        guard at < text.count, text[at] == UInt8(ascii: "#") else { return .plain }
        let frag = Array(text[(at + 1)...])
        if frag == Array(newFragment.utf8) { return .new }
        guard frag.count == fragmentLength, let bytes = hexBytes(frag) else { return .plain }
        return .tagged(random: Array(bytes[0..<randomBytes]), mac: Array(bytes[randomBytes...]))
    }

    /// Lowercase hex to bytes; nil for anything that is not lowercase hex of an even length.
    static func hexBytes(_ chars: [UInt8]) -> [UInt8]? {
        guard chars.count % 2 == 0 else { return nil }
        func nibble(_ c: UInt8) -> UInt8? {
            switch c {
            case UInt8(ascii: "0")...UInt8(ascii: "9"): return c - UInt8(ascii: "0")
            case UInt8(ascii: "a")...UInt8(ascii: "f"): return c - UInt8(ascii: "a") + 10
            default: return nil
            }
        }
        var out: [UInt8] = []
        out.reserveCapacity(chars.count / 2)
        var i = 0
        while i < chars.count {
            guard let hi = nibble(chars[i]), let lo = nibble(chars[i + 1]) else { return nil }
            out.append(hi << 4 | lo)
            i += 2
        }
        return out
    }

    /// k = SHA-256("CashuCard/tag-address" || c).
    static func key(c: [UInt8]) -> [UInt8] {
        Array(SHA256.hash(data: label + c))
    }

    /// M = the first eight bytes of HMAC-SHA256(k, R).
    static func mac(key: [UInt8], random: [UInt8]) -> [UInt8] {
        Array(Array(HMAC<SHA256>.authenticationCode(for: random, using: SymmetricKey(data: key))).prefix(macBytes))
    }

    /// The fragment a card with this c would write for R: what the tests make, and what the card makes.
    static func fragment(c: [UInt8], random: [UInt8]) -> String {
        var k = key(c: c)
        defer { wipe(&k) }
        return (random + mac(key: k, random: random)).map { String(format: "%02x", $0) }.joined()
    }

    /// Whether two byte strings are equal, in time that depends on their length only.
    static func same(_ a: [UInt8], _ b: [UInt8]) -> Bool {
        guard a.count == b.count else { return false }
        var diff: UInt8 = 0
        for i in 0..<a.count { diff |= a[i] ^ b[i] }
        return diff == 0
    }

    static func wipe(_ bytes: inout [UInt8]) {
        for i in bytes.indices { bytes[i] = 0 }
    }

    /// A card's key as the page names it: 33 bytes, lowercase hex, 02 or 03 first.
    static func isCardKey(_ text: String) -> Bool {
        let chars = Array(text.utf8)
        guard chars.count == 66, hexBytes(chars) != nil else { return false }
        return text.hasPrefix("02") || text.hasPrefix("03")
    }

    /// The cards to try for a tagged address: those MY CARDS lists as this phone's now, newest seen first, with their c, and
    /// whether any card of this phone's may have gone untried (more than `mostCards` listed, or one with no c kept, as after a
    /// restore from the words, or one whose c could not be read). An address none of them answers is then not taken for
    /// somebody else's card: it is the plain address, today's tap, and the card read that follows says whose it is.
    struct Mine {
        let owned: [Owned]
        let unsure: Bool
        init(owned: [Owned], unsure: Bool) { self.owned = owned; self.unsure = unsure }
    }

    /// The route for the card's address, with cards whose every one is known to have been tried.
    static func route(_ url: URL?, owned: () -> [Owned]) -> Route {
        route(url, mine: { Mine(owned: owned(), unsure: false) })
    }

    /// The route for the card's address. `mine` is asked only for a tagged fragment, and at most `mostCards` of what it
    /// gives are tried, every one of them in full, whichever matched. A card's key that is not one is never told to the page.
    /// No match is `other` (SET AMOUNT) only when every card of this phone's was tried; otherwise it is `plain`.
    static func route(_ url: URL?, mine: () -> Mine) -> Route {
        switch shape(of: url) {
        case .plain: return .plain
        case .new: return .new
        case .tagged(let random, let mac):
            let cards = mine()
            var found: String?
            for one in cards.owned.prefix(mostCards) {
                guard one.c.count == 32, isCardKey(one.card) else { continue }
                var k = key(c: one.c)
                let ok = same(self.mac(key: k, random: random), mac)
                wipe(&k)
                if ok && found == nil { found = one.card }
            }
            if let found { return .mine(found) }
            return cards.unsure || cards.owned.count > mostCards ? .plain : .other
        }
    }

    /// What the page is told for a route: the plain one is CardAddress.pageCall, unchanged; the others name the route and,
    /// for `mine`, the card's key, checked above to need no quoting.
    static func pageCall(_ route: Route) -> String {
        let call = "window.FoxyWallet && window.FoxyWallet._cardTapped && window.FoxyWallet._cardTapped"
        switch route {
        case .plain: return CardAddress.pageCall
        case .new: return call + "('new')"
        case .other: return call + "('other')"
        case .mine(let card): return isCardKey(card) ? call + "('mine', '\(card)')" : CardAddress.pageCall
        }
    }
}
