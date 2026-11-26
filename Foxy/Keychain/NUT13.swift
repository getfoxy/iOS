import Foundation
import CryptoKit
import CommonCrypto
import Security
import CSecp256k1

/// NUT-13 deterministic secrets, derived here instead of in the page.
///
/// For NativeSeedBridge.swift's `counterReserve`, `counterReserveAt` and
/// `restoreSecrets`, in every build: the page builds outputs without holding the
/// seed. It must give the bytes cashu-ts 4.10.1 gives, byte for byte, or a
/// restore in any other wallet finds nothing: `tests/fixtures/nut13-vectors.json`
/// holds the spec's vectors and `tests/fixtures/nut13-cross.json` the bundled
/// cashu-ts's own answers, and FoxyTests/NUT13Tests.swift checks both.
///
/// The elliptic-curve step is libsecp256k1's (Vendor/secp256k1), never ours.
/// Hashes are CryptoKit's and PBKDF2 is CommonCrypto's.
enum NUT13 {
    enum Failure: Error, Equatable {
        /// Not a hex id starting 00 (16 characters) or 01 (66).
        case badKeysetId
        /// Outside 0 ..< 2^31 for a 00 keyset, or past 2^53 − 1 for a 01 one.
        case badCounter
        /// Not 12, 15, 18, 21 or 24 words, as @scure/bip39 requires.
        case badMnemonic
        /// A BIP-32 child, or an HMAC blinding factor, that is not a valid key.
        /// About 1 in 2^127 per step: an error, never a different key.
        case invalidKey
        /// PBKDF2, the random source or libsecp256k1's context failed.
        case platform
    }

    /// One counter's secret and blinding factor, 32 bytes each.
    struct Pair: Equatable {
        let secret: [UInt8]
        let blindingFactor: [UInt8]
    }

    /// The largest counter each keyset version derives. For 00 the counter is a
    /// hardened BIP-32 index, so 2^31 would wrap to another key; for 01 cashu-ts
    /// stops at JavaScript's largest exact integer, and so do we, so both sides
    /// agree on which counters exist.
    static let lastBip32Counter: UInt64 = 0x7FFF_FFFF
    static let lastHmacCounter: UInt64 = (1 << 53) - 1

    /// secp256k1's group order n, big-endian.
    static let order: [UInt8] = [
        0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFE,
        0xBA, 0xAE, 0xDC, 0xE6, 0xAF, 0x48, 0xA0, 0x3B, 0xBF, 0xD2, 0x5E, 0x8C, 0xD0, 0x36, 0x41, 0x41,
    ]

    // MARK: The seed

    /// The 64-byte BIP-39 seed. Kept as a CryptoKit key, whose storage is
    /// zeroed when it is freed; an Array would leave copies behind.
    final class Seed {
        /// Internal, not private, so FoxyTests can compare it with BIP-39's seed.
        let key: SymmetricKey

        init(bytes: [UInt8]) {
            key = SymmetricKey(data: bytes)
        }

        fileprivate init(key: SymmetricKey) {
            self.key = key
        }
    }

    /// BIP-39's `mnemonicToSeedSync(words)`: PBKDF2-HMAC-SHA512, 2048 rounds,
    /// salt "mnemonic" (no passphrase), over the NFKD form of the words. Like
    /// @scure/bip39 it splits on single spaces and checks only the word count,
    /// not the checksum: the same words give the same seed on both sides.
    ///
    /// The words arrive as a Swift String, which cannot be wiped; the UTF-8
    /// copy and the derived bytes made here are.
    static func seed(mnemonic: String) throws -> Seed {
        let nfkd = mnemonic.decomposedStringWithCompatibilityMapping
        // (by Unicode scalar, as @scure/bip39 splits: a space followed by a combining mark is one Character in Swift and still a space there; FSV-L2)
        let words = nfkd.unicodeScalars.split(separator: " ", omittingEmptySubsequences: false).count
        guard [12, 15, 18, 21, 24].contains(words) else { throw Failure.badMnemonic }
        var password = Array(nfkd.utf8)
        let salt = Array("mnemonic".utf8)
        var derived = [UInt8](repeating: 0, count: 64)
        defer {
            wipe(&password)
            wipe(&derived)
        }
        let status = password.withUnsafeBytes { pass in
            derived.withUnsafeMutableBytes { out in
                CCKeyDerivationPBKDF(
                    CCPBKDFAlgorithm(kCCPBKDF2),
                    pass.baseAddress?.assumingMemoryBound(to: CChar.self), pass.count,
                    salt, salt.count,
                    CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA512), 2048,
                    out.baseAddress?.assumingMemoryBound(to: UInt8.self), out.count)
            }
        }
        guard status == kCCSuccess else { throw Failure.platform }
        return derived.withUnsafeBytes { Seed(key: SymmetricKey(data: $0)) }
    }

    // MARK: Requests

    /// A keyset id this derives for: hex, "00" and 16 characters, or "01" and
    /// 66. Legacy base64 ids, and any other version, are refused.
    static func keysetVersion(_ keysetId: String) -> UInt8? {
        let hex = keysetId.utf8.allSatisfy { (0x30...0x39).contains($0) || (0x61...0x66).contains($0) || (0x41...0x46).contains($0) }
        guard hex else { return nil }
        if keysetId.utf8.count == 16, keysetId.hasPrefix("00") { return 0 }
        if keysetId.utf8.count == 66, keysetId.hasPrefix("01") { return 1 }
        return nil
    }

    /// A `00` keyset's BIP-32 index: the id read as a number, mod 2^31 − 1, as
    /// NUT-13 says. Different ids can share an index, and so a path and its
    /// secrets; CounterRules keeps their counters as one. Nil for anything but a
    /// `00` id.
    static func derivationIndex(_ keysetId: String) -> UInt32? {
        guard keysetVersion(keysetId) == 0, let number = UInt64(keysetId, radix: 16) else { return nil }
        return UInt32(number % 0x7FFF_FFFF)
    }

    /// Whether every counter from `start` to `start + count − 1` exists for this
    /// keyset version. The last one is checked, not only the first.
    static func countersFit(version: UInt8, start: UInt64, count: Int) -> Bool {
        guard count >= 1 else { return false }
        let last = version == 0 ? lastBip32Counter : lastHmacCounter
        let (end, overflow) = start.addingReportingOverflow(UInt64(count - 1))
        return !overflow && end <= last
    }

    /// Secrets and blinding factors for counters start ..< start + count.
    static func derive(seed: Seed, keysetId: String, start: UInt64, count: Int) throws -> [Pair] {
        guard let version = keysetVersion(keysetId) else { throw Failure.badKeysetId }
        guard countersFit(version: version, start: start, count: count) else { throw Failure.badCounter }
        if version == 1 {
            let id = try bytes(hex: keysetId)
            return try (0..<UInt64(count)).map { try hmacPair(seed: seed, keysetId: id, counter: start + $0) }
        }
        guard let keysetInt = derivationIndex(keysetId) else { throw Failure.badKeysetId }
        return try withContext { ctx in
            // m/129372'/0'/{keysetIdInt}' is the same for every counter: walked once.
            // Each key on the way is wiped once the next is made (review I2).
            var parent = try master(seed: seed, ctx)
            defer { parent.wipe() }
            for index in [129372, 0, keysetInt] as [UInt32] {
                var next = try child(parent, index | 0x8000_0000, ctx)
                swap(&parent, &next)
                next.wipe()
            }
            return try (0..<UInt64(count)).map { offset in
                var base = try child(parent, UInt32(start + offset) | 0x8000_0000, ctx)
                defer { base.wipe() }
                // children 0 and 1 hash the same public key: computed once
                let point = try publicKey(base.key, ctx)
                var secret = try child(base, 0, ctx, publicKey: point)
                var blinding = try child(base, 1, ctx, publicKey: point)
                // the keys are the answer; the chain codes are not, and go now
                NUT13.wipe(&secret.chain)
                NUT13.wipe(&blinding.chain)
                return Pair(secret: secret.key, blindingFactor: blinding.key)
            }
        }
    }

    /// counterReserve's and restoreSecrets' answer: one JSON object, the hex
    /// lowercase, in counter order.
    static func reply(keysetId: String, start: UInt64, pairs: [Pair]) -> String {
        let secrets = pairs.map { "\"" + hex($0.secret) + "\"" }.joined(separator: ",")
        let factors = pairs.map { "\"" + hex($0.blindingFactor) + "\"" }.joined(separator: ",")
        // keysetId has passed keysetVersion: hex digits only, nothing to escape
        return "{\"keysetId\":\"\(keysetId)\",\"start\":\(start),\"secrets\":[\(secrets)],\"blindingFactors\":[\(factors)]}"
    }

    // MARK: Keyset version 01: HMAC-SHA256

    /// HMAC-SHA256 keyed with the seed, over "Cashu_KDF_HMAC_SHA256" || keyset
    /// id bytes || counter (u64, big-endian) || 0x00 for the secret or 0x01 for
    /// the blinding factor, which is then reduced mod n by one subtraction.
    static func hmacPair(seed: Seed, keysetId: [UInt8], counter: UInt64) throws -> Pair {
        var message = Array("Cashu_KDF_HMAC_SHA256".utf8) + keysetId
        message += (0..<8).reversed().map { UInt8(truncatingIfNeeded: counter >> (UInt64($0) * 8)) }
        message.append(0x00)
        let secret = Array(HMAC<SHA256>.authenticationCode(for: message, using: seed.key))
        message[message.count - 1] = 0x01
        var digest = Array(HMAC<SHA256>.authenticationCode(for: message, using: seed.key))
        defer { wipe(&digest) }
        let blinding = reducedOnce(digest)
        // cashu-ts refuses r = 0 too (a 1 in 2^256 digest of 0 or n)
        guard !isZero(blinding) else { throw Failure.invalidKey }
        return Pair(secret: secret, blindingFactor: blinding)
    }

    /// x mod n for a 256-bit x, which is below 2n: x − n when x ≥ n, else x.
    /// Both are computed and one is picked with a mask, so which one does not
    /// show as a branch.
    static func reducedOnce(_ x: [UInt8]) -> [UInt8] {
        reducedOnce(x, modulo: order)
    }

    /// The same for another order above 2^255, as P-256's is (CardOwner): a
    /// 256-bit value is then below twice it, and one subtraction is all it can need.
    static func reducedOnce(_ x: [UInt8], modulo order: [UInt8]) -> [UInt8] {
        precondition(x.count == 32 && order.count == 32)
        var difference = [UInt8](repeating: 0, count: 32)
        var borrow: UInt16 = 0
        for i in (0..<32).reversed() {
            let d = UInt16(x[i]) &- UInt16(order[i]) &- borrow
            difference[i] = UInt8(truncatingIfNeeded: d)
            borrow = (d >> 15) & 1
        }
        // a borrow out of the top byte means x < n: keep x
        let keep = UInt8(truncatingIfNeeded: 0 &- borrow)
        return (0..<32).map { (x[$0] & keep) | (difference[$0] & ~keep) }
    }

    // MARK: Keyset version 00: BIP-32

    struct ExtendedKey {
        var key: [UInt8]
        var chain: [UInt8]

        /// Both halves zeroed, in place. Only the last holder of these arrays
        /// wipes the bytes: a copy that shares them is copied before it is written.
        mutating func wipe() {
            NUT13.wipe(&key)
            NUT13.wipe(&chain)
        }
    }

    /// BIP-32's master key: HMAC-SHA512 keyed "Bitcoin seed" over the seed.
    static func master(seed: Seed, _ ctx: OpaquePointer) throws -> ExtendedKey {
        var mac = seed.key.withUnsafeBytes {
            Array(HMAC<SHA512>.authenticationCode(for: $0, using: SymmetricKey(data: Array("Bitcoin seed".utf8))))
        }
        defer { wipe(&mac) }
        var master = ExtendedKey(key: Array(mac[0..<32]), chain: Array(mac[32..<64]))
        // BIP-32: a master key of 0 or ≥ n is invalid
        guard secp256k1_ec_seckey_verify(ctx, master.key) == 1 else {
            master.wipe()
            throw Failure.invalidKey
        }
        return master
    }

    /// BIP-32's CKDpriv. A hardened index hashes 0x00 || k; a normal one the
    /// compressed public key of k, which only libsecp256k1 computes.
    static func child(_ parent: ExtendedKey, _ index: UInt32, _ ctx: OpaquePointer,
                      publicKey point: [UInt8]? = nil) throws -> ExtendedKey {
        /* Every buffer libsecp256k1 reads or writes here is 32 bytes (the key, the chain), or 33 (a point given): checked, so a
         * shorter one is an error and never a read or write past its end (red team FSV-H3). */
        guard parent.key.count == 32, parent.chain.count == 32, point == nil || point?.count == 33 else { throw Failure.invalidKey }
        // 37 bytes at most, reserved first, so no append moves the private key
        // into a second buffer that is freed unwiped
        var data = [UInt8]()
        data.reserveCapacity(37)
        if index & 0x8000_0000 != 0 {
            data.append(0x00)
            data.append(contentsOf: parent.key)
        } else {
            data.append(contentsOf: try point ?? publicKey(parent.key, ctx))
        }
        data.append(contentsOf: [UInt8(truncatingIfNeeded: index >> 24), UInt8(truncatingIfNeeded: index >> 16),
                                 UInt8(truncatingIfNeeded: index >> 8), UInt8(truncatingIfNeeded: index)])
        var mac = Array(HMAC<SHA512>.authenticationCode(for: data, using: SymmetricKey(data: parent.chain)))
        var tweak = Array(mac[0..<32])
        defer {
            wipe(&data)
            wipe(&mac)
            wipe(&tweak)
        }
        // BIP-32: IL ≥ n makes this child invalid. IL = 0 is not (k + 0 = k):
        // seckey_verify refuses zero, so zero is let through here, and
        // tweak_add accepts 32 zero bytes. @scure/bip32 also refuses IL = 0; at
        // 1 in 2^256 the two cannot be told apart in practice.
        guard secp256k1_ec_seckey_verify(ctx, tweak) == 1 || isZero(tweak) else { throw Failure.invalidKey }
        var key = parent.key
        // fails only when k + IL ≡ 0 mod n, which BIP-32 also calls invalid
        guard secp256k1_ec_seckey_tweak_add(ctx, &key, tweak) == 1 else {
            wipe(&key)
            throw Failure.invalidKey
        }
        return ExtendedKey(key: key, chain: Array(mac[32..<64]))
    }

    /// The 33-byte compressed public key of a secret key.
    static func publicKey(_ key: [UInt8], _ ctx: OpaquePointer) throws -> [UInt8] {
        guard key.count == 32 else { throw Failure.invalidKey }
        var point = secp256k1_pubkey()
        guard secp256k1_ec_pubkey_create(ctx, &point, key) == 1 else { throw Failure.invalidKey }
        var out = [UInt8](repeating: 0, count: 33)
        var length = out.count
        guard secp256k1_ec_pubkey_serialize(ctx, &out, &length, &point, UInt32(SECP256K1_EC_COMPRESSED)) == 1,
              length == 33 else { throw Failure.platform }
        return out
    }

    /// A libsecp256k1 context for one request, blinded with fresh randomness
    /// before any secret key touches it, as the library asks, and freed after.
    /// One per request means no context is shared between threads.
    static func withContext<T>(_ body: (OpaquePointer) throws -> T) throws -> T {
        guard let ctx = secp256k1_context_create(UInt32(SECP256K1_CONTEXT_NONE)) else { throw Failure.platform }
        defer { secp256k1_context_destroy(ctx) }
        var blind = [UInt8](repeating: 0, count: 32)
        defer { wipe(&blind) }
        guard SecRandomCopyBytes(kSecRandomDefault, blind.count, &blind) == errSecSuccess,
              secp256k1_context_randomize(ctx, blind) == 1 else { throw Failure.platform }
        return try body(ctx)
    }

    // MARK: Bytes

    /// True for all zeros, looking at every byte whatever it finds.
    static func isZero(_ bytes: [UInt8]) -> Bool {
        bytes.reduce(0) { $0 | $1 } == 0
    }

    /// Zeroes `bytes` where they are, when nothing else holds them. An array shares its bytes with every copy of it, and
    /// a write to a shared one makes a copy first: the wipe then zeroes the copy and the original lives on in the other
    /// holder (a `Result` a value was read out of, a `let` beside the `var`). So a secret is wiped by its last holder,
    /// and handed between queues in a `HandOff`, which keeps no copy of it (red team M9.3).
    static func wipe(_ bytes: inout [UInt8]) {
        bytes.withUnsafeMutableBytes { buffer in
            guard let base = buffer.baseAddress else { return }
            _ = memset_s(base, buffer.count, 0, buffer.count)
        }
    }

    static func hex(_ bytes: [UInt8]) -> String {
        let digits = Array("0123456789abcdef".utf8)
        var out = [UInt8]()
        out.reserveCapacity(bytes.count * 2)
        for b in bytes {
            out.append(digits[Int(b >> 4)])
            out.append(digits[Int(b & 0x0F)])
        }
        return String(decoding: out, as: UTF8.self)
    }

    static func bytes(hex: String) throws -> [UInt8] {
        let chars = Array(hex.utf8)
        guard chars.count % 2 == 0 else { throw Failure.badKeysetId }
        func nibble(_ c: UInt8) throws -> UInt8 {
            switch c {
            case 0x30...0x39: return c - 0x30
            case 0x61...0x66: return c - 0x61 + 10
            case 0x41...0x46: return c - 0x41 + 10
            default: throw Failure.badKeysetId
            }
        }
        return try stride(from: 0, to: chars.count, by: 2).map { try nibble(chars[$0]) << 4 | nibble(chars[$0 + 1]) }
    }
}

