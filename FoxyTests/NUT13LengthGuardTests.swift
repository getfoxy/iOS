import XCTest
@testable import Foxy

/// Red team FSV-H3: the six helpers that hand a key to libsecp256k1 take 32 bytes (33 for a point) and nothing else. A shorter
/// buffer was read, or written, past its end by the C library; now it is `invalidKey`, before libsecp256k1 sees it.
final class NUT13LengthGuardTests: XCTestCase {
    private let one: [UInt8] = Array(repeating: 0, count: 31) + [1]

    func testEveryHelperRefusesAKeyThatIsNot32Bytes() throws {
        try NUT13.withContext { ctx in
            for bad in [[UInt8](), Array(one.prefix(16)), Array(one.prefix(31)), one + [0]] {
                XCTAssertThrowsError(try NUT13.publicKey(bad, ctx), "publicKey \(bad.count)") { XCTAssertEqual($0 as? NUT13.Failure, .invalidKey) }
                XCTAssertThrowsError(try NUT13.addScalar(bad, one, ctx), "addScalar a \(bad.count)") { XCTAssertEqual($0 as? NUT13.Failure, .invalidKey) }
                XCTAssertThrowsError(try NUT13.addScalar(one, bad, ctx), "addScalar b \(bad.count)") { XCTAssertEqual($0 as? NUT13.Failure, .invalidKey) }
                XCTAssertThrowsError(try NUT13.negated(scalar: bad, ctx), "negated \(bad.count)") { XCTAssertEqual($0 as? NUT13.Failure, .invalidKey) }
                XCTAssertThrowsError(try NUT13.xOnlyKey(bad, ctx), "xOnlyKey \(bad.count)") { XCTAssertEqual($0 as? NUT13.Failure, .invalidKey) }
                XCTAssertThrowsError(try NUT13.schnorr(digest: one, key: bad, ctx), "schnorr \(bad.count)") { XCTAssertEqual($0 as? NUT13.Failure, .invalidKey) }
                XCTAssertThrowsError(try NUT13.child(NUT13.ExtendedKey(key: bad, chain: one), 0, ctx), "child key \(bad.count)") { XCTAssertEqual($0 as? NUT13.Failure, .invalidKey) }
                XCTAssertThrowsError(try NUT13.child(NUT13.ExtendedKey(key: one, chain: bad), 0, ctx), "child chain \(bad.count)") { XCTAssertEqual($0 as? NUT13.Failure, .invalidKey) }
            }
            // a public key handed to `child` is 33 bytes or it is refused
            XCTAssertThrowsError(try NUT13.child(NUT13.ExtendedKey(key: one, chain: one), 0, ctx, publicKey: [2] + Array(one.prefix(16)))) {
                XCTAssertEqual($0 as? NUT13.Failure, .invalidKey)
            }
        }
    }

    /// FSV-L2: the words are counted by Unicode scalar, as @scure/bip39 splits them, so a space followed by a combining mark
    /// (one Character in Swift) still separates two words, and the seed is the one the page's library makes.
    func testWordsAreCountedByScalarAsBIP39Does() throws {
        let twelve = Array(repeating: "abandon", count: 11) + ["about"]
        let odd = twelve[0] + " \u{301}" + twelve[1...].joined(separator: " ")
        XCTAssertNoThrow(try NUT13.seed(mnemonic: odd), "twelve words by scalar, though eleven by Character")
        XCTAssertThrowsError(try NUT13.seed(mnemonic: Array(twelve.prefix(11)).joined(separator: " "))) {
            XCTAssertEqual($0 as? NUT13.Failure, .badMnemonic)
        }
    }

    func testThirtyTwoBytesStillWork() throws {
        try NUT13.withContext { ctx in
            let pub = try NUT13.publicKey(one, ctx)
            XCTAssertEqual(NUT13.hex(pub), "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798")
            XCTAssertEqual(try NUT13.addScalar(one, one, ctx).last, 2)
            XCTAssertEqual(try NUT13.xOnlyKey(one, ctx).count, 32)
            XCTAssertEqual(try NUT13.schnorr(digest: one, key: one, ctx).count, 64)
            XCTAssertEqual(try NUT13.negated(scalar: one, ctx).count, 32)
            XCTAssertEqual(try NUT13.child(NUT13.ExtendedKey(key: one, chain: one), 0, ctx).key.count, 32)
        }
    }
}
