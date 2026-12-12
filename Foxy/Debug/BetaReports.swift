import Foundation
import CryptoKit

/* Beta reports: how long Foxy's steps take and whether they worked, sent home
 * while Foxy is in testing, and nothing else (docs/BETA-REPORTS.md).
 *
 * Privacy is the whole of the design, so the rules are here in code rather than
 * in anyone's care:
 *
 *   - A fixed list of fields, and every value is one of a fixed list of words or
 *     a number this file bands or rounds. A field not on the list, or a value
 *     not on its list, drops the whole event: there is no free text anywhere, so
 *     an amount, a mint's address, a key, a token, an invoice, a name or an
 *     error message has nowhere to go (`BetaEvent.make`).
 *   - Beta builds only (`BetaGate`). Anywhere else nothing is kept, the file is
 *     deleted, and nothing is sent.
 *   - Nothing is kept before the person has seen the notice, and turning the
 *     switch off deletes everything waiting at once.
 *   - Kept in its own small file, never the wallet's store, at most `capacity`
 *     events; the oldest go first.
 *   - Sent only to an onion address (`destinationURL`), through the transport the
 *     app gives, which is Tor's own port and nothing else (OnionPost). There is
 *     no clear-net way out of this file. `destination` is empty until the
 *     collector exists, and with it empty nothing is ever sent.
 *   - Sent late: an event waits a random one to six hours past its hour. A
 *     batch is padded to 4 KB or 16 KB, with a fresh random batch number and a
 *     tag that changes every week, and goes at most once in `spacing` (five
 *     minutes) and `perClockHour` times a clock hour: twenty seconds after Foxy
 *     comes to the front, or as Foxy is put away (Build 32, the keeper's
 *     2026-12-04 decision). The batch is made ahead (`prepare`), so the send
 *     itself is a connection and a post.
 *
 * Foundation and CryptoKit only, so tools/nativetests can build it as a module
 * of its own (FoxyBetaReports) and hold it to these rules on a Mac. The app's
 * side (which build this is, the phone, Tor) is BetaReportsApp.swift. */

/// Whether this build may keep or send beta reports at all.
enum BetaGate {
    /// A TestFlight or Xcode install's receipt is named `sandboxReceipt`; an App
    /// Store install's is `receipt`. Only the first is beta. This is the whole gate:
    /// BetaReportsApp.swift also checks a FOXY_APP_STORE compilation condition,
    /// but no build sets it.
    static func allows(receiptName: String?) -> Bool {
        receiptName == "sandboxReceipt"
    }
}

/// The fixed lists. Anything not named here is refused, by the app and by the
/// collector (docs/BETA-REPORTS.md holds the same lists for the server).
enum BetaSchema {
    static let version = 1

    /// Named steps of Foxy's own code.
    static let steps: Set<String> = [
        // launch and the page
        "app.launch.home", "app.page.reload",
        // Tor
        "tor.bootstrap", "tor.return",
        // a mint request, by what it asks (`mintStep`)
        "mint.info", "mint.keys", "mint.keysets", "mint.swap", "mint.checkstate", "mint.restore",
        "mint.quote.mint", "mint.mint", "mint.quote.melt", "mint.melt", "mint.other",
        // the newest block, the price
        "clock.header", "price.fetch",
        // a card held to the phone
        "card.setup", "card.load.write", "card.pay.sign", "card.read",
        // tap to pay over Bluetooth
        "tap.ble.deliver",
        // (Build 32) whole payments, end to end: a tap payment to PAID, a Lightning receive from its request to the money
        // in (with the quote checks it took), a card payment and a card pickup from the first tap to done (with the sheets
        // and taps), and a delivery by Ecash ID or printed code from sent to received (with the relays that answered)
        "pay.tap", "receive.ln", "card.pay", "card.pickup", "deliver.id", "deliver.qr",
        // (Build 32) a request raced on two copies: which copy won (`race.*`) and the time racing saved (`saved`)
        "mint.race",
        // (Build 32) one payment's writes to the native store: how many (`writes`) and their time in all
        "store.write",
        // (Build 33, field testers) time on a screen and how it was left (`screen`, `nav.back`/`nav.on`); a payment taken with no route,
        // from taken to cleared (`offline.*`, `days`); a restore's look for money, and whether all of it answered (`restore.*`); FIND LOST
        // MONEY's outcome (`path`, `answer`); REPORT A PROBLEM sent or not; wrong PINs before the lock opened or shut (`tries`)
        "screen.view", "pay.offline", "restore.scan", "help.find", "help.report", "pin.wrong",
        // (Build 34) SOMETHING NEW's background run: woke, checked, found or not (`code`), its time, cut by the limit (`outcome`)
        "notify.check",
    ]

    /// ok, refused (the other side said no), failed (no answer, or a broken
    /// one), cut (cut short: put away, cancelled, the card taken off).
    static let outcomes: Set<String> = ["ok", "refused", "failed", "cut"]

    /// HTTP statuses, a card's status words, and named errors. Never an error's text.
    static let codes: Set<String> = [
        "http.200", "http.201", "http.204", "http.400", "http.401", "http.403", "http.404", "http.408",
        "http.409", "http.413", "http.422", "http.429", "http.500", "http.502", "http.503", "http.504",
        "http.other",
        "sw.9000", "sw.6300", "sw.6700", "sw.6982", "sw.6983", "sw.6984", "sw.6985", "sw.6986",
        "sw.6A80", "sw.6A82", "sw.6A84", "sw.6A86", "sw.6A88", "sw.6D00", "sw.6E00", "sw.6F00", "sw.other",
        "timeout", "cancelled", "no_stream", "connection_lost", "offline", "no_connection", "no_such_host",
        "tls", "bad_answer", "too_large", "no_route", "put_away",
        "nfc.session_ended", "nfc.lost", "nfc.refused", "ble.none", "ble.lost",
        "via.direct", "via.bridge", "via.orbot",
        // (Build 32) which copy of a raced request won: the first, the twin beside it, or the second sent after a wait
        "race.first", "race.twin", "race.second",
        // (Build 33) a screen left by turning back, or by going on; an offline payment locked to this phone or taken on trust; a
        // restore whose every mint answered, some, or none
        "nav.back", "nav.on", "offline.locked", "offline.trusted", "restore.all", "restore.part", "restore.none",
        // (Build 33) a receive whose claim's answer was lost, brought back from its counters (`receive.ln`)
        "recovered",
        // (Build 34) what SOMETHING NEW's run came to (it only looks): found something, nothing; or, with no page to ask, what the
        // look at the Ecash ID's inbox alone found
        "new.found", "new.none", "new.peek.found", "new.peek.none",
        // (Build 34, wake-collect) an invoice collected from what was made ready with it; wraps or paid invoices kept for the open
        "new.collected.prepared", "new.prefetch.wraps", "new.prefetch.quotes",
        "other",
    ]

    /// The mints Foxy ships with, by name. Every other mint is "other": a mint the
    /// person added is never named.
    static let mints: Set<String> = ["forge", "minibits", "macadamia", "other"]
    static let shippedMintHosts: [String: String] = [
        "forge.flashapp.me": "forge",
        "mint.minibits.cash": "minibits",
        "mint.macadamia.cash": "macadamia",
    ]

    /// A card's software, by version family only.
    static let cards: Set<String> = ["3.3", "3.2", "3.1", "3.0", "2.3", "2.2", "2.1", "2.0", "1.x", "other"]

    /// The kind of network (NetworkKind): no carrier, no network name.
    static let nets: Set<String> = ["wifi", "cellular", "wired", "other", "none", "unknown"]

    /// Counts, each kept only as a band (`band`).
    static let countNames: Set<String> = ["pieces", "outputs", "inputs", "retries", "tries", "taps",
                                          // (Build 32)
                                          "checks", "sheets", "relays", "writes", "nudges",
                                          // (Build 33) whole days an offline payment waited, past its hour
                                          "days",
                                          // (Build 34, wake-collect) SOMETHING NEW's run: invoices collected, wraps and paid quotes kept
                                          "collected", "wraps", "quotes"]

    /// The fields an event may be given. Nothing else.
    static let eventFields: Set<String> = ["step", "ms", "outcome", "code", "counts", "mint", "card", "saved",
                                           // (Build 33) a screen's name; FIND LOST MONEY's path and answer
                                           "screen", "path", "answer"]

