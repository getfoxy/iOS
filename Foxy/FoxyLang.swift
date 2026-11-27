import Foundation

/// Active UI language for native iOS screens, alerts, and Face ID prompts.
///
/// Follows the iOS per-app language by default (`auto`), or honors an explicit
/// override synced passively from `FoxyStore` (`foxy.lang`) through `StoreLangLink`.
/// Translations load dynamically from `<code >.lproj/Localizable.strings`, so
/// adding languages requires zero monolithic Swift dictionaries.
///
/// Pure Foundation so both the app target and `tools/nativetests` share one file.
public enum FoxyLang {

    public static let supportedCodes: [String] = [
        "en", "es", "pt-BR", "pt-PT", "fr", "it", "de", "nl",
        "ru", "uk", "pl", "cs", "sv", "fi",
        "ha", "yo", "ig", "af", "zu", "xh", "sw",
        "ja", "ko", "zh-Hans", "vi", "th", "km",
        "hi", "id", "ms", "tl", "tr",
        "ar", "fa", "ur",
    ]

    public static let rtlCodes: Set<String> = ["ar", "fa", "ur"]

    private static let byLower: [String: String] = {
        var out: [String: String] = [:]
        for c in supportedCodes { out[c.lowercased()] = c }
        return out
    }()

    private struct Table {
        let exact: [String: String]
        let normalized: [String: String]
        /// The page's joined lines (`pat.g.<English with {0}>`, written by tools/i18n/extract.js): each key is its own
        /// English template, cut at its values, longest first.
        var generated: [(key: String, pieces: [String])] = []
    }

    private static let lock = NSLock()
    private static var overrideCode: String?
    private static var _osLanguageForTesting: String?
    private static var _osLanguagesForTesting: [String]?
    private static var _resourceRootForTesting: URL?
    private static var cache: [String: Table] = [:]

    /// Test seam: forces the OS language reported in `auto` mode.
    public static var osLanguageForTesting: String? {
        get { lock.lock(); defer { lock.unlock() }; return _osLanguageForTesting }
        set { lock.lock(); defer { lock.unlock() }; _osLanguageForTesting = newValue }
    }

    /// Test seam: forces the preferred OS languages list reported in `auto` mode.
    public static var osLanguagesForTesting: [String]? {
        get { lock.lock(); defer { lock.unlock() }; return _osLanguagesForTesting }
        set { lock.lock(); defer { lock.unlock() }; _osLanguagesForTesting = newValue }
    }

    /// Test seam: directory containing `<code >.lproj/Localizable.strings` when running outside an `.app` bundle.
    public static var resourceRootForTesting: URL? {
        get { lock.lock(); defer { lock.unlock() }; return _resourceRootForTesting }
        set {
            lock.lock(); defer { lock.unlock() }
            _resourceRootForTesting = newValue
            cache.removeAll()
        }
    }