/// A value handed from one queue to another with one holder at a time: `take` hands it over and keeps nothing, so
/// secrets read on the seed queue and wiped on the main queue are wiped where they are (`NUT13.wipe`). A `Result`
/// captured by the closure that carried it kept the bytes the wipe of the copy read out of it missed (red team M9.3).
final class HandOff<Value> {
    private var value: Value?
    init(_ value: Value) { self.value = value }
    /// The value, once; nil after.
    func take() -> Value? {
        defer { value = nil }
        return value
    }
}

/// A card's owner key, derived from the seed, and kept in native code.
///
/// A card is shown its owner as a P-256 public key when it is set up, and the owner
/// proves it later by signing, with the private half, what the card is asked to
/// do: its label, a number the card gave in that tap, and the value. The private
/// half is worked out here, from the seed and the card's own key, whenever it is
/// wanted, and never leaves. The page is given the owner PUBLIC key, signatures
/// for a fixed list of labels (each with the shape of value that label takes) and
/// nothing else, so a page that had been got at cannot take the key, and cannot
/// have anything signed that this list does not name: not LOCK_CARD, and not a time.
/// Restoring the twelve words on another phone makes the same key, so that phone
/// is the owner of every card this one was. The card's key is in the message, so
/// two cards of one owner have two keys.
///
/// h(counter) is HMAC-SHA256 keyed with the 64-byte BIP-39 seed, over "CashuCard/owner",
/// a zero byte, the card's 33-byte compressed public key and, from counter 1 on,
/// that counter as one more byte. d is h(0) mod n, n being P-256's order; where
/// that is 0 it is h(1) mod n, and so on. That is a 1 in 2^256 event, and the
/// loop is there so that the key is always found and never left to chance.
enum CardOwner {
    static let tag = Array("CashuCard/owner".utf8)

    /// P-256's group order n, big-endian.
    static let order: [UInt8] = [
        0xFF, 0xFF, 0xFF, 0xFF, 0x00, 0x00, 0x00, 0x00, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
        0xBC, 0xE6, 0xFA, 0xAD, 0xA7, 0x17, 0x9E, 0x84, 0xF3, 0xB9, 0xCA, 0xC2, 0xFC, 0x63, 0x25, 0x51,
    ]

    /// The nonce a card gives: 16 bytes.
    static let nonceLength = 16

    /// The longest value any label takes: SET_CARD's data with the longest mint
    /// and a design (100 bytes before the mint, 77 for it and the design's three).
    static let mostValueBytes = 180

    /// What the page may have signed: the short names of the owner's commands,
    /// and no others. The bytes signed begin with "CashuCard/" and the name, so
    /// LOCK_CARD ("CashuCard/lock") and the tag ("CashuCard/tag") are not on this
    /// list and cannot be asked for. No name is the start of another, so what was
    /// signed names its label in one way only.
    enum Label: String, CaseIterable {
        case changePin = "change-pin"
        case setLimit = "set-limit"
        case setOwner = "set-owner"
        case setCard = "set-card"
        case load
        /// RESET, card software 1.17: the card is given back to what it was in its packet, with a new key. The owner's proof is over
        /// the label and the nonce, and no value, as for load. And its let-go, card software 1.22 (RESET_CARD with P1 = 1): one opening
        /// of the card's own change given up, the proof over the label, the nonce and that opening's number, one byte from 0 to 7.
        case reset
        /// REFRESH (Cashu Card 2.3): the owner's word that a block header is the time, which sets the card's rollover count to 0. The
        /// value is the header (80 bytes), or in the owner's back form the header and 01 (81): the clock goes back to that older header.
        case refresh

        /// Whether `value` has the shape this label's command takes, which is
        /// what the card will read it as:
        ///  - change-pin: the new PIN, 4 to 8 bytes, each an ASCII digit;
        ///  - set-limit: the new limit, 4 bytes (the day's), or 8 (the day's and then
        ///    the limit on one payment), or 12 (and then the no-PIN allowance), or 13
        ///    (and then the rollover budget, 1 to 30), or 17 (and then the rate, sats per
        ///    dollar), or 18 (and then the no-PIN window's switch, 00 or 01), every
        ///    figure in the card's own unit (Cashu Card 2.3, SET_LIMIT);
        ///  - set-owner: the new owner key, 65 bytes, the first of them 04, and after it
        ///    nothing, or a Bitcoin block header (80) the card takes as its clock's anchor;
        ///    and after those, where the next owner's c is given (SET_OWNER P1 = 1 just
        ///    before), its check, 16 bytes: 65, 145, 81 or 161 in all;
        ///  - refresh: a Bitcoin block header (80), or the header and 01 (81), the back form;
        ///  - set-card: the card's record, unit (1), refund key (33), 65 bytes the card
        ///    does not read (the first of them 04, or all zeros), mint length L (1, from 1
        ///    to 77) and the mint (L bytes); and after the mint nothing, or the card's
        ///    design (3, each a capital letter or a digit, or all three zero for none). A
        ///    record with no design clears the card's, so a card that has one is sent it again;
        ///  - load: nothing;
        ///  - reset: nothing, or (the let-go) one byte, the number of an opening of change, 0 to 7, or the anchor header (80) the
        ///    card's clock is set to (an owner's reset of an empty card).
        func accepts(_ value: [UInt8]) -> Bool {
            switch self {
            case .changePin:
                return (4...8).contains(value.count) && value.allSatisfy { (0x30...0x39).contains($0) }
            case .setLimit:
                guard [4, 8, 12, 13, 17, 18].contains(value.count) else { return false }
                if value.count >= 13, !(1...30).contains(value[12]) { return false }
                if value.count == 18, value[17] > 1 { return false }
                return true
            case .setOwner:
                return [65, 145, 81, 161].contains(value.count) && value[0] == 0x04
            case .refresh:
                return value.count == 80 || (value.count == 81 && value[80] == 0x01)
            case .setCard:
                guard value.count >= 100, value[34] == 0x04 || value[34..<99].allSatisfy({ $0 == 0 }) else { return false }
                let mint = Int(value[99])
                guard (1...77).contains(mint) else { return false }
                if value.count == 100 + mint { return true }
                // or with the design after the mint: three bytes more
                guard value.count == 103 + mint else { return false }
                let design = value[(100 + mint)...]
                return design.allSatisfy { $0 == 0 } || design.allSatisfy { (0x41...0x5A).contains($0) || (0x30...0x39).contains($0) }
            case .load:
                return value.isEmpty
            case .reset:
                return value.isEmpty || (value.count == 1 && value[0] <= 7) || value.count == 80
            }
        }
    }

    /// One signature asked for, after its shape has been checked.
    struct SignRequest: Equatable {
        /// The card's compressed public key, which says whose owner key signs.
        let key: [UInt8]
        let label: Label
        let nonce: [UInt8]
        let value: [UInt8]
        /// For set-card: the lock-key index this phone derived the record's refund
        /// key at, so the key can be checked to be this phone's own (P2PK).
        var refundIndex: UInt64? = nil

        /// The shape checks again, on a request built some other way than by `CardOwner.signRequest`.
        var isWellFormed: Bool {
            CardOwner.isCardKey(key) && nonce.count == CardOwner.nonceLength && label.accepts(value)
        }
    }

    // MARK: What the phone asks before the card is held to it

    /// A new owner key for SET_OWNER is a point on P-256, the curve the card
    /// checks the owner's proofs on, and not only 65 bytes that begin 04. A card
    /// given 65 bytes that are no key could never be given an order again, by
    /// anyone; checked here, before the seed is read or anybody is asked. The
    /// value is the key, or the key and the header that anchors the card's clock.
    static func isOwnerKey(_ value: [UInt8]) -> Bool {
        [65, 145, 81, 161].contains(value.count) && value[0] == 0x04
            && (try? P256.Signing.PublicKey(x963Representation: value.prefix(65))) != nil
    }

    /* The keeper's yes, given before the card session.
     *
     * The page drives the card and reads its nonces, so a script in it could
     * have the owner key sign a reset, a new owner, a new mint or a new PIN in
     * any tap. The keeper is asked instead, in the phone's own alert, at the
     * screen where the change begins and before any card is held up: the alert
     * iOS draws during a tap sits under the card sheet, and Face ID there can
     * end the session. A yes is kept as an approval, and the owner key signs
     * only a request that matches one: */

    /// The figures a limit carries: the day's, the one payment's, the no-PIN allowance.
    enum Figure: String, CaseIterable, Codable { case day, tap, noPin }

