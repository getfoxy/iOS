import Foundation

/// A Cashu Card 3.3's viewing key v, kept for each card whose printed code this phone reads (card33-qr SPEC.md 6.1).
///
/// The QR on a 3.3 card's back names its viewing key V. Whoever holds v reads the notes payers post about money sent to the
/// card's printed code and checks the money is locked to the card; v spends nothing (the card's claim key w never leaves the
/// card). The card gives v once to the phone whose refund key its record names, sealed to that key as it gives c; the page opens
/// it, holds it to V (v·G = V) and hands it here. It is kept like c (CardSecrets): in the keychain, never in the page's store,
/// `kSecAttrAccessibleWhenUnlockedThisDeviceOnly` (SeedStore.save), and given back only to the page.
///
/// One v a card, beside the V it opens. Wiped when the card is reset or handed on from this phone, or taken off it: the card's next
/// holder's deposits are not this phone's to read. Not kept over a reinstall: the next PIN tap reads it again.
enum CardViewKeys {
    static let prefix = "foxy.card.view.v1."
    static let queue = DispatchQueue(label: "io.getfoxi.foxy.cardViewKeys", qos: .userInitiated)

    static func account(_ card: String) -> String { prefix + card }

    struct Refusal: Error, Equatable {
        let message: String
        init(_ message: String) { self.message = message }
    }

    enum Request: Equatable {
        case keep(card: String, V: String, v: String)
        case read(card: String)
        case wipe(card: String)
    }

    private static func hex(_ value: Any?, bytes: Int) -> String? {
        guard let text = value as? String, text.count == bytes * 2,
              text.unicodeScalars.allSatisfy({ ("0"..."9").contains($0) || ("a"..."f").contains($0) }) else { return nil }
        return text
    }

    /// cardViewKey {op, key, V?, v?}: "keep" with V (32 bytes, the x the card prints) and v (32 bytes, not zero), "read", "wipe";
    /// the card's key a compressed point, all lowercase hex.
    static func check(_ body: [String: Any]) -> Result<Request, Refusal> {
        guard let card = CardSecrets.pointHex(body["key"]) else { return .failure(Refusal("bad request")) }
        switch body["op"] as? String {
        case "keep":
            guard let V = hex(body["V"], bytes: 32), let v = hex(body["v"], bytes: 32),
                  v != String(repeating: "0", count: 64) else { return .failure(Refusal("bad request")) }
            return .success(.keep(card: card, V: V, v: v))
        case "read": return .success(.read(card: card))
        case "wipe": return .success(.wipe(card: card))
        default: return .failure(Refusal("bad request"))
        }
    }

    /// What is kept: {"V", "v"} as JSON text. nil for text that is not that.
    static func decode(_ text: String) -> (V: String, v: String)? {
        guard let data = text.data(using: .utf8),
              let one = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let V = hex(one["V"], bytes: 32), let v = hex(one["v"], bytes: 32) else { return nil }
        return (V, v)
    }

    static func encode(V: String, v: String) -> String { "{\"V\":\"\(V)\",\"v\":\"\(v)\"}" }

    /// The bridge's answer to a checked request, as JSON text or a plain refusal.
    static func run(_ request: Request) -> (text: String?, error: String?) {
        switch request {
        case .keep(let card, let V, let v):
            return SeedStore.save(encode(V: V, v: v), key: account(card)) ? ("{\"kept\":true}", nil) : (nil, "the keychain did not keep it")
        case .read(let card):
            switch SeedStore.read(key: account(card)) {
            case .absent: return ("{}", nil)
            case .failed: return (nil, "the keychain did not answer")
            case .found(let text):
                guard let kept = decode(text) else { return ("{}", nil) }
                return ("{\"V\":\"\(kept.V)\",\"v\":\"\(kept.v)\"}", nil)
            }
        case .wipe(let card):
            return SeedStore.delete(key: account(card)) ? ("{\"wiped\":true}", nil) : (nil, "the keychain did not wipe it")
        }
    }

    static func reply(_ body: [String: Any]) -> (text: String?, error: String?) {
        switch check(body) {
        case .failure(let refusal): return (nil, refusal.message)
        case .success(let request): return run(request)
        }
    }
}
