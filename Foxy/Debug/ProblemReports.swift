import Foundation
import CryptoKit

/* REPORT A PROBLEM (Build 33, docs/PROBLEM-REPORTS.md): the phone's own check of a report the page built and the person
 * saw on WHAT'S SENT, before it goes to the beta collector's onion (path /p, beside beta reports' /r).
 *
 * The page makes the report from allowlists (build/wallet/08q-problem.js) and sends the exact text it showed. This file
 * holds it again, so a page that went wrong cannot send more: one JSON object, at most `largest` bytes, only the listed
 * fields at the top, version 1, a case code of its one shape with a proof of work that holds over it, and none of the
 * shapes of a token, a key, an invoice or a request anywhere in it (`never`). The collector holds every field again
 * (FoxyBeta server/lib/problem.js).
 *
 * Sent only when the person presses SEND, on a TestFlight or Xcode build, and on an App Store build while
 * `allowOnAppStore` is true (it is now: it is their choice),
 * only to an onion address and only through Tor (OnionPost). The address is the beta collector's own
 * (`Diagnostics.destination`), with its path made /p. Foundation and CryptoKit only, so tools/nativetests builds it in the
 * FoxyDiagnostics module.
 *
 * Replies: the report carries `rk`, the hash of a secret the page made and keeps with the case code. The page asks for a
 * reply with that secret (op `reply`): it goes only to the same onion, path /q, alone in a body of fixed size
 * (`replyLookup`), on a circuit of its own, and is never logged. */
enum ProblemReports {
    /// The largest report, in bytes (the collector refuses more).
    static let largest = 65_536
    /// The proof of work's leading zero bits over "foxy-problem-1:<case>:<pow>" (the page's `PROBLEM_POW_BITS`).
    static let powBits = 20
    /// Whether an App Store install may send a report when the person presses SEND (the keeper's decision is pending,
    /// board d20). true: TestFlight, Xcode and App Store builds alike. false: beta builds only (DiagnosticsGate's receipt rule).
    /// The one line to change; FoxyBridge+Problem.swift asks `maySend` before anything goes.
    static let allowOnAppStore = true

    /// Whether this build may send a report: a beta build always, an App Store build only while `allowOnAppStore`.
    static func maySend(isSandbox: Bool, allowOnAppStore: Bool = ProblemReports.allowOnAppStore) -> Bool {
        isSandbox || allowOnAppStore
    }
    /// The only fields a report has, at its top.
    static let topFields: Set<String> = ["answers", "app", "case", "from", "journal", "notes", "pasted", "path", "payment",
                                         "pow", "rk", "text", "v"]
    /// Where it may come from.
    static let froms: Set<String> = ["menu", "payment", "findlost", "chat"]
    /// What never leaves, anywhere in a report: a token, a payment request, a Nostr secret, an extended private key, an
    /// invoice, an LNURL, an offer (the page's `PROBLEM_NEVER`).
    static let never: [String] = [
        "cashu[AB][A-Za-z0-9_\\-+/=]{20,}", "(?i)creq[AB][A-Za-z0-9_\\-+/=]{20,}", "(?i)nsec1[02-9ac-hj-np-z]{20,}",
        "(?i)ncryptsec1[02-9ac-hj-np-z]{20,}", "(?i)[xyztuv]prv[1-9A-HJ-NP-Za-km-z]{50,}", "(?i)ln(bc|tb|bcrt)[0-9a-z]{30,}",
        "(?i)lnurl1[02-9ac-hj-np-z]{20,}", "(?i)lno1[02-9ac-hj-np-z]{20,}",
    ]

    /// The collector's address for reports: the beta collector's onion, path /p. Nil where it has none.
    static func destinationURL(_ beta: String = Diagnostics.destination) -> URL? {
        guard let url = Diagnostics.destinationURL(beta), let host = url.host else { return nil }
        return URL(string: "http://\(host.lowercased())/p")
    }