    /// A yes to one command, before the tap.
    ///  - change-pin, reset and set-owner: the exact bytes the card will be given.
    ///  - set-card: the mint, and the units it may hold there (0 bitcoin, 1 dollars;
    ///    none named is either). The rest of a record is the card's or this phone's,
    ///    and the key its money goes back to is checked against this phone's seed
    ///    when it is signed (SeedActions.cardOwnerSign).
    ///  - set-limit: which figures the keeper set, the number each was set to (`numbers`,
    ///    as the card holds it) and whether those numbers are cents or sats (`cents`), and
    ///    which of them were set to no limit (`off`, 0 on the card, and only those). The
    ///    value signed carries each named figure's number exactly, and the alert says each
    ///    one. Every other figure in the value is held to the card's own: as it said it in
    ///    this tap, or, where a lift kept for it has it seen lifted, as it was before that
    ///    lift (`held`).
    ///  - `card`: the card it is for, where the page knows it; then no other.
    ///  - `keep`: a move to another mint whose record is written at a later tap:
    ///    kept on the phone, beside nothing else, until the card takes that record.
    ///  - `lift`: the command's tap also takes money off the card, and its limits
    ///    are lifted for that and put back after (a withdrawal, a reset of a card
    ///    with money on it, a transfer, a renewal): the yes covers that too. It is
    ///    kept apart from the command's own (`split`), as a set-limit whose only
    ///    match is a lift (`isLift`), and the limits it lifted are put back from
    ///    what the card said before it (`Lift`, `putsBack`).
    struct Approval: Codable, Equatable {
        let label: String
        let value: [UInt8]?
        let mint: [UInt8]?
        let units: [UInt8]?
        let figures: [Figure]?
        let card: [UInt8]?
        let keep: Bool
        let at: TimeInterval
        var lift: Bool? = nil
        /// set-limit: the figures the keeper set to no limit, each one of `figures`.
        var off: [Figure]? = nil
        /// set-limit: the number each of `figures` is set to, as the card holds it (0 for those in `off`).
        var numbers: [Figure: UInt32]? = nil
        /// set-limit: whether `numbers` are cents (a dollar card, or any card of software 1.23) or sats.
        var cents: Bool? = nil
        /// set-limit on a card of software 1.23: the rate the keeper was shown, sats per dollar, which the value may carry however far
        /// it is from the card's own. With no figures, the rate alone: every figure held to the card's own.
        var rate: UInt32? = nil
    }

    /// What the page is told when the owner key will not sign: no yes for it,
    /// or a record whose money would go back to a key that is not this phone's.
    static let declined = "Nothing was changed on the card."

    /// How long a yes given before the tap lasts, unless its card session ends first.
    static let approvalLife: TimeInterval = 90

    /// cardOwnerApprove {label, value | mint, units, card?, keep? | figures, lift?, rate?}: the
    /// shape each label's approval takes, and nothing else. Load is asked nothing.
    /// `lift` (true, or absent) is taken with reset, set-card and set-limit, which
    /// with it alone and no figures is the yes to a withdrawal's lift and no more.
    /// set-limit's `rate` (sats per dollar) is the rate the keeper was shown; with
    /// no figures, it is the yes to that rate alone.
    static func approval(_ body: [String: Any], at: TimeInterval) -> Approval? {
        guard let name = body["label"] as? String, let label = Label(rawValue: name), label != .load, label != .refresh else { return nil }
        var card: [UInt8]?
        if let given = body["card"] {
            guard let key = key(from: given) else { return nil }
            card = key
        }
        var lift: Bool?
        if let given = body["lift"] {
            guard let yes = given as? NSNumber, CFGetTypeID(yes) == CFBooleanGetTypeID(), yes.boolValue,
                  [.reset, .setCard, .setLimit].contains(label) else { return nil }
            lift = true
        }
        switch label {
        case .changePin, .reset, .setOwner:
            guard let text = body["value"] as? String, text.utf8.count <= 2 * mostValueBytes,
                  let value = try? NUT13.bytes(hex: text), label.accepts(value) else { return nil }
            if label == .setOwner, !isOwnerKey(value) { return nil }
            /* a yes to a reset is to the whole reset (no value) or to giving up one opening's change (its number): never the 80 bytes a
             * reset can carry, which no flow asks a yes to and whose alert would name an opening (red team 2026-11-22 H4) */
            if label == .reset, value.count > 1 { return nil }
            return Approval(label: name, value: value, mint: nil, units: nil, figures: nil, card: card, keep: false, at: at, lift: lift)
        case .setCard:
            guard let text = body["mint"] as? String, (1...77).contains(text.utf8.count),
                  text.utf8.allSatisfy({ (0x21...0x7E).contains($0) }) else { return nil }
            var units: [UInt8]?
            if let given = body["units"] {
                guard let list = given as? [String], !list.isEmpty, list.count <= 2 else { return nil }
                var out: [UInt8] = []
                for u in list {
                    switch u {
                    case "sat": out.append(0x00)
                    case "usd": out.append(0x01)
                    default: return nil
                    }
                }
                units = out
            }
            let keep = body["keep"] as? Bool ?? false
            // a move kept for a later tap is for one card, named
            if keep, card == nil { return nil }
            return Approval(label: name, value: nil, mint: Array(text.utf8), units: units, figures: nil, card: card, keep: keep, at: at, lift: lift)
        case .setLimit:
            // the rate shown, where one is: a whole number of sats per dollar the card can hold
            var rate: UInt32?
            if let given = body["rate"] {
                guard let n = given as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(),
                      let whole = UInt32(exactly: n.doubleValue), n.doubleValue == Double(whole),
                      (rateLowest...rateHighest).contains(whole) else { return nil }
                rate = whole
            }
            // the rate alone: no figure the keeper sets, nothing lifted (a lift alone names no rate), every figure the card's own
            if let rate, body["figures"] == nil {
                guard lift == nil, body["off"] == nil, body["numbers"] == nil, body["unit"] == nil else { return nil }
                var out = Approval(label: name, value: nil, mint: nil, units: nil, figures: nil, card: card, keep: false, at: at)
                out.rate = rate
                return out
            }
            // the lift alone: no figure the keeper sets
            if lift == true, body["figures"] == nil {
                guard body["off"] == nil else { return nil }
                return Approval(label: name, value: nil, mint: nil, units: nil, figures: nil, card: card, keep: false, at: at, lift: true)
            }
            guard let list = body["figures"] as? [String], !list.isEmpty, list.count <= 3 else { return nil }
            var figures: [Figure] = []
            for f in list {
                guard let figure = Figure(rawValue: f), !figures.contains(figure) else { return nil }
                figures.append(figure)
            }
            // the figures set to no limit: each one of those set, named once
            var off: [Figure]?
            if let given = body["off"] {
                guard let names = given as? [String], names.count <= figures.count else { return nil }
                var none: [Figure] = []
                for f in names {
                    guard let figure = Figure(rawValue: f), figures.contains(figure), !none.contains(figure) else { return nil }
                    none.append(figure)
                }
                off = none.isEmpty ? nil : none
            }
            // the number each figure set is set to, and no other: a whole number the card can hold, 0 exactly where it is set to none
            guard let given = body["numbers"] as? [String: Any], given.count == figures.count else { return nil }
            var numbers: [Figure: UInt32] = [:]
            for figure in figures {
                guard let n = given[figure.rawValue] as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(),
                      let whole = UInt32(exactly: n.doubleValue), n.doubleValue == Double(whole) else { return nil }
                guard (whole == 0) == (off ?? []).contains(figure) else { return nil }
                numbers[figure] = whole
            }
            // and what they are counted in: cents or sats
            guard let unit = body["unit"] as? String, unit == "usd" || unit == "sat" else { return nil }
            var out = Approval(label: name, value: nil, mint: nil, units: nil, figures: figures, card: card, keep: false, at: at, lift: lift, off: off)
            out.numbers = numbers
            out.cents = unit == "usd"
            out.rate = rate
            return out
        case .load, .refresh:
            return nil
        }
    }

    /// What a yes is kept as: the command's own approval with no lift in it, and,
    /// where it named one, a set-limit approval that matches a lift and nothing
    /// else (`isLift`), for the same card. A yes to the lift alone is that one.
    static func split(_ approval: Approval) -> [Approval] {
        guard approval.lift == true else { return [approval] }
        let lift = Approval(label: Label.setLimit.rawValue, value: nil, mint: nil, units: nil, figures: nil,
                            card: approval.card, keep: false, at: approval.at, lift: true)
        if approval.label == Label.setLimit.rawValue && approval.figures == nil { return [lift] }
        var own = approval
        own.lift = nil
        return [own, lift]
    }

    /// What the card itself said in this tap, as the phone carried its answers:
    /// its limits (GET_INFO) and its record's unit and mint (its record).
    struct Seen: Equatable {
        var limits: [Figure: UInt32]?
        var unit: UInt8?
        var mint: [UInt8]?
        /// The card said it had no owner in this tap: this tap is its set-up, and the owner it has now is this phone.
        var unowned = false
        /// The owner's grant (ALLOW_LOAD) was answered 9000 in this tap: a quick card says its limit on one payment only after it.
        var granted = false
        /// The card's key, as it gave it in this tap (GET_KEY): what is signed is for this card and no other.
        var key: [UInt8]?
        /// A record signed in this tap against a move kept for this card: the move is done with when the card answers 9000 to it.
        var moveSigned: [UInt8]?
        /// The card's key, when it gave it in this tap, was one this phone had already seen take an owner. Nothing signs on a card's
        /// "no owner" any more (`signsUnasked`), whatever this says: a phone restored from the words has no such list.
        var setUpBefore = false
        /// The rate the card holds as this tap knows it, sats per dollar, 0 for none: the one it said (card software 1.23, said to its
        /// owner's grant alone), or the one signed after it in this tap (`seen(after:)`). What is asked next is held within half and
        /// twice of it (`rateKept`), as well as within 10% of the rate agreed (`rateAgreed`).
        var rate: UInt32?
        /// The rate the card itself said in this tap (GET_INFO), never moved by what is signed after it: what is taken as agreed for a
        /// card with none kept (`seedsAgreed`), and the one card with none agreed that may be written none (`rateAgreed`).
        var said: UInt32?
        /// A rate was signed in this tap: what the card says after it is never taken as agreed (the keeper's 2026-11-19 rule).
        var rateSigned = false
        /// The card key this phone signed a reset for in this tap (against the keeper's yes): only a RESET_CARD answered 9000 after it lets
        /// the phone forget that card's set-up and its agreed rate (`dropsAtReset`).
        var resetSigned: [UInt8]?
        /// The card's rollover budget (its record, GET_CARD byte 77, 00 read as the default 7) and its no-PIN window's switch (byte 87),
        /// as it said them in this tap (Cashu Card 2.3): a limit written with nobody asked carries them as they are.
        var budget: UInt8?
        var window: UInt8?
        /// The card said in this tap that it has an owner (GET_INFO byte 16): a REFRESH is signed only for such a card, held.
        var owned = false
        /// The holder's numbers a SET_LIMIT_PIN answered 9000 in this tap's set-up (its value, the phone's own command), held here and
        /// pegged only once the card takes this phone as its owner, and only for a card that proved its key (`pegsAtClaim`). A device
        /// that gives another card's key and says "no owner" pegs nothing for that card (red team 2026-11-23 H3).
        var heldPegs: [UInt8]?
        /// The card proved in this tap that it holds `key` (AUTH answered, its signature checked here: `authProved`).
        var proved = false
        /// The sixteen random bytes this phone handed the page for this tap's AUTH (cardAuthNonce), used once: an AUTH proves the
        /// card's key only over these, never over bytes the page chose (external audit 2026-11-23, B3-H7).
        var authNonce: [UInt8]?
        /// A record (SET_CARD) and a limit (SET_LIMIT) this phone signed in this tap, held until the card answers 9000 to it: then the
        /// unit and mint, or the budget and switch, it carries are what the peg keeps for the card (FOXY-HIGH-16).
        var recordSigned: [UInt8]?
        var limitSigned: [UInt8]?
    }

    /// What this phone keeps of a card after a SELECT of its applet (NFC-H1). A card chosen again drops its owner's grant
    /// (the applet holds it CLEAR_ON_DESELECT) and answers its limit on one payment as 0 to anyone without it, which is "no
    /// limit" on the card. Kept as granted, that masked 0 was read as the card's own figure (`limitsSeen`), and a SET_LIMIT
    /// with the limit off then matched it and signed with nobody asked. So the grant and the limits it showed go; the card's
    /// key stays, since the same card is still in the field and its key is not asked again (`cardLook`). A SELECT the card
    /// refused leaves nothing of this tap's card.
    static func seenAfterSelect(_ seen: Seen, chosen: Bool) -> Seen {
        guard chosen else { return Seen() }
        var after = seen
        after.granted = false
        after.limits = nil
        return after
    }

    /// Whether a GET_INFO answer (29, 30, 42, 43, 51, 55 or 59 bytes) says the card has no owner: byte 16.
    static func unownedSeen(_ answer: [UInt8]) -> Bool {
        [29, 30, 42, 43, 51, 55, 59].contains(answer.count) && answer[16] == 0
    }

    /// Whether a GET_INFO answer says the card has an owner: byte 16.
    static func ownedSeen(_ answer: [UInt8]) -> Bool {
        [29, 30, 42, 43, 51, 55, 59].contains(answer.count) && answer[16] == 1
    }

    /// A card's limits from its GET_INFO answer of 42 bytes (P1 = 1), 43 (P1 = 2), 51
    /// (P1 = 3), 55 (P1 = 4, card software 1.25: the 51 and four more) or 59 (P1 = 4,
    /// a card of 2.3: the 55, its profiles and its loads left today), the status bytes
    /// off: the day's at 12, the one payment's at 30 and the no-PIN allowance at 34,
    /// four bytes each, as the page reads them (build/wallet/08a-flashcard.js,
    /// cardInfoOf). A quick card (byte 6, bit 16) says its limit on one payment only
    /// to its owner's grant, given in this tap (`granted`), and 0 to anyone else: read
    /// before it, that figure is not known and is left out. From 29 or 30 bytes, the
    /// day's alone, and only from a card before 1.3, which has no limit on one
    /// payment: a later card answers P1 = 0 with thirty bytes that say nothing of it.
    /// Nil for any other answer.
    static func limitsSeen(_ answer: [UInt8], granted: Bool) -> [Figure: UInt32]? {
        func u32(_ i: Int) -> UInt32 { answer[i..<(i + 4)].reduce(0) { $0 << 8 | UInt32($1) } }
        switch answer.count {
        case 29, 30:
            guard answer[0] == 0 || (answer[0] == 1 && answer[1] < 3) else { return nil }
            return [.day: u32(12)]
        case 42, 43, 51, 55, 59:
            var out: [Figure: UInt32] = [.day: u32(12), .noPin: u32(34)]
            if granted || answer[6] & 16 == 0 { out[.tap] = u32(30) }
            return out
        default:
            return nil
        }
    }

