import XCTest
import CryptoKit
@testable import Foxy

/// NUT-13 derived natively must be cashu-ts's derivation byte for byte: the
/// spec's vectors, and the bundled cashu-ts's own answers for random mnemonics,
/// both keyset versions and the counters at the edges. Both fixtures are the
/// files tests/nut13-vectors.js checks the page's bundle against. Runs in
/// FoxyTests and in tools/nativetests; the bridge's range checks are in
/// CounterRangeCheckTests.
final class NUT13Tests: XCTestCase {

    private func fixture(_ name: String) throws -> [String: Any] {
        let data = try Data(contentsOf: repoRoot().appendingPathComponent("tests/fixtures").appendingPathComponent(name))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    private func seedHex(_ seed: NUT13.Seed) -> String {
        seed.key.withUnsafeBytes { NUT13.hex(Array($0)) }
    }

    // MARK: (a) the spec's vectors

    func testTheSpecVectorsForBothKeysetVersions() throws {
        let vectors = try fixture("nut13-vectors.json")
        let seed = try NUT13.seed(mnemonic: try XCTUnwrap(vectors["mnemonic"] as? String))
        let keysets = try XCTUnwrap(vectors["keysets"] as? [String: [String: [String]]])
        XCTAssertEqual(Set(keysets.keys.map { String($0.prefix(2)) }), ["00", "01"])
        var checked = 0
        for (keysetId, want) in keysets {
            let secrets = try XCTUnwrap(want["secrets"]), factors = try XCTUnwrap(want["blindingFactors"])
            XCTAssertEqual(secrets.count, factors.count)
            // as one batch from counter 0 ...
            let batch = try NUT13.derive(seed: seed, keysetId: keysetId, start: 0, count: secrets.count)
            XCTAssertEqual(batch.map { NUT13.hex($0.secret) }, secrets, keysetId)
            XCTAssertEqual(batch.map { NUT13.hex($0.blindingFactor) }, factors, keysetId)
            // ... and one counter at a time, so start is honoured
            for k in secrets.indices {
                let one = try NUT13.derive(seed: seed, keysetId: keysetId, start: UInt64(k), count: 1)
                XCTAssertEqual(NUT13.hex(one[0].secret), secrets[k], "\(keysetId) secret \(k)")
                XCTAssertEqual(NUT13.hex(one[0].blindingFactor), factors[k], "\(keysetId) r \(k)")
                checked += 1
            }
        }
        XCTAssertEqual(checked, 10, "the spec lists five counters for each version")
    }

    // MARK: (b) the bundled cashu-ts's own answers

    func testEveryCrossCheckEntryMatchesTheBundledCashuTS() throws {
        let cross = try fixture("nut13-cross.json")
        let cases = try XCTUnwrap(cross["cases"] as? [[String: Any]])
        XCTAssertGreaterThanOrEqual(cases.count, 3)
        var entries = 0, versions = Set<String>(), counters = Set<UInt64>()
        for c in cases {
            let mnemonic = try XCTUnwrap(c["mnemonic"] as? String)
            let seed = try NUT13.seed(mnemonic: mnemonic)
            XCTAssertEqual(seedHex(seed), c["seed"] as? String, "BIP-39 seed of a \(mnemonic.split(separator: " ").count)-word mnemonic")
            for keyset in try XCTUnwrap(c["keysets"] as? [[String: Any]]) {
                let keysetId = try XCTUnwrap(keyset["keysetId"] as? String)
                versions.insert(String(keysetId.prefix(2)))
                let list = try XCTUnwrap(keyset["entries"] as? [[String: Any]])
                for entry in list {
                    let counter = try XCTUnwrap(entry["counter"] as? NSNumber).uint64Value
                    counters.insert(counter)
                    let got = try NUT13.derive(seed: seed, keysetId: keysetId, start: counter, count: 1)[0]
                    XCTAssertEqual(NUT13.hex(got.secret), entry["secret"] as? String, "\(keysetId) secret at \(counter)")
                    XCTAssertEqual(NUT13.hex(got.blindingFactor), entry["blindingFactor"] as? String, "\(keysetId) r at \(counter)")
                    entries += 1
                }
                // counters 0 to 50 as the one batch the page would ask for
                let first = list.prefix { ($0["counter"] as? NSNumber)?.uint64Value ?? .max <= 50 }
                let batch = try NUT13.derive(seed: seed, keysetId: keysetId, start: 0, count: first.count)
                XCTAssertEqual(batch.map { NUT13.hex($0.secret) }, first.map { $0["secret"] as? String ?? "" }, keysetId)
                XCTAssertEqual(batch.map { NUT13.hex($0.blindingFactor) }, first.map { $0["blindingFactor"] as? String ?? "" }, keysetId)
            }
        }
        XCTAssertEqual(versions, ["00", "01"])
        XCTAssertTrue(counters.isSuperset(of: [0, 50, 1000, 0x7FFF_FFFF, 1 << 40, (1 << 53) - 1]), "\(counters.sorted().suffix(5))")
        XCTAssertGreaterThanOrEqual(entries, 800)
    }

    // MARK: the pieces

    func testTheSeedFromBytesIsTheSeedFromWords() throws {
        let words = "half depart obvious quality work element tank gorilla view sugar picture humble"
        let fromWords = try NUT13.seed(mnemonic: words)
        let bytes = fromWords.key.withUnsafeBytes { Array($0) }
        XCTAssertEqual(bytes.count, 64)
        let fromBytes = NUT13.Seed(bytes: bytes)
        for keysetId in ["009a1f293253e41e", "015ba18a8adcd02e715a58358eb618da4a4b3791151a4bee5e968bb88406ccf76a"] {
            XCTAssertEqual(try NUT13.derive(seed: fromWords, keysetId: keysetId, start: 3, count: 2),
                           try NUT13.derive(seed: fromBytes, keysetId: keysetId, start: 3, count: 2))
        }
    }

    /// Review H1: why the counters of these ids must be one. Each is a
    /// valid 00 id, and NUT-13 derives every one of them to the same secrets.
    func testKeysetIdsOfOneDerivationIndexDeriveTheSameSecrets() throws {
        let seed = try NUT13.seed(mnemonic: "half depart obvious quality work element tank gorilla view sugar picture humble")
        let ids = ["009a1f293253e41e", "0000000033882270", "009a1f29b253e41d", "009a1f28b253e41f"]
        let want = try NUT13.derive(seed: seed, keysetId: ids[0], start: 7, count: 3)
        for id in ids {
            XCTAssertEqual(NUT13.derivationIndex(id), 864_559_728, id)
            XCTAssertEqual(try NUT13.derive(seed: seed, keysetId: id, start: 7, count: 3), want, id)
        }
        XCTAssertNotEqual(try NUT13.derive(seed: seed, keysetId: "00b4cd27d8861a44", start: 7, count: 3), want)
        XCTAssertEqual(NUT13.derivationIndex("00000000ffffffff"), 1, "2^32 − 1 mod 2^31 − 1")
        XCTAssertNil(NUT13.derivationIndex("015ba18a8adcd02e715a58358eb618da4a4b3791151a4bee5e968bb88406ccf76a"))
    }

    func testOnlyAMnemonicsWordCountsMakeASeed() {
        let twelve = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
        XCTAssertNoThrow(try NUT13.seed(mnemonic: twelve))
        for words in ["", "abandon", twelve + " abandon", twelve.replacingOccurrences(of: " about", with: "  about")] {
            XCTAssertThrowsError(try NUT13.seed(mnemonic: words)) { XCTAssertEqual($0 as? NUT13.Failure, .badMnemonic) }
        }
    }

    func testTheBlindingFactorIsReducedModNOnce() {
        let n = NUT13.order
        func plus(_ x: [UInt8], _ k: UInt8) -> [UInt8] {
            var out = x, carry = UInt16(k)
            for i in (0..<32).reversed() {
                let s = UInt16(out[i]) + carry
                out[i] = UInt8(truncatingIfNeeded: s)
                carry = s >> 8
            }
            return out
        }
        let zero = [UInt8](repeating: 0, count: 32)
        var nMinusOne = n
        nMinusOne[31] -= 1
        XCTAssertEqual(NUT13.reducedOnce(n), zero)
        XCTAssertEqual(NUT13.reducedOnce(plus(n, 1)), plus(zero, 1))
        XCTAssertEqual(NUT13.reducedOnce(nMinusOne), nMinusOne)
        XCTAssertEqual(NUT13.reducedOnce(zero), zero)
        let top = [UInt8](repeating: 0xFF, count: 32)
        // 2^256 − 1 − n = 0x14551231950b75fc4402da1732fc9bebe
        XCTAssertEqual(NUT13.hex(NUT13.reducedOnce(top)), "000000000000000000000000000000014551231950b75fc4402da1732fc9bebe")
    }

    func testKeysetIdsAndCounterRangesTheDerivationRefuses() throws {
        let seed = NUT13.Seed(bytes: [UInt8](repeating: 7, count: 64))
        for id in ["", "00", "009a1f293253e41", "009a1f293253e41e0", "019a1f293253e41e", "029a1f293253e41e",
                   "009a1f293253e41g", "I2yN+iRYfkzT", "00" + String(repeating: "a", count: 64)] {
            XCTAssertThrowsError(try NUT13.derive(seed: seed, keysetId: id, start: 0, count: 1), id) {
                XCTAssertEqual($0 as? NUT13.Failure, .badKeysetId, id)
            }
        }
        let v00 = "009a1f293253e41e", v01 = "01" + String(repeating: "ab", count: 32)
        XCTAssertNoThrow(try NUT13.derive(seed: seed, keysetId: v00, start: 0x7FFF_FFFF, count: 1))
        XCTAssertNoThrow(try NUT13.derive(seed: seed, keysetId: v01, start: (1 << 53) - 1, count: 1))
        for (id, start, count) in [(v00, UInt64(0x8000_0000), 1), (v00, 0x7FFF_FFFF, 2), (v01, 1 << 53, 1),
                                   (v01, (1 << 53) - 1, 2), (v01, .max, 2), (v00, 0, 0)] {
            XCTAssertThrowsError(try NUT13.derive(seed: seed, keysetId: id, start: start, count: count), "\(id) \(start) \(count)") {
                XCTAssertEqual($0 as? NUT13.Failure, .badCounter)
            }
        }
    }

    func testTheReplyIsTheAgreedJSON() throws {
        let seed = try NUT13.seed(mnemonic: "half depart obvious quality work element tank gorilla view sugar picture humble")
        let id = "009a1f293253e41e"
        let text = NUT13.reply(keysetId: id, start: 1, pairs: try NUT13.derive(seed: seed, keysetId: id, start: 1, count: 2))
        XCTAssertEqual(text, "{\"keysetId\":\"009a1f293253e41e\",\"start\":1,\"secrets\":["
            + "\"8f2b39e8e594a4056eb1e6dbb4b0c38ef13b1b2c751f64f810ec04ee35b77270\","
            + "\"bc628c79accd2364fd31511216a0fab62afd4a18ff77a20deded7b858c9860c8\"],\"blindingFactors\":["
            + "\"967d5232515e10b81ff226ecf5a9e2e2aff92d66ebc3edf0987eb56357fd6248\","
            + "\"b20f47bb6ae083659f3aa986bfa0435c55c6d93f687d51a01f26862d9b9a4899\"]}")
        let parsed = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any])
        XCTAssertEqual(Set(parsed.keys), ["keysetId", "start", "secrets", "blindingFactors"])
    }

    /// I2: the wipe zeroes in place, whatever the array holds.
    func testWipingZeroesAnExtendedKeyInPlace() {
        var key = NUT13.ExtendedKey(key: [UInt8](repeating: 0xAB, count: 32), chain: [UInt8](repeating: 0xCD, count: 32))
        key.wipe()
        XCTAssertEqual(key.key, [UInt8](repeating: 0, count: 32))
        XCTAssertEqual(key.chain, [UInt8](repeating: 0, count: 32))
        var empty: [UInt8] = []
        NUT13.wipe(&empty)
        XCTAssertEqual(empty, [])
    }

    func testAThousandCountersTakeLittleTime() throws {
        let seed = NUT13.Seed(bytes: [UInt8](repeating: 1, count: 64))
        measure {
            XCTAssertEqual((try? NUT13.derive(seed: seed, keysetId: "00b4cd27d8861a44", start: 0, count: 1000))?.count, 1000)
        }
    }

    // MARK: A card's owner key (CardOwner)

    private let abandonAbout = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
    private let secp256k1G = "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"

    private func bytes(_ hex: String) -> [UInt8] { (try? NUT13.bytes(hex: hex)) ?? [] }

    /// The seed of one of the fixture's cases: the words where there are any (which
    /// also holds our BIP-39 to Node's), and the bytes where there are not.
    private func seed(of c: [String: Any]) throws -> NUT13.Seed {
        let want = try XCTUnwrap(c["seed"] as? String)
        guard let words = c["mnemonic"] as? String else { return NUT13.Seed(bytes: bytes(want)) }
        let seed = try NUT13.seed(mnemonic: words)
        XCTAssertEqual(seedHex(seed), want, "the BIP-39 seed of \(words.prefix(20))")
        return seed
    }

    private func ownerCases() throws -> [[String: Any]] {
        try XCTUnwrap(fixture("card-owner-vectors.json")["cases"] as? [[String: Any]])
    }

    /// The scalar and the public key, which Node worked out from its own HMAC, BigInt
    /// and P-256 (tests/fixtures/card-owner-vectors.json, written by tools/gen-card-owner-vectors.js).
    func testTheOwnerKeyIsWhatNodeWorksOutForThreeSeedsAndCards() throws {
        let cases = try ownerCases()
        XCTAssertEqual(cases.count, 3)
        XCTAssertEqual(cases.filter { $0["mnemonic"] is String }.count, 2, "one seed is no phrase, only bytes")
        for c in cases {
            let seed = try self.seed(of: c)
            let card = bytes(try XCTUnwrap(c["cardKey"] as? String))
            XCTAssertTrue(CardOwner.isCardKey(card))
            var d = try XCTUnwrap(CardOwner.scalar(seed: seed, cardKey: card))
            defer { NUT13.wipe(&d) }
            XCTAssertEqual(NUT13.hex(d), c["scalar"] as? String)
            let pub = try CardOwner.publicKey(seed: seed, cardKey: card)
            XCTAssertEqual(pub.count, 65)
            XCTAssertEqual(pub.first, 0x04)
            XCTAssertEqual(NUT13.hex(pub), c["pub"] as? String)
            // CryptoKit's own public key for that scalar is the same point
            let viaCryptoKit = try P256.Signing.PrivateKey(rawRepresentation: d).publicKey.x963Representation
            XCTAssertEqual(NUT13.hex(Array(viaCryptoKit)), c["pub"] as? String)
        }
        // the first, as the HMAC alone gives it, apart from the derivation: abandon ... about, and the generator
        let first = try seed(of: cases[0])
        XCTAssertEqual(seedHex(first).prefix(16), "5eb00bbddcf06908")
        XCTAssertEqual(cases[0]["cardKey"] as? String, secp256k1G)
        XCTAssertEqual(cases[0]["scalar"] as? String, "a0bf57528b24713988d0da28e3031fb838086d9a6b7aa7e379e744004d6df85a")
    }

    func testTheOwnerKeyFollowsTheSeedAndTheCardsKeyAndNothingElse() throws {
        let seed = try NUT13.seed(mnemonic: abandonAbout)
        let other = try NUT13.seed(mnemonic: "legal winner thank year wave sausage worth useful legal winner thank yellow")
        func d(_ seed: NUT13.Seed, _ key: String) -> String {
            NUT13.hex(CardOwner.scalar(seed: seed, cardKey: bytes(key)) ?? [])
        }
        let first = d(seed, secp256k1G)
        XCTAssertEqual(first.count, 64)
        XCTAssertEqual(d(seed, secp256k1G), first, "the same seed and card, the same key: it is derived again on a new phone")
        XCTAssertNotEqual(d(other, secp256k1G), first, "another seed")
        XCTAssertNotEqual(d(seed, "02" + String(repeating: "11", count: 32)), first, "another card")
        // one bit of the key: the first byte, the last byte
        XCTAssertNotEqual(d(seed, "03" + String(secp256k1G.dropFirst(2))), first)
        XCTAssertNotEqual(d(seed, String(secp256k1G.dropLast(2)) + "99"), first)
        // and it is not a keyset's secret
        let keyset = try NUT13.derive(seed: seed, keysetId: "01" + String(repeating: "ab", count: 32), start: 0, count: 1)
        XCTAssertNotEqual(NUT13.hex(keyset[0].secret), first)
    }

    /// 256-bit values are below 2n, so mod n is one subtraction, whatever the value.
    func testTheReductionIsOneSubtractionOfP256sOrder() throws {
        let fixture = try self.fixture("card-owner-vectors.json")
        XCTAssertEqual(NUT13.hex(CardOwner.order), fixture["n"] as? String)
        let table = try XCTUnwrap(fixture["reductions"] as? [[String: String]])
        XCTAssertGreaterThanOrEqual(table.count, 8)
        for row in table {
            let got = NUT13.reducedOnce(bytes(try XCTUnwrap(row["hash"])), modulo: CardOwner.order)
            XCTAssertEqual(NUT13.hex(got), row["reduced"], "\(row["hash"] ?? "")")
        }
        // the edges, built here: n is 0, n + 1 is 1, n − 1 stays, the largest 256-bit value is 2^256 − 1 − n
        let n = CardOwner.order
        var nMinusOne = n, nPlusOne = n
        nMinusOne[31] -= 1
        nPlusOne[31] += 1
        let zero = [UInt8](repeating: 0, count: 32)
        XCTAssertEqual(NUT13.reducedOnce(n, modulo: n), zero)
        XCTAssertEqual(NUT13.reducedOnce(nPlusOne, modulo: n), Array(zero.dropLast()) + [1])
        XCTAssertEqual(NUT13.reducedOnce(nMinusOne, modulo: n), nMinusOne)
        XCTAssertEqual(NUT13.reducedOnce(zero, modulo: n), zero)
        XCTAssertEqual(NUT13.hex(NUT13.reducedOnce([UInt8](repeating: 0xFF, count: 32), modulo: n)),
                       "00000000ffffffff00000000000000004319055258e8617b0c46353d039cdaae")
        // secp256k1's order is still the one the other callers get
        XCTAssertEqual(NUT13.reducedOnce(NUT13.order), zero)
    }

    /// A value of 0 (or n, which is 0 too) is not a key: the next counter is tried, as many as it takes.
    func testAScalarThatIsZeroTriesTheNextCounter() {
        let zero = [UInt8](repeating: 0, count: 32)
        let one: [UInt8] = Array(zero.dropLast()) + [1]
        let five: [UInt8] = Array(zero.dropLast()) + [5]
        var asked: [UInt8] = []
        XCTAssertEqual(CardOwner.scalar { counter in asked.append(counter); return counter == 0 ? zero : one }, one)
        XCTAssertEqual(asked, [0, 1], "0 is no key, so counter 1")
        asked = []
        XCTAssertEqual(CardOwner.scalar { counter in asked.append(counter); return counter < 3 ? CardOwner.order : five }, five)
        XCTAssertEqual(asked, [0, 1, 2, 3], "n is 0 mod n, as 0 is")
        asked = []
        XCTAssertEqual(CardOwner.scalar { counter in asked.append(counter); return one }, one)
        XCTAssertEqual(asked, [0], "a key at once asks once")
        asked = []
        XCTAssertNil(CardOwner.scalar { counter in asked.append(counter); return zero })
        XCTAssertEqual(asked.count, 256)
        XCTAssertEqual(asked.last, 255)
    }

    /// The message hashed: the tag, a zero byte, the card's key, and from counter 1 on that counter.
    func testTheHashedMessageHasACounterOnlyAfterTheFirstTry() {
        let key = bytes(secp256k1G)
        let head = "4361736875436172642f6f776e6572" + "00" + secp256k1G   // "CashuCard/owner", 00, the key
        XCTAssertEqual(NUT13.hex(CardOwner.hashInput(cardKey: key, counter: 0)), head)
        XCTAssertEqual(NUT13.hex(CardOwner.hashInput(cardKey: key, counter: 1)), head + "01")
        XCTAssertEqual(NUT13.hex(CardOwner.hashInput(cardKey: key, counter: 255)), head + "ff")
        XCTAssertEqual(CardOwner.tag, Array("CashuCard/owner".utf8))
    }

    func testOnlyACompressedKeyIsACardKey() {
        let body = [UInt8](repeating: 0x11, count: 32)
        XCTAssertTrue(CardOwner.isCardKey([0x02] + body))
        XCTAssertTrue(CardOwner.isCardKey([0x03] + body))
        for first: UInt8 in [0x00, 0x01, 0x04, 0x05, 0xFF] {
            XCTAssertFalse(CardOwner.isCardKey([first] + body), "starts \(first)")
        }
        XCTAssertFalse(CardOwner.isCardKey([]))
        XCTAssertFalse(CardOwner.isCardKey([0x02] + body.dropLast()), "32 bytes")
        XCTAssertFalse(CardOwner.isCardKey([0x02] + body + [0x11]), "34 bytes")
        XCTAssertFalse(CardOwner.isCardKey([0x04] + body + body), "an uncompressed key, 65 bytes")
    }

    // MARK: What the owner key may sign

    /// The card's c from the words, held to the card program's own vector (spec/vectors/owner-c.json, BIP-39's test words): s from
    /// the seed and the card's key, the envelope sealed to its PIN key, the check, c at n = 1, and the n a c is found at.
    func testTheOwnersCIsTheCardProgramsVector() throws {
        let v = try fixture("cashucard-owner-c.json")
        func hex(_ k: String) throws -> [UInt8] { bytes(try XCTUnwrap(v[k] as? String)) }
        let seed = try NUT13.seed(mnemonic: try XCTUnwrap(v["words"] as? String))
        let card = try hex("cardKey"), pinKey = try hex("pinKey")
        let s = CardOwner.ownerS(seed: seed, cardKey: card)
        XCTAssertEqual(s, try hex("s"))
        XCTAssertTrue(CardOwner.pinKeySigned(cardKey: card, pinKey: pinKey, sig: try hex("pinKeySig")), "the card key signed its PIN key")
        var badSig = try hex("pinKeySig")
        badSig[5] ^= 1
        XCTAssertFalse(CardOwner.pinKeySigned(cardKey: card, pinKey: pinKey, sig: badSig))
        XCTAssertFalse(CardOwner.pinKeySigned(cardKey: pinKey, pinKey: pinKey, sig: try hex("pinKeySig")), "signed by another key")
        XCTAssertEqual(try CardOwner.envelope(s: s, pinKey: pinKey, e: try hex("e")), try hex("envelope"))
        XCTAssertEqual(CardOwner.cCheck(s: s), try hex("check"))
        XCTAssertEqual(CardOwner.ownerC(s: s, n: 1), try hex("c"))
        XCTAssertEqual(CardOwner.cNumber(s: s, c: try hex("c")), 1)
        XCTAssertEqual(CardOwner.cNumber(s: s, c: CardOwner.ownerC(s: s, n: 9)), 9)
        XCTAssertNil(CardOwner.cNumber(s: s, c: [UInt8](repeating: 0x11, count: 32)), "a c no n gives")
        // a fresh envelope each time
        let one = try CardOwner.envelope(s: s, pinKey: pinKey), two = try CardOwner.envelope(s: s, pinKey: pinKey)
        XCTAssertEqual(one.count, 113)
        XCTAssertNotEqual(one, two)
        // the page's two shapes, and nothing else
        let sig = NUT13.hex(try hex("pinKeySig"))
        XCTAssertEqual(CardOwner.cRequest(["key": NUT13.hex(card), "pinKey": NUT13.hex(pinKey), "pinSig": sig]), .seal(card: card, pinKey: pinKey, sig: try hex("pinKeySig")))
        XCTAssertEqual(CardOwner.cRequest(["key": NUT13.hex(card), "c": NUT13.hex(try hex("c"))]), .find(card: card, c: try hex("c")))
        XCTAssertNil(CardOwner.cRequest(["key": NUT13.hex(card), "pinKey": NUT13.hex(pinKey), "pinSig": NUT13.hex(badSig)]), "a PIN key the card did not sign")
        XCTAssertNil(CardOwner.cRequest(["key": NUT13.hex(card), "pinKey": NUT13.hex(pinKey)]))
        XCTAssertNil(CardOwner.cRequest(["key": NUT13.hex(card), "c": "00"]))
        XCTAssertNil(CardOwner.cRequest(["key": NUT13.hex(card), "c": NUT13.hex(try hex("c")), "pinKey": NUT13.hex(pinKey), "pinSig": sig]))
        XCTAssertEqual(CardOwner.cRequest(["key": NUT13.hex(card), "n": 1]), .derive(card: card, n: 1))
        XCTAssertFalse(try XCTUnwrap(CardOwner.cRequest(["key": NUT13.hex(card), "n": 1])).needsCard, "the c of an n needs no card held")
        XCTAssertTrue(try XCTUnwrap(CardOwner.cRequest(["key": NUT13.hex(card), "c": NUT13.hex(try hex("c"))])).needsCard)
        for bad in [0, 257, 1.5, -1, true, "1"] as [Any] { XCTAssertNil(CardOwner.cRequest(["key": NUT13.hex(card), "n": bad]), "\(bad)") }
    }

    /// The seven names, and nothing the card also signs or verifies: LOCK_CARD and the tag are not here.
    func testTheLabelsAreSixAndNoNameStartsAnother() {
        let names = CardOwner.Label.allCases.map { $0.rawValue }
        XCTAssertEqual(Set(names), ["change-pin", "set-limit", "set-owner", "set-card", "load", "reset", "refresh"])
        XCTAssertEqual(names.count, 7)
        for a in names {
            for b in names where a != b {
                XCTAssertFalse(a.hasPrefix(b), "\(a) starts with \(b), so a signature could name either")
            }
            // what is signed never begins as a lock, a time or the card's own proof does
            let signed = CardOwner.message(label: CardOwner.Label(rawValue: a) ?? .load, nonce: bytes(nonceText), value: [])
            for other in ["CashuCard/lock", "CashuCard/tag", "CashuCard/auth", "CashuCard/seal", "CashuCard/pinkey", "FoxyCard/"] {
                XCTAssertFalse(signed.starts(with: Array(other.utf8)), "\(a) signs as \(other)")
            }
        }
    }

    /// SET_CARD's data: unit (1), refund key (33), time key (65), mint length (1), mint. `carried` is
    /// how many bytes of mint follow, when that is not what the length byte says. `noTimeKey`: the
    /// 65 bytes are zeros, as a card of software 1.15 and on is given (it has no time key);
    /// `spoilTimeKey` then sets one of the 65 to 1. `design` is what follows the mint: the three
    /// bytes of the card's design (software 1.10 and on), or whatever a test puts there.
    private func record(unit: UInt8 = 1, timeKeyFirst: UInt8 = 0x04, noTimeKey: Bool = false, spoilTimeKey: Int? = nil,
                        length: Int, carried: Int? = nil, design: [UInt8] = []) -> [UInt8] {
        var out: [UInt8] = [unit, 0x02]
        out += [UInt8](repeating: 0x22, count: 32)
        var key: [UInt8] = noTimeKey ? [UInt8](repeating: 0x00, count: 65) : [timeKeyFirst] + [UInt8](repeating: 0x33, count: 64)
        if let at = spoilTimeKey { key[at] = 0x01 }
        out += key
        out.append(UInt8(truncatingIfNeeded: length))
        out += [UInt8](repeating: 0x6D, count: carried ?? length)
        out += design
        return out
    }

    func testEachLabelTakesTheShapeOfValueItsCommandReads() {
        let digits = { (n: Int) in [UInt8](repeating: 0x35, count: n) }
        // change-pin: 4 to 8 ASCII digits
        for n in 4...8 { XCTAssertTrue(CardOwner.Label.changePin.accepts(digits(n)), "\(n) digits") }
        for bad in [[], digits(3), digits(9), [0x31, 0x32, 0x33, 0x3A], [0x31, 0x32, 0x33, 0x2F], [0x31, 0x32, 0x33, 0x20], [0x31, 0x32, 0x33, 0x00],
                    [0x61, 0x62, 0x63, 0x64], [0x31, 0x32, 0x33, 0xB1]] as [[UInt8]] {
            XCTAssertFalse(CardOwner.Label.changePin.accepts(bad), "\(bad)")
        }
        // set-limit: exactly 4 bytes (the day's limit), exactly 8 (the day's and the one tap's), or exactly 12 (and the no-PIN allowance)
        XCTAssertTrue(CardOwner.Label.setLimit.accepts([0, 0, 0, 0]))
        XCTAssertTrue(CardOwner.Label.setLimit.accepts([0xFF, 0xFF, 0xFF, 0xFF]))
        XCTAssertTrue(CardOwner.Label.setLimit.accepts([0, 0, 0, 0, 0, 0, 0x13, 0x88]))
        XCTAssertTrue(CardOwner.Label.setLimit.accepts([0, 0, 0, 0, 0, 0, 0x13, 0x88, 0, 0, 0x27, 0x10]))
        // Cashu Card 2.3: then the rollover budget (1 to 30), then the rate (sats per dollar), then the no-PIN window's switch (00 or 01)
        let three: [UInt8] = [0, 0, 0, 0, 0, 0, 0x03, 0xE8, 0, 0, 0, 0xC8]
        XCTAssertTrue(CardOwner.Label.setLimit.accepts(three + [7]))
        XCTAssertTrue(CardOwner.Label.setLimit.accepts(three + [30, 0, 0, 0x03, 0xE8]))
        XCTAssertTrue(CardOwner.Label.setLimit.accepts(three + [1, 0, 0, 0x03, 0xE8, 1]))
        XCTAssertTrue(CardOwner.Label.setLimit.accepts(three + [7, 0, 0, 0, 0, 0]))
        for budget: UInt8 in [0, 31, 0xFF] { XCTAssertFalse(CardOwner.Label.setLimit.accepts(three + [budget, 0, 0, 0x03, 0xE8]), "budget \(budget)") }
        for window: UInt8 in [2, 0xFF] { XCTAssertFalse(CardOwner.Label.setLimit.accepts(three + [7, 0, 0, 0x03, 0xE8, window]), "switch \(window)") }
        // (sixteen bytes were a card before 2.3's: no card this phone talks to takes them)
        for n in [0, 1, 3, 5, 6, 7, 9, 10, 11, 14, 15, 16, 19, 20] { XCTAssertFalse(CardOwner.Label.setLimit.accepts([UInt8](repeating: 1, count: n)), "\(n) bytes") }
        // set-owner: 65 bytes, 04 first; or those and a Bitcoin block header (80), the anchor of the card's clock
        let key = [0x04] + [UInt8](repeating: 0x55, count: 64)
        let header = [UInt8](repeating: 0x66, count: 80)
        XCTAssertTrue(CardOwner.Label.setOwner.accepts(key))
        XCTAssertTrue(CardOwner.Label.setOwner.accepts(key + header), "the key and an anchor")
        for first: UInt8 in [0x00, 0x02, 0x03, 0x05, 0xFF] {
            XCTAssertFalse(CardOwner.Label.setOwner.accepts([first] + key.dropFirst()), "starts \(first)")
            XCTAssertFalse(CardOwner.Label.setOwner.accepts([first] + key.dropFirst() + header), "starts \(first), with an anchor")
        }
        XCTAssertFalse(CardOwner.Label.setOwner.accepts(Array(key.dropLast())))
        XCTAssertFalse(CardOwner.Label.setOwner.accepts(key + [0x55]))
        XCTAssertFalse(CardOwner.Label.setOwner.accepts(key + header.dropLast()), "an anchor of 79 bytes")
        // and with the check of the owner's c (16) last: 81 or 161 bytes
        let check = [UInt8](repeating: 0x77, count: 16)
        XCTAssertTrue(CardOwner.Label.setOwner.accepts(key + check), "the key and the owner's c's check")
        XCTAssertTrue(CardOwner.Label.setOwner.accepts(key + header + check), "the key, an anchor and the check")
        XCTAssertFalse(CardOwner.Label.setOwner.accepts(key + header + [0x66]), "an anchor of 81 bytes")
        XCTAssertFalse(CardOwner.Label.setOwner.accepts(key + header + check + [0x66]), "162 bytes")
        // refresh: a header (80), or the header and 01 (the owner's back form)
        XCTAssertTrue(CardOwner.Label.refresh.accepts(header))
        XCTAssertTrue(CardOwner.Label.refresh.accepts(header + [0x01]))
        for bad in [[], Array(header.dropLast()), header + [0x00], header + [0x02], header + [0x01, 0x01]] as [[UInt8]] {
            XCTAssertFalse(CardOwner.Label.refresh.accepts(bad), "\(bad.count) bytes")
        }
        XCTAssertFalse(CardOwner.Label.setOwner.accepts(key + key), "two keys")
        XCTAssertFalse(CardOwner.Label.setOwner.accepts([]))
        // set-card: 100 + L bytes for a mint of L, 1 to 77, the 65 bytes the card does not read (index 34 on) starting 04, or all zeros
        for length in [1, 2, 24, 76, 77] { XCTAssertTrue(CardOwner.Label.setCard.accepts(record(length: length)), "mint of \(length)") }
        for length in [1, 24, 77] { XCTAssertTrue(CardOwner.Label.setCard.accepts(record(noTimeKey: true, length: length)), "no time key, mint of \(length)") }
        for at in [0, 1, 30, 63, 64] { XCTAssertFalse(CardOwner.Label.setCard.accepts(record(noTimeKey: true, spoilTimeKey: at, length: 5)), "zeros but for byte \(at) of the time key") }
        XCTAssertFalse(CardOwner.Label.setCard.accepts(record(length: 0)), "no mint")
        for length in [78, 79, 80, 81] {
            XCTAssertFalse(CardOwner.Label.setCard.accepts(record(length: length)), "a mint of \(length) bytes: past the 77 a card takes")
            XCTAssertFalse(CardOwner.Label.setCard.accepts(record(noTimeKey: true, length: length)), "a mint of \(length) bytes, no time key")
        }
        XCTAssertFalse(CardOwner.Label.setCard.accepts(record(length: 255)))
        XCTAssertFalse(CardOwner.Label.setCard.accepts(record(length: 5, carried: 4)), "says 5 and carries 4")
        XCTAssertFalse(CardOwner.Label.setCard.accepts(record(length: 5, carried: 6)), "says 5 and carries 6")
        XCTAssertFalse(CardOwner.Label.setCard.accepts(record(length: 5, carried: 0)))
        XCTAssertFalse(CardOwner.Label.setCard.accepts(record(timeKeyFirst: 0x02, length: 5)), "a time key that is not uncompressed")
        XCTAssertFalse(CardOwner.Label.setCard.accepts(record(timeKeyFirst: 0x00, length: 5)), "a first byte of zero and a key after it")
        XCTAssertFalse(CardOwner.Label.setCard.accepts(Array(record(length: 5).prefix(99))), "shorter than the fixed part")
        XCTAssertFalse(CardOwner.Label.setCard.accepts(Array(record(length: 5).prefix(100))), "the fixed part and a length with no mint")
        XCTAssertFalse(CardOwner.Label.setCard.accepts([]))
        // load: nothing at all
        XCTAssertTrue(CardOwner.Label.load.accepts([]))
        for n in 1...3 { XCTAssertFalse(CardOwner.Label.load.accepts([UInt8](repeating: 0, count: n)), "\(n) bytes") }
    }

    /// A card of software 1.10 and on keeps its design after its mint: a code of three characters, each a
    /// capital letter or a digit, or three zeros for none. A record that leaves the three bytes off clears
    /// the card's design, so the record such a card is moved with carries them, and its owner signs it.
    /// Nothing else follows a mint, and the rest of the record is held to what it was.
    func testSetCardTakesADesignAfterTheMintAndNothingElseThere() {
        let setCard = CardOwner.Label.setCard
        let code = { (text: String) in Array(text.utf8) }
        // a code of three, after a time key and after none
        for text in ["FX1", "FL1", "EL1", "AAA", "ZZZ", "000", "999", "A0Z", "9Z0"] {
            XCTAssertTrue(setCard.accepts(record(length: 24, design: code(text))), "\(text), with a time key")
            XCTAssertTrue(setCard.accepts(record(noTimeKey: true, length: 24, design: code(text))), "\(text), with no time key")
        }
        // or three zeros, which is no design
        XCTAssertTrue(setCard.accepts(record(length: 24, design: [0, 0, 0])), "three zeros, with a time key")
        XCTAssertTrue(setCard.accepts(record(noTimeKey: true, length: 24, design: [0, 0, 0])), "three zeros, with no time key")
        // after a mint of 1 to 77, which is as long as a card that keeps a design takes one: 180 bytes at the most, as with none
        for length in [1, 2, 76, 77] {
            XCTAssertTrue(setCard.accepts(record(noTimeKey: true, length: length, design: code("FX1"))), "a design after a mint of \(length)")
            XCTAssertTrue(setCard.accepts(record(length: length, design: [0, 0, 0])), "three zeros after a mint of \(length)")
        }
        XCTAssertEqual(record(length: 77, design: code("FX1")).count, CardOwner.mostValueBytes)
        for length in [78, 79, 80, 81] {
            XCTAssertFalse(setCard.accepts(record(noTimeKey: true, length: length, design: code("FX1"))), "a design after a mint of \(length)")
            XCTAssertFalse(setCard.accepts(record(length: length, design: [0, 0, 0])), "three zeros after a mint of \(length)")
        }
        XCTAssertFalse(setCard.accepts(record(length: 0, design: code("FX1"))), "a design and no mint")
        // one byte, two, four or six after the mint are no design, whatever they are
        for extra in [code("F"), code("FX"), code("FX1A"), code("FX1FX1"), [0], [0, 0], [0, 0, 0, 0]] {
            XCTAssertFalse(setCard.accepts(record(length: 24, design: extra)), "\(extra.count) bytes after the mint")
            XCTAssertFalse(setCard.accepts(record(noTimeKey: true, length: 24, design: extra)), "\(extra.count) bytes after the mint, with no time key")
        }
        // each of the three is a capital letter or a digit: not the byte either side of those, and not a lower-case letter
        for bad: UInt8 in [0x01, 0x20, 0x2F, 0x3A, 0x40, 0x5B, 0x60, 0x61, 0x66, 0x7A, 0x7B, 0x80, 0xC6, 0xFF] {
            for at in 0..<3 {
                var design = code("FX1")
                design[at] = bad
                XCTAssertFalse(setCard.accepts(record(length: 24, design: design)), "byte \(bad) at \(at) of the design")
            }
        }
        XCTAssertFalse(setCard.accepts(record(length: 24, design: code("fx1"))), "a design in lower case")
        XCTAssertFalse(setCard.accepts(record(length: 24, carried: 27)), "three more bytes of mint than the length says")
        // three zeros or three characters, and not some of each
        for mixed: [UInt8] in [[0, 0x58, 0x31], [0x46, 0, 0x31], [0x46, 0x58, 0], [0, 0, 0x31], [0, 0x58, 0], [0x46, 0, 0]] {
            XCTAssertFalse(setCard.accepts(record(length: 24, design: mixed)), "zeros and characters: \(mixed)")
        }
        // and what comes before the design is read as it always was
        XCTAssertFalse(setCard.accepts(record(timeKeyFirst: 0x02, length: 24, design: code("FX1"))), "a design after a time key that is not uncompressed")
        XCTAssertFalse(setCard.accepts(record(noTimeKey: true, spoilTimeKey: 30, length: 24, design: code("FX1"))), "a design after zeros but for one byte of the time key")
        XCTAssertFalse(setCard.accepts(record(length: 24, carried: 23, design: code("FX1"))), "a design after a mint one byte short")
        XCTAssertFalse(setCard.accepts(record(length: 24, carried: 25, design: code("FX1"))), "a design after a mint one byte long")
    }

    private let nonceText = "000102030405060708090a0b0c0d0e0f"

    private func sign(_ label: Any?, _ value: Any?, key: Any? = nil, nonce: Any? = nil) -> [String: Any] {
        var body: [String: Any] = ["action": "cardOwnerSign", "id": "4"]   // what the bridge hands over, besides what was asked
        body["key"] = key ?? secp256k1G
        body["label"] = label
        body["nonce"] = nonce ?? nonceText
        body["value"] = value
        return body.compactMapValues { $0 is NSNull ? nil : $0 }
    }

    /// {key, label, nonce, value} as the page sends them: whole and exact, or nothing.
    func testASignRequestIsTheSixLabelsAndTheirValuesAndNothingElse() throws {
        let ok: [(String, String)] = [("change-pin", "31323334"), ("change-pin", "3132333435363738"), ("set-limit", "000186a0"),
                                      ("set-owner", "04" + String(repeating: "ab", count: 64)), ("load", ""), ("reset", ""),
                                      // a new owner with the header that anchors the card's clock
                                      ("set-owner", "04" + String(repeating: "ab", count: 64) + String(repeating: "cd", count: 80)),
                                      ("set-card", NUT13.hex(record(length: 24))),
                                      // with the card's design after the mint (software 1.10 and on), or three zeros for none
                                      ("set-card", NUT13.hex(record(noTimeKey: true, length: 24, design: Array("FX1".utf8)))),
                                      ("set-card", NUT13.hex(record(length: 77, design: [0, 0, 0])))]
        for (label, value) in ok {
            let request = try XCTUnwrap(CardOwner.signRequest(sign(label, value)), "\(label) \(value.prefix(8))")
            XCTAssertEqual(request.label.rawValue, label)
            XCTAssertEqual(request.key, bytes(secp256k1G))
            XCTAssertEqual(request.nonce, bytes(nonceText))
            XCTAssertEqual(NUT13.hex(request.value), value)
            XCTAssertTrue(request.isWellFormed)
        }
        // either case, as the key is
        let upper = try XCTUnwrap(CardOwner.signRequest(sign("set-limit", "000186A0", key: secp256k1G.uppercased(), nonce: nonceText.uppercased())))
        XCTAssertEqual(upper.value, [0, 1, 0x86, 0xA0])
        XCTAssertEqual(upper.key, bytes(secp256k1G))
        // a label that is not one of the six, however near: LOCK_CARD and the time in particular
        let labels: [Any] = ["lock", "time", "auth", "tag", "seal", "pinkey", "FoxyCard/lock", "FoxyCard/time", "FoxyCard/load", "FoxyCard/change-pin",
                             "CashuCard/lock", "CashuCard/load", "CashuCard/change-pin", "CashuCard/", "", " ",
                             "Load", "LOAD", "Change-Pin", "change-pin ", " load", "load\n", "load\0", "change_pin", "changePin", "setLimit",
                             "set-allowance", "set-", "set", "change-pin,load", 5, true, ["load"], ["label": "load"]]
        for label in labels {
            XCTAssertNil(CardOwner.signRequest(sign(label, "")), "label \(label)")
            XCTAssertNil(CardOwner.signRequest(sign(label, "31323334")), "label \(label) with a value")
        }
        XCTAssertNil(CardOwner.signRequest(sign(nil, "")), "no label")
        // a value that is not that label's, or not hex at all
        XCTAssertNil(CardOwner.signRequest(sign("load", "00")), "load takes nothing")
        // reset takes nothing, or the number of one opening of change (the let-go, card software 1.22), 0 to 7
        XCTAssertNotNil(CardOwner.signRequest(sign("reset", "00")), "the let-go of opening 0")
        XCTAssertNotNil(CardOwner.signRequest(sign("reset", "07")), "the let-go of opening 7")
        XCTAssertNil(CardOwner.signRequest(sign("reset", "08")), "no opening 8")
        XCTAssertNil(CardOwner.signRequest(sign("reset", "0000")), "one number at a time")
        /* red team 2026-11-22 H4: a yes to a reset is to the whole reset or one opening's let-go, never to an 80-byte reset (which no
         * flow asks), and an alert names an opening only for a value of one byte */
        let header = String(repeating: "04", count: 80)
        XCTAssertNil(CardOwner.approval(["label": "reset", "value": header], at: 0), "no yes to an 80-byte reset")
        XCTAssertNotNil(CardOwner.approval(["label": "reset", "value": ""], at: 0))
        XCTAssertNotNil(CardOwner.approval(["label": "reset", "value": "03"], at: 0))
        let anchored = CardOwner.Approval(label: "reset", value: [UInt8](repeating: 4, count: 80), mint: nil, units: nil, figures: nil, card: nil, keep: false, at: 0)
        XCTAssertEqual(CardOwner.question(for: anchored)?.title, "Reset this card?", "80 bytes are a whole reset, never one opening's change")
        let letGo = CardOwner.Approval(label: "reset", value: [3], mint: nil, units: nil, figures: nil, card: nil, keep: false, at: 0)
        XCTAssertEqual(CardOwner.question(for: letGo)?.title, "Give up this card's change?")
        // red team 2026-11-22 M5: a load is signed only for the card held, as it gave its key, in a session open now
        let held = bytes(secp256k1G)
        let load = CardOwner.SignRequest(key: held, label: .load, nonce: [UInt8](repeating: 9, count: 16), value: [])
        var inField = CardOwner.Seen()
        inField.key = held
        XCTAssertTrue(CardOwner.loadSigns(load, seen: inField, sessionOpen: true), "the card held, in an open session")
        XCTAssertFalse(CardOwner.loadSigns(load, seen: inField, sessionOpen: false), "no session open")
        XCTAssertFalse(CardOwner.loadSigns(load, seen: CardOwner.Seen(), sessionOpen: true), "no card gave its key in this tap")
        var another = inField
        another.key = [0x03] + [UInt8](repeating: 0x22, count: 32)
        XCTAssertFalse(CardOwner.loadSigns(load, seen: another, sessionOpen: true), "another card held")
        XCTAssertNil(CardOwner.signRequest(sign("change-pin", "313233")), "three digits")
        XCTAssertNil(CardOwner.signRequest(sign("change-pin", "3132333g")))
        XCTAssertNil(CardOwner.signRequest(sign("change-pin", "313233343")), "odd")
        XCTAssertNil(CardOwner.signRequest(sign("change-pin", "0x31323334")))
        XCTAssertNil(CardOwner.signRequest(sign("change-pin", " 31323334")))
        XCTAssertNil(CardOwner.signRequest(sign("set-limit", "00000000ff")))
        XCTAssertNil(CardOwner.signRequest(sign("set-owner", "02" + String(repeating: "ab", count: 64))))
        XCTAssertNil(CardOwner.signRequest(sign("set-owner", "04" + String(repeating: "ab", count: 64) + String(repeating: "cd", count: 79))), "an anchor of 79 bytes")
        XCTAssertNil(CardOwner.signRequest(sign("set-card", NUT13.hex(record(length: 78)))), "a mint past the 77 a card takes")
        XCTAssertNil(CardOwner.signRequest(sign("set-card", NUT13.hex(record(length: 81)))), "181 bytes: past the longest record")
        XCTAssertNil(CardOwner.signRequest(sign("set-card", NUT13.hex(record(length: 5, carried: 6)))))
        XCTAssertNil(CardOwner.signRequest(sign("set-card", NUT13.hex(record(length: 78, design: Array("FX1".utf8))))), "181 bytes: a design after a mint past 77")
        XCTAssertNil(CardOwner.signRequest(sign("set-card", NUT13.hex(record(length: 5, design: Array("fx1".utf8))))), "a design in lower case")
        XCTAssertNil(CardOwner.signRequest(sign("set-card", NUT13.hex(record(length: 5, design: Array("FX".utf8))))), "two bytes after the mint")
        XCTAssertNil(CardOwner.signRequest(sign("set-card", NUT13.hex(record(length: 5, design: Array("FX1A".utf8))))), "four bytes after the mint")
        XCTAssertNil(CardOwner.signRequest(sign("set-card", String(repeating: "00", count: 4_000))), "a long text is refused before it is read")
        for value in [5, true, ["31323334"], ["value": "31323334"]] as [Any] {
            XCTAssertNil(CardOwner.signRequest(sign("change-pin", value)), "value \(value)")
        }
        XCTAssertNil(CardOwner.signRequest(sign("load", nil)), "no value, not even for load")
        XCTAssertNil(CardOwner.signRequest(sign("load", NSNull())))
        // a nonce of 16 bytes as 32 hex characters, and no other
        let shortNonce = String(nonceText.dropLast(2)), oddNonce = String(nonceText.dropLast())
        let badNonces: [String] = ["", "00", shortNonce, oddNonce, nonceText + "00", nonceText + "0", oddNonce + "g",
                                   "0x" + shortNonce, " " + String(nonceText.dropFirst()),
                                   String(repeating: "é", count: 16), String(repeating: "00", count: 32)]
        for bad in badNonces {
            XCTAssertNil(CardOwner.signRequest(sign("load", "", nonce: bad)), "nonce \(bad.prefix(12))")
        }
        for bad in [5, true, [nonceText], NSNull()] as [Any] {
            XCTAssertNil(CardOwner.signRequest(sign("load", "", nonce: bad)), "nonce \(bad)")
        }
        var noNonce = sign("load", "")
        noNonce["nonce"] = nil
        XCTAssertNil(CardOwner.signRequest(noNonce))
        // and a key that is not a card's
        let tail = String(secp256k1G.dropFirst(2))
        let badKeys: [String] = ["", "02", String(secp256k1G.dropLast(2)), secp256k1G + "00", "04" + tail, "00" + tail,
                                 String(secp256k1G.dropLast()) + "g", " " + secp256k1G]
        for bad in badKeys {
            XCTAssertNil(CardOwner.signRequest(sign("load", "", key: bad)), "key \(bad.prefix(12))")
        }
        var noKey = sign("load", "")
        noKey["key"] = nil
        XCTAssertNil(CardOwner.signRequest(noKey))
    }

    func testAKeyRequestIsACardsCompressedKeyAndNothingElse() {
        XCTAssertEqual(CardOwner.key(from: secp256k1G), bytes(secp256k1G))
        XCTAssertEqual(CardOwner.key(from: secp256k1G.uppercased()), bytes(secp256k1G))
        XCTAssertEqual(CardOwner.key(from: "03" + String(repeating: "Ab", count: 32)), [0x03] + [UInt8](repeating: 0xAB, count: 32))
        let tail = String(secp256k1G.dropFirst(2))
        let notHex: [String] = ["", "02", String(secp256k1G.dropLast(2)), secp256k1G + "00", String(secp256k1G.dropLast()) + "g"]
        let notCompressed: [String] = ["04" + tail, "00" + tail, "01" + tail, "05" + tail, "ff" + tail, "0x" + tail, secp256k1G + "\n"]
        let wrongLength: [String] = ["02" + String(repeating: "é", count: 32), String(repeating: "02", count: 64), String(repeating: "0", count: 66)]
        let notStrings: [Any] = [5, NSNull(), true, [secp256k1G], ["key": secp256k1G]]
        let notKeys: [Any] = notHex + notCompressed + wrongLength + notStrings
        for bad in notKeys { XCTAssertNil(CardOwner.key(from: bad), "\(bad)") }
        XCTAssertNil(CardOwner.key(from: nil))
    }

    /// The card's own proofs (tests/fixtures/cashucard-owner-proofs.json, the Cashu Card spec's spec/vectors/owner.json as it is):
    /// one owner key's signature for each label the card takes, over the label, a nonce and a value. Each the phone may sign is
    /// one of its labels, its value has the shape that label takes here, and the message this builds for it is the one the
    /// card verifies; the labels it may not sign (LOCK_CARD's, the tag's, the clock's) are none of its own.
    func testTheCardsOwnProofsAreOverTheMessageThisBuilds() throws {
        let file = try fixture("cashucard-owner-proofs.json")
        let pub = try P256.Signing.PublicKey(x963Representation: Data(bytes(try XCTUnwrap(file["ownerKey"] as? String))))
        let proofs = try XCTUnwrap(file["proofs"] as? [[String: String]])
        var signable = 0, not = Set<String>()
        for p in proofs {
            let full = try XCTUnwrap(p["label"])
            XCTAssertTrue(full.hasPrefix("CashuCard/"), full)
            let short = String(full.dropFirst("CashuCard/".count))
            let nonce = bytes(try XCTUnwrap(p["nonce"])), value = bytes(try XCTUnwrap(p["value"]))
            let sig = try P256.Signing.ECDSASignature(derRepresentation: Data(bytes(try XCTUnwrap(p["signature"]))))
            guard let label = CardOwner.Label(rawValue: short) else {
                // a label the phone does not sign: what the card verifies for it is still "CashuCard/" and the name
                XCTAssertTrue(pub.isValidSignature(sig, for: Data(Array(full.utf8) + nonce + value)), full)
                not.insert(short)
                continue
            }
            let message = CardOwner.message(label: label, nonce: nonce, value: value)
            XCTAssertTrue(pub.isValidSignature(sig, for: Data(message)), "\(full): the card's proof is over the message this builds")
            XCTAssertTrue(label.accepts(value), "\(full) \(value.count) bytes: a value of the shape the card takes")
            signable += 1
        }
        XCTAssertGreaterThanOrEqual(signable, 8, "a proof for every label the phone signs")
        XCTAssertTrue(not.isSuperset(of: ["lock", "tag"]), "LOCK_CARD and the tag are the card's and never the phone's: \(not)")
        XCTAssertNil(CardOwner.Label(rawValue: "lock"))
        XCTAssertNil(CardOwner.Label(rawValue: "tag"))
    }

    /// What Node signed, checked here with CryptoKit; and what this signs, checked against Node's public key.
    func testTheSignaturesNodeMadeVerifyAndSoDoOurs() throws {
        var checked = 0
        for c in try ownerCases() {
            let seed = try self.seed(of: c)
            let card = try XCTUnwrap(c["cardKey"] as? String)
            let pub = try P256.Signing.PublicKey(x963Representation: Data(bytes(try XCTUnwrap(c["pub"] as? String))))
            let list = try XCTUnwrap(c["signatures"] as? [[String: String]])
            XCTAssertEqual(list.map { $0["label"] ?? "" }, CardOwner.Label.allCases.map { $0.rawValue }, "every label, in this order")
            for s in list {
                let body = sign(s["label"], s["value"], key: card, nonce: s["nonce"])
                let request = try XCTUnwrap(CardOwner.signRequest(body), "the fixture's \(s["label"] ?? "") passes its own shape checks")
                // the message is the one Node signed
                let message = CardOwner.message(label: request.label, nonce: request.nonce, value: request.value)
                XCTAssertEqual(NUT13.hex(message), s["message"], s["label"] ?? "")
                XCTAssertEqual(Array(("CashuCard/" + request.label.rawValue).utf8) + request.nonce + request.value, message)
                // Node's signature verifies here ...
                let theirs = try P256.Signing.ECDSASignature(derRepresentation: Data(bytes(try XCTUnwrap(s["sig"]))))
                XCTAssertTrue(pub.isValidSignature(theirs, for: Data(message)), "Node's \(s["label"] ?? "")")
                // ... and ours verifies against the public key Node gave, and against nothing near it
                let der = try CardOwner.signature(for: request, seed: seed)
                let ours = try P256.Signing.ECDSASignature(derRepresentation: Data(der))
                XCTAssertTrue(pub.isValidSignature(ours, for: Data(message)), "ours, for \(s["label"] ?? "")")
                var wrong = message
                wrong[wrong.count - 1] ^= 1
                XCTAssertFalse(pub.isValidSignature(ours, for: Data(wrong)), "a changed message")
                checked += 1
            }
        }
        XCTAssertEqual(checked, 21, "three seeds, each signing every label: seven since REFRESH")
    }

    /// A new owner key is a point on P-256, and not only 65 bytes that begin 04:
    /// a card given anything else would take no owner's order again.
    func testANewOwnerKeyIsAPointOnTheCurve() throws {
        let g = bytes("046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296"
                      + "4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5")
        XCTAssertTrue(CardOwner.isOwnerKey(g), "P-256's generator")
        XCTAssertTrue(CardOwner.isOwnerKey(g + [UInt8](repeating: 0x66, count: 80)), "and with the header that anchors the card's clock after it")
        XCTAssertFalse(CardOwner.isOwnerKey(g + [UInt8](repeating: 0x66, count: 79)), "not with 79 bytes after it")
        XCTAssertFalse(CardOwner.isOwnerKey(g + [UInt8](repeating: 0x66, count: 81)), "nor 81")
        for c in try ownerCases() {
            XCTAssertTrue(CardOwner.isOwnerKey(bytes(try XCTUnwrap(c["pub"] as? String))), "an owner key the seed makes")
        }
        var offCurve = g
        offCurve[64] ^= 1
        let anchor = [UInt8](repeating: 0x66, count: 80)
        let noPoint: [UInt8] = [0x04] + [UInt8](repeating: 0x55, count: 64)
        let zeros: [UInt8] = [0x04] + [UInt8](repeating: 0, count: 64)
        let compressed: [UInt8] = [0x02] + Array(g.dropFirst())
        let notKeys: [[UInt8]] = [offCurve, noPoint, zeros, compressed, Array(g.dropLast()), [], offCurve + anchor, noPoint + anchor]
        for notAKey in notKeys {
            XCTAssertFalse(CardOwner.isOwnerKey(notAKey), NUT13.hex(notAKey))
        }
    }

    /// The keeper's yes before the tap, by label: exact bytes for change-pin,
    /// reset and set-owner; a mint and units for set-card; which figures for
    /// set-limit. Load is asked nothing, and anything else is no approval.
    func testAnApprovalTakesTheShapeItsLabelNames() throws {
        let at: TimeInterval = 1_000
        func approve(_ body: [String: Any]) -> CardOwner.Approval? { CardOwner.approval(body, at: at) }
        let card = "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"
        XCTAssertEqual(approve(["label": "change-pin", "value": "31323334"])?.value, Array("1234".utf8))
        XCTAssertNil(approve(["label": "change-pin", "value": "313233"]), "three digits")
        XCTAssertEqual(approve(["label": "reset", "value": ""])?.value, [])
        XCTAssertEqual(approve(["label": "reset", "value": "03", "card": card])?.card, bytes(card))
        XCTAssertNil(approve(["label": "reset", "value": "08"]))
        XCTAssertNil(approve(["label": "set-owner", "value": "04" + String(repeating: "55", count: 64)]), "no point on the curve")
        XCTAssertNil(approve(["label": "load"]), "a top-up is asked nothing")
        XCTAssertNil(approve(["label": "lock"]))
        let move = try XCTUnwrap(approve(["label": "set-card", "mint": "https://mint.example.com/Bitcoin", "units": ["usd"], "card": card, "keep": true]))
        XCTAssertEqual(move.mint, Array("https://mint.example.com/Bitcoin".utf8))
        XCTAssertEqual(move.units, [0x01])
        XCTAssertTrue(move.keep)
        XCTAssertNil(approve(["label": "set-card", "mint": "https://mint.example.com", "keep": true]), "a kept move names its card")
        XCTAssertNil(approve(["label": "set-card", "mint": "x.com Nothing changes"]), "a mint is printable and has no spaces")
        XCTAssertNil(approve(["label": "set-card", "mint": "https://m.example", "units": ["eur"]]))
        // a mint of 77 bytes at the most, the longest a card takes
        XCTAssertNotNil(approve(["label": "set-card", "mint": "https://" + String(repeating: "m", count: 69)]), "a mint of 77 bytes")
        XCTAssertNil(approve(["label": "set-card", "mint": "https://" + String(repeating: "m", count: 70)]), "a mint of 78 bytes")
        // a new owner with the block header that anchors the card's clock: the key is still a point
        let g = "046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c2964fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5"
        XCTAssertEqual(approve(["label": "set-owner", "value": g + String(repeating: "66", count: 80)])?.value.map { $0.count }, 145)
        XCTAssertNil(approve(["label": "set-owner", "value": "04" + String(repeating: "55", count: 64) + String(repeating: "66", count: 80)]), "no point, with a header")
        let both = try XCTUnwrap(approve(["label": "set-limit", "figures": ["day", "noPin"], "numbers": ["day": 2000, "noPin": 500], "unit": "usd"]))
        XCTAssertEqual(both.figures, [.day, .noPin])
        XCTAssertEqual(both.numbers, [.day: 2000, .noPin: 500])
        XCTAssertEqual(both.cents, true)
        XCTAssertEqual(approve(["label": "set-limit", "figures": ["tap"], "numbers": ["tap": 5000], "unit": "sat"])?.cents, false)
        XCTAssertNil(approve(["label": "set-limit", "figures": ["day", "day"], "numbers": ["day": 1], "unit": "sat"]))
        XCTAssertNil(approve(["label": "set-limit", "figures": [], "numbers": [String: Any](), "unit": "sat"]))
        XCTAssertNil(approve(["label": "set-limit", "figures": ["rate"], "numbers": ["rate": 1], "unit": "sat"]), "the rate is the phone's price, not a figure the keeper sets")
        XCTAssertNil(approve(["label": "reset", "value": "", "card": "04" + String(card.dropFirst(2))]), "a card's key is a compressed key")
    }

    /// A yes to a limit carries the number of each figure it sets, as the card will hold it, and what those numbers are counted in:
    /// a yes that names a figure and no number for it, or a number that is no limit a card holds, is no yes.
    func testAYesToALimitCarriesItsNumbers() throws {
        func approve(_ body: [String: Any]) -> CardOwner.Approval? { CardOwner.approval(body, at: 0) }
        let tap: [String: Any] = ["label": "set-limit", "figures": ["tap"], "unit": "usd"]
        func with(_ extra: [String: Any]) -> [String: Any] { tap.merging(extra) { _, b in b } }
        XCTAssertEqual(approve(with(["numbers": ["tap": 1000]]))?.numbers, [.tap: 1000])
        XCTAssertEqual(approve(with(["numbers": ["tap": 4_294_967_295]]))?.numbers, [.tap: 4_294_967_295], "the most a card holds, said as it is")
        XCTAssertNil(approve(tap), "no numbers")
        XCTAssertNil(approve(with(["numbers": [String: Any]()])), "no number for the figure named")
        XCTAssertNil(approve(with(["numbers": ["noPin": 1000]])), "a number for another figure")
        XCTAssertNil(approve(with(["numbers": ["tap": 1000, "noPin": 5]])), "a number for a figure not named")
        XCTAssertNil(approve(with(["numbers": ["tap": -1]])), "below nothing")
        XCTAssertNil(approve(with(["numbers": ["tap": 4_294_967_296]])), "more than a card holds")
        XCTAssertNil(approve(with(["numbers": ["tap": 10.5]])), "not whole")
        XCTAssertNil(approve(with(["numbers": ["tap": "1000"]])), "a number, not text")
        XCTAssertNil(approve(with(["numbers": ["tap": true]])), "a number, not true")
        XCTAssertNil(approve(with(["numbers": "1000"])))
        XCTAssertNil(approve(with(["numbers": ["tap": 0]])), "0 is no limit, and only a figure named in off is set to none")
        XCTAssertNil(approve(with(["numbers": ["tap": 1000], "off": ["tap"]])), "and a figure named in off is set to 0")
        XCTAssertEqual(approve(with(["numbers": ["tap": 0], "off": ["tap"]]))?.off, [.tap])
        XCTAssertNil(approve(["label": "set-limit", "figures": ["tap"], "numbers": ["tap": 1000]]), "no unit")
        XCTAssertNil(approve(["label": "set-limit", "figures": ["tap"], "numbers": ["tap": 1000], "unit": "eur"]), "a unit that is neither")
        // a lift alone carries none
        XCTAssertNil(approve(["label": "set-limit", "lift": true])?.numbers)
    }

    /// A signature needs a yes for that command: the same bytes, the mint and
    /// unit chosen, the figure chosen with every other figure the card's own.
    func testASignatureMatchesOnlyTheYesItWasGiven() throws {
        let key = bytes("0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798")
        let other = bytes("03" + String(repeating: "11", count: 32))
        let nonce = [UInt8](repeating: 7, count: 16)
        func request(_ label: CardOwner.Label, _ value: [UInt8], key k: [UInt8]? = nil) -> CardOwner.SignRequest {
            CardOwner.SignRequest(key: k ?? key, label: label, nonce: nonce, value: value)
        }
        func approval(_ body: [String: Any]) throws -> CardOwner.Approval { try XCTUnwrap(CardOwner.approval(body, at: 0)) }
        let none = CardOwner.Seen()
        // exact bytes
        let pin = try approval(["label": "change-pin", "value": "31323334"])
        XCTAssertTrue(CardOwner.matches(request(.changePin, Array("1234".utf8)), pin, seen: none))
        XCTAssertFalse(CardOwner.matches(request(.changePin, Array("9999".utf8)), pin, seen: none), "another PIN")
        XCTAssertFalse(CardOwner.matches(request(.reset, []), pin, seen: none), "another command")
        let named = try approval(["label": "reset", "value": "", "card": NUT13.hex(key)])
        XCTAssertTrue(CardOwner.matches(request(.reset, []), named, seen: none))
        XCTAssertFalse(CardOwner.matches(request(.reset, [], key: other), named, seen: none), "another card")
        XCTAssertFalse(CardOwner.matches(request(.reset, [2]), named, seen: none), "a let-go is not a reset")
        // a record: the mint and unit said yes to
        let mint = Array("https://mint.example.com/Bitcoin".utf8)
        func record(_ unit: UInt8, _ mint: [UInt8]) -> [UInt8] {
            var r: [UInt8] = [unit]
            r += [0x02] + [UInt8](repeating: 0x44, count: 32)
            r += [0x04] + [UInt8](repeating: 0x33, count: 64)
            r.append(UInt8(mint.count))
            r += mint
            return r
        }
        let move = try approval(["label": "set-card", "mint": "https://mint.example.com/Bitcoin", "units": ["sat"]])
        XCTAssertTrue(CardOwner.matches(request(.setCard, record(0x00, mint)), move, seen: none))
        XCTAssertFalse(CardOwner.matches(request(.setCard, record(0x01, mint)), move, seen: none), "another unit")
        XCTAssertFalse(CardOwner.matches(request(.setCard, record(0x00, Array("https://evil.example".utf8))), move, seen: none), "another mint")
        let either = try approval(["label": "set-card", "mint": "https://mint.example.com/Bitcoin"])
        XCTAssertTrue(CardOwner.matches(request(.setCard, record(0x01, mint)), either, seen: none), "no unit named is either")
        // a limit: the figure chosen at its number, and every other figure the card's own, as it said in this tap
        let day = try approval(["label": "set-limit", "figures": ["day"], "numbers": ["day": 5000], "unit": "usd"])
        func u32(_ n: UInt32) -> [UInt8] { [UInt8(n >> 24), UInt8(n >> 16 & 0xff), UInt8(n >> 8 & 0xff), UInt8(n & 0xff)] }
        var seen = CardOwner.Seen()
        seen.limits = [.day: 1000, .tap: 200, .noPin: 50]
        seen.rate = 97_000
        seen.budget = 7; seen.proved = true  // its settings as a card that proved its key said them (R3)
        if seen.unit == nil { seen.unit = 0x01 }
        var dollars = CardOwner.Seen()
        dollars.unit = 0x01
        XCTAssertTrue(CardOwner.matches(request(.setLimit, u32(5000)), day, seen: dollars), "the day's alone needs no figure the card said")
        XCTAssertFalse(CardOwner.matches(request(.setLimit, u32(5000)), day, seen: none), "but its unit, which says what the number is in")
        XCTAssertTrue(CardOwner.matches(request(.setLimit, u32(5000) + u32(200) + u32(50) + [7] + u32(97_000)), day, seen: seen, pegs: [CardOwner.Peg(card: key).with(rate: 97_000)]))
        XCTAssertFalse(CardOwner.matches(request(.setLimit, u32(5001) + u32(200) + u32(50) + [7] + u32(97_000)), day, seen: seen, pegs: [CardOwner.Peg(card: key).with(rate: 97_000)]), "another number")
        XCTAssertFalse(CardOwner.matches(request(.setLimit, u32(5000) + u32(9_999) + u32(50) + [7] + u32(97_000)), day, seen: seen, pegs: [CardOwner.Peg(card: key).with(rate: 97_000)]),
                       "a figure not chosen, raised behind the keeper's back")
        XCTAssertFalse(CardOwner.matches(request(.setLimit, u32(5000) + u32(200)), day, seen: none), "and with nothing said by the card, no")
    }

    /// What signs with nobody asked: a rate written with the card's own figures,
    /// a limit in the tap that sets a card up, and a record at the card's own mint
    /// and unit (only its refund key changes, which SeedActions checks).
    func testWhatSignsUnaskedChangesNothingTheKeeperChose() {
        let key = bytes("0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798")
        let nonce = [UInt8](repeating: 7, count: 16)
        func u32(_ n: UInt32) -> [UInt8] { [UInt8(n >> 24), UInt8(n >> 16 & 0xff), UInt8(n >> 8 & 0xff), UInt8(n & 0xff)] }
        func request(_ label: CardOwner.Label, _ value: [UInt8]) -> CardOwner.SignRequest {
            CardOwner.SignRequest(key: key, label: label, nonce: nonce, value: value)
        }
        var seen = CardOwner.Seen(); seen.proved = true  // a card that proved its key in this tap (FOXY-HIGH-16)
        XCTAssertFalse(CardOwner.signsUnasked(request(.setLimit, u32(1) + u32(2) + u32(3) + [7] + u32(4)), seen: seen), "the card said nothing")
        seen.limits = [.day: 1, .tap: 2, .noPin: 3]
        seen.rate = 95_000
        seen.budget = 7
        if seen.unit == nil { seen.unit = 0x01 }
        // (the figures kept as the keeper's: what the card says in a tap is not, AND-H10)
        XCTAssertTrue(CardOwner.signsUnasked(request(.setLimit, u32(1) + u32(2) + u32(3) + [7] + u32(96_000)), seen: seen,
                                             pegs: [CardOwner.Peg(card: key, day: 1, tap: 2, noPin: 3, rate: 95_000)]), "the rate, within 10% of the one agreed")
        XCTAssertFalse(CardOwner.signsUnasked(request(.setLimit, u32(1) + u32(2) + u32(3) + [7] + u32(96_000)), seen: seen,
                                              pegs: [CardOwner.Peg(card: key).with(rate: 95_000)]), "with no figures kept, the card's own are asked (AND-H10)")
        XCTAssertFalse(CardOwner.signsUnasked(request(.setLimit, u32(1) + u32(2) + u32(3) + [7] + u32(96_000)), seen: seen), "with none agreed, only the card's own")
        XCTAssertFalse(CardOwner.signsUnasked(request(.setLimit, u32(9) + u32(2) + u32(3) + [7] + u32(96_000)), seen: seen))
        XCTAssertFalse(CardOwner.signsUnasked(request(.setLimit, u32(1) + u32(2)), seen: seen), "only a rate's own form")
        var setUp = CardOwner.Seen()
        setUp.unowned = true
        XCTAssertFalse(CardOwner.signsUnasked(request(.setLimit, u32(0) + u32(500) + u32(100)), seen: setUp),
                       "a card that says it has no owner is not taken at its word: its first numbers go on under its PIN")
        let mint = Array("https://mint.example.com".utf8)
        var record: [UInt8] = [0x00]
        record += [0x02] + [UInt8](repeating: 0x44, count: 32)
        record += [UInt8](repeating: 0, count: 65)
        record.append(UInt8(mint.count))
        record += mint
        var at = CardOwner.Seen(); at.proved = true; at.key = key  // a card that proved its key in this tap (FOXY-HIGH-16)
        XCTAssertFalse(CardOwner.signsUnasked(request(.setCard, record), seen: at))
        at.unit = 0x00
        at.mint = mint
        XCTAssertTrue(CardOwner.signsUnasked(request(.setCard, record), seen: at), "its own mint and unit")
        at.mint = Array("https://other.example".utf8)
        XCTAssertFalse(CardOwner.signsUnasked(request(.setCard, record), seen: at), "another mint needs a yes")
        for label in [CardOwner.Label.changePin, .reset, .setOwner] {
            XCTAssertFalse(CardOwner.signsUnasked(request(label, label == .changePin ? Array("1234".utf8) : []), seen: setUp), label.rawValue)
        }
    }

    /// A move kept for a later tap is for its card, its mint and its unit, and is used once.
    func testAKeptMoveIsForItsCardAndIsUsedOnce() throws {
        let key = bytes("0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798")
        let mint = Array("https://mint.example.com".utf8)
        var record: [UInt8] = [0x00]
        record += [0x02] + [UInt8](repeating: 0x44, count: 32)
        record += [UInt8](repeating: 0, count: 65)
        record.append(UInt8(mint.count))
        record += mint
        let request = CardOwner.SignRequest(key: key, label: .setCard, nonce: [UInt8](repeating: 1, count: 16), value: record)
        let move = try XCTUnwrap(CardOwner.approval(["label": "set-card", "mint": "https://mint.example.com", "units": ["sat"],
                                                     "card": NUT13.hex(key), "keep": true], at: 0))
        let elsewhere = try XCTUnwrap(CardOwner.approval(["label": "set-card", "mint": "https://mint.example.com",
                                                          "card": "03" + String(repeating: "11", count: 32), "keep": true], at: 0))
        let kept = CardOwner.keepMove(CardOwner.keepMove([], elsewhere), move)
        XCTAssertEqual(kept.count, 2)
        let left = try XCTUnwrap(CardOwner.useMove(kept, for: request, seen: CardOwner.Seen()))
        XCTAssertEqual(left, [elsewhere], "used, and only it")
        XCTAssertNil(CardOwner.useMove(left, for: request, seen: CardOwner.Seen()), "and not twice")
        XCTAssertEqual(CardOwner.keepMove(kept, move).count, 2, "a newer move for a card replaces the one before")
        // kept and read back as the Keychain holds it
        let data = try JSONEncoder().encode(kept)
        XCTAssertEqual(try JSONDecoder().decode([CardOwner.Approval].self, from: data), kept)
    }

    /// What the card said, as the phone carried it: its limits from GET_INFO, its
    /// record's unit and mint, and whether it had an owner.
    func testTheCardsOwnAnswersAreReadAsThePageReadsThem() {
        var info = [UInt8](repeating: 0, count: 51)
        info[16] = 1
        info[12...15] = [0, 0, 0x03, 0xE8]
        info[30...33] = [0, 0, 0, 0xC8]
        info[34...37] = [0, 0, 0, 0x32]
        XCTAssertEqual(CardOwner.limitsSeen(info, granted: false), [.day: 1000, .tap: 200, .noPin: 50], "a card that is not quick says its limit on one payment to anybody")
        XCTAssertEqual(CardOwner.limitsSeen(Array(info.prefix(42)), granted: false), [.day: 1000, .tap: 200, .noPin: 50])
        XCTAssertEqual(CardOwner.limitsSeen(info + [0, 0, 0, 0], granted: true), [.day: 1000, .tap: 200, .noPin: 50], "a card of 1.25 asked with P1 = 4: the 51 and four more")
        XCTAssertNil(CardOwner.limitsSeen(info + [0], granted: true))
        XCTAssertEqual(CardOwner.limitsSeen(Array(info.prefix(43)), granted: false), [.day: 1000, .tap: 200, .noPin: 50], "asked with P1 = 2: the 42 and the tag's byte")
        // a card of 2.3 asked with P1 = 4: 59 bytes, the 55, its profiles and its loads left today; every capability (FF), so its limit on one payment is said only after the grant
        var said = info + [0, 0, 0, 0, 0xFF, 0x03, 0x01, 0x2C]
        said[0] = 0x02
        said[1] = 0x03
        said[6] = 0xFF
        XCTAssertEqual(CardOwner.limitsSeen(said, granted: true), [.day: 1000, .tap: 200, .noPin: 50], "a card of 2.3, after the grant")
        said[30...33] = [0, 0, 0, 0]
        XCTAssertEqual(CardOwner.limitsSeen(said, granted: false), [.day: 1000, .noPin: 50], "and before it, with no figure for one payment")
        XCTAssertFalse(CardOwner.unownedSeen(said), "it has an owner")
        said[16] = 0
        XCTAssertTrue(CardOwner.unownedSeen(said), "and then none")
        XCTAssertTrue(CardOwner.unownedSeen(Array(said.prefix(43))))
        XCTAssertFalse(CardOwner.unownedSeen(said + [0]), "60 bytes are no answer")
        XCTAssertNil(CardOwner.limitsSeen(said + [0], granted: true))
        XCTAssertNil(CardOwner.limitsSeen(Array(said.prefix(57)), granted: true), "nor 57, the shape before the loads left")
        // a quick card says its limit on one payment only to its owner's grant in the tap, and 0 before it: not known then
        var quick = info
        quick[6] = 31
        quick[30...33] = [0, 0, 0, 0]
        XCTAssertEqual(CardOwner.limitsSeen(quick + [0, 0, 0, 0], granted: false), [.day: 1000, .noPin: 50], "read before the grant: no figure for one payment")
        quick[30...33] = [0, 0, 0, 0xC8]
        XCTAssertEqual(CardOwner.limitsSeen(quick + [0, 0, 0, 0], granted: true), [.day: 1000, .tap: 200, .noPin: 50], "after it")
        // thirty bytes, the day's alone, only from a card before 1.3, which has no limit on one payment
        var old = info
        old[0] = 1
        old[1] = 2
        XCTAssertEqual(CardOwner.limitsSeen(Array(old.prefix(30)), granted: false), [.day: 1000], "a card of 1.2")
        XCTAssertEqual(CardOwner.limitsSeen(Array(old.prefix(29)), granted: false), [.day: 1000])
        var later = info
        later[0] = 1
        later[1] = 25
        XCTAssertNil(CardOwner.limitsSeen(Array(later.prefix(30)), granted: true), "a card of 1.25 asked with P1 = 0: thirty bytes that say nothing of the limit on one payment")
        XCTAssertTrue(CardOwner.unownedSeen(info + [0, 0, 0, 1]) == false && CardOwner.unownedSeen({ var x = info + [0, 0, 0, 0]; x[16] = 0; return x }()))
        XCTAssertFalse(CardOwner.unownedSeen(info))
        info[16] = 0
        XCTAssertTrue(CardOwner.unownedSeen(info))
        XCTAssertTrue(CardOwner.unownedSeen(Array(info.prefix(30))))
        XCTAssertFalse(CardOwner.unownedSeen(Array(info.prefix(20))))
        let mint = Array("https://mint.example.com".utf8)
        var answer = [UInt8](repeating: 0, count: 106)
        answer[2] = 0x01
        answer[105] = UInt8(mint.count)
        answer += mint
        XCTAssertEqual(CardOwner.recordSeen(answer)?.unit, 0x01)
        XCTAssertEqual(CardOwner.recordSeen(answer)?.mint, mint)
        XCTAssertEqual(CardOwner.recordSeen(answer + Array("FX1".utf8))?.mint, mint, "with its design after the mint")
        XCTAssertNil(CardOwner.recordSeen(answer + [0]), "a length that does not add up")
    }

    /// The alert in the phone's own words, from what the approval holds: the
    /// command, the card where it is named, and the keeper's choices. A limit asks
    /// the alert alone; the rest ask for Face ID or the passcode too.
    func testEachYesIsAskedInThePhonesOwnWords() throws {
        func q(_ body: [String: Any]) throws -> CardOwner.Question {
            try XCTUnwrap(CardOwner.question(for: try XCTUnwrap(CardOwner.approval(body, at: 0))))
        }
        let card = "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"
        let limit = try q(["label": "set-limit", "figures": ["tap"], "numbers": ["tap": 1000], "unit": "usd"])
        XCTAssertFalse(limit.askOwner)
        XCTAssertTrue(limit.message.contains("limit on one payment"), limit.message)
        let move = try q(["label": "set-card", "mint": "https://mint.example.com/Bitcoin", "units": ["usd"], "card": card])
        XCTAssertTrue(move.message.contains("https://mint.example.com/Bitcoin") && move.message.contains("dollars"), move.message)
        XCTAssertTrue(move.message.contains("79be667e"), "the card is named: \(move.message)")
        XCTAssertTrue(try q(["label": "change-pin", "value": "31323334"]).message.contains("next card"), "no card named, the next one held up")
        let asked: [[String: Any]] = [["label": "change-pin", "value": "31323334"], ["label": "reset", "value": ""], ["label": "reset", "value": "03"],
                                      ["label": "set-card", "mint": "https://m.example"]]
        for body in asked {
            let question = try q(body)
            XCTAssertTrue(question.askOwner, "\(body)")
            XCTAssertFalse(question.reason.isEmpty || question.title.isEmpty || question.yes.isEmpty)
            XCTAssertFalse(question.message.contains("31323334") || question.message.contains("1234"), "the PIN is never shown")
        }
        XCTAssertNotEqual(try q(["label": "reset", "value": ""]).title, try q(["label": "reset", "value": "03"]).title)
        // a lift said in the same alert as the command it goes with, or alone for a withdrawal
        let alone = try q(["label": "set-limit", "lift": true, "card": card])
        XCTAssertFalse(alone.askOwner)
        XCTAssertTrue(alone.message.contains("lifted for this withdrawal") && alone.message.contains("put back"), alone.message)
        XCTAssertEqual(alone.message.components(separatedBy: "lifted").count, 2, "the lift alone is said once: \(alone.message)")
        XCTAssertFalse(alone.message.contains(CardOwner.liftWords), alone.message)
        let reset = try q(["label": "reset", "value": "", "lift": true])
        XCTAssertTrue(reset.askOwner && reset.message.hasSuffix(CardOwner.liftWords), reset.message)
        XCTAssertFalse(try q(["label": "reset", "value": ""]).message.contains(CardOwner.liftWords))
    }

    private func u32(_ n: UInt32) -> [UInt8] { [UInt8(n >> 24), UInt8(n >> 16 & 0xff), UInt8(n >> 8 & 0xff), UInt8(n & 0xff)] }

    /// A taking-off lifts the card's limits for its tap and puts them back. The yes
    /// for it is named with the flow's own (or alone, for a withdrawal) and kept
    /// apart from it: it matches a lift, to nothing from what the card said, and
    /// nothing else; and a card already lifted is not lifted again.
    func testAYesToALiftMatchesALiftAndNothingElse() throws {
        let key = bytes("0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798")
        let other = bytes("03" + String(repeating: "11", count: 32))
        let nonce = [UInt8](repeating: 7, count: 16)
        func request(_ value: [UInt8], key k: [UInt8]? = nil, label: CardOwner.Label = .setLimit) -> CardOwner.SignRequest {
            CardOwner.SignRequest(key: k ?? key, label: label, nonce: nonce, value: value)
        }
        func approval(_ body: [String: Any]) -> CardOwner.Approval? { CardOwner.approval(body, at: 5) }
        // the shapes: with reset, set-card and set-limit; true or nothing; never with a PIN, a new owner or a load
        let alone = try XCTUnwrap(approval(["label": "set-limit", "lift": true]))
        XCTAssertEqual(alone.lift, true)
        XCTAssertNil(alone.figures)
        XCTAssertEqual(try XCTUnwrap(approval(["label": "reset", "value": "", "lift": true])).lift, true)
        XCTAssertEqual(try XCTUnwrap(approval(["label": "set-card", "mint": "https://m.example", "lift": true])).lift, true)
        XCTAssertEqual(try XCTUnwrap(approval(["label": "set-limit", "figures": ["tap"], "numbers": ["tap": 100], "unit": "usd", "lift": true])).figures, [.tap])
        XCTAssertNil(approval(["label": "change-pin", "value": "31323334", "lift": true]))
        XCTAssertNil(approval(["label": "set-limit", "lift": false]), "a lift said no to is no shape")
        XCTAssertNil(approval(["label": "set-limit", "lift": "yes"]))
        XCTAssertNil(approval(["label": "set-limit", "lift": 1]), "true, not a number")
        XCTAssertNil(approval(["label": "set-limit"]), "no figures and no lift is nothing")
        // kept apart: the command's own yes with no lift in it, and a lift's for the same card
        let named = try XCTUnwrap(approval(["label": "reset", "value": "", "lift": true, "card": NUT13.hex(key)]))
        let kept = CardOwner.split(named)
        XCTAssertEqual(kept.count, 2)
        XCTAssertEqual(kept[0].label, "reset")
        XCTAssertNil(kept[0].lift)
        XCTAssertEqual(kept[1].label, "set-limit")
        XCTAssertEqual(kept[1].lift, true)
        XCTAssertEqual(kept[1].card, key)
        XCTAssertNil(kept[1].figures)
        XCTAssertEqual(CardOwner.split(alone), [alone])
        XCTAssertEqual(CardOwner.split(try XCTUnwrap(approval(["label": "reset", "value": ""]))).count, 1)
        // what matches it: a lift, as the card said its limits in this tap
        var seen = CardOwner.Seen()
        seen.limits = [.day: 1000, .tap: 200, .noPin: 50]
        seen.rate = 97_000
        seen.budget = 7; seen.proved = true  // its settings as a card that proved its key said them (R3)
        if seen.unit == nil { seen.unit = 0x01 }
        let lift = kept[1]
        XCTAssertTrue(CardOwner.matches(request(u32(0) + u32(0)), lift, seen: seen), "a card before 1.23: the day's and the one payment's")
        XCTAssertTrue(CardOwner.matches(request(u32(0) + u32(0) + u32(50) + [7] + u32(97_000)), lift, seen: seen, pegs: [CardOwner.Peg(card: key).with(rate: 97_000)]), "1.23: the allowance as the card has it")
        XCTAssertFalse(CardOwner.matches(request(u32(0)), lift, seen: seen), "the day's alone, on a card that said a limit on one payment: that limit would stay")
        var dayOnly = CardOwner.Seen()
        dayOnly.limits = [.day: 1000]
        XCTAssertTrue(CardOwner.matches(request(u32(0)), lift, seen: dayOnly), "the day's alone, on a card that has no limit on one payment")
        XCTAssertFalse(CardOwner.matches(request(u32(0) + u32(0)), lift, seen: dayOnly), "and nothing it did not say")
        XCTAssertFalse(CardOwner.matches(request(u32(0) + u32(50)), lift, seen: seen), "a lift to other figures is no lift")
        XCTAssertFalse(CardOwner.matches(request(u32(9_999) + u32(0)), lift, seen: seen), "nor a day raised")
        XCTAssertFalse(CardOwner.matches(request(u32(0) + u32(0) + u32(999) + [7] + u32(97_000)), lift, seen: seen, pegs: [CardOwner.Peg(card: key).with(rate: 97_000)]), "nor an allowance changed")
        XCTAssertFalse(CardOwner.matches(request(u32(1000) + u32(200) + u32(50) + [7] + u32(97_000)), lift, seen: seen, pegs: [CardOwner.Peg(card: key).with(rate: 97_000)]), "nor the limits put back")
        XCTAssertFalse(CardOwner.matches(request(u32(0) + u32(0), key: other), lift, seen: seen), "another card")
        XCTAssertFalse(CardOwner.matches(request(u32(0) + u32(0)), lift, seen: CardOwner.Seen()), "the card said nothing of its limits")
        XCTAssertFalse(CardOwner.matches(request([], label: .reset), lift, seen: seen), "it is a lift's yes, and no reset's")
        // a second lift before the first is put back is none: the card is seen as lifted once the first is signed
        let after = CardOwner.seen(after: request(u32(0) + u32(0) + u32(50) + [7] + u32(97_000)), seen)
        XCTAssertEqual(after.limits, [.day: 0, .tap: 0, .noPin: 50])
        XCTAssertFalse(CardOwner.matches(request(u32(0) + u32(0) + u32(50) + [7] + u32(97_000)), lift, seen: after), "a second lift")
        var none = CardOwner.Seen()
        none.limits = [.day: 0, .tap: 0, .noPin: 50]
        XCTAssertFalse(CardOwner.matches(request(u32(0) + u32(0)), lift, seen: none), "a card with no limit has none to lift")
        // and a limit's own yes is not a lift's: the figures the keeper chose, every other the card's
        let tap = try XCTUnwrap(approval(["label": "set-limit", "figures": ["tap"], "numbers": ["tap": 100], "unit": "sat"]))
        seen.unit = 0x00
        XCTAssertFalse(CardOwner.matches(request(u32(0) + u32(0)), tap, seen: seen))
        XCTAssertTrue(CardOwner.matches(request(u32(1000) + u32(100)), tap, seen: seen))
    }

    /// What the card's limits were before a lift is kept for that card, and the
    /// set-limit that puts exactly that back is what it signs: in the tap, or later.
    func testALiftIsPutBackToWhatTheCardSaidAndNothingElse() throws {
        let key = bytes("0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798")
        let other = bytes("03" + String(repeating: "11", count: 32))
        let nonce = [UInt8](repeating: 7, count: 16)
        func request(_ value: [UInt8], key k: [UInt8]? = nil) -> CardOwner.SignRequest {
            CardOwner.SignRequest(key: k ?? key, label: .setLimit, nonce: nonce, value: value)
        }
        let lift = CardOwner.Lift(card: key, from: [.day: 1000, .tap: 200, .noPin: 50])
        let kept = CardOwner.keepLift([CardOwner.Lift(card: other, from: [.day: 5])], lift)
        var lifted = CardOwner.Seen()
        lifted.limits = [.day: 0, .tap: 0, .noPin: 50]
        lifted.rate = 95_000
        lifted.budget = 7; lifted.proved = true  // its settings as a card that proved its key said them (R3)
        XCTAssertEqual(CardOwner.putsBack(request(u32(1000) + u32(200)), kept, seen: lifted), 1)
        XCTAssertEqual(CardOwner.putsBack(request(u32(1000) + u32(200) + u32(50) + [7] + u32(96_000)), kept, seen: lifted,
                                          pegs: [CardOwner.Peg(card: key).with(rate: 95_000)]), 1, "with a rate within 10% of the one agreed")
        XCTAssertNil(CardOwner.putsBack(request(u32(1000) + u32(200) + u32(50) + [7] + u32(96_000)), kept, seen: lifted), "none agreed: the card's own alone")
        XCTAssertEqual(CardOwner.putsBack(request(u32(1000) + u32(200) + u32(50) + [7] + u32(95_000)), kept, seen: lifted,
                                          pegs: [CardOwner.Peg(card: key).with(rate: 95_000)]), 1, "the card's own")
        XCTAssertNil(CardOwner.putsBack(request(u32(1000)), kept, seen: lifted), "the day's alone leaves the limit on one payment at 0")
        XCTAssertNil(CardOwner.putsBack(request(u32(2000) + u32(200)), kept, seen: lifted), "another day's limit")
        XCTAssertNil(CardOwner.putsBack(request(u32(1000) + u32(0)), kept, seen: lifted), "the one payment's left lifted")
        XCTAssertNil(CardOwner.putsBack(request(u32(1000) + u32(200) + u32(999) + [7] + u32(96_000)), kept, seen: lifted), "another allowance")
        XCTAssertNil(CardOwner.putsBack(request(u32(1000) + u32(200), key: bytes("03" + String(repeating: "22", count: 32))), kept, seen: lifted), "a card with no lift kept")
        XCTAssertNil(CardOwner.putsBack(CardOwner.SignRequest(key: key, label: .reset, nonce: nonce, value: []), kept, seen: lifted))
        // only to a card seen lifted: not over limits it holds, nor to one that said nothing
        var holding = CardOwner.Seen()
        holding.limits = [.day: 700, .tap: 100, .noPin: 50]
        XCTAssertNil(CardOwner.putsBack(request(u32(1000) + u32(200)), kept, seen: holding), "a card not lifted")
        XCTAssertNil(CardOwner.putsBack(request(u32(1000) + u32(200)), kept, seen: CardOwner.Seen()))
        var hidden = CardOwner.Seen()
        hidden.limits = [.day: 0, .noPin: 50]
        XCTAssertNil(CardOwner.putsBack(request(u32(1000) + u32(200)), kept, seen: hidden), "nor one whose limit on one payment is not known")
        XCTAssertTrue(CardOwner.holds(lift, [.day: 1000, .tap: 200, .noPin: 50]))
        XCTAssertFalse(CardOwner.holds(lift, [.day: 1000, .tap: 0, .noPin: 50]))
        // one a card: a newer lift replaces the one before it
        let newer = CardOwner.keepLift(kept, CardOwner.Lift(card: key, from: [.day: 3000]))
        XCTAssertEqual(newer.count, 2)
        XCTAssertNil(CardOwner.putsBack(request(u32(1000) + u32(200)), newer, seen: lifted))
        XCTAssertEqual(CardOwner.putsBack(request(u32(3000)), newer, seen: lifted), 1)
        // and no lift over a kept one, unless the card is seen holding its figures again
        XCTAssertFalse(CardOwner.mayLift(key, seen: lifted, kept: kept))
        XCTAssertTrue(CardOwner.mayLift(key, seen: holding.with([.day: 1000, .tap: 200, .noPin: 50]), kept: kept))
        XCTAssertTrue(CardOwner.mayLift(bytes("03" + String(repeating: "22", count: 32)), seen: lifted, kept: kept))
        XCTAssertEqual(CardOwner.Lift(card: key, from: [.day: 7]).figures, [.day: 7], "a card that said its day's alone")
        // kept and read back as the Keychain holds it
        XCTAssertEqual(try JSONDecoder().decode([CardOwner.Lift].self, from: try JSONEncoder().encode(kept)), kept)
        // a move kept before lifts were named still reads
        let old = #"[{"label":"set-card","mint":[104],"card":[2],"keep":true,"at":1}]"#
        XCTAssertNil(try JSONDecoder().decode([CardOwner.Approval].self, from: Data(old.utf8)).first?.lift)
    }

    /// A limit of 0 is no limit. The yes to a limit names which figures were set to none (`off`), the alert says so in words,
    /// and a figure set is bound to that: 0 only where the keeper chose no limit, a limit where they chose one.
    func testNoLimitIsSaidAndBound() throws {
        let key = bytes("0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798")
        func request(_ value: [UInt8]) -> CardOwner.SignRequest {
            CardOwner.SignRequest(key: key, label: .setLimit, nonce: [UInt8](repeating: 7, count: 16), value: value)
        }
        func approval(_ body: [String: Any]) throws -> CardOwner.Approval { try XCTUnwrap(CardOwner.approval(body, at: 0)) }
        var seen = CardOwner.Seen()
        seen.limits = [.day: 0, .tap: 200, .noPin: 50]
        seen.rate = 97_000
        seen.budget = 7; seen.proved = true  // its settings as a card that proved its key said them (R3)
        if seen.unit == nil { seen.unit = 0x01 }
        let some = try approval(["label": "set-limit", "figures": ["tap"], "numbers": ["tap": 500], "unit": "usd"])
        XCTAssertTrue(CardOwner.matches(request(u32(0) + u32(500) + u32(50) + [7] + u32(97_000)), some, seen: seen, pegs: [CardOwner.Peg(card: key).with(rate: 97_000)]), "the limit chosen")
        XCTAssertFalse(CardOwner.matches(request(u32(0) + u32(0) + u32(50) + [7] + u32(97_000)), some, seen: seen, pegs: [CardOwner.Peg(card: key).with(rate: 97_000)]),
                       "a yes to a limit is no yes to none")
        let none = try approval(["label": "set-limit", "figures": ["tap"], "numbers": ["tap": 0], "unit": "usd", "off": ["tap"]])
        XCTAssertEqual(none.off, [.tap])
        XCTAssertTrue(CardOwner.matches(request(u32(0) + u32(0) + u32(50) + [7] + u32(97_000)), none, seen: seen, pegs: [CardOwner.Peg(card: key).with(rate: 97_000)]), "no limit, as chosen")
        XCTAssertFalse(CardOwner.matches(request(u32(0) + u32(500) + u32(50) + [7] + u32(97_000)), none, seen: seen, pegs: [CardOwner.Peg(card: key).with(rate: 97_000)]), "and no other figure")
        let zero: [String: Any] = ["label": "set-limit", "figures": ["tap"], "numbers": ["tap": 0], "unit": "usd"]
        XCTAssertNil(CardOwner.approval(zero.merging(["off": ["noPin"]]) { _, b in b }, at: 0), "only a figure set is set to none")
        XCTAssertNil(CardOwner.approval(zero.merging(["off": ["tap", "tap"]]) { _, b in b }, at: 0))
        XCTAssertNil(CardOwner.approval(zero.merging(["off": "tap"]) { _, b in b }, at: 0))
        XCTAssertNil(CardOwner.approval(["label": "set-limit", "lift": true, "off": ["day"]], at: 0), "a lift alone names no figure")
        // the words
        let said = try XCTUnwrap(CardOwner.question(for: some)).message
        XCTAssertTrue(said.contains("Its limit on one payment changes to $5."), said)
        XCTAssertFalse(said.contains("no limit"), said)
        let off = try XCTUnwrap(CardOwner.question(for: none)).message
        XCTAssertTrue(off.contains("Its limit on one payment is taken off: no limit"), off)
        XCTAssertFalse(off.contains("changes to"), off)
        let both = try XCTUnwrap(CardOwner.question(for: try approval(["label": "set-limit", "figures": ["tap", "noPin"], "numbers": ["tap": 1250, "noPin": 0],
                                                                      "unit": "usd", "off": ["noPin"]]))).message
        XCTAssertTrue(both.contains("Its limit on one payment changes") && both.contains("Its allowance without a PIN is taken off"), both)
        // kept as the Keychain would hold it
        XCTAssertEqual(try JSONDecoder().decode(CardOwner.Approval.self, from: try JSONEncoder().encode(none)), none)
    }

    /// A yes to a limit binds the number the keeper chose, and the alert says it: a page cannot have a yes to $10 without a PIN sign
    /// 0xFFFFFFFF cents (no limit in all but name), nor the day's figure likewise, nor the same number in the other unit.
    func testAYesToALimitBindsItsNumber() throws {
        let key = bytes("0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798")
        func request(_ value: [UInt8]) -> CardOwner.SignRequest {
            CardOwner.SignRequest(key: key, label: .setLimit, nonce: [UInt8](repeating: 7, count: 16), value: value)
        }
        var seen = CardOwner.Seen()
        seen.key = key
        seen.unit = 0x01
        seen.limits = [.day: 2_000, .tap: 1_000, .noPin: 500]
        seen.rate = 97_000
        seen.budget = 7; seen.proved = true  // its settings as a card that proved its key said them (R3)
        if seen.unit == nil { seen.unit = 0x01 }
        let yes = try XCTUnwrap(CardOwner.approval(["label": "set-limit", "figures": ["noPin"], "numbers": ["noPin": 1_000], "unit": "usd",
                                                    "card": NUT13.hex(key)], at: 0))
        XCTAssertTrue(CardOwner.matches(request(u32(2_000) + u32(1_000) + u32(1_000)), yes, seen: seen), "what the keeper typed: $10 without a PIN")
        XCTAssertFalse(CardOwner.matches(request(u32(2_000) + u32(1_000) + u32(0xFFFF_FFFF)), yes, seen: seen), "$42,949,672.95 without a PIN")
        XCTAssertFalse(CardOwner.matches(request(u32(2_000) + u32(1_000) + u32(1_001)), yes, seen: seen), "a cent more")
        XCTAssertTrue(CardOwner.matches(request(u32(2_000) + u32(1_000) + u32(1_000) + [7] + u32(97_000)), yes, seen: seen, pegs: [CardOwner.Peg(card: key).with(rate: 97_000)]),
                      "a card of 1.23: the same number in cents, with the rate")
        XCTAssertFalse(CardOwner.matches(request(u32(2_000) + u32(1_000)), yes, seen: seen), "a value that leaves out the figure named")
        let said = try XCTUnwrap(CardOwner.question(for: yes)).message
        XCTAssertTrue(said.contains("Its allowance without a PIN changes to $10."), said)
        let dayYes = try XCTUnwrap(CardOwner.approval(["label": "set-limit", "figures": ["day"], "numbers": ["day": 3_000], "unit": "usd"], at: 0))
        XCTAssertFalse(CardOwner.matches(request(u32(0xFFFF_FFFF) + u32(1_000) + u32(500)), dayYes, seen: seen), "the day's figure likewise")
        XCTAssertTrue(CardOwner.matches(request(u32(3_000) + u32(1_000) + u32(500)), dayYes, seen: seen))
        // the unit is bound: sats said yes to are no yes to the same number of cents, nor the other way round
        let satsYes = try XCTUnwrap(CardOwner.approval(["label": "set-limit", "figures": ["tap"], "numbers": ["tap": 5_000], "unit": "sat"], at: 0))
        XCTAssertFalse(CardOwner.matches(request(u32(2_000) + u32(5_000)), satsYes, seen: seen), "5,000 sats said, $50 written")
        XCTAssertFalse(CardOwner.matches(request(u32(2_000) + u32(5_000) + u32(500) + [7] + u32(97_000)), satsYes, seen: seen, pegs: [CardOwner.Peg(card: key).with(rate: 97_000)]), "a card of 1.23 counts cents")
        var bitcoin = seen
        bitcoin.unit = 0x00
        XCTAssertTrue(CardOwner.matches(request(u32(2_000) + u32(5_000)), satsYes, seen: bitcoin))
        XCTAssertFalse(CardOwner.matches(request(u32(2_000) + u32(5_000)), try XCTUnwrap(CardOwner.approval(["label": "set-limit", "figures": ["tap"],
                                         "numbers": ["tap": 5_000], "unit": "usd"], at: 0)), seen: bitcoin), "$50 said, 5,000 sats written")
        var unread = seen
        unread.unit = nil
        XCTAssertFalse(CardOwner.matches(request(u32(2_000) + u32(5_000)), satsYes, seen: unread), "a card whose record was not read in the tap")
        XCTAssertTrue(try XCTUnwrap(CardOwner.question(for: satsYes)).message.contains("changes to 5,000 sats."))
        // the numbers as the alert says them
        XCTAssertEqual(CardOwner.amount(0xFFFF_FFFF, cents: true), "$42,949,672.95")
        XCTAssertEqual(CardOwner.amount(1_000, cents: true), "$10")
        XCTAssertEqual(CardOwner.amount(1_205, cents: true), "$12.05")
        XCTAssertEqual(CardOwner.amount(99, cents: true), "$0.99")
        XCTAssertEqual(CardOwner.amount(123_456_789, cents: true), "$1,234,567.89")
        XCTAssertEqual(CardOwner.amount(1, cents: false), "1 sat")
        XCTAssertEqual(CardOwner.amount(1_000_000, cents: false), "1,000,000 sats")
        XCTAssertEqual(CardOwner.amount(999, cents: false), "999 sats")
        // and two figures set in one yes: each said, each bound
        let two = try XCTUnwrap(CardOwner.approval(["label": "set-limit", "figures": ["tap", "noPin"], "numbers": ["tap": 1_000, "noPin": 250], "unit": "usd"], at: 0))
        let twoSaid = try XCTUnwrap(CardOwner.question(for: two)).message
        XCTAssertTrue(twoSaid.contains("Its limit on one payment changes to $10. Its allowance without a PIN changes to $2.50."), twoSaid)
        XCTAssertTrue(CardOwner.matches(request(u32(2_000) + u32(1_000) + u32(250)), two, seen: seen))
        XCTAssertFalse(CardOwner.matches(request(u32(2_000) + u32(1_000) + u32(251)), two, seen: seen))
        XCTAssertFalse(CardOwner.matches(request(u32(2_000) + u32(999) + u32(250)), two, seen: seen))
        // kept as the Keychain would hold it
        XCTAssertEqual(try JSONDecoder().decode(CardOwner.Approval.self, from: try JSONEncoder().encode(two)), two)
    }

    /// A limit's rate, sats per dollar, is how the card weighs a payment in bitcoin against its limits: one far off makes every limit
    /// nothing, or every payment too large. The keeper's rule (2026-11-19, "10% everywhere"): every rate the phone signs without a yes
    /// that named it is within 10% of the rate the keeper last agreed to for the card (agreed x 0.9 <= rate <= agreed x 1.1, exactly, in
    /// whole numbers), the card's own included, and near the rate the card holds as the tap knows it: written with nobody asked, in a
    /// lift, in its put-back, and in a yes to figures that named no rate. Further off, or on a card that said none, it signs only against
    /// a yes that named it, shown as dollars for one bitcoin.
    func testARateIsHeldWithinTenPercentOfTheRateAgreed() throws {
        let key = bytes("0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798")
        func request(_ value: [UInt8]) -> CardOwner.SignRequest {
            CardOwner.SignRequest(key: key, label: .setLimit, nonce: [UInt8](repeating: 7, count: 16), value: value)
        }
        func approval(_ body: [String: Any]) throws -> CardOwner.Approval { try XCTUnwrap(CardOwner.approval(body, at: 0)) }
        // the agreed rate, with the card's figures kept as the keeper's (AND-H10)
        let agreed = [CardOwner.Peg(card: key, day: 1, tap: 2, noPin: 3, rate: 1000)]
        let own = u32(1) + u32(2) + u32(3)
        var seen = CardOwner.Seen(); seen.proved = true  // a card that proved its key in this tap (FOXY-HIGH-16)
        seen.limits = [.day: 1, .tap: 2, .noPin: 3]
        XCTAssertFalse(CardOwner.signsUnasked(request(own + [7] + u32(1000)), seen: seen, pegs: agreed), "the card said no rate in this tap")
        seen.rate = 0
        seen.said = 0
        seen.budget = 7
        if seen.unit == nil { seen.unit = 0x01 }
        XCTAssertFalse(CardOwner.signsUnasked(request(own + [7] + u32(1000)), seen: seen, pegs: agreed), "a card with none: its first rate is asked")
        XCTAssertTrue(CardOwner.signsUnasked(request(own + [7] + u32(0)), seen: seen, pegs: [CardOwner.Peg(card: key, day: 1, tap: 2, noPin: 3, rate: nil)]),
                      "and none written again, with none agreed, is no change")
        XCTAssertFalse(CardOwner.signsUnasked(request(own + [7] + u32(0)), seen: seen, pegs: agreed), "but none is not within 10% of an agreed rate")
        seen.rate = 1000
        seen.said = 1000
        XCTAssertTrue(CardOwner.signsUnasked(request(own + [7] + u32(1000)), seen: seen, pegs: agreed))
        XCTAssertTrue(CardOwner.signsUnasked(request(own + [7] + u32(1111)), seen: seen, pegs: agreed), "a price 10% under the agreed one")
        XCTAssertTrue(CardOwner.signsUnasked(request(own + [7] + u32(910)), seen: seen, pegs: agreed), "a price 9.9% over it")
        for far: UInt32 in [1112, 909, 900, 2000, 500, 1, 0, 0xFFFF_FFFF] {
            XCTAssertFalse(CardOwner.signsUnasked(request(own + [7] + u32(far)), seen: seen, pegs: agreed), "\(far)")
        }
        XCTAssertFalse(CardOwner.signsUnasked(request(own + [7] + u32(1050)), seen: seen), "with no rate agreed, no rate")
        XCTAssertFalse(CardOwner.signsUnasked(request(own + [7] + u32(1000)), seen: seen), "not even the card's own: it waits for a yes that names one")
        // exactly, with no rounding: 1,001 agreed takes 910 (10,010 >= 10,010) and 1,112 (10,008 <= 10,010), not 909 nor 1,113
        let odd = [CardOwner.Peg(card: key, day: 1, tap: 2, noPin: 3, rate: 1001)]
        XCTAssertTrue(CardOwner.signsUnasked(request(own + [7] + u32(910)), seen: seen, pegs: odd))
        XCTAssertFalse(CardOwner.signsUnasked(request(own + [7] + u32(909)), seen: seen, pegs: odd))
        XCTAssertTrue(CardOwner.signsUnasked(request(own + [7] + u32(1112)), seen: seen, pegs: odd))
        XCTAssertFalse(CardOwner.signsUnasked(request(own + [7] + u32(1113)), seen: seen, pegs: odd))
        XCTAssertTrue(CardOwner.rateWithin(0xFFFF_FFFF, of: 0xFFFF_FFFF), "no overflow")
        XCTAssertFalse(CardOwner.rateWithin(0xFFFF_FFFF, of: 1))
        XCTAssertFalse(CardOwner.rateWithin(1, of: 0xFFFF_FFFF))
        XCTAssertTrue(CardOwner.rateWithin(3_904_515_723, of: 0xFFFF_FFFF), "10/11 of the largest, rounded up")
        XCTAssertFalse(CardOwner.rateWithin(3_904_515_722, of: 0xFFFF_FFFF), "10/11 of the largest, rounded down")
        XCTAssertTrue(CardOwner.rateWithin(0xFFFF_FFFF, of: 3_865_470_566), "10/9 of 3,865,470,566 is past the largest")
        XCTAssertFalse(CardOwner.rateWithin(0xFFFF_FFFF, of: 3_865_470_565), "10/9 of it, a little under")
        XCTAssertFalse(CardOwner.rateWithin(0, of: 0), "no rate agreed holds nothing")
        XCTAssertFalse(CardOwner.rateWithin(1000, of: 0))
        // the budget and the no-PIN switch it carries are the card's own (00 read as 7)
        XCTAssertFalse(CardOwner.signsUnasked(request(own + [30] + u32(1000)), seen: seen, pegs: agreed), "another rollover budget")
        seen.window = 1
        XCTAssertTrue(CardOwner.signsUnasked(request(own + [7] + u32(1000) + [1]), seen: seen, pegs: agreed), "the switch as the card has it")
        XCTAssertFalse(CardOwner.signsUnasked(request(own + [7] + u32(1000) + [0]), seen: seen, pegs: agreed), "the switch turned back on")
        // a figure set in dollars, re-pegged at another price: within half and twice of the sats the keeper set it at
        seen.unit = 0x00
        let peg = CardOwner.Peg(card: key, day: 1, tap: 2, noPin: 3, rate: 1000)
        XCTAssertTrue(CardOwner.signsUnasked(request(u32(1) + u32(4) + u32(3) + [7] + u32(1000)), seen: seen, pegs: [peg]), "the one payment's, doubled")
        XCTAssertFalse(CardOwner.signsUnasked(request(u32(1) + u32(5) + u32(3) + [7] + u32(1000)), seen: seen, pegs: [peg]), "more than twice")
        XCTAssertFalse(CardOwner.signsUnasked(request(u32(1) + u32(4) + u32(3) + [7] + u32(1000)), seen: seen), "no peg")
        XCTAssertFalse(CardOwner.signsUnasked(request(u32(3) + u32(2) + u32(3) + [7] + u32(1000)), seen: seen, pegs: [peg]), "a figure past twice its peg")
        XCTAssertFalse(CardOwner.signsUnasked(request(u32(1) + u32(4) + u32(3) + [7] + u32(1000)), seen: seen,
                                              pegs: [CardOwner.Peg(card: key, day: nil, tap: 2, noPin: 3, rate: 1000)]), "a figure not kept")
        var cents = seen
        cents.unit = 0x01
        XCTAssertFalse(CardOwner.signsUnasked(request(u32(1) + u32(4) + u32(3) + [7] + u32(1000)), seen: cents, pegs: [peg]), "a dollar card's never move")
        /* red team 2026-11-22 H3: a peg of 0 (a limit turned off), which an answer nothing proves could have written, never lets a 0
         * through unasked; a figure the keeper turned off is 0 on the card, which the card's own figure already lets through */
        let off = CardOwner.Peg(card: key, day: 0, tap: 0, noPin: 0, rate: 1000)
        XCTAssertFalse(CardOwner.signsUnasked(request(u32(0) + u32(0) + u32(0) + [7] + u32(1000)), seen: seen, pegs: [off]),
                       "every limit turned off, unasked, on a peg of 0 the card does not hold")
        XCTAssertFalse(CardOwner.signsUnasked(request(u32(1) + u32(0) + u32(3) + [7] + u32(1000)), seen: seen, pegs: [off]), "one figure turned off")
        var offCard = seen
        offCard.limits = [.day: 0, .tap: 0, .noPin: 0]
        XCTAssertTrue(CardOwner.signsUnasked(request(u32(0) + u32(0) + u32(0) + [7] + u32(1000)), seen: offCard, pegs: [off]),
                      "a card whose limits are off is written off again: its own figures")
        // and a SET_LIMIT_PIN answered 9000 never replaces a peg kept for the key
        var setUp = CardOwner.Seen()
        setUp.key = key
        setUp.unowned = true
        XCTAssertTrue(CardOwner.pegsAtSetUp(seen: setUp, pegs: []))
        XCTAssertTrue(CardOwner.pegsAtSetUp(seen: setUp, pegs: [CardOwner.Peg(card: [0x03] + [UInt8](repeating: 0x22, count: 32))]), "another card's peg")
        XCTAssertFalse(CardOwner.pegsAtSetUp(seen: setUp, pegs: [peg]), "a peg kept for this card")
        seen.window = nil
        seen.unit = 0x01
        XCTAssertFalse(CardOwner.signsUnasked(request(u32(9) + u32(9) + u32(9) + [7] + u32(0xFFFF_FFFF)), seen: { var s = CardOwner.Seen(); s.unowned = true; return s }()),
                       "a card that says it has no owner is given no limits or rate with nobody asked")
        // read from the card's own answer, to its owner's grant
        var info = [UInt8](repeating: 0, count: 51)
        info.replaceSubrange(44..<48, with: u32(1000))
        XCTAssertNil(CardOwner.rateSeen(info, granted: false), "zeros to anyone but its owner")
        XCTAssertEqual(CardOwner.rateSeen(info, granted: true), 1000)
        XCTAssertEqual(CardOwner.rateSeen(info + [0, 0, 0, 0], granted: true), 1000, "and in P1 = 4's 55 bytes")
        XCTAssertEqual(CardOwner.rateSeen(info + [UInt8](repeating: 0, count: 8), granted: true), 1000, "and a card of 2.3's 59")
        XCTAssertNil(CardOwner.rateSeen(Array(info.prefix(42)), granted: true), "a card before 1.23 says none")
        XCTAssertEqual(CardOwner.rateSeen([UInt8](repeating: 0, count: 51), granted: true), 0, "none yet")
        // a lift and a put-back: the card's own rate, or within 10% of the agreed one
        let lift = try approval(["label": "set-limit", "lift": true])
        seen.limits = [.day: 1000, .tap: 200, .noPin: 50]
        XCTAssertTrue(CardOwner.matches(request(u32(0) + u32(0) + u32(50) + [7] + u32(1000)), lift, seen: seen, pegs: agreed))
        XCTAssertTrue(CardOwner.matches(request(u32(0) + u32(0) + u32(50) + [7] + u32(1100)), lift, seen: seen, pegs: agreed))
        XCTAssertFalse(CardOwner.matches(request(u32(0) + u32(0) + u32(50) + [7] + u32(1000)), lift, seen: seen), "with none agreed, no rate")
        XCTAssertFalse(CardOwner.matches(request(u32(0) + u32(0) + u32(50) + [7] + u32(1112)), lift, seen: seen, pegs: agreed), "a lift a sat past 10%")
        XCTAssertFalse(CardOwner.matches(request(u32(0) + u32(0) + u32(50) + [7] + u32(2000)), lift, seen: seen, pegs: agreed), "a lift at twice")
        XCTAssertFalse(CardOwner.matches(request(u32(0) + u32(0) + u32(50) + [7] + u32(0xFFFF_FFFF)), lift, seen: seen, pegs: agreed), "a lift with a rate far off")
        XCTAssertFalse(CardOwner.isLift(request(u32(0) + u32(0) + u32(50) + [7] + u32(1)), seen: seen, pegs: agreed))
        var noRate = seen
        noRate.rate = nil
        XCTAssertFalse(CardOwner.isLift(request(u32(0) + u32(0) + u32(50) + [7] + u32(1000)), seen: noRate, pegs: agreed), "a card that said no rate")
        XCTAssertTrue(CardOwner.isLift(request(u32(0) + u32(0)), seen: noRate), "a card before 1.23 carries none")
        let kept = [CardOwner.Lift(card: key, from: [.day: 1000, .tap: 200, .noPin: 50])]
        var lifted = seen
        lifted.limits = [.day: 0, .tap: 0, .noPin: 50]
        XCTAssertEqual(CardOwner.putsBack(request(u32(1000) + u32(200) + u32(50) + [7] + u32(1050)), kept, seen: lifted, pegs: agreed), 0)
        XCTAssertNil(CardOwner.putsBack(request(u32(1000) + u32(200) + u32(50) + [7] + u32(1000)), kept, seen: lifted), "with none agreed, no rate")
        XCTAssertEqual(CardOwner.putsBack(request(u32(1000) + u32(200) + u32(50) + [7] + u32(1000)), kept, seen: lifted, pegs: agreed), 0)
        XCTAssertNil(CardOwner.putsBack(request(u32(1000) + u32(200) + u32(50) + [7] + u32(1112)), kept, seen: lifted, pegs: agreed), "a sat past 10%")
        XCTAssertNil(CardOwner.putsBack(request(u32(1000) + u32(200) + u32(50) + [7] + u32(0xFFFF_FFFF)), kept, seen: lifted, pegs: agreed), "put back with a rate far off")
        lifted.rate = nil
        XCTAssertNil(CardOwner.putsBack(request(u32(1000) + u32(200) + u32(50) + [7] + u32(1000)), kept, seen: lifted, pegs: agreed), "nor where the card said none")
        // a yes to figures that named no rate: the card's own, or within 10% of the agreed one
        let limit = try approval(["label": "set-limit", "figures": ["tap"], "numbers": ["tap": 500], "unit": "usd"])
        XCTAssertNil(limit.rate)
        XCTAssertTrue(CardOwner.matches(request(u32(1000) + u32(500) + u32(50) + [7] + u32(1050)), limit, seen: seen, pegs: agreed))
        XCTAssertTrue(CardOwner.matches(request(u32(1000) + u32(500) + u32(50) + [7] + u32(1000)), limit, seen: seen, pegs: agreed), "the card's own")
        XCTAssertFalse(CardOwner.matches(request(u32(1000) + u32(500) + u32(50) + [7] + u32(1000)), limit, seen: seen), "with none agreed, no rate")
        XCTAssertFalse(CardOwner.matches(request(u32(1000) + u32(500) + u32(50) + [7] + u32(1112)), limit, seen: seen, pegs: agreed), "a sat past 10%")
        XCTAssertFalse(CardOwner.matches(request(u32(1000) + u32(500) + u32(50) + [7] + u32(3000)), limit, seen: seen, pegs: agreed), "a far rate the keeper was not shown")
        XCTAssertFalse(CardOwner.matches(request(u32(1000) + u32(500) + u32(50) + [7] + u32(1000)), limit, seen: noRate, pegs: agreed), "nor any, the card having said none")
        let shown = try approval(["label": "set-limit", "figures": ["tap"], "numbers": ["tap": 500], "unit": "usd", "rate": 2000])
        XCTAssertEqual(shown.rate, 2000)
        XCTAssertTrue(CardOwner.matches(request(u32(1000) + u32(500) + u32(50) + [7] + u32(2000)), shown, seen: seen))
        XCTAssertTrue(CardOwner.matches(request(u32(1000) + u32(500) + u32(50) + [7] + u32(2000)), shown, seen: noRate), "shown, it needs no rate said")
        XCTAssertTrue(CardOwner.matches(request(u32(1000) + u32(500) + u32(50) + [7] + u32(1000)), shown, seen: seen, pegs: agreed), "or the card's own kept")
        XCTAssertFalse(CardOwner.matches(request(u32(1000) + u32(500) + u32(50) + [7] + u32(3000)), shown, seen: seen, pegs: agreed))
        XCTAssertFalse(CardOwner.matches(request(u32(1000) + u32(9) + u32(50) + [7] + u32(2000)), shown, seen: seen), "and the number still bound")
        // the rate alone: that rate, every figure the card's own
        let alone = try approval(["label": "set-limit", "rate": 2000])
        XCTAssertNil(alone.figures)
        XCTAssertNil(alone.lift)
        XCTAssertEqual(CardOwner.split(alone), [alone])
        XCTAssertTrue(CardOwner.matches(request(u32(1000) + u32(200) + u32(50) + [7] + u32(2000)), alone, seen: seen))
        XCTAssertTrue(CardOwner.matches(request(u32(1000) + u32(200) + u32(50) + [7] + u32(2000)), alone, seen: noRate), "a card's first rate")
        XCTAssertFalse(CardOwner.matches(request(u32(1000) + u32(9) + u32(50) + [7] + u32(2000)), alone, seen: seen), "and no figure changed")
        XCTAssertFalse(CardOwner.matches(request(u32(1000) + u32(200) + u32(50) + [7] + u32(2500)), alone, seen: seen, pegs: agreed), "another rate")
        XCTAssertFalse(CardOwner.matches(request(u32(1000) + u32(200) + u32(50) + [7] + u32(1000)), alone, seen: seen, pegs: agreed), "not even the card's own")
        XCTAssertFalse(CardOwner.matches(request(u32(1000) + u32(200)), alone, seen: seen), "a card before 1.23 takes no rate")
        XCTAssertFalse(CardOwner.matches(request(u32(1000) + u32(200) + u32(50) + [7] + u32(2000)), alone, seen: CardOwner.Seen()), "nor a card that said no figures")
        for bad in [0, 1.5, -3, Double(UInt32.max) + 1, true, "2000", 99, 20_001, 0xFFFF_FFFF, 70_000_000] as [Any] {
            XCTAssertNil(CardOwner.approval(["label": "set-limit", "rate": bad], at: 0), "\(bad)")
        }
        XCTAssertNil(CardOwner.approval(["label": "set-limit", "lift": true, "rate": 2000], at: 0), "a lift alone names no rate")
        XCTAssertNil(CardOwner.approval(["label": "set-limit", "rate": 2000, "off": ["tap"]], at: 0))
        XCTAssertNil(CardOwner.approval(["label": "set-limit", "rate": 2000, "unit": "usd"], at: 0))
        XCTAssertNil(CardOwner.approval(["label": "set-limit", "rate": 2000, "numbers": [:] as [String: Any]], at: 0))
        let recut = try approval(["label": "set-limit", "figures": ["tap"], "numbers": ["tap": 500], "unit": "usd", "rate": 2000, "lift": true])
        XCTAssertEqual(CardOwner.split(recut).map(\.rate), [2000, nil], "the rate is the limit's, and the lift's yes names none")
        // the words: dollars for one bitcoin
        let said = try XCTUnwrap(CardOwner.question(for: alone))
        XCTAssertFalse(said.askOwner)
        XCTAssertTrue(said.message.contains("one bitcoin as $50,000"), said.message)
        XCTAssertTrue(said.message.contains("Its limits won't change."), said.message)
        XCTAssertTrue(try XCTUnwrap(CardOwner.question(for: shown)).message.contains("one bitcoin as $50,000"))
        XCTAssertFalse(try XCTUnwrap(CardOwner.question(for: limit)).message.contains("count one bitcoin as"))
        XCTAssertTrue(CardOwner.rateWords(1234).contains("one bitcoin as $81,037"), CardOwner.rateWords(1234))
        XCTAssertTrue(CardOwner.rateWords(1).contains("one bitcoin as $100,000,000"), CardOwner.rateWords(1))
        XCTAssertTrue(CardOwner.rateWords(6).contains("one bitcoin as $16,666,667"), "to the nearest dollar: " + CardOwner.rateWords(6))
        XCTAssertTrue(CardOwner.rateWords(0xFFFF_FFFF).contains("one bitcoin as $0"), CardOwner.rateWords(0xFFFF_FFFF))
        // a rate signed in the tap is no stepping stone: what is asked after it is held to the agreed rate still
        let after = CardOwner.seen(after: request(u32(1000) + u32(200) + u32(50) + [7] + u32(1100)), seen)
        XCTAssertEqual(after.rate, 1100, "what the card holds as the tap knows it")
        XCTAssertEqual(after.said, 1000, "the rate the card said is not moved")
        XCTAssertTrue(after.rateSigned)
        XCTAssertEqual(after.limits, [.day: 1000, .tap: 200, .noPin: 50])
        let keptThese = [CardOwner.Peg(card: key, day: 1000, tap: 200, noPin: 50, rate: 1000)]
        XCTAssertFalse(CardOwner.signsUnasked(request(u32(1000) + u32(200) + u32(50) + [7] + u32(1210)), seen: after, pegs: keptThese), "10% on top of 10%")
        XCTAssertTrue(CardOwner.signsUnasked(request(u32(1000) + u32(200) + u32(50) + [7] + u32(1100)), seen: after, pegs: keptThese))
        XCTAssertEqual(CardOwner.seen(after: request(own + [7] + u32(1080)), CardOwner.Seen()).rate, 1080, "with no figures said too")
        XCTAssertEqual(try JSONDecoder().decode(CardOwner.Approval.self, from: try JSONEncoder().encode(shown)), shown)
        XCTAssertEqual(try JSONDecoder().decode(CardOwner.Approval.self, from: try JSONEncoder().encode(alone)), alone)
    }

    /// A price that drifts one way at each visit, written with nobody asked, moves the card's rate at most 10% from the rate the keeper
    /// agreed to, however many visits. A card whose rate was walked before this rule has no rate signed, its own included, until the
    /// keeper's yes names one. Another card's agreed rate holds nothing here. A peg kept before it held a rate decodes with none.
    func testARateCannotBeWalkedPastTenPercentOfTheRateAgreed() throws {
        let key = bytes("0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798")
        func request(_ value: [UInt8]) -> CardOwner.SignRequest {
            CardOwner.SignRequest(key: key, label: .setLimit, nonce: [UInt8](repeating: 7, count: 16), value: value)
        }
        let own = u32(0) + u32(500) + u32(200)
        var seen = CardOwner.Seen(); seen.proved = true  // a card that proved its key in this tap (FOXY-HIGH-16)
        seen.key = key
        seen.unit = 0x01
        seen.limits = [.day: 0, .tap: 500, .noPin: 200]
        seen.budget = 7
        let agreed = [CardOwner.Peg(card: key, day: 0, tap: 500, noPin: 200, rate: 1000)]
        // a walk across taps: each visit's rate 1.05 times what the card holds, signed only within 10% of the agreed 1,000
        var rate: UInt32 = 1000
        var taken: [UInt32] = []
        for _ in 0..<10 {
            seen.rate = rate
            let next = rate + rate / 20
            if CardOwner.signsUnasked(request(own + [7] + u32(next)), seen: seen, pegs: agreed) { rate = next; taken.append(next) }
        }
        XCTAssertEqual(taken, [1050, 1102], "two steps of 5%, then 1,157 is past 1,111 and is not signed: \(taken)")
        // and down
        rate = 1000
        taken = []
        for _ in 0..<10 {
            seen.rate = rate
            let next = rate - rate / 20
            if CardOwner.signsUnasked(request(own + [7] + u32(next)), seen: seen, pegs: agreed) { rate = next; taken.append(next) }
        }
        XCTAssertEqual(taken, [950], "down to 950, then 903 is under 910")
        // a card walked before this rule: nothing signs unasked, its own rate included; the keeper's yes to a rate is the way back
        seen.rate = 64_000
        seen.said = 64_000
        for r: UInt32 in [64_000, 1050, 70_000, 2000] {
            XCTAssertFalse(CardOwner.signsUnasked(request(own + [7] + u32(r)), seen: seen, pegs: agreed), "\(r)")
        }
        // another card's agreed rate holds nothing here; a peg of 0 is none
        let other = [CardOwner.Peg(card: bytes("02" + String(repeating: "11", count: 32))).with(rate: 1000)]
        seen.rate = 1900
        seen.said = 1900
        XCTAssertFalse(CardOwner.signsUnasked(request(own + [7] + u32(1050)), seen: seen, pegs: other))
        XCTAssertFalse(CardOwner.signsUnasked(request(own + [7] + u32(1900)), seen: seen, pegs: other))
        XCTAssertNil(CardOwner.Peg(card: key).with(rate: 0).rate)
        XCTAssertEqual(CardOwner.agreedRate(key, pegs: other), 0)
        XCTAssertEqual(CardOwner.agreedRate(key, pegs: agreed), 1000)
        XCTAssertTrue(CardOwner.rateHeld(request(own), seen: seen, pegs: agreed), "a limit that carries no rate")
        // a peg as an earlier version kept it (no rate) still reads, with none
        let old = try JSONDecoder().decode(CardOwner.Peg.self, from: Data("{\"card\":[2,121],\"tap\":5}".utf8))
        XCTAssertNil(old.rate)
        XCTAssertEqual(old.tap, 5)
        XCTAssertEqual(try JSONDecoder().decode(CardOwner.Peg.self, from: try JSONEncoder().encode(agreed[0])), agreed[0])
    }

    /// Sweep 2026-11-19 sweep LOW, CardPegs kept 64 cards: once others push a card's agreed rate out, its next owner's read would take the
    /// rate it holds as agreed. Kept now are as many as the card keys kept as set up (512), and once they are full no rate read from a card
    /// is taken as agreed: a card missing from them keeps its own rate, and any other waits for the keeper's yes.
    func testAnAgreedRatePushedOutIsNotTakenBackFromTheCard() {
        let key = bytes("0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798")
        func card(_ n: Int) -> [UInt8] { [0x02, UInt8(n >> 8), UInt8(n & 0xff)] + [UInt8](repeating: 0x33, count: 30) }
        func saying(_ r: UInt32?, signed: Bool = false) -> CardOwner.Seen { var s = CardOwner.Seen(); s.proved = true; s.said = r; s.rate = r; s.rateSigned = signed; return s }
        XCTAssertEqual(CardOwner.mostPegs, 512)
        XCTAssertTrue(CardOwner.seedsAgreed(card: key, seen: saying(1100), pegs: []), "a card kept before agreed rates were: its own, at its first owner's read")
        XCTAssertFalse(CardOwner.seedsAgreed(card: key, seen: saying(0), pegs: []), "a card with none: nothing")
        XCTAssertFalse(CardOwner.seedsAgreed(card: key, seen: saying(nil), pegs: []), "a card that said none in this tap: nothing")
        XCTAssertFalse(CardOwner.seedsAgreed(card: key, seen: saying(1100, signed: true), pegs: []), "not once a rate was signed in the tap")
        XCTAssertFalse(CardOwner.seedsAgreed(card: key, seen: saying(5000), pegs: [CardOwner.Peg(card: key).with(rate: 1000)]), "one agreed already")
        XCTAssertTrue(CardOwner.seedsAgreed(card: key, seen: saying(5000), pegs: [CardOwner.Peg(card: key, tap: 5)]), "a peg of figures alone holds no rate")
        var pegs = [CardOwner.Peg(card: key).with(rate: 1000)]
        for n in 0..<CardOwner.mostPegs { pegs = CardOwner.keepPeg(pegs, CardOwner.Peg(card: card(n)).with(rate: 1)) }
        XCTAssertEqual(pegs.count, CardOwner.mostPegs)
        XCTAssertEqual(CardOwner.agreedRate(key, pegs: pegs), 0, "pushed out by 512 others")
        XCTAssertFalse(CardOwner.seedsAgreed(card: key, seen: saying(1100), pegs: pegs), "and not taken back from the card")
        // so nothing signs unasked, its own rate included, until the keeper's yes names one
        var seen = saying(1100)
        seen.key = key
        seen.unit = 0x01
        seen.limits = [.day: 0, .tap: 500, .noPin: 200]
        seen.budget = 7
        let at = { (r: UInt32) in CardOwner.SignRequest(key: key, label: .setLimit, nonce: [UInt8](repeating: 7, count: 16),
                                                        value: self.u32(0) + self.u32(500) + self.u32(200) + [7] + self.u32(r)) }
        for r: UInt32 in [1100, 1200, 1000] { XCTAssertFalse(CardOwner.signsUnasked(at(r), seen: seen, pegs: pegs), "\(r)") }
    }

    /// The bridge's own order (CardOwner.way, which NativeSeedBridge.swift `cardOwnerAllows` follows and keeps the side of), in memory:
    /// a lift and the lift kept, what signs unasked, a put-back, a yes used up and the rate it named kept as agreed.
    private struct Phone {
        var seen: CardOwner.Seen
        var yeses: [CardOwner.Approval]
        var lifts: [CardOwner.Lift] = []
        var pegs: [CardOwner.Peg] = []
        var log: [String] = []

        mutating func sign(_ request: CardOwner.SignRequest) -> String? {
            guard let way = CardOwner.way(request, seen: seen, yeses: yeses, lifts: lifts, pegs: pegs) else { return nil }
            switch way {
            case .lift: lifts = CardOwner.keepLift(lifts, CardOwner.Lift(card: request.key, from: seen.limits ?? [:]))
            case .unasked, .putBack: break
            case .yes(let i):
                lifts.removeAll { $0.card == request.key }
                // the figures the keeper set, kept as theirs (NativeSeedBridge `cardOwnerAllows`, AND-H10)
                if let numbers = yeses[i].numbers {
                    pegs = CardOwner.keepPeg(pegs, (pegs.first { $0.card == request.key } ?? CardOwner.Peg(card: request.key)).with(numbers))
                }
                if let shown = yeses[i].rate, CardOwner.rateOf(request.value) == shown {
                    pegs = CardOwner.keepPeg(pegs, (pegs.first { $0.card == request.key } ?? CardOwner.Peg(card: request.key)).with(rate: shown))
                }
                yeses.remove(at: i)
            }
            seen = CardOwner.seen(after: request, seen)
            log.append("\(way): rate \(CardOwner.rateOf(request.value).map(String.init) ?? "-")")
            return "\(way)"
        }
    }

    /// day, tap, noPin, budget 7, rate and the no-PIN switch 1: Cashu Card 2.3's 18-byte SET_LIMIT.
    private func limit(_ day: UInt32, _ tap: UInt32, _ noPin: UInt32, rate: UInt32) -> [UInt8] {
        var out: [UInt8] = u32(day)
        out += u32(tap)
        out += u32(noPin)
        out.append(7)
        out += u32(rate)
        out.append(1)
        return out
    }

    private func ownedCard(_ key: [UInt8], rate: UInt32) -> CardOwner.Seen {
        var s = CardOwner.Seen(); s.proved = true  // a card that proved its key in this tap (FOXY-HIGH-16)
        s.key = key
        s.limits = [.day: 100_000, .tap: 20_000, .noPin: 5_000]
        s.unit = 0x00
        s.budget = 7
        s.window = 1
        s.granted = true
        s.owned = true
        s.rate = rate
        s.said = rate
        return s
    }

    /// Red team 2026-11-19, main-night F1 (p1-rate-walk-by-lift.js and swiftproof RateWalkProof) and sweep NEW-1
    /// (RedTeamNativeSweepTests testALiftYesWalksTheRateAttack): one lift's yes, which names no rate, let a lift and its put-back walk the
    /// rate from what was last signed, without bound, in one tap or across taps. Now every signature in the walk is held within 10% of
    /// the rate agreed: the walk is refused at its first step, and the most a lift and put-back reach is 10%.
    func testALiftYesCannotWalkTheRate() throws {
        let keyHex = "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"
        let key = bytes(keyHex)
        func req(_ v: [UInt8]) -> CardOwner.SignRequest { CardOwner.SignRequest(key: key, label: .setLimit, nonce: [UInt8](repeating: 7, count: 16), value: v) }
        let liftYes = try XCTUnwrap(CardOwner.approval(["label": "set-limit", "lift": true, "card": keyHex], at: 0))
        // sweep NEW-1: in one session, lift and put-back alternating, each doubling (or halving) the rate
        for (dir, target) in [("up", UInt32(0xF000_0000)), ("down", UInt32(1))] {
            var phone = Phone(seen: ownedCard(key, rate: 1_000), yeses: [liftYes])
            phone.pegs = [CardOwner.Peg(card: key).with(rate: 1_000)]
            var rate: UInt32 = 1_000
            var signed = 0
            while (dir == "up" && rate < target) || (dir == "down" && rate > target) {
                let next: UInt32 = dir == "up" ? (rate > UInt32.max / 2 ? UInt32.max : rate * 2) : max(1, (rate + 1) / 2)
                let value = signed % 2 == 0 ? limit(0, 0, 5_000, rate: next) : limit(100_000, 20_000, 5_000, rate: next)
                guard phone.sign(req(value)) != nil else { break }
                rate = next
                signed += 1
            }
            XCTAssertEqual(signed, 0, "\(dir): the walk's first step, a lift at \(dir == "up" ? "twice" : "half") the agreed rate, is refused: \(phone.log)")
            XCTAssertEqual(rate, 1_000)
        }
        // main-night F1: three withdrawals, each a lift at twice the card's rate and a put-back at four times
        var phone = Phone(seen: ownedCard(key, rate: 1_000), yeses: [])
        phone.pegs = [CardOwner.Peg(card: key).with(rate: 1_000)]
        var cardRate: UInt32 = 1_000
        for _ in 1...3 {
            phone.seen = ownedCard(key, rate: cardRate)
            phone.yeses = [liftYes]
            let a = phone.sign(req(limit(0, 0, 5_000, rate: cardRate * 2)))
            let b = phone.sign(req(limit(100_000, 20_000, 5_000, rate: cardRate * 4)))
            if a != nil && b != nil { cardRate *= 4 }
            XCTAssertNil(a, "the lift at twice")
            XCTAssertNil(b, "the put-back at four times")
        }
        XCTAssertEqual(cardRate, 1_000)
        // the most a lift and its put-back reach, at once and over many withdrawals: 10% of the agreed rate
        cardRate = 1_000
        phone.lifts = []
        for _ in 1...5 {
            phone.seen = ownedCard(key, rate: cardRate)
            phone.yeses = [liftYes]
            let up = cardRate + cardRate / 10
            XCTAssertNotNil(phone.sign(req(limit(0, 0, 5_000, rate: min(up, 1_100)))), "a lift within 10%")
            if phone.sign(req(limit(100_000, 20_000, 5_000, rate: up))) != nil { cardRate = up }
        }
        XCTAssertLessThanOrEqual(cardRate, 1_100, "\(phone.log)")
        XCTAssertGreaterThanOrEqual(cardRate, 900)
    }

    /// Sweep 2026-11-19 NEW-1, the smaller form (testAnOrdinaryLimitYesTakesTheRateToFourTimesAttack): an unasked write to twice the
    /// agreed rate, then a yes to one figure carrying twice that. Both are refused now; the yes signs with a rate within 10% of the agreed
    /// one, and an alert that names a rate is the one way past it, the rate it named becoming the one agreed.
    func testAnOrdinaryYesCannotTakeTheRateFurther() throws {
        let keyHex = "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"
        let key = bytes(keyHex)
        func req(_ v: [UInt8]) -> CardOwner.SignRequest { CardOwner.SignRequest(key: key, label: .setLimit, nonce: [UInt8](repeating: 7, count: 16), value: v) }
        let tapYes = try XCTUnwrap(CardOwner.approval(["label": "set-limit", "figures": ["tap"], "numbers": ["tap": 30_000], "unit": "sat", "card": keyHex], at: 0))
        var phone = Phone(seen: ownedCard(key, rate: 1_000), yeses: [tapYes])
        // the card's figures held as it had them at its first owner's read here (AND-H10): exact, never re-pegged
        phone.pegs = [CardOwner.Peg(card: key).with(rate: 1_000).holding([.day: 100_000, .tap: 20_000, .noPin: 5_000])]
        XCTAssertNil(phone.sign(req(limit(100_000, 20_000, 5_000, rate: 2_000))), "twice the agreed, unasked")
        XCTAssertNil(phone.sign(req(limit(100_000, 30_000, 5_000, rate: 4_000))), "the yes to the one-payment limit, carrying four times")
        XCTAssertNil(phone.sign(req(limit(100_000, 30_000, 5_000, rate: 1_112))), "or a sat past 10%")
        XCTAssertEqual(phone.sign(req(limit(100_000, 30_000, 5_000, rate: 1_100))), "yes(0)", "within 10%")
        XCTAssertEqual(CardOwner.agreedRate(key, pegs: phone.pegs), 1_000, "a rate the yes did not name is not agreed")
        // a yes that names the rate: its alert says it in dollars for one bitcoin, and it is the rate agreed once signed
        let rateYes = try XCTUnwrap(CardOwner.approval(["label": "set-limit", "rate": 4_000, "card": keyHex], at: 0))
        XCTAssertTrue(try XCTUnwrap(CardOwner.question(for: rateYes)).message.contains("one bitcoin as $25,000"))
        phone.seen = ownedCard(key, rate: 1_100)
        phone.seen.limits = [.day: 100_000, .tap: 30_000, .noPin: 5_000]
        phone.yeses = [rateYes]
        XCTAssertNil(phone.sign(req(limit(100_000, 30_000, 5_000, rate: 4_400))), "not the rate it named")
        XCTAssertEqual(phone.sign(req(limit(100_000, 30_000, 5_000, rate: 4_000))), "yes(0)")
        XCTAssertEqual(CardOwner.agreedRate(key, pegs: phone.pegs), 4_000)
        XCTAssertEqual(phone.sign(req(limit(100_000, 30_000, 5_000, rate: 4_400))), "unasked", "and later rates are held within 10% of it")
        // a yes to the rate the card already holds, more than 10% from the agreed one, is used and makes that rate agreed
        let same = try XCTUnwrap(CardOwner.approval(["label": "set-limit", "rate": 1_100, "card": keyHex], at: 0))
        phone = Phone(seen: ownedCard(key, rate: 1_100), yeses: [same])
        phone.pegs = [CardOwner.Peg(card: key).with(rate: 2_000)]
        XCTAssertEqual(phone.sign(req(limit(100_000, 20_000, 5_000, rate: 1_100))), "yes(0)")
        XCTAssertEqual(CardOwner.agreedRate(key, pegs: phone.pegs), 1_100)
        XCTAssertTrue(phone.yeses.isEmpty)
    }

    /// The page's model of the rule (tests/harness.js `cardGate`) and the phone's own (CardOwner.way) answer every case in
    /// tests/fixtures/card-rate-vectors.json the same: the rate at and around 10% of the agreed one, the card's own and none, with and
    /// without a rate agreed, under no yes, a lift's, a figure's with and without a rate, a rate's alone, a lift kept, a card seen lifted,
    /// and the pegs full. Written by `node tests/flashcard-rate-ten.js --record`.
    func testThePagesModelAndThePhoneAgreeOnEveryRate() throws {
        let url = repoRoot().appendingPathComponent("tests/fixtures/card-rate-vectors.json")
        let all = try XCTUnwrap(JSONSerialization.jsonObject(with: try Data(contentsOf: url)) as? [String: Any])
        func u(_ v: Any?) -> UInt32? { (v as? NSNumber).map { $0.uint32Value } }
        func figures(_ v: Any?) -> [CardOwner.Figure: UInt32]? {
            guard let d = v as? [String: Any] else { return nil }
            var out: [CardOwner.Figure: UInt32] = [:]
            for (k, n) in d { if let f = CardOwner.Figure(rawValue: k), let n = u(n) { out[f] = n } }
            return out
        }
        let key = try XCTUnwrap((all["key"] as? String).flatMap { CardOwner.key(from: $0) })
        let shapes = try XCTUnwrap(all["shapes"] as? [String])
        let seens: [CardOwner.Seen] = try XCTUnwrap(all["seens"] as? [[String: Any]]).map { s in
            var seen = CardOwner.Seen(); seen.proved = true  // a card that proved its key in this tap (FOXY-HIGH-16)
            seen.key = (s["key"] as? String).flatMap { CardOwner.key(from: $0) }
            seen.limits = figures(s["limits"])
            seen.rate = u(s["rate"])
            seen.said = u(s["said"])
            seen.unit = u(s["unit"]).map { UInt8($0) }
            seen.budget = u(s["budget"]).map { UInt8($0) }
            seen.window = u(s["window"]).map { UInt8($0) }
            seen.owned = s["owned"] as? Bool ?? false
            seen.rateSigned = s["rateSigned"] as? Bool ?? false
            seen.granted = true
            return seen
        }
        let yeses: [[CardOwner.Approval]] = try XCTUnwrap(all["yeses"] as? [[[String: Any]]]).map { set in
            try set.flatMap { body in CardOwner.split(try XCTUnwrap(CardOwner.approval(body, at: 0), "\(body)")) }
        }
        let lifts: [[CardOwner.Lift]] = try XCTUnwrap(all["lifts"] as? [[[String: Any]]]).map { set in
            set.compactMap { l in
                guard let card = (l["card"] as? String).flatMap({ CardOwner.key(from: $0) }), let from = figures(l["from"]) else { return nil }
                return CardOwner.Lift(card: card, from: from)
            }
        }
        let pegs: [[CardOwner.Peg]] = try XCTUnwrap(all["pegs"] as? [[[String: Any]]]).map { set in
            set.compactMap { p in
                guard let card = (p["card"] as? String).flatMap({ CardOwner.key(from: $0) }) else { return nil }
                return CardOwner.Peg(card: card).with(figures(p["figures"]) ?? [:]).holding(figures(p["held"]) ?? [:]).with(rate: u(p["rate"]) ?? 0)
            }
        }
        func limit(_ shape: String, _ r: UInt32) -> [UInt8] {
            switch shape {
            case "own": return Array(self.limit(1000, 200, 50, rate: r).dropLast())
            case "lift": return Array(self.limit(0, 0, 50, rate: r).dropLast())
            case "tap": return Array(self.limit(1000, 700, 50, rate: r).dropLast())
            case "repeg": return Array(self.limit(1000, 400, 50, rate: r).dropLast())
            default: return u32(1000) + u32(200) + u32(50)
            }
        }
        let cases = try XCTUnwrap(all["cases"] as? [[Any]])
        XCTAssertGreaterThan(cases.count, 1000)
        var off: [String] = []
        var ways: [String: Int] = [:]
        for (n, c) in cases.enumerated() {
            guard c.count == 7, let si = (c[0] as? NSNumber)?.intValue, let yi = (c[1] as? NSNumber)?.intValue, let li = (c[2] as? NSNumber)?.intValue,
                  let pi = (c[3] as? NSNumber)?.intValue, let shape = (c[4] as? NSNumber)?.intValue, let rate = u(c[5]), let want = c[6] as? String else {
                XCTFail("#\(n): not a case")
                continue
            }
            let request = CardOwner.SignRequest(key: key, label: .setLimit, nonce: [UInt8](repeating: 0, count: 16), value: limit(shapes[shape], rate))
            let said: String
            switch CardOwner.way(request, seen: seens[si], yeses: yeses[yi], lifts: lifts[li], pegs: pegs[pi]) {
            case nil: said = "none"
            case .lift?: said = "lift"
            case .unasked?: said = "unasked"
            case .putBack?: said = "putBack"
            case .yes(let i)?: said = "yes:\(i)"
            }
            ways[said, default: 0] += 1
            if said != want { off.append("#\(n) \(shapes[shape]) at \(rate), card said \(seens[si].rate.map(String.init) ?? "none"), agreed \(pegs[pi].first?.rate ?? 0): model \(want), phone \(said)") }
        }
        XCTAssertTrue(off.isEmpty, "\(off.count) of \(cases.count) cases differ: " + off.prefix(10).joined(separator: "; "))
        XCTAssertEqual(ways.count, 5, "every way is in the cases: \(ways)")
        // whether a card's rate at an owner's read is taken as agreed, with the pegs this full
        for s in try XCTUnwrap(all["seeds"] as? [[Any]]) {
            let filler = (s[0] as? NSNumber)?.intValue ?? 0, agreed = u(s[1]) ?? 0, rate = u(s[2]) ?? 0, want = s[3] as? Bool
            var list = (0..<filler).map { n in CardOwner.Peg(card: [0x02, UInt8(n >> 8), UInt8(n & 0xff)] + [UInt8](repeating: 0x33, count: 30)).with(rate: 1) }
            if agreed > 0 { list.append(CardOwner.Peg(card: key).with(rate: agreed)) }
            var seen = CardOwner.Seen(); seen.proved = true  // a card that proved its key in this tap (FOXY-HIGH-16)
            seen.said = rate
            XCTAssertEqual(CardOwner.seedsAgreed(card: key, seen: seen, pegs: list), want, "\(s)")
        }
        // what a SET_LIMIT_PIN and a RESET_CARD answered 9000 do, as the model's own `saw` does them
        let other = [UInt8]([0x03] + [UInt8](repeating: 0x22, count: 32))
        for s in try XCTUnwrap(all["saws"] as? [[Any]]) {
            var seen = CardOwner.Seen(); seen.proved = true  // a card that proved its key in this tap (FOXY-HIGH-16)
            seen.key = key
            seen.unowned = s[0] as? Bool ?? false
            seen.setUpBefore = s[1] as? Bool ?? false
            switch (s[2] as? NSNumber)?.intValue { case 1: seen.resetSigned = key; case 2: seen.resetSigned = other; default: break }
            let kept = s.count > 5 && (s[5] as? Bool ?? false) ? [CardOwner.Peg(card: key).with(rate: 555)] : []
            XCTAssertEqual(CardOwner.pegsAtSetUp(seen: seen, pegs: kept), s[3] as? Bool, "pegs at the set-up: \(s)")
            // held at the set-up and pegged at the claim of a card that proved its key (red team 2026-11-23 H3)
            var held = seen
            if CardOwner.pegsAtSetUp(seen: seen, pegs: kept) { held.heldPegs = [0, 0, 0, 0] }
            XCTAssertEqual(CardOwner.pegsAtClaim(seen: held, pegs: kept, proved: true) != nil, s[3] as? Bool, "pegs at the claim: \(s)")
            XCTAssertNil(CardOwner.pegsAtClaim(seen: held, pegs: kept, proved: false), "never for a key not proved: \(s)")
            XCTAssertEqual(CardOwner.dropsAtReset(seen: seen, key: key), s[4] as? Bool, "drops at the reset: \(s)")
        }
        // CRD-H1: only a whole reset (an empty value) lets the card be forgotten at its 9000
        XCTAssertTrue(CardOwner.signsWholeReset(.init(key: key, label: .reset, nonce: [], value: [])))
        XCTAssertFalse(CardOwner.signsWholeReset(.init(key: key, label: .reset, nonce: [], value: [0x01])), "a 1-byte give-up")
        XCTAssertFalse(CardOwner.signsWholeReset(.init(key: key, label: .setLimit, nonce: [], value: [])))
        // yeses the phone refuses to ask, as the model refuses to keep them
        for r in try XCTUnwrap(all["refused"] as? [[Any]]) {
            let body = try XCTUnwrap(r[0] as? [String: Any])
            XCTAssertEqual(r[1] as? Bool, true, "the model refuses \(body)")
            XCTAssertNil(CardOwner.approval(body, at: 0), "the phone refuses \(body)")
        }
    }

    /// A yes to one figure never leaves another lifted. After a lift in the same tap the card is seen lifted (`seen(after:)`); a yes to
    /// the daily limit then holds the limit on one payment to what it was before the lift, not 0. The same for a card left lifted by an
    /// earlier tap, while its lift is kept. A lift kept for a card that is seen holding other figures holds nothing.
    func testAYesToOneFigureLeavesNoOtherLifted() throws {
        let key = bytes("0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798")
        func request(_ value: [UInt8]) -> CardOwner.SignRequest {
            CardOwner.SignRequest(key: key, label: .setLimit, nonce: [UInt8](repeating: 7, count: 16), value: value)
        }
        var seen = CardOwner.Seen()
        seen.key = key
        seen.unit = 0x01
        seen.limits = [.day: 2_000, .tap: 1_000, .noPin: 500]
        let liftYes = try XCTUnwrap(CardOwner.approval(["label": "set-limit", "lift": true, "card": NUT13.hex(key)], at: 0))
        let dayYes = try XCTUnwrap(CardOwner.approval(["label": "set-limit", "figures": ["day"], "numbers": ["day": 3_000], "unit": "usd",
                                                       "card": NUT13.hex(key)], at: 0))
        let lift = request(u32(0) + u32(0) + u32(500))
        XCTAssertTrue(CardOwner.matches(lift, liftYes, seen: seen))
        let kept = [CardOwner.Lift(card: key, from: seen.limits!)]
        let after = CardOwner.seen(after: lift, seen)
        let dayOnly = request(u32(3_000) + u32(0) + u32(500))
        XCTAssertFalse(CardOwner.matches(dayOnly, dayYes, seen: seen, kept: []), "before the lift, the day's yes cannot zero the one-payment limit")
        XCTAssertFalse(CardOwner.matches(dayOnly, dayYes, seen: after, kept: kept), "nor after it")
        XCTAssertTrue(CardOwner.matches(request(u32(3_000) + u32(1_000) + u32(500)), dayYes, seen: after, kept: kept),
                      "the day's yes signs with the one payment's limit as it was before the lift")
        XCTAssertFalse(CardOwner.matches(request(u32(3_000) + u32(1_000) + u32(0)), dayYes, seen: after, kept: kept), "and the allowance as it was")
        XCTAssertEqual(CardOwner.held(key, seen: after, kept: kept), [.day: 2_000, .tap: 1_000, .noPin: 500])
        // a card left lifted by an earlier tap, its lift kept: the same
        var lifted = seen
        lifted.limits = [.day: 0, .tap: 0, .noPin: 500]
        let tapYes = try XCTUnwrap(CardOwner.approval(["label": "set-limit", "figures": ["tap"], "numbers": ["tap": 700], "unit": "usd"], at: 0))
        XCTAssertFalse(CardOwner.matches(request(u32(0) + u32(700) + u32(500)), tapYes, seen: lifted, kept: kept), "the daily limit left lifted")
        XCTAssertTrue(CardOwner.matches(request(u32(2_000) + u32(700) + u32(500)), tapYes, seen: lifted, kept: kept), "the daily limit as it was")
        // a lift kept for a card seen holding limits (taken back on another phone of the same words, say) holds nothing over them
        var holding = seen
        holding.limits = [.day: 2_000, .tap: 400, .noPin: 500]
        XCTAssertTrue(CardOwner.matches(request(u32(3_000) + u32(400) + u32(500)), dayYes, seen: holding, kept: kept))
        XCTAssertFalse(CardOwner.matches(request(u32(3_000) + u32(1_000) + u32(500)), dayYes, seen: holding, kept: kept))
        // a lift kept for another card holds nothing for this one
        let elsewhere = [CardOwner.Lift(card: bytes("03" + String(repeating: "11", count: 32)), from: [.day: 9, .tap: 9, .noPin: 9])]
        XCTAssertTrue(CardOwner.matches(request(u32(0) + u32(700) + u32(500)), tapYes, seen: lifted, kept: elsewhere))
        // a lift with no limit on one payment in it (a card that did not say one) is seen lifted by its day alone
        let dayLift = [CardOwner.Lift(card: key, from: [.day: 2_000])]
        var dayGone = seen
        dayGone.limits = [.day: 0, .noPin: 500]
        XCTAssertFalse(CardOwner.matches(request(u32(0) + u32(700)), tapYes, seen: dayGone, kept: dayLift))
        XCTAssertTrue(CardOwner.matches(request(u32(2_000) + u32(700)), tapYes, seen: dayGone, kept: dayLift))
    }

    /// Every card question's yes takes no tap for 0.6 s after its alert is up, and every card question is refused for 10 s after
    /// one was answered no: a limit, a lift, a PIN, a new owner, a record, a reset and a let-go of change alike, Face ID after the
    /// yes or not.
    func testEveryCardQuestionIsArmedAndPaused() throws {
        func q(_ body: [String: Any]) throws -> CardOwner.Question {
            try XCTUnwrap(CardOwner.question(for: try XCTUnwrap(CardOwner.approval(body, at: 0))))
        }
        let g = "046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296"
            + "4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5"
        let bodies: [[String: Any]] = [
            ["label": "set-limit", "figures": ["tap"], "numbers": ["tap": 500], "unit": "usd"],
            ["label": "set-limit", "lift": true],
            ["label": "change-pin", "value": "31323334"],
            ["label": "set-owner", "value": g],
            ["label": "set-card", "mint": "https://mint.example.com", "units": ["sat"]],
            ["label": "reset", "value": ""],
            ["label": "reset", "value": "03"],
            ["label": "reset", "value": "", "lift": true],
        ]
        XCTAssertEqual(CardOwner.armSeconds, 0.6)
        XCTAssertEqual(CardOwner.pauseSeconds, 10)
        for body in bodies {
            let question = try q(body)
            XCTAssertEqual(CardOwner.armAfter(question), 0.6, "\(body)")
            XCTAssertTrue(CardOwner.pausedAfterNo(question), "\(body)")
        }
    }

    /// What the alert can say of a PIN it must not show: that it changes, and how many digits the new one has. And a new
    /// owner key by 24 hex characters in groups of four, not 8.
    func testThePinAndANewOwnerAreSaidAsFarAsTheAlertCan() throws {
        func q(_ body: [String: Any]) throws -> CardOwner.Question {
            try XCTUnwrap(CardOwner.question(for: try XCTUnwrap(CardOwner.approval(body, at: 0))))
        }
        let four = try q(["label": "change-pin", "value": "31323334"]).message
        XCTAssertTrue(four.contains("4-digit PIN just typed"), four)
        XCTAssertFalse(four.contains("1234"), four)
        let six = try q(["label": "change-pin", "value": "393837363534"]).message
        XCTAssertTrue(six.contains("6-digit PIN"), six)
        XCTAssertFalse(six.contains("987654"), six)
        let g = "046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296"
            + "4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5"
        let owner = try q(["label": "set-owner", "value": g]).message
        XCTAssertTrue(owner.contains("begins 6b17 d1f2 e12c 4247 f8bc e6e5, and"), owner)
        XCTAssertEqual(CardOwner.ownerKeyShown, 24)
    }

    /// A record's refund index is one the wallet walks to find its own lock keys (P2PK.lastScanned), so money a card
    /// sends back lands where the wallet looks.
    func testARefundIndexIsOneTheWalletWalks() {
        let body: [String: Any] = ["key": "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798", "label": "set-card",
                                   "nonce": String(repeating: "07", count: 16),
                                   "value": "01" + "02" + String(repeating: "44", count: 32) + String(repeating: "00", count: 65) + "03" + "6d6d6d"]
        func index(_ n: Any) -> UInt64? {
            var b = body
            b["refundIndex"] = n
            return CardOwner.signRequest(b)?.refundIndex
        }
        XCTAssertEqual(index(0), 0)
        XCTAssertEqual(index(Int(P2PK.lastScanned) - 1), P2PK.lastScanned - 1)
        XCTAssertNil(index(Int(P2PK.lastScanned)), "past the walk")
        XCTAssertNil(index(2_000_000_000))
        XCTAssertEqual(P2PK.lastScanned, 20_000, "the page's walk stops here too (07-request-delivery.js LOCK_SCAN_TO)")
    }

    /// "No owner" signs nothing unasked, from any key: a phone restored from the words has no list of the cards it set up, so a relay
    /// of its own card saying it has no owner would otherwise be signed any limit (red team 2026-11-19). A new card's first numbers
    /// go on under its PIN (SET_LIMIT_PIN) before the claim.
    func testNoOwnerIsNeverTakenAtItsWord() {
        let key = bytes("0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798")
        let request = CardOwner.SignRequest(key: key, label: .setLimit, nonce: [UInt8](repeating: 7, count: 16),
                                            value: u32(0) + u32(0xFFFF_FFFF) + u32(0xFFFF_FFFF))
        var fresh = CardOwner.Seen()
        fresh.unowned = true
        fresh.key = key
        XCTAssertFalse(CardOwner.signsUnasked(request, seen: fresh), "a key this phone has no note of (a phone restored from the words), saying it has none")
        let any = CardOwner.SignRequest(key: key, label: .setLimit, nonce: [UInt8](repeating: 7, count: 16),
                                        value: u32(0) + u32(0xFFFF_FFFF) + u32(0xFFFF_FFFF) + [7] + u32(1))
        XCTAssertFalse(CardOwner.signsUnasked(any, seen: fresh), "nor any limit and a rate of 1 in the form of 2.3")
        var known = fresh
        known.setUpBefore = true
        XCTAssertFalse(CardOwner.signsUnasked(request, seen: known), "a key that took an owner before, saying it has none")
        // the list: a key once, the newest last, and no longer than its most
        let a = bytes("03" + String(repeating: "11", count: 32)), b = bytes("02" + String(repeating: "22", count: 32))
        XCTAssertEqual(CardOwner.keepSetUp(CardOwner.keepSetUp([a], b), a), [b, a])
        // review R2: none is pushed out; once full a new key is not kept, and the keeper's card stays however many others are set up
        var many: [[UInt8]] = [a]
        for i in 0..<(CardOwner.mostSetUp + 3) { many = CardOwner.keepSetUp(many, [0x02] + [UInt8](repeating: UInt8(i & 0xff), count: 31) + [UInt8(i >> 8)]) }
        XCTAssertEqual(many.count, CardOwner.mostSetUp)
        XCTAssertEqual(many.first, a, "the first card set up is still kept")
        XCTAssertFalse(many.contains([0x02] + [UInt8](repeating: UInt8(CardOwner.mostSetUp & 0xff), count: 31) + [UInt8(CardOwner.mostSetUp >> 8)]), "the 513th is not")
        XCTAssertEqual(CardOwner.keepSetUp(many, a).last, a, "one kept already moves to the end")
    }
}

private extension CardOwner.Seen {
    func with(_ limits: [CardOwner.Figure: UInt32]) -> CardOwner.Seen {
        var out = self
        out.limits = limits
        return out
    }
}
