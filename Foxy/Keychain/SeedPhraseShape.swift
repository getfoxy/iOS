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

    /// The longest clipboard text looked at, in UTF-16 units (JavaScript's length, so the page guard counts the same): far
    /// more than the longest token or request a person pastes. Longer text is handed to the page as nothing, never read word
    /// by word: nothing put a cap on it, and taking apart megabytes of text before PASTE answers costs memory and time (the
    /// Android host review, 543).
    static let longestText = 262_144

    /// A Nostr secret key, as it is written: `nsec1` (the key itself) or `ncryptsec1` (the key under a password, NIP-49),
    /// followed by at least `nostrKeyLetters` bech32 letters, in either case. Not a phrase, but a key all the same (M17, the
    /// keeper 2026-12-02, 6c). No label words and no memory across pastes, by the same decision.
    static let nostrKeyPrefixes = ["nsec1", "ncryptsec1"]
    /// An nsec has 58 letters after its prefix and an ncryptsec more; 50 leaves room for a few cut off, and is far more than
    /// a sentence that names the prefix.
    static let nostrKeyLetters = 50
    private static let bech32: Set<UInt8> = Set("qpzry9x8gf2tvdw0s3jn54khce6mua7l".utf8)

    /// What the Nostr-key check leaves out before it looks (review b30/security L3): every Unicode White_Space character
    /// (spaces of every width, tabs, line and paragraph breaks) and the invisible ones that split a word without showing,
    /// U+200B to U+200D, U+2060 and U+FEFF. So an nsec cut up by a space, a line break or a zero-width character is still
    /// seen. The page guard leaves out the same list (PagePasteGuard, handed this one).
    /// The format characters too (`formatIgnored`, outside review of Build 31, M8): a soft hyphen or a direction mark inside
    /// the key hid it. The key is looked for in the text after NFKC (`cleaned`, LOW-1): a fullwidth or mathematical-letter nsec
    /// is the nsec.
    static let nostrKeyIgnoredRanges: [ClosedRange<UInt32>] = merged(spaceRanges + formatIgnoredRanges)
    private static let spaceRanges: [ClosedRange<UInt32>] = [0x09...0x0D, 0x20...0x20, 0x85...0x85, 0xA0...0xA0, 0x1680...0x1680,
        0x2000...0x200A, 0x2028...0x2029, 0x202F...0x202F, 0x205F...0x205F, 0x3000...0x3000]
    static let nostrKeyIgnored: [UInt32] = nostrKeyIgnoredRanges.flatMap { Array($0) }
    private static let nostrIgnoredSet = Set(nostrKeyIgnored)

    /// Unicode format characters (general category Cf) that show nothing and that text copied from a note or a right-to-left
    /// app carries inside words: the soft hyphen, the Arabic letter mark, the Mongolian vowel separator, zero-width spaces and
    /// joiners, left-to-right and right-to-left marks, embeddings, overrides and isolates, the word joiner and invisible
    /// operators, and the byte order mark. Deleted, not read as a break, before the words are read (`looksLikeOne`): a soft
    /// hyphen or a mark inside each word hid a whole phrase (outside review of Build 31, M8).
    /// And the other characters that show nothing (Unicode's Default_Ignorable_Code_Point) and hid a phrase or a key the same
    /// way (review of b32/ext-general, LOW-1): the combining grapheme joiner U+034F, the Hangul fillers U+115F, U+1160,
    /// U+3164 and U+FFA0, the variation selectors U+FE00 to U+FE0F, the interlinear annotation marks U+FFF9 to U+FFFB, the
    /// tag characters U+E0000 to U+E007F and the variation selectors supplement U+E0100 to U+E01EF. The last two are outside
    /// the Basic Multilingual Plane, two UTF-16 units each: the page guard reads them by code point. It deletes the same list
    /// (PagePasteGuard, handed this one).
    /// And the rest of Default_Ignorable_Code_Point, and the control characters, which hid a phrase the same way (outside
    /// review of Build 32, L8): the Khmer inherent vowels U+17B4 and U+17B5, the Mongolian free variation selectors U+180B to
    /// U+180D and U+180F, U+2065, U+FFF0 to U+FFF8, the shorthand format controls U+1BCA0 to U+1BCA3, the musical symbol
    /// beams U+1D173 to U+1D17A, and the rest of U+E0000 to U+E0FFF; the C0 and C1 controls (`controls`), but not the tab
    /// and the line breaks U+000A to U+000D and U+0085, which part words as a space does.
    /// Kept as ranges (Build 32 review of b32/ext2-native): the page guard is handed the ranges (`formatIgnoredPairs`), not
    /// 4,236 code points one by one, which more than doubled the script put into every page and frame.
    static let formatIgnoredRanges: [ClosedRange<UInt32>] = merged([
        // the format characters (M8)
        0xAD...0xAD, 0x61C...0x61C, 0x180E...0x180E, 0x200B...0x200F, 0x202A...0x202E, 0x2060...0x2064, 0x2066...0x206F,
        0xFEFF...0xFEFF,
        // the other Default_Ignorable_Code_Point (LOW-1)
        0x34F...0x34F, 0x115F...0x1160, 0x3164...0x3164, 0xFFA0...0xFFA0, 0xFE00...0xFE0F, 0xFFF9...0xFFFB,
        0xE0000...0xE007F, 0xE0100...0xE01EF,
        // and the rest of them (L8)
        0x17B4...0x17B5, 0x180B...0x180D, 0x180F...0x180F, 0x2065...0x2065, 0xFFF0...0xFFF8, 0x1BCA0...0x1BCA3,
        0x1D173...0x1D17A, 0xE0080...0xE00FF, 0xE01F0...0xE0FFF,
        // the C0 and C1 controls, but tab, LF, VT, FF, CR and NEL (L8)
        0x00...0x08, 0x0E...0x1F, 0x7F...0x84, 0x86...0x9F,
    ])
    static let formatIgnored: [UInt32] = formatIgnoredRanges.flatMap { Array($0) }

    /// The ranges as the page guard is handed them: [[first, last], ...], sorted, none touching another.
    static var formatIgnoredPairs: [[UInt32]] { formatIgnoredRanges.map { [$0.lowerBound, $0.upperBound] } }
    static var nostrKeyIgnoredPairs: [[UInt32]] { nostrKeyIgnoredRanges.map { [$0.lowerBound, $0.upperBound] } }

    /// Sorted, and ranges that overlap or touch made one.
    static func merged(_ ranges: [ClosedRange<UInt32>]) -> [ClosedRange<UInt32>] {
        var out: [ClosedRange<UInt32>] = []
        for r in ranges.sorted(by: { $0.lowerBound < $1.lowerBound }) {
            if let last = out.last, r.lowerBound <= last.upperBound &+ 1 {
                out[out.count - 1] = last.lowerBound...max(last.upperBound, r.upperBound)
            } else {
                out.append(r)
            }
        }
        return out
    }
    private static let formatSet = Set(formatIgnored)

    /// The text as both checks read it (LOW-1): NFKC first, so a fullwidth letter, a mathematical bold one or a ligature is
    /// the plain letter it stands for (an nsec written so was not seen, while the words check's NFKD already read the words
    /// through it), then every `ignoring` character deleted. NFKC before the deletion, as it can make one (U+FFA0 is U+3164).
    static func cleaned(_ text: String, ignoring: Set<UInt32>) -> String {
        var kept = String.UnicodeScalarView()
        kept.append(contentsOf: text.precomposedStringWithCompatibilityMapping.unicodeScalars.lazy.filter { !ignoring.contains($0.value) })
        return String(kept)
    }

    /// One label word, written with a number before every word of a phrase ("No. 1:", "Row 1:", "Line 1 -"), is not counted
    /// as another word (outside review of Build 31, M8): the part of `labelLongest` letters or fewer, not a list word, that a
    /// number follows (before the next part), seen so most often (of those, the first to reach that count), when it is seen
    /// so `fewest` times or more. Only those, and only one: prose has many short words, and a chat's "Sam:" on every line
    /// is followed by no number.
    static let labelLongest = 5

    /// Why the page is never handed `text` whatever its words are, or nil: too long to look at, or a Nostr secret key.
    static func refusedOutright(_ text: String) -> String? {
        if text.utf16.count > longestText { return "longer than \(longestText) characters" }
        let b = Array(cleaned(text, ignoring: nostrIgnoredSet).lowercased().utf8)
        for prefix in nostrKeyPrefixes.map({ Array($0.utf8) }) where b.count >= prefix.count + nostrKeyLetters {
            for at in 0...(b.count - prefix.count) where b[at..<at + prefix.count].elementsEqual(prefix) {
                var n = 0
                while at + prefix.count + n < b.count, bech32.contains(b[at + prefix.count + n]) { n += 1 }
                if n >= nostrKeyLetters { return "a Nostr secret key" }
            }
        }
        return nil
    }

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
        // NFKC, then the format characters deleted (`cleaned`, `formatIgnored`): a word with a soft hyphen in it is still the word
        let kept = cleaned(text, ignoring: formatSet)
        let parts = parts(kept)
        guard parts.count >= fewest else { return false }
        let l = lookup(wordlist)
        var kinds = parts.map { kind($0, l) }
        // which parts a number follows before the next part: the text read as `parts` reads it, a to z the parts, 0 to 9 a number
        var numbered = [Bool](repeating: false, count: parts.count)
        var made = 0, inPart = false
        for ch in kept.decomposedStringWithCompatibilityMapping.lowercased() {
            if ch.isASCII && ch >= "a" && ch <= "z" {
                if !inPart { made += 1; inPart = true }
            } else {
                inPart = false
                if ch.isASCII && ch >= "0" && ch <= "9" && made > 0 && made <= parts.count { numbered[made - 1] = true }
            }
        }
        // one label word with a number before each word ("No. 1:"), read as a label, not as another word (`labelLongest`)
        var seen: [String: Int] = [:]
        var label = "", most = 0
        for (i, p) in parts.enumerated() where kinds[i] == 2 && numbered[i] && p.count <= labelLongest {
            let n = (seen[p] ?? 0) + 1
            seen[p] = n
            if n > most { most = n; label = p }
        }
        if most >= fewest { for i in parts.indices where numbered[i] && parts[i] == label { kinds[i] = 0 } }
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