    /// The rate in a card's GET_INFO answer of 51 or 55 bytes (P1 = 3 or 4, card software 1.23 and on), bytes 44 to 47, as the
    /// page reads it (cardInfoOf), 0 where the card has none. The card says it to its owner, after its grant in this tap
    /// (`granted`), and zeros to anyone else: read before the grant, it is not said. Nil for any other answer.
    static func rateSeen(_ answer: [UInt8], granted: Bool) -> UInt32? {
        guard granted, answer.count == 51 || answer.count == 55 || answer.count == 59 else { return nil }
        return answer[44..<48].reduce(0) { $0 << 8 | UInt32($1) }
    }

    /// The keeper's rule for a card's rate (2026-11-19, "10% everywhere"): every limit the phone signs that carries a rate carries one
    /// whose price (dollars for one bitcoin, 100,000,000 / rate) is within 10% of the price the keeper last agreed to for that card
    /// (`Peg.rate`), the card's own included, up or down. That holds for the rate written at a visit with nobody asked, a lift, its
    /// put-back and a yes to limits that named no rate. Further off needs the keeper's yes to that rate, whose alert names it in dollars
    /// for one bitcoin (`rateWords`), and which becomes the rate agreed once signed.
    static let priceTenthsLow: UInt64 = 9, priceTenthsHigh: UInt64 = 11

    /// Whether the price `rate` means is within 10% of the price `agreed` means: agreed price x 0.9 <= price <= agreed price x 1.1, so
    /// agreed / 1.1 <= rate <= agreed / 0.9, worked out exactly in whole numbers (rate x 11 >= agreed x 10 and rate x 9 <= agreed x 10, in
    /// 64 bits, which no 32-bit rate overflows): nothing is rounded. No rate agreed (0) holds nothing within it.
    static func rateWithin(_ rate: UInt32, of agreed: UInt32) -> Bool {
        guard agreed > 0 else { return false }
        let r = UInt64(rate), a = UInt64(agreed) * 10
        return r * priceTenthsHigh >= a && r * priceTenthsLow <= a
    }

    /// The rates a yes may name, sats per dollar: those of the prices the page's own price check takes, $5,000 to $1,000,000 for one
    /// bitcoin (20,000 to 100 sats a dollar). A yes to any other is refused before it is asked, so the alert never names a price no one
    /// could have meant ("$0", "$1").
    static let rateLowest: UInt32 = 100, rateHighest: UInt32 = 20_000

    /// Whether `rate` is within half and twice `card`, the rate the card holds as this tap knows it. A card that holds none (0) is near
    /// no rate but none.
    static func rateNear(_ rate: UInt32, _ card: UInt32) -> Bool {
        guard card > 0 else { return rate == 0 }
        return UInt64(rate) * 2 >= UInt64(card) && UInt64(rate) <= UInt64(card) * 2
    }

    /// The rate a limit of 17 or 18 bytes carries (bytes 13 to 16); nil for a shorter one, which carries none. (A card before 2.3
    /// took sixteen bytes with the rate last; no card this phone talks to does.)
    static func rateOf(_ value: [UInt8]) -> UInt32? {
        guard value.count == 17 || value.count == 18 else { return nil }
        return value[13..<17].reduce(0) { $0 << 8 | UInt32($1) }
    }

    /// The rollover budget a limit of 13 bytes or more carries (byte 12); nil for a shorter one.
    static func budgetOf(_ value: [UInt8]) -> UInt8? { value.count >= 13 ? value[12] : nil }

    /// The no-PIN window's switch a limit of 18 bytes carries (byte 17); nil for a shorter one.
    static func windowOf(_ value: [UInt8]) -> UInt8? { value.count == 18 ? value[17] : nil }

    /// Whether the budget and the switch a limit carries are the card's own: as kept for it (`Peg.budget`, `Peg.window`), or, where
    /// none is kept, as it said them in this tap. A limit that carries none leaves them as they are. One neither kept nor said holds
    /// nothing.
    /// The tap's own budget and switch count only from a card that proved its key in it (`trusted`), on every path, the keeper's yes
    /// and a lift among them: an unproved device's answer never stands in for what is kept (review of FOXY-HIGH-16, R3).
    static func settingsKept(_ request: SignRequest, seen: Seen, pegs: [Peg] = []) -> Bool {
        let seen = trusted(seen)
        let peg = pegs.first(where: { $0.card == request.key })
        if let budget = budgetOf(request.value), budget != (peg?.budget ?? seen.budget) { return false }
        if let window = windowOf(request.value), window != (peg?.window ?? seen.window) { return false }
        return true
    }

    /// What a tap's own answers stand for when nobody is asked: all of them where the card proved its key in this tap (AUTH over
    /// this tap's native nonce), and where it did not, nothing of its record (GET_CARD's unit, mint, budget and switch). An unproved
    /// device's record is never what a signature with nobody asked is held to; the peg kept for the card is (neon audit
    /// 2026-11-25, FOXY-HIGH-16).
    static func trusted(_ seen: Seen) -> Seen {
        guard !seen.proved else { return seen }
        var out = seen
        out.unit = nil; out.mint = nil; out.budget = nil; out.window = nil
        return out
    }

    /// The card's unit and mint as kept for it (`Peg.unit`, `Peg.mint`, pinned together), or, where none is kept, as it said them
    /// in this tap (`seen`, which for a signature with nobody asked is `trusted`).
    static func recordHeld(_ card: [UInt8], seen: Seen, pegs: [Peg]) -> (unit: UInt8, mint: [UInt8])? {
        if let peg = pegs.first(where: { $0.card == card }), let unit = peg.unit, let mint = peg.mint { return (unit, mint) }
        guard seen.key == card, let unit = seen.unit, let mint = seen.mint else { return nil }
        return (unit, mint)
    }

    /// The peg for a card that proved its key in this tap, with its record (unit and mint together), its rollover budget and its
    /// no-PIN switch kept where the peg had none of them yet: what a later signature with nobody asked is held to, whatever a later
    /// tap's record says (FOXY-HIGH-16). Nil where nothing is added, the card did not prove its key, or the pegs kept are full.
    static func recordAdopted(card: [UInt8], seen: Seen, pegs: [Peg]) -> Peg? {
        guard seen.proved, seen.owned, seen.key == card else { return nil }
        let was = pegs.first(where: { $0.card == card })
        guard was != nil || pegs.count < mostPegs else { return nil }
        var peg = was ?? Peg(card: card)
        if peg.unit == nil || peg.mint == nil, let unit = seen.unit, let mint = seen.mint { peg.unit = unit; peg.mint = mint }
        if peg.budget == nil, let budget = seen.budget { peg.budget = budget }
        if peg.window == nil, let window = seen.window { peg.window = window }
        return peg == (was ?? Peg(card: card)) ? nil : peg
    }

    /// The rate the keeper last agreed to for `card` (`Peg.rate`), 0 for none kept.
    static func agreedRate(_ card: [UInt8], pegs: [Peg]) -> UInt32 {
        pegs.first(where: { $0.card == card })?.rate ?? 0
    }

    /// Whether a limit's rate is near the one the card holds as this tap knows it (`rateNear`): none carried, or one within half and
    /// twice of `seen.rate`. A card that said no rate in this tap holds nothing near.
    static func rateKept(_ request: SignRequest, seen: Seen) -> Bool {
        guard let rate = rateOf(request.value) else { return true }
        guard let held = seen.rate else { return false }
        return rateNear(rate, held)
    }

    /// Whether a limit's rate is one the keeper agreed to for this card holds (the keeper's rule of 2026-11-19, "10% everywhere"):
    /// none carried, or one within 10% of the rate the keeper last agreed to (`Peg.rate`, `rateWithin`). The card's own rate is no
    /// exception: one more than 10% from the agreed rate (a card walked before this rule) waits for the keeper's yes to a rate, whose
    /// alert names it, like any other. With no rate agreed, only a card that said it holds none may be written none.
    static func rateAgreed(_ request: SignRequest, seen: Seen, pegs: [Peg]) -> Bool {
        guard let rate = rateOf(request.value) else { return true }
        let agreed = agreedRate(request.key, pegs: pegs)
        guard agreed > 0 else { return rate == 0 && seen.said == 0 }
        return rateWithin(rate, of: agreed)
    }

    /// Both (`rateKept`, `rateAgreed`): what every rate signed without a yes that named it is held to, unasked, in a lift, in its
    /// put-back, and in a yes to figures that named no rate.
    static func rateHeld(_ request: SignRequest, seen: Seen, pegs: [Peg]) -> Bool {
        rateKept(request, seen: seen) && rateAgreed(request, seen: seen, pegs: pegs)
    }

    /// The card as it will be once it takes a limit just signed: its figures and its
    /// rate in the value, every other as it said it. So a lift is seen as lifted, and a
    /// second lift before it is put back is no lift (`isLift`). A rate signed is never
    /// taken as agreed (`rateSigned`, `seedsAgreed`), and what is asked after it is held
    /// within 10% of the agreed rate all the same (`rateAgreed`).
    static func seen(after request: SignRequest, _ seen: Seen) -> Seen {
        guard request.label == .setLimit else { return seen }
        var out = seen
        if let rate = rateOf(request.value) {
            out.rate = rate
            out.rateSigned = true
        }
        guard var limits = seen.limits else { return out }
        for (figure, number) in figures(request.value) { limits[figure] = number }
        out.limits = limits
        return out
    }

    /// A lift: the limits taken off for the money the tap takes off the card. The
    /// day's figure 0, and the one payment's 0, carried wherever the card said one;
    /// the no-PIN allowance (where the value carries it) as the card said it; no
    /// figure the card did not say; a rate near the card's and within 10% of the one
    /// agreed (`rateHeld`: the lift's yes names none); and a card that said in this
    /// tap that it has a limit to lift. Nothing else is a lift.
    static func isLift(_ request: SignRequest, seen: Seen, pegs: [Peg] = []) -> Bool {
        guard request.label == .setLimit, let limits = seen.limits,
              (limits[.day] ?? 0) > 0 || (limits[.tap] ?? 0) > 0, rateHeld(request, seen: seen, pegs: pegs),
              settingsKept(request, seen: seen, pegs: pegs) else { return false }
        let asked = figures(request.value)
        guard asked.keys.allSatisfy({ limits[$0] != nil }), asked[.day] == 0 else { return false }
        if limits[.tap] != nil, asked[.tap] != 0 { return false }
        if let noPin = asked[.noPin], noPin != limits[.noPin] { return false }
        return true
    }

    /// Whether this card may be lifted now: no lift is kept for it, or the card is
    /// seen holding that lift's figures again (put back, as between the two
    /// currencies of one withdrawal). So a lift kept is never written over by a
    /// second one from figures that are already lifted.
    static func mayLift(_ card: [UInt8], seen: Seen, kept: [Lift]) -> Bool {
        guard let lift = kept.first(where: { $0.card == card }) else { return true }
        guard let limits = seen.limits else { return false }
        return lift.figures.allSatisfy { limits[$0.key] == $0.value }
    }

    /// Whether the card is seen holding a kept lift's figures, so that it is done with.
    static func holds(_ lift: Lift, _ limits: [Figure: UInt32]) -> Bool {
        lift.figures.allSatisfy { limits[$0.key] == $0.value }
    }

    /// A card's limits as they were before a lift, kept on the phone until they
    /// are put back: in the same tap, or by the next tap that finds the card still
    /// lifted (the page's `cardLiftedAll`, as a card that left mid-withdrawal is).
    struct Lift: Codable, Equatable {
        let card: [UInt8]
        let day: UInt32
        let tap: UInt32?
        let noPin: UInt32?

        init(card: [UInt8], from limits: [Figure: UInt32]) {
            self.card = card
            day = limits[.day] ?? 0
            tap = limits[.tap]
            noPin = limits[.noPin]
        }

        var figures: [Figure: UInt32] {
            var out: [Figure: UInt32] = [.day: day]
            if let tap { out[.tap] = tap }
            if let noPin { out[.noPin] = noPin }
            return out
        }
    }

    /// Which kept lift `request` puts back, if any: a set-limit for that card that
    /// carries the day's figure, and the one payment's where the lift has one, each
    /// the card's before it was lifted, and no other figure but those; to a card seen
    /// lifted (the day's 0, and the one payment's 0 where the lift has one), in this
    /// tap or a later one. A rate after them is near the card's and within 10% of the
    /// one agreed (`rateHeld`), as a lift's is: never one walked from what was signed.
    /// It is not used up by being signed: the lift is done with when the card is seen
    /// holding its figures (`holds`), so a put-back that never reached the card is
    /// asked again at the next tap.
    static func putsBack(_ request: SignRequest, _ kept: [Lift], seen: Seen, pegs: [Peg] = []) -> Int? {
        guard request.label == .setLimit, let limits = seen.limits, rateHeld(request, seen: seen, pegs: pegs),
              settingsKept(request, seen: seen, pegs: pegs) else { return nil }
        let asked = figures(request.value)
        return kept.firstIndex { lift in
            lift.card == request.key
                && asked[.day] == lift.day && (lift.tap == nil || asked[.tap] == lift.tap)
                && asked.allSatisfy { lift.figures[$0.key] == $0.value }
                && limits[.day] == 0 && (lift.tap == nil || limits[.tap] == 0)
        }
    }

