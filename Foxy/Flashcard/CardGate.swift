import Foundation

/// What the page may say to a card, decided before a byte is sent.
///
/// The page builds the commands (build/wallet/08a-flashcard.js) and the phone
/// carries them. A phone that carried anything it was handed would let a page
/// that had been got at talk to whatever was held to it: a bank card, a
/// passport, a door key. So the phone reads each command first, and carries
/// two kinds only: the one that chooses this app's own applet, by its full
/// name, and the applet's own instructions, and those not until the applet
/// has answered that it was chosen. iOS narrows it too, to cards that answer
/// to the name in the app's Info.plist, and this does not lean on that.
///
/// Nothing here touches NFC, so FoxyTests can hold it to its rules.
enum CardGate {
    /// The applet on a Cashu Card (applet/build.xml in
    /// https://github.com/cashucard/cashucard): F0, "CASHUCARD" and 01. Its
    /// package's ten bytes also begin the names of the card's opener and its
    /// tag, so it is chosen by this whole name and by nothing shorter.
    static let applet = Data([0xF0, 0x43, 0x41, 0x53, 0x48, 0x55, 0x43, 0x41, 0x52, 0x44, 0x01])

    /// The least minor a card of major 02 may say on being chosen: 02 03, the
    /// first that finishes its own change. A later minor adds to the commands
    /// and takes none away, so any is read.
    static let leastMinor: UInt8 = 0x03

    /// Software 3.0 (the card program's D205): major 03, and a reader takes
    /// every minor of it. Its instructions are 2.3's: no command is added that
    /// this app sends, and none is taken away.
    static let majorThree: UInt8 = 0x03

    /// The applet's class byte.
    static let appletClass: UInt8 = 0xB0

    /// The instructions a phone uses with a card of 2.3 or 3.0 (the same
    /// thirty-six: 3.0 changed answers, not instructions), and no others the
    /// applet has. tests/flashcard-model.js holds this list to the
    /// page's own (`CARD_INS`, build/wallet/08a-flashcard.js), both ways: an
    /// instruction the page sends and the phone does not carry is a card that
    /// cannot be used.
    ///
    /// Those the applet has and the page does not send stay out, so the phone
    /// will not carry them for a page that had been got at: the count of
    /// proofs (12), the record a reader keeps to settle a payment for the card
    /// (1B), locking a card for good (50), switching its tag (52) and sealing
    /// its certificate (54). 20, a signature for one piece, is no command of
    /// 2.3's. The keys of one date's pieces (1D) are asked under the PIN or the
    /// owner's grant; the inbox (1E) is carried for the pickup of money sent
    /// to a card, which the card answers under the same say.
    static let instructions: Set<UInt8> = [
        0x01, 0x10, 0x11, 0x13, 0x14, 0x15, 0x16, 0x17,   // what it is, its key, what it holds, proof it is the card, its record, which pieces it holds
        0x18,                                       // the card's own log (it gives it to its owner, or under its PIN)
        0x19,                                       // the openings of the change the card made for itself, to finish its pieces
        0x1A,                                       // the mint's proof the card keeps with an unspent piece, for a phone to check; and 30 with P1 = 1 writes a piece with it
        0x1C,                                       // the card's certificate, read: who made it
        0x1D,                                       // the card's keys for one date, which a load's pieces are locked to (under the PIN or the owner's grant)
        0x1E,                                       // the card's inbox: money sent to the card, picked up
        0x22, 0x23, 0x24, 0x25,                     // one signature for a payment: its pieces, its outputs, the signature, and the last one again
        0x26,                                       // one output of a payment's change, which the card makes for itself
        0x27,                                       // one opening of that change made into its piece on the card, under the mint's answer for it
        0x30, 0x31, 0x32,                           // write a piece, free used places, its record
        0x33,                                       // the holder's limits under the PIN, on a card with no owner
        0x34,                                       // set the card's limits (the owner's proof, no PIN)
        0x36,                                       // show the card a Bitcoin block header: its clock is the time in the newest it has taken
        0x37,                                       // tell the card this phone's own time, a note it keeps for the tap and trusts for nothing
        0x38,                                       // teach the card a keyset's keys, or show it the key an opening of its change is bound to
        0x40, 0x41, 0x42,                           // its PIN: check, set, change
        0x43,                                       // give it its owner key, or change it
        0x44,                                       // a nonce to answer with the owner's proof
        0x45,                                       // the owner's grant, in this tap
        0x51,                                       // reset the card to what it was in its packet, under the owner's proof; or (P1 = 1) give up one opening of its change
        0x53,                                       // the card's clock let roll again: a newer block header, under the owner's proof or (no owner) the PIN
        0x1F,                                       // 3.3: the printed code's keys; its viewing key once, sealed; one note's secret under the PIN
        0x28, 0x29, 0x2A, 0x2B,                     // 3.3: a pickup from the printed code (or a waiting payment checked): begun, its pieces, the card's outputs, signed
        0x2C,                                       // 3.3: the pickup owed, its rows and the card's ring of pickups
    ]

