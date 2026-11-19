import Foundation
import LocalAuthentication

/// A Cashu Card's secret c, kept for each card whose refund key is this phone's.
///
/// A card of 2.3 locks every piece to its key for the piece's date, P + t·G, t from
/// SHA-256("CashuCard/key" || c || date), and names a refund key for that date,
/// R + u·G, u from "CashuCard/refund-key" the same way. The phone whose key R is
/// reads c from the card, sealed to R, and keeps it here: in the keychain, and never
/// in the page's store. A take-back after a date is signed with r + u, so it needs c
/// as much as it needs the words. The page works the keys of each date out itself;
/// c is only kept here and given back.
///
/// A card draws a new c at a reset and when a new owner replaces the last. The old
/// one is kept beside the new, the newest last, because pieces locked under it come
/// back only with it. At most `most` for one card: one more is refused, and the
/// page reads the card's keys from the card instead.
///
/// Like the seed, `kSecAttrAccessibleWhenUnlockedThisDeviceOnly` (SeedStore.save):
/// it never leaves this phone. A phone restored from its words reads c again from
/// the card, which needs the card.
enum CardSecrets {
    struct Entry: Equatable {
        let c: String
        let refundKey: String
    }

    struct KeepRequest: Equatable {
        let card: String
        let entry: Entry
    }

    static let most = 64
    static let prefix = "foxy.card.secret.v1."

    /// One request at a time: a keep reads the list, adds to it and writes it.
    static let queue = DispatchQueue(label: "io.getfoxi.foxy.cardSecrets", qos: .userInitiated)

    static func account(_ card: String) -> String { prefix + card }

    private static func hex(_ value: Any?, bytes: Int) -> String? {
        guard let text = value as? String, text.count == bytes * 2,
              text.unicodeScalars.allSatisfy({ ("0"..."9").contains($0) || ("a"..."f").contains($0) }) else { return nil }
        return text
    }

    /// A compressed point's form, 33 bytes starting 02 or 03, lowercase hex: a card's key, or a refund key.
    static func pointHex(_ value: Any?) -> String? {
        guard let text = hex(value, bytes: 33), text.hasPrefix("02") || text.hasPrefix("03") else { return nil }
        return text
    }

    /// cardSecretKeep {key, refundKey, c}: the card's key, its record's refund key (or "" for none) and c, all lowercase hex.
    static func keepCheck(_ body: [String: Any]) -> Result<KeepRequest, Refusal> {
        guard let card = pointHex(body["key"]) else { return .failure(Refusal("bad request")) }
        guard let c = hex(body["c"], bytes: 32), c != String(repeating: "0", count: 64) else { return .failure(Refusal("bad request")) }
        let refund: String
        if let r = body["refundKey"] as? String, r.isEmpty { refund = "" } else if let r = pointHex(body["refundKey"]) { refund = r } else {
            return .failure(Refusal("bad request"))
        }
        return .success(KeepRequest(card: card, entry: Entry(c: c, refundKey: refund)))
    }

    /// cardSecretRead {key}: the card's key.
    static func readCheck(_ body: [String: Any]) -> Result<String, Refusal> {
        guard let card = pointHex(body["key"]) else { return .failure(Refusal("bad request")) }
        return .success(card)
    }

    struct Refusal: Error, Equatable {
        let message: String
        init(_ message: String) { self.message = message }
    }

