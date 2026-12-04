import XCTest
#if canImport(FoxyCardTap)
@testable import FoxyCardTap
#else
@testable import Foxy
#endif

/// Which card software the phone chooses to talk to (Foxy/Flashcard/CardGate.swift, `chosen`), and that a card of 3.0 is
/// carried the same instructions as one of 2.3 and nothing more. Runs in FoxyTests and in tools/nativetests, where the
/// file is in the module FoxyCardTap.
final class CardGateVersionTests: XCTestCase {
    private func bytes(_ hex: String) -> Data { CardGate.bytes(hex: hex)! }

    func testA23AndA30CardAreChosenAndNothingElse() {
        // 2.3 and later minors of major 02; every minor of major 03 (the card program's D205)
        for answer in ["02039000", "02049000", "02ff9000", "03009000", "03019000", "03ff9000"] {
            XCTAssertTrue(CardGate.chosen(bytes(answer)), "\(answer) is a card this phone speaks to")
        }
        // the cards before 2.3, any other major, the opener (9000 with no version), refusals, and anything not four bytes
        for answer in ["02009000", "02029000", "01179000", "04009000", "ff009000", "00009000", "9000", "0300", "03006a82",
                       "030090", "0300900000", "6a82", "6d00"] {
            XCTAssertFalse(CardGate.chosen(bytes(answer)), "\(answer) is not")
        }
    }

    func testTheOpenerOfA30CardIsNeverChosen() {
        // a part of the package's name reaches the card's opener, which answers 9000 with no version: the gate carries
        // neither that SELECT nor anything after it
        XCTAssertNil(CardGate.read(bytes("00a4040005f043415348")), "a part of the name is no choosing this phone sends")
        XCTAssertNil(CardGate.read(bytes("00a404000bf04341534855434152444d00")), "nor the opener's own name")
        XCTAssertFalse(CardGate.chosen(bytes("9000")))
        XCTAssertFalse(CardGate.allows(bytes("b001040000"), selected: CardGate.chosen(bytes("9000"))))
    }

    func testA30CardIsCarriedTheSameInstructionsAsA23Card() {
        let chosen30 = CardGate.chosen(bytes("03009000")), chosen23 = CardGate.chosen(bytes("02039000"))
        XCTAssertTrue(chosen30 && chosen23)
        for ins in 0...255 {
            let apdu = Data([0xB0, UInt8(ins), 0x00, 0x00])
            XCTAssertEqual(CardGate.allows(apdu, selected: chosen30), CardGate.allows(apdu, selected: chosen23),
                           String(format: "instruction %02x", ins))
            XCTAssertEqual(CardGate.allows(apdu, selected: chosen30), CardGate.instructions.contains(UInt8(ins)))
        }
        // 3.0 has no command the page sends that 2.3 lacks: REFRESH stays 53, LOAD_CHANGE 27, KEYSET_KEYS 38; the
        // settlement record (1B), locking (50), the tag's switch (52) and the certificate's seal (54) stay out
        for ins: UInt8 in [0x1B, 0x50, 0x52, 0x54, 0x20, 0x12] {
            XCTAssertFalse(CardGate.instructions.contains(ins), String(format: "%02x stays out", ins))
        }
        // (and 3.3's printed-QR claim, 1F and 28 to 2C, carried to every card chosen: the page sends them to a 3.3 card alone)
        XCTAssertEqual(CardGate.instructions.count, 42)
    }
}