    /// Nil where the report may go; else why not, in a word.
    static func check(_ body: Data) -> String? {
        guard !body.isEmpty else { return "empty" }
        guard body.count <= largest else { return "too large" }
        guard let text = String(data: body, encoding: .utf8) else { return "not text" }
        guard let any = try? JSONSerialization.jsonObject(with: body), let o = any as? [String: Any] else { return "not an object" }
        // (outside audit #3, the M1 mirror) a key written twice: the checks here read one, the collector the other
        if repeatsAKey(body) { return "repeated key" }
        if let extra = o.keys.first(where: { !topFields.contains($0) }) { return "field \(extra)" }
        guard HelpTeam.isOne(o["v"]) else { return "version" }
        guard let code = o["case"] as? String, isCaseCode(code) else { return "case" }
        guard let pow = o["pow"] as? String, powHolds(code: code, pow: pow) else { return "pow" }
        guard let from = o["from"] as? String, froms.contains(from) else { return "from" }
        guard let words = o["text"] as? String, words.count <= 600 else { return "text" }
        guard let rk = o["rk"] as? String, isKey(rk) else { return "rk" }
        if holdsNever(text) { return "secret" }
        // (Build 34 audit M1) and every key and string as it reads once decoded: a \u escape hides nothing
        if neverIn(o) { return "secret" }
        return nil
    }

    /// (Outside audit #3, the M1 mirror) Whether any object in a JSON text names a key twice (as it reads once decoded: `t\u0065xt`
    /// is `text`). JSONSerialization keeps one of the two and the checks read that one; the collector's JavaScript keeps the
    /// last. Text that is not JSON as this reads it is taken as repeating one. One pass over the bytes, no copy of the text.
    static func repeatsAKey(_ body: Data) -> Bool {
        let b = [UInt8](body)
        var i = 0
        var repeated = false
        func space() { while i < b.count, b[i] == 0x20 || b[i] == 0x09 || b[i] == 0x0A || b[i] == 0x0D { i += 1 } }
        func string() -> String? {
            guard i < b.count, b[i] == 0x22 else { return nil }
            i += 1
            let start = i
            var escaped = false
            while i < b.count, b[i] != 0x22 {
                if b[i] == 0x5C { escaped = true; i += 2 } else { i += 1 }
            }
            guard i < b.count else { return nil }
            let raw = b[start..<i]
            i += 1
            if !escaped { return String(decoding: raw, as: UTF8.self) }
            return (try? JSONSerialization.jsonObject(with: Data([0x22] + raw + [0x22]), options: .fragmentsAllowed)) as? String
        }
        func value(_ depth: Int) -> Bool {
            guard depth <= 64 else { return false }
            space()
            guard i < b.count else { return false }
            switch b[i] {
            case 0x7B:
                i += 1
                var keys = Set<String>()
                space()
                if i < b.count, b[i] == 0x7D { i += 1; return true }
                while true {
                    space()
                    guard let k = string() else { return false }
                    if !keys.insert(k).inserted { repeated = true }
                    space()
                    guard i < b.count, b[i] == 0x3A else { return false }
                    i += 1
                    guard value(depth + 1) else { return false }
                    space()
                    guard i < b.count else { return false }
                    if b[i] == 0x2C { i += 1; continue }
                    if b[i] == 0x7D { i += 1; return true }
                    return false
                }
            case 0x5B:
                i += 1
                space()
                if i < b.count, b[i] == 0x5D { i += 1; return true }
                while true {
                    guard value(depth + 1) else { return false }
                    space()
                    guard i < b.count else { return false }
                    if b[i] == 0x2C { i += 1; continue }
                    if b[i] == 0x5D { i += 1; return true }
                    return false
                }
            case 0x22:
                return string() != nil
            default:
                let from = i
                while i < b.count, b[i] != 0x2C, b[i] != 0x7D, b[i] != 0x5D, b[i] != 0x20, b[i] != 0x09, b[i] != 0x0A, b[i] != 0x0D { i += 1 }
                return i > from
            }
        }
        let read = value(0)
        space()
        return repeated || !read || i != b.count
    }

    /// (Build 34 audit review R5) `never`, compiled once: a report of 64 kB has thousands of strings, and compiling each
    /// pattern again for each of them took about 50 ms on a Mac.
    static let neverCompiled: [NSRegularExpression] = never.map { try! NSRegularExpression(pattern: $0) }

