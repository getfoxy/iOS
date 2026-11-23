import Foundation

/// What the three payment deliveries (FoxyBridge+Delivery.swift) let the page send, apart from the bridge so the rules can be
/// tested on a Mac (tools/nativetests, module FoxyDeliveryRules; in the app it is part of Foxy).
///
/// Red team 2026-11-22 NET-H2: a script that ran in the page could hand what the page holds to an address of its own through
/// `httpsPost`, `onionPost` or `nostrSend`, and nothing native asked. HostApprovals is the one native answer to "a script ran in
/// the page", and it now guards `httpsPost` as it guards `mintRequest`: the first payment to a website Foxy has not contacted asks
/// in an alert iOS draws. `onionPost` and `nostrSend` are every payment between two Foxys, so an alert per peer or relay would be
/// a new screen on most first payments: they get no alert, and what they carry is held to a payment's shape and size instead.
enum DeliveryRules {
    /// The largest payment one Foxy's onion inbox takes (OnionInbox.largestPayment, 256 KiB). A sender never refuses what a
    /// receiver would take; the receiver's own rule (build/wallet/07-request-delivery.js, at most 500 proofs) puts a real payment
    /// far below it.
    static let onionLargest = 256 * 1024
    /// The most proofs one payment over an onion may carry: the receiver's own rule (07-request-delivery.js `proofs.length > 500`).
    static let onionMostProofs = 500
    /// The largest Nostr payment or message: half of NIP-44's longest message (NostrCrypto.longestMessage / 2), which is also
    /// the page's own ceiling for a wrap, filler included (build/wallet/08e-cashu-id.js `CID_SEND_MAX`).
    static let nostrLargest = 65535 / 2

    /// Why a body is not one payment to another Foxy's onion, or nil when it is one: a JSON object of at most `onionLargest`
    /// bytes whose `proofs` is a list of 1 to `onionMostProofs` proofs, each an object with a string `id`, `secret` and `C`
    /// (NUT-00), as the page makes it (20-helpers.js `serialiseBody(payment)`) and the receiver reads it.
    static func onionPaymentProblem(_ body: Data) -> String? {
        guard !body.isEmpty, body.count <= onionLargest else { return "That payment is too large to send." }
        return onionPaymentBody(body) == nil ? "That is not a payment Foxy will send." : nil
    }

    /// The keys of a payment the page sends to another Foxy's onion (20-helpers.js, the `payment` it hands `serialiseBody`):
    /// NUT-18's mint, unit, id and memo, and what only another Foxy reads, the payer's name, a key for change and the
    /// over-payment said out loud. Each with the type the page gives it.
    static let onionStrings: Set<String> = ["mint", "unit", "id", "memo", "from", "changeTo"]
    static let onionBools: Set<String> = ["overpaid"]

