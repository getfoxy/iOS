import Foundation
import CryptoKit

/// What is taken out of a field log line before it is kept (FieldLog.write).
///
/// These lines are meant to be copied into a message, which the system log
/// never was. The shapes that carry money or a payee go (a token, an invoice, a payment request, an Ecash ID and the nprofile it is delivered to), and so does an
/// onion address — this phone's inbox, or someone else's, is a name for a
/// person. Sat amounts stay: they are what makes a report answerable, and the
/// screens say so before anything is copied.
///
/// The one list, for the Debug file log too (DebugLog), so the two cannot
/// drift apart again.
///
/// Its own file, with no UIKit, so tools/nativetests can build it on a Mac and
/// hold the connection diary's lines to it (FoxyNetDiary, NetDiaryTests).
enum LogRedaction {
    /* Hosts, as the app's own lines name them.
     *
     * A Release build's prints go to the field log, and the field log is
     * copied into messages: a line naming a host names a mint this wallet
     * uses, a payee's address, where a payment was redirected, a host the
     * person allowed. The rule the Tor lines keep for relays is kept for all of
     * them: never by name. A Release line says `host` and the first eight hex
     * characters of the SHA-256 of the name, lowercased, so two lines about one
     * host can still be told to be about the same one, and someone who already
     * knows a host can check it, and nobody else learns it. A Debug build,
     * which only a developer runs, names it. */

    /// Whether lines name hosts: in a Debug build only.
    #if DEBUG
    static let namesHosts = true
    #else
    static let namesHosts = false
    #endif

    /// A host as a line may give it.
    static func host(_ name: String?, named: Bool = namesHosts) -> String {
        guard let name, !name.isEmpty else { return "?" }
        if named { return name }
        let digest = SHA256.hash(data: Data(name.lowercased().utf8))
        return "host " + digest.prefix(4).map { String(format: "%02x", $0) }.joined()
    }

    /// An address as a line may give it: in a Debug build its first 120
    /// characters, and otherwise its host alone, as above. Its path and query
    /// may carry a payment's own ids, so they never go further than the host.
    static func address(_ url: URL?, named: Bool = namesHosts) -> String {
        guard let url else { return "?" }
        return named ? String(url.absoluteString.prefix(120)) : host(url.host, named: false)
    }

    private static let secrets: [(NSRegularExpression, String)] = {
        func re(_ p: String) -> NSRegularExpression? {
            try? NSRegularExpression(pattern: p, options: [.caseInsensitive])
        }
        return [
            // a token or request in standard base64 carries + and / too: the whole of it goes, never the part after the first (P2-M10)
            (re("cashu[AB][A-Za-z0-9_+/=-]{20,}"), "cashu token"),
            (re("ln(bc|tb|bcrt)[0-9][a-z0-9]{30,}"), "lightning invoice"),
            (re("creq[A-Za-z0-9_+/=-]{20,}"), "payment request"),
            // an LNURL names a payee's service, a Nostr public key a person
            (re("\\blnurl1[02-9ac-hj-np-z]{20,}"), "lnurl"),
            (re("\\bnpub1[02-9ac-hj-np-z]{20,}"), "nostr public key"),
            // an Ecash ID (docs/ECASH-ID.md) names a person for as long as they keep it, and so does the nprofile it is delivered to
            (re("(?:ecash|foxy)id1[A-Za-z0-9_-]{20,}"), "ecash id"),
            (re("\\bnprofile1[02-9ac-hj-np-z]{20,}"), "nostr profile"),
            // a Lightning address (name@host.tld) is a person; the host after it is the payee's, so the whole address goes
            (re("[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)+"), "lightning address"),
            (re("\\b[a-z2-7]{55,56}\\.onion\\b"), "onion address"),
            (re("\\bnsec1[02-9ac-hj-np-z]{20,}"), "nostr key"),
            // and the other shapes that name a payee or a person (red team 2026-11-22 NET-M2): a bitcoin address and a BOLT12
            // offer (an LNURL and a Nostr public key are taken above)
            (re("\\b(?:bc|tb|bcrt)1[02-9ac-hj-np-z]{20,}"), "bitcoin address"),
            (re("\\b[13][1-9A-HJ-NP-Za-km-z]{25,34}\\b"), "bitcoin address"),
            (re("\\blno1[02-9ac-hj-np-z]{20,}"), "bolt12 offer"),
            // (outside audit #3, Android M11 parity) a NIP-49 encrypted key, an extended private key (xprv, tprv and the
            // y/z/u/v forms), and a WIF private key: keys, never in a line
            (re("\\bncryptsec1[02-9ac-hj-np-z]{20,}"), "nostr key"),
            (re("\\b[xyztuv]prv[1-9A-HJ-NP-Za-km-z]{100,112}\\b"), "extended private key"),
            (re("\\b[59KLc][1-9A-HJ-NP-Za-km-z]{50,51}\\b"), "private key"),
            (re("\\b[0-9a-f]{64,}\\b"), "hex"),
        ].compactMap { pair in pair.0.map { ($0, pair.1) } }
    }()