    /* (Build 33) The screens, by the app's own names for them (the page's `screen`), and nothing a screen shows. Any other name is
     * "other" (08j-beta.js `betaScreenName`): a new screen is never sent as its name until it is on this list. */
    static let screens: Set<String> = [
        "home", "amount", "currency", "confirm", "paid", "history", "txDetail", "contacts", "change", "walletPick", "payFrom",
        "sendHow", "sendType", "sendScan", "sendConfirm", "sendDone", "sendFail", "feeTooLow", "tokenOut", "reqOffer",
        "depConfirm", "trConfirm", "ocConfirm", "priceConfirm", "crossConfirm", "cidConfirm", "qrpConfirm", "swap", "swapConfirm",
        "swapDone", "switchMint", "newMint", "holdChoice", "importSeed", "rsConfirm", "fieldLog", "bankAsk", "bkStart",
        "spAmount", "spWays", "spShares", "spPayer", "spAssign", "spWaiting", "spAllPaid", "tillTips",
        "flashcard", "fcWelcome", "fcName", "fcLimits", "fcLimitConfirm", "fcMoveConfirm", "fcOuConfirm", "fcXlConfirm",
        "fcXmConfirm", "fcRestore", "fcSpeed", "1a", "1b", "1d", "1e", "1f",
        "findLost", "proofPay", "reportProblem",
        // (Build 33, review M2) TESTER CODE's and PAIR CODE's own screen
        "betaCode",
        // (Build 34) SEND ALL's confirmation, its PASTE AN INVOICE and its report
        "saConfirm", "saExact", "saDone",
        "other",
    ]
    /// (Build 33) FIND LOST MONEY's path: a payment in the history; sent, or supposed to be received, by Lightning, ecash, on chain or
    /// not known; or the balance seeming too low.
    static let findPaths: Set<String> = ["history", "sent.ln", "sent.ecash", "sent.onchain", "sent.unknown",
                                         "receive.ln", "receive.ecash", "receive.onchain", "receive.unknown", "low"]
    /// (Build 33) And how it ended: nothing missing; fixed by its button; a button offered and not pressed; still on its way; spent
    /// somewhere else; the change explained; a report started; left before an answer.
    static let findAnswers: Set<String> = ["settled", "fixed", "fixable", "waiting", "spent_elsewhere", "explained", "report", "left"]
    /// (Build 33) The phone's heat (ProcessInfo.thermalState), the cellular generation, and low data mode.
    static let heats: Set<String> = ["nominal", "fair", "serious", "critical"]
    static let gens: Set<String> = ["2g", "3g", "4g", "5g", "unknown"]
    /// (Build 33) Seconds since the session began are kept up to a day.
    static let longestSince = 86_400
    /* (Build 33, review M2) A tester's code and a pairing code can never be a PIN: a fixed letter (`T` for a tester's, `P` for a
     * pairing code), four characters and a check character, from an alphabet with no 0, O, 1 or I (`codeAlphabet`, 32 characters).
     * A PIN or a passcode is digits only, so it is never a code, and a code typed with one character wrong or two side by side
     * swapped fails its check (Luhn mod 32 over all five characters before it, the letter too, so a tester's code is never a
     * pairing code). Typed in a text field in SETTINGS, never on the PIN pad, and never compared with the PIN. A tester's code is
     * made by the Foxy team (FoxyBeta tools/make-tester-codes.js); a pairing code by one of the two phones (`makeCode`). The
     * collector holds every code to the same rule (FoxyBeta lib/schema.js). */
    static let codeAlphabet: [Character] = Array("23456789ABCDEFGHJKLMNPQRSTUVWXYZ")
    static let testerPrefix: Character = "T"
    static let pairPrefix: Character = "P"
    /// The characters between the letter and the check character.
    static let codeBody = 4

    /// The check character for `chars` (Luhn mod N, N = 32), or nil where one of them is off the alphabet.
    static func codeCheck(_ chars: [Character]) -> Character? {
        let n = codeAlphabet.count
        var factor = 2, sum = 0
        for c in chars.reversed() {
            guard let i = codeAlphabet.firstIndex(of: c) else { return nil }
            var addend = factor * i
            factor = factor == 2 ? 1 : 2
            addend = addend / n + addend % n
            sum += addend
        }
        return codeAlphabet[(n - sum % n) % n]
    }

    /// A code of its kind, exactly: its letter, `codeBody` characters of the alphabet, and the right check character.
    static func codeOk(_ s: String, prefix: Character) -> Bool {
        let chars = Array(s)
        guard chars.count == codeBody + 2, chars.first == prefix else { return false }
        return codeCheck(Array(chars.dropLast())) == chars.last
    }
    static func testerCodeOk(_ s: String) -> Bool { codeOk(s, prefix: testerPrefix) }
    static func pairCodeOk(_ s: String) -> Bool { codeOk(s, prefix: pairPrefix) }

    /// A new code of its kind from `codeBody` random bytes (each read mod 32, which 256 divides: no character likelier than another).
    static func makeCode(prefix: Character, random: [UInt8]) -> String? {
        guard random.count >= codeBody else { return nil }
        let body = [prefix] + random.prefix(codeBody).map { codeAlphabet[Int($0) % codeAlphabet.count] }
        guard let check = codeCheck(body) else { return nil }
        return String(body + [check])
    }

    /// (Build 33, review L2) The tester's codes are forgotten this many days after they were typed (the keeper may change it).
    static let codeKeepDays = 7
    /// (Build 33) The minute an event happened in, UTC, "2026-11-14T16:07Z": only with a tester code.
    static func minuteText(_ date: Date) -> String {
        let m = Int(floor(date.timeIntervalSince1970 / 60))
        return String(hourText(m / 60).dropLast(3)) + String(format: "%02dZ", m % 60)
    }

    /// The bridge's own fields on a page's message, which are not the event's.
    static let carrierFields: Set<String> = ["action", "id", "w", "wg", "dl"]

    /// The longest a step may be said to take: an hour.
    static let longestMs = 3_600_000

    /// A count as a band: pieces as the design has them, the rest small and capped.
    static func band(_ name: String, _ n: Int) -> String {
        if name == "pieces" {
            switch n {
            case ..<1: return "0"
            case 1...4: return "1-4"
            case 5...12: return "5-12"
            case 13...24: return "13-24"
            default: return "25+"
            }
        }
        // a payment's store writes run to a dozen (backlog 576): bands that tell 5 from 8
        if name == "writes" {
            switch n {
            case ..<1: return "0"
            case 1, 2, 3: return String(n)
            case 4...6: return "4-6"
            case 7...9: return "7-9"
            case 10...14: return "10-14"
            default: return "15+"
            }
        }
        switch n {
        case ..<1: return "0"
        case 1, 2, 3: return String(n)
        case 4...6: return "4-6"
        default: return "7+"
        }
    }
    static let bands: Set<String> = ["0", "1", "2", "3", "4-6", "7+", "1-4", "5-12", "13-24", "25+", "7-9", "10-14", "15+"]

    /// (Build 32) The time a race saved, in ms, as a band: what the winner's copy beat the first copy's answer by
    /// (the first copy's own time where it won, or never answered within the page's wait).
    static func savedBand(_ ms: Int) -> String {
        switch ms {
        case ..<1: return "0"
        case 1..<500: return "1-499"
        case 500..<2000: return "500-1999"
        case 2000..<5000: return "2000-4999"
        default: return "5000+"
        }
    }
    static let savedBands: Set<String> = ["0", "1-499", "500-1999", "2000-4999", "5000+"]

    /// A duration to two significant figures (5,635 ms is 5,600): enough for a
    /// median, too coarse to match against a mint's own record of one request.
    static func roundMs(_ ms: Int) -> Int {
        let m = min(max(ms, 0), longestMs)
        if m < 100 { return m }
        var scale = 1
        while m / scale >= 100 { scale *= 10 }
        return Int((Double(m) / Double(scale)).rounded()) * scale
    }

    /* (Build 32, review M2; the keeper's decision of 2026-12-04, board d9, option A.) The steps that can run long: a person's whole
     * payment, a delivery, a pickup. Two figures of one of these (receive.ln 34,000 ms is 33.5 to 34.5 s) could be matched against a
     * mint's or a relay's own times for the one quote or note it was. So past ten seconds these go as the floor of a doubling band
     * (`logBandMs`: 10, 20, 40, 80, 160, 320, 640 s, then 1,300 and 2,600 s, and the hour); under ten seconds, and every other step,
     * stay as `roundMs` rounds them. 1,280 and 2,560 s would have three figures, which the collector refuses (FoxyBeta
     * lib/schema.js checks every `ms` is its own two-figure rounding), so those two floors are 1,300 and 2,600 s: every floor is a
     * two-figure number the collector takes unchanged. `msFor` is the one place a step's time is made coarse. */
    static let longSteps: Set<String> = ["pay.tap", "receive.ln", "card.pay", "card.pickup", "deliver.id", "deliver.qr",
                                         // (Build 33) an offline payment's wait to clear, and FIND LOST MONEY (the person's own time)
                                         "pay.offline", "help.find"]
    static let longStepsInBands = true
    static let logBandFloorsMs = [10_000, 20_000, 40_000, 80_000, 160_000, 320_000, 640_000, 1_300_000, 2_600_000, 3_600_000]

    /// The floor of `ms`'s band (under ten seconds, `roundMs`: short times stay as fine as any step's).
    static func logBandMs(_ ms: Int) -> Int {
        let m = min(max(ms, 0), longestMs)
        guard m >= logBandFloorsMs[0] else { return roundMs(m) }
        return logBandFloorsMs.last(where: { $0 <= m }) ?? logBandFloorsMs[0]
    }

    /// A step's time as it is kept: the one place it is made coarse.
    static func msFor(step: String, ms: Int, inBands: Bool = longStepsInBands) -> Int {
        inBands && longSteps.contains(step) ? logBandMs(ms) : roundMs(ms)
    }

