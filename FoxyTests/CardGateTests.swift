import XCTest
@testable import Foxy

/// What the phone will carry to a card for the page, and what it will not
/// (Foxy/Flashcard/CardGate.swift).
final class CardGateTests: XCTestCase {
    private func bytes(_ hex: String) -> Data { CardGate.bytes(hex: hex)! }
    private let select = "00a404000bf04341534855434152440100"

    func testHexIsWholeBytesAndNothingElse() {
        XCTAssertEqual(CardGate.bytes(hex: "00A4b0ff"), Data([0x00, 0xA4, 0xB0, 0xFF]))
        XCTAssertEqual(CardGate.hex(Data([0x00, 0xA4, 0xB0, 0xFF])), "00a4b0ff")
        for bad in ["", "0", "0g", "00 a4", "0x00", "00\n", String(repeating: "00", count: CardGate.longest + 1)] {
            XCTAssertNil(CardGate.bytes(hex: bad), "\(bad.prefix(12)) is not hex for a command")
        }
        XCTAssertNotNil(CardGate.bytes(hex: String(repeating: "00", count: CardGate.longest)))
    }

    func testTheAppletIsChosenByItsWholeNameOnly() {
        XCTAssertEqual(CardGate.read(bytes(select)), .select)
        XCTAssertEqual(CardGate.read(bytes("00a404000bf043415348554341524401")), .select, "with no length expected back")
        // its package's ten bytes, a longer name, the card's opener, its tag, another kind of SELECT, the name a card had before
        // (F0 "FOXYCARD" 01), a payment card's directory
        for other in ["00a404000af043415348554341524400",
                      "00a404000af0434153485543415244",
                      "00a404000cf04341534855434152440100",
                      "00a404000bf04341534855434152444d",
                      "00a404000bf043415348554341524454",
                      "00a404000bf043415348554341524402",
                      "00a400000bf043415348554341524401",
                      "00a404020bf043415348554341524401",
                      "00a404000af0464f58594341524401",
                      "00a404000e325041592e5359532e444446303100",
                      "00a4040007d276000085010100",
                      "00a40400"] {
            XCTAssertNil(CardGate.read(bytes(other)), "\(other) chooses something else")
        }
    }

