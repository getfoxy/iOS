import XCTest
#if canImport(FoxyNetDiary)
@testable import FoxyNetDiary
#else
@testable import Foxy
#endif

/// Outside audit #3 (the working session, as Android's r3-lastrun): the last-run record (Library/Caches/foxy-lastrun.log)
/// promises no mint, no amount and no token, but keeps the page's tap and request-payment lines, which carry both. Outside a
/// Debug build those lines are kept with every figure that is not a time, a size, a signal, a share or a code turned to `#`,
/// and every address and host to `<host>` (`LogRedaction.forLastRun`). Lines as the page and the tap link write them.
final class LastRunNoMoneyTests: XCTestCase {
    typealias L = LogRedaction

    func testTheTapAndPaymentLinesLoseTheirAmountsAndMints() {
        let cases: [(String, String)] = [
            ("[foxy] tap: they offer 21009 sats", "[foxy] tap: they offer # sats"),
            ("[foxy] tap: asked first about 1,250 sats — at https://mint.minibits.cash/Bitcoin", "[foxy] tap: asked first about # sats — at <host>"),
            ("[foxy] a payment for a request was claimed late: 5000 sats from mint.example.com:3338", "[foxy] a payment for a request was claimed late: # sats from <host>"),
            ("[foxy] pay steps: crossing to kashu.me: melt quote 2100 sat, fee 3", "[foxy] pay steps: crossing to <host>: melt quote # sat, fee #"),
            ("[foxy] a request was paid 7,500", "[foxy] a request was paid #"),
            ("[foxy] pay steps: the way to their phone is open, 812 ms after it began", "[foxy] pay steps: the way to their phone is open, 812 ms after it began"),
            ("[tap] payer: something at -61 dBm, 3 s", "[tap] payer: something at -61 dBm, 3 s"),
            ("[foxy] pay steps: their website answered 402", "[foxy] pay steps: their website answered 402"),
            ("[foxy] tap: the mint said error 11001 after 4 s", "[foxy] tap: the mint said error 11001 after 4 s"),
            ("[foxy] tap: error 21009 sats", "[foxy] tap: error # sats"),
            ("[foxy] tap: waited 12 seconds for 500 sats", "[foxy] tap: waited 12 seconds for # sats"),
            ("[foxy] tap: from localhost:3338 and [2001:db8::1]:443", "[foxy] tap: from <host> and <host>"),
            ("[foxy] tap: ２１００ sats", "[foxy] tap: # sats"),
        ]
        for (line, kept) in cases { XCTAssertEqual(L.forLastRun(line), kept, line) }
        // a line of another kind, as it is
        let tor = "[foxy] tor: 100% in 4210 ms; 3 circuits"
        XCTAssertEqual(L.forLastRun(tor), tor)
    }

    /// Read back, a record an earlier build saved is cleaned the same way, and a line no longer kept is dropped.
    func testAnOldRecordIsCleanedAtReadBack() {
        XCTAssertEqual(L.lastRunRow("[foxy] tap: they offer 21009 sats", kept: true), "[foxy] tap: they offer # sats")
        XCTAssertNil(L.lastRunRow("[foxy] mint 21009 sats at https://mint.example.com", kept: false))
    }

    /// Fast enough for a log line: measured over a whole kept record.
    func testItCostsLittle() {
        let lines = (0..<3000).map { "[foxy] tap: they offer \($0 * 7) sats at https://mint.example.com/x, \($0) ms" }
        let t0 = Date()
        for l in lines { _ = L.forLastRun(l) }
        let ms = Date().timeIntervalSince(t0) * 1000
        print("[test] forLastRun: 3,000 lines in \(Int(ms)) ms")
        XCTAssertLessThan(ms, 1500)
    }

    /// The field log keeps the cleaned line, outside a Debug build, and cleans an old record as it reads it back, off the
    /// launch's main thread (read as source: FieldLog needs UIKit).
    func testTheFieldLogKeepsAndReadsBackTheCleanedLines() throws {
        let f = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Debug/FieldLog.swift"), encoding: .utf8)
        XCTAssertTrue(f.contains("keep.append(lastRunWhole ? one : Line(at: one.at, text: LogRedaction.forLastRun(one.text), bad: one.bad))"))
        XCTAssertTrue(f.contains("guard let clean = LogRedaction.lastRunRow(String(parts[1]), kept: kept(String(parts[1])), debug: lastRunWhole) else { return nil }"))
        XCTAssertTrue(f.contains("static func takeLastRun() {\n        queue.async { readLastRun() }"))
    }
}