    /* A recovery phrase never reaches a log (B3 audit): a run of twelve or more BIP-39 English words, in a row with
     * only spaces, punctuation or list numbers between them, goes whole, whatever the line calls it. The list is the
     * one the app bundles (Keychain/bip39-english.txt). A test build with no app bundle sets `wordSet` itself. */
    static let phraseLeast = 12
    static var wordSet: Set<String> = {
        guard let url = Bundle.main.url(forResource: "bip39-english", withExtension: "txt"),
              let text = try? String(contentsOf: url, encoding: .utf8) else { return [] }
        return Set(text.split(whereSeparator: \.isNewline).map { String($0) })
    }()

    private static let letters = try? NSRegularExpression(pattern: "[A-Za-z]+")
    /// The most characters between two words of a phrase, every one of them a gap character: room for a numbered object's
    /// `", "10": "` and its pretty-printed line break and indent (red team 2026-11-24; it was 6).
    static let gapLongest = 12

    static func redactPhrases(_ original: String) -> String {
        guard !wordSet.isEmpty, let letters else { return original }
        // an escaped newline, return or tab (a JSON string, a printed one) is a gap, not the first letter of the next word; so is a
        // URL's %20 (three spaces for three characters, so the ranges stay the original's) (red team 2026-11-24, as Android's FieldLog)
        let line = original.replacingOccurrences(of: "\\n", with: " \n").replacingOccurrences(of: "\\r", with: " \r")
            .replacingOccurrences(of: "\\t", with: " \t").replacingOccurrences(of: "%20", with: "   ")
        let ns = line as NSString
        let found = letters.matches(in: line, range: NSRange(location: 0, length: ns.length))
        // (and + of a URL, |, a bullet and a no-break space, as Android's FieldLog: red team 2026-11-24)
        let between = CharacterSet(charactersIn: " \t\n\r,.;:-()[]{}0123456789\"'\\/_+|\u{2022}\u{00A0}")
        // runs of listed words: [first match index, last match index]
        var runs: [(Int, Int)] = []
        var start: Int?
        for (i, m) in found.enumerated() {
            let listed = wordSet.contains(ns.substring(with: m.range).lowercased())
            var joined = false
            if listed, let st = start, i > 0 {
                let prev = found[i - 1].range
                let gap = ns.substring(with: NSRange(location: prev.location + prev.length, length: m.range.location - prev.location - prev.length))
                joined = gap.count <= gapLongest && gap.unicodeScalars.allSatisfy { between.contains($0) } && st >= 0
            }
            if listed {
                if !joined {
                    if let st = start, i - 1 - st + 1 >= phraseLeast { runs.append((st, i - 1)) }
                    start = i
                }
            } else {
                if let st = start, i - st >= phraseLeast { runs.append((st, i - 1)) }
                start = nil
            }
        }
        if let st = start, found.count - st >= phraseLeast { runs.append((st, found.count - 1)) }
        if runs.isEmpty { return original }
        // the runs were found on the rewritten line, whose ranges are the original's ("\\n" and " \n" are as long): replaced in the original, so its other escapes stay escaped
        var out = original
        for (a, b) in runs.reversed() {
            let lo = found[a].range.location
            let hi = found[b].range.location + found[b].range.length
            guard let r = Range(NSRange(location: lo, length: hi - lo), in: out) else { continue }
            out.replaceSubrange(r, with: "<recovery phrase, \(b - a + 1) words, not logged>")
        }
        return out
    }

    /* The run above has been widened three times for one more separator (red team 2026-11-24, LOW 3): a phrase can be written
     * in shapes no list of gaps foresees (`{"pos":1,"value":"abandon"}`, idx or num keys, `abandon=ability&able=…`). So a line is
     * also judged by what it holds, not how it is joined: twelve or more listed words, among them at least twice as many
     * different listed words as different other words, and the stretch from its first listed word to its last goes whole. A
     * word is a run of letters and digits: digits alone count as nothing, a name with a number before or after it (`w0`, `pos12`)
     * counts as its name, and any other mix (an id, hex) as a word of its own. An ordinary line, even of plain English, has far
     * more different ordinary words, keys, ids and hex than that (none of the 50,000 lines of the two-phone tap logs is taken). */
    private static let tokens = try? NSRegularExpression(pattern: "[A-Za-z0-9]+")
    private static let placeholder = try? NSRegularExpression(pattern: "<recovery phrase, [0-9]+ words, not logged>")