    func testOnlyTheInstructionsThePageUsesAreCarried() {
        // every command a phone sends a card of 2.3: class B0, and one of these thirty-six; and the printed-QR claim's six of 3.3 (1F, 28 to 2C)
        let carried = ["01", "10", "11", "13", "14", "15", "16", "17", "18", "19", "1a", "1c", "1d", "1e", "22", "23", "24", "25", "26", "27",
                       "30", "31", "32", "33", "34", "36", "37", "38", "40", "41", "42", "43", "44", "45", "51", "53",
                       "1f", "28", "29", "2a", "2b", "2c"]
        XCTAssertEqual(carried.count, 42)
        XCTAssertEqual(CardGate.instructions, Set(carried.map { UInt8($0, radix: 16)! }), "exactly these, and the table says so")
        for ins in carried {
            XCTAssertNotNil(CardGate.read(bytes("b0" + ins + "0000")), "instruction \(ins)")
        }
        XCTAssertEqual(CardGate.read(bytes("b040000004" + "31323334")), .applet(0x40), "a PIN to check")
        XCTAssertNil(CardGate.read(bytes("b020050040")), "a signature for one piece is no command of 2.3's")
        // the keys of one date (its four bytes, and 98 back), and a payment begun with the keys-per-load word and its 69-byte answer
        XCTAssertEqual(CardGate.read(bytes("b01d0000" + "04" + "6b1e2f00" + "62")), .applet(0x1D), "the card's keys for a date")
        XCTAssertEqual(CardGate.read(bytes("b0220200" + "02" + "0005" + "45")), .applet(0x22), "a payment begun, keys per load said")
        XCTAssertNil(CardGate.read(bytes("b01b000000")), "the record a reader keeps to settle a payment is not carried")
        // one signature for a payment: the places, the outputs (37 bytes each), the signature, and the last one again
        XCTAssertEqual(CardGate.read(bytes("b0220000" + "03" + "000507" + "04")), .applet(0x22), "the places a payment is made of")
        XCTAssertEqual(CardGate.read(bytes("b0230000" + "25" + String(repeating: "ab", count: 37))), .applet(0x23), "one output of its swap")
        XCTAssertEqual(CardGate.read(bytes("b0230000" + "de" + String(repeating: "ab", count: 222))), .applet(0x23), "six of them")
        XCTAssertEqual(CardGate.read(bytes("b024000040")), .applet(0x24), "sign for the payment")
        XCTAssertEqual(CardGate.read(bytes("b025000040")), .applet(0x25), "the last signature again")
        // the change the card makes for itself: one output of it (the amount and the mint's key for it), and the openings to finish its pieces with
        XCTAssertEqual(CardGate.read(bytes("b0260000" + "25" + "00000040" + "02" + String(repeating: "ab", count: 32) + "21")), .applet(0x26), "one output of the card's own change")
        // an opening made into its piece: C_ (65), the mint's key (65), e and s, and the 83 bytes of the piece back
        XCTAssertEqual(CardGate.read(bytes("b0270300" + "c2" + String(repeating: "ab", count: 194) + "53")), .applet(0x27), "an opening of the change put on the card")
        // a keyset's keys taught (begin, six keys, finish), and an opening's key shown with its path
        XCTAssertEqual(CardGate.read(bytes("b0380000" + "08" + "00ad268c4d1f5826")), .applet(0x38), "a keyset begun")
        XCTAssertEqual(CardGate.read(bytes("b0380100" + "f6" + String(repeating: "ab", count: 246))), .applet(0x38), "six keys of it")
        XCTAssertEqual(CardGate.read(bytes("b038020000")), .applet(0x38), "the keyset finished, its ID back")
        XCTAssertEqual(CardGate.read(bytes("b0380300" + "c3" + "000506" + String(repeating: "ab", count: 192))), .applet(0x38), "an opening's key shown")
        // the certificate read: its length first, then a page of it
        XCTAssertEqual(CardGate.read(bytes("b01cff0000")), .applet(0x1C), "the certificate's length")
        XCTAssertEqual(CardGate.read(bytes("b01c000000")), .applet(0x1C), "its first page")
        // the clock let roll again: the owner's proof and a block header, or (no owner) the header alone
        XCTAssertEqual(CardGate.read(bytes("b0530100" + "50" + String(repeating: "ab", count: 80) + "04")), .applet(0x53), "a newer header, under the PIN")
        XCTAssertEqual(CardGate.read(bytes("b019000000")), .applet(0x19), "the openings of that change, the first page")
        XCTAssertEqual(CardGate.read(bytes("b019020000")), .applet(0x19), "and the last")
        XCTAssertEqual(CardGate.read(bytes("b018000000")), .applet(0x18), "the card's own log")
        // software 1.20: the mint's proof kept with a piece, for one place or two (no data), and a piece written with its proof (30 with P1 = 1: 81 bytes and 96)
        XCTAssertEqual(CardGate.read(bytes("b01a00ff00")), .applet(0x1A), "the proof of place 0 and no second place")
        XCTAssertEqual(CardGate.read(bytes("b01a020700")), .applet(0x1A), "the proofs of places 2 and 7")
        XCTAssertEqual(CardGate.read(bytes("b0300100" + "b1" + String(repeating: "ab", count: 177) + "02")), .applet(0x30), "one piece with the mint's proof for it, 177 bytes, and its place and whether the proof was kept expected back")
        XCTAssertNil(CardGate.read(bytes("b0300100" + "b1" + String(repeating: "ab", count: 176))), "a length that says 177 and carries 176")
        XCTAssertNil(CardGate.read(bytes("b035000006" + "01020304" + "00" + "00")), "a time under a signature (0x35, gone) is not carried")
        // a card of software 1.15 and on: a block header (80 bytes, and the clock expected back), and the phone's own time as a note (4 bytes, nothing back)
        XCTAssertEqual(CardGate.read(bytes("b0360000" + "50" + String(repeating: "ab", count: 80) + "04")), .applet(0x36), "a block header")
        XCTAssertEqual(CardGate.read(bytes("b0370000" + "04" + "6ac9dc75")), .applet(0x37), "the phone's own time, as a note")
        XCTAssertEqual(CardGate.read(bytes("b0450000" + "03" + "300100")), .applet(0x45), "the owner's grant to load")
        XCTAssertEqual(CardGate.read(bytes("b05100ad" + "03" + "300100")), .applet(0x51), "a reset (software 1.17), under the owner's proof")
        XCTAssertEqual(CardGate.read(bytes("b0430000" + "03" + "040102")), .applet(0x43), "an owner key")
        XCTAssertEqual(CardGate.read(bytes("b034000005" + "0102030405")), .applet(0x34), "the limit, with the owner's proof")
        XCTAssertEqual(CardGate.read(bytes("b017000000")), .applet(0x17), "which pieces it holds, from place 0")
        XCTAssertEqual(CardGate.read(bytes("b017400000")), .applet(0x17), "the next page of them")
        XCTAssertTrue(CardGate.allows(bytes("b017000000"), selected: true))
        XCTAssertFalse(CardGate.allows(bytes("b017000000"), selected: false), "not before the applet is chosen")
        // 50 (lock the card for good), 52 (its tag), 54 (seal its certificate), 12 (its count of proofs) and 1B (a reader's
        // record to settle a payment) are not sent by the page, so they are refused; and the others are ones no card of 2.3 has
        // (20, 21, 35) and nothing at all. (33, the holder's limits under the PIN on a card with no owner, is sent: the set-up's numbers.)
        for ins in ["50", "52", "54", "12", "1b", "20", "21", "35", "00", "ff", "a4"] {
            XCTAssertNil(CardGate.read(bytes("b0" + ins + "0000")), "instruction \(ins) is not one the page sends")
        }
        XCTAssertEqual(CardGate.read(bytes("b033000008" + "0000012c00000032")), .applet(0x33), "the PIN form of the limits, with its eight bytes")
        XCTAssertNil(CardGate.read(bytes("b050" + "00de" + "00")), "locking a card for good")
        // another class with one of our instructions
        for cla in ["00", "80", "84", "b1"] {
            XCTAssertNil(CardGate.read(bytes(cla + "400000043132333a")), "class \(cla)")
            XCTAssertNil(CardGate.read(bytes(cla + "35000001" + "00")), "class \(cla), the time")
        }
    }

