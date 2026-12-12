import Foundation
import CryptoKit

/* ASK FOXY's help threads (Build 34, docs/HELP-CHAT.md): the Foxy team's signed messages and the phone's sealed answers.
 *
 * The team's message to a case (its words, whether the case is closed, and at most one REQUEST for some of this phone's
 * facts) comes back in a reply's lookup (ProblemReports `replyLookup`, the collector's /q). The phone takes it as the
 * team's only when it is signed, Ed25519, by a key pinned here (`messageKeys`), over "foxy-team-1\n" and the message's own
 * bytes, and only when the message names this case and this case's reply id (`rk`): a collector, a host or anyone between
 * cannot make one, nor move one from another case. `readAnswer` makes the page's answer afresh from the collector's: the
 * day, the plain reply, and `team` (the message, signature held) or `forged` (it did not); anything else the collector
 * sent, under any name, never reaches the page.
 *
 * An answer to a request (what the person approved, or "declined") is sealed here, Foxy seal v1 (FoxySeal.swift, the
 * copy of FoxyOps seal/swift), kind "problem", to the team's inbox keys pinned here (`inboxKeys`), bound to the case code
 * (context "foxy-answer-1:<case>"), and posted with the case's secret and a proof of work to the same onion, path /a. The
 * collector reads none of it.
 *
 * Until the keeper pins the keys (both lists empty), no message is taken as the team's and no answer can be sent: the page
 * says so. Foundation and CryptoKit only, so tools/nativetests builds it in the FoxyBetaReports module. */
enum HelpTeam {
    /// The team's message keys: Ed25519, raw 32 bytes as 64 lowercase hex. Empty until the keeper pins them.
    static let messageKeys: [String] = ["d0019ee2e7bfe3551aa5cef80415ebcad9c4e70a2ff78f377a9856047b285fef"]
    /// The team's inbox keys (main and spare): X25519, raw 32 bytes as 64 lowercase hex (sealed-and-spare PLAN.md section 3).
    /// Empty until the keeper pins them.
    static let inboxKeys: [String] = ["1b602f1f4eb1a80b29be5794c571f0c584cb18fe5aaba3b56bdd85abb207523a", "d28c6c4378ebcca3ce3c615cd26a58163f6e1638aa2f8c2b37f2f16d65f44d0a"]

    static let label = "foxy-team-1\n"
    /// The largest signed message, in bytes: the most that fits the collector's answer of exactly 8,192 bytes,
    /// {"d":"YYYY-MM-DD","m":"<base64>","p":"","r":"","s":"<88>"} is 134 bytes and the base64, so the base64 is at most
    /// 8,058 characters, 4 for every 3 bytes: 2,014 groups, 6,042 bytes (team review L1: 6,144 did not fit).
    static let messageMax = 6042
    /// The largest answer, in bytes, before it is sealed (the page's HELP_ANSWER_MAX).
    static let answerMax = 65_536
    /// The proof of work on an answer's post: SHA-256 of "foxy-a-1:<secret>:<hour>:<w>" starts with this many zero bits.
    static let answerPowBits = 18
    static let answerPowLabel = "foxy-a-1"

    static func hexData(_ s: String) -> Data? {
        guard s.utf8.count == 64, ProblemReports.isKey(s) else { return nil }
        var out = Data(capacity: 32)
        var i = s.startIndex
        while i < s.endIndex {
            let j = s.index(i, offsetBy: 2)
            guard let b = UInt8(s[i..<j], radix: 16) else { return nil }
            out.append(b)
            i = j
        }
        return out
    }

    /// A case's reply id, as the report carried it: SHA-256 of "foxy-reply-1:<secret>", hex.
    static func replyId(_ key: String) -> String {
        SHA256.hash(data: Data("foxy-reply-1:\(key)".utf8)).map { String(format: "%02x", $0) }.joined()
    }

    /// The message's bytes, where its signature holds under one of `keys` and it names this case and its reply id.
    static func verified(message m: String, signature s: String, key: String, caseCode: String, keys: [String]) -> Data? {
        guard let mb = Data(base64Encoded: m), !mb.isEmpty, mb.count <= messageMax,
              let sig = Data(base64Encoded: s), sig.count == 64 else { return nil }
        let signed = Data(label.utf8) + mb
        let holds = keys.contains { k in
            guard let raw = hexData(k), let pk = try? Curve25519.Signing.PublicKey(rawRepresentation: raw) else { return false }
            return pk.isValidSignature(sig, for: signed)
        }
        guard holds,
              let any = try? JSONSerialization.jsonObject(with: mb), let o = any as? [String: Any],
              isOne(o["v"]), o["case"] as? String == caseCode,
              let rk = o["rk"] as? String, rk == replyId(key) else { return nil }
        return mb
    }