    /// The lifts kept, with this card's replaced by `lift`, sixteen at the most.
    static func keepLift(_ kept: [Lift], _ lift: Lift) -> [Lift] {
        Array((kept.filter { $0.card != lift.card } + [lift]).suffix(16))
    }

    /// A card's unit and mint from its record answer (the status bytes off):
    /// the unit at 2, the mint's length at 105 and the mint after it, as the page
    /// reads them (cardRecordOf). Nil for anything that is not a record.
    static func recordSeen(_ answer: [UInt8]) -> (unit: UInt8, mint: [UInt8])? {
        guard answer.count >= 107 else { return nil }
        let length = Int(answer[105])
        guard (1...80).contains(length), answer.count == 106 + length || answer.count == 109 + length else { return nil }
        return (answer[2], Array(answer[106..<(106 + length)]))
    }

    /// The figures in a limit's value, by its length: 4 bytes the day's, 8 and the
    /// one payment's, 12 and the no-PIN allowance, 16 and then the rate, which is
    /// the phone's price and not a figure the keeper sets.
    static func figures(_ value: [UInt8]) -> [Figure: UInt32] {
        func u32(_ i: Int) -> UInt32 { value[i..<(i + 4)].reduce(0) { $0 << 8 | UInt32($1) } }
        var out: [Figure: UInt32] = [:]
        if value.count >= 4 { out[.day] = u32(0) }
        if value.count >= 8 { out[.tap] = u32(4) }
        if value.count >= 12 { out[.noPin] = u32(8) }
        return out
    }

    /// The mint a record names, and its unit.
    static func recordMint(_ value: [UInt8]) -> (unit: UInt8, mint: [UInt8])? {
        guard value.count > 100 else { return nil }
        let length = Int(value[99])
        guard value.count >= 100 + length else { return nil }
        return (value[0], Array(value[100..<(100 + length)]))
    }

    /// The card's figures a set-limit holds to where the keeper named none: as the card said them in this tap (`seen`), or, where a
    /// lift is kept for the card and the card is seen lifted (the day's 0, and the one payment's 0 where the lift has one, as
    /// `putsBack` sees it), as they were before that lift. So a figure the keeper did not name is never left lifted by a yes to another.
    static func held(_ card: [UInt8], seen: Seen, kept: [Lift]) -> [Figure: UInt32]? {
        guard var limits = seen.limits else { return nil }
        if let lift = kept.first(where: { $0.card == card }),
           limits[.day] == 0, lift.tap == nil || limits[.tap] == 0 {
            for (figure, number) in lift.figures { limits[figure] = number }
        }
        return limits
    }

    /// Whether `request` is what `approval` said yes to. `kept`: the lifts kept on the phone (`held`); `pegs`: the rates agreed, which a
    /// limit's rate the yes did not name is held within 10% of (`rateHeld`).
    static func matches(_ request: SignRequest, _ approval: Approval, seen: Seen, kept: [Lift] = [], pegs: [Peg] = []) -> Bool {
        guard approval.label == request.label.rawValue else { return false }
        if let card = approval.card, card != request.key { return false }
        switch request.label {
        case .changePin, .reset, .setOwner:
            return approval.value == request.value
        case .refresh:
            return false
        case .setCard:
            guard let record = recordMint(request.value), record.mint == approval.mint else { return false }
            return approval.units.map { $0.contains(record.unit) } ?? true
        case .setLimit:
            // a yes to a lift is matched by a lift, and by nothing else
            if approval.lift == true { return isLift(request, seen: seen, pegs: pegs) }
            // the rate the keeper was shown, or one near the card's and within 10% of the one agreed
            if let rate = rateOf(request.value), rate != approval.rate, !rateHeld(request, seen: seen, pegs: pegs) { return false }
            // the rate alone: that rate, every figure the card's own
            if approval.figures == nil {
                guard let rate = approval.rate, rateOf(request.value) == rate, settingsKept(request, seen: seen, pegs: pegs),
                      let others = held(request.key, seen: seen, kept: kept) else { return false }
                return figures(request.value).allSatisfy { others[$0.key] == $0.value }
            }
            guard let numbers = approval.numbers, let cents = approval.cents else { return false }
            // the numbers in what the card counts: its record's unit, as it said it in this tap (1, dollars: cents); its budget and switch its own
            guard let unit = recordHeld(request.key, seen: seen, pegs: pegs)?.unit ?? seen.unit, (unit == 0x01) == cents,
                  settingsKept(request, seen: seen, pegs: pegs) else { return false }
            let set = Set(approval.figures ?? [])
            let asked = figures(request.value)
            // every figure named is in the value, at the number the keeper was shown
            guard set.allSatisfy({ asked[$0] != nil }) else { return false }
            let others = held(request.key, seen: seen, kept: kept)
            for (figure, number) in asked {
                if set.contains(figure) {
                    guard numbers[figure] == number else { return false }
                } else {
                    guard others?[figure] == number else { return false }
                }
            }
            return true
        case .load:
            return false
        }
    }

    /// The moves kept for a later tap, with the one `request` writes taken out:
    /// a yes kept for this card, to this mint and unit. Nil when none matches.
    /// A newer move for a card replaces the one before it (`keepMove`).
    static func useMove(_ kept: [Approval], for request: SignRequest, seen: Seen) -> [Approval]? {
        guard request.label == .setCard,
              let i = kept.firstIndex(where: { $0.keep && $0.card == request.key && matches(request, $0, seen: seen) }) else { return nil }
        var left = kept
        left.remove(at: i)
        return left
    }

    static func keepMove(_ kept: [Approval], _ move: Approval) -> [Approval] {
        Array((kept.filter { $0.card != move.card } + [move]).suffix(16))
    }

    /// The most card keys kept as having taken an owner (`keepSetUp`).
    static let mostSetUp = 512

    /// The card keys seen taking an owner, with `key` last, `mostSetUp` at the most. None is ever pushed out: a key out of the list could
    /// say it has no owner and have its set-up's numbers kept as agreed again (`pegsAtSetUp`; nothing is signed on "no owner",
    /// `signsUnasked`), so once the list is full a new key is not kept until a reset this phone signed frees a place.
    static func keepSetUp(_ kept: [[UInt8]], _ key: [UInt8]) -> [[UInt8]] {
        if kept.contains(key) { return kept.filter { $0 != key } + [key] }
        guard kept.count < mostSetUp else { return kept }
        return kept + [key]
    }

    /// What a GET_INFO answered 9000 says of whether the card has an owner, kept in `seen`: "no owner" and "an owner" are never both held,
    /// so a card that says it has one is no longer taken as one being set up.
    static func seenAfterInfo(_ seen: Seen, _ answer: [UInt8]) -> Seen {
        var after = seen
        if unownedSeen(answer) { after.unowned = true; after.owned = false }
        if ownedSeen(answer) { after.owned = true; after.unowned = false }
        return after
    }

    /// The card has taken this phone as its owner (SET_OWNER P1 = 0 answered 9000): it no longer has no owner, and the numbers held at
    /// its set-up have been dealt with (`pegsAtClaim`, asked first).
    static func seenAfterClaim(_ seen: Seen) -> Seen {
        var after = seen
        after.unowned = false
        after.heldPegs = nil
        return after
    }

    /// The AUTH label: the card signs SHA-256(SHA-256(label) || SHA-256(label) || the phone's 16 bytes || its own 16 || its key).
    static let authLabel = Array("CashuCard/auth".utf8)

    /// Whether an AUTH answered 9000 proves the card holds `key`: the command carries the phone's sixteen random bytes, the answer
    /// (status bytes taken off) the card's own sixteen and its BIP-340 signature, checked here as the page checks it. The phone's
    /// bytes must be `nonce`, the ones native handed out for this tap's AUTH (cardAuthNonce): a page that chose its own could replay
    /// a proof it had recorded once (external audit 2026-11-23, B3-H7).
    static func authProved(command c: [UInt8], answer: [UInt8], key: [UInt8], nonce: [UInt8]?) -> Bool {
        guard c.count >= 21, c[1] == 0x15, c[4] == 16, answer.count == 80, key.count == 33 else { return false }
        guard let nonce, nonce.count == 16, Array(c[5..<21]) == nonce else { return false }
        let tag = Array(SHA256.hash(data: authLabel))
        let said = tag + tag + Array(c[5..<21]) + Array(answer[0..<16]) + key
        let digest = Array(SHA256.hash(data: said))
        return (try? NUT13.withContext { NUT13.schnorrVerified(digest: digest, key: key, sig: Array(answer[16..<80]), $0) }) ?? false
    }

    /// The holder's numbers to peg for the card when it takes this phone as its owner (SET_OWNER P1 = 0 answered 9000), or nil: only
    /// numbers held at this tap's set-up (`heldPegs`, `pegsAtSetUp` when SET_LIMIT_PIN answered), only for a card that proved its key
    /// in this tap (`proved`: AUTH over this tap's native nonce, `authProved`; a proof from an earlier tap stands for nothing, B3-H7),
    /// and never over a peg kept for its key since (red team 2026-11-23 H3).
    /// Numbers outside what the keeper can set here (`numbersSettable`) peg nothing (external audit 2026-11-23, B3-H7).
    static func pegsAtClaim(seen: Seen, pegs: [Peg], proved: Bool) -> [UInt8]? {
        guard let held = seen.heldPegs, let key = seen.key, proved, seen.unowned, !seen.setUpBefore, numbersSettable(held) else { return nil }
        return pegs.contains(where: { $0.card == key }) ? nil : held
    }

    /// Whether a limit's numbers are ones the keeper can set on this phone: each figure 0 (off) or 1...`mostFigure` (the keypad's nine
    /// digits), and the rate, where the value carries one, 0 (none) or `rateLowest...rateHighest` (the prices the page's price check
    /// takes). A set-up's numbers come from the phone's own command, so only a script in the page writes others; they are never kept
    /// as the keeper's (external audit 2026-11-23, B3-H7).
    static func numbersSettable(_ value: [UInt8]) -> Bool {
        guard figures(value).values.allSatisfy({ $0 <= mostFigure }) else { return false }
        guard let rate = rateOf(value) else { return true }
        return rate == 0 || (rateLowest...rateHighest).contains(rate)
    }

    /// The owner key a claim (SET_OWNER P1 = 0) gives the card: the first 65 bytes of its data (04, X, Y), before the clock's anchor
    /// (80 bytes) and the check of the owner's c (16) where it carries them. Nil for a command of any other shape.
    static func claimOwner(_ c: [UInt8]) -> [UInt8]? {
        guard c.count >= 5, c[1] == 0x43, c[2] == 0x00 else { return nil }
        let length = Int(c[4])
        guard [65, 81, 145, 161].contains(length), c.count >= 5 + length, c[5] == 0x04 else { return nil }
        return Array(c[5..<70])
    }

    /// Whether a claim answered 9000 gave the card this phone's owner key for it (`ours`: the key this phone derived for that card,
    /// cardOwnerKey's answer, noted by the bridge). A claim for any other key made the card somebody else's: it is not noted as set
    /// up on this phone, and nothing is pegged for it (external audit 2026-11-23, B3-H7).
    static func claimIsOurs(_ c: [UInt8], ours: [UInt8]?) -> Bool {
        guard let ours, ours.count == 65, let given = claimOwner(c) else { return false }
        return given == ours
    }

    /// Whether a command may go to the card at all, as far as its owner key goes: a claim (SET_OWNER P1 = 0) only where it gives the
    /// card held (`key`, as it gave it in this tap) the owner key this phone derived for it (`ours`, cardOwnerKey's answers noted by
    /// the bridge). Checked before it is sent: after the card answered, a blank card being set up was already some other key's
    /// (neon audit 2026-11-25, FOXY-HIGH-18). Every other command passes here.
    static func claimSendable(_ c: [UInt8], key: [UInt8]?, ours: [[UInt8]: [UInt8]]) -> Bool {
        guard c.count >= 3, c[1] == 0x43, c[2] == 0x00 else { return true }
        guard let key else { return false }
        return claimIsOurs(c, ours: ours[key])
    }

    /// The owner key in cardOwnerKey's answer ({"pub": 130 hex, from 04}), or nil.
    static func ownerKeyAnswered(_ text: String?) -> [UInt8]? {
        guard let data = text?.data(using: .utf8), let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let hex = json["pub"] as? String, hex.utf8.count == 130, let pub = try? NUT13.bytes(hex: hex), pub.count == 65, pub[0] == 0x04 else { return nil }
        return pub
    }

    /// The most owner keys the bridge keeps noted (`FoxyBridge.cardOwnerKeys`), the newest kept.
    static let mostOwnerKeysNoted = 16

    /// Whether a SET_LIMIT_PIN answered 9000 (the holder's numbers at a card's first set-up) is kept as the figures and rate agreed: only
    /// in a tap where the card said it had no owner and its key was never seen take one here (the tap that sets it up), and only where
    /// nothing is pegged for that key yet. Any other device that answers 9000 to it moves nothing: an answer nothing proves never
    /// replaces what the keeper agreed to (red team 2026-11-22 H3).
    static func pegsAtSetUp(seen: Seen, pegs: [Peg]) -> Bool {
        guard seen.unowned, !seen.setUpBefore, let key = seen.key else { return false }
        return !pegs.contains(where: { $0.card == key })
    }