    /// (Outside audit #2, M1-M3) The characters a person does not see, taken out before `never` is read: the page's own list
    /// (26x-help-chat.js `hcRefuse`).
    static let invisible = try! NSRegularExpression(pattern:
        "[\\u00ad\\u034f\\u061c\\u115f\\u1160\\u17b4\\u17b5\\u180b-\\u180f\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u206f\\u3164\\ufe00-\\ufe0f\\ufeff\\uffa0]")

    /// Whether a text holds one of `never`'s shapes: as it is, and (outside audit #2, M1-M3) as a person reads it, NFKC
    /// (fullwidth letters are letters) with invisible characters taken out, as the page's `hcRefuse` reads it.
    static func holdsNever(_ s: String) -> Bool {
        func holds(_ t: String) -> Bool {
            let range = NSRange(t.startIndex..., in: t)
            return neverCompiled.contains { $0.firstMatch(in: t, options: [], range: range) != nil }
        }
        if holds(s) { return true }
        let n = s.precomposedStringWithCompatibilityMapping
        var seen = invisible.stringByReplacingMatches(in: n, options: [], range: NSRange(n.startIndex..., in: n), withTemplate: "")
        // (outside audit #3, Android M11 parity) and every other format character (\p{Cf}: tag characters, annotation marks)
        if seen.unicodeScalars.contains(where: { $0.properties.generalCategory == .format }) {
            seen = String(String.UnicodeScalarView(seen.unicodeScalars.filter { $0.properties.generalCategory != .format }))
        }
        return seen != s && holds(seen)
    }

    /// (Build 34 audit M1) Whether any key or string anywhere in a decoded JSON value holds one of `never`'s shapes.
    /// Deeper than 32 is taken as holding one: nothing the page makes nests so far. (Review R5) Every key and string is
    /// gathered first, one to a line, and the list read once: no pattern of `never` takes a line break, so none runs
    /// across two of them.
    static func neverIn(_ v: Any) -> Bool {
        var parts: [String] = []
        var tooDeep = false
        func gather(_ v: Any, _ depth: Int) {
            if tooDeep { return }
            if depth > 32 { tooDeep = true; return }
            if let s = v as? String { parts.append(s) }
            else if let a = v as? [Any] { for x in a { gather(x, depth + 1) } }
            else if let o = v as? [String: Any] { for (k, x) in o { parts.append(k); gather(x, depth + 1) } }
        }
        gather(v, 0)
        return tooDeep || holdsNever(parts.joined(separator: "\n"))
    }

    // MARK: replies (the page's 08r-problem-reply.js)

    /// The answer to a reply's lookup is always exactly this many bytes (the collector's `ANSWER_BYTES`), a reply or none.
    static let replyAnswerBytes = 4096

    /// The collector's address for replies: the same onion, path /q. Nil where it has none.
    static func replyURL(_ beta: String = Diagnostics.destination) -> URL? {
        guard let url = destinationURL(beta), let host = url.host else { return nil }
        return URL(string: "http://\(host)/q")
    }

    /// A report's reply secret, or the hash of one: 64 lowercase hex.
    static func isKey(_ s: String) -> Bool {
        s.utf8.count == 64 && s.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }

    /// The proof of work on a reply's lookup (review M2): SHA-256 of "foxy-q-1:<secret>:<hour>:<w>" starts with this many
    /// zero bits (the collector's `LOOKUP_POW_BITS`), so a flood of lookups costs its sender about 260,000 hashes each.
    /// `hour` is the Unix hour (the collector takes the hour before and after too); `w` is 16 hex.
    static let lookupPowBits = 18

    /// The Unix hour a lookup's work is made over.
    static func lookupHour(_ now: Date = Date()) -> Int { Int((now.timeIntervalSince1970 / 3600).rounded(.down)) }