    /// A short command at its longest: four of header, a length, 255 of data
    /// and the length expected back.
    static let longest = 4 + 1 + 255 + 1

    enum Command: Equatable {
        case select
        case applet(UInt8)
    }

    /// Hex from the page, as bytes: whole bytes, hex and nothing else, and no
    /// longer than a command can be.
    static func bytes(hex: String) -> Data? {
        let text = Array(hex.utf8)
        guard !text.isEmpty, text.count % 2 == 0, text.count <= longest * 2 else { return nil }
        var out = Data(capacity: text.count / 2)
        var high: UInt8 = 0
        for (i, c) in text.enumerated() {
            let v: UInt8
            switch c {
            case 0x30...0x39: v = c - 0x30
            case 0x61...0x66: v = c - 0x61 + 10
            case 0x41...0x46: v = c - 0x41 + 10
            default: return nil
            }
            if i % 2 == 0 { high = v } else { out.append(high << 4 | v) }
        }
        return out
    }

    static func hex(_ data: Data) -> String {
        let digits = Array("0123456789abcdef".utf8)
        var out = [UInt8]()
        out.reserveCapacity(data.count * 2)
        for b in data {
            out.append(digits[Int(b >> 4)])
            out.append(digits[Int(b & 15)])
        }
        return String(decoding: out, as: UTF8.self)
    }

    /// What this command is, or nil when it is not one this app sends.
    ///
    /// It must be a well-formed short command first: a header alone, a header
    /// and the length expected back, or a header, a length, that many bytes
    /// and perhaps the length expected back. A command whose length byte does
    /// not match what follows it is read differently by different cards.
    static func read(_ apdu: Data) -> Command? {
        let b = [UInt8](apdu)
        guard b.count >= 4, b.count <= longest else { return nil }
        let after = b.count - 4
        var data: ArraySlice<UInt8> = []
        if after > 1 {
            let lc = Int(b[4])
            guard lc > 0, after == 1 + lc || after == 2 + lc else { return nil }
            data = b[5..<(5 + lc)]
        }
        if b[0] == 0x00, b[1] == 0xA4 {
            guard b[2] == 0x04, b[3] == 0x00, Data(data) == applet else { return nil }
            return .select
        }
        guard b[0] == appletClass, instructions.contains(b[1]) else { return nil }
        return .applet(b[1])
    }

    /// Whether the card's answer to the choosing says it is a card this phone
    /// speaks to: two bytes, 02 and a minor of `leastMinor` or more, or 03 and
    /// any minor, then 9000. A card of 02 00 to 02 02, the card's opener (9000
    /// with no version) and anything else is not chosen, and is carried
    /// nothing but the choosing.
    static func chosen(_ answer: Data) -> Bool {
        let b = [UInt8](answer)
        guard b.count == 4, b[2] == 0x90, b[3] == 0x00 else { return false }
        return (b[0] == 0x02 && b[1] >= leastMinor) || b[0] == majorThree
    }