    /// Whether the owner key signs a load (ALLOW_LOAD, every top-up, which needs no yes): only in a card session open now, for the card
    /// held, as it gave its key in this tap (GET_KEY). Never for a key and nonce with no card in the field (red team 2026-11-22 M5).
    static func loadSigns(_ request: SignRequest, seen: Seen, sessionOpen: Bool) -> Bool {
        guard request.label == .load, sessionOpen, let key = seen.key else { return false }
        return key == request.key
    }

    /// Whether a RESET_CARD (P1 = 0) answered 9000 lets this phone forget `key`'s set-up and its pegs: only after this phone signed a
    /// reset for that key in this tap, against the keeper's yes. A device that answers 9000 to a reset nobody signed moves nothing.
    static func dropsAtReset(seen: Seen, key: [UInt8]) -> Bool { seen.resetSigned == key }

    /// Whether a reset signed lets a RESET_CARD answered 9000 in this tap forget the card (`Seen.resetSigned`): only a whole reset,
    /// whose value is empty. A reset with a value (a 1-byte give-up) leaves the card set up, so what this phone kept for it stays
    /// (CRD-H1).
    static func signsWholeReset(_ request: SignRequest) -> Bool { request.label == .reset && request.value.isEmpty }

    /// A bitcoin card's figures as the keeper set them in dollars, in the sats they were at the moment the keeper chose them (a limit
    /// signed against the keeper's yes, or the holder's numbers written at its set-up): a later write of the same dollars at another
    /// price signs with nobody asked while each figure stays within half and twice of these sats (`repegged`). Nil is a figure not
    /// set in dollars, which a re-peg leaves as the card has it.
    /// `rate`: the card's rate (sats to the dollar) the keeper last agreed to, on a card of either unit: the one written at its set-up,
    /// or one a yes named (the rate alone, or with figures), or, for a card kept before this was, the rate it said at the first owner's
    /// read that found none here (`seedsAgreed`). Every rate signed without a yes that named it is within 10% of it (`rateAgreed`), so
    /// neither a price that drifts the same way at each visit nor a lift and its put-back can walk it. A rate signed in
    /// a tap is never taken as agreed. Nil, or 0, is none kept yet.
    struct Peg: Codable, Equatable {
        let card: [UInt8]
        var day: UInt32?
        var tap: UInt32?
        var noPin: UInt32?
        var rate: UInt32?
        /// Figures kept as the card held them at its first owner's read here (`figuresAdopted`), by name: the keeper's as they
        /// stand, which a limit with nobody asked writes exactly, never re-pegged (red team 2026-11-23 AND-H10). Nil in a peg kept
        /// before this was. A figure in `figures` is the keeper's set one, and wins.
        var held: [String: UInt32]?
        /// The card's unit and mint, kept together (FOXY-HIGH-16): from a record this phone signed that the card took, or from the
        /// first owner's read here in which the card proved its key (`recordAdopted`). A record written with nobody asked is held to
        /// these, never to what a tap's record answer says. Nil in a peg kept before this was.
        var unit: UInt8?
        var mint: [UInt8]?
        /// The card's rollover budget and its no-PIN window's switch, kept the same way: from a limit this phone signed that carried
        /// them and the card took, from the holder's numbers at its set-up, or from a proved read (`recordAdopted`).
        var budget: UInt8?
        var window: UInt8?

        /// This peg with the record (unit and mint) and the settings a value carries, where it carries them.
        func settled(record: (unit: UInt8, mint: [UInt8])?, budget: UInt8?, window: UInt8?) -> Peg {
            var out = self
            if let record { out.unit = record.unit; out.mint = record.mint }
            if let budget { out.budget = budget }
            if let window { out.window = window }
            return out
        }

        var heldFigures: [Figure: UInt32] {
            var out: [Figure: UInt32] = [:]
            for (name, n) in held ?? [:] { if let figure = Figure(rawValue: name) { out[figure] = n } }
            return out
        }

        /// This peg with `figures` held as the card holds them (`held`), over what it held.
        func holding(_ figures: [Figure: UInt32]) -> Peg {
            guard !figures.isEmpty else { return self }
            var out = self
            var kept = held ?? [:]
            for (figure, n) in figures { kept[figure.rawValue] = n }
            out.held = kept
            return out
        }

        var figures: [Figure: UInt32] {
            var out: [Figure: UInt32] = [:]
            if let day { out[.day] = day }
            if let tap { out[.tap] = tap }
            if let noPin { out[.noPin] = noPin }
            return out
        }

        /// This peg with `rate` as the rate agreed (0 is none, and is not kept).
        func with(rate: UInt32) -> Peg {
            var out = self
            if rate > 0 { out.rate = rate }
            return out
        }

        /// This peg with `figures` set over what it held.
        func with(_ figures: [Figure: UInt32]) -> Peg {
            var out = self
            for (figure, n) in figures {
                switch figure {
                case .day: out.day = n
                case .tap: out.tap = n
                case .noPin: out.noPin = n
                }
            }
            return out
        }
    }

    /// The most pegs kept (`keepPeg`): as many as the card keys kept as set up (`mostSetUp`).
    static let mostPegs = 512

    /// The pegs kept, with this card's replaced by `peg`, `mostPegs` at the most.
    static func keepPeg(_ kept: [Peg], _ peg: Peg) -> [Peg] {
        Array((kept.filter { $0.card != peg.card } + [peg]).suffix(mostPegs))
    }

    /// Whether the rate a card says to its owner's grant (`rate`) is taken as the one agreed, at an owner's read: only for a card with
    /// no agreed rate kept (one set up before this phone kept one), only a rate it holds (not 0), and only while the pegs kept have room.
    /// Once `mostPegs` are kept, a card missing from them may have been pushed out by others, and the rate it holds now is no more than
    /// what was last signed for it: it is not taken as agreed, and a rate other than its own waits for the keeper's yes.
    /// Either order of the tap's reads takes it: the bridge asks at GET_INFO with the key known, and at GET_KEY with the rate said. Not
    /// once a rate was signed in the tap (`rateSigned`): a rate signed never counts as agreed.
    static func seedsAgreed(card: [UInt8], seen: Seen, pegs: [Peg]) -> Bool {
        // a rate no keeper could agree to here (`rateLowest...rateHighest`) is not taken as agreed (external audit 2026-11-23, B3-H7)
        guard let said = seen.said, (rateLowest...rateHighest).contains(said), !seen.rateSigned else { return false }
        // and only from a card that proved its key in this tap (FOXY-HIGH-16)
        guard seen.proved else { return false }
        return agreedRate(card, pegs: pegs) == 0 && pegs.count < mostPegs
    }

    /// Whether every figure a limit carries is the figure kept for this card (the keeper's, `Peg`: set at its set-up or by a yes,
    /// `figures`, or held as the card had it at the first owner's read that found none, `held`), or, on a bitcoin card (`seen.unit`
    /// 0), a set figure whose sats stay within half and twice of the sats it was set at (a re-peg at today's price). Never merely because the card said it
    /// in this tap: GET_INFO's figures are an answer nothing proves, and a relay that rewrote them had a routine rate update sign
    /// every limit off, or each at 0x7FFFFFFF, with nobody asked (red team 2026-11-23 AND-H10). A figure kept at 0 (turned off)
    /// passes only as 0, to a card that says 0. A dollar card's figures never move. Anything else asks the keeper.
    static func repegged(_ request: SignRequest, seen: Seen, pegs: [Peg]) -> Bool {
        guard let limits = seen.limits else { return false }
        let peg = pegs.first(where: { $0.card == request.key })
        let set = peg?.figures ?? [:], held = peg?.heldFigures ?? [:]
        // a bitcoin card as kept for it, or as it said in this tap where none is kept (FOXY-HIGH-16)
        let unit = peg?.unit ?? seen.unit
        return figures(request.value).allSatisfy { figure, n in
            // a figure kept at 0 is written 0 again only to a card that says it holds 0 (red team 2026-11-22 H3)
            if let was = set[figure] {
                if n == was { return was != 0 || limits[figure] == 0 }
                guard unit == 0x00, was != 0 else { return false }
                return UInt64(n) * 2 >= UInt64(was) && UInt64(n) <= UInt64(was) * 2
            }
            guard let was = held[figure] else { return false }
            return n == was && (was != 0 || limits[figure] == 0)
        }
    }

    /// The largest figure the keeper can set a limit to on this phone: the keypad takes nine digits (999,999,999 sats, or
    /// $9,999,999.99 in cents). A card that says more at its first owner's read is not taken to hold the keeper's figure
    /// (`figuresAdopted`).
    static let mostFigure: UInt32 = 999_999_999

    /// The figures a card said to its owner's grant in this tap (GET_INFO), taken as the keeper's (`Peg`) where none is kept for
    /// them yet: a card set up before figures were kept, or on a phone restored from the words. As the rate is at its first owner's
    /// read (`seedsAgreed`): only a card that said it has an owner, under the grant, with no lift kept for it (its figures are lifted
    /// then, not the keeper's), before anything was signed in the tap, and only while the pegs kept have room. Nil for none.
    static func figuresAdopted(card: [UInt8], seen: Seen, pegs: [Peg], lifted: Bool) -> [Figure: UInt32]? {
        // only from a card that proved its key in this tap: an unproved device's figures are never kept as the keeper's (FOXY-HIGH-16)
        guard seen.proved, seen.owned, seen.granted, !lifted, !seen.rateSigned, seen.key == card, let limits = seen.limits else { return nil }
        let peg = pegs.first(where: { $0.card == card })
        guard peg != nil || pegs.count < mostPegs else { return nil }
        let have = (peg?.figures ?? [:]).merging(peg?.heldFigures ?? [:]) { set, _ in set }
        /* A figure of 0 (off), or above the largest the keeper can set here (`mostFigure`; 0x7FFFFFFF is no limit), is never taken as
         * the keeper's at a read: a card that says it has no limit, or a relay that rewrote its answer to one just below that, is kept
         * as one with no figures, so a routine update to it asks (review of 2026-11-23, AND-H10, and its follow-up, 1). */
        let missing = limits.filter { have[$0.key] == nil && $0.value != 0 && $0.value <= mostFigure }
        return missing.isEmpty ? nil : missing
    }

    /// Whether a read of `card` that asks no proof of its key (a withdrawal's, `noAuth`) should ask it after all: true where nothing
    /// the owner key signs with that card is held to yet (the peg kept for it has no unit, mint, budget or switch: a card set up before
    /// they were kept) and the card has not proved its key in this tap. Without a proof the phone believes none of the tap's own (`trusted`),
    /// so a lift or a put-back carrying them would be refused after the PIN; one AUTH keeps them for good (`recordAdopted`). A keychain
    /// that would not answer (`pegs` nil) says yes: the proof costs a second, a refusal a dead end. Speed only: every rule still holds
    /// (review of b32/ios-native, R2).
    static func needsProof(card: [UInt8], seen: Seen, pegs: [Peg]?) -> Bool {
        if seen.proved, seen.key == card { return false }
        guard let pegs else { return true }
        guard let peg = pegs.first(where: { $0.card == card }) else { return true }
        return peg.unit == nil || peg.mint == nil || peg.budget == nil || peg.window == nil
    }

    /// How far a REFRESH header's time may be from this phone's clock for it to sign with nobody asked: the page's own window
    /// (build/wallet/08a-flashcard.js, CARD_REFRESH_FRESH, 3 h).
    static let refreshFresh: TimeInterval = 3 * 3600

    /// Whether a REFRESH value (a block header, 80 bytes, or the header and 01) carries a time (bytes 68 to 71, little-endian) within
    /// `refreshFresh` of `now`.
    static func headerFresh(_ value: [UInt8], now: Date) -> Bool {
        guard value.count == 80 || value.count == 81 else { return false }
        let time = value[68..<72].reversed().reduce(UInt32(0)) { $0 << 8 | UInt32($1) }
        return abs(now.timeIntervalSince1970 - TimeInterval(time)) <= refreshFresh
    }