    /// The work for one lookup: the first `w` (16 hex, counted up from 0) whose hash holds. One buffer, rewritten in place.
    /// `start`: the number the search counts up from (the lookup's from 0; an answer's, Build 34, from a random one, so two
    /// answers in one hour never carry the same work: HelpTeam.answerPost).
    static func lookupWork(key: String, hour: Int, bits: Int = lookupPowBits, label: String = "foxy-q-1", start: UInt64 = 0) -> String {
        var buf = Array("\(label):\(key):\(hour):".utf8)
        let at = buf.count
        buf.append(contentsOf: [UInt8](repeating: 48, count: 16))
        let digits = Array("0123456789abcdef".utf8)
        var n: UInt64 = start
        while true {
            var v = n
            for i in stride(from: 15, through: 0, by: -1) { buf[at + i] = digits[Int(v & 15)]; v >>= 4 }
            if Diagnostics.leadingZeroBits(SHA256.hash(data: buf)) >= bits { return String(decoding: buf[at...], as: UTF8.self) }
            n &+= 1
        }
    }

    static func lookupWorkHolds(key: String, hour: Int, work: String, bits: Int = lookupPowBits, label: String = "foxy-q-1") -> Bool {
        guard work.utf8.count == 16, work.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else { return false }
        return Diagnostics.leadingZeroBits(SHA256.hash(data: Data("\(label):\(key):\(hour):\(work)".utf8))) >= bits
    }

    /// The lookup's body, the secret and its work and nothing else: {"k":"<64 hex>","w":"<16 hex>"} (95 bytes). Nil for
    /// anything not a secret's shape, and on a build that may not send a report (review L3: lookups follow `maySend`).
    /// (Build 34) `start`: where the work's search begins, a random number (as an answer's: HelpTeam.answerPost), so a
    /// screen that asks about one case every few seconds never sends the same work twice in an hour: the collector
    /// refuses work it has seen, and would answer "no reply" until the hour turned. The same cost on average.
    static func replyLookup(_ key: String, hour: Int = lookupHour(), isSandbox: Bool,
                            allowOnAppStore: Bool = ProblemReports.allowOnAppStore,
                            start: UInt64 = UInt64.random(in: .min ... .max)) -> Data? {
        guard maySend(isSandbox: isSandbox, allowOnAppStore: allowOnAppStore), isKey(key) else { return nil }
        return Data("{\"k\":\"\(key)\",\"w\":\"\(lookupWork(key: key, hour: hour, start: start))\"}".utf8)
    }

    /// The bridge's answer when a lookup would come within `OnionSpacing.gap` of a beta batch (the page's
    /// PROBLEM_REPLY_SPACING): asked again later, and the hour not used.
    static let replyNotNow = "Not now: asked again later."

    /// (Build 34 review of reply-fast) The bridge's answer to a watch's lookup not sent: its screen went, money started
    /// moving or a card sheet came up before it went, or its name was not one the watch may use (ReplyWatches). The page's
    /// PROBLEM_REPLY_WATCH_ENDED: nothing went, the hour given back.
    static let replyWatchEnded = "Not sent: the screen's watch stopped."

    /// (Build 34 audit review R1) The bridge's answer to a report while a beta batch left under `OnionSpacing.gap` ago:
    /// "Not yet: <seconds> s", read by the page (08q-problem.js PROBLEM_NOT_YET), which waits that long, says so, and
    /// sends again. Nothing went.
    static func reportNotYet(_ wait: TimeInterval) -> String { "Not yet: \(max(1, Int(wait.rounded(.up)))) s" }

    /// (Build 34 audit review R1) The bridge's answer to a report while Foxy is not in front: nothing went.
    static let reportAway = "Foxy was put away before the report went. Nothing was sent."

    /// (Build 34) A collector that carries the team's signed messages answers every lookup with exactly this many bytes
    /// (docs/HELP-CHAT.md); one that does not yet, with `replyAnswerBytes`. Either is taken, nothing else.
    static let replyAnswerBytesSigned = 8192

    /// The collector's answer, as the page reads it, where it is one: 200 and exactly `replyAnswerBytes` (or, from Build 34,
    /// `replyAnswerBytesSigned`).
    static func replyAnswer(status: Int, body: String) -> String? {
        let n = body.utf8.count
        return status == 200 && (n == replyAnswerBytes || n == replyAnswerBytesSigned) ? body : nil
    }