    /// The hour an event happened in, UTC: "2026-11-14T16:00Z". Never a minute.
    static func hour(of date: Date) -> String {
        hourText(Int(floor(date.timeIntervalSince1970 / 3600)))
    }

    static func hourText(_ epochHour: Int) -> String {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        let d = cal.dateComponents([.year, .month, .day, .hour],
                                   from: Date(timeIntervalSince1970: TimeInterval(epochHour) * 3600))
        return String(format: "%04d-%02d-%02dT%02d:00Z", d.year ?? 0, d.month ?? 0, d.day ?? 0, d.hour ?? 0)
    }

    /// A shipped mint by name, every other host "other".
    static func mintName(host: String?) -> String {
        guard let host else { return "other" }
        return shippedMintHosts[host.lowercased()] ?? "other"
    }

    /// What a mint request asks, from its path (NUT-01 to NUT-09). The path itself,
    /// with its quote ids, is never kept.
    static func mintStep(path: String) -> String {
        let p = path.lowercased()
        func ends(_ s: String) -> Bool { p.hasSuffix(s) }
        func has(_ s: String) -> Bool { p.contains(s) }
        if ends("/v1/info") { return "mint.info" }
        if ends("/v1/keysets") { return "mint.keysets" }
        if has("/v1/keys") { return "mint.keys" }
        if ends("/v1/swap") { return "mint.swap" }
        if ends("/v1/checkstate") { return "mint.checkstate" }
        if ends("/v1/restore") { return "mint.restore" }
        if has("/v1/mint/quote/") { return "mint.quote.mint" }
        if has("/v1/mint/") { return "mint.mint" }
        if has("/v1/melt/quote/") { return "mint.quote.melt" }
        if has("/v1/melt/") { return "mint.melt" }
        return "mint.other"
    }

    /// An HTTP status as a code.
    static func httpCode(_ status: Int) -> String {
        let c = "http.\(status)"
        return codes.contains(c) ? c : "http.other"
    }

    /// The connection diary's words for a mint request's end (FoxyBridge `Sent.diary`)
    /// as an outcome and a code. Only the fixed words are read; anything else is "other".
    static func fromDiary(_ said: String) -> (outcome: String, code: String) {
        let head = said.prefix(3)
        if head.count == 3, head.allSatisfy({ $0.isASCII && $0.isNumber }), let status = Int(head) {
            let outcome = (200...299).contains(status) ? "ok" : (400...499).contains(status) ? "refused" : "failed"
            return (outcome, httpCode(status))
        }
        if said.hasPrefix("not sent (Foxy put away)") { return ("cut", "put_away") }
        if said.hasPrefix("not sent (no route)") { return ("failed", "no_route") }
        guard said.hasPrefix("failed: ") else { return ("failed", "other") }
        let rest = said.dropFirst("failed: ".count)
        let words = rest.split(separator: "[", maxSplits: 1).first.map { $0.trimmingCharacters(in: .whitespaces) } ?? ""
        switch words {
        case "timeout": return ("failed", "timeout")
        case "cancelled": return ("cut", "cancelled")
        case "no stream": return ("failed", "no_stream")
        case "connection lost": return ("failed", "connection_lost")
        case "offline": return ("failed", "offline")
        case "no connection": return ("failed", "no_connection")
        case "no such host": return ("failed", "no_such_host")
        case "tls": return ("failed", "tls")
        case "bad answer": return ("failed", "bad_answer")
        case "too large": return ("failed", "too_large")
        default: return ("failed", "other")
        }
    }

    /// The batch's own fields, each held to a shape of its own.
    static func buildField(_ s: String) -> String {
        (1...6).contains(s.count) && s.allSatisfy({ $0.isASCII && $0.isNumber }) ? s : "other"
    }
    static func iosField(_ s: String) -> String {
        (1...2).contains(s.count) && s.allSatisfy({ $0.isASCII && $0.isNumber }) ? s : "other"
    }
    /// The model's identifier ("iPhone17,1"): shared by every phone of that model, no serial.
    static func phoneField(_ s: String) -> String {
        if s == "simulator" { return s }
        let ok = s.range(of: "^(iPhone|iPad|iPod)[0-9]{1,2},[0-9]{1,2}$", options: .regularExpression) != nil
        return ok ? s : "other"
    }
}

/// (Build 33) What the phone adds to a step as it keeps it, none of it the page's to give: the phone's heat, the cellular generation
/// (on cellular only), low data mode, the seconds since this session began, and the tester's codes where the tester typed them
/// (with them, the exact minute).
struct BetaContext: Equatable {
    var heat: String?
    var gen: String?
    var lowData = false
    var since: Int?
    var tester: String?
    var pair: String?
    static let none = BetaContext()
}

/// One step, as it is kept on the phone. `id` and `sendAfter` never leave it.
struct BetaEvent: Codable, Equatable {
    let id: String
    let step: String
    let ms: Int
    let outcome: String
    let code: String?
    let counts: [String: String]?
    let mint: String?
    let card: String?
    /// (Build 32) A race's saved time, as a band (`savedBand`).
    var saved: String? = nil
    /// (Build 33) Given by the page: a screen's name, FIND LOST MONEY's path and answer (each on its list).
    var screen: String? = nil
    var path: String? = nil
    var answer: String? = nil
    /// (Build 33) Added by the phone (`BetaContext`): heat, cellular generation, low data ("on" or nothing), seconds since the session
    /// began, and with a tester's code that code, the pairing code if any, and the minute.
    var heat: String? = nil
    var gen: String? = nil
    var low: String? = nil
    var since: Int? = nil
    var tester: String? = nil
    var pair: String? = nil
    var minute: String? = nil
    /// The hour it happened in, or with `since` the hour its session began (`make`).
    var hour: String
    let net: String
    /// The hour (since 1970) from which it may be sent.
    let sendAfter: Int

    /// An event from what it was given, or nil: one field not on the list, or one
    /// value not on its list, and the whole event is dropped.
    static func make(_ given: [String: Any], net: String, now: Date, delayHours: Int, id: String,
                     context: BetaContext = .none) -> BetaEvent? {
        var fields = given
        for k in BetaSchema.carrierFields { fields.removeValue(forKey: k) }
        guard Set(fields.keys).isSubset(of: BetaSchema.eventFields) else { return nil }
        guard let step = fields["step"] as? String, BetaSchema.steps.contains(step),
              let outcome = fields["outcome"] as? String, BetaSchema.outcomes.contains(outcome),
              let ms = whole(fields["ms"]), ms >= 0, ms <= BetaSchema.longestMs else { return nil }
        let code: String?
        if let raw = fields["code"] {
            guard let c = raw as? String, BetaSchema.codes.contains(c) else { return nil }
            code = c
        } else { code = nil }
        let mint: String?
        if let raw = fields["mint"] {
            guard let m = raw as? String, BetaSchema.mints.contains(m) else { return nil }
            mint = m
        } else { mint = nil }
        let card: String?
        if let raw = fields["card"] {
            guard let c = raw as? String, BetaSchema.cards.contains(c) else { return nil }
            card = c
        } else { card = nil }
        let saved: String?
        if let raw = fields["saved"] {
            guard let n = whole(raw), n >= 0, n <= BetaSchema.longestMs else { return nil }
            saved = BetaSchema.savedBand(n)
        } else { saved = nil }
        var counts: [String: String]?
        if let raw = fields["counts"] {
            guard let dict = raw as? [String: Any], dict.count <= BetaSchema.countNames.count else { return nil }
            var banded: [String: String] = [:]
            for (name, value) in dict {
                guard BetaSchema.countNames.contains(name), let n = whole(value), n >= 0, n <= 1_000_000 else { return nil }
                banded[name] = BetaSchema.band(name, n)
            }
            counts = banded.isEmpty ? nil : banded
        }
        guard BetaSchema.nets.contains(net) else { return nil }
        // (Build 33) each from its own list, or the whole step goes
        func listed(_ key: String, _ list: Set<String>) -> (ok: Bool, value: String?) {
            guard let raw = fields[key] else { return (true, nil) }
            guard let v = raw as? String, list.contains(v) else { return (false, nil) }
            return (true, v)
        }
        let screen = listed("screen", BetaSchema.screens), path = listed("path", BetaSchema.findPaths),
            answer = listed("answer", BetaSchema.findAnswers)
        guard screen.ok, path.ok, answer.ok else { return nil }
        let hourNow = Int(floor(now.timeIntervalSince1970 / 3600))
        let delay = min(max(delayHours, 1), 6)
        var e = BetaEvent(id: id, step: step, ms: BetaSchema.msFor(step: step, ms: ms), outcome: outcome, code: code,
                          counts: counts, mint: mint, card: card, saved: saved, hour: BetaSchema.hourText(hourNow), net: net,
                          sendAfter: hourNow + delay)
        e.screen = screen.value
        e.path = path.value
        e.answer = answer.value
        // the phone's own: anything off its list is left out, never sent as it is
        if let h = context.heat, BetaSchema.heats.contains(h) { e.heat = h }
        if net == "cellular", let g = context.gen { e.gen = BetaSchema.gens.contains(g) ? g : "unknown" }
        if context.lowData { e.low = "on" }
        /* (Build 33, review M1) A step with `since` says the hour its SESSION began, not its own: with each step's own hour, the
         * steps either side of an hour line pinned the session's start, and so every step's clock time, to within seconds. The
         * hour the session began is the same for all its steps, so `since` orders them and says nothing finer of the clock than
         * that hour. A session longer than a day keeps `since` at its cap and the step's own hour: the cap says only "a day or
         * more", and the start stays unknown. */
        if let raw = context.since {
            let s = max(raw, 0)
            if s < BetaSchema.longestSince {
                e.since = s
                e.hour = BetaSchema.hourText(Int(floor((now.timeIntervalSince1970 - Double(s)) / 3600)))
            } else {
                e.since = BetaSchema.longestSince
            }
        }
        if let t = context.tester, BetaSchema.testerCodeOk(t) {
            e.tester = t
            e.minute = BetaSchema.minuteText(now)
        }
        if let p = context.pair, BetaSchema.pairCodeOk(p) { e.pair = p }
        return e
    }

