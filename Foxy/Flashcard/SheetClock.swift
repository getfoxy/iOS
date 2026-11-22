import Foundation

/* How long a person held the card to the phone, and how long the phone's own sheet took around it (2026-11-21).
 *
 * CardTimes measures each command the card answered. What the person feels is the sheet: how long it took to come up,
 * how long the card was in the field before the tick, how long the phone kept the card after its last answer, and how
 * long the sheet took to go once it was told to. One line a sheet, written as the sheet goes:
 *
 *   [foxy] card sheet: shown 412 ms; card after 1830 ms; held 2104 ms (to its last answer 1950, then 154 to the tick);
 *   gone 1220 ms after the tick; 23 commands; looked again 0; ended ok
 *
 * "held" is from the card first felt to the tick (or the "!"), the time a person must keep it there. "then N to the
 * tick" is the phone's own work after the card had said all it had to say: the part a person holds for and the card
 * does not need. Timed on the main queue with the phone's uptime clock; no command, answer, amount or key is in it.
 * Only in a test build, as CardTimes is.
 *
 * The line is taken once (`take`): whichever way the sheet ends (the page's tick or "!", the person's cancel, iOS's timeout,
 * Foxy put away, or no word from iOS at all), the first to take it writes it and the clock is empty after. "gone not seen" is
 * a sheet the page closed whose end iOS never reported: the link waits a few seconds for it (NFCCardLink), then writes it so. */
struct SheetClock {
    private(set) var opened: UInt64 = 0
    private(set) var shown: UInt64 = 0
    private(set) var felt: UInt64 = 0
    private(set) var lastAnswer: UInt64 = 0
    private(set) var told: UInt64 = 0
    private(set) var commands = 0
    private(set) var looks = 0
    private(set) var how = ""

    static func now() -> UInt64 { DispatchTime.now().uptimeNanoseconds }

    mutating func open(at t: UInt64 = SheetClock.now()) { self = SheetClock(); opened = t }
    mutating func becameShown(at t: UInt64 = SheetClock.now()) { if shown == 0 { shown = t } }
    mutating func cardFelt(at t: UInt64 = SheetClock.now()) { if felt == 0 { felt = t } }
    mutating func answered(at t: UInt64 = SheetClock.now()) { lastAnswer = t; commands += 1 }
    mutating func lookedAgain() { looks += 1 }
    /// The sheet told to close: `how` is "ok" (the tick), "error" (the "!") or "put away".
    mutating func closing(_ how: String, at t: UInt64 = SheetClock.now()) { if told == 0 { told = t; self.how = how } }

    private static func ms(_ from: UInt64, _ to: UInt64) -> Int? {
        guard from > 0, to >= from else { return nil }
        return Int((Double(to - from) / 1e6).rounded())
    }

    /// The line, once: nil when there is no sheet on the clock or its line has been taken. The clock is empty after.
    mutating func take(gone: UInt64 = SheetClock.now(), why: String? = nil, seen: Bool = true) -> String? {
        guard opened > 0 else { return nil }
        let out = line(gone: gone, why: why, seen: seen)
        self = SheetClock()
        return out
    }

    /// The line, written when the sheet has gone (`gone`); `why` is iOS's reason when the page did not close it. `seen` false: iOS
    /// never said the sheet had gone, so there is no "gone" figure, only that it was not seen.
    func line(gone: UInt64 = SheetClock.now(), why: String? = nil, seen: Bool = true) -> String {
        var parts: [String] = []
        if let s = Self.ms(opened, shown) { parts.append("shown \(s) ms") } else { parts.append("never shown") }
        if let f = Self.ms(shown > 0 ? shown : opened, felt) { parts.append("card after \(f) ms") } else { parts.append("no card") }
        if felt > 0, let h = Self.ms(felt, told > 0 ? told : gone) {
            var held = "held \(h) ms"
            if told > 0, let a = Self.ms(felt, lastAnswer), let t = Self.ms(lastAnswer, told) {
                held += " (to its last answer \(a), then \(t) to the tick)"
            }
            parts.append(held)
        }
        if !seen { parts.append("gone not seen") } else if let g = Self.ms(told, gone) { parts.append("gone \(g) ms after the tick") }
        parts.append("\(commands) commands")
        parts.append("looked again \(looks)")
        parts.append("ended " + (told > 0 ? how : (why ?? "by iOS")))
        return "[foxy] card sheet: " + parts.joined(separator: "; ")
    }
}