    func testACommandMustBeWellFormed() {
        XCTAssertNil(CardGate.read(bytes("b040")), "shorter than a header")
        XCTAssertNil(CardGate.read(bytes("b04000000531323334")), "says five bytes and carries four")
        XCTAssertNil(CardGate.read(bytes("b040000003313233343536")), "says three bytes and carries six")
        XCTAssertNil(CardGate.read(bytes("b0400000000000")), "a length of none with bytes after it")
        XCTAssertNotNil(CardGate.read(bytes("b0400000" + "ff" + String(repeating: "00", count: 255) + "00")), "the longest there is")
    }

    func testNothingIsSaidToACardBeforeTheAppletAnswers() {
        let verify = bytes("b04000000431323334")
        XCTAssertFalse(CardGate.allows(verify, selected: false), "a PIN is not sent to a card that has not been chosen")
        // the clock's note and the owner's grant are the applet's too: carried only once it has answered that it was chosen
        // (a time under a signature, 0x35, is not among them: nothing in the page or the phone sends it, the gate carries
        // no such instruction, and a card of 1.15 and on answers it 6D00, so it is refused below instead)
        for command in [bytes("b0360000" + "50" + String(repeating: "ab", count: 80) + "04"),
                        bytes("b0370000" + "04" + "6ac9dc75"), bytes("b0450000" + "03" + "300100"), bytes("b044000010"), bytes("b0420000" + "02" + "0102")] {
            XCTAssertFalse(CardGate.allows(command, selected: false), "\(CardGate.hex(command)) before the applet is chosen")
            XCTAssertTrue(CardGate.allows(command, selected: true), "\(CardGate.hex(command)) after")
        }
        XCTAssertFalse(CardGate.allows(bytes("b035000006" + "01020304" + "0000"), selected: true), "a time under a signature (0x35) is refused even then")
        XCTAssertFalse(CardGate.allows(bytes("b0500000de"), selected: true), "locking is refused even then")
        XCTAssertTrue(CardGate.allows(bytes(select), selected: false))
        XCTAssertTrue(CardGate.allows(verify, selected: true))
        XCTAssertTrue(CardGate.allows(bytes(select), selected: true), "choosing again is how a session starts over")
        XCTAssertFalse(CardGate.allows(bytes("00b2010c00"), selected: true), "reading a payment card's record, even after ours was chosen")
        // chosen: a card of 02 03 or later, whatever the minor, or of 03 and any minor (3.0); not one of 02 00 to 02 02, the card's
        // opener, nor anything else
        for answer in ["02039000", "02049000", "02df9000", "02e09000", "02ff9000", "03009000", "03039000", "03ff9000"] {
            XCTAssertTrue(CardGate.chosen(bytes(answer)), "\(answer) is a card this phone speaks to")
        }
        for answer in ["02009000", "02019000", "02029000", "9000", "01199000", "04009000", "00039000", "0203", "020390", "0203009000",
                       "02036a82", "6a82", "6d00", "0203900000"] {
            XCTAssertFalse(CardGate.chosen(bytes(answer)), "\(answer) is not")
        }
        XCTAssertTrue(CardGate.succeeded(bytes("01009000")))
        XCTAssertTrue(CardGate.succeeded(bytes("9000")))
        XCTAssertFalse(CardGate.succeeded(bytes("6a82")))
        XCTAssertFalse(CardGate.succeeded(bytes("90")))
        XCTAssertFalse(CardGate.succeeded(Data()))
    }