    /// A whole number, from JSON or Swift, never a yes/no and never a fraction's
    /// digits: a Bool from the page arrives as an NSNumber too.
    static func whole(_ v: Any?) -> Int? {
        guard let v else { return nil }
        // a Swift Bool first (it would pass as an NSNumber of 0 or 1)
        if type(of: v) == Bool.self { return nil }
        guard let n = v as? NSNumber else { return nil }
        // and the page's true and false, which arrive as CFBoolean
        if CFGetTypeID(n) == CFBooleanGetTypeID() { return nil }
        let d = n.doubleValue
        guard d.isFinite, d >= -1e9, d <= 1e9 else { return nil }
        return Int(d.rounded())
    }

    /// The event as it is sent: these keys and no others.
    var wire: [String: Any] {
        var o: [String: Any] = ["step": step, "ms": ms, "outcome": outcome, "hour": hour, "net": net]
        if let code { o["code"] = code }
        if let counts { o["counts"] = counts }
        if let mint { o["mint"] = mint }
        if let card { o["card"] = card }
        if let saved { o["saved"] = saved }
        if let screen { o["screen"] = screen }
        if let path { o["path"] = path }
        if let answer { o["answer"] = answer }
        if let heat { o["heat"] = heat }
        if let gen { o["gen"] = gen }
        if let low { o["low"] = low }
        if let since { o["since"] = since }
        if let tester { o["tester"] = tester }
        if let pair { o["pair"] = pair }
        if let minute { o["minute"] = minute }
        return o
    }

    /// The same, as the text it goes as (keys sorted).
    var wireText: String {
        guard let d = try? JSONSerialization.data(withJSONObject: wire, options: [.sortedKeys]) else { return "" }
        return String(decoding: d, as: UTF8.self)
    }
}

/// The queue, the switch, and the sending.
final class BetaReports {

    /// The collector's address: `http://<56 characters>.onion/r`, and nothing
    /// else will do (`destinationURL`). Set from build 28, once the keeper said yes
    /// to sending (FoxyBeta's RUNBOOK.md, "The onion address step"). With it empty
    /// nothing is ever sent, and the queue stays on the phone, within `capacity`,
    /// for the BETA REPORTS screen.
    static let destination = "http://x27dyh5ij5keg2vyp4nom7e3k4rxn62ne7tscxvw2qbsb7rikxbcjiid.onion/r"

    /// (Build 33, review M3) The notice the opening screen shows now (foxy-tor-gate.js `WARNING_WORDS.reports`): a phone that saw
    /// an older one is shown this one once, and keeps and sends nothing until its PROCEED.
    static let noticeVersion = 33

    /// At most this many events kept; the oldest go first. (Build 33: 2,000, was 500: a field tester's busy hour keeps every step.)
    static let capacity = 2000
    /// (Build 33) Past `capacity`, the oldest are let go down to `capacity - trimSlack` at once, so a full queue is rewritten once in
    /// `trimSlack` steps, not at every step.
    static let trimSlack = 100
    /// At most this many in one batch; the rest wait for the next. (Build 33: 400, was 100, in a block of up to 64 KB.)
    static let batchMost = 400
    /// A batch is exactly one of these sizes, in bytes: the smallest it fits in.
    static let smallBlock = 4096
    static let largeBlock = 16384
    /// (Build 33) For a long queue: two batches a clock hour of 100 steps each was 200 an hour, fewer than a busy tester makes.
    static let hugeBlock = 65536
    /// The proof of work's leading zero bits (docs/BETA-REPORTS.md).
    static let powBits = 16
    /// (Build 32, the keeper's 2026-12-04 decision) At most one batch in this long, counted from the last one the collector
    /// answered: Foxy switched in and out quickly does not send again and again. A try that never reached the collector
    /// does not count (it was an hour, and a failed try held the next one for that hour).
    static let spacing: TimeInterval = 300
    /// And at most this many batches the collector took in one clock hour (UTC): the collector keeps at most two a week's
    /// tag in a clock hour (FoxyBeta `TAG_PER_HOUR`, default 2) and refuses the third, so a phone with a long queue would
    /// only be refused.
    static let perClockHour = 2

    /// What the app tells this file.
    struct Env {
        /// A beta build (BetaGate). Fixed for the run.
        var beta: Bool
        var build: String
        var ios: String
        var phone: String
        var network: () -> String
        var torUp: () -> Bool
        var now: () -> Date
        /// Cryptographically random bytes.
        var random: (Int) -> [UInt8]
        /// (Build 33) The phone's heat, the cellular generation, low data mode, and when this session began (the launch, or Foxy's
        /// coming back to the front): read as each step is kept (`BetaContext`). None of it where not given.
        var heat: () -> String? = { nil }
        var gen: () -> String? = { nil }
        var lowData: () -> Bool = { false }
        var sessionBegan: () -> Date? = { nil }
    }

    /// How one batch's post ended (`outcomeFor`, BetaReportsApp):
    ///   - `took`: the collector answered 200 to 204. Its steps go.
    ///   - `refused`: it answered exactly 400. The collector answers every refusal with a bare 400 (FoxyBeta
    ///     lib/http.js), so why is not known: a full hour for this tag, busy, its disk, or a batch number it already holds.
    ///     A batch it refused was not kept, so the same batch (same number) is tried again after the next clock hour turns.
    ///     Where this batch may already be with the collector (an earlier `answerLost`), a 400 may be "seen"; but the first
    ///     is not trusted (`refusedOnce`): it goes once more after the next clock hour, when the hourly refusals have
    ///     reset, and a second 400 is read as "seen": taken.
    ///   - `refusedOther`: any other answer that is not 200 to 204 (408, 413, 5xx: the server's own timeouts and errors).
    ///     Never "seen": kept, and tried after the next clock hour, as a refusal.
    ///   - `answerLost`: it went, and no whole answer came: the collector may have it. Sent again as it is, the same number
    ///     and body, so the collector cannot keep its steps twice (it refuses a number it holds).
    ///   - `unreachable`: nothing of it went (no Tor, the onion not found, out of time before it went). Counts for nothing.
    enum Outcome: Equatable { case took, refused, refusedOther, answerLost, unreachable }
    /// Posts one batch to an onion address over Tor within `timeout` seconds in all; says how it ended.
    typealias Transport = (_ url: URL, _ body: Data, _ circuit: String, _ timeout: TimeInterval,
                           _ done: @escaping (Outcome) -> Void) -> Void

    /// (Build 32) How long a batch tried while Foxy is in front has, in all.
    static let frontTimeout: TimeInterval = 90
    /// (Build 32) How long a batch tried as Foxy is put away has, in all: iOS gives about 30 s, and Tor is taken off the
    /// network 24 to 26 s after the put-away (Route.holding), so the try ends first. "About 25 s."
    static let backgroundGiveUp: TimeInterval = 23

    struct Saved: Codable, Equatable {
        var off = false
        var seen = false
        var tag: String?
        var week: Int?
        /// When the last batch the collector answered went (set as a batch goes, put back if it never reached the collector).
        var lastTry: Double?
        /// (Build 32) The clock hour (since 1970) of the batches the collector took (or may have: `answerLost`), and how
        /// many (`perClockHour`).
        var tookHour: Int?
        var tookInHour: Int?
        /// (Build 32) After a refusal, no try before this clock hour (since 1970): the collector's caps are by the hour.
        var notBeforeHour: Int?
        /// (Build 33) The tester's session code and the pairing code, typed in SETTINGS (`BetaSchema.testerCodeOk`, `pairCodeOk`);
        /// nil for none. (Review L2) With when each was typed (seconds since 1970): forgotten `codeKeepDays` after.
        var tester: String?
        var pair: String?
        var testerAt: Double?
        var pairAt: Double?
        /// (Build 33, review M3) Which notice was seen (`noticeVersion`): nil for one before Build 33's. `seen` alone is an older
        /// notice, which says less than this build sends: nothing is kept or sent until the new one's PROCEED.
        var seenVersion: Int?
    }

