import Foundation
import CryptoKit

/// Nostr events, and the gift wrap a private message is carried in.
///
/// NIP-01 for the event and its id, NIP-59 for the wrapping, NIP-17 for what a
/// private message looks like inside it. A payment Foxy delivers is three
/// events, one inside the next:
///
///   - the **rumor**, kind 14, holding the payment, unsigned;
///   - the **seal**, kind 13, the rumor encrypted to the receiver, signed by a
///     key made for this payment. Wallets check this signature and that the
///     rumor names the same key (nostr-tools, rust-nostr), so it is a real
///     signature by a real key — just not one Foxy keeps;
///   - the **gift wrap**, kind 1059, the seal encrypted to the receiver again,
///     signed by a second one-time key. This is what relays see: an encrypted
///     message addressed to the receiver, from nobody.
///
/// The seal's and the wrap's times are moved back by up to two days, as the NIP
/// says, so a relay cannot line messages up by when they arrived. The rumor
/// keeps the real time; only the receiver reads it.
enum NostrEvent {

    struct Event {
        var id: String
        var pubkey: String
        var createdAt: Int
        var kind: Int
        var tags: [[String]]
        var content: String
        var sig: String
    }

    /// Up to two days back, as NIP-59 asks. Never later than now: relays drop
    /// events from the future.
    static func backdated(now: Int = Int(Date().timeIntervalSince1970)) -> Int {
        now - Int.random(in: 0...172_800)
    }

    // MARK: The three events

    /// The whole wrap, ready to publish, or a throw. `payload` is the NUT-18
    /// payment JSON; `receiver` the 32-byte x-only key it is for. The seal's
    /// key is always made fresh for this wrap; `wrapKey`, when given, signs only
    /// the outer wrap (later copies of an Ecash ID payment).
    static func giftWrapped(payload: String, receiver: [UInt8],
                            now: Int = Int(Date().timeIntervalSince1970),
                            wrapKey customWrapKey: [UInt8]? = nil) throws -> Event {
        let sealKey = try NostrCrypto.newKey()
        let sealPub = try NostrCrypto.publicKey(of: sealKey)
        let receiverHex = hex(receiver)

        // the rumor: unsigned, with its id, as NIP-59 states
        let rumor = Event(id: "", pubkey: hex(sealPub), createdAt: now, kind: 14,
                          tags: [["p", receiverHex]], content: payload, sig: "")
        let rumorJSON = json(withID(rumor))

        let toReceiver = try NostrCrypto.conversationKey(secret: sealKey, peer: receiver)
        let seal = try signed(Event(id: "", pubkey: hex(sealPub), createdAt: backdated(now: now), kind: 13,
                                    tags: [], content: NostrCrypto.encrypt(Array(rumorJSON.utf8),
                                                                           conversationKey: toReceiver),
                                    sig: ""), with: sealKey)

        let wrapKey: [UInt8]
        if let customWrapKey {
            guard customWrapKey.count == 32 else { throw NostrCrypto.Failure.badKey }
            wrapKey = customWrapKey
        } else {
            wrapKey = try NostrCrypto.newKey()
        }
        let wrapPub = try NostrCrypto.publicKey(of: wrapKey)
        let fromWrap = try NostrCrypto.conversationKey(secret: wrapKey, peer: receiver)
        return try signed(Event(id: "", pubkey: hex(wrapPub), createdAt: backdated(now: now), kind: 1059,
                                tags: [["p", receiverHex]],
                                content: NostrCrypto.encrypt(Array(json(seal).utf8), conversationKey: fromWrap),
                                sig: ""), with: wrapKey)
    }

    /// The payment inside a gift wrap addressed to `secret`, or nil.
    ///
    /// The mirror of `giftWrapped`, and every check NIP-59 asks for. A relay
    /// hands out whatever it likes, so nothing here is taken on trust:
    ///
    ///   - the wrap's own signature, over its own id;
    ///   - the seal's signature, by the key the seal names;
    ///   - the rumor naming that same seal key as its author, which is what
    ///     stops a relay (or anybody) re-sealing somebody else's rumor and
    ///     passing it off as theirs;
    ///   - both ids recomputed from the canonical form rather than believed.
    ///
    /// The wrap and seal times are meaningless by design (`backdated`), so
    /// nothing here reads them. Only the rumor's is real, and only the
    /// receiver sees it.
    static func unwrap(_ wrap: Event, to secret: [UInt8]) -> Event? {
        guard wrap.kind == 1059, verified(wrap) else { return nil }
        guard let sealJSON = decryptFrom(wrap.pubkey, wrap.content, to: secret),
              let seal = parse(sealJSON), seal.kind == 13, verified(seal) else { return nil }
        guard let rumorJSON = decryptFrom(seal.pubkey, seal.content, to: secret),
              let rumor = parse(rumorJSON), rumor.kind == 14,
              rumor.pubkey == seal.pubkey,           // the seal may only carry its own author's rumor
              withID(rumor).id == rumor.id else { return nil }
        return rumor
    }

