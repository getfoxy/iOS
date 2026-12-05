import XCTest
@testable import Foxy

/// The loose check of clipboard text for a written-down recovery phrase (SeedPhraseShape, review of b31/paste-prompt F2):
/// every way the reviewer found a phrase passing the exact check is refused, and what a person really pastes (a token, an
/// invoice, an address, an Ecash ID, a payment request, an ordinary note) still passes. Runs in FoxyTests and tools/nativetests.
final class SeedPhraseShapeTests: XCTestCase {
    private func list() throws -> [String] {
        #if SWIFT_PACKAGE
        return try XCTUnwrap(BIP39.wordlist(try Data(contentsOf: repoRoot().appendingPathComponent("Foxy/Keychain/bip39-english.txt"))))
        #else
        return try XCTUnwrap(BIP39.english)
        #endif
    }

    private let seed = "legal winner thank year wave sausage worth useful legal winner thank yellow".split(separator: " ").map(String.init)
    private let other = "abandon ability able about above absent absorb abstract absurd abuse access accident".split(separator: " ").map(String.init)

    func testTheWaysAPhraseIsWrittenDownAreRefused() throws {
        let wl = try list()
        let looks = { (t: String) in SeedPhraseShape.looksLikeOne(t, wordlist: wl) }
        for w in [seed, other] {
            let cols = (0..<6).map { "\($0 + 1). \(w[$0])    \($0 + 7). \(w[$0 + 6])" }.joined(separator: "\n")
            XCTAssertTrue(looks(w.joined(separator: " ")), "plain")
            XCTAssertTrue(looks(cols), "two columns copied row by row")
            XCTAssertTrue(looks(w.enumerated().map { "Word \($0.offset + 1): \($0.element)" }.joined(separator: "\n")), "Word 1: labels")
            let ord = ["st", "nd", "rd"]
            XCTAssertTrue(looks(w.enumerated().map { "\($0.offset + 1)\($0.offset < 3 ? ord[$0.offset] : "th") \($0.element)" }.joined(separator: " ")),
                          "1st, 2nd …")
            XCTAssertTrue(looks(w.dropFirst().joined(separator: " ")), "eleven words")
            XCTAssertTrue(looks(w.prefix(10).joined(separator: " ")), "ten of the twelve words")
            XCTAssertTrue(looks((Array(w.prefix(10)) + ["xqzv", "qqqq"]).joined(separator: " ")), "two words typed wrong altogether")
            XCTAssertTrue(looks(w.enumerated().map { $0.offset < 3 ? "x" + $0.element.dropFirst() : $0.element }.joined(separator: " ")),
                          "three words with their first letter wrong (one letter off)")
            XCTAssertTrue(looks("Foxy backup, written down Tuesday, kept inside the drawer\nPlease never share this with anyone at all\n"
                                + cols + "\nAlso the wifi password is on the fridge door, and the gym locker code is 4411"),
                          "two columns inside a longer note, under a heading")
            XCTAssertTrue(looks("Wifi: hunter2 router upstairs\nGym locker code 4411\n"
                                + w.enumerated().map { "Word \($0.offset + 1): \($0.element)" }.joined(separator: "\n")),
                          "labels inside a notes file with other entries")
            var typo = w; typo[3] = String(typo[3].prefix(4)) + "qz"
            XCTAssertTrue(looks(typo.joined(separator: " ")), "a word typed wrong after its fourth letter")
            var wrong = w; wrong[3] = "zzzzz"
            XCTAssertTrue(looks(wrong.joined(separator: " ")), "a word typed wrong altogether")
            XCTAssertTrue(looks(w.map { String($0.prefix(4)) }.joined(separator: " ")), "four-letter prefixes, as on a metal plate")
            XCTAssertTrue(looks(w.prefix(6).joined(separator: " ") + " and then " + w.dropFirst(6).joined(separator: " ")),
                          "split by other words")
            XCTAssertTrue(looks("My backup — keep safe!\n" + w.joined(separator: ", ") + "\n(paper copy in the drawer)"), "inside a note")
            XCTAssertTrue(looks(w.joined(separator: " ").uppercased()), "capitals")
            XCTAssertFalse(looks(w.prefix(9).joined(separator: " ")), "nine words are not taken for one")
        }
    }