    /// "FX-" and six of Crockford's base32 (no I, L, O or U).
    static func isCaseCode(_ s: String) -> Bool {
        s.range(of: "^FX-[0-9A-HJKMNP-TV-Z]{6}$", options: .regularExpression) != nil
    }

    static func powHolds(code: String, pow: String) -> Bool {
        guard (1...10).contains(pow.count), pow.allSatisfy({ $0.isASCII && $0.isNumber }) else { return false }
        return Diagnostics.leadingZeroBits(SHA256.hash(data: Data("foxy-problem-1:\(code):\(pow)".utf8))) >= powBits
    }
}

/* Review M1: a reply's lookup and a beta batch never reach the onion within `gap` of each other, either side, so a
 * collector that logs arrival times cannot pair a case with the beta weekly tag. The bridge claims a lookup
 * (`replyClaim`: refused while a batch went, or is planned, within the gap); a batch asks `diagWait` before its try (a
 * front try waits it out, a put-away try is left for the next time) and says when it goes (`diagTried`) and when the next
 * is planned (`diagPlanned`). In memory only. */
final class OnionSpacing {
    static let shared = OnionSpacing()
    static let gap: TimeInterval = 120

    private let lock = NSLock()
    private var diagAt: Date?
    private var diagNext: Date?
    private var replyAt: Date?
    /// (outside audit #3, Android M11 parity) What `replyAt` was before the last claim, for `giveBack`.
    private var replyBefore: Date?

    func diagPlanned(_ at: Date?) { lock.lock(); diagNext = at; lock.unlock() }

    /// (Build 34 outside audit #2, NEW-H1) The try planned for `at` is over and sent nothing (skipped, nothing due, beta
    /// reports off): the plan goes, so lookups are not refused for it. A later plan is left as it is.
    func diagUnplanned(_ at: Date) { lock.lock(); if diagNext == at { diagNext = nil }; lock.unlock() }

    /// A batch leaves now: noted, and true. (Build 34 outside audit #2, H7) False, and nothing noted, where a lookup or a
    /// report went within `gap` before it (one that claimed between the try's `diagWait` and this): the batch stays.
    @discardableResult
    func diagTried(_ at: Date = Date()) -> Bool {
        lock.lock(); defer { lock.unlock() }
        if let r = replyAt, abs(at.timeIntervalSince(r)) < Self.gap { return false }
        diagAt = at
        diagNext = nil
        return true
    }

    /// Seconds a beta batch must still wait for the last lookup to be `gap` behind it; 0 when it may go. A report held
    /// back to go later (`reportClaim`) counts from when it goes.
    func diagWait(_ now: Date = Date()) -> TimeInterval {
        lock.lock(); defer { lock.unlock() }
        guard let r = replyAt else { return 0 }
        let since = now.timeIntervalSince(r)
        if since < 0 { return min(-since, 2 * Self.gap) + Self.gap }
        return since < Self.gap ? Self.gap - since : 0
    }

    /// (Build 34 audit H7, review R1) A report (/p) the person sent. 0, and the report noted as going now (so no batch goes
    /// within `gap` after it: a planned one asks `diagWait` before its try), where no batch left within `gap` before now.
    /// Else the seconds until it is `gap` behind, and nothing noted: the phone does not hold the report itself (the page
    /// waits, saying so, and sends it again: 08q-problem.js). A batch is noted only as it leaves (Diagnostics.attempt), so
    /// on a build with no beta reports, or with them off, this is always 0.
    func reportClaim(_ now: Date = Date()) -> TimeInterval {
        lock.lock(); defer { lock.unlock() }
        if let b = diagAt {
            let since = now.timeIntervalSince(b)
            /* (outside audit #3, iOS LOW) the clock set back within the two minutes (the batch's time ahead of now) waits the
             * whole two minutes, as `replyClaim` holds them: it waited for nothing and went beside the batch */
            if abs(since) < Self.gap { return Self.gap - max(0, since) }
        }
        replyBefore = replyAt
        replyAt = now
        return 0
    }