    /// (Build 32) A batch made ahead (`prepare`): its body, with its proof of work, and what it carries. Kept in memory
    /// until it is first sent; from then on in its own file (`batch.json`) until it is taken, so that a batch the collector
    /// may hold is never sent again under a new number, even across a launch.
    struct Prepared: Codable, Equatable {
        let body: Data
        let ids: [String]
        /// The steps due when it was made (more than it carries where they did not all fit).
        let from: [String]
        let week: Int
        let tag: String
        /// It went once with no answer (or the app ended while it was out): the collector may hold it.
        var mayBeKept = false
        /// Out now. Read back at launch as `mayBeKept`: the app was ended while it was out.
        var out = false
        /// A 400 came to it once while it may have been kept: one more 400 (an hour on) is read as "seen".
        /// (Optional so that a file written without it is still read.)
        var refusedOnce: Bool?
        /// It has been sent: it goes again as it is (same number), never remade.
        var sentBefore: Bool { mayBeKept || out }
    }

    private let lock = NSLock()
    private let dir: URL
    private let env: Env
    /// (Build 34 audit review R1) Told when a batch leaves (`attempt`): the reply lookups and reports keep two minutes from it.
    var spacing = OnionSpacing.shared
    private let destination: String
    private let transport: Transport
    private var queue: [BetaEvent] = []
    /// (Build 33, review L1) Whether the queue's file has been read: not at launch (on the main thread, before the first frame), but
    /// on the reports' own queue right after (`warm`), or at the first use that needs it (`readQueue`).
    private var queueRead = false
    private var saved = Saved()
    private var sending = false
    /// (Build 32) The batch made ahead, and a count that any change which could make it wrong moves on.
    private var prepared: Prepared?
    private var preparedGeneration = 0
    /// (Build 32) A try in this stretch (this time in front, or this put-away) did not get through: no more until the next.
    /// `stretch` counts the stretches, so a try that ends in a later one (a put-away's try answered after Foxy is back)
    /// does not hold that one.
    private var failedThisStretch = false
    private var stretch = 0
    /// (Build 32) Who waits on the batch that is out (`flushInBackground` while a try from the front is still out).
    private var waiters: [(Outcome?) -> Void] = []

    init(dir: URL, env: Env, destination: String = BetaReports.destination, transport: @escaping Transport) {
        self.dir = dir
        self.env = env
        self.destination = destination
        self.transport = transport
        guard env.beta else {
            // not a beta build: nothing kept, and anything an earlier beta kept is gone
            try? FileManager.default.removeItem(at: dir)
            return
        }
        load()
    }

    /// (Build 32 and before) the queue as one JSON list, read once and replaced by `linesURL`.
    private var queueURL: URL { dir.appendingPathComponent("queue.json") }
    /// (Build 33) the queue, one step a line, oldest first.
    private var linesURL: URL { dir.appendingPathComponent("queue.jsonl") }
    private var savedURL: URL { dir.appendingPathComponent("state.json") }
    private var batchURL: URL { dir.appendingPathComponent("batch.json") }

    // MARK: State

    struct State: Equatable {
        let beta: Bool
        let on: Bool
        let seen: Bool
        let count: Int
        /// Where batches go: empty until the collector exists.
        let destination: String
        /// (Build 33) The tester's codes, as typed (empty for none), and (review L2) the whole days, rounded up, before each is
        /// forgotten (0 for none).
        var tester = ""
        var pair = ""
        var testerDays = 0
        var pairDays = 0
    }

    /// (Build 33, review M3) Whether the notice this build shows has been seen: the older notice (`seen` with no `seenVersion`, or
    /// a lower one) is not enough. The lock held.
    private var noticeSeen: Bool { saved.seen && (saved.seenVersion ?? 0) >= Self.noticeVersion }

    var state: State {
        lock.lock(); defer { lock.unlock() }
        forgetOldCodes(env.now())
        if env.beta { readQueue() }
        let now = env.now().timeIntervalSince1970
        func days(_ at: Double?) -> Int {
            guard let at else { return 0 }
            return max(1, Int(ceil((at + Double(BetaSchema.codeKeepDays) * 86_400 - now) / 86_400)))
        }
        return State(beta: env.beta, on: env.beta && !saved.off, seen: noticeSeen,
                     count: env.beta ? queue.count : 0, destination: env.beta ? destination : "",
                     tester: env.beta ? (saved.tester ?? "") : "", pair: env.beta ? (saved.pair ?? "") : "",
                     testerDays: env.beta && saved.tester != nil ? days(saved.testerAt) : 0,
                     pairDays: env.beta && saved.pair != nil ? days(saved.pairAt) : 0)
    }

    /// (Build 33, review L1) What the opening screen needs at launch, on the main thread: a beta build, and whether this build's
    /// notice was seen. Never reads the queue's file.
    var notice: (beta: Bool, seen: Bool) {
        lock.lock(); defer { lock.unlock() }
        return (env.beta, env.beta && noticeSeen)
    }

    /// (Build 33, review L1) The queue's file read now, on the reports' own queue (BetaReportsApp `begin`), so that the first step
    /// kept or the first look at the BETA REPORTS screen does not wait on it.
    func warm() {
        lock.lock(); defer { lock.unlock() }
        if env.beta { readQueue() }
    }

    /// (For tests) Whether the queue's file has been read yet.
    var queueReadYet: Bool {
        lock.lock(); defer { lock.unlock() }
        return queueRead
    }