    func testWhatAPersonReallyPastesStillPasses() throws {
        let wl = try list()
        let looks = { (t: String) in SeedPhraseShape.looksLikeOne(t, wordlist: wl) }
        let fine = [
            "cashuBo2FteCJodHRwczovL3Rlc3RudXQuY2FzaHUuc3BhY2VhdWNzYXRhdIGiYWlIAJofKTJT5B5hcIOkYWEQYXN4QDEzYjM",
            "cashuAeyJ0b2tlbiI6W3sibWludCI6Imh0dHBzOi8vbWludC5taW5pYml0cy5jYXNoL0JpdGNvaW4iLCJwcm9vZnMiOlt7ImlkIjoiMDA1MDA1NTBmMDQ5NGQ1ZCIsImFtb3VudCI6MiwiYyI6IjAyYmM5MDk3OTk3ZDgxYWZiMmNjNzM0NmI1ZTQzNDVhOTM0NmJkMmE1MDZlYjc5NThhZGIifV19XX0",
            "lnbc10u1pjzq2jhpp5r2fz5w0kx6gl9x3dj8zqvm4f6mq0g2y0q2e8yq8a0s6rd9zv9lqsdqqcqzzsxqyz5vqsp5",
            "lightning:LNBC2500N1PJ9XQZZPP5QQQSYQCYQ5RQWZQFQQQSYQCYQ5RQWZQFQQQSYQCYQ5RQWZQFQYPQDQ5XYSXXATSYP3K7ENXV4JSXQZPU",
            "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq",
            "bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297",
            "alice@strike.me", "$alice",
            "LNURL1DP68GURN8GHJ7UM9WFMXJCM99E3K7MF0V9CXJ0M385EKVCENXC6R2C35XVUKXEFCV5MKVV34X5EKZD3EV56NYD3HXQURZEPEXEJXXEPNXSCRVWFNV9NXZCN9XQ6XYEFHVGCXXCMYXYMNSERXFQ5FNS",
            "creqApWF0YWNhYQBhdWNzYXRhbYF4Imh0dHBzOi8vbm9mZWVzLnRlc3RudXQuY2FzaHUuc3BhY2U",
            "ecashid1qvqsyqjqgpzq5v8x7g9wch0ehq4a9x0m7dz2y0z5w4lr8u8kx0c3l7n2q4k9f3z2s9yq",
            "Hi Sam, thanks for dinner last night. Can you send me the photos from the beach when you get a chance? Also remind me "
                + "about the concert ticket for Friday, I think we need to buy them before the price goes up again next week.",
            "Remember to call mom about the trip, then water the garden, feed the cat, and check the mail before the bank closes.",
            "Meeting moved to Tuesday afternoon. Bring the budget sheet, the project plan and the client list. Parking is behind the "
                + "office building near the main gate.",
            "Coffee with Ana at 3", "",
        ]
        for t in fine { XCTAssertFalse(looks(t), t) }
        // and random token-shaped and invoice-shaped strings, from a fixed seed
        var x: UInt64 = 0x9E3779B97F4A7C15
        func next(_ n: Int) -> Int { x ^= x << 13; x ^= x >> 7; x ^= x << 17; return Int(x % UInt64(n)) }
        let b64 = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"), b32 = Array("qpzry9x8gf2tvdw0s3jn54khce6mua7l")
        var refused = 0
        for _ in 0..<300 {
            if looks("cashuB" + String((0..<(200 + next(4000))).map { _ in b64[next(b64.count)] })) { refused += 1 }
            if looks("lnbc" + String((0..<(200 + next(1300))).map { _ in b32[next(b32.count)] })) { refused += 1 }
        }
        XCTAssertEqual(refused, 0, "random tokens and invoices")
    }

    /// The Android host review, M1 (2026-11-26): a part is taken apart letter by letter only at nine letters or fewer.
    func testAVeryLongWordIsNotTakenApartLetterByLetter() throws {
        let wl = try list()
        XCTAssertEqual(wl.map(\.count).max(), SeedPhraseShape.longestOff - 1, "the longest list word, and one letter added")
        let big = (0..<10).map { "zq" + String(UnicodeScalar(UInt8(98 + $0))) + String(repeating: "x", count: 20_000) }.joined(separator: " ")
        let t0 = Date()
        XCTAssertFalse(SeedPhraseShape.looksLikeOne(big, wordlist: wl), "ten nonsense words are no phrase")
        XCTAssertLessThan(Date().timeIntervalSince(t0), 2, "and are answered at once")
        // nine letters are still read: eight list words and two of the longest with a letter added in front
        let longest = wl.filter { $0.count == SeedPhraseShape.longestOff - 1 }.prefix(2).map { "q" + $0 }
        XCTAssertEqual(longest.count, 2)
        XCTAssertTrue(SeedPhraseShape.looksLikeOne((Array(other.prefix(8)) + longest).joined(separator: " "), wordlist: wl), "one letter added to an eight-letter word")
    }

