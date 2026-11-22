import XCTest
#if canImport(FoxyCardTap)
@testable import FoxyCardTap
#else
@testable import Foxy
#endif

/// A test build's line for each card sheet (Foxy/Flashcard/SheetClock.swift): what it says, and that it is taken once whichever
/// way the sheet ends. Runs in FoxyTests and in tools/nativetests, where the file is in the module FoxyCardTap.
final class SheetClockTests: XCTestCase {
    private let ms: UInt64 = 1_000_000

    // a sheet the page closed with the tick, iOS saying it had gone 1.2 s later
    private func closedByThePage() -> SheetClock {
        var c = SheetClock()
        c.open(at: 1_000 * ms)
        c.becameShown(at: 1_412 * ms)
        c.cardFelt(at: 3_242 * ms)
        c.answered(at: 4_000 * ms)
        c.answered(at: 5_192 * ms)
        c.closing("ok", at: 5_346 * ms)
        return c
    }

    func testTheLineOfASheetThePageClosed() {
        var c = closedByThePage()
        let line = c.take(gone: 6_566 * ms)
        XCTAssertEqual(line, "[foxy] card sheet: shown 412 ms; card after 1830 ms; held 2104 ms (to its last answer 1950, then 154 to the tick); "
            + "gone 1220 ms after the tick; 2 commands; looked again 0; ended ok")
    }

    func testTakenOnce() {
        var c = closedByThePage()
        XCTAssertNotNil(c.take(gone: 6_566 * ms))
        // the delegate, the fallback and the link let go after it: nothing more
        XCTAssertNil(c.take(gone: 7_000 * ms))
        XCTAssertNil(c.take(why: "link let go", seen: false))
        XCTAssertEqual(c.opened, 0)
    }

    func testNoSheetNoLine() {
        var c = SheetClock()
        XCTAssertNil(c.take())
    }

    func testGoneNotSeen() {
        // the page closed it and iOS never said it had gone: no "gone" figure, and the tick is still the end
        var c = closedByThePage()
        let line = c.take(gone: 11_346 * ms, seen: false) ?? ""
        XCTAssertTrue(line.contains("held 2104 ms"), line)
        XCTAssertTrue(line.contains("; gone not seen;"), line)
        XCTAssertFalse(line.contains("after the tick;"), line)
        XCTAssertTrue(line.hasSuffix("ended ok"), line)
    }

    func testEndedByThePerson() {
        // cancelled on the sheet: nothing was told to close it, so iOS's reason is the end
        var c = SheetClock()
        c.open(at: 1_000 * ms)
        c.becameShown(at: 1_300 * ms)
        let line = c.take(gone: 4_000 * ms, why: "Session invalidated by user") ?? ""
        XCTAssertEqual(line, "[foxy] card sheet: shown 300 ms; no card; 0 commands; looked again 0; ended Session invalidated by user")
    }

    func testClosingIsTheFirstWord() {
        // put away first, then the page's own end: the first is the one said
        var c = SheetClock()
        c.open(at: 1_000 * ms)
        c.closing("put away", at: 2_000 * ms)
        c.closing("ok", at: 3_000 * ms)
        XCTAssertTrue((c.take(gone: 3_500 * ms) ?? "").hasSuffix("ended put away"))
    }

    func testANewSheetStartsEmpty() {
        var c = closedByThePage()
        c.open(at: 9_000 * ms)
        XCTAssertEqual(c.commands, 0)
        XCTAssertEqual(c.told, 0)
        XCTAssertEqual(c.opened, 9_000 * ms)
    }
}