    /* (Build 33) The tester's session code (`which` "tester") or the pairing code ("pair"), or "" to remove it. A code is its kind's
     * exactly (`BetaSchema.testerCodeOk`, `pairCodeOk`: a letter, four characters, a check character); the page sends it as typed,
     * in capitals with spaces and dashes taken out. False (nothing changed) for anything else, or off a beta build. Steps kept from
     * now on carry it; steps already kept do not. (Review L2) Forgotten `codeKeepDays` after it is set. */
    @discardableResult
    func setCode(_ which: String, _ code: String) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard env.beta, !saved.off else { return false }
        let ok = which == "tester" ? BetaSchema.testerCodeOk(code) : which == "pair" ? BetaSchema.pairCodeOk(code) : false
        guard which == "tester" || which == "pair", code.isEmpty || ok else { return false }
        let at: Double? = code.isEmpty ? nil : env.now().timeIntervalSince1970
        if which == "tester" { saved.tester = code.isEmpty ? nil : code; saved.testerAt = at }
        else { saved.pair = code.isEmpty ? nil : code; saved.pairAt = at }
        writeSaved()
        return true
    }

    /// (Build 33, review M2) PAIR CODE's MAKE A CODE: a new pairing code, made here from the phone's random bytes, kept as if typed,
    /// and given back to be shown (the other phone types it). Nil off a beta build or with reports off.
    @discardableResult
    func makePairCode() -> String? {
        lock.lock(); defer { lock.unlock() }
        guard env.beta, !saved.off, let code = BetaSchema.makeCode(prefix: BetaSchema.pairPrefix, random: env.random(BetaSchema.codeBody))
        else { return nil }
        saved.pair = code
        saved.pairAt = env.now().timeIntervalSince1970
        writeSaved()
        return code
    }

    /// (Build 33, review L2) Codes typed `codeKeepDays` ago or more are forgotten (and any kept with no time, or not of its kind's
    /// shape, as an earlier test build's digits). The lock held.
    private func forgetOldCodes(_ now: Date) {
        let keep = Double(BetaSchema.codeKeepDays) * 86_400
        var changed = false
        if let t = saved.tester, !(BetaSchema.testerCodeOk(t) && saved.testerAt.map({ now.timeIntervalSince1970 - $0 < keep }) == true) {
            saved.tester = nil; saved.testerAt = nil; changed = true
        }
        if let p = saved.pair, !(BetaSchema.pairCodeOk(p) && saved.pairAt.map({ now.timeIntervalSince1970 - $0 < keep }) == true) {
            saved.pair = nil; saved.pairAt = nil; changed = true
        }
        if changed && env.beta { writeSaved() }
    }

    /// What is waiting, word for word as it would go: each event's text, oldest first.
    var waiting: [BetaEvent] {
        lock.lock(); defer { lock.unlock() }
        guard env.beta else { return [] }
        readQueue()
        return queue
    }

    /// The batch's own fields as they would go now (the batch number, proof and
    /// padding are made at sending).
    var envelopeText: String {
        lock.lock(); let tag = saved.tag; lock.unlock()
        guard env.beta else { return "" }
        var o: [String: Any] = ["v": BetaSchema.version, "build": BetaSchema.buildField(env.build),
                                "ios": BetaSchema.iosField(env.ios), "phone": BetaSchema.phoneField(env.phone)]
        if let tag { o["tag"] = tag }
        guard let d = try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys]) else { return "" }
        return String(decoding: d, as: UTF8.self)
    }

    /// The notice has been shown: from now on steps are kept (while the switch is on). (Review M3) This build's notice.
    func markSeen() {
        lock.lock(); defer { lock.unlock() }
        guard env.beta else { return }
        saved.seen = true
        saved.seenVersion = Self.noticeVersion
        writeSaved()
    }

    /// The switch. Off deletes everything waiting, and the week's tag, at once.
    func setOn(_ on: Bool) {
        lock.lock(); defer { lock.unlock() }
        guard env.beta else { return }
        saved.off = !on
        // the switch pressed in SETTINGS is agreeing, as it always was: to what the opening screen of this build says
        saved.seen = true
        saved.seenVersion = Self.noticeVersion
        if !on {
            queue = []
            queueRead = true
            saved.tag = nil
            saved.week = nil
            // (Build 33) and the tester's codes: off is off
            saved.tester = nil
            saved.pair = nil
            saved.testerAt = nil
            saved.pairAt = nil
            dropPrepared()
            removeQueueFiles()
        }
        writeSaved()
    }

    /// DELETE on the BETA REPORTS screen: everything waiting goes; the switch stays.
    func clear() {
        lock.lock(); defer { lock.unlock() }
        queue = []
        queueRead = true
        dropPrepared()
        removeQueueFiles()
    }

    // MARK: Keeping

    /// (Build 34) The newest `most` steps still held (not yet sent), as an answer to a help request may carry them
    /// (08s-help.js `helpBetaEvents`): the step's name, its time, outcome, code, mint name, network kind and hour, all from
    /// the fixed lists above. Never a tester's or pairing code, and nothing on a build that keeps none.
    func recent(_ most: Int = 200) -> [[String: Any]] {
        lock.lock(); defer { lock.unlock() }
        // (Build 34 audit M5) none while the person has beta reports off, as none on an App Store build
        guard env.beta, !saved.off else { return [] }
        readQueue()
        return queue.suffix(max(0, min(most, Self.capacity))).map { e in
            var o: [String: Any] = ["step": e.step, "ms": e.ms, "outcome": e.outcome, "net": e.net, "hour": e.hour]
            if let c = e.code { o["code"] = c }
            if let m = e.mint { o["mint"] = m }
            return o
        }
    }

    /// Keep one step from the page's message, or refuse it. True when kept.
    @discardableResult
    func record(_ given: [String: Any]) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard env.beta, noticeSeen, !saved.off else { return false }
        readQueue()
        let now = env.now()
        forgetOldCodes(now)
        let delay = 1 + Int(env.random(1).first ?? 0) % 6
        let context = BetaContext(heat: env.heat(), gen: env.gen(), lowData: env.lowData(),
                                  since: env.sessionBegan().map { Int(floor(now.timeIntervalSince($0))) },
                                  tester: saved.tester, pair: saved.pair)
        guard let event = BetaEvent.make(given, net: env.network(), now: now, delayHours: delay,
                                         id: Self.hex(env.random(8)), context: context) else { return false }
        queue.append(event)
        /* (Build 33) A step is one line added to the queue's file, not the whole queue written again: a burst of steps (a busy hour, a
         * walk of claims) costs a line each. Past `capacity` the oldest go, down to `trimSlack` below it, and the file is written whole
         * once. */
        if queue.count > Self.capacity {
            queue.removeFirst(queue.count - (Self.capacity - Self.trimSlack))
            writeQueue()
        } else {
            appendQueue(event)
        }
        return true
    }

    // MARK: Sending

    /// The collector's URL, or nil: http, a v3 onion name, port 80, path /r,
    /// nothing else. A clear-net address is never one.
    static func destinationURL(_ text: String) -> URL? {
        guard let url = URL(string: text), url.scheme == "http", let host = url.host,
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
              url.port == nil || url.port == 80, url.path == "/r" else { return nil }
        let name = host.lowercased()
        guard name.hasSuffix(".onion") else { return nil }
        let label = name.dropLast(".onion".count)
        guard label.count == 56, label.allSatisfy({ ("a"..."z").contains($0) || ("2"..."7").contains($0) }) else { return nil }
        return url
    }

    /* (Build 32, the keeper's 2026-12-04 decision) When a batch goes, and what a failed one costs.
     *
     * Testers open Foxy for a minute or two, maybe once a week, and a batch went only twenty seconds into a visit and at
     * most once an hour, so reports sat unsent; and a try that failed held the next one for the hour. Now:
     *
     *   - a batch is tried twenty seconds after Foxy comes to the front or Tor's route opens (`flushIfDue`, from
     *     BetaReportsApp), and again as Foxy is put away, inside iOS's half minute (`flushInBackground`);
     *   - at most one batch in `spacing` (five minutes), counted from the last one the collector answered, and
     *     `perClockHour` taken in a clock hour;
     *   - a try that did not get through starts no wait: it only stops more tries in the same stretch (this time in front,
     *     or this put-away; `newStretch`), and the next coming to the front or put-away tries again;
     *   - a try that never reached the collector keeps its batch whole: nothing is counted as sent, nothing is lost.
     *
     * The batch is made ahead (`prepare`), padding and proof of work, so the put-away's try is only a connection and a
     * post. A step kept later never belongs in it: every step waits at least to the next hour (`sendAfter`), so the steps
     * due cannot change as steps are kept, only as an hour turns. The prepared batch is checked as it goes (every step it
     * carries still waiting, the same week's tag) and made again if not; steps that came due after it was made go in the
     * next batch. */

    /// A new stretch: Foxy came to the front, or was put away. A try that failed in the last one no longer holds this one.
    func newStretch() {
        lock.lock(); failedThisStretch = false; stretch += 1; lock.unlock()
    }

    /// The steps that may go now, oldest first, at most `batchMost`.
    private func dueNow(_ now: Date) -> [BetaEvent] {
        readQueue()
        let hourNow = Int(floor(now.timeIntervalSince1970 / 3600))
        return Array(queue.lazy.filter { $0.sendAfter <= hourNow }.prefix(Self.batchMost))
    }

    /// Whether a batch may be tried now (the lock held): a beta build, the notice seen, the switch on, an address, Tor up,
    /// `spacing` since the last batch the collector answered, fewer than `perClockHour` taken this clock hour, past an
    /// hour a refusal named, and no failed try in this stretch.
    private func mayTry(_ now: Date) -> URL? {
        guard env.beta, noticeSeen, !saved.off, !sending, !failedThisStretch,
              let url = Self.destinationURL(destination), env.torUp(),
              now.timeIntervalSince1970 - (saved.lastTry ?? 0) >= Self.spacing else { return nil }
        let hourNow = Int(floor(now.timeIntervalSince1970 / 3600))
        if saved.tookHour == hourNow, (saved.tookInHour ?? 0) >= Self.perClockHour { return nil }
        if let h = saved.notBeforeHour, hourNow < h { return nil }
        return url
    }

    /// Something to send: a batch already sent once (kept whole for its next try), or steps due.
    private func somethingToSend(_ now: Date) -> Bool {
        if let p = prepared, p.mayBeKept || p.out { return true }
        return !dueNow(now).isEmpty
    }

    /// Make the batch ahead: the steps due now, padded, with their proof of work, off the lock. Nothing when one made
    /// earlier still carries exactly the steps due, or one already sent waits for its next try as it is. Run on the
    /// reports' own queue at a quiet moment while Foxy is open.
    func prepare() {
        lock.lock()
        let now = env.now()
        guard env.beta, noticeSeen, !saved.off, Self.destinationURL(destination) != nil else { lock.unlock(); return }
        if preparedStillGood(now)?.sentBefore == true { lock.unlock(); return }
        let due = dueNow(now)
        let week = Self.week(of: now)
        if due.isEmpty { dropPrepared(); lock.unlock(); return }
        if let p = prepared, p.week == week, p.tag == saved.tag, p.from == due.map({ $0.id }) { lock.unlock(); return }
        let tag = weeklyTag(now)
        let batchId = Self.hex(env.random(8))
        preparedGeneration += 1
        let generation = preparedGeneration
        lock.unlock()
        // the proof of work (`powBits`) is the costly part: never under the lock that keeping a step takes
        let (body, sent) = Self.batch(due, tag: tag, batchId: batchId, build: env.build, ios: env.ios, phone: env.phone)
        lock.lock(); defer { lock.unlock() }
        guard generation == preparedGeneration, !sent.isEmpty, saved.tag == tag else { return }
        readQueue()
        let waiting = Set(queue.map { $0.id })
        guard sent.allSatisfy({ waiting.contains($0.id) }) else { return }
        prepared = Prepared(body: body, ids: sent.map { $0.id }, from: due.map { $0.id }, week: week, tag: tag)
    }

    /// The batch to send, if it still holds (the lock held). One the collector may hold (`mayBeKept`) goes as it is,
    /// whatever has changed since: a new number would let the collector keep its steps twice. Any other: every step in it
    /// still waiting, and this week's tag.
    private func preparedStillGood(_ now: Date) -> Prepared? {
        guard let p = prepared else { return nil }
        if p.mayBeKept { return p }
        guard p.week == Self.week(of: now), p.tag == saved.tag else { return nil }
        readQueue()
        let waiting = Set(queue.map { $0.id })
        return p.ids.allSatisfy({ waiting.contains($0) }) ? p : nil
    }

    /// The batch made ahead is wrong from here (DELETE, the switch off, taken): made again next time, its file gone.
    private func dropPrepared() {
        prepared = nil
        preparedGeneration += 1
        try? FileManager.default.removeItem(at: batchURL)
    }

    /// A beta build: fixed for the run, so read with no lock.
    var isBeta: Bool { env.beta }

    /// (For tests) Whether a batch is made ahead and still holds, and the one that would go.
    var hasPrepared: Bool {
        lock.lock(); defer { lock.unlock() }
        return preparedStillGood(env.now()) != nil
    }
    var preparedBody: Data? {
        lock.lock(); defer { lock.unlock() }
        return preparedStillGood(env.now())?.body
    }

    /// Send one batch if one is due (Foxy in front). `done` says whether a batch went out and was taken.
    func flushIfDue(done: ((Bool) -> Void)? = nil) {
        attempt(timeout: Self.frontTimeout) { done?($0 == .took) }
    }

    /// (Build 34 outside audit #2, NEW-H1) Whether a try from the front would do anything now: a beta build, the notice seen,
    /// the switch on, Tor up, the spacing kept, and something to send. Only such a try is planned (OnionSpacing.betaPlanned),
    /// so a reply's lookup is not refused for a try that would send nothing. Run on the reports' own queue (it may read the
    /// queue's file).
    func frontTryWanted() -> Bool {
        lock.lock(); defer { lock.unlock() }
        let now = env.now()
        return mayTry(now) != nil && somethingToSend(now)
    }

    /// (Build 32) As Foxy is put away: whether a try would do anything, so the app asks iOS for time only then. True too
    /// while a batch from the front is still out, which the put-away waits for.
    func wantsBackgroundSend() -> Bool {
        lock.lock(); defer { lock.unlock() }
        let now = env.now()
        if sending { return env.torUp() }
        return mayTry(now) != nil && somethingToSend(now)
    }

    /// (Build 32) The put-away's one try, within `timeout`: the batch made ahead, or made now if there is none. Where a
    /// batch from the front is still out, its outcome instead. `done` is called once, with nil where nothing was tried.
    func flushInBackground(timeout: TimeInterval = BetaReports.backgroundGiveUp, done: @escaping (Outcome?) -> Void) {
        lock.lock()
        if sending { waiters.append(done); lock.unlock(); return }
        lock.unlock()
        attempt(timeout: timeout, done: done)
    }

    /// One try: the checks, the batch (made ahead where it still holds), the post, and what its outcome means.
    private func attempt(timeout: TimeInterval, done: @escaping (Outcome?) -> Void) {
        lock.lock()
        let first = env.now()
        guard mayTry(first) != nil, somethingToSend(first) else { lock.unlock(); done(nil); return }
        let ready = preparedStillGood(first) != nil
        lock.unlock()
        // none made ahead, or no longer good (a put-away in a visit's first seconds): made now, off the lock
        if !ready { prepare() }
        lock.lock()
        let now = env.now()
        guard let url = mayTry(now), var p = preparedStillGood(now) else { lock.unlock(); done(nil); return }
        /* (Build 34 audit review R1) the spacing hears of a batch only here, as one leaves: never on a build that keeps none,
         * with beta reports off or with nothing due, so a report the person sends is held for nothing then. (Outside audit #2,
         * H7) And asked once more, as it leaves: a report or a lookup that went since the try's `betaWait` keeps the batch
         * back (nothing noted, nothing changed: the same batch at the next try). */
        guard spacing.betaTried(now) else { lock.unlock(); done(nil); return }
        let ids = Set(p.ids)
        let mayBeKeptBefore = p.mayBeKept
        // set as it goes, so a second try cannot start while this one is out, nor after the app is killed mid-post; and the
        // batch kept in its file, out, so a launch after a kill sends it again as it is
        let triedBefore = saved.lastTry
        saved.lastTry = now.timeIntervalSince1970
        writeSaved()
        p.out = true
        prepared = p
        writeBatch()
        sending = true
        let myStretch = stretch
        lock.unlock()
        // a circuit of its own: Tor keeps each login on circuits of its own (IsolateSOCKSAuth)
        let circuit = "beta-" + Self.hex(env.random(8))
        transport(url, p.body, circuit, timeout) { [weak self] outcome in
            guard let self else { return }
            self.lock.lock()
            self.sending = false
            let hourNow = Int(floor(self.env.now().timeIntervalSince1970 / 3600))
            func countForTheHour() {
                let hour = Int(floor(now.timeIntervalSince1970 / 3600))
                self.saved.tookInHour = self.saved.tookHour == hour ? (self.saved.tookInHour ?? 0) + 1 : 1
                self.saved.tookHour = hour
            }
            func taken() {
                self.readQueue()
                self.queue.removeAll { ids.contains($0.id) }
                self.dropPrepared()
                // switched off while the batch was out: the queue's file was deleted then, and is not written again
                if !self.saved.off { self.writeQueue() }
            }
            // a failure holds only the stretch it began in: a put-away's try that ends after Foxy is back holds nothing
            let failed = { if self.stretch == myStretch { self.failedThisStretch = true } }
            // the batch, if it is still this one (DELETE or the switch while it was out drop it)
            func keep(mayBeKept: Bool, refusedOnce: Bool? = nil) {
                guard var q = self.prepared, q.body == p.body else { return }
                q.out = false
                q.mayBeKept = mayBeKept
                if let refusedOnce { q.refusedOnce = refusedOnce }
                self.prepared = q
                if !self.saved.off { self.writeBatch() }
            }
            switch outcome {
            case .took:
                // counted where it first went with no answer, not twice
                if !mayBeKeptBefore { countForTheHour() }
                taken()
            case .refused where mayBeKeptBefore && p.refusedOnce == true:
                // a second 400, an hour after the first: the collector refuses a number it already holds, and the hourly
                // refusals have reset since, so the earlier try that had no answer was kept
                taken()
            case .refused where mayBeKeptBefore:
                // a first 400 to a batch it may hold: "seen", or an hourly refusal (its tag's two, busy). Once more an hour on
                self.saved.notBeforeHour = hourNow + 1
                keep(mayBeKept: true, refusedOnce: true)
                failed()
            case .refusedOther:
                // the server's own timeout or error: never "seen". Kept as it is, an hour on
                self.saved.notBeforeHour = hourNow + 1
                keep(mayBeKept: mayBeKeptBefore)
                failed()
            case .refused:
                // not kept: the same batch, after the next clock hour turns (a full hour for this tag, a clock off by a
                // minute, a batch started at xx:59 that landed after the hour; busy). Nothing is lost.
                self.saved.notBeforeHour = hourNow + 1
                keep(mayBeKept: false)
                failed()
            case .answerLost:
                // it went: the collector may have it, and counts it for the hour if so. Sent again as it is.
                if !mayBeKeptBefore { countForTheHour() }
                keep(mayBeKept: true)
                failed()
            case .unreachable:
                // nothing of it went: not a try. The same batch waits whole for the next stretch, and no wait starts
                self.saved.lastTry = triedBefore
                keep(mayBeKept: mayBeKeptBefore)
                failed()
            }
            if !self.saved.off { self.writeSaved() }
            let others = self.waiters
            self.waiters = []
            self.lock.unlock()
            done(outcome)
            for w in others { w(outcome) }
        }
    }

    static func week(of date: Date) -> Int { Int(floor(date.timeIntervalSince1970 / 604_800)) }

    /// One batch's body, exactly `smallBlock` or `largeBlock` bytes, and the
    /// events it carries (fewer than given when they do not all fit).
    /// In the order of (hour, step, ms), not the order they were kept: within one hour, the order kept told the sequence
    /// of a person's steps, finer than "each step's hour, nothing finer" (outside review of Build 32, M14 a).
    static func batch(_ events: [BetaEvent], tag: String, batchId: String,
                      build: String, ios: String, phone: String) -> (Data, [BetaEvent]) {
        var carried = events.sorted { a, b in
            if a.hour != b.hour { return a.hour < b.hour }
            if a.step != b.step { return a.step < b.step }
            if a.ms != b.ms { return a.ms < b.ms }
            return a.outcome < b.outcome
        }
        let pow = proofOfWork(batchId)
        while true {
            let base: [String: Any] = [
                "v": BetaSchema.version, "batch": batchId, "tag": tag,
                "build": BetaSchema.buildField(build), "ios": BetaSchema.iosField(ios),
                "phone": BetaSchema.phoneField(phone), "pow": pow,
                "events": carried.map { $0.wire }, "pad": "",
            ]
            let bare = (try? JSONSerialization.data(withJSONObject: base, options: [.sortedKeys])) ?? Data()
            let size = bare.count <= smallBlock ? smallBlock : bare.count <= largeBlock ? largeBlock : hugeBlock
            if bare.count <= size {
                var padded = base
                padded["pad"] = String(repeating: "0", count: size - bare.count)
                let body = (try? JSONSerialization.data(withJSONObject: padded, options: [.sortedKeys])) ?? Data()
                return (body, carried)
            }
            guard !carried.isEmpty else { return (Data(), []) }
            carried.removeLast(max(1, carried.count / 8))
        }
    }

    /// The decimal nonce whose SHA-256 of "foxy-beta-1:<batch>:<nonce>" starts with
    /// `powBits` zero bits: a moment's work for a phone, a cost for a flood.
    static func proofOfWork(_ batchId: String) -> String {
        var n = 0
        while true {
            let s = "foxy-beta-1:\(batchId):\(n)"
            if leadingZeroBits(SHA256.hash(data: Data(s.utf8))) >= powBits { return String(n) }
            n += 1
        }
    }

    static func leadingZeroBits(_ digest: SHA256.Digest) -> Int {
        var bits = 0
        for byte in digest {
            if byte == 0 { bits += 8; continue }
            bits += byte.leadingZeroBitCount
            break
        }
        return bits
    }

    /// The week's random tag: new each week (weeks since 1970, UTC), and never
    /// derived from anything about the phone.
    private func weeklyTag(_ now: Date) -> String {
        let week = Self.week(of: now)
        if let tag = saved.tag, saved.week == week { return tag }
        let tag = Self.hex(env.random(8))
        saved.tag = tag
        saved.week = week
        writeSaved()
        return tag
    }

    static func hex(_ bytes: [UInt8]) -> String { bytes.map { String(format: "%02x", $0) }.joined() }

    // MARK: The file

    /// At launch: the switch, the notice and the codes, and a batch already sent once. Not the queue (`readQueue`).
    private func load() {
        if let d = try? Data(contentsOf: savedURL), let s = try? JSONDecoder().decode(Saved.self, from: d) { saved = s }
        forgetOldCodes(env.now())
        // a batch already sent once: one out when the app was ended may be with the collector
        if !saved.off, let d = try? Data(contentsOf: batchURL), var p = try? JSONDecoder().decode(Prepared.self, from: d) {
            if p.out { p.out = false; p.mayBeKept = true }
            prepared = p
        }
    }

    /* (Build 33, review L1) The queue's file, read once, the lock held: by `warm` on the reports' own queue just after launch, or by
     * whatever needs the queue first. A full queue (2,000 lines) took 14 to 18 ms to read on a Mac, which at launch was on the main
     * thread before the first frame. */
    private func readQueue() {
        guard !queueRead else { return }
        queueRead = true
        guard env.beta, !saved.off else { return }
        if let d = try? Data(contentsOf: linesURL) {
            // a line cut short by a kill mid-write is the last, and is let go; every whole line is a step
            let dec = JSONDecoder()
            queue = d.split(separator: UInt8(ascii: "\n")).compactMap { try? dec.decode(BetaEvent.self, from: Data($0)) }
            if queue.count > Self.capacity { queue = Array(queue.suffix(Self.capacity)) }
        } else if let d = try? Data(contentsOf: queueURL), let q = try? JSONDecoder().decode([BetaEvent].self, from: d) {
            // an earlier build's queue: read whole, and kept from now on as lines
            queue = Array(q.suffix(Self.capacity))
            writeQueue()
        }
    }

    private func ensureDir() {
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        var u = dir
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? u.setResourceValues(values)
    }

    /// The whole queue, one step a line (and an earlier build's file gone).
    private func writeQueue() {
        ensureDir()
        let enc = JSONEncoder()
        var d = Data()
        for e in queue { if let line = try? enc.encode(e) { d.append(line); d.append(UInt8(ascii: "\n")) } }
        try? d.write(to: linesURL, options: Self.writeOptions)
        try? FileManager.default.removeItem(at: queueURL)
    }

    /// (Build 33) One step added at the end of the queue's file. With no file yet (or one that cannot be opened), the whole queue.
    private func appendQueue(_ e: BetaEvent) {
        guard let line = try? JSONEncoder().encode(e) else { return }
        guard FileManager.default.fileExists(atPath: linesURL.path), let h = try? FileHandle(forUpdating: linesURL) else {
            writeQueue(); return
        }
        defer { try? h.close() }
        do {
            let end = try h.seekToEnd()
            // a line cut short by a kill is ended first, so this one stays whole
            if end > 0 {
                try h.seek(toOffset: end - 1)
                if try h.read(upToCount: 1) != Data([UInt8(ascii: "\n")]) { try h.write(contentsOf: Data([UInt8(ascii: "\n")])) }
                _ = try h.seekToEnd()
            }
            try h.write(contentsOf: line + Data([UInt8(ascii: "\n")]))
        } catch { writeQueue() }
    }

    private func removeQueueFiles() {
        try? FileManager.default.removeItem(at: queueURL)
        try? FileManager.default.removeItem(at: linesURL)
    }

    private func writeBatch() {
        guard let p = prepared else { return }
        ensureDir()
        guard let d = try? JSONEncoder().encode(p) else { return }
        try? d.write(to: batchURL, options: Self.writeOptions)
    }

    private func writeSaved() {
        ensureDir()
        guard let d = try? JSONEncoder().encode(saved) else { return }
        try? d.write(to: savedURL, options: Self.writeOptions)
    }

    #if os(iOS)
    private static let writeOptions: Data.WritingOptions = [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
    #else
    private static let writeOptions: Data.WritingOptions = [.atomic]
    #endif
}