    /// M17 (the keeper 2026-12-02, 6c): a Nostr secret key, plain or under a password, is refused outright; a public key, a
    /// sentence that names the prefix and a short fragment are not. And the cap on clipboard text (543).
    func testANostrSecretKeyAndTextTooLongAreRefusedOutright() {
        let nsec = "nsec1vl029mgpspedva04g90vltkh6fvh240zqtv9k0t9af8935ke9laqsnlfe5"
        let ncrypt = "ncryptsec1qgg9947rlpvqu76pj5ecreduf9jxhselq2nae2kghhvd5g7dgjtcxfqtd67p9m0w57lspw8gsq6yphnm8623nsl8xn9j4jdzz84zm3frztj3z7s35vpzmqf6ksu8r89qk5z2zxfmu5gv8th8wclt0h4p"
        for text in [nsec, ncrypt, nsec.uppercased(), "my nostr login:\n" + nsec + "\nkeep safe", "nostr:" + nsec,
                     String(nsec.prefix(5 + SeedPhraseShape.nostrKeyLetters))] {
            XCTAssertEqual(SeedPhraseShape.refusedOutright(text), "a Nostr secret key", text)
        }
        for text in ["npub10elfcs4fr0l0r8af98jlmgdh9c8tcxjvz9qkw038js35mp4dma8qzvjptg",
                     "never paste anything that starts with nsec1 into a website", "nsec1vl029mgpspedva04g90vlt",
                     String(nsec.prefix(5 + SeedPhraseShape.nostrKeyLetters - 1)), "alice@strike.me", ""] {
            XCTAssertNil(SeedPhraseShape.refusedOutright(text), text)
        }
        let atCap = "cashuB" + String(repeating: "A", count: SeedPhraseShape.longestText - 6)
        XCTAssertNil(SeedPhraseShape.refusedOutright(atCap), "a token of exactly the cap")
        XCTAssertEqual(SeedPhraseShape.refusedOutright(atCap + "A"), "longer than 262144 characters")
        // counted as the page counts (UTF-16), so the two agree on text outside the basic plane
        let wide = String(repeating: "😀", count: SeedPhraseShape.longestText / 2)
        XCTAssertNil(SeedPhraseShape.refusedOutright(wide))
        XCTAssertNotNil(SeedPhraseShape.refusedOutright(wide + "a"))
    }

    /// Review b30/security L3: a Nostr key cut up by spaces, line breaks or zero-width characters is still a key; ordinary
    /// text with such characters in it is not refused.
    func testANostrKeySplitBySpacesBreaksOrZeroWidthCharactersIsRefused() {
        let nsec = "nsec1vl029mgpspedva04g90vltkh6fvh240zqtv9k0t9af8935ke9laqsnlfe5"
        let ncrypt = "ncryptsec1qgg9947rlpvqu76pj5ecreduf9jxhselq2nae2kghhvd5g7dgjtcxfqtd67p9m0w57lspw8gsq6yphnm8623nsl8xn9j4jdzz84zm3frztj3z7s35vpzmqf6ksu8r89qk5z2zxfmu5gv8th8wclt0h4p"
        func cut(_ text: String, _ gap: String, _ every: Int) -> String {
            var out = "", n = 0
            for c in text { if n > 0 && n % every == 0 { out += gap }; out.append(c); n += 1 }
            return out
        }
        let split = [cut(nsec, " ", 4), cut(nsec, "\n", 21), cut(nsec, "\r\n\t", 9), cut(nsec, "\u{200B}", 1),
                     cut(nsec, "\u{200C}\u{200D}", 3), cut(nsec, "\u{2060}", 7), cut(nsec, "\u{FEFF}", 5),
                     cut(nsec, "\u{00A0}\u{3000}\u{202F}", 6), cut(ncrypt, " ", 8), "n s e c 1" + nsec.dropFirst(5),
                     "ncrypt\u{200B}sec1" + ncrypt.dropFirst(10), "key:\n" + cut(nsec.uppercased(), " ", 10) + "\nbye"]
        for text in split {
            XCTAssertEqual(SeedPhraseShape.refusedOutright(text), "a Nostr secret key", text.debugDescription)
        }
        for text in ["nsec1 vl02 9mgp spedv a04g", "Nostr keys start with nsec1 followed by a run of letters",
                     "Thanks for the coffee yesterday! Send the rest to alice@strike.me when you can.\nSee you\u{200B} soon.",
                     "alice@\nstrike.me", "cashuB " + String(repeating: "a", count: 200)] {
            XCTAssertNil(SeedPhraseShape.refusedOutright(text), text.debugDescription)
        }
        XCTAssertEqual(SeedPhraseShape.nostrKeyIgnored.count, 4261)
        // (the page reads them by code point, so the tag characters' two UTF-16 units are one character there too: LOW-1)
        XCTAssertTrue(SeedPhraseShape.nostrKeyIgnored.allSatisfy { $0 <= 0x10FFFF && !(0xD800...0xDFFF).contains($0) })
    }

