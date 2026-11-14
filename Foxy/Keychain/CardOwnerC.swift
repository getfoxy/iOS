import CryptoKit
import Foundation

/// The card's c from the owner's words (Cashu Card 2.3, SET_OWNER P1 = 1).
///
/// A card's c is the secret every date's keys are drawn from (P + t·G, R + u·G). A card claimed with the owner's c takes it
/// from the owner's s, which only these words make:
///
///     s = HMAC-SHA256(the 64-byte BIP-39 seed, "CashuCard/c" || 00 || P)       P the card's key, 33 bytes
///     c = SHA-256("CashuCard/c" || s || n)                                       n the card's count of owners' c taken, 4 bytes, from 1
///
/// so a phone restored from the words works out the c of every card that took it, with no card. s never leaves this side: the
/// page is given s sealed to the card's PIN key Q (the envelope the card opens) and the sixteen bytes that check it, and asks here
/// which n a c the card gave back is (none: a c the card was given by somebody else, which nothing is locked to).
///
/// The envelope: E = e·G (65, uncompressed, for this one message), then s XOR block 1, then block 0's first sixteen bytes, where
/// block i = SHA-256("CashuCard/c" || i || x(e·Q) || E [|| the 32 sealed bytes, for block 0]). Q is the card's PIN key, which the
/// card key signs (BIP-340, over SHA-256("CashuCard/pinkey" || Q)): checked here before anything is sealed to it, so a page that
/// had been got at cannot have s sealed to a key of its own. The vector is the card program's spec/vectors/owner-c.json.
extension CardOwner {
    static let cLabel = Array("CashuCard/c".utf8)
    static let pinKeyLabel = Array("CashuCard/pinkey".utf8)

    /// The most n a c is tried at: a card takes one owner's c at each claim and hand-over, so a card's n is small.
    static let mostCNumber: UInt32 = 256

    /// s for the card whose key is `cardKey`. The caller wipes it.
    static func ownerS(seed: NUT13.Seed, cardKey: [UInt8]) -> [UInt8] {
        Array(HMAC<SHA256>.authenticationCode(for: cLabel + [0x00] + cardKey, using: seed.key))
    }

    /// c = SHA-256("CashuCard/c" || s || n).
    static func ownerC(s: [UInt8], n: UInt32) -> [UInt8] {
        let count = [UInt8(n >> 24 & 0xff), UInt8(n >> 16 & 0xff), UInt8(n >> 8 & 0xff), UInt8(n & 0xff)]
        return Array(SHA256.hash(data: cLabel + s + count))
    }

    /// The sixteen bytes a claim or hand-over ends with: SHA-256("CashuCard/c" || s), the first sixteen.
    static func cCheck(s: [UInt8]) -> [UInt8] {
        Array(Array(SHA256.hash(data: cLabel + s)).prefix(16))
    }

    /// The n from 1 to `mostCNumber` whose c is `c`, or nil.
    static func cNumber(s: [UInt8], c: [UInt8]) -> UInt32? {
        guard c.count == 32 else { return nil }
        var n: UInt32 = 1
        while n <= mostCNumber {
            if ownerC(s: s, n: n) == c { return n }
            n += 1
        }
        return nil
    }

    /// Whether `sig` (64 bytes) is the card key's BIP-340 signature over SHA-256("CashuCard/pinkey" || `pinKey`).
    static func pinKeySigned(cardKey: [UInt8], pinKey: [UInt8], sig: [UInt8]) -> Bool {
        guard isCardKey(cardKey), isCardKey(pinKey), sig.count == 64 else { return false }
        let digest = Array(SHA256.hash(data: pinKeyLabel + pinKey))
        return (try? NUT13.withContext { NUT13.schnorrVerified(digest: digest, key: cardKey, sig: sig, $0) }) ?? false
    }

    /// The envelope for `s`, sealed to the PIN key `pinKey` (compressed): E (65) || s XOR block 1 (32) || block 0's first sixteen.
    /// `e`, where given (a test's vector), is the one-message key; otherwise a fresh one. Throws for a PIN key that is no key.
    static func envelope(s: [UInt8], pinKey: [UInt8], e given: [UInt8]? = nil) throws -> [UInt8] {
        guard s.count == 32, isCardKey(pinKey) else { throw NUT13.Failure.invalidKey }
        return try NUT13.withContext { ctx in
            var e = [UInt8](repeating: 0, count: 32)
            defer { NUT13.wipe(&e) }
            if let given {
                guard given.count == 32 else { throw NUT13.Failure.invalidKey }
                e = given
            } else {
                repeat {
                    guard SecRandomCopyBytes(kSecRandomDefault, 32, &e) == errSecSuccess else { throw NUT13.Failure.platform }
                } while !NUT13.isSecretKey(e, ctx)
            }
            let E = try NUT13.uncompressedPoint(of: e, ctx)
            var shared = try NUT13.multiply(point: pinKey, by: e, ctx)
            defer { NUT13.wipe(&shared) }
            let x = Array(shared[1..<33])
            func block(_ i: UInt8, _ more: [UInt8]) -> [UInt8] {
                Array(SHA256.hash(data: cLabel + [i] + x + E + more))
            }
            let one = block(1, [])
            let sealed = zip(s, one).map { $0 ^ $1 }
            let tag = Array(block(0, sealed).prefix(16))
            return E + sealed + tag
        }
    }

    /// cardOwnerC's three shapes: the envelope and check for a card's PIN key, which n a c is, and the c of an n (a phone restored
    /// from the words, whose keychain holds no c for a card it claimed: what `CardSecrets` keeps is a cache of this).
    enum CRequest: Equatable {
        case seal(card: [UInt8], pinKey: [UInt8], sig: [UInt8])
        case find(card: [UInt8], c: [UInt8])
        case derive(card: [UInt8], n: UInt32)

        var card: [UInt8] {
            switch self {
            case .seal(let card, _, _), .find(let card, _), .derive(let card, _): return card
            }
        }

        /// Whether the card must be the one held in this tap: the envelope and the check of a c the card gave, yes; the c of an n,
        /// which the page holds anyway once it reads the card, no.
        var needsCard: Bool {
            if case .derive = self { return false }
            return true
        }
    }

    /// cardOwnerC {key, pinKey, pinSig}, {key, c} or {key, n}: the card's key (66 hex); the PIN key (66 hex) and the card key's
    /// signature over it (128 hex), checked here; or a c (64 hex); or an n from 1 to `mostCNumber`. Nothing else.
    static func cRequest(_ body: [String: Any]) -> CRequest? {
        guard let card = key(from: body["key"]) else { return nil }
        if let given = body["n"] {
            guard body["c"] == nil, body["pinKey"] == nil, body["pinSig"] == nil, let number = given as? NSNumber,
                  CFGetTypeID(number) != CFBooleanGetTypeID(), let n = UInt32(exactly: number.doubleValue),
                  n >= 1, n <= mostCNumber else { return nil }
            return .derive(card: card, n: n)
        }
        if let text = body["c"] as? String {
            guard body["pinKey"] == nil, body["pinSig"] == nil, text.utf8.count == 64,
                  let c = try? NUT13.bytes(hex: text), c.count == 32 else { return nil }
            return .find(card: card, c: c)
        }
        guard let pinKey = key(from: body["pinKey"]), let sigText = body["pinSig"] as? String, sigText.utf8.count == 128,
              let sig = try? NUT13.bytes(hex: sigText), sig.count == 64, pinKeySigned(cardKey: card, pinKey: pinKey, sig: sig) else { return nil }
        return .seal(card: card, pinKey: pinKey, sig: sig)
    }
}
