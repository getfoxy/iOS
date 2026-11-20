import XCTest
#if canImport(FoxyCardTap)
@testable import FoxyCardTap
#else
@testable import Foxy
#endif

/// A test build's time for each command of a card's tap (Foxy/Flashcard/CardTimes.swift): what is kept of a command and its answer,
/// and that it is never their data. Runs in FoxyTests and in tools/nativetests, where the file is in the module FoxyCardTap.
final class CardTimesTests: XCTestCase {
    private func data(_ hex: String) -> Data {
        var out = Data()
        var at = hex.startIndex
        while at < hex.endIndex {
            let next = hex.index(at, offsetBy: 2)
            out.append(UInt8(hex[at..<next], radix: 16)!)
            at = next
        }
        return out
    }

    func testWhatIsKeptOfACommand() {
        var t = CardTimes()
        // SELECT, VERIFY_PIN sealed (its data is the PIN under the seal), a signature, a "not yet", a "keep holding", a card gone
        t.note(apdu: data("00a404000bf04341534855434152440100"), answer: data("02039000"), seconds: 0.0171)
        t.note(apdu: data("b040010052" + String(repeating: "ab", count: 82)), answer: data("9000"), seconds: 0.1329)
        t.note(apdu: data("b024000040"), answer: data(String(repeating: "cd", count: 64) + "9000"), seconds: 0.6101)
        t.note(apdu: data("b024000040"), answer: data("00059000"), seconds: 0.488)
        t.note(apdu: data("b04300004d" + String(repeating: "ef", count: 77)), answer: data("6a98"), seconds: 0.8)
        t.note(apdu: data("b022020003010203"), answer: nil, seconds: 0.05)
        XCTAssertEqual(t.list, [
            CardTimes.Entry(ins: 0xa4, p1: 0x04, sw: 0x9000, ms: 17.1, kind: .work),
            CardTimes.Entry(ins: 0x40, p1: 0x01, sw: 0x9000, ms: 132.9, kind: .work),
            CardTimes.Entry(ins: 0x24, p1: 0x00, sw: 0x9000, ms: 610.1, kind: .work),
            CardTimes.Entry(ins: 0x24, p1: 0x00, sw: 0x9000, ms: 488.0, kind: .notYet),
            CardTimes.Entry(ins: 0x43, p1: 0x00, sw: 0x6a98, ms: 800.0, kind: .hold),
            CardTimes.Entry(ins: 0x22, p1: 0x02, sw: nil, ms: 50.0, kind: .work),
        ])
        t.lookedAgain()
        let json = t.json()
        // the page's form: numbers, the status word, the time and the kind, and nothing of either side's data
        let read = try! JSONSerialization.jsonObject(with: Data(json.utf8)) as! [String: Any]
        XCTAssertEqual(read["looks"] as? Int, 1)
        let rows = read["c"] as! [[Any]]
        XCTAssertEqual(rows.count, 6)
        XCTAssertEqual(rows[1][0] as? Int, 0x40)
        XCTAssertEqual(rows[1][2] as? String, "9000")
        XCTAssertEqual(rows[3][4] as? String, "not-yet")
        XCTAssertEqual(rows[5][2] as? String, "")
        for secret in ["abab", "cdcd", "efef", "0005", "f04341"] { XCTAssertFalse(json.contains(secret), secret) }
    }

    func testAtMostSoMany() {
        var t = CardTimes()
        for _ in 0..<(CardTimes.most + 10) { t.note(apdu: data("b001040000"), answer: data("9000"), seconds: 0.01) }
        XCTAssertEqual(t.list.count, CardTimes.most)
        // a command too short to name is not kept
        var u = CardTimes()
        u.note(apdu: data("b001"), answer: data("9000"), seconds: 0.01)
        XCTAssertTrue(u.list.isEmpty)
    }
}
