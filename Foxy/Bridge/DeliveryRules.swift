import Foundation

/// What the three payment deliveries (FoxyBridge+Delivery.swift) let the page send, apart from the bridge so the rules can be
/// tested on a Mac (tools/nativetests, module FoxyDeliveryRules; in the app it is part of Foxy).
///
/// Red team 2026-11-22 NET-H2: a script that ran in the page could hand what the page holds to an address of its own through
/// `httpsPost`, `onionPost` or `nostrSend`, and nothing native asked. HostApprovals is the one native answer to "a script ran in
/// the page", and it now guards `httpsPost` as it guards `mintRequest`: the first payment to a website Foxy has not contacted asks
/// in an alert iOS draws. `onionPost` and `nostrSend` are every payment between two Foxys, so an alert per peer or relay would be
/// a new screen on most first payments: they get no alert, and what they carry is held to a payment's shape and size instead.
///
/// Outside audit 2026-11-23 (B3-H11): every field of what they carry is held to its shape and size, counted in UTF-8 bytes and
/// matched whole (\A...\z), a Nostr body is one of the messages the page sends, and a Nostr send goes only to the relays Foxy
/// ships or the person allowed (HostApprovals); a request naming none of those asks about its first relay, as a website is.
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

    /// The payment as it goes on the wire, made again from what a payment holds and nothing else, or nil when the body
    /// is not one (red team 2026-11-23 F9): `proofs`, each with its keyset `id` (16 or 66 hex, as the wallet reads one),
    /// a whole positive `amount`, a `secret`, `C` (a compressed point, 66 hex) and, where it has them, its `witness` and
    /// `dleq`; and the keys above. Anything else the page put in it, of any size, is not sent.
    static func onionPaymentBody(_ body: Data) -> Data? {
        guard !body.isEmpty, body.count <= onionLargest,
              let object = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any],
              let out = payment(object, strict: false) else { return nil }
        return try? JSONSerialization.data(withJSONObject: out)
    }

    /// A payment's own fields, each held to its shape and size (outside audit 2026-11-23, B3-H11): `mint` an https address
    /// or an http one at an onion, `unit` a short word, `id` a request's id, `from` a payer's tag, `memo` a short text,
    /// `changeTo` a point, `overpaid` a yes. `strict` refuses a key that is none of a payment's (a Nostr body is sent as the
    /// page wrote it, so nothing can be left out of it); otherwise such a key is left out of what is sent.
    static func payment(_ object: [String: Any], strict: Bool, extra: [String: Field] = [:], digitAmounts: Bool = false) -> [String: Any]? {
        guard let proofs = object["proofs"] as? [Any], !proofs.isEmpty, proofs.count <= onionMostProofs else { return nil }
        var kept: [[String: Any]] = []
        for proof in proofs {
            guard let p = proof as? [String: Any], let id = p["id"] as? String, matches(id, keysetId),
                  let amount = p["amount"], isAmount(amount, digits: digitAmounts),
                  let secret = p["secret"] as? String, isSecret(secret),
                  let c = p["C"] as? String, matches(c, point) else { return nil }
            if strict && !Set(p.keys).isSubset(of: ["id", "amount", "secret", "C", "witness", "dleq"]) { return nil }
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
                guard let text = value as? String, paymentString(key, text) else { return nil }
                out[key] = value
            } else if onionBools.contains(key) {
                guard let b = value as? NSNumber, isBool(b) else { return nil }
                out[key] = b
            } else if let field = extra[key] {
                guard field.holds(value) else { return nil }
                out[key] = value
            } else if strict {
                return nil
            }
        }
        return out
    }

    /// A proof's `amount`: a whole number, 1 or more, below 2^53, as a JSON number; and, with `digits`, as its digits in a
    /// string, which is how a till's body over Nostr carries the amounts its pieces were kept with (08d-till.js `tillBodyOf`,
    /// found by the suites' corpus). A payment to an onion carries numbers only (20-helpers.js `payRequest`).
    static func isAmount(_ amount: Any, digits: Bool) -> Bool {
        if let text = amount as? String {
            guard digits else { return false }
            return matches(text, #"\A[1-9][0-9]{0,15}\z"#) && (Double(text) ?? .infinity) < 9_007_199_254_740_992
        }
        guard let n = amount as? NSNumber, !isBool(n) else { return false }
        let d = n.doubleValue
        return d >= 1 && d == d.rounded() && d < 9_007_199_254_740_992
    }

    /// One of a payment's strings, held to its shape: see `payment`.
    static func paymentString(_ key: String, _ text: String) -> Bool {
        switch key {
        case "mint": return isMint(text)
        case "unit": return isUnit(text)
        case "id": return isRequestId(text)
        case "from": return matches(text, payerTag)
        case "memo": return text.utf8.count <= onionLongestMemo
        case "changeTo": return matches(text, point)
        default: return false
        }
    }

    /// The longest `memo` a payment carries, in UTF-8 bytes (review of 2026-11-23; bytes since B3-H11).
    static let onionLongestMemo = 200
    /// The most signatures one proof's witness carries.
    static let onionMostSignatures = 16
    /// The longest mint address, unit and request id a payment names, in UTF-8 bytes (B3-H11).
    static let longestMint = 512
    static let longestUnit = 16
    static let longestRequestId = 64
    /// The longest NUT-10 secret or witness, in UTF-8 bytes, and the most tags a secret carries and values a tag names.
    static let longestSecret = 4096
    static let mostTags = 8
    static let mostTagValues = 10

    /// A mint's address as the wallet takes one (02-dleq-lock-holds-imports.js `mintUrlProblem`): https, or http at an onion;
    /// only what an address is made of, with no sign-in, query or fragment; at most `longestMint` bytes.
    static func isMint(_ text: String) -> Bool {
        guard text.utf8.count <= longestMint, matches(text, #"\A[hH][tT][tT][pP][sS]?://[A-Za-z0-9\-._~:/!$&()*+,;=%\[\]]+\z"#),
              let url = URL(string: text), let host = url.host?.lowercased(), !host.isEmpty,
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil else { return false }
        switch url.scheme?.lowercased() {
        case "https": return true
        case "http": return host.trimmingCharacters(in: CharacterSet(charactersIn: ".")).hasSuffix(".onion")
        default: return false
        }
    }

    /// A unit (sat, usd, msat...): a short word.
    static func isUnit(_ text: String) -> Bool { matches(text, #"\A[A-Za-z0-9_]{1,16}\z"#) }

    /// A payment request's id (NUT-18 `i`): Foxy's own are hex, a till's "till:<pass>:<n>.<k>", other wallets' hex or a UUID.
    static func isRequestId(_ text: String) -> Bool { matches(text, #"\A[A-Za-z0-9_.:-]{1,64}\z"#) }

    /// A proof's `secret` (review of 2026-11-23; B3-H11): 64 hex, or NUT-10's shape as Foxy makes it, a P2PK lock: a JSON list
    /// of the kind and an object whose `nonce` is 64 hex, whose `data` is a compressed key and whose `tags`, where there are
    /// any, are NUT-11's (each named once, at most `mostTags`, each with 1 to `mostTagValues` short values).
    static func isSecret(_ secret: String) -> Bool {
        if matches(secret, #"\A[0-9a-fA-F]{64}\z"#) { return true }
        guard secret.utf8.count <= longestSecret,
              let list = (try? JSONSerialization.jsonObject(with: Data(secret.utf8))) as? [Any], list.count == 2,
              let kind = list[0] as? String, kind == "P2PK", let body = list[1] as? [String: Any],
              let nonce = body["nonce"] as? String, matches(nonce, #"\A[0-9a-fA-F]{64}\z"#),
              let data = body["data"] as? String, matches(data, point),
              Set(body.keys).isSubset(of: ["nonce", "data", "tags"]) else { return false }
        if let tags = body["tags"] {
            guard let rows = tags as? [Any], rows.count <= mostTags else { return false }
            var seen = Set<String>()
            for row in rows {
                guard let r = row as? [Any], r.count >= 2, r.count <= mostTagValues + 1,
                      let name = r[0] as? String, nut11Tags.contains(name), seen.insert(name).inserted,
                      r.dropFirst().allSatisfy({ ($0 as? String).map { matches($0, #"\A[0-9A-Za-z_]{1,66}\z"#) } ?? false })
                else { return false }
            }
        }
        return true
    }

    /// The tags a P2PK lock carries (NUT-11), and nothing else.
    static let nut11Tags: Set<String> = ["sigflag", "n_sigs", "pubkeys", "locktime", "refund", "n_sigs_refund"]

    /// A proof's `witness`: `{"signatures": [128 hex, ...]}`, as an object or as its JSON in a string (NUT-11), and nothing else.
    static func isWitness(_ witness: Any) -> Bool {
        var object = witness as? [String: Any]
        if let text = witness as? String {
            guard text.utf8.count <= longestSecret else { return false }
            object = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any]
        }
        guard let w = object, Set(w.keys) == ["signatures"], let sigs = w["signatures"] as? [Any], sigs.count <= onionMostSignatures else { return false }
        return sigs.allSatisfy { ($0 as? String).map { matches($0, #"\A[0-9a-fA-F]{128}\z"#) } ?? false }
    }

    /// A proof's `dleq` (NUT-12): `e` and `s`, and `r` where it has one, each 64 hex, and nothing else.
    static func isDleq(_ d: [String: Any]) -> Bool {
        guard d["e"] != nil, d["s"] != nil, Set(d.keys).isSubset(of: ["e", "s", "r"]) else { return false }
        return d.values.allSatisfy { ($0 as? String).map { matches($0, #"\A[0-9a-fA-F]{64}\z"#) } ?? false }
    }

    /// A keyset id as the wallet reads one (03-seed-counters-logs.js `NATIVE_KEYSET`), a compressed point, and a payer's tag
    /// (07-request-delivery.js `payerTag`). Anchored with \A and \z: `$` also matches before a last newline.
    private static let keysetId = #"\A(00[0-9a-f]{14}|01[0-9a-f]{64})\z"#
    private static let point = #"\A0[23][0-9a-fA-F]{64}\z"#
    private static let payerTag = #"\A[0-9a-f]{16}\z"#
    static func matches(_ text: String, _ pattern: String) -> Bool {
        text.range(of: pattern, options: .regularExpression) != nil
    }
    private static func isBool(_ n: NSNumber) -> Bool { CFGetTypeID(n) == CFBooleanGetTypeID() }

    /// Why a Nostr body is not sent, or nil (outside audit 2026-11-23, B3-H11; it was its size alone): within `nostrLargest`
    /// bytes, and one of the messages the page sends, each key held to its shape: a payment (NUT-18's, or a till's to its
    /// keeper), or one of the typed messages in `nostrKinds` (an Ecash ID payment and its copies, a card's mail and drop-offs).
    static func nostrProblem(_ body: String) -> String? {
        if body.isEmpty || body.utf8.count > nostrLargest { return "That payment is too large to send over Nostr." }
        return nostrBodyShaped(body) ? nil : "That is not a message Foxy will send over Nostr."
    }

    static func nostrBodyShaped(_ body: String) -> Bool {
        guard let object = (try? JSONSerialization.jsonObject(with: Data(body.utf8))) as? [String: Any] else { return false }
        guard let type = object["type"] else { return payment(object, strict: true, extra: tillFields, digitAmounts: true) != nil }
        guard let name = type as? String, let kind = nostrKinds[name] else { return false }
        return kind.holds(object)
    }

    /// What a till adds to a payment for its keeper (08d-till.js `tillBodyOf`).
    static let tillFields: [String: Field] = [
        "tip": .count, "base": .count, "at": .count, "value": .count, "rate": .number,
        "n": .hex(32), "notSale": .bool, "payHash": .hex(64), "codeOf": .word(16), "forUnit": .word(8),
    ]

    /// A value in one of the page's typed Nostr messages, by its shape. Sizes are in UTF-8 bytes.
    indirect enum Field {
        /// a JSON number that is a whole number, 0 or more, below 2^53
        case count
        /// any finite JSON number
        case number
        case bool
        /// a count, or null
        case countOrNull
        /// at most this many hex characters (none allowed)
        case hex(Int)
        /// an id, a state, a bech32 key or ID: letters, digits and `_.:+/=-`, at most this many
        case word(Int)
        /// any text, at most this many bytes (a name, a note)
        case text(Int)
        /// an encoded token (cashuA/cashuB) or a card's hex, within `nostrLargest`
        case token
        /// filler: zeros
        case pad
        case mint
        case unit
        /// a list of at most this many lists, each of exactly these
        case rows(Int, [Field])
        /// a list of at most this many of one
        case list(Int, Field)
        /// an object of these keys only, each the shape named; `required` must be there
        case object([String: Field], required: Set<String>)
        /// exactly this string or number
        case exactly(Set<String>)

        func holds(_ value: Any) -> Bool {
            switch self {
            case .count:
                guard let n = value as? NSNumber, !DeliveryRules.isBool(n) else { return false }
                let d = n.doubleValue
                return d >= 0 && d == d.rounded() && d < 9_007_199_254_740_992
            case .number:
                guard let n = value as? NSNumber, !DeliveryRules.isBool(n) else { return false }
                return n.doubleValue.isFinite && abs(n.doubleValue) < 9_007_199_254_740_992
            case .bool:
                guard let n = value as? NSNumber else { return false }
                return DeliveryRules.isBool(n)
            case .countOrNull:
                return value is NSNull || Field.count.holds(value)
            case .hex(let most):
                guard let s = value as? String else { return false }
                return s.utf8.count <= most && DeliveryRules.matches(s, #"\A[0-9a-fA-F]*\z"#)
            case .word(let most):
                guard let s = value as? String else { return false }
                return s.utf8.count <= most && DeliveryRules.matches(s, #"\A[A-Za-z0-9_.:+/=-]*\z"#)
            case .text(let most):
                guard let s = value as? String else { return false }
                return s.utf8.count <= most
            case .token:
                guard let s = value as? String else { return false }
                return s.utf8.count <= DeliveryRules.nostrLargest
                    && DeliveryRules.matches(s, #"\A(cashu[AB][A-Za-z0-9_=+/-]+|[0-9a-fA-F]+)\z"#)
            case .pad:
                guard let s = value as? String else { return false }
                return DeliveryRules.matches(s, #"\A0*\z"#)
            case .mint:
                guard let s = value as? String else { return false }
                return s.isEmpty || DeliveryRules.isMint(s)
            case .unit:
                guard let s = value as? String else { return false }
                return s.isEmpty || DeliveryRules.isUnit(s)
            case .rows(let most, let shape):
                guard let rows = value as? [Any], rows.count <= most else { return false }
                return rows.allSatisfy { row in
                    guard let r = row as? [Any], r.count == shape.count else { return false }
                    return zip(r, shape).allSatisfy { $1.holds($0) }
                }
            case .list(let most, let shape):
                guard let items = value as? [Any], items.count <= most else { return false }
                return items.allSatisfy { shape.holds($0) }
            case .object(let keys, let required):
                guard let o = value as? [String: Any], required.isSubset(of: Set(o.keys)) else { return false }
                return o.allSatisfy { key, v in keys[key]?.holds(v) ?? false }
            case .exactly(let allowed):
                if let s = value as? String { return allowed.contains(s) }
                if let n = value as? NSNumber, !DeliveryRules.isBool(n) { return allowed.contains(n.stringValue) }
                return false
            }
        }
    }

    /// The typed messages the page sends over Nostr, by `type`, each key with its shape (08e-cashu-id.js, 08j-card-delivery.js,
    /// 08k-card-dropoff.js). A key not listed, or one of the wrong shape, and the message is not sent.
    static let nostrKinds: [String: Field] = {
        let name = Field.text(256)              // a person's name for an ID or a drop-off, up to 40 characters, as the page cuts them
        let key = Field.hex(66), sig = Field.hex(128), id = Field.word(128)
        func kind(_ type: String, _ versions: Set<String>, _ keys: [String: Field], required: Set<String> = []) -> Field {
            var all = keys
            all["v"] = .exactly(versions)
            all["type"] = .exactly([type])
            return .object(all, required: required.union(["v", "type"]))
        }
        // 08j-card-delivery.js `cdBody` and 08k-card-dropoff.js: money for a card's box
        let cardDrop = kind("foxy-card-drop", ["1"], ["W": .count, "j": .count, "id": id, "D": .count, "token": .token, "tag": id,
                                                       "sig": sig, "own": sig, "mark": sig, "pad": .pad], required: ["token"])
        return [
            // 08e-cashu-id.js `cidBody`, `cidCopyBody`, `cidListBody`
            "foxy-cashu-id": kind("foxy-cashu-id", ["2"], ["token": .token, "E": key, "from": .word(512), "tag": key,
                                                            "note": .text(560), "pad": .pad], required: ["token"]),
            "foxy-cashu-id-copy": kind("foxy-cashu-id-copy", ["1"], [
                "token": .token, "E": key, "contact": .word(512), "to": .word(512), "locktime": .count, "index": .count,
                "refund": key, "name": name, "mint": .mint, "unit": .unit, "amount": .count, "at": .count, "sentAt": .countOrNull,
                "pad": .pad], required: ["token"]),
            "foxy-cashu-ids": kind("foxy-cashu-ids", ["1"], ["next": .count, "ids": .rows(200, [.count, name]), "at": .count,
                                                              "tag": key, "pad": .pad]),
            // 08j-card-delivery.js
            "foxy-card-drop": cardDrop,
            "foxy-card-pickup": kind("foxy-card-pickup", ["1"], ["W": .count, "j": .count, "id": id, "D": .count, "token": .token,
                                                                  "sig": sig], required: ["token"]),
            "foxy-card-handoff": kind("foxy-card-handoff", ["1"], ["W": .count, "j": .count, "id": id, "D": .count, "token": .token,
                                                                    "sig": sig, "pad": .pad], required: ["token"]),
            "foxy-card-drop-copy": kind("foxy-card-drop-copy", ["1"], [
                "id": id, "card": key, "refundKey": key, "index": .count, "ownerC": .count, "mint": .mint, "unit": .unit,
                "amount": .count, "D": .count, "at": .count, "token": .token, "from": id, "incoming": .bool, "kept": .bool,
                "checked": .bool, "sid": id, "stag": id], required: ["token"]),
            // 08k-card-dropoff.js
            "foxy-dropoff-grants": kind("foxy-dropoff-grants", ["1"], [
                "card": key, "refundKey": key, "index": .count, "ownerC": .count, "at": .count,
                "grants": .list(256, .object(["id": id, "j": .count, "gen": .count, "name": name, "state": .word(16), "seq": .count,
                                              "lastWeek": .count, "deletedAt": .count, "at": .count], required: []))]),
            "foxy-dropoff-batch": kind("foxy-dropoff-batch", ["1"], [
                "tag": id, "seq": .count, "issued": .count, "state": .word(16), "j": .count, "mint": .mint, "unit": .unit,
                "maxPiece": .count, "dates": .rows(64, [.count, key, key]), "weeks": .rows(16, [.count, key, .hex(64)]), "sig": sig]),
            "foxy-dropoff-got": kind("foxy-dropoff-got", ["1"], ["C": .count, "tag": id, "ids": .list(64, id), "hs": .list(64, id),
                                                                  "sig": sig]),
            "foxy-dropoff-again": kind("foxy-dropoff-again", ["1"], ["C": .count, "id": id, "tag": id, "drop": cardDrop, "sig": sig, "pad": .pad],
                                       required: ["drop"]),
        ]
    }()

    /// The relays a Nostr send may go to (B3-H11): the request's relays that Foxy ships (`shipped`) or the person allowed
    /// (HostApprovals), with the others left out; when the request names none of those, `ask` is the first relay it names,
    /// to be asked about as a website is. A request that names no relay goes to Foxy's own (`shipped`, nothing asked); one that
    /// names only addresses that are not wss relays goes nowhere (both empty).
    static func relaysAllowed(_ listed: [String], shipped: [String], isApproved: (String) -> Bool) -> (send: [String], ask: String?) {
        guard !listed.isEmpty else { return (shipped, nil) }
        let shippedHosts = Set(shipped.compactMap { relayHost($0) })
        let known = listed.filter { relay in
            guard let host = relayHost(relay) else { return false }
            return shippedHosts.contains(host) || isApproved(host)
        }
        if !known.isEmpty { return (known, nil) }
        return ([], listed.lazy.compactMap { relayHost($0) }.first)
    }

    /// A relay's host, lower case, for a wss address, else nil.
    static func relayHost(_ relay: String) -> String? {
        guard let url = URL(string: relay.trimmingCharacters(in: .whitespaces)), url.scheme?.lowercased() == "wss",
              let host = url.host?.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: ". ")), !host.isEmpty else { return nil }
        return host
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