    /// `w0`, `pos12`, `3rd`: the name; anything else as it is.
    private static func keyName(_ word: String) -> String {
        let letters = word.filter { $0.isLetter }
        let digits = word.filter { $0.isNumber }
        if letters.isEmpty || digits.isEmpty { return word }
        return word.hasPrefix(letters) || word.hasSuffix(letters) ? letters : word
    }

    static func redactDenseLine(_ original: String) -> String {
        guard !wordSet.isEmpty, let tokens, let placeholder else { return original }
        // the same rewrites as the run (each keeps the original's length), and a phrase already taken out is blanked, so its own
        // words are not counted
        var line = original.replacingOccurrences(of: "\\n", with: " \n").replacingOccurrences(of: "\\r", with: " \r")
            .replacingOccurrences(of: "\\t", with: " \t").replacingOccurrences(of: "%20", with: "   ")
        let blank = line as NSString
        for m in placeholder.matches(in: line, range: NSRange(location: 0, length: blank.length)).reversed() {
            line = (line as NSString).replacingCharacters(in: m.range, with: String(repeating: " ", count: m.range.length))
        }
        let ns = line as NSString
        var listedCount = 0
        var listed = Set<String>()
        var other = Set<String>()
        var first: NSRange?
        var last: NSRange?
        for m in tokens.matches(in: line, range: NSRange(location: 0, length: ns.length)) {
            let word = ns.substring(with: m.range).lowercased()
            if word.unicodeScalars.allSatisfy({ CharacterSet.decimalDigits.contains($0) }) { continue }
            if wordSet.contains(word) {
                listedCount += 1
                listed.insert(word)
                if first == nil { first = m.range }
                last = m.range
            } else {
                other.insert(keyName(word))
            }
        }
        guard listedCount >= phraseLeast, listed.count >= 2 * other.count, let first, let last else { return original }
        let span = NSRange(location: first.location, length: last.location + last.length - first.location)
        guard let r = Range(span, in: original) else { return "<recovery phrase, \(listedCount) words, not logged>" }
        var out = original
        out.replaceSubrange(r, with: "<recovery phrase, \(listedCount) words, not logged>")
        return out
    }

    /// (outside audit #3, Android M11 parity) A line as it reads: compatibility letters as their plain ones (NFKC: a fullwidth
    /// ｌｅｇａｌ is legal) and no invisible format characters (\p{Cf}: a zero-width space inside each word), so a phrase or a
    /// key written to slip past the shapes below is read as it shows.
    static func plainForm(_ line: String) -> String {
        let folded = line.precomposedStringWithCompatibilityMapping
        guard folded.unicodeScalars.contains(where: { $0.properties.generalCategory == .format }) else { return folded }
        return String(String.UnicodeScalarView(folded.unicodeScalars.filter { $0.properties.generalCategory != .format }))
    }

    static func redact(_ line: String) -> String {
        var out = redactDenseLine(redactPhrases(plainForm(line)))
        for (pattern, what) in secrets {
            let full = NSRange(out.startIndex..., in: out)
            // back to front, so an earlier replacement cannot move a later range
            for m in pattern.matches(in: out, range: full).reversed() {
                guard let r = Range(m.range, in: out) else { continue }
                out.replaceSubrange(r, with: "<\(what), \(m.range.length) chars, not logged>")
            }
        }
        return out
    }

    // MARK: The last-run record (outside audit #3, as Android's r3-lastrun)

    /* The kept lines that may name a mint or an amount: the page writes them into its tap and payment lines
     * (`'[foxy] tap: they offer ' + q.sats + ' sats'`, `'… carried from ' + body.mint`, `'… claimed late: ' + said(got)`), and
     * a `[tap] ` line may quote the other phone's words. The last-run record (FieldLog, Library/Caches/foxy-lastrun.log)
     * promises no mint, no amount and no token, so outside a Debug build these are kept with every address and host
     * `<host>` and every figure `#` that is not a time, a size, a signal, a share or a code. Fail closed: a figure the rules
     * do not know goes, and so does any figure money's words follow. Free text reaches these lines (an error's message, the
     * other phone's words), so the rules read it as text, not as the app's own phrasing. */
    static let lastRunScrubbed = ["[tap] ", "[foxy] tap:", "[foxy] pay steps:", "[foxy] a request was paid",
                                  "[foxy] a payment for a request"]