/* (Build 32) The put-away's try, and the front's, as rules with their hooks given, so that every way out is tested
 * (BetaReportsTests) and not only read. BetaReportsApp gives the hooks: iOS's background task, its time left, the main
 * queue's clock and the reports' own queue. Foundation only, as the rest of this file. */
final class BetaPutAway {
    struct Hooks {
        /// Asks iOS for background time; `expired` is iOS calling time (on the main queue). Nil where iOS gave none.
        var beginTask: (_ expired: @escaping () -> Void) -> Int?
        var endTask: (Int) -> Void
        /// What iOS says is left of the background time.
        var remaining: () -> TimeInterval
        /// `work` after `seconds`, on the main queue.
        var after: (_ seconds: TimeInterval, _ work: @escaping () -> Void) -> Void
        /// On the reports' own queue (never the main one: a step being kept may hold the queue's lock).
        var onQueue: (@escaping () -> Void) -> Void
        var onMain: (@escaping () -> Void) -> Void
        var log: (String) -> Void
    }

    /// Less than this to try in, and nothing is tried.
    static let leastBudget: TimeInterval = 8

    let reports: BetaReports
    let hooks: Hooks
    /// What Tor needs to leave the network before iOS suspends Foxy (Route.holdReserve): the try ends before it.
    let reserve: TimeInterval