    func testALineForTheSheetIsOneShortLine() {
        XCTAssertEqual(CardGate.line("Keep the card there"), "Keep the card there")
        XCTAssertEqual(CardGate.line("one\ntwo\u{0007}\tthree\u{2028}four"), "onetwothreefour")
        XCTAssertEqual(CardGate.line(String(repeating: "a", count: 500)).count, 120)
        XCTAssertEqual(CardGate.line(nil), "")
    }

    /// The script that tells the page how a session is going.
    func testProgressIsAScriptForTheFourStages() {
        let head = "window.FoxyWallet && window.FoxyWallet._card && window.FoxyWallet._card("
        XCTAssertEqual(CardGate.progressScript(stage: "connected", text: "Scanning. Hold still."),
                       head + "{\"stage\":\"connected\",\"text\":\"Scanning. Hold still.\"})")
        XCTAssertEqual(CardGate.progressScript(stage: "connected", text: CardGate.scanning),
                       head + "{\"stage\":\"connected\",\"text\":\"Reading the card\"})")
        XCTAssertEqual(CardGate.progressScript(stage: "say", text: "Keep the card there"),
                       head + "{\"stage\":\"say\",\"text\":\"Keep the card there\"})")
        XCTAssertEqual(CardGate.progressScript(stage: "end", text: "Done"),
                       head + "{\"stage\":\"end\",\"text\":\"Done\"})")
        XCTAssertEqual(CardGate.progressScript(stage: "lost", text: CardLinkError.lost.words),
                       head + "{\"stage\":\"lost\",\"text\":\"the tag was lost\"})")
        XCTAssertEqual(CardGate.progressScript(stage: "end", text: ""),
                       head + "{\"stage\":\"end\",\"text\":\"\"})", "an end with no words is still an end")
        for stage in ["", "Say", "SAY", "say ", "connect", "done", "say\",\"x\":\"", "end\n", "tap"] {
            XCTAssertNil(CardGate.progressScript(stage: stage, text: "x"), "\(stage.debugDescription) is not a stage")
        }
    }