    /// Resolves any BCP-47 / Apple language identifier to a supported Foxy language code (or `"en"`).
    public static func resolveCode(_ raw: String?) -> String {
        guard let raw else { return "en" }
        let tag = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "_", with: "-")
            .lowercased()
        if tag.isEmpty { return "en" }
        if let exact = byLower[tag] { return exact }
        if tag == "pt-pt" || tag == "pt-ao" || tag == "pt-mz" || tag == "pt-cv"
            || tag == "pt-gw" || tag == "pt-st" || tag == "pt-tl" { return "pt-PT" }
        if tag == "pt" || tag.hasPrefix("pt-") { return "pt-BR" }
        if tag == "zh-hans" || tag.hasPrefix("zh-hans-") || tag == "zh-cn"
            || tag == "zh-sg" || tag == "zh" { return "zh-Hans" }
        if tag == "fil" || tag.hasPrefix("fil-") { return "tl" }
        if tag == "in" || tag.hasPrefix("in-") { return "id" }
        if tag == "per" || tag.hasPrefix("per-") { return "fa" }
        if let primary = tag.split(separator: "-").first.map(String.init),
           let mapped = byLower[primary] {
            return mapped
        }
        return "en"
    }

    /// Whether translations for `code` are bundled (`"en"` is always available).
    public static func isAvailable(_ code: String) -> Bool {
        if code == "en" { return true }
        return loadTable(for: code) != nil
    }

    /// Updates the in-memory language override from `foxy.lang` (`nil` / `"auto"` restores auto).
    public static func setOverride(_ raw: String?) {
        guard let raw else {
            lock.lock(); overrideCode = nil; lock.unlock()
            return
        }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if trimmed.isEmpty || trimmed == "auto" {
            lock.lock(); overrideCode = nil; lock.unlock()
            return
        }
        let resolved = resolveCode(raw)
        if resolved == "en" && !trimmed.hasPrefix("en") {
            lock.lock(); overrideCode = nil; lock.unlock()
            return
        }
        let ok = isAvailable(resolved)
        lock.lock()
        overrideCode = ok ? resolved : nil
        lock.unlock()
    }

    /// Current stored mode: `"auto"` or an explicit language code.
    public static var mode: String {
        lock.lock()
        defer { lock.unlock() }
        return overrideCode ?? "auto"
    }

    /// Active resolved language code (only returns a non-`"en"` code when its `.lproj` bundle exists).
    public static var currentCode: String {
        lock.lock()
        let ov = overrideCode
        let testList = _osLanguagesForTesting
        let testOs = _osLanguageForTesting
        lock.unlock()
        if let ov {
            return isAvailable(ov) ? ov : "en"
        }
        let prefs: [String]
        if let testList {
            prefs = testList
        } else if let testOs {
            prefs = [testOs]
        } else {
            prefs = Locale.preferredLanguages
        }
        for pref in prefs {
            let low = pref.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if low.isEmpty { continue }
            let resolved = resolveCode(pref)
            if resolved == "en" && !low.hasPrefix("en") { continue }
            if isAvailable(resolved) {
                return resolved
            }
        }
        return "en"
    }

    /// Whether the active language reads right-to-left (`ar`, `fa`, `ur`).
    public static var isRTL: Bool {
        rtlCodes.contains(currentCode)
    }

    /// Localized notice clarifying that BIP-39 12-word recovery phrases are always English (empty in English).
    public static var seedWordsAreEnglishNotice: String {
        let code = currentCode
        guard code != "en" else { return "" }
        guard let table = loadTable(for: code) else { return "" }
        return table.exact["meta.seed_words_english"] ?? ""
    }

    /// Translates a native UI string into the active language, passing English through unchanged.
    public static func t(_ english: String) -> String {
        let code = currentCode
        guard code != "en", !english.isEmpty else { return english }
        guard let table = loadTable(for: code) else { return english }
        return translate(english, table: table)
    }

    // MARK: - Table loading

    private static func loadTable(for code: String) -> Table? {
        lock.lock()
        if let hit = cache[code] {
            lock.unlock()
            return hit
        }
        let testRoot = _resourceRootForTesting
        lock.unlock()

        let url: URL?
        if let testRoot {
            let candidate = testRoot.appendingPathComponent("\(code).lproj/Localizable.strings")
            url = FileManager.default.fileExists(atPath: candidate.path) ? candidate : nil
        } else {
            url = Bundle.main.url(forResource: "Localizable", withExtension: "strings", subdirectory: "\(code).lproj")
                ?? Bundle.main.resourceURL?.appendingPathComponent("\(code).lproj/Localizable.strings")
        }
        guard let fileURL = url,
              let dict = NSDictionary(contentsOf: fileURL) as? [String: String] else {
            return nil
        }
        var norm: [String: String] = [:]
        norm.reserveCapacity(dict.count)
        for (k, v) in dict {
            norm[normalize(k)] = v
        }
        var table = Table(exact: dict, normalized: norm)
        table.generated = dict.keys.filter { $0.hasPrefix(generatedPrefix) }
            .compactMap { key -> (key: String, pieces: [String])? in
                let pieces = templatePieces(normalize(String(key.dropFirst(generatedPrefix.count))))
                return pieces.count >= 2 ? (key: key, pieces: pieces) : nil
            }
            .sorted { $0.pieces.joined().count != $1.pieces.joined().count ? $0.pieces.joined().count > $1.pieces.joined().count : $0.key < $1.key }
        lock.lock()
        cache[code] = table
        lock.unlock()
        return table
    }

    private static func normalize(_ s: String) -> String {
        s.replacingOccurrences(of: "\u{2018}", with: "'")
         .replacingOccurrences(of: "\u{2019}", with: "'")
         .replacingOccurrences(of: "...", with: "\u{2026}")
    }

    // Single-pass placeholder substitution so an argument containing "{1}" is never re-expanded.
    private static func format(_ key: String, _ args: [String], table: Table) -> String? {
        guard let tpl = table.exact[key] else { return nil }
        var out = ""
        out.reserveCapacity(tpl.count + 16)
        var i = tpl.startIndex
        while i < tpl.endIndex {
            if tpl[i] == "{" {
                let next = tpl.index(after: i)
                var j = next
                while j < tpl.endIndex && tpl[j].isNumber {
                    j = tpl.index(after: j)
                }
                if j > next, j < tpl.endIndex, tpl[j] == "}",
                   let idx = Int(tpl[next..<j]) {
                    if idx >= 0 && idx < args.count {
                        out.append(args[idx])
                    }
                    i = tpl.index(after: j)
                    continue
                }
            }
            out.append(tpl[i])
            i = tpl.index(after: i)
        }
        return out
    }

    // MARK: - Translation & patterns

    private static func translate(_ s: String, table: Table) -> String {
        if let hit = translateSingle(s, table: table) { return hit }
        if s.contains("\n\n") {
            let parts = s.components(separatedBy: "\n\n")
            let mapped = parts.map { translate($0, table: table) }
            if mapped != parts { return mapped.joined(separator: "\n\n") }
        }
        if s.contains("\n") {
            let parts = s.components(separatedBy: "\n")
            let mapped = parts.map { translate($0, table: table) }
            if mapped != parts { return mapped.joined(separator: "\n") }
        }
        return s
    }

    private static func translateSingle(_ s: String, table: Table) -> String? {
        if let exact = table.exact[s] { return exact }
        let nk = normalize(s)
        if let exact = table.normalized[nk] { return exact }
        return matchPattern(nk, table: table)
    }

    private static func matchPattern(_ s: String, table: Table) -> String? {
        // 1. No-passcode seed alert suffix: preserve and translate the full base warning + suffix.
        let noPassMarker = "This iPhone has no passcode, so nothing else will be asked before the seed is "
        if let markerRange = s.range(of: noPassMarker) {
            let base = String(s[..<markerRange.lowerBound]).trimmingCharacters(in: .whitespaces)
            let tail = String(s[markerRange.upperBound...])
            let key: String? = tail == "replaced." ? "pat.no_passcode_replaced"
                : tail == "saved." ? "pat.no_passcode_saved"
                : tail == "deleted." ? "pat.no_passcode_deleted"
                : nil
            if let key, let noteTx = table.exact[key] {
                if base.isEmpty { return noteTx }
                let baseTx = translate(base, table: table)
                return baseTx + " " + noteTx
            }
        }

        // 2. NUT-13 card subject prefix + trailing sentence(s): translate both without dropping the subject.
        if let split = splitCardSubject(s) {
            let subjectTx = translateSingle(split.subject, table: table) ?? split.subject
            let restTx = translateCardSentences(split.rest, table: table)
            return subjectTx + " " + restTx
        }

        // 3. "Allow Foxy to contact <host>?"
        if s.hasPrefix("Allow Foxy to contact "), s.hasSuffix("?") {
            let host = String(s.dropFirst("Allow Foxy to contact ".count).dropLast())
            return format("pat.allow_host", [host], table: table)
        }

        // 4. HostApprovals alert body
        if s.hasPrefix("Foxy has not contacted this address before."),
           let marker = s.range(of: "such as pay."),
           s.hasSuffix(".") {
            let host = String(s[marker.upperBound...].dropLast())
            return format("pat.host_approval_body", [host], table: table)
        }

        // 5. "SCANNING 42%\nKeep the camera on the code"
        if s.hasPrefix("SCANNING "), s.contains("%\nKeep the camera on the code") {
            let pct = String(s.dropFirst("SCANNING ".count).prefix { $0.isNumber })
            return format("pat.scanning_pct", [pct], table: table)
        }

        // 6. Seed screen word labels & errors
        if s.hasPrefix("Word "), !s.contains(" is not "), let n = Int(s.dropFirst("Word ".count)) {
            return format("pat.word_n", [String(n)], table: table)
        }
        if s.hasPrefix("That is not word "), s.hasSuffix(". Start again.") {
            let num = String(s.dropFirst("That is not word ".count).dropLast(". Start again.".count))
            return format("pat.not_word_n", [num], table: table)
        }
        if s.hasPrefix("Word "), s.hasSuffix(" is not one of the 2048 seed words.") {
            let num = String(s.dropFirst("Word ".count).dropLast(" is not one of the 2048 seed words.".count))
            return format("pat.word_invalid_n", [num], table: table)
        }

        // 7. Standalone card subject sentence
        if s.hasPrefix("The card whose key begins "), s.hasSuffix(".") {
            let prefix = String(s.dropFirst("The card whose key begins ".count).dropLast())
            return format("pat.card_key_begins", [prefix], table: table)
        }

        // 8. Individual NUT-13 card action sentences
        if let cardSentence = matchCardSentence(s, table: table) {
            return cardSentence
        }

        // 9. StoreLaunch leave-behind alerts (preserving build name, end date, and optional hosts)
        if s.hasPrefix("Leave "), s.hasSuffix(" in the previous version?") {
            let list = String(s.dropFirst("Leave ".count).dropLast(" in the previous version?".count))
            return format("pat.leave_prev_title", [list], table: table)
        }
        if s.hasPrefix("4. Install "), s.hasSuffix(".") {
            let build = String(s.dropFirst("4. Install ".count).dropLast())
            return format("pat.install_build", [build], table: table)
        }
        if let opens = matchOpensWithout(s, table: table) {
            return opens
        }
        if let joined = matchGenerated(s, table: table) {
            return joined
        }

        return nil
    }

    // MARK: - Generated patterns (the page's joined lines)

    static let generatedPrefix = "pat.g."

    /// "Hold to pay {0}" -> ["Hold to pay ", ""]: the words between the values, one more than there are values.
    static func templatePieces(_ tpl: String) -> [String] {
        var pieces: [String] = []
        var cur = ""
        var i = tpl.startIndex
        while i < tpl.endIndex {
            if tpl[i] == "{" {
                var j = tpl.index(after: i)
                var digits = 0
                while j < tpl.endIndex, tpl[j].isNumber { j = tpl.index(after: j); digits += 1 }
                if digits > 0, j < tpl.endIndex, tpl[j] == "}" {
                    pieces.append(cur); cur = ""
                    i = tpl.index(after: j)
                    continue
                }
            }
            cur.append(tpl[i])
            i = tpl.index(after: i)
        }
        pieces.append(cur)
        return pieces
    }

    /// The values of `s` read against a template's pieces, or nil when it does not fit (each value is at least one character).
    static func capture(_ s: String, _ pieces: [String]) -> [String]? {
        guard pieces.count >= 2, let first = pieces.first, let last = pieces.last,
              s.hasPrefix(first), s.hasSuffix(last), s.count > first.count + last.count else { return nil }
        let end = s.index(s.endIndex, offsetBy: -last.count)
        var at = s.index(s.startIndex, offsetBy: first.count)
        var values: [String] = []
        for piece in pieces.dropFirst().dropLast() {
            guard !piece.isEmpty, at < end, let r = s.range(of: piece, range: s.index(after: at)..<end) else { return nil }
            values.append(String(s[at..<r.lowerBound]))
            at = r.upperBound
        }
        guard at < end else { return nil }
        values.append(String(s[at..<end]))
        return values
    }

    /// A joined line of the page's (the card-tap sheet's "Hold to pay $ 5.00"): its translation, with each value put in as it is,
    /// or as Foxy's own word where the table has one, and isolated in a right-to-left language so an amount keeps its direction.
    private static func matchGenerated(_ s: String, table: Table) -> String? {
        for g in table.generated {
            guard let values = capture(s, g.pieces) else { continue }
            let shown = values.map { v -> String in
                let t = table.exact[v] ?? table.normalized[normalize(v)] ?? v
                return isRTL ? "\u{2068}" + t + "\u{2069}" : t
            }
            if let out = format(g.key, shown, table: table) { return out }
        }
        return nil
    }

    private static func splitCardSubject(_ s: String) -> (subject: String, rest: String)? {
        let nextPrefix = "The next card held to this phone. "
        if s.hasPrefix(nextPrefix) {
            return ("The next card held to this phone.", String(s.dropFirst(nextPrefix.count)))
        }
        let keyPrefix = "The card whose key begins "
        if s.hasPrefix(keyPrefix),
           let dotSpace = s.range(of: ". ", range: s.index(s.startIndex, offsetBy: keyPrefix.count)..<s.endIndex) {
            let subject = String(s[...dotSpace.lowerBound])
            let rest = String(s[dotSpace.upperBound...])
            return (subject, rest)
        }
        return nil
    }

    private static func translateCardSentences(_ rest: String, table: Table) -> String {
        if let exact = table.exact[rest] { return exact }
        let nk = normalize(rest)
        if let exact = table.normalized[nk] { return exact }
        // Split on ". " sentence boundaries while keeping trailing "." on each sentence
        var sentences: [String] = []
        var cursor = rest.startIndex
        while let r = rest.range(of: ". ", range: cursor..<rest.endIndex) {
            sentences.append(String(rest[cursor...r.lowerBound]))
            cursor = r.upperBound
        }
        if cursor < rest.endIndex {
            sentences.append(String(rest[cursor..<rest.endIndex]))
        }
        if sentences.count > 1 {
            return sentences.map { translateSingle($0, table: table) ?? $0 }.joined(separator: " ")
        }
        return translateSingle(rest, table: table) ?? rest
    }

    private static func matchCardSentence(_ s: String, table: Table) -> String? {
        if s.hasPrefix("Its PIN becomes the "),
           s.hasSuffix("-digit PIN just typed on this phone, and the PIN it has now stops working.") {
            let digits = String(s.dropFirst("Its PIN becomes the ".count).prefix { $0.isNumber })
            return format("pat.card_pin_change", [digits], table: table)
        }
        let ratePrefix = "It'll count one bitcoin as "
        let rateSuffix = " when it checks a payment against its limits."
        if s.hasPrefix(ratePrefix), s.hasSuffix(rateSuffix) {
            let amount = String(s.dropFirst(ratePrefix.count).dropLast(rateSuffix.count))
            if !amount.contains(". ") {
                return format("pat.card_rate_words", [amount], table: table)
            }
        }
        if s.hasPrefix("Its daily limit changes to "), s.hasSuffix(".") {
            let amt = String(s.dropFirst("Its daily limit changes to ".count).dropLast())
            if !amt.contains(". ") {
                return format("pat.card_limit_day", [amt], table: table)
            }
        }
        if s.hasPrefix("Its limit on one payment changes to "), s.hasSuffix(".") {
            let amt = String(s.dropFirst("Its limit on one payment changes to ".count).dropLast())
            if !amt.contains(". ") {
                return format("pat.card_limit_tap", [amt], table: table)
            }
        }
        if s.hasPrefix("Its allowance without a PIN changes to "), s.hasSuffix(".") {
            let amt = String(s.dropFirst("Its allowance without a PIN changes to ".count).dropLast())
            if !amt.contains(". ") {
                return format("pat.card_limit_nopin", [amt], table: table)
            }
        }
        let offOneSuffix = " is taken off: no limit, so the card pays any amount there without this phone."
        let offManySuffix = " are taken off: no limit, so the card pays any amount there without this phone."
        if s.hasSuffix(offOneSuffix) || s.hasSuffix(offManySuffix) {
            let many = s.hasSuffix(offManySuffix)
            let suffix = many ? offManySuffix : offOneSuffix
            let rawList = String(s.dropLast(suffix.count))
            if !rawList.contains(". ") {
                let key = many ? "pat.card_limit_off_many" : "pat.card_limit_off_one"
                var txList = translateCardFigureList(rawList, table: table)
                if let tpl = table.exact[key], tpl.hasPrefix("{0}"), let first = txList.first {
                    txList = String(first).uppercased() + String(txList.dropFirst())
                }
                return format(key, [txList], table: table)
            }
        }
        let ownerPrefix = "From then on it takes orders only from the wallet whose key begins "
        let ownerSuffix = ", and no longer from this phone."
        if s.hasPrefix(ownerPrefix), s.hasSuffix(ownerSuffix) {
            let hex = String(s.dropFirst(ownerPrefix.count).dropLast(ownerSuffix.count))
            return format("pat.card_set_owner", [hex], table: table)
        }
        let mintPrefix = "It will hold "
        let mintMid = " at "
        let mintSuffix = ", and money it cannot spend goes back to this phone's own key."
        if s.hasPrefix(mintPrefix), s.hasSuffix(mintSuffix) {
            let inner = String(s.dropFirst(mintPrefix.count).dropLast(mintSuffix.count))
            if let midRange = inner.range(of: mintMid) {
                let holdsRaw = String(inner[..<midRange.lowerBound])
                let mint = String(inner[midRange.upperBound...])
                let holdsTx = table.exact[holdsRaw] ?? holdsRaw
                return format("pat.card_set_mint", [holdsTx, mint], table: table)
            }
        }
        let chPrefix = "The change it is owed under opening "
        let chSuffix = " is given up for good."
        if s.hasPrefix(chPrefix), s.hasSuffix(chSuffix) {
            let opening = String(s.dropFirst(chPrefix.count).dropLast(chSuffix.count))
            return format("pat.card_give_up_change", [opening], table: table)
        }
        return nil
    }

    /// Translates NUT-13 figure names joined as "a", "a and b", or "a, b and c".
    private static func translateCardFigureList(_ raw: String, table: Table) -> String {
        guard !raw.isEmpty else { return raw }
        let lowered = String(raw.prefix(1)).lowercased() + String(raw.dropFirst())
        var items: [String] = []
        if let andRange = lowered.range(of: " and ", options: .backwards) {
            let head = String(lowered[..<andRange.lowerBound])
            let tail = String(lowered[andRange.upperBound...])
            items = head.components(separatedBy: ", ") + [tail]
        } else {
            items = [lowered]
        }
        let mapped = items.map { item -> String in
            let trimmed = item.trimmingCharacters(in: .whitespaces)
            return table.exact[trimmed] ?? trimmed
        }
        if mapped.count == 1 { return mapped[0] }
        if mapped.count == 2 {
            return format("pat.list_two", mapped, table: table) ?? mapped.joined(separator: ", ")
        }
        if mapped.count == 3 {
            return format("pat.list_three", mapped, table: table) ?? mapped.joined(separator: ", ")
        }
        return mapped.joined(separator: ", ")
    }

    private static func matchOpensWithout(_ s: String, table: Table) -> String? {
        let prefix = "Foxy opens without "
        guard s.hasPrefix(prefix) else { return nil }
        let body = String(s.dropFirst(prefix.count))
        // Variant 1: "Foxy opens without <it|them> and asks <hosts> again, at most once a day. You can go back for <it|them> in <build> until <date>."
        if let asksRange = body.range(of: " and asks "),
           let dayRange = body.range(of: " again, at most once a day. You can go back for ", range: asksRange.upperBound..<body.endIndex),
           let inRange = body.range(of: " in ", range: dayRange.upperBound..<body.endIndex),
           let untilRange = body.range(of: " until ", range: inRange.upperBound..<body.endIndex),
           body.hasSuffix(".") {
            let left = String(body[..<asksRange.lowerBound])
            guard left == "it" || left == "them" else { return nil }
            let hosts = String(body[asksRange.upperBound..<dayRange.lowerBound])
            let build = String(body[inRange.upperBound..<untilRange.lowerBound])
            let date = String(body[untilRange.upperBound...].dropLast())
            let key = left == "them" ? "pat.opens_without_asks_many" : "pat.opens_without_asks_one"
            return format(key, [hosts, build, date], table: table)
        }
        // Variant 2: "Foxy opens without <it|them>. You can go back for <it|them> in <build> until <date>. After that, you can't."
        let afterTail = ". After that, you can't."
        if let goBackRange = body.range(of: ". You can go back for "),
           let inRange = body.range(of: " in ", range: goBackRange.upperBound..<body.endIndex),
           let untilRange = body.range(of: " until ", range: inRange.upperBound..<body.endIndex),
           body.hasSuffix(afterTail) {
            let it = String(body[..<goBackRange.lowerBound])
            guard it == "it" || it == "them" else { return nil }
            let build = String(body[inRange.upperBound..<untilRange.lowerBound])
            let date = String(body[untilRange.upperBound...].dropLast(afterTail.count))
            let key = it == "them" ? "pat.opens_without_many" : "pat.opens_without_one"
            return format(key, [build, date], table: table)
        }
        return nil
    }
}