    /// Outside review of Build 31, M8: format characters inside the words (a soft hyphen, direction marks), a label word with a
    /// number before every word ("No. 1:", "Row 1:"), and a key cut by format characters, all read through; a chat with one
    /// name on every line, and a soft-hyphenated paragraph, still pass.
    func testFormatCharactersAndNumberedLabelsDoNotHideAPhrase() throws {
        let wl = try list()
        let looks = { (t: String) in SeedPhraseShape.looksLikeOne(t, wordlist: wl) }
        let mark = { (w: [String], ch: String) in w.map { String($0.prefix(2)) + ch + String($0.dropFirst(2)) }.joined(separator: " ") }
        for w in [seed, other] {
            XCTAssertTrue(looks(mark(w, "\u{00AD}")), "a soft hyphen in every word")
            XCTAssertTrue(looks(mark(w, "\u{200E}")), "a left-to-right mark in every word")
            XCTAssertTrue(looks(mark(w, "\u{200F}\u{2067}")), "right-to-left marks and isolates")
            XCTAssertTrue(looks(w.enumerated().map { "No. \($0.offset + 1): \($0.element)" }.joined(separator: "\n")), "No. 1: labels")
            XCTAssertTrue(looks(w.enumerated().map { "Row \($0.offset + 1): \($0.element)" }.joined(separator: "\n")), "Row 1: labels")
        }
        let nsec = "nsec1vl029mgpspedva04g90vltkh6fvh240zqtv9k0t9af8935ke9laqsnlfe5"
        for gap in ["\u{00AD}", "\u{200E}", "\u{202A}", "\u{2066}"] {
            var out = "", n = 0
            for c in nsec { if n > 0 && n % 6 == 0 { out += gap }; out.append(c); n += 1 }
            XCTAssertEqual(SeedPhraseShape.refusedOutright(out), "a Nostr secret key", out.debugDescription)
        }
        let chat = ["hi, are you still coming over tonight?", "yes, around eight I think", "great, should I bring anything?",
                    "maybe some drinks if you can", "sure, what do you like?", "anything is fine honestly", "ok see you then",
                    "running a bit late, sorry", "no worries, take your time", "here now", "come on up"].map { "Sam: " + $0 }
        XCTAssertFalse(looks(chat.joined(separator: "\n")), "a chat with one short name on every line")
        XCTAssertFalse(looks("Hy\u{00AD}phen\u{00AD}ation in a para\u{00AD}graph is only a hint for the line break, and nothing more than that."),
                       "a soft-hyphenated paragraph")
        XCTAssertEqual(SeedPhraseShape.formatIgnored.count, 4236)
        XCTAssertTrue(SeedPhraseShape.formatIgnored.allSatisfy { SeedPhraseShape.nostrKeyIgnored.contains($0) })
    }

