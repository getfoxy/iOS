import Foundation

/// Whether clipboard text looks like a written-down recovery phrase, checked loosely (review of b31/paste-prompt, F2).
///
/// The exact check (`SeedPasteboard.holdsSeedPhrase`: 12 to 24 list words in a row with a right checksum) missed the ways
/// people write a phrase down: two columns copied row by row, "Word 1: …" labels, "1st …", eleven of the words, one typed
/// wrong, the four-letter prefixes a metal plate holds, a phrase with another word in the middle. Any of those, handed to the
/// page, is a phrase a hostile script can finish with a few thousand guesses against the checksum.
///
/// So: eleven or more parts that are list words, or a list word's four-letter prefix (unique in the English list, and how a
/// typo past the fourth letter still reads), counted anywhere in the text; and other words of three letters or more no more
/// than a quarter as many. Labels ("st", "nd", numbers) are shorter and do not count against it. A token, an invoice, an
/// address, an Ecash ID or a payment request has no such run of English words; an ordinary note has too many other words
/// ("the", "you", "for"). A note that is mostly list words is refused too: the page then reads an empty clipboard, which costs
/// a person nothing but typing it.
///
/// Foundation only, so it is tested on a Mac (tools/nativetests, SeedPhraseShapeTests).
enum SeedPhraseShape {
    /// How many list words (or their prefixes) make a phrase: one short of the shortest phrase, for a word left out or mistyped.
    static let fewest = 11

    /// The words in `text`, as the restore screen reads a cell: NFKD, lower case, split at anything that is not a to z.
    static func parts(_ text: String) -> [String] {
        text.decomposedStringWithCompatibilityMapping.lowercased()
            .split(whereSeparator: { !($0.isASCII && $0 >= "a" && $0 <= "z") }).map(String.init)
    }

    /// The loose check above.
    static func looksLikeOne(_ text: String, wordlist: [String]) -> Bool {
        guard wordlist.count == 2048 else { return false }
        let parts = parts(text)
        guard parts.count >= fewest else { return false }
        let words = Set(wordlist)
        let prefixes = Set(wordlist.filter { $0.count >= 4 }.map { String($0.prefix(4)) })
        var listed = 0, other = 0
        for part in parts {
            if words.contains(part) || (part.count >= 4 && prefixes.contains(String(part.prefix(4)))) {
                listed += 1
            } else if part.count >= 3 {
                other += 1
            }
        }
        return listed >= fewest && other * 4 <= listed
    }
}