    /// Words from the page, or from a card's error, cannot get out of the string they are put in.
    func testProgressWordsStayInsideTheirString() throws {
        let head = "window.FoxyWallet && window.FoxyWallet._card && window.FoxyWallet._card("
        let hostile = [
            "He said \"stop\" and left",
            "back\\slash \\\" and \\\\",
            "two\nlines\r\nand\ttabs",
            "</script><script>alert(1)</script>",
            "\"});window.evil=1;({\"",
            "bell\u{0007} nul\u{0000} esc\u{001B} del\u{007F} ls\u{2028} ps\u{2029}",
            "emoji \u{1F98A} and e\u{0301}",
            String(repeating: "x", count: 500),
        ]
        for text in hostile {
            let script = try XCTUnwrap(CardGate.progressScript(stage: "say", text: text), text)
            XCTAssertTrue(script.hasPrefix(head), "starts with the call")
            XCTAssertTrue(script.hasSuffix("})"), "ends with the call")
            XCTAssertFalse(script.contains("\n") || script.contains("\r") || script.contains("\u{2028}") || script.contains("\u{2029}"), "one line")
            XCTAssertFalse(script.lowercased().contains("</script"), "no closing tag, whatever the text")
            XCTAssertTrue(script.unicodeScalars.allSatisfy { $0.value >= 0x20 && $0.value != 0x7F }, "no raw control character")
            // the part inside the call reads back as exactly an object with two keys, and the text is the line it was cut to
            let json = String(script.dropFirst(head.count).dropLast())
            let object = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any], "valid JSON: \(json.prefix(80))")
            XCTAssertEqual(Set(object.keys), ["stage", "text"])
            XCTAssertEqual(object["stage"] as? String, "say")
            XCTAssertEqual(object["text"] as? String, CardGate.line(text))
        }
        // the cut-down line itself, for the cases that matter
        let quoted = try XCTUnwrap(CardGate.progressScript(stage: "say", text: "a \"b\" \\ c\nd </script>"))
        let json = String(quoted.dropFirst(head.count).dropLast())
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: String])
        XCTAssertEqual(object["text"], "a \"b\" \\ cd </script>")
    }

    func testWhyASessionEndedIsSaidInThePagesWords() {
        // build/wallet/21a-flashcard.js tells these apart by their words
        XCTAssertTrue(CardLinkError.unavailable.words.contains("not available"))
        XCTAssertTrue(CardLinkError.timedOut.words.contains("timed out"))
        XCTAssertFalse(CardLinkError.cancelled.words.contains("timed out"))
        XCTAssertFalse(CardLinkError.cancelled.words.contains("not available"))
    }

    /// The applet's name is written in four places: here, in the two plists
    /// iOS reads to decide which cards the app is handed, and in the page,
    /// which builds the command that chooses it. They must be one name.
    func testTheAppletHasOneNameEverywhere() throws {
        let name = CardGate.hex(CardGate.applet)
        XCTAssertEqual(name, "f043415348554341524401")
        let root = repoRoot()
        for file in ["tools/app.plist", "tools/debug-url-scheme.plist"] {
            let data = try Data(contentsOf: root.appendingPathComponent(file))
            let plist = try XCTUnwrap(PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any])
            let names = try XCTUnwrap(plist["com.apple.developer.nfc.readersession.iso7816.select-identifiers"] as? [String])
            XCTAssertEqual(names.map { $0.lowercased() }, [name], file)
        }
        let page = try String(contentsOf: root.appendingPathComponent("build/wallet/08a-flashcard.js"), encoding: .utf8)
        XCTAssertTrue(page.contains("var CARD_AID = '\(name)';"), "the page chooses the applet by the same name")
    }

    /// A batch is the applet's own commands and nothing else: none before the applet is chosen, never the choosing, none
    /// that is not well formed, and no more than `batchMost`; any one wrong refuses the whole of it.
    func testABatchIsTheAppletsOwnCommands() throws {
        let load = "b0" + "30" + "0101" + "b2" + String(repeating: "ab", count: 178) + "02"
        XCTAssertNotNil(CardGate.bytes(hex: load))
        XCTAssertEqual(CardGate.batch([load, load], selected: true)?.count, 2)
        XCTAssertNil(CardGate.batch([load], selected: false), "not before the applet is chosen")
        XCTAssertNil(CardGate.batch([], selected: true), "an empty batch is none")
        let select = "00a40400" + "0b" + "f043415348554341524401" + "00"
        XCTAssertNil(CardGate.batch([load, select], selected: true), "the choosing is said alone")
        // a keyset's keys, six to a command (KEYSET_KEYS with P1 = 1), go many at a time too, beside a load or alone; its beginning
        // and its end do not (an opening's key shown, P1 = 3, goes with the 27 that follows it since build 4, CardLinkRulesTests)
        let keys = "b0380100" + "f6" + String(repeating: "ab", count: 246)
        XCTAssertEqual(CardGate.batch([keys, keys, keys], selected: true)?.count, 3)
        XCTAssertEqual(CardGate.batch([load, keys], selected: true)?.count, 2)
        XCTAssertNil(CardGate.batch([keys], selected: false), "not before the applet is chosen")
        for other in ["b0380000" + "08" + "00ad268c4d1f5826", "b038020000",
                      "b0380400" + "f6" + String(repeating: "ab", count: 246)] {
            XCTAssertNil(CardGate.batch([keys, other], selected: true), "\(other.prefix(8)) is said alone")
        }
        XCTAssertNil(CardGate.batch([load, "b030"], selected: true), "one that is not well formed refuses the batch")
        let verify = "b0400000" + "04" + "31323334"
        XCTAssertNotNil(CardGate.bytes(hex: verify))
        XCTAssertNil(CardGate.batch([load, verify], selected: true), "a load and nothing else: not a PIN, nor any other command")
        XCTAssertNil(CardGate.batch(Array(repeating: load, count: CardGate.batchMost + 1), selected: true))
        XCTAssertEqual(CardGate.batch(Array(repeating: load, count: CardGate.batchMost), selected: true)?.count, CardGate.batchMost)
        XCTAssertEqual(CardGate.batchAnswer([Data([0x01, 0x90, 0x00]), Data([0x6a, 0x80])], lost: false), "019000,6a80")
        XCTAssertEqual(CardGate.batchAnswer([Data([0x90, 0x00])], lost: true), "9000,lost")
    }

    /// `-FoxyFirstDepth N` is taken from 1 to 8 and nothing else (0 is the argument not given).
    func testTheFirstDepthArgument() {
        XCTAssertEqual(CardGate.firstDepth(1), 1)
        XCTAssertEqual(CardGate.firstDepth(4), 4)
        XCTAssertEqual(CardGate.firstDepth(8), 8)
        XCTAssertNil(CardGate.firstDepth(0))
        XCTAssertNil(CardGate.firstDepth(9))
        XCTAssertNil(CardGate.firstDepth(-4))
    }

    /// The four actions refuse, with nothing open, what they must.
    func testTheActionsAreInTheTable() {
        for action in ["cardBegin", "cardSend", "cardSendMany", "cardSay", "cardEnd"] {
            guard case .run = FoxyBridge.dispatch(["action": action, "id": "1"]) else {
                XCTFail("\(action) is not served")
                continue
            }
        }
    }
}

