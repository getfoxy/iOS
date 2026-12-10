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
 * (`BetaReports.destination`), with its path made /p. Foundation and CryptoKit only, so tools/nativetests builds it in the
 * FoxyBetaReports module.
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
    /// board d20). true: TestFlight, Xcode and App Store builds alike. false: beta builds only (BetaGate's receipt rule).
    /// The one line to change; FoxyBridge+Problem.swift asks `maySend` before anything goes.
    static let allowOnAppStore = true

    /// Whether this build may send a report: a beta build always, an App Store build only while `allowOnAppStore`.
    static func maySend(isBeta: Bool, allowOnAppStore: Bool = ProblemReports.allowOnAppStore) -> Bool {
        isBeta || allowOnAppStore
    }
    /// The only fields a report has, at its top.
    static let topFields: Set<String> = ["answers", "app", "case", "from", "journal", "notes", "pasted", "path", "payment",
                                         "pow", "rk", "text", "v"]
    /// Where it may come from.
    static let froms: Set<String> = ["menu", "payment", "findlost"]
    /// What never leaves, anywhere in a report: a token, a payment request, a Nostr secret, an extended private key, an
    /// invoice, an LNURL, an offer (the page's `PROBLEM_NEVER`).
    static let never: [String] = [
        "cashu[AB][A-Za-z0-9_\\-+/=]{20,}", "(?i)creq[AB][A-Za-z0-9_\\-+/=]{20,}", "(?i)nsec1[02-9ac-hj-np-z]{20,}",
        "(?i)ncryptsec1[02-9ac-hj-np-z]{20,}", "(?i)[xyztuv]prv[1-9A-HJ-NP-Za-km-z]{50,}", "(?i)ln(bc|tb|bcrt)[0-9a-z]{30,}",
        "(?i)lnurl1[02-9ac-hj-np-z]{20,}", "(?i)lno1[02-9ac-hj-np-z]{20,}",
    ]

    /// The collector's address for reports: the beta collector's onion, path /p. Nil where it has none.
    static func destinationURL(_ beta: String = BetaReports.destination) -> URL? {
        guard let url = BetaReports.destinationURL(beta), let host = url.host else { return nil }
        return URL(string: "http://\(host.lowercased())/p")
    }

    /// Nil where the report may go; else why not, in a word.
    static func check(_ body: Data) -> String? {
        guard !body.isEmpty else { return "empty" }
        guard body.count <= largest else { return "too large" }
        guard let text = String(data: body, encoding: .utf8) else { return "not text" }
        guard let any = try? JSONSerialization.jsonObject(with: body), let o = any as? [String: Any] else { return "not an object" }
        if let extra = o.keys.first(where: { !topFields.contains($0) }) { return "field \(extra)" }
        guard (o["v"] as? NSNumber)?.intValue == 1 else { return "version" }
        guard let code = o["case"] as? String, isCaseCode(code) else { return "case" }
        guard let pow = o["pow"] as? String, powHolds(code: code, pow: pow) else { return "pow" }
        guard let from = o["from"] as? String, froms.contains(from) else { return "from" }
        guard let words = o["text"] as? String, words.count <= 600 else { return "text" }
        guard let rk = o["rk"] as? String, isKey(rk) else { return "rk" }
        for pattern in never where text.range(of: pattern, options: .regularExpression) != nil { return "secret" }
        return nil
    }

    // MARK: replies (the page's 08r-problem-reply.js)

    /// The answer to a reply's lookup is always exactly this many bytes (the collector's `ANSWER_BYTES`), a reply or none.
    static let replyAnswerBytes = 4096

    /// The collector's address for replies: the same onion, path /q. Nil where it has none.
    static func replyURL(_ beta: String = BetaReports.destination) -> URL? {
        guard let url = destinationURL(beta), let host = url.host else { return nil }
        return URL(string: "http://\(host)/q")
    }

    /// A report's reply secret, or the hash of one: 64 lowercase hex.
    static func isKey(_ s: String) -> Bool {
        s.utf8.count == 64 && s.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }

    /// The lookup's body, the secret and nothing else: {"k":"<64 hex>"} (72 bytes). Nil for anything not a secret's shape.
    static func replyLookup(_ key: String) -> Data? {
        isKey(key) ? Data("{\"k\":\"\(key)\"}".utf8) : nil
    }

    /// The collector's answer, as the page reads it, where it is one: 200 and exactly `replyAnswerBytes`.
    static func replyAnswer(status: Int, body: String) -> String? {
        status == 200 && body.utf8.count == replyAnswerBytes ? body : nil
    }

    /// "FX-" and six of Crockford's base32 (no I, L, O or U).
    static func isCaseCode(_ s: String) -> Bool {
        s.range(of: "^FX-[0-9A-HJKMNP-TV-Z]{6}$", options: .regularExpression) != nil
    }

    static func powHolds(code: String, pow: String) -> Bool {
        guard (1...10).contains(pow.count), pow.allSatisfy({ $0.isASCII && $0.isNumber }) else { return false }
        return BetaReports.leadingZeroBits(SHA256.hash(data: Data("foxy-problem-1:\(code):\(pow)".utf8))) >= powBits
    }
}
