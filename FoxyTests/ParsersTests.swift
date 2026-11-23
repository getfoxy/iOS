import XCTest
#if canImport(FoxyParsers)
@testable import FoxyParsers
#else
@testable import Foxy
#endif

/// Small readers of what comes from outside (red team 2026-11-22): an nprofile's bech32 (Foxy/Nostr/Bech32.swift) and a price
/// source's figure and the chart's candles (Foxy/Bridge/PriceRules.swift). Runs in FoxyTests and in tools/nativetests, where the
/// two files are their own module, FoxyParsers.
final class ParsersTests: XCTestCase {
    // MARK: Bech32 (NOSTR-H1, NOSTR-L3)

    /// A prefix with a scalar past 0xFF made the checksum's `UInt8($0.value >> 5)` trap: the app ended on a crafted nprofile.
    func testAPrefixThatIsNotPrintableASCIIIsRefusedNotACrash() {
        XCTAssertNil(Bech32.decode("€1qqqqqqqqqqqq"))
        XCTAssertNil(Bech32.decode("n\u{2000}profile1qqqqqqqqqqqq"))
        XCTAssertNil(Bech32.decode("\u{7F}1qqqqqqqqqqqq"))
    }

    func testFoxysOwnNprofileStillReadsBack() {
        let key = [UInt8](repeating: 7, count: 32)
        guard let text = Bech32.nprofile(pubkey: key, relays: ["wss://relay.example"]) else { return XCTFail("not made") }
        let read = Bech32.nprofile(text)
        XCTAssertEqual(read?.pubkey, key)
        XCTAssertEqual(read?.relays, ["wss://relay.example"])
    }

    /// More than four bits left over, or those bits not zero: refused, as BIP-173 says (NOSTR-L3).
    func testLoosePaddingIsRefused() {
        let alphabet = Array("qpzry9x8gf2tvdw0s3jn54khce6mua7l")
        func make(_ values: [UInt8]) -> String {
            "x1" + (values + Bech32.checksum(prefix: "x", values: values)).map { String(alphabet[Int($0)]) }.joined()
        }
        XCTAssertNotNil(Bech32.decode(make([31, 28])))       // 0xFF, two zero bits of padding
        XCTAssertEqual(Bech32.decode(make([31, 28]))?.data, [0xFF])
        XCTAssertNil(Bech32.decode(make([31, 31])))          // the same, padding not zero
        XCTAssertNil(Bech32.decode(make([31, 28, 0])))       // seven bits left over
    }

    // MARK: PriceRules (NET-H3, FSU-M1, FSU-H2)

    func testAPriceMustBeFiniteAndInTheRangeThePageKeeps() {
        XCTAssertFalse(PriceRules.usable(Double("inf")!))
        XCTAssertFalse(PriceRules.usable(Double("NaN")!))
        XCTAssertFalse(PriceRules.usable(0.5))
        XCTAssertFalse(PriceRules.usable(4_999))
        XCTAssertFalse(PriceRules.usable(1_000_001))
        XCTAssertTrue(PriceRules.usable(76_900))
    }

    func testACandleWithANaNIsLeftOutSoTheChartCanBeWritten() {
        XCTAssertNil(PriceRules.candle(time: 1, close: Double("NaN")))
        XCTAssertNil(PriceRules.candle(time: Double("inf"), close: 70_000))
        XCTAssertNil(PriceRules.candle(time: 1, close: nil))
        let rows = [[1, 70_000.0], PriceRules.candle(time: 2, close: Double("NaN"))].compactMap { $0 }
        XCTAssertNoThrow(try JSONSerialization.data(withJSONObject: rows))
        XCTAssertEqual(PriceRules.candle(time: 3, close: 71_000), [3, 71_000])
    }
}