    /// Review of b32/ext-general, LOW-1: the other characters that show nothing (the combining grapheme joiner, variation
    /// selectors, Hangul fillers, tag characters, interlinear marks) inside the words or a key, and a key in fullwidth or
    /// mathematical letters (NFKC), are all read through; emoji, a flag, Korean text and fullwidth addresses still pass.
    func testIgnorablesAndLookAlikeLettersDoNotHideAPhraseOrAKey() throws {
        let wl = try list()
        let looks = { (t: String) in SeedPhraseShape.looksLikeOne(t, wordlist: wl) }
        let mark = { (w: [String], ch: String) in w.map { String($0.prefix(2)) + ch + String($0.dropFirst(2)) }.joined(separator: " ") }
        for w in [seed, other] {
            for ch in ["\u{034F}", "\u{FE0F}", "\u{E0100}", "\u{3164}", "\u{FFA0}", "\u{115F}\u{1160}", "\u{E0020}",
                       "\u{E0001}\u{E007F}", "\u{FFF9}"] {
                XCTAssertTrue(looks(mark(w, ch)), "a phrase with \(ch.unicodeScalars.map { String($0.value, radix: 16) }) in every word")
            }
        }
        let nsec = "nsec1vl029mgpspedva04g90vltkh6fvh240zqtv9k0t9af8935ke9laqsnlfe5"
        let wide = { (t: String) in String(String.UnicodeScalarView(t.unicodeScalars.map { $0.value >= 0x21 && $0.value <= 0x7E ? Unicode.Scalar($0.value + 0xFEE0)! : $0 })) }
        let bold = { (t: String) in String(String.UnicodeScalarView(t.unicodeScalars.map { s -> Unicode.Scalar in
            if s.value >= 0x61 && s.value <= 0x7A { return Unicode.Scalar(0x1D41A + s.value - 0x61)! }
            if s.value >= 0x30 && s.value <= 0x39 { return Unicode.Scalar(0x1D7CE + s.value - 0x30)! }
            return s
        })) }
        let cut = { (gap: String) -> String in
            var out = "", n = 0
            for c in nsec { if n > 0 && n % 5 == 0 { out += gap }; out.append(c); n += 1 }
            return out
        }
        for text in [wide(nsec), wide(nsec.uppercased()), bold(nsec), cut("\u{034F}"), cut("\u{E0041}"), cut("\u{FE0E}\u{3164}"),
                     "key: " + wide(nsec) + " keep safe"] {
            XCTAssertEqual(SeedPhraseShape.refusedOutright(text), "a Nostr secret key", text.debugDescription)
        }
        for text in ["see you at 8 \u{2764}\u{FE0F}\nok \u{1F44D}\u{1F3FD} thanks!\n\u{263A}\u{FE0F} great, bring the cake \u{1F382}",
                     "Lunch with Sam \u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F} at noon, then the bank.",
                     wide("alice@strike.me"), "\u{C548}\u{B155}\u{D558}\u{C138}\u{C694} \u{3164} \u{B0B4}\u{C77C} \u{BD2C}\u{C694}",
                     wide("Pay 2100 sats for coffee"), wide("nsec1vl029mgpspedva04g90vlt")] {
            XCTAssertFalse(looks(text), text)
            XCTAssertNil(SeedPhraseShape.refusedOutright(text), text)
        }
    }

    func testItReadsWordsAsTheRestoreScreenDoes() {
        XCTAssertEqual(SeedPhraseShape.parts("1. Abandon\n2.ABILITY, ﬁx"), ["abandon", "ability", "fix"])
        XCTAssertFalse(SeedPhraseShape.looksLikeOne(other.joined(separator: " "), wordlist: ["abandon"]), "no list, no answer")
    }