    /// What signs with nobody asked, because it changes nothing the keeper chose:
    ///  - a limit (Cashu Card 2.3, 17 or 18 bytes) whose day's, one payment's and
    ///    no-PIN figures are the card's own, said in this tap, or figures the keeper
    ///    set in dollars re-pegged at today's price within half and twice of the sats
    ///    they were set at (`repegged`); whose rollover budget and no-PIN switch are
    ///    the card's own; and whose rate is near the one the card holds and within 10%
    ///    of the rate the keeper last agreed to (`rateHeld`: the rate follows the phone's
    ///    price, and cannot be walked away from that one); a card that said none (0) is
    ///    not given its first this way;
    ///  - REFRESH, for the card held, which said in this tap that it has an owner: a
    ///    block header is the time and moves nothing the keeper chose, where its time
    ///    is within `refreshFresh` of this phone's clock (`headerFresh`);
    ///  - a record at the card's own mint and unit, said in this tap: only the key
    ///    its money goes back to changes, and that is checked to be this phone's
    ///    (a card claimed, or its backup moved to this phone's key).
    static func signsUnasked(_ request: SignRequest, seen: Seen, pegs: [Peg] = [], now: Date = Date()) -> Bool {
        switch request.label {
        case .setLimit:
            /* Never because the card said in this tap that it has no owner: that is its own answer, which nothing proves, and a phone
             * restored from the words has no list of the cards it set up (CardsSetUp is this device's alone), so a relay of its own card
             * saying "no owner" was signed any limit at all. A card of 2.3 takes its first numbers under its PIN at its set-up
             * (SET_LIMIT_PIN, before the claim), and a limit the owner key signs is only ever for a card that has an owner: held to the
             * same rules as every other. */
            // the card's record as kept for it, or said in a tap it proved its key in; never an unproved device's (FOXY-HIGH-16)
            let said = trusted(seen)
            guard rateOf(request.value) != nil, rateHeld(request, seen: seen, pegs: pegs), settingsKept(request, seen: said, pegs: pegs) else { return false }
            return repegged(request, seen: said, pegs: pegs)
        case .refresh:
            /* Only a header whose time is within `refreshFresh` of this phone's clock, in either form: the page refreshes only with a
             * header it fetched within that window (08a-flashcard.js, CARD_REFRESH_FRESH), and the card checks nothing but its proof of
             * work, so a real header from days back, signed unasked, rewound the card's day and its rollover budget (neon audit
             * 2026-11-25, FOXY-HIGH-17). The back form (81 bytes) is held to the same check. */
            return seen.owned && seen.key == request.key && headerFresh(request.value, now: now)
        case .setCard:
            // at the mint and unit kept for the card (Peg), or said in a tap it proved its key in (FOXY-HIGH-16)
            guard let record = recordMint(request.value), let held = recordHeld(request.key, seen: trusted(seen), pegs: pegs) else { return false }
            return record.unit == held.unit && record.mint == held.mint
        default:
            return false
        }
    }

    /// How the owner key signs a request (any label but load), as the bridge decides it (NativeSeedBridge.swift `cardOwnerAllows`,
    /// which keeps and uses up what each way says), in this order: a lift under a lift's yes; what signs unasked; a put-back of a kept
    /// lift; a yes it matches, used up. `yeses` are the yeses for this session alone; the index is into them.
    enum Way: Equatable {
        case lift
        case unasked
        case putBack(Int)
        case yes(Int)
    }

    static func way(_ request: SignRequest, seen: Seen, yeses: [Approval], lifts: [Lift], pegs: [Peg], now: Date = Date()) -> Way? {
        // the card held gave its key in this tap (GET_KEY), and what is signed is for it
        guard let key = seen.key, key == request.key else { return nil }
        if request.label == .setLimit, seen.limits != nil, yeses.contains(where: { $0.lift == true && matches(request, $0, seen: seen, pegs: pegs) }),
           mayLift(request.key, seen: seen, kept: lifts) {
            return .lift
        }
        if signsUnasked(request, seen: seen, pegs: pegs, now: now) { return .unasked }
        if let i = putsBack(request, lifts, seen: seen, pegs: pegs) { return .putBack(i) }
        if let i = yeses.firstIndex(where: { $0.lift != true && matches(request, $0, seen: seen, kept: lifts, pegs: pegs) }) { return .yes(i) }
        return nil
    }

    /// What the phone asks in its own alert, outside the page, before a yes is
    /// kept: the command, the card where it is named, and the keeper's choices.
    /// Every word is here; what is named is read from what the approval holds.
    struct Question: Equatable {
        let title: String
        let message: String
        let yes: String
        /// Face ID or the passcode after the yes, asked fresh: never the seed
        /// already unlocked, nor the moments after an unlock.
        let askOwner: Bool
        /// What iOS shows when it asks.
        let reason: String
    }

    static func question(for approval: Approval) -> Question? {
        guard let asked = ownQuestion(for: approval) else { return nil }
        guard approval.lift == true else { return asked }
        // the lift alone says the lift itself, once (red team 2026-11-19: it was said twice)
        if Label(rawValue: approval.label) == .setLimit && approval.figures == nil { return asked }
        // the lift, said in the same alert: what it is for, and that it is put back
        return Question(title: asked.title, message: asked.message + " " + liftWords,
                        yes: asked.yes, askOwner: asked.askOwner, reason: asked.reason)
    }

    /// How long the yes of a card question takes no tap once its alert is up, so a tap meant for the screen under it is not a yes.
    static let armSeconds: TimeInterval = 0.6
    /// How long, after a card question answered no (or not at all), another is refused, so a page cannot put one straight back up.
    static let pauseSeconds: TimeInterval = 10

    /// The wait before `question`'s yes takes a tap: every card question's, a limit's, a lift's, a PIN's, a new owner's, a record's and
    /// a reset's alike, those that ask Face ID or the passcode after the yes as well.
    static func armAfter(_ question: Question) -> TimeInterval { armSeconds }

    /// Whether `question` is refused for `pauseSeconds` after a card question was answered no: every card question.
    static func pausedAfterNo(_ question: Question) -> Bool { true }

    /// What a yes that names a lift adds to its question.
    static let liftWords = "Its limit is lifted for the money that comes off it, then put back as it was."

    private static func ownQuestion(for approval: Approval) -> Question? {
        guard let label = Label(rawValue: approval.label) else { return nil }
        let card = approval.card.map { "The card whose key begins \(shortHex(Array($0.dropFirst()), 8))." }
            ?? "The next card held to this phone."
        switch label {
        case .load, .refresh:
            return nil
        case .setLimit where approval.lift == true && approval.figures == nil:
            return Question(title: "Lift this card's limit?",
                            message: card + " Its limit is lifted for this withdrawal, so that it signs for the whole amount, then put back as it was.",
                            yes: "Lift", askOwner: false, reason: "")
        case .setLimit where approval.figures == nil && approval.rate != nil:
            return Question(title: "Change this card's Bitcoin price?",
                            message: card + " " + rateWords(approval.rate ?? 0) + " Its limits won't change.",
                            yes: "Change", askOwner: false, reason: "")
        case .setLimit:
            let names: [Figure: String] = [.day: "its daily limit", .tap: "its limit on one payment", .noPin: "its allowance without a PIN"]
            let off = approval.off ?? []
            let cents = approval.cents ?? false
            // each figure set, with the number it is set to
            let set = (approval.figures ?? []).filter { !off.contains($0) }.compactMap { figure in
                names[figure].map { capitalized($0) + " changes to " + amount(approval.numbers?[figure] ?? 0, cents: cents) + "." }
            }
            let none = (approval.figures ?? []).filter { off.contains($0) }.compactMap { names[$0] }
            var said: [String] = []
            if !set.isEmpty {
                said.append((set + ["The card pays that much without this phone."]).joined(separator: " "))
            }
            if !none.isEmpty {
                said.append(capitalized(list(none)) + " \(none.count == 1 ? "is" : "are") taken off: no limit, so the card pays any amount there without this phone.")
            }
            if let rate = approval.rate { said.append(rateWords(rate)) }
            return Question(title: "Change this card's limits?",
                            message: ([card] + said).joined(separator: " "),
                            yes: "Change", askOwner: false, reason: "")
        case .changePin:
            // the PIN is never shown here: what this alert can say of it is that it changes, and how many digits it has
            let digits = approval.value?.count ?? 0
            return Question(title: "Change this card's PIN?",
                            message: card + " Its PIN becomes the \(digits)-digit PIN just typed on this phone, and the PIN it has now stops working.",
                            yes: "Change PIN", askOwner: true, reason: "Change a card's PIN")
        case .setOwner:
            return Question(title: "Give this card to another wallet?",
                            message: card + " From then on it takes orders only from the wallet whose key begins "
                                + "\(groupedHex(Array((approval.value ?? []).dropFirst()), ownerKeyShown)), and no longer from this phone.",
                            yes: "Give It Away", askOwner: true, reason: "Give a card to another wallet")
        case .setCard:
            let mint = approval.mint.flatMap { String(bytes: $0, encoding: .ascii) } ?? "a mint this phone cannot read"
            let units = approval.units ?? []
            let holds = units == [0x00] ? "bitcoin" : units == [0x01] ? "dollars" : "the currency it holds"
            return Question(title: "Move this card to another mint?",
                            message: card + " It will hold \(holds) at \(mint), and money it cannot spend goes back to this phone's own key.",
                            yes: "Move", askOwner: true, reason: "Move a card to another mint")
        case .reset:
            // the let-go of one opening's change is a value of one byte, its number; anything else is a whole reset
            guard let value = approval.value, value.count == 1, let opening = value.first else {
                return Question(title: "Reset this card?",
                                message: card + " It goes back to how it came, with a new key, and this phone no longer owns it.",
                                yes: "Reset", askOwner: true, reason: "Reset a card")
            }
            return Question(title: "Give up this card's change?",
                            message: card + " The change it is owed under opening \(opening) is given up for good.",
                            yes: "Give Up", askOwner: true, reason: "Give up a card's change")
        }
    }

    /// A limit's number as the alert says it: cents as dollars ("$12", "$12.50", "$1,234.05"), sats as sats ("1 sat", "5,000 sats").
    static func amount(_ n: UInt32, cents: Bool) -> String {
        func grouped(_ v: UInt32) -> String {
            let digits = Array(String(v))
            var out = ""
            for (i, d) in digits.enumerated() {
                if i > 0 && (digits.count - i) % 3 == 0 { out.append(",") }
                out.append(d)
            }
            return out
        }
        guard cents else { return grouped(n) + (n == 1 ? " sat" : " sats") }
        let part = n % 100
        return "$" + grouped(n / 100) + (part == 0 ? "" : "." + (part < 10 ? "0" : "") + String(part))
    }

    /// A rate as the alert says it: dollars for one bitcoin, to the nearest dollar.
    static func rateWords(_ rate: UInt32) -> String {
        let dollars = rate > 0 ? (100_000_000 + UInt64(rate) / 2) / UInt64(rate) : 0
        let digits = Array(String(dollars))
        var grouped = ""
        for (i, d) in digits.enumerated() {
            if i > 0 && (digits.count - i) % 3 == 0 { grouped.append(",") }
            grouped.append(d)
        }
        return "It'll count one bitcoin as $" + grouped + " when it checks a payment against its limits."
    }

    /// How many hex characters of a new owner key the question shows: 24, 96 bits, which no one can find a second key to
    /// match by trying keys, in six groups of four a person can read against the other wallet's.
    static let ownerKeyShown = 24

    /// The first `count` hex characters of `bytes`, lowercase, in groups of four.
    private static func groupedHex(_ bytes: [UInt8], _ count: Int) -> String {
        let text = Array(shortHex(bytes, count))
        return stride(from: 0, to: text.count, by: 4).map { String(text[$0..<min($0 + 4, text.count)]) }.joined(separator: " ")
    }

    private static func capitalized(_ text: String) -> String {
        String(text.prefix(1)).uppercased() + String(text.dropFirst())
    }

    /// "a", "a and b", "a, b and c".
    private static func list(_ items: [String]) -> String {
        guard items.count > 1 else { return items.first ?? "its limits" }
        return items.dropLast().joined(separator: ", ") + " and " + (items.last ?? "")
    }

    /// The first `count` hex characters of `bytes`, lowercase.
    private static func shortHex(_ bytes: [UInt8], _ count: Int) -> String {
        String(bytes.map { String(format: "%02x", $0) }.joined().prefix(count))
    }

    // MARK: What the page sends

    /// A card's public key as the page gives it: 33 bytes, compressed, so
    /// starting 02 or 03.
    static func isCardKey(_ key: [UInt8]) -> Bool {
        key.count == 33 && (key[0] == 0x02 || key[0] == 0x03)
    }

    /// A card's key from the page's text: 66 hex characters, either case, for
    /// 33 bytes that start 02 or 03. Which card it is is not this check's question.
    static func key(from text: Any?) -> [UInt8]? {
        guard let text = text as? String, text.utf8.count == 66,
              let key = try? NUT13.bytes(hex: text), isCardKey(key) else { return nil }
        return key
    }

    /// cardOwnerSign's {key, label, nonce, value}: the key as above; a label that is exactly one
    /// of the six names; a nonce of 32 hex characters; and a value in hex that has the
    /// shape the label takes (an empty string for load). Nothing is read until this has passed.
    static func signRequest(_ body: [String: Any]) -> SignRequest? {
        guard let key = key(from: body["key"]),
              let name = body["label"] as? String, let label = Label(rawValue: name),
              let nonceText = body["nonce"] as? String, nonceText.utf8.count == 2 * nonceLength,
              let nonce = try? NUT13.bytes(hex: nonceText),
              let valueText = body["value"] as? String, valueText.utf8.count <= 2 * mostValueBytes,
              let value = try? NUT13.bytes(hex: valueText), label.accepts(value) else { return nil }
        /* set-card's refund index, where given: a whole number inside the lock keys the wallet walks to find one of its own
         * (P2PK.lastScanned, which the page's walk stops at too), so money a card sends back lands where the wallet looks */
        var refundIndex: UInt64?
        if let given = body["refundIndex"] {
            guard label == .setCard, let n = given as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(),
                  n.doubleValue >= 0, n.doubleValue < Double(P2PK.lastScanned), n.doubleValue == n.doubleValue.rounded() else { return nil }
            refundIndex = n.uint64Value
        }
        return SignRequest(key: key, label: label, nonce: nonce, value: value, refundIndex: refundIndex)
    }

    // MARK: The key

    /// What is HMACed for a counter: the tag, a zero byte, the card's key and, from
    /// counter 1 on, the counter.
    static func hashInput(cardKey: [UInt8], counter: UInt8) -> [UInt8] {
        var message = tag
        message.append(0x00)
        message += cardKey
        if counter > 0 { message.append(counter) }
        return message
    }

