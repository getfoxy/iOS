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

    // MARK: Flash's price (Build 34, one price at Forge)

    private func read(_ text: String) -> (usd: Double, at: Double)? {
        PriceRules.flash(try! JSONSerialization.jsonObject(with: Data(text.utf8)))
    }

    func testFlashsAnswerIsCentsASatAtItsOffset() {
        let got = read(#"{"data":{"realtimePrice":{"btcSatPrice":{"base":46670968750,"offset":12},"denominatorCurrency":"USD","timestamp":1796962646}}}"#)
        XCTAssertNotNil(got)
        XCTAssertEqual(got!.usd, 46_670.96875, accuracy: 0.0001)
        XCTAssertEqual(got!.at, 1_796_962_646)
        // the same price written at another offset
        XCTAssertEqual(read(#"{"data":{"realtimePrice":{"btcSatPrice":{"base":4667097,"offset":8},"denominatorCurrency":"USD","timestamp":1}}}"#)!.usd, 46_670.97, accuracy: 0.001)
    }

    func testAHostileFlashAnswerIsRefused() {
        func answer(_ base: String, _ offset: String, cur: String = #""USD""#, ts: String = "1796962646") -> String {
            #"{"data":{"realtimePrice":{"btcSatPrice":{"base":"# + base + #","offset":"# + offset + #"},"denominatorCurrency":"# + cur + #","timestamp":"# + ts + "}}}"
        }
        XCTAssertNil(read(answer("46670968750000", "12")), "huge: $46.7 billion a bitcoin")
        XCTAssertNil(read(answer("0", "12")), "zero")
        XCTAssertNil(read(answer("-46670968750", "12")), "negative")
        XCTAssertNil(read(answer("46670968750", "-12")), "a negative offset")
        XCTAssertNil(read(answer("46670968750", "40")), "an offset past 20")
        XCTAssertNil(read(answer("46670968750.5", "12")), "a base that is not whole")
        XCTAssertNil(read(answer(#""46670968750""#, "12")), "a base as a string")
        XCTAssertNil(read(answer("true", "12")), "a base that is true")
        XCTAssertNil(read(answer("46670968750", "true")), "an offset that is true")
        XCTAssertNil(read(answer("46670968750", "12", cur: #""EUR""#)), "another currency")
        XCTAssertNil(read(answer("46670968750", "12", ts: "0")), "no time")
        XCTAssertNil(read(answer("46670968750", "12", ts: #""soon""#)), "a time that is not a number")
        XCTAssertNil(read(#"{"errors":[{"message":"no"}],"data":{"realtimePrice":{"btcSatPrice":{"base":46670968750,"offset":12},"denominatorCurrency":"USD","timestamp":1}}}"#), "an errors answer")
        XCTAssertNil(read(#"{"data":null}"#), "no data")
        XCTAssertNil(read(#"[1,2,3]"#), "not an object")
    }
}
