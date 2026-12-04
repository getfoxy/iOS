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
 *   - Sent late: an event waits a random one to six hours past its hour, and a
 *     batch goes at most once an hour, padded to 4 KB or 16 KB, with a fresh
 *     random batch number and a tag that changes every week.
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
                                          "checks", "sheets", "relays", "writes", "nudges"]

    /// The fields an event may be given. Nothing else.
    static let eventFields: Set<String> = ["step", "ms", "outcome", "code", "counts", "mint", "card", "saved"]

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

    /* (Build 32, review M2: the keeper decides.) The steps that run long: a person's whole payment, a delivery, a pickup. Two figures
     * of one of these (receive.ln 34,000 ms is 33.5 to 34.5 s) could be matched against a mint's or a relay's own times for the one
     * quote or note it was. `msFor` is the one place a step's time is made coarse: with `longStepsInBands` on, these go as the floor of
     * a log band (`logBandMs`: 1, 2, 5, 10, 20, 30 s, 1, 2, 5, 10, 30 min, 1 h), which is itself a two-figure number, so the collector
     * takes it unchanged. Off (today), every step is rounded by `roundMs` as before. */
    static let longSteps: Set<String> = ["pay.tap", "receive.ln", "card.pay", "card.pickup", "deliver.id", "deliver.qr"]
    static let longStepsInBands = false
    static let logBandFloorsMs = [1_000, 2_000, 5_000, 10_000, 20_000, 30_000, 60_000, 120_000, 300_000, 600_000, 1_800_000, 3_600_000]

    /// The floor of `ms`'s log band (under a second, `roundMs`).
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
    let hour: String
    let net: String
    /// The hour (since 1970) from which it may be sent.
    let sendAfter: Int

    /// An event from what it was given, or nil: one field not on the list, or one
    /// value not on its list, and the whole event is dropped.
    static func make(_ given: [String: Any], net: String, now: Date, delayHours: Int, id: String) -> BetaEvent? {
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
        let hourNow = Int(floor(now.timeIntervalSince1970 / 3600))
        let delay = min(max(delayHours, 1), 6)
        return BetaEvent(id: id, step: step, ms: BetaSchema.msFor(step: step, ms: ms), outcome: outcome, code: code,
                         counts: counts, mint: mint, card: card, saved: saved, hour: BetaSchema.hourText(hourNow), net: net,
                         sendAfter: hourNow + delay)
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

    /// At most this many events kept; the oldest go first.
    static let capacity = 500
    /// At most this many in one batch; the rest wait for the next.
    static let batchMost = 100
    /// A batch is exactly one of these sizes, in bytes.
    static let smallBlock = 4096
    static let largeBlock = 16384
    /// The proof of work's leading zero bits (docs/BETA-REPORTS.md).
    static let powBits = 16
    /// A batch at most once an hour.
    static let spacing: TimeInterval = 3600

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
    }

    /// How one batch's post ended: the collector took it; it answered and did not (a refusal, counted against the hour);
    /// or it was never reached, nothing of the batch having gone (Tor left the network as Foxy was put away, the onion
    /// could not be reached), which is tried again at the next chance rather than an hour on.
    enum Outcome: Equatable { case took, refused, unreachable }
    /// Posts one batch to an onion address over Tor; says how it ended.
    typealias Transport = (_ url: URL, _ body: Data, _ circuit: String, _ done: @escaping (Outcome) -> Void) -> Void

    struct Saved: Codable, Equatable {
        var off = false
        var seen = false
        var tag: String?
        var week: Int?
        var lastTry: Double?
        /// Tries in a row that never reached the collector (`Outcome.unreachable`); nil for none.
        var unreached: Int?
    }
    /// After this many unreached tries in a row, the next waits the hour as any try does (red team of b5/build29-log, L3:
    /// an onion that cannot be reached is not asked at every return for ever).
    static let unreachedMost = 3

    private let lock = NSLock()
    private let dir: URL
    private let env: Env
    private let destination: String
    private let transport: Transport
    private var queue: [BetaEvent] = []
    private var saved = Saved()
    private var sending = false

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

    private var queueURL: URL { dir.appendingPathComponent("queue.json") }
    private var savedURL: URL { dir.appendingPathComponent("state.json") }

    // MARK: State

    struct State: Equatable {
        let beta: Bool
        let on: Bool
        let seen: Bool
        let count: Int
        /// Where batches go: empty until the collector exists.
        let destination: String
    }

    var state: State {
        lock.lock(); defer { lock.unlock() }
        return State(beta: env.beta, on: env.beta && !saved.off, seen: saved.seen,
                     count: env.beta ? queue.count : 0, destination: env.beta ? destination : "")
    }

    /// What is waiting, word for word as it would go: each event's text, oldest first.
    var waiting: [BetaEvent] {
        lock.lock(); defer { lock.unlock() }
        return env.beta ? queue : []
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

    /// The notice has been shown: from now on steps are kept (while the switch is on).
    func markSeen() {
        lock.lock(); defer { lock.unlock() }
        guard env.beta else { return }
        saved.seen = true
        writeSaved()
    }

    /// The switch. Off deletes everything waiting, and the week's tag, at once.
    func setOn(_ on: Bool) {
        lock.lock(); defer { lock.unlock() }
        guard env.beta else { return }
        saved.off = !on
        saved.seen = true
        if !on {
            queue = []
            saved.tag = nil
            saved.week = nil
            try? FileManager.default.removeItem(at: queueURL)
        }
        writeSaved()
    }

    /// DELETE on the BETA REPORTS screen: everything waiting goes; the switch stays.
    func clear() {
        lock.lock(); defer { lock.unlock() }
        queue = []
        try? FileManager.default.removeItem(at: queueURL)
    }

    // MARK: Keeping

    /// Keep one step from the page's message, or refuse it. True when kept.
    @discardableResult
    func record(_ given: [String: Any]) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard env.beta, saved.seen, !saved.off else { return false }
        let delay = 1 + Int(env.random(1).first ?? 0) % 6
        guard let event = BetaEvent.make(given, net: env.network(), now: env.now(), delayHours: delay,
                                         id: Self.hex(env.random(8))) else { return false }
        queue.append(event)
        if queue.count > Self.capacity { queue.removeFirst(queue.count - Self.capacity) }
        writeQueue()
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

    /// Send one batch if one is due: a beta build, the switch on, an address, Tor
    /// up, an hour since the last try, and events past their wait. `done` says
    /// whether a batch went out and was taken.
    func flushIfDue(done: ((Bool) -> Void)? = nil) {
        lock.lock()
        let now = env.now()
        guard env.beta, saved.seen, !saved.off, !sending,
              let url = Self.destinationURL(destination), env.torUp(),
              now.timeIntervalSince1970 - (saved.lastTry ?? 0) >= Self.spacing else {
            lock.unlock(); done?(false); return
        }
        let hourNow = Int(floor(now.timeIntervalSince1970 / 3600))
        let due = queue.filter { $0.sendAfter <= hourNow }
        guard !due.isEmpty else { lock.unlock(); done?(false); return }
        let tag = weeklyTag(now)
        let (body, sent) = Self.batch(Array(due.prefix(Self.batchMost)), tag: tag, batchId: Self.hex(env.random(8)),
                                      build: env.build, ios: env.ios, phone: env.phone)
        // set as it goes, so a second try cannot start while this one is out, nor after the app is killed mid-post
        let triedBefore = saved.lastTry
        saved.lastTry = now.timeIntervalSince1970
        writeSaved()
        sending = true
        lock.unlock()
        let ids = Set(sent.map { $0.id })
        // a circuit of its own: Tor keeps each login on circuits of its own (IsolateSOCKSAuth)
        let circuit = "beta-" + Self.hex(env.random(8))
        transport(url, body, circuit) { [weak self] outcome in
            guard let self else { return }
            self.lock.lock()
            self.sending = false
            let took = outcome == .took
            /* Never reached, nothing of it sent: not a try. The hour it set waits for the next one that reaches the
             * collector, so the next chance (Foxy back in front, Tor up again) sends it. A phone's batch failed as Tor left
             * the network at a put-away and waited more than an hour for the next (2026-11-28). */
            if outcome == .unreachable {
                let run = (self.saved.unreached ?? 0) + 1
                self.saved.unreached = run
                // three in a row: this one counts, and the next waits its hour
                if run < Self.unreachedMost { self.saved.lastTry = triedBefore }
            } else {
                self.saved.unreached = nil
            }
            if !self.saved.off { self.writeSaved() }
            if took {
                self.queue.removeAll { ids.contains($0.id) }
                // switched off while the batch was out: the queue's file was deleted then, and is not written again
                if !self.saved.off { self.writeQueue() }
            }
            self.lock.unlock()
            done?(took)
        }
    }

    /// One batch's body, exactly `smallBlock` or `largeBlock` bytes, and the
    /// events it carries (fewer than given when they do not all fit).
    static func batch(_ events: [BetaEvent], tag: String, batchId: String,
                      build: String, ios: String, phone: String) -> (Data, [BetaEvent]) {
        var carried = events
        let pow = proofOfWork(batchId)
        while true {
            let base: [String: Any] = [
                "v": BetaSchema.version, "batch": batchId, "tag": tag,
                "build": BetaSchema.buildField(build), "ios": BetaSchema.iosField(ios),
                "phone": BetaSchema.phoneField(phone), "pow": pow,
                "events": carried.map { $0.wire }, "pad": "",
            ]
            let bare = (try? JSONSerialization.data(withJSONObject: base, options: [.sortedKeys])) ?? Data()
            let size = bare.count <= smallBlock ? smallBlock : largeBlock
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
        let week = Int(floor(now.timeIntervalSince1970 / 604_800))
        if let tag = saved.tag, saved.week == week { return tag }
        let tag = Self.hex(env.random(8))
        saved.tag = tag
        saved.week = week
        writeSaved()
        return tag
    }

    static func hex(_ bytes: [UInt8]) -> String { bytes.map { String(format: "%02x", $0) }.joined() }

    // MARK: The file

    private func load() {
        if let d = try? Data(contentsOf: savedURL), let s = try? JSONDecoder().decode(Saved.self, from: d) { saved = s }
        if !saved.off, let d = try? Data(contentsOf: queueURL), let q = try? JSONDecoder().decode([BetaEvent].self, from: d) {
            queue = Array(q.suffix(Self.capacity))
        }
    }

    private func ensureDir() {
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        var u = dir
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? u.setResourceValues(values)
    }

    private func writeQueue() {
        ensureDir()
        guard let d = try? JSONEncoder().encode(queue) else { return }
        try? d.write(to: queueURL, options: Self.writeOptions)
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