    /// Outside review of Build 32, L8: the rest of Default_Ignorable_Code_Point and the C0 and C1 controls inside every word
    /// hid a phrase from the phone's own filter (SeedPasteboard.forPage). Each is read through now; a phrase split by a tab,
    /// a line break or NEL is still read as words, and none of the separators is deleted.
    func testTheRestOfTheIgnorablesAndTheControlsDoNotHideAPhrase() throws {
        let wl = try list()
        let ins = { (ch: String) in self.seed.map { String($0.prefix(2)) + ch + String($0.dropFirst(2)) }.joined(separator: " ") }
        for ch in ["\u{180B}", "\u{180C}", "\u{180D}", "\u{180F}", "\u{17B4}", "\u{17B5}", "\u{2065}", "\u{01}", "\u{00}", "\u{08}",
                   "\u{0E}", "\u{1F}", "\u{7F}", "\u{80}", "\u{9F}", "\u{1BCA0}", "\u{1BCA3}", "\u{1D173}", "\u{FFF0}", "\u{FFF8}",
                   "\u{E0080}", "\u{E0FFF}"] {
            XCTAssertTrue(SeedPhraseShape.looksLikeOne(ins(ch), wordlist: wl), "U+\(String(ch.unicodeScalars.first!.value, radix: 16, uppercase: true)) in every word")
        }
        for sep in ["\t", "\n", "\r", "\u{0B}", "\u{0C}", "\u{85}"] {
            XCTAssertTrue(SeedPhraseShape.looksLikeOne(seed.joined(separator: sep), wordlist: wl), "words parted by \(sep.debugDescription)")
        }
        for keep: UInt32 in [0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x85, 0x20] {
            XCTAssertFalse(SeedPhraseShape.formatIgnored.contains(keep), "U+\(String(keep, radix: 16)) parts words; it is not deleted")
        }
        XCTAssertEqual(Set(SeedPhraseShape.formatIgnored).count, SeedPhraseShape.formatIgnored.count, "no character listed twice")
    }

    /// Review of b32/ext2-native: the lists are kept as ranges (and the page is handed the ranges). They hold exactly the
    /// code points the lists held when spelled out one by one (as of c0d6901e), and the ranges are sorted and apart.
    func testTheRangesHoldExactlyTheCodePointsSpelledOutBefore() {
        let formatCf: [UInt32] = [0xAD, 0x61C, 0x180E] + Array(0x200B...0x200F) + Array(0x202A...0x202E)
            + Array(0x2060...0x2064) + Array(0x2066...0x206F) + [0xFEFF]
        let ignorableMore: [UInt32] = [0x34F, 0x115F, 0x1160, 0x3164, 0xFFA0] + Array(0xFE00...0xFE0F) + Array(0xFFF9...0xFFFB)
        let ignorableAstral: [UInt32] = Array(0xE0000...0xE007F) + Array(0xE0100...0xE01EF)
        let rest1: [UInt32] = [0x17B4, 0x17B5, 0x180B, 0x180C, 0x180D, 0x180F, 0x2065] + Array(0xFFF0...0xFFF8)
        let rest2: [UInt32] = Array(0x1BCA0...0x1BCA3) + Array(0x1D173...0x1D17A) + Array(0xE0080...0xE00FF) + Array(0xE01F0...0xE0FFF)
        let controls: [UInt32] = Array(0x00...0x08) + Array(0x0E...0x1F) + Array(0x7F...0x84) + Array(0x86...0x9F)
        let format = formatCf + ignorableMore + ignorableAstral + rest1 + rest2 + controls
        let spaces: [UInt32] = [0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x20, 0x85, 0xA0, 0x1680] + Array(0x2000...0x200A)
            + [0x2028, 0x2029, 0x202F, 0x205F, 0x3000]
        let nostr = spaces + format
        XCTAssertEqual(SeedPhraseShape.formatIgnored, format.sorted())
        XCTAssertEqual(SeedPhraseShape.nostrKeyIgnored, nostr.sorted())
        XCTAssertEqual(SeedPhraseShape.formatIgnored.count, format.count)
        XCTAssertEqual(SeedPhraseShape.nostrKeyIgnored.count, nostr.count)
        for pairs in [SeedPhraseShape.formatIgnoredPairs, SeedPhraseShape.nostrKeyIgnoredPairs] {
            for (i, p) in pairs.enumerated() {
                XCTAssertEqual(p.count, 2)
                XCTAssertLessThanOrEqual(p[0], p[1])
                if i > 0 { XCTAssertGreaterThan(p[0], pairs[i - 1][1] + 1, "sorted, and apart") }
            }
        }
        XCTAssertEqual(SeedPhraseShape.formatIgnoredPairs.flatMap { Array($0[0]...$0[1]) }, format.sorted())
        XCTAssertEqual(SeedPhraseShape.nostrKeyIgnoredPairs.flatMap { Array($0[0]...$0[1]) }, nostr.sorted())
        XCTAssertLessThan("\(SeedPhraseShape.formatIgnoredPairs)\(SeedPhraseShape.nostrKeyIgnoredPairs)".utf8.count, 2_000,
                          "the page is handed a few dozen ranges, not thousands of code points")
    }
}