    /// The page's answer to a lookup, made afresh from the collector's (already of its size: ProblemReports.replyAnswer):
    /// {"d","r"} and `team` or `forged`. Nil where the collector's is not one.
    /// (Build 34 audit H6) Once the team's keys are pinned, a plain reply (Build 33's, not signed) is dropped here, words
    /// and all: a collector that strips a message's signature could otherwise speak in the team's place.
    static func readAnswer(_ body: String, key: String, caseCode: String, keys: [String] = messageKeys) -> String? {
        guard let any = try? JSONSerialization.jsonObject(with: Data(body.utf8)), let o = any as? [String: Any],
              let d = o["d"] as? String, let r = o["r"] as? String else { return nil }
        var out: [String: Any] = ["d": d, "r": keys.isEmpty ? r : ""]
        let m = o["m"] as? String ?? ""
        let s = o["s"] as? String ?? ""
        if !m.isEmpty || !s.isEmpty {
            if ProblemReports.isCaseCode(caseCode), ProblemReports.isKey(key),
               let mb = verified(message: m, signature: s, key: key, caseCode: caseCode, keys: keys) {
                out["team"] = String(decoding: mb, as: UTF8.self)
            } else {
                out["forged"] = true
            }
        }
        guard let data = try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]) else { return nil }
        return String(decoding: data, as: UTF8.self)
    }

    /// The collector's address for answers: the same onion, path /a. Nil where it has none.
    static func answerURL(_ beta: String = BetaReports.destination) -> URL? {
        guard let url = ProblemReports.destinationURL(beta), let host = url.host else { return nil }
        return URL(string: "http://\(host)/a")
    }

    /// Why an answer the page made may not go, in a word; nil where it may: one JSON object of this case, version 1, at
    /// most `answerMax` bytes, and none of the shapes of a token, a key or an invoice anywhere in it.
    static func answerCheck(_ body: Data, caseCode: String) -> String? {
        guard !body.isEmpty, body.count <= answerMax else { return "size" }
        guard let text = String(data: body, encoding: .utf8) else { return "not text" }
        guard let any = try? JSONSerialization.jsonObject(with: body), let o = any as? [String: Any] else { return "not an object" }
        // (outside audit #3, the M1 mirror) a key written twice: this reads one, the collector the other
        if ProblemReports.repeatsAKey(body) { return "repeated key" }
        guard isOne(o["v"]), o["case"] as? String == caseCode,
              let req = o["req"] as? String, req.range(of: "^[a-z0-9]{4,16}$", options: .regularExpression) != nil,
              isBool(o["ok"]) else { return "shape" }
        if ProblemReports.holdsNever(text) { return "secret" }
        // (Build 34 audit M1) and every string as it reads once decoded: a \u escape hides nothing
        if ProblemReports.neverIn(o) { return "secret" }
        return nil
    }

    /// (Build 34 audit M1) The number 1 as JSON writes it: not true, not 1.9, not "1".
    static func isOne(_ v: Any?) -> Bool {
        guard let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), !CFNumberIsFloatType(n) else { return false }
        return n.int64Value == 1
    }

    /// (Build 34 audit M1) true or false as JSON writes them: not 0 or 1.
    static func isBool(_ v: Any?) -> Bool {
        guard let n = v as? NSNumber else { return false }
        return CFGetTypeID(n) == CFBooleanGetTypeID()
    }

    /// (Build 34 audit M4) What the page is told when an answer's post timed out before it went: not the words of one that
    /// may have arrived (08s-help.js HELP_MAYBE_SENT), so the person may send it again.
    static let answerNotReached = "It could not be reached in time. Nothing was sent."


    /// The post's body: {"k":<secret>,"s":<the sealed answer, base64>,"w":<work>}. Nil where it may not go (no inbox key
    /// pinned, not a case's secret, an answer that fails `answerCheck`). The work's search starts from a random number
    /// (team review), so no two answers share it.
    static func answerPost(key: String, caseCode: String, body: Data, inboxKeys: [String] = inboxKeys,
                           hour: Int = ProblemReports.lookupHour(), start: UInt64 = UInt64.random(in: .min ... .max)) -> Data? {
        guard ProblemReports.isKey(key), ProblemReports.isCaseCode(caseCode), answerCheck(body, caseCode: caseCode) == nil else { return nil }
        let recipients = inboxKeys.compactMap(hexData)
        guard !recipients.isEmpty, recipients.count == inboxKeys.count,
              let sealed = try? FoxySeal.seal(kind: "problem", body: body, recipients: recipients,
                                              context: Data("foxy-answer-1:\(caseCode)".utf8)) else { return nil }
        let w = ProblemReports.lookupWork(key: key, hour: hour, bits: answerPowBits, label: answerPowLabel, start: start)
        let out: [String: String] = ["k": key, "s": sealed.base64EncodedString(), "w": w]
        return try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
    }
}
