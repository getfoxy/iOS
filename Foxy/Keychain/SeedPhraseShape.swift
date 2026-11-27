import Foundation

/// Whether clipboard text looks like a written-down recovery phrase, checked loosely (review of b31/paste-prompt, F2, R2-1).
///
/// The exact check (`SeedPasteboard.holdsSeedPhrase`: 12 to 24 list words in a row with a right checksum) missed the ways
/// people write a phrase down: two columns copied row by row, "Word 1: …" labels, "1st …", ten or eleven of the words, one
/// or two typed wrong, the four-letter prefixes a metal plate holds, a phrase with another word in the middle, a phrase in a
/// notes file under a heading and beside other entries. Any of those, handed to the page, is a phrase a hostile script can
/// finish with a few thousand guesses against the checksum.
///
/// So, anywhere in the text, within any stretch of at most 40 words (words outside it do not count, so a heading or the
/// rest of a notes file does not hide it):
/// - ten or more that read as list words: a list word, a list word's four-letter prefix (unique in the English list, and
///   how a typo after the fourth letter still reads), or, for four letters or more, one letter off a list word (one added,
///   left out or changed);
/// - at least eight of those a list word or its prefix outright (so prose, whose words are often one letter off some list
///   word, is not read as a phrase by near misses alone);
/// - and other words of two letters or more (not "st", "nd", "rd", "th", which a "1st" leaves) no more than a quarter as many.
///
/// A token, an invoice, an address, an Ecash ID or a payment request has no such stretch of English words (none of 146
/// payment strings in the repository's tests, none of 2,000 random token-shaped or 2,000 invoice-shaped strings); prose has
/// too many other words ("the", "you", "me", "to"). A list of ten or more common nouns (a shopping list) is refused too: the
/// page then reads an empty clipboard, which costs a person nothing but typing it.
///
/// Foundation only, so it is tested on a Mac (tools/nativetests, SeedPhraseShapeTests). The same rule runs in the page's
/// paste guard (PagePasteGuard.swift), held to this one by tests/paste-prompt.js.
enum SeedPhraseShape {
    /// How many list words make a phrase: two short of the shortest phrase, for words left out or mistyped.
    static let fewest = 10
    /// How many of them must be list words (or prefixes) outright, not one letter off.
    static let fewestExact = 8
    /// The longest stretch of words looked at together.
    static let window = 40
    /// The longest part that can be one letter off a list word: the longest list word has eight letters, so nine with one
    /// added. A longer part is never taken apart: leaving each letter out of a part of n letters makes n strings of n
    /// letters, and a clipboard of ten 20,000-letter "words" held PASTE for seconds and hundreds of megabytes (the Android
    /// host review, M1, 2026-11-26). No answer changes: such a part could never be one letter off.
    static let longestOff = 9

    /// The words in `text`, as the restore screen reads a cell: NFKD, lower case, split at anything that is not a to z.
    static func parts(_ text: String) -> [String] {
        text.decomposedStringWithCompatibilityMapping.lowercased()
            .split(whereSeparator: { !($0.isASCII && $0 >= "a" && $0 <= "z") }).map(String.init)
    }

    /// The list, its prefixes, and every list word with one letter left out, for the one-letter-off match.
    private struct Lookup {
        let words: Set<String>
        let prefixes: Set<String>
        let dropped: Set<String>
        init(_ wordlist: [String]) {
            words = Set(wordlist)
            prefixes = Set(wordlist.filter { $0.count >= 4 }.map { String($0.prefix(4)) })
            dropped = Set(wordlist.flatMap { SeedPhraseShape.withOneLeftOut($0) })
        }
    }
    private static let lock = NSLock()
    private static var cache: (list: [String], lookup: Lookup)?
    private static func lookup(_ wordlist: [String]) -> Lookup {
        lock.lock(); defer { lock.unlock() }
        if let c = cache, c.list == wordlist { return c.lookup }
        let l = Lookup(wordlist)
        cache = (wordlist, l)
        return l
    }

    static func withOneLeftOut(_ s: String) -> [String] {
        let a = Array(s)
        return a.indices.map { i in String(a[..<i] + a[(i + 1)...]) }
    }

    /// What a part reads as: 1 a list word or prefix, 3 one letter off one, 2 another word, 0 a label or a letter.
    private static func kind(_ p: String, _ l: Lookup) -> Int {
        if l.words.contains(p) || (p.count >= 4 && l.prefixes.contains(String(p.prefix(4)))) { return 1 }
        if p.count >= 4 && p.count <= longestOff {
            // one added (p less a letter is a word), left out (p is a word less a letter), or changed (both less a letter)
            if l.dropped.contains(p) { return 3 }
            for d in withOneLeftOut(p) where l.words.contains(d) || l.dropped.contains(d) { return 3 }
        }
        if p.count >= 3 || (p.count == 2 && !["st", "nd", "rd", "th"].contains(p)) { return 2 }
        return 0
    }

    /// The loose check above.
    static func looksLikeOne(_ text: String, wordlist: [String]) -> Bool {
        guard wordlist.count == 2048 else { return false }
        let parts = parts(text)
        guard parts.count >= fewest else { return false }
        let l = lookup(wordlist)
        let kinds = parts.map { kind($0, l) }
        for start in kinds.indices where kinds[start] == 1 || kinds[start] == 3 {
            var exact = 0, listed = 0, other = 0
            for k in kinds[start..<min(kinds.count, start + window)] {
                switch k {
                case 1: exact += 1; listed += 1
                case 3: listed += 1
                case 2: other += 1
                default: break
                }
                if listed >= fewest && exact >= fewestExact && other * 4 <= listed { return true }
            }
        }
        return false
    }
}