    /// Whether to carry it now. Until the applet has answered that it was
    /// chosen (`chosen`), the only thing said to a card is the choosing.
    static func allows(_ apdu: Data, selected: Bool) -> Bool {
        switch read(apdu) {
        case .select: return true
        case .applet: return selected
        case nil: return false
        }
    }

    /// A debug build's `-FoxyFirstDepth N`: how many of each size a card's first load is cut to for that run, from 1 (one
    /// binary set, the default) to 8 (the whole drawer); nil for anything else, and the default stands.
    static func firstDepth(_ n: Int) -> Int? {
        (1...8).contains(n) ? n : nil
    }

    /// The most wrong PINs (VERIFY_PIN answered 63CX) one card session carries; the next VERIFY_PIN is not sent. The page's own most
    /// in a tap is three (a factory card's PIN forgotten after three, 08a-flashcard.js CARD_FORGOTTEN_TRIES), and a person typing it
    /// again once or twice more is room enough; a script in the page burning a card's tries, or its waits, stops here (neon audit
    /// 2026-11-25, FOXY-HIGH-18).
    static let mostWrongPins = 5

    /// Whether a command is VERIFY_PIN to this app's applet.
    static func checksPin(_ apdu: Data) -> Bool { read(apdu) == .applet(0x40) }

    /// Whether an answer is a wrong PIN: 63CX.
    static func wrongPin(_ answer: Data) -> Bool {
        answer.count >= 2 && answer[answer.endIndex - 2] == 0x63 && answer[answer.endIndex - 1] & 0xF0 == 0xC0
    }

    /// Whether a VERIFY_PIN may go, with `wrong` wrong PINs already answered in this session and `pending` sent and not answered yet:
    /// each one out counts as wrong until its answer says otherwise, so PIN checks sent together cannot pass the cap before their
    /// answers are counted (review of FOXY-HIGH-18, R2). Any other command may.
    static func pinCheckAllowed(_ apdu: Data, wrong: Int, pending: Int = 0) -> Bool { !checksPin(apdu) || wrong + pending < mostWrongPins }

    /// The most commands one batch carries (`cardSendMany`): a few seconds of a card's work at the most, so that the
    /// sheet's line is told how far it has got between batches.
    static let batchMost = 16
    /// And a batch of reads only (`batchReads`), each a few milliseconds of the card's: twice as many (PERF-CARD-08).
    static let batchMostReads = 32

    /// The commands that are only read: what the card is, its key, its record, its pieces, its change's openings, the
    /// mint's proof kept with a piece.
    static let batchReads: Set<UInt8> = [0x01, 0x10, 0x16, 0x17, 0x19, 0x1A]

    /// The commands that may go many at a time (PERF-CARD-08): the reads, a payment's outputs (23), its change made (26) and
    /// that change put on as pieces (27), a load (30), and a keyset's keys (38) with P1 = 1, six to a command, or P1 = 3, the
    /// key an opening is bound to shown before the 27 that puts it on. Never the choosing, a proof of the card's key (15),
    /// a PIN (40, 41, 42), the owner's key, nonce or grant (43, 44, 45), a record or limit (32, 33, 34), a payment begun or
    /// signed (22, 24, 25), a date's keys (1D), the clock (36, 37, 53) or a reset (51): those go one at a time, each with
    /// whatever the bridge checks of it alone. The same list as Android's CardGate.kt.
    static func batchable(_ apdu: Data) -> Bool {
        guard case .applet(let ins) = read(apdu) else { return false }
        if ins == 0x38 { return apdu.count > 2 && [0x01, 0x03].contains(apdu[apdu.startIndex + 2]) }
        return batchReads.contains(ins) || [0x23, 0x26, 0x27, 0x30].contains(ins)
    }

    /// A batch from the page, as commands: one to `batchMost` of them (`batchMostReads` where every one is a read), each
    /// `batchable`, to this app's own applet once it has been chosen; never the choosing itself, never any other command. Nil,
    /// with nothing to be sent, where any one is not.
    static func batch(_ hexes: [String], selected: Bool) -> [Data]? {
        guard selected, !hexes.isEmpty, hexes.count <= batchMostReads else { return nil }
        var out = [Data]()
        for hex in hexes {
            guard let apdu = bytes(hex: hex), batchable(apdu) else { return nil }
            out.append(apdu)
        }
        let reads = out.allSatisfy { if case .applet(let ins) = read($0) { return batchReads.contains(ins) } else { return false } }
        guard out.count <= (reads ? batchMostReads : batchMost) else { return nil }
        return out
    }