    /// d: the first h(counter) that is not 0 mod n, as 32 bytes, for counters 0, 1, 2 and
    /// so on. `hash` answers h(counter). A 256-bit value is below 2n, so mod n is
    /// one subtraction. Nil only if all 256 counters gave 0, which does not happen.
    static func scalar(hash: (_ counter: UInt8) -> [UInt8]) -> [UInt8]? {
        for counter in 0...UInt8.max {
            var digest = hash(counter)
            defer { NUT13.wipe(&digest) }
            let d = NUT13.reducedOnce(digest, modulo: order)
            if !NUT13.isZero(d) { return d }
        }
        return nil
    }

    /// The owner private key for the card with this key, as 32 bytes. The caller wipes it.
    static func scalar(seed: NUT13.Seed, cardKey: [UInt8]) -> [UInt8]? {
        scalar { counter in
            Array(HMAC<SHA256>.authenticationCode(for: hashInput(cardKey: cardKey, counter: counter), using: seed.key))
        }
    }

    /// Runs `body` with this card's owner private key, and wipes the scalar's bytes
    /// once it is made into a key. The key must not be kept or answered.
    static func withPrivateKey<T>(seed: NUT13.Seed, cardKey: [UInt8],
                                  _ body: (P256.Signing.PrivateKey) throws -> T) throws -> T {
        guard var d = scalar(seed: seed, cardKey: cardKey) else { throw NUT13.Failure.invalidKey }
        defer { NUT13.wipe(&d) }
        return try body(try P256.Signing.PrivateKey(rawRepresentation: d))
    }

    /// The owner public key: 65 bytes, 04 || X || Y.
    static func publicKey(seed: NUT13.Seed, cardKey: [UInt8]) throws -> [UInt8] {
        try withPrivateKey(seed: seed, cardKey: cardKey) { Array($0.publicKey.x963Representation) }
    }

    /// What the card verifies: "CashuCard/" and the label, the nonce, the value.
    static func message(label: Label, nonce: [UInt8], value: [UInt8]) -> [UInt8] {
        Array("CashuCard/".utf8) + Array(label.rawValue.utf8) + nonce + value
    }

    /// The owner's signature for a request that has passed its checks: ECDSA over
    /// P-256, SHA-256 of the message (CryptoKit hashes it), in DER.
    static func signature(for request: SignRequest, seed: NUT13.Seed) throws -> [UInt8] {
        let signed = Data(message(label: request.label, nonce: request.nonce, value: request.value))
        return try withPrivateKey(seed: seed, cardKey: request.key) { Array(try $0.signature(for: signed).derRepresentation) }
    }
}

// MARK: The Ecash ID's curve steps (CashuID.swift)

/// What an Ecash ID needs of the curve beyond a BIP-32 child, kept here with the
/// rest of Foxy's curve so that one file touches libsecp256k1 for the seed: a
/// point times a secret (the shared point d·E), NUT-28's blinding (P + r·G, and
/// the negated point and key for a payer that blinded the other parity), a key's
/// x-only public half (the delivery key's Nostr name), and a BIP-340 signature
/// (NUT-11's witness, and the ID's binding of its delivery key).
extension NUT13 {

    /// ser33(k·P), P a compressed point (33 bytes). Throws `invalidKey` for a P that
    /// is not on the curve or a k that is not a key.
    static func multiply(point: [UInt8], by k: [UInt8], _ ctx: OpaquePointer) throws -> [UInt8] {
        guard point.count == 33, k.count == 32 else { throw Failure.invalidKey }
        var p = secp256k1_pubkey()
        guard secp256k1_ec_pubkey_parse(ctx, &p, point, 33) == 1 else { throw Failure.invalidKey }
        guard secp256k1_ec_pubkey_tweak_mul(ctx, &p, k) == 1 else { throw Failure.invalidKey }
        var out = [UInt8](repeating: 0, count: 33)
        var length = out.count
        guard secp256k1_ec_pubkey_serialize(ctx, &out, &length, &p, UInt32(SECP256K1_EC_COMPRESSED)) == 1,
              length == 33 else { throw Failure.platform }
        return out
    }

    /// a + b mod n for two secret keys, where b is below n and above 0 and the sum is not 0.
    static func addScalar(_ a: [UInt8], _ b: [UInt8], _ ctx: OpaquePointer) throws -> [UInt8] {
        guard a.count == 32, b.count == 32, secp256k1_ec_seckey_verify(ctx, b) == 1 else { throw Failure.invalidKey }
        var sum = a
        guard secp256k1_ec_seckey_tweak_add(ctx, &sum, b) == 1 else { wipe(&sum); throw Failure.invalidKey }
        return sum
    }

    /// Whether 32 bytes are a number above 0 and below n.
    static func isScalar(_ bytes: [UInt8], _ ctx: OpaquePointer) -> Bool {
        bytes.count == 32 && secp256k1_ec_seckey_verify(ctx, bytes) == 1
    }

    /// ser33(P + t·G), P a compressed point and t a number below n (NUT-28's P′).
    static func addTweak(point: [UInt8], _ t: [UInt8], _ ctx: OpaquePointer) throws -> [UInt8] {
        guard point.count == 33, t.count == 32 else { throw Failure.invalidKey }
        var p = secp256k1_pubkey()
        guard secp256k1_ec_pubkey_parse(ctx, &p, point, 33) == 1,
              secp256k1_ec_pubkey_tweak_add(ctx, &p, t) == 1 else { throw Failure.invalidKey }
        return try serialized(&p, ctx)
    }

    /// ser33(−P).
    static func negated(point: [UInt8], _ ctx: OpaquePointer) throws -> [UInt8] {
        guard point.count == 33 else { throw Failure.invalidKey }
        var p = secp256k1_pubkey()
        guard secp256k1_ec_pubkey_parse(ctx, &p, point, 33) == 1,
              secp256k1_ec_pubkey_negate(ctx, &p) == 1 else { throw Failure.invalidKey }
        return try serialized(&p, ctx)
    }

    /// n − k for a secret key k. The caller wipes it.
    static func negated(scalar k: [UInt8], _ ctx: OpaquePointer) throws -> [UInt8] {
        guard k.count == 32 else { throw Failure.invalidKey }
        var out = k
        guard secp256k1_ec_seckey_negate(ctx, &out) == 1 else { wipe(&out); throw Failure.invalidKey }
        return out
    }

    private static func serialized(_ p: inout secp256k1_pubkey, _ ctx: OpaquePointer) throws -> [UInt8] {
        var out = [UInt8](repeating: 0, count: 33)
        var length = out.count
        guard secp256k1_ec_pubkey_serialize(ctx, &out, &length, &p, UInt32(SECP256K1_EC_COMPRESSED)) == 1,
              length == 33 else { throw Failure.platform }
        return out
    }

    /// Whether 33 bytes are a compressed point on the curve.
    static func isPoint(_ point: [UInt8], _ ctx: OpaquePointer) -> Bool {
        guard point.count == 33 else { return false }
        var p = secp256k1_pubkey()
        return secp256k1_ec_pubkey_parse(ctx, &p, point, 33) == 1
    }

    /// The x-only public key of a secret key (BIP-340), 32 bytes.
    static func xOnlyKey(_ key: [UInt8], _ ctx: OpaquePointer) throws -> [UInt8] {
        guard key.count == 32 else { throw Failure.invalidKey }
        var pair = secp256k1_keypair()
        defer { withUnsafeMutableBytes(of: &pair) { _ = memset_s($0.baseAddress, $0.count, 0, $0.count) } }
        guard secp256k1_keypair_create(ctx, &pair, key) == 1 else { throw Failure.invalidKey }
        var xonly = secp256k1_xonly_pubkey()
        guard secp256k1_keypair_xonly_pub(ctx, &xonly, nil, &pair) == 1 else { throw Failure.platform }
        var out = [UInt8](repeating: 0, count: 32)
        guard secp256k1_xonly_pubkey_serialize(ctx, &out, &xonly) == 1 else { throw Failure.platform }
        return out
    }

    /// Whether `sig` (64 bytes) is a BIP-340 signature over a 32-byte digest by the x of `key` (33 bytes, compressed): a card key's
    /// signature over its PIN key (CardOwnerC.swift).
    static func schnorrVerified(digest: [UInt8], key: [UInt8], sig: [UInt8], _ ctx: OpaquePointer) -> Bool {
        guard digest.count == 32, key.count == 33, key[0] == 0x02 || key[0] == 0x03, sig.count == 64 else { return false }
        var xonly = secp256k1_xonly_pubkey()
        guard secp256k1_xonly_pubkey_parse(ctx, &xonly, Array(key[1..<33])) == 1 else { return false }
        return secp256k1_schnorrsig_verify(ctx, sig, digest, 32, &xonly) == 1
    }

    /// e·G, uncompressed (65 bytes, 04 || x || y), for a secret key `e`.
    static func uncompressedPoint(of e: [UInt8], _ ctx: OpaquePointer) throws -> [UInt8] {
        guard e.count == 32, secp256k1_ec_seckey_verify(ctx, e) == 1 else { throw Failure.invalidKey }
        var point = secp256k1_pubkey()
        guard secp256k1_ec_pubkey_create(ctx, &point, e) == 1 else { throw Failure.invalidKey }
        var out = [UInt8](repeating: 0, count: 65)
        var length = 65
        guard secp256k1_ec_pubkey_serialize(ctx, &out, &length, &point, UInt32(SECP256K1_EC_UNCOMPRESSED)) == 1, length == 65 else { throw Failure.platform }
        return out
    }

    /// Whether 32 bytes are a secret key: above 0 and below the curve's order.
    static func isSecretKey(_ e: [UInt8], _ ctx: OpaquePointer) -> Bool { e.count == 32 && secp256k1_ec_seckey_verify(ctx, e) == 1 }

    /// A BIP-340 signature by `key` over a 32-byte digest, checked before it is
    /// answered: with fresh auxiliary randomness, or with `aux` where a signature
    /// must come out the same each time (the Ecash ID's binding, all zeros).
    static func schnorr(digest: [UInt8], key: [UInt8], _ ctx: OpaquePointer, aux fixed: [UInt8]? = nil) throws -> [UInt8] {
        guard digest.count == 32 else { throw Failure.platform }
        guard key.count == 32 else { throw Failure.invalidKey }
        var pair = secp256k1_keypair()
        defer { withUnsafeMutableBytes(of: &pair) { _ = memset_s($0.baseAddress, $0.count, 0, $0.count) } }
        guard secp256k1_keypair_create(ctx, &pair, key) == 1 else { throw Failure.invalidKey }
        var aux = [UInt8](repeating: 0, count: 32)
        if let fixed {
            guard fixed.count == 32 else { throw Failure.platform }
            aux = fixed
        } else {
            guard SecRandomCopyBytes(kSecRandomDefault, aux.count, &aux) == errSecSuccess else { throw Failure.platform }
        }
        var signature = [UInt8](repeating: 0, count: 64)
        guard secp256k1_schnorrsig_sign32(ctx, &signature, digest, &pair, aux) == 1 else { throw Failure.platform }
        var xonly = secp256k1_xonly_pubkey()
        guard secp256k1_keypair_xonly_pub(ctx, &xonly, nil, &pair) == 1,
              secp256k1_schnorrsig_verify(ctx, signature, digest, 32, &xonly) == 1 else { throw Failure.platform }
        return signature
    }
}

// MARK: - Hash to the curve

/// NUT-00's hash to the curve: the point `Y` a mint knows a piece by, from the piece's secret.
///
/// A mint is asked whether pieces are spent (NUT-07) by their `Y`, never by their secrets. The launch asks it so about
/// the tokens an older version of Foxy left in its store (StoreLaunch, `leftovers`); nothing else here needs it.
///
///     msg = SHA-256("Secp256k1_HashToCurve_Cashu_" || message)
///     for counter in 0 ..< 2^16: the first SHA-256(msg || counter as 4 bytes, little-endian) that,
///     with 0x02 before it, is a point on the curve
///
/// tests/vectors/nut00-tests.md holds the spec's three vectors, and FoxyTests checks them and a token's own pieces
/// against the page's library.
enum HashToCurve {

    static let domain = Array("Secp256k1_HashToCurve_Cashu_".utf8)

    /// The 33-byte compressed point for a message, or nil when none was found (never, in practice) or the library
    /// could not be used.
    static func point(_ message: [UInt8]) -> [UInt8]? {
        guard let ctx = secp256k1_context_create(UInt32(SECP256K1_CONTEXT_NONE)) else { return nil }
        defer { secp256k1_context_destroy(ctx) }
        let msg = Array(SHA256.hash(data: domain + message))
        var counter: UInt32 = 0
        while counter < 1 << 16 {
            let le = [UInt8(counter & 0xff), UInt8((counter >> 8) & 0xff), UInt8((counter >> 16) & 0xff), UInt8(counter >> 24)]
            let candidate = [0x02] + Array(SHA256.hash(data: msg + le))
            var p = secp256k1_pubkey()
            if secp256k1_ec_pubkey_parse(ctx, &p, candidate, 33) == 1 { return candidate }
            counter += 1
        }
        return nil
    }

    /// `Y` of a piece, as a mint is asked about it: the point of the secret's UTF-8 bytes, in lowercase hex.
    static func y(secret: String) -> String? {
        point(Array(secret.utf8)).map { $0.map { String(format: "%02x", $0) }.joined() }
    }
}