    /// The list as kept: JSON, [{"c", "refundKey"}], the newest last. nil for text that is not that.
    static func decode(_ text: String) -> [Entry]? {
        guard let data = text.data(using: .utf8),
              let list = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return nil }
        var out: [Entry] = []
        for one in list {
            guard let c = hex(one["c"], bytes: 32) else { return nil }
            let r = (one["refundKey"] as? String) ?? ""
            guard r.isEmpty || pointHex(r) != nil else { return nil }
            out.append(Entry(c: c, refundKey: r))
        }
        return out
    }

    static func encode(_ list: [Entry]) -> String {
        let json = list.map { ["c": $0.c, "refundKey": $0.refundKey] }
        guard let data = try? JSONSerialization.data(withJSONObject: json, options: [.sortedKeys]),
              let text = String(data: data, encoding: .utf8) else { return "[]" }
        return text
    }

    /// The list with `entry` newest: one already kept with the same c is moved to the end, never kept twice. nil past `most`.
    static func merged(_ list: [Entry], _ entry: Entry) -> [Entry]? {
        var out = list.filter { $0.c != entry.c }
        out.append(entry)
        return out.count > most ? nil : out
    }

    /// The secrets kept for a card, the newest last; [] for none. A keychain that does not answer, or a list that will not read, is
    /// refused: the page then learns the card's keys from the card.
    static func read(card: String) -> Result<[Entry], Refusal> {
        switch SeedStore.read(key: account(card)) {
        case .absent: return .success([])
        case .failed: return .failure(Refusal("the keychain did not answer"))
        case .found(let text):
            guard let list = decode(text) else { return .failure(Refusal("the card's secrets could not be read")) }
            return .success(list)
        }
    }

    /// `entry` kept for the card, beside what was kept for it before.
    static func keep(_ request: KeepRequest) -> Result<Void, Refusal> {
        let had: [Entry]
        switch read(card: request.card) {
        case .success(let list): had = list
        case .failure(let refusal): return .failure(refusal)
        }
        if had.last == request.entry { return .success(()) }
        guard let next = merged(had, request.entry) else { return .failure(Refusal("too many secrets kept for that card")) }
        return SeedStore.save(encode(next), key: account(request.card)) ? .success(()) : .failure(Refusal("the keychain did not keep it"))
    }

    /// The card's key an item of this list is kept under, or nil for any other item.
    static func card(fromAccount account: String) -> String? {
        guard account.hasPrefix(prefix) else { return nil }
        return pointHex(String(account.dropFirst(prefix.count)))
    }

    /// The c a card holds now: the newest kept for it, as 32 bytes; nil for none or for a list that will not read.
    static func newestC(_ text: String) -> [UInt8]? {
        guard let entry = decode(text)?.last else { return nil }
        let chars = Array(entry.c.utf8)
        var out: [UInt8] = []
        var i = 0
        while i + 1 < chars.count {
            guard let byte = UInt8(String(decoding: chars[i...i + 1], as: UTF8.self), radix: 16) else { return nil }
            out.append(byte)
            i += 2
        }
        return out.count == 32 ? out : nil
    }

    /// The rotating tag's check (Foxy/Flashcard/CardTag.swift): the newest c kept for each of `cards`, the cards MY CARDS lists as
    /// this phone's now, newest seen first, as the page names them. Only the first `most` are looked at, each read BY NAME (one
    /// keychain read a card, its own item and no other): the service is never listed, so the seed's item, behind Face ID in some
    /// settings, is never touched, and no read may ask the person anything. Keys of cards reset, handed on or taken off the list
    /// are not in `cards`, so they take no place however many of their lists the keychain keeps for take-backs.
    ///
    /// `unsure` says a card may have gone unchecked: more than `most` were listed, or one of those tried has no c kept (a phone
    /// restored from its words, which reads c again from the card), or its list did not read. A tag that matches none of `owned`
    /// is then not taken for somebody else's card. Read with nothing printed: no card's key or secret reaches the log. The caller
    /// lets the bytes go when the check is done.
    static func forTag(cards: [String], most: Int) -> (owned: [(card: String, c: [UInt8])], unsure: Bool) {
        var unsure = cards.count > most
        var owned: [(card: String, c: [UInt8])] = []
        var tried = Set<String>()
        // never a Face ID question: no card's item is behind it, and nothing else is read
        let quiet = LAContext()
        quiet.interactionNotAllowed = true
        for one in cards.prefix(max(0, most)) {
            guard let card = pointHex(one), !tried.contains(card) else { continue }
            tried.insert(card)
            let find: [CFString: Any] = [
                kSecClass: kSecClassGenericPassword,
                kSecAttrService: "io.getfoxi.foxy",
                kSecAttrAccount: account(card),
                kSecReturnData: true,
                kSecMatchLimit: kSecMatchLimitOne,
                kSecUseAuthenticationContext: quiet,
            ]
            var data: CFTypeRef?
            guard SeedStore.calls.copy(find as CFDictionary, &data) == errSecSuccess, let bytes = data as? Data,
                  let text = String(data: bytes, encoding: .utf8), let c = newestC(text) else { unsure = true; continue }
            owned.append((card: card, c: c))
        }
        return (owned, unsure)
    }

    /// The bridge's answers, as JSON text or a plain refusal.
    static func keepReply(_ body: [String: Any]) -> (text: String?, error: String?) {
        switch keepCheck(body) {
        case .failure(let refusal): return (nil, refusal.message)
        case .success(let request):
            switch keep(request) {
            case .success: return ("{\"kept\":true}", nil)
            case .failure(let refusal): return (nil, refusal.message)
            }
        }
    }

    static func readReply(_ body: [String: Any]) -> (text: String?, error: String?) {
        switch readCheck(body) {
        case .failure(let refusal): return (nil, refusal.message)
        case .success(let card):
            switch read(card: card) {
            case .success(let list): return ("{\"secrets\":" + encode(list) + "}", nil)
            case .failure(let refusal): return (nil, refusal.message)
            }
        }
    }
}