    /// A batch's answers for the page: each as hex, in order, joined by commas, with `lost` last where the card left
    /// before the next was answered.
    static func batchAnswer(_ answers: [Data], lost: Bool) -> String {
        (answers.map { hex($0) } + (lost ? ["lost"] : [])).joined(separator: ",")
    }

    /// Whether an answer says the command was carried out (9000).
    static func succeeded(_ answer: Data) -> Bool {
        answer.count >= 2 && answer[answer.endIndex - 2] == 0x90 && answer[answer.endIndex - 1] == 0x00
    }

    /// What the phone's sheet says from the moment a card has connected until
    /// the page says something else.
    static let scanning = "Reading the card"

    /// The stages the phone reports to the page as a session goes on.
    static let stages: Set<String> = ["connected", "say", "end", "lost"]

    /// The script that tells the page how the session is going, or nil when
    /// the stage is not one of the four. The words are cut down to a line
    /// first, then written as a JSON string, so nothing in them can end the
    /// string or the call: a quote, a backslash and every control character
    /// are escaped, and so is a slash.
    static func progressScript(stage: String, text: String) -> String? {
        guard stages.contains(stage),
              let data = try? JSONSerialization.data(withJSONObject: [line(text)]),
              let array = String(data: data, encoding: .utf8) else { return nil }
        let quoted = String(array.dropFirst().dropLast())       // ["x"] -> "x"
        return "window.FoxyWallet && window.FoxyWallet._card && window.FoxyWallet._card({\"stage\":\"" + stage + "\",\"text\":" + quoted + "})"
    }

    /// How the phone's card sheet ends: with the tick, or with the "!" (iOS's own icons: `invalidate()` and `invalidate(errorMessage:)`).
    enum EndMark: Equatable { case check, bang }

    /// How a tap ended, as the page names it (`cardEnd`'s `outcome`), and the mark the sheet ends with. The tick is only for a tap that
    /// finished what it was for: paid, loaded, change on, set up, read for a screen that needs nothing more (`done`), and a card let
    /// go once it has signed (`released`). Whatever else ends a tap, because the person has something more to do (the PIN, tap again,
    /// hold longer), or because it failed, is the "!" with a line that says what to do next. An outcome this table does not know is
    /// the "!" too, so a new way for a tap to end is never shown as a success until it is put here. tests/card-end-marks.js holds the
    /// page's outcomes to this table.
    static let endMarks: [String: EndMark] = [
        "done": .check,
        "released": .check,
        "pin-needed": .bang,
        "limit-reached": .bang,
        "wrong-pin": .bang,
        "tap-again": .bang,
        "tap-limit": .bang,
        "keep-holding": .bang,
        "partial": .bang,
        "gone": .bang,
        "interrupted": .bang,
        "cancelled": .bang,
        "waiting": .bang,
        "no-route": .bang,
        "payment-failed": .bang,
        "other-mint": .bang,
        "not-enough": .bang,
        "error": .bang,
    ]

    /// The mark for a tap's end. With no outcome named it is a success only where no error was said.
    static func endMark(_ outcome: String?, failed: Bool = false) -> EndMark {
        guard let outcome, !outcome.isEmpty else { return failed ? .bang : .check }
        return endMarks[outcome] ?? .bang
    }

    /// A line for the phone's own card sheet: one line, nothing that is not
    /// print, and short. The page chooses the words; it does not get to put a
    /// paragraph, or a control character, on a system sheet.
    static func line(_ text: String?) -> String {
        let kept = (text ?? "").unicodeScalars.filter { !CharacterSet.controlCharacters.contains($0) && !CharacterSet.newlines.contains($0) }
        return String(String(String.UnicodeScalarView(kept)).prefix(120))
    }
}
