import Foundation

/* How long the card took to answer each command of a sheet, for a test build's log (2026-11-19).
 *
 * The speed study measured the card's own time on a reader and could only guess it on a phone, where the
 * card runs off the phone's field and its work is slower the weaker the field is. This is the phone's
 * own measure: for every command carried to the card in a session (CardLink `send`), its instruction
 * byte and first parameter, the status word the card answered, how long the tag took to answer (from
 * the command handed to iOS to its answer, before the hop to the main queue), and what kind of answer
 * it was: work, a "not yet" (SPEND_ALL_SIGN answered with two bytes, the card's chosen wait) or a "keep
 * holding" (6A98, a held count). Never the command's data or the answer's: a PIN, a key, a secret, a
 * signature or a piece is never here, and neither is any length.
 *
 * Kept only while a session is open, in a test build (FieldLog.channel is not the App Store's), and
 * handed to the page once when it asks (`cardTimes`), which writes it into the tap's log line beside
 * its own time for each command, so the line can say how much was the card and how much the crossing
 * between the page and the phone. A shipped build keeps nothing and measures nothing. */
struct CardTimes {
    enum Kind: String { case work, notYet = "not-yet", hold }

    struct Entry: Equatable {
        let ins: UInt8
        let p1: UInt8
        /// the status word, or nil where the card left before answering
        let sw: UInt16?
        let ms: Double
        let kind: Kind

        static func == (a: Entry, b: Entry) -> Bool {
            a.ins == b.ins && a.p1 == b.p1 && a.sw == b.sw && a.ms == b.ms && a.kind == b.kind
        }
    }

    /// At most this many a session: a set-up and a long payment are under a hundred.
    static let most = 400

    private(set) var list: [Entry] = []
    /// How many times the sheet looked for the card again (`cardAgain`) in this session.
    private(set) var looks = 0

    /// What kind of answer `answer` (its data, then the two status bytes) is to `apdu`.
    static func kind(apdu: Data, answer: Data?) -> Kind {
        guard let answer, answer.count >= 2 else { return .work }
        let sw = UInt16(answer[answer.endIndex - 2]) << 8 | UInt16(answer[answer.endIndex - 1])
        if sw == 0x6a98 { return .hold }
        // SPEND_ALL_SIGN (0x24) answered 9000 with two bytes of data: "not yet", the wait the card's holder chose
        if apdu.count >= 2, apdu[apdu.startIndex + 1] == 0x24, sw == 0x9000, answer.count == 4 { return .notYet }
        return .work
    }

    /// One command carried, with the card's answer (nil where it left) and the seconds the tag took.
    mutating func note(apdu: Data, answer: Data?, seconds: Double) {
        guard list.count < Self.most, apdu.count >= 4 else { return }
        let b = [UInt8](apdu.prefix(4))
        var sw: UInt16?
        if let answer, answer.count >= 2 { sw = UInt16(answer[answer.endIndex - 2]) << 8 | UInt16(answer[answer.endIndex - 1]) }
        // a SELECT is named by its own first two bytes (00 A4) and its P1
        let ins = b[0] == 0x00 && b[1] == 0xa4 ? 0xa4 : b[1]
        list.append(Entry(ins: ins, p1: b[2], sw: sw, ms: (max(0, seconds) * 10000).rounded() / 10, kind: Self.kind(apdu: apdu, answer: answer)))
    }

    mutating func lookedAgain() { looks += 1 }

    /// The list as the page reads it: {"looks": n, "c": [[ins, p1, "sw", ms, "kind"], ...]}, ins and p1 as numbers, sw as four hex
    /// digits ("" where the card left).
    func json() -> String {
        let rows = list.map { e -> [Any] in
            [Int(e.ins), Int(e.p1), e.sw.map { String(format: "%04x", $0) } ?? "", e.ms, e.kind.rawValue]
        }
        let body: [String: Any] = ["looks": looks, "c": rows]
        guard let data = try? JSONSerialization.data(withJSONObject: body), let text = String(data: data, encoding: .utf8) else { return "{\"looks\":0,\"c\":[]}" }
        return text
    }
}