    private static func rx(_ p: String, _ o: NSRegularExpression.Options = []) -> NSRegularExpression {
        try! NSRegularExpression(pattern: p, options: o)
    }
    /// An address with a scheme: a mint's URL, path and all.
    private static let addressShape = rx("\\b[A-Za-z][A-Za-z0-9+.-]*://[^\\s'\"<>),;]+")
    /// A host named bare (`mint.example.com`, `my_mint.example.com:3338`): labels and a top-level name of letters.
    private static let hostShape = rx("(?<![A-Za-z0-9@._-])(?:[A-Za-z0-9_](?:[A-Za-z0-9_-]{0,61}[A-Za-z0-9_])?\\.)+[A-Za-z]{2,63}(?::[0-9]{1,5})?(?:/[^\\s'\"<>),;]*)?(?![A-Za-z0-9_-])")
    /// A host with no dot but a port (`localhost:3338`); not a JSON key (`"code":402`).
    private static let portHostShape = rx("(?<![A-Za-z0-9@._\"-])[A-Za-z][A-Za-z0-9_-]*:[0-9]{1,5}(?![0-9])")
    /// An IPv6 address, bracketed or not, with its port: taken only with `::` or a hex letter in it.
    private static let ipv6Shape = rx("\\[?(?<![A-Za-z0-9:])(?:[0-9A-Fa-f]{0,4}:){2,7}[0-9A-Fa-f]{0,4}(?![A-Za-z0-9:])\\]?(?::[0-9]{1,5})?")
    /// A digit of any script but ASCII's (`٢`, `２`): a figure all the same.
    private static let otherDigits = rx("[\\p{Nd}&&[^0-9]]+")
    /// A figure: `21009`, `21,009`, `210.09`, and one written straight after a word (`air21009`).
    private static let figureShape = rx("(?<![0-9_.,])[0-9]+(?:[.,][0-9]+)*")
    private static let money = "(?:m?sats?\\b|m?sat\\b|btc\\b|bitcoin|\\$|cents?\\b|usd\\b|dollars?\\b|eur\\b|euros?\\b|₿|¢)"
    /// What a figure kept is followed by: a time, a size, a signal or a share, and not then money (`21009 bytes sats`).
    private static let figureKeptBefore = rx("^\\s?(?:ms\\b|s\\b|seconds?\\b|minutes?\\b|dBm\\b|bytes?\\b|%)(?!\\s*(?:of\\s+)?" + money + ")", [.caseInsensitive])
    /// ... or preceded by an error, a status, a code or a version, and not followed by money (`error 21009 sats`).
    private static let figureKeptAfter = rx("(?:error|status|code|\"code\":|answered|version|API)\\s?$")
    private static let moneyNext = rx("^\\s*" + money, [.caseInsensitive])

    private static func replacing(_ r: NSRegularExpression, in s: String, with t: String) -> String {
        r.stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: t)
    }

    /// A kept line as the last-run record holds it outside a Debug build (see above); any other line as it is.
    static func forLastRun(_ text: String) -> String {
        guard lastRunScrubbed.contains(where: { text.contains($0) }) else { return text }
        var out = replacing(addressShape, in: text, with: "<host>")
        out = replacing(hostShape, in: out, with: "<host>")
        let v6 = out as NSString
        var pieces = ""
        var last = 0
        for m in ipv6Shape.matches(in: out, range: NSRange(location: 0, length: v6.length)) {
            let value = v6.substring(with: m.range)
            guard value.contains("::") || value.contains(where: { "abcdefABCDEF".contains($0) }) else { continue }
            pieces += v6.substring(with: NSRange(location: last, length: m.range.location - last)) + "<host>"
            last = m.range.location + m.range.length
        }
        out = pieces + v6.substring(from: last)
        out = replacing(portHostShape, in: out, with: "<host>")
        out = replacing(otherDigits, in: out, with: "#")
        let ns = out as NSString
        var result = ""
        var at = 0
        for m in figureShape.matches(in: out, range: NSRange(location: 0, length: ns.length)) {
            let end = m.range.location + m.range.length
            let after = ns.substring(with: NSRange(location: end, length: min(ns.length - end, 24)))
            let from = max(0, m.range.location - 12)
            let before = ns.substring(with: NSRange(location: from, length: m.range.location - from))
            func holds(_ r: NSRegularExpression, _ s: String) -> Bool { r.firstMatch(in: s, range: NSRange(location: 0, length: (s as NSString).length)) != nil }
            let kept = holds(figureKeptBefore, after) || (holds(figureKeptAfter, before) && !holds(moneyNext, after))
            result += ns.substring(with: NSRange(location: at, length: m.range.location - at)) + (kept ? ns.substring(with: m.range) : "#")
            at = end
        }
        return result + ns.substring(from: at)
    }

    /// A row of an earlier run's record read back: as this build keeps it (`kept`: whether this build keeps such a line at
    /// all), cleaned outside a Debug build, or nil where it is no longer kept. A record an earlier build saved, amounts and
    /// all, never comes back whole.
    static func lastRunRow(_ text: String, kept: Bool, debug: Bool = false) -> String? {
        if debug { return text }
        guard kept else { return nil }
        return forLastRun(text)
    }
}