    /// The payment as it goes on the wire, made again here from what a payment holds and nothing else, or nil when the body
    /// is not one (red team 2026-11-23 F9): `proofs`, each with its keyset `id` (16 or 66 hex, as the wallet reads one),
    /// a whole positive `amount`, a `secret`, `C` (a compressed point, 66 hex) and, where it has them, its `witness` and
    /// `dleq`; and the keys above. Anything else the page put in it, of any size, is not sent.
    static func onionPaymentBody(_ body: Data) -> Data? {
        guard !body.isEmpty, body.count <= onionLargest,
              let object = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any],
              let proofs = object["proofs"] as? [Any], !proofs.isEmpty, proofs.count <= onionMostProofs else { return nil }
        var kept: [[String: Any]] = []
        for proof in proofs {
            guard let p = proof as? [String: Any], let id = p["id"] as? String, matches(id, keysetId),
                  let amount = p["amount"] as? NSNumber, !isBool(amount), amount.doubleValue >= 1,
                  amount.doubleValue == amount.doubleValue.rounded(), amount.doubleValue < 9_007_199_254_740_992,
                  let secret = p["secret"] as? String, isSecret(secret),
                  let c = p["C"] as? String, matches(c, point) else { return nil }
            var one: [String: Any] = ["id": id, "amount": amount, "secret": secret, "C": c]
            if let witness = p["witness"] {
                guard isWitness(witness) else { return nil }
                one["witness"] = witness
            }
            if let dleq = p["dleq"] {
                guard let d = dleq as? [String: Any], isDleq(d) else { return nil }
                one["dleq"] = d
            }
            kept.append(one)
        }
        var out: [String: Any] = ["proofs": kept]
        for (key, value) in object where key != "proofs" {
            if onionStrings.contains(key) {
                guard let text = value as? String else { return nil }
                if key == "memo" && text.count > onionLongestMemo { return nil }
                if key == "changeTo" && !matches(text, point) { return nil }
                out[key] = value
            } else if onionBools.contains(key) {
                guard let b = value as? NSNumber, isBool(b) else { return nil }
                out[key] = b
            }
        }
        return try? JSONSerialization.data(withJSONObject: out)
    }

    /// The longest `memo` a payment over an onion carries (review of 2026-11-23).
    static let onionLongestMemo = 200
    /// The most signatures one proof's witness carries.
    static let onionMostSignatures = 16

    /// A proof's `secret` (review of 2026-11-23): 64 hex, or NUT-10's shape, a JSON list of a kind and an object whose `nonce` and
    /// `data` are strings and whose `tags`, where there are any, are lists of strings.
    static func isSecret(_ secret: String) -> Bool {
        if matches(secret, "^[0-9a-fA-F]{64}$") { return true }
        guard secret.count <= 4096, let list = (try? JSONSerialization.jsonObject(with: Data(secret.utf8))) as? [Any], list.count == 2,
              let kind = list[0] as? String, !kind.isEmpty, kind.count <= 16, let body = list[1] as? [String: Any],
              body["nonce"] is String, body["data"] is String,
              Set(body.keys).isSubset(of: ["nonce", "data", "tags"]) else { return false }
        if let tags = body["tags"] {
            guard let rows = tags as? [Any], rows.allSatisfy({ ($0 as? [Any])?.allSatisfy({ $0 is String }) == true }) else { return false }
        }
        return true
    }

    /// A proof's `witness`: `{"signatures": [128 hex, ...]}`, as an object or as its JSON in a string (NUT-11), and nothing else.
    static func isWitness(_ witness: Any) -> Bool {
        var object = witness as? [String: Any]
        if let text = witness as? String {
            guard text.count <= 4096 else { return false }
            object = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any]
        }
        guard let w = object, Set(w.keys) == ["signatures"], let sigs = w["signatures"] as? [Any], sigs.count <= onionMostSignatures else { return false }
        return sigs.allSatisfy { ($0 as? String).map { matches($0, "^[0-9a-fA-F]{128}$") } ?? false }
    }

    /// A proof's `dleq` (NUT-12): `e` and `s`, and `r` where it has one, each 64 hex, and nothing else.
    static func isDleq(_ d: [String: Any]) -> Bool {
        guard d["e"] != nil, d["s"] != nil, Set(d.keys).isSubset(of: ["e", "s", "r"]) else { return false }
        return d.values.allSatisfy { ($0 as? String).map { matches($0, "^[0-9a-fA-F]{64}$") } ?? false }
    }

    /// A keyset id as the wallet reads one (03-seed-counters-logs.js `NATIVE_KEYSET`), and a compressed point.
    private static let keysetId = "^(00[0-9a-f]{14}|01[0-9a-f]{64})$"
    private static let point = "^0[23][0-9a-fA-F]{64}$"
    private static func matches(_ text: String, _ pattern: String) -> Bool {
        text.range(of: pattern, options: .regularExpression) != nil
    }
    private static func isBool(_ n: NSNumber) -> Bool { CFGetTypeID(n) == CFBooleanGetTypeID() }

    /// Why a Nostr body is not sent, or nil: anything up to `nostrLargest` bytes (a Foxy ID message is not a payment, so no shape
    /// is asked of it here; the page's own readers hold each kind to its shape).
    static func nostrProblem(_ body: String) -> String? {
        body.isEmpty || body.utf8.count > nostrLargest ? "That payment is too large to send over Nostr." : nil
    }

    /// The words when the person did not allow the website, as `mintRequest` says them.
    static func notAllowed(_ host: String) -> String {
        "You did not allow Foxy to contact \(host)."
    }

    /// A payment to a website, asked about first where Foxy has not contacted it (HostApprovals, exactly as `mintRequest`):
    /// `send` runs at once for a host already approved, after an Allow for a new one, and never after a Don't Allow, which is
    /// `refuse` with `notAllowed`. `shown` is the host as the alert names it (HostApprovals.normal).
    static func askBeforePosting(host: String, shown: String, isApproved: (String) -> Bool,
                                 ask: (String, @escaping (Bool) -> Void) -> Void,
                                 send: @escaping () -> Void, refuse: @escaping (String) -> Void) {
        guard isApproved(host) else {
            ask(host) { allowed in
                if allowed { send() } else { refuse(notAllowed(shown)) }
            }
            return
        }
        send()
    }
}
