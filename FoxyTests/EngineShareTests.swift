import XCTest
import CryptoKit
import CSecp256k1
@testable import Foxy

/// A share a shop's payment engine delivers to an Ecash ID (docs/ECASH-ID.md, "Shops"), held to
/// tests/fixtures/engine-share.json: its two gift wraps open on this phone's native side, with the drop-box secret of
/// the day and slot each was sent to and with nothing else, and hold the engine's message (each wrap under a pad of its own); and CashuID.sign signs every
/// piece by its own one-time key, as it does a payment from another phone. tests/engine-share.js holds the page to
/// the same file. Here, and not in CashuIDTests, because NostrEvent is the app's and tools/nativetests builds only
/// Foxy/Keychain.
final class EngineShareTests: XCTestCase {

    private struct Share: Decodable {
        struct Holder: Decodable { let words, id, nostr: String }
        struct Wrap: Decodable { let day: UInt32; let slot: UInt8; let dropPub: String }
        struct Piece: Decodable { let secret, e: String }
        let holder: Holder
        let content: String
        let wraps: [Wrap]
        let pieces: [Piece]
    }

    private func b(_ hex: String) throws -> [UInt8] { try NUT13.bytes(hex: hex) }

    private func verifies(_ sig: [UInt8], _ digest: [UInt8], _ key: [UInt8]) throws -> Bool {
        let ctx = try XCTUnwrap(secp256k1_context_create(UInt32(SECP256K1_CONTEXT_NONE)))
        defer { secp256k1_context_destroy(ctx) }
        var point = secp256k1_pubkey()
        guard secp256k1_ec_pubkey_parse(ctx, &point, key, 33) == 1 else { return false }
        var xonly = secp256k1_xonly_pubkey()
        guard secp256k1_xonly_pubkey_from_pubkey(ctx, &xonly, nil, &point) == 1 else { return false }
        return secp256k1_schnorrsig_verify(ctx, sig, digest, 32, &xonly) == 1
    }

    /// A message with its pad set aside: the engine draws the pad afresh for every wrap, so the two wraps of one share
    /// differ by it and by nothing else. The pad itself is held to zeros.
    private func message(_ content: String) throws -> NSDictionary {
        var j = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(content.utf8)) as? [String: Any])
        if let pad = j.removeValue(forKey: "pad") {
            let zeros = try XCTUnwrap(pad as? String)
            XCTAssertTrue(zeros.allSatisfy { $0 == "0" }, "a pad of zeros")
        }
        return j as NSDictionary
    }

    func testAShareFromAShopsEngineOpensHereAndIsSigned() throws {
        let data = try Data(contentsOf: repoRoot().appendingPathComponent("tests/fixtures/engine-share.json"))
        let share = try JSONDecoder().decode(Share.self, from: data)
        let raw = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        let events = try XCTUnwrap(raw["wraps"] as? [[String: Any]]).map { try XCTUnwrap($0["event"] as? [String: Any]) }
        XCTAssertEqual(events.count, 2)

        let seed = try NUT13.seed(mnemonic: share.holder.words)
        let keys = try CashuID.publicKeys(seed: seed)
        XCTAssertEqual(NUT13.hex(keys.id), share.holder.id)
        XCTAssertEqual(NUT13.hex(keys.nostr), share.holder.nostr)
        var q = try CashuID.secret(seed: seed, path: CashuID.deliveryPath)
        defer { NUT13.wipe(&q) }

        for (wrap, object) in zip(share.wraps, events) {
            let text = try XCTUnwrap(String(data: try JSONSerialization.data(withJSONObject: object), encoding: .utf8))
            let event = try XCTUnwrap(NostrEvent.parse(text))
            XCTAssertEqual(event.kind, 1059)
            XCTAssertEqual(event.tags, [["p", wrap.dropPub]])
            XCTAssertEqual(NUT13.hex(try CashuID.dropKey(nostr: keys.nostr, day: wrap.day, slot: wrap.slot)), wrap.dropPub)
            var secrets = try CashuID.dropSecrets(base: q, days: [wrap.day])
            defer { for i in secrets.indices { NUT13.wipe(&secrets[i]) } }
            let rumor = try XCTUnwrap(NostrEvent.unwrap(event, to: secrets[Int(wrap.slot)]), "the drop box's secret opens it")
            XCTAssertEqual(rumor.kind, 14)
            XCTAssertEqual(try message(rumor.content), try message(share.content), "the engine's message, whatever its pad")
            XCTAssertNil(NostrEvent.unwrap(event, to: q), "the delivery key itself opens nothing")
            let others = secrets.enumerated().filter { $0.offset != Int(wrap.slot) }.map { $0.element }
            XCTAssertTrue(others.allSatisfy { NostrEvent.unwrap(event, to: $0) == nil }, "nor another slot's")
        }

        let pieces = try share.pieces.map { CashuID.Piece(secret: $0.secret, e: try b($0.e)) }
        let sigs = try CashuID.sign(seed: seed, pieces: pieces)
        XCTAssertEqual(sigs.count, pieces.count)
        for (piece, sig) in zip(pieces, sigs) {
            let lock = try XCTUnwrap(CashuID.lockOf(piece.secret))
            XCTAssertTrue(try verifies(sig, Array(SHA256.hash(data: Array(piece.secret.utf8))), lock), "signed by the piece's one-time key")
        }
    }
}
