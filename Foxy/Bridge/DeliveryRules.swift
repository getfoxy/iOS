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
/// matched whole (\A...\z), and a Nostr body is one of the messages the page sends (a payer's pieces a till passes on held to
/// their sizes, not to Foxy's shape). The relay rule (only relays Foxy ships or the person allowed) is built and switched off
/// (`gateRelays`) until the keeper decides.
enum DeliveryRules {
    /// The failures of an https payment post that may come after the website took it: the wait ran out, the connection went, the
    /// answer was empty or could not be read, or the post was cancelled (Foxy put away mid-post: its sessions are let go). Each counts
    /// only where bytes of the payment left the phone (REL-CONN-35).
    static let postMaybeSentCodes: Set<Int> = [
        NSURLErrorTimedOut, NSURLErrorNetworkConnectionLost, NSURLErrorZeroByteResource, NSURLErrorCannotParseResponse,
        NSURLErrorCancelled,
    ]

    /// Whether a failed https payment post may have reached the website, so the page waits on the token's claim watch rather than
    /// taking it back: one of `postMaybeSentCodes`, and only where the post's body bytes left (`bodyBytesSent` > 0). A post that
    /// failed before its body went (Tor's circuit, the handshake, the website's name) reached nobody (REL-CONN-35).
    static func postMaybeSent(domain: String, code: Int, bodyBytesSent: Int64) -> Bool {
        domain == NSURLErrorDomain && postMaybeSentCodes.contains(code) && bodyBytesSent > 0
    }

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
        guard !body.isEmpty, body.count <= onionLargest, !hasDuplicateKey(body),
              let object = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any],
              let out = payment(object, strict: false),
              let sent = try? JSONSerialization.data(withJSONObject: out, options: [.withoutEscapingSlashes]) else { return nil }
        // what goes is what was checked, at its size as built (red team 2026-11-24 RT-X1e: written again, a text can grow)
        return sent.count <= onionLargest ? sent : nil
    }

    // MARK: one copy of each key (red team 2026-11-24 RT-X1)
    //
    // JSONSerialization keeps one copy of a repeated key (the first on a current Mac and iPhone; others keep the last) and says
    // nothing, so a check reads one copy while the text sent carries the other. `JSON.stringify` never writes a key twice and no
    // wallet writes one twice in a secret, so a text that does is refused: the whole body, and every secret and string witness
    // inside it, which go out as they came (a secret cannot be written again: the mint hashes its text).

    /// Whether a JSON text names a key twice in one object, at any depth, keys compared as they read (`"a"` and `"\u0061"` are
    /// one key). A text that is not JSON (a string never closed) counts as a repeat, so it is refused either way.
    static func hasDuplicateKey(_ data: Data) -> Bool {
        let b = [UInt8](data)
        var stack: [Set<String>?] = []      // an object's keys so far; nil for a list
        var expectKey = false
        var i = 0
        while i < b.count {
            switch b[i] {
            case UInt8(ascii: "{"): stack.append(Set()); expectKey = true
            case UInt8(ascii: "["): stack.append(nil); expectKey = false
            case UInt8(ascii: "}"), UInt8(ascii: "]"): _ = stack.popLast(); expectKey = false
            case UInt8(ascii: ","): expectKey = stack.last.map { $0 != nil } ?? false
            case UInt8(ascii: ":"): expectKey = false
            case UInt8(ascii: "\""):
                var j = i + 1, escaped = false
                while j < b.count, b[j] != UInt8(ascii: "\"") {
                    if b[j] == UInt8(ascii: "\\") { escaped = true; j += 1 }
                    j += 1
                }
                guard j < b.count else { return true }
                if expectKey, var keys = stack.last ?? nil {
                    let raw = Array(b[i...j])
                    let key: String
                    if escaped {
                        guard let k = (try? JSONSerialization.jsonObject(with: Data(raw), options: .fragmentsAllowed)) as? String else { return true }
                        key = k
                    } else {
                        key = String(decoding: raw.dropFirst().dropLast(), as: UTF8.self)
                    }
                    guard keys.insert(key).inserted else { return true }
                    stack[stack.count - 1] = keys
                    expectKey = false
                }
                i = j
            default: break
            }
            i += 1
        }
        return false
    }

    static func hasDuplicateKey(_ text: String) -> Bool { hasDuplicateKey(Data(text.utf8)) }

    /// Whether a JSON text has a space, tab, return or line feed outside its strings (red team 2026-11-24, iOS round 2 INFO and
    /// Android review INFO 3). Such whitespace carries no value, so in a Nostr body, which goes out as the page wrote it, it was
    /// a channel of its own within the size cap. `JSON.stringify` never writes any, so a body that has some is refused. A
    /// string never closed counts as whitespace found, so the text is refused either way.
    static func hasWhitespaceBetweenTokens(_ data: Data) -> Bool {
        let b = [UInt8](data)
        var i = 0
        while i < b.count {
            switch b[i] {
            case 0x20, 0x09, 0x0A, 0x0D: return true
            case UInt8(ascii: "\""):
                var j = i + 1
                while j < b.count, b[j] != UInt8(ascii: "\"") {
                    if b[j] == UInt8(ascii: "\\") { j += 1 }
                    j += 1
                }
                guard j < b.count else { return true }
                i = j
            default: break
            }
            i += 1
        }
        return false
    }

    /// A payment's own fields, each held to its shape and size (outside audit 2026-11-23, B3-H11): `mint` an https address
    /// or an http one at an onion, `unit` a short word, `id` a request's id, `from` a payer's tag, `memo` a short text,
    /// `changeTo` a point, `overpaid` a yes. `strict` refuses a key that is none of a payment's (a Nostr body is sent as the
    /// page wrote it, so nothing can be left out of it); otherwise such a key is left out of what is sent.
    static func payment(_ object: [String: Any], strict: Bool, extra: [String: Field] = [:], digitAmounts: Bool = false,
                        passedOn: Bool = false) -> [String: Any]? {
        guard let proofs = object["proofs"] as? [Any], !proofs.isEmpty, proofs.count <= onionMostProofs else { return nil }
        var kept: [[String: Any]] = []
        for proof in proofs {
            /* A piece with a witness is handed on as it came, signed for (offline, 16b-two-balances.js `exactWithLocked`,
             * `forwardLocked`), perhaps made by another wallet: held to the passed-on rules over an onion too (review round 2). */
            let passedOn = passedOn || (proof as? [String: Any])?["witness"] != nil
            guard let p = proof as? [String: Any], let id = p["id"] as? String, matches(id, passedOn ? anyKeysetId : keysetId),
                  let amount = p["amount"], isAmount(amount, digits: digitAmounts),
                  let secret = p["secret"] as? String, passedOn ? isPassedOnSecret(secret) : isSecret(secret),
                  let c = p["C"] as? String, matches(c, point) else { return nil }
            if strict && !Set(p.keys).isSubset(of: ["id", "amount", "secret", "C", "witness", "dleq"]) { return nil }
            var one: [String: Any] = ["id": id, "amount": amount, "secret": secret, "C": c]
            if let witness = p["witness"] {
                guard passedOn ? isPassedOnWitness(witness) : isWitness(witness) else { return nil }
                one["witness"] = witness
            }
            if let dleq = p["dleq"] {
                guard let d = dleq as? [String: Any], isDleq(d, exact: !passedOn) else { return nil }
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
    static let longestRequestId = 256
    /// The longest NUT-10 secret or witness, in UTF-8 bytes, and the most tags a secret carries and values a tag names.
    static let longestSecret = 4096
    static let mostTags = 8
    static let mostTagValues = 10

    /// A mint's address as the wallet takes one (02-dleq-lock-holds-imports.js `mintUrlProblem`): https, or http at an onion;
    /// only what an address is made of, with no sign-in, query or fragment (an `@` only in the path, review F5); at most
    /// `longestMint` bytes.
    static func isMint(_ text: String) -> Bool {
        guard text.utf8.count <= longestMint, matches(text, #"\A[hH][tT][tT][pP][sS]?://[A-Za-z0-9\-._~:!$&()*+,;=%\[\]]+(/[A-Za-z0-9\-._~:/@!$&()*+,;=%\[\]]*)?\z"#),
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

    /// A payment request's id (NUT-18 `i`, a free string): printable ASCII, 1 to `longestRequestId` bytes (review F3).
    static func isRequestId(_ text: String) -> Bool { matches(text, #"\A[\x20-\x7E]{1,256}\z"#) }

    /// A proof's `secret` (review of 2026-11-23; B3-H11): 64 hex, or NUT-10's shape as Foxy makes it, a P2PK lock: a JSON list
    /// of the kind and an object whose `nonce` is 64 hex, whose `data` is a compressed key and whose `tags`, where there are
    /// any, are NUT-11's (each named once, at most `mostTags`, each with 1 to `mostTagValues` short values).
    static func isSecret(_ secret: String) -> Bool {
        if matches(secret, #"\A[0-9a-fA-F]{64}\z"#) { return true }
        guard secret.utf8.count <= longestSecret, !hasDuplicateKey(secret),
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
            guard text.utf8.count <= longestSecret, !hasDuplicateKey(text) else { return false }
            object = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any]
        }
        guard let w = object, Set(w.keys) == ["signatures"], let sigs = w["signatures"] as? [Any], sigs.count <= onionMostSignatures else { return false }
        return sigs.allSatisfy { ($0 as? String).map { matches($0, #"\A[0-9a-fA-F]{128}\z"#) } ?? false }
    }

    // MARK: pieces passed on as they came (review of b40/delivery-rules F1)
    //
    // A till forwards its payer's own pieces to its keeper (08d-till.js `tillOutboxAdd(... ecash: true)`) as its `readPayment` took
    // them, from any wallet. Refusing one there strands money the cashier already said was taken, locked to the keeper. So a
    // Nostr payment's pieces are held to their sizes and to what NUT-00/02/10/11/12/14 allow, not to the shape Foxy makes.

    /// A keyset id of any NUT-02 version: 00 + 14 hex, 01 + 64 hex, or the older 12 characters of base64.
    private static let anyKeysetId = #"\A(00[0-9a-fA-F]{14}|01[0-9a-fA-F]{64}|[A-Za-z0-9+/]{12})\z"#
    /// The most tags, values per tag and bytes per value a passed-on secret carries.
    static let passedOnMostTags = 16
    static let passedOnMostValues = 16
    static let passedOnLongestValue = 128

    /// A passed-on piece's secret: printable ASCII of 1 to 256 (a plain secret, any wallet's), or NUT-10's shape: P2PK or HTLC, a
    /// nonce of 1 to 128 printable ASCII, data of 1 to 66 hex, and tags null or up to `passedOnMostTags` lists of strings of any
    /// name, each with up to `passedOnMostValues` printable values of at most `passedOnLongestValue` bytes.
    static func isPassedOnSecret(_ secret: String) -> Bool {
        guard secret.utf8.count <= longestSecret else { return false }
        guard secret.hasPrefix("[") else { return matches(secret, #"\A[\x21-\x7E]{1,256}\z"#) }
        guard !hasDuplicateKey(secret), let list = (try? JSONSerialization.jsonObject(with: Data(secret.utf8))) as? [Any], list.count == 2,
              let kind = list[0] as? String, kind == "P2PK" || kind == "HTLC", let body = list[1] as? [String: Any],
              let nonce = body["nonce"] as? String, matches(nonce, #"\A[\x20-\x7E]{1,128}\z"#),
              let data = body["data"] as? String, matches(data, #"\A[0-9a-fA-F]{1,66}\z"#),
              Set(body.keys).isSubset(of: ["nonce", "data", "tags"]) else { return false }
        guard let tags = body["tags"], !(tags is NSNull) else { return true }
        guard let rows = tags as? [Any], rows.count <= passedOnMostTags else { return false }
        return rows.allSatisfy { row in
            guard let r = row as? [Any], !r.isEmpty, r.count <= passedOnMostValues + 1 else { return false }
            return r.allSatisfy { v in
                guard let t = v as? String else { return false }
                return t.utf8.count <= passedOnLongestValue && matches(t, #"\A[\x20-\x7E]*\z"#)
            }
        }
    }

    /// A passed-on piece's witness (NUT-11, NUT-14): an object, or its JSON in a string, of `signatures` (up to
    /// `onionMostSignatures`, each hex of 1 to 128) and, for an HTLC, `preimage` (hex of 1 to 64), and nothing else.
    static func isPassedOnWitness(_ witness: Any) -> Bool {
        var object = witness as? [String: Any]
        if let text = witness as? String {
            guard text.utf8.count <= longestSecret, !hasDuplicateKey(text) else { return false }
            object = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any]
        }
        guard let w = object, !w.isEmpty, Set(w.keys).isSubset(of: ["signatures", "preimage"]) else { return false }
        var signatures = 0
        if let sigs = w["signatures"] {
            guard let list = sigs as? [Any], list.count <= onionMostSignatures,
                  list.allSatisfy({ ($0 as? String).map { matches($0, #"\A[0-9a-fA-F]{1,128}\z"#) } ?? false }) else { return false }
            signatures = list.count
        }
        if let preimage = w["preimage"] {
            guard let p = preimage as? String, matches(p, #"\A[0-9a-fA-F]{1,64}\z"#) else { return false }
        }
        /* A witness signs for its piece or opens its hash: at least one signature or a preimage (red team 2026-11-24 RT-X1c).
         * `{"signatures":[]}` signed for nothing and only moved its piece to these looser rules. */
        return signatures > 0 || w["preimage"] != nil
    }

    /// A proof's `dleq` (NUT-12): `e` and `s`, and `r` where it has one, each 64 hex, and nothing else.
    /// Not `exact`: each hex of 1 to 64, a scalar some wallets write without its leading zeros (review F1).
    static func isDleq(_ d: [String: Any], exact: Bool = true) -> Bool {
        guard d["e"] != nil, d["s"] != nil, Set(d.keys).isSubset(of: ["e", "s", "r"]) else { return false }
        let shape = exact ? #"\A[0-9a-fA-F]{64}\z"# : #"\A[0-9a-fA-F]{1,64}\z"#
        return d.values.allSatisfy { ($0 as? String).map { matches($0, shape) } ?? false }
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

    /// The Nostr body that goes on the wire, or nil when `nostrProblem` names one (red team 2026-11-24 RT-X1a): the page's own text,
    /// byte for byte, once it names no key twice and holds the shape. Not written again: a Drop Off ID batch is signed over its own
    /// text in the page's key order (08k-card-dropoff.js `doBatchDigest`), which JSONSerialization cannot keep (review of
    /// b31/rt2-ios-native, HIGH 1). With no key named twice every reader reads the values that were checked; escapes carry no
    /// value, and whitespace between tokens, which carries none either, is refused (`hasWhitespaceBetweenTokens`).
    static func nostrBody(_ body: String) -> String? {
        nostrProblem(body) == nil ? body : nil
    }

    /// Whether a body names no key twice, has no whitespace between its tokens, and is one of the page's messages, each key held
    /// to its shape.
    static func nostrBodyShaped(_ body: String) -> Bool {
        let data = Data(body.utf8)
        guard !hasDuplicateKey(data), !hasWhitespaceBetweenTokens(data),
              let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return false }
        if let type = object["type"] {
            guard let name = type as? String, let kind = nostrKinds[name] else { return false }
            return kind.holds(object)
        }
        return payment(object, strict: true, extra: tillFields, digitAmounts: true, passedOn: true) != nil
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
            "foxy-dropoff-got": kind("foxy-dropoff-got", ["1"], ["C": .count, "tag": id, "ids": .list(128, id), "hs": .list(128, id),
                                                                  "sig": sig]),
            "foxy-dropoff-again": kind("foxy-dropoff-again", ["1"], ["C": .count, "id": id, "tag": id, "drop": cardDrop, "sig": sig, "pad": .pad],
                                       required: ["drop"]),
        ]
    }()

    /// The relays a Nostr send may go to (B3-H11): the request's relays that Foxy ships (`shipped`) or the person allowed
    /// (HostApprovals), with the others left out; when the request names none of those, `ask` is the first relay it names,
    /// to be asked about as a website is. A request that names no relay goes to Foxy's own (`shipped`, nothing asked); one that
    /// names only addresses that are not wss relays goes nowhere (both empty).
    /// Whether a Nostr send is held to the relays Foxy ships or the person allowed (`relaysAllowed`). Off for build 3, the
    /// keeper's safe default (review of b40/delivery-rules F4): every relay a request names is tried and nothing is asked, as in
    /// 2.1. The rule and its tests stay, to be switched on once the keeper decides.
    static let gateRelays = false

    /// The relays a Nostr send goes to: every one the request names while `gateRelays` is off (none named: NostrDelivery's own),
    /// else `relaysAllowed`'s.
    static func relaysToTry(_ listed: [String], shipped: [String], isApproved: (String) -> Bool) -> (send: [String], ask: String?) {
        gateRelays ? relaysAllowed(listed, shipped: shipped, isApproved: isApproved) : (listed, nil)
    }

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