    init(reports: BetaReports, reserve: TimeInterval, hooks: Hooks) {
        self.reports = reports
        self.reserve = reserve
        self.hooks = hooks
    }

    /// Foxy put away (main queue). Nothing off a beta build. Otherwise a background task, ended exactly once whichever
    /// comes first: the try's answer (or nothing to try), the give-up clock (`backgroundGiveUp`, or iOS's time less the
    /// reserve, and a second), or iOS calling time. Tor stays on the network meanwhile by the put-away's own hold
    /// (Route.holding, 24 to 26 s), which the try fits inside; nothing here holds the seed or the door.
    func putAway() {
        guard reports.isBeta else { return }
        var task: Int?
        var ended = false
        let end = { [hooks] in
            guard !ended else { return }
            ended = true
            if let t = task { hooks.endTask(t) }
        }
        task = hooks.beginTask { end() }
        guard task != nil else { return }
        let budget = min(BetaReports.backgroundGiveUp, hooks.remaining() - reserve)
        hooks.after(max(0, budget) + 1) { end() }
        let reports = self.reports, hooks = self.hooks
        hooks.onQueue {
            // a new stretch: a try that failed while Foxy was in front no longer holds this put-away's
            reports.newStretch()
            guard budget >= Self.leastBudget, reports.wantsBackgroundSend() else { hooks.onMain { end() }; return }
            hooks.log("[foxy] beta: a batch tried as Foxy is put away, \(Int(budget))s at most")
            reports.flushInBackground(timeout: budget) { outcome in
                hooks.onMain {
                    if let outcome { hooks.log("[foxy] beta: the put-away's batch: \(outcome)") }
                    end()
                }
            }
        }
    }

    /* (Build 34 outside audit #2, NEW-H1) The front's try as the spacing hears of it. A reply's lookup is refused while a try
     * is planned within two minutes (OnionSpacing.replyClaim), so only a try that could send something is planned: never on
     * an App Store build, with beta reports off, with Tor down or with nothing due (asked on the reports' own queue, then
     * noted on the main one if the try is still the current one). A planned try that ends sending nothing (skipped, or
     * nothing left by the time it ran) takes its plan away (`frontEnded`). Before this, every return to Foxy and every
     * opening of Tor's route held lookups back for 140 s whether or not a batch could go. */
    func planFront(at: Date, spacing: OnionSpacing, still: @escaping () -> Bool) {
        guard reports.isBeta else { return }
        let reports = self.reports, hooks = self.hooks
        hooks.onQueue {
            let wanted = reports.frontTryWanted()
            hooks.onMain { if wanted, still() { spacing.betaPlanned(at) } }
        }
    }

    /// The front's try planned for `at` is over: a batch that left was noted as it left (`betaTried`); anything else sent
    /// nothing, and its plan goes.
    static func frontEnded(at: Date, spacing: OnionSpacing) { spacing.betaUnplanned(at) }

    /// The front's try, as it comes due: skipped where Foxy is no longer in front; moved on where Foxy is busy (money out
    /// over Tor, the card sheet up), `mostPostponed` times at most; otherwise tried.
    enum FrontStep: Equatable { case skip, postpone, send }
    static let mostPostponed = 6
    static func frontStep(active: Bool, busy: Bool, postponed: Int) -> FrontStep {
        guard active else { return .skip }
        if busy { return postponed < mostPostponed ? .postpone : .skip }
        return .send
    }
}