/// How the card sheet ends (`CardGate.endMarks`): the tick only for a tap that finished what it was for.
final class CardEndMarkTests: XCTestCase {
    func testOnlyAFinishedTapEndsWithTheTick() {
        XCTAssertEqual(CardGate.endMark("done"), .check)
        XCTAssertEqual(CardGate.endMark("released"), .check)
        let needsMore = ["pin-needed", "limit-reached", "wrong-pin", "tap-again", "tap-limit", "keep-holding", "partial", "gone",
                         "interrupted", "cancelled", "waiting", "no-route", "payment-failed", "other-mint", "not-enough", "error"]
        for outcome in needsMore { XCTAssertEqual(CardGate.endMark(outcome), .bang, "\(outcome) is not a success") }
        let checks = CardGate.endMarks.filter { $0.value == .check }.map { $0.key }.sorted()
        XCTAssertEqual(checks, ["done", "released"], "nothing else ends with the tick")
    }

    func testAnOutcomeNobodyKnowsIsNeverATick() {
        XCTAssertEqual(CardGate.endMark("a-new-way-to-end"), .bang)
        XCTAssertEqual(CardGate.endMark("a-new-way-to-end", failed: false), .bang)
    }

    func testWithNoOutcomeNamedAnErrorIsTheBangAndNothingElseIsTheTick() {
        XCTAssertEqual(CardGate.endMark(nil, failed: true), .bang)
        XCTAssertEqual(CardGate.endMark("", failed: true), .bang)
        XCTAssertEqual(CardGate.endMark(nil), .check)
    }
}