    /// NIP-44 decrypt of `content` sent by `fromPubkey` (hex x-only) to us.
    private static func decryptFrom(_ fromPubkey: String, _ content: String, to secret: [UInt8]) -> String? {
        let peer = bytes(fromPubkey)
        guard peer.count == 32,
              let key = try? NostrCrypto.conversationKey(secret: secret, peer: peer),
              let plain = NostrCrypto.decrypt(content, conversationKey: key) else { return nil }
        return String(bytes: plain, encoding: .utf8)
    }

    /// The event's own signature over its own recomputed id.
    static func verified(_ event: Event) -> Bool {
        let key = bytes(event.pubkey), sig = bytes(event.sig)
        guard key.count == 32, sig.count == 64, withID(event).id == event.id else { return false }
        return NostrCrypto.verify(sig, digest: bytes(event.id), pubkey: key)
    }

    /// An event as a relay sends it. Read with JSONSerialization and written
    /// back out by `canonical` when an id is checked, so the escaping the
    /// writer above is careful about is applied to the read side too.
    static func parse(_ text: String) -> Event? {
        guard let data = text.data(using: .utf8),
              let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }
        return parse(object: o)
    }

    /// The same, from the object JSONSerialization already read (a relay's EVENT line, read once: PERF-APP-05).
    static func parse(object o: [String: Any]) -> Event? {
        guard let id = o["id"] as? String, let pubkey = o["pubkey"] as? String,
              let kind = (o["kind"] as? NSNumber)?.intValue,
              let createdAt = (o["created_at"] as? NSNumber)?.intValue,
              let content = o["content"] as? String else { return nil }
        let tags = (o["tags"] as? [[Any]] ?? []).map { $0.compactMap { $0 as? String } }
        return Event(id: id, pubkey: pubkey, createdAt: createdAt, kind: kind,
                     tags: tags, content: content, sig: o["sig"] as? String ?? "")
    }

    /// (outside audit #2 M11) A gift wrap a relay sent for a REQ on `keys` (lower-case hex public keys): kind 1059, p-tagged to
    /// one of them, its id its own and signed by its own key (`verified`). nil for anything else, which a relay may send.
    static func wrapFor(object o: [String: Any], keys: Set<String>) -> Event? {
        guard let ev = parse(object: o), ev.kind == 1059,
              ev.tags.contains(where: { $0.count >= 2 && $0[0] == "p" && keys.contains($0[1].lowercased()) }),
              verified(ev) else { return nil }
        return ev
    }

    /// The event with its id filled in: sha256 of the canonical array.
    static func withID(_ event: Event) -> Event {
        var out = event
        out.id = hex([UInt8](SHA256.hash(data: Data(canonical(event).utf8))))
        return out
    }

    static func signed(_ event: Event, with secret: [UInt8]) throws -> Event {
        var out = withID(event)
        out.sig = hex(try NostrCrypto.sign(digest: bytes(out.id), with: secret))
        return out
    }

    // MARK: JSON, written here

    /// What an event's id is taken over (NIP-01): a compact array, no spaces.
    static func canonical(_ event: Event) -> String {
        "[0,\"\(event.pubkey)\",\(event.createdAt),\(event.kind),\(tagsJSON(event.tags)),\(string(event.content))]"
    }

    /// The event as a relay takes it. A rumor is written without `sig`: it is
    /// not signed, and NIP-59 says so.
    ///
    /// Written by hand rather than with JSONSerialization, which escapes "/" as
    /// "\\/": a mint URL in the payment would then be hashed one way here and
    /// read another way by the receiver, and every id would be wrong.
    static func json(_ event: Event) -> String {
        "{\"id\":\"\(event.id)\",\"pubkey\":\"\(event.pubkey)\",\"created_at\":\(event.createdAt),"
            + "\"kind\":\(event.kind),\"tags\":\(tagsJSON(event.tags)),\"content\":\(string(event.content))"
            + (event.sig.isEmpty ? "" : ",\"sig\":\"\(event.sig)\"") + "}"
    }

    static func tagsJSON(_ tags: [[String]]) -> String {
        "[" + tags.map { "[" + $0.map(string).joined(separator: ",") + "]" }.joined(separator: ",") + "]"
    }

    /// A JSON string as NIP-01 asks: the six named escapes, and \\u00xx for the
    /// other control characters, with everything else left as it is.
    static func string(_ value: String) -> String {
        var out = "\""
        for scalar in value.unicodeScalars {
            switch scalar {
            case "\"": out += "\\\""
            case "\\": out += "\\\\"
            case "\n": out += "\\n"
            case "\r": out += "\\r"
            case "\t": out += "\\t"
            case "\u{08}": out += "\\b"
            case "\u{0C}": out += "\\f"
            default:
                if scalar.value < 0x20 {
                    out += String(format: "\\u%04x", scalar.value)
                } else {
                    out.unicodeScalars.append(scalar)
                }
            }
        }
        return out + "\""
    }

    // MARK: Bytes

    static func hex(_ bytes: [UInt8]) -> String {
        bytes.map { String(format: "%02x", $0) }.joined()
    }

    static func bytes(_ hex: String) -> [UInt8] {
        var out = [UInt8]()
        var index = hex.startIndex
        while index < hex.endIndex, let next = hex.index(index, offsetBy: 2, limitedBy: hex.endIndex) {
            guard let byte = UInt8(hex[index..<next], radix: 16) else { return [] }
            out.append(byte)
            index = next
        }
        return out
    }
}