    /// True, and the lookup noted, when no batch went within `gap` before now and none is planned within `gap` after.
    func replyClaim(_ now: Date = Date()) -> Bool {
        lock.lock(); defer { lock.unlock() }
        if let b = diagAt, abs(now.timeIntervalSince(b)) < Self.gap { return false }
        if let n = diagNext, n.timeIntervalSince(now) > -Self.gap, n.timeIntervalSince(now) < Self.gap { return false }
        replyBefore = replyAt
        replyAt = now
        return true
    }

    /// (outside audit #3, Android M11 parity) The claim made at `at` (`reportClaim`, `replyClaim`) given back: the post it was
    /// for never reached the onion (Tor did not take it, `OnionPost.Failure.nothingReached`), so no beta batch waits for it.
    /// Only the last claim, and only while it is the one noted.
    func giveBack(_ at: Date) {
        lock.lock(); defer { lock.unlock() }
        guard replyAt == at else { return }
        replyAt = replyBefore
        replyBefore = nil
    }
}

/* (Build 34 review of reply-fast, M1 and M2) A screen's watch of one case (26x-report-replies.js `rpWatch`): the page names
 * the visit (16 hex, made per visit), and every lookup of that visit goes on one circuit, "reply-w-<name>", so a watch of
 * ten minutes holds one rendezvous with the collector, not one for every lookup. The name is bound to the first case asked
 * on it and never carries another (a collector would see two cases on one circuit). When the screen goes the page ends it
 * (`end`): nothing more is posted on it, and the bridge stops the lookup in flight and asks Tor to close its circuits
 * (FoxyBridge+Problem `replyEnd`). Nothing is posted on it while money moves or a card sheet is up (`mayPost`, asked again
 * right before the post, after the proof of work). In memory only, at most `most` names. */
final class ReplyWatches {
    static let most = 256
    private let lock = NSLock()
    private var bound: [String: String] = [:]
    private var order: [String] = []
    private var ended: Set<String> = []

    var count: Int { lock.lock(); defer { lock.unlock() }; return bound.count + ended.count }

    /// 16 lowercase hex: the page's name for one visit.
    static func isLabel(_ s: String) -> Bool {
        s.utf8.count == 16 && s.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }

    static func circuitName(_ label: String) -> String { "reply-w-" + label }

    /// The visit's circuit for this case, or nil: a name of another shape, a case code of another shape, a name already
    /// bound to another case, or a watch that has ended.
    func circuit(_ label: String, caseCode: String) -> String? {
        guard Self.isLabel(label), ProblemReports.isCaseCode(caseCode) else { return nil }
        lock.lock(); defer { lock.unlock() }
        if ended.contains(label) { return nil }
        if let c = bound[label] { return c == caseCode ? Self.circuitName(label) : nil }
        bound[label] = caseCode
        order.append(label)
        while order.count > Self.most / 2 {
            let old = order.removeFirst()
            bound[old] = nil
        }
        return Self.circuitName(label)
    }

    /// Whether a lookup of this watch may be posted now: not ended, no money moving, no card sheet up.
    func mayPost(_ label: String, moneyOut: Bool, cardUp: Bool) -> Bool {
        lock.lock(); defer { lock.unlock() }
        return !moneyOut && !cardUp && bound[label] != nil && !ended.contains(label)
    }

    /// (Outside audit #2, NEW-H3) The page went (a reload, its process ended): every watch ends. The circuit names to close.
    func endAll() -> [String] {
        lock.lock(); defer { lock.unlock() }
        let labels = Array(bound.keys)
        for label in labels {
            bound[label] = nil
            ended.insert(label)
            if ended.count > Self.most / 2 { ended.remove(ended.first!) }
        }
        order.removeAll()
        return labels.map(Self.circuitName)
    }

    /// The screen went: the watch ends (never asked on again). The circuit name to close, or nil for a watch never begun.
    @discardableResult
    func end(_ label: String) -> String? {
        guard Self.isLabel(label) else { return nil }
        lock.lock(); defer { lock.unlock() }
        guard bound[label] != nil else { return nil }
        bound[label] = nil
        order.removeAll { $0 == label }
        ended.insert(label)
        if ended.count > Self.most / 2 { ended.remove(ended.first!) }
        return Self.circuitName(label)
    }
}
