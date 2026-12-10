import Foundation

/// SOMETHING NEW's look at the Ecash ID's inbox with no seed (docs/NOTIFICATIONS.md, "The Ecash ID").
///
/// In the background the seed cannot be read where Face ID guards it, so the ID's inbox cannot be opened. It can be looked
/// at: a payment to the ID is a wrap addressed to one of the day's sixteen drop keys, and a wrap there that the phone has not
/// read before is something new.
///
/// Only REQs the inbox itself sends are sent, exactly as it sends them, fillers and all (review M1): at each listen that
/// heard every ID, the phone keeps the REQs of today's group as the inbox sent them, and makes the next day's as the inbox
/// will send them (the page names that day's IDs, `cidIdsNext`; the REQs are built by the inbox's own code,
/// `NostrInbox.stableREQs`, with the seed in hand). The look resends the ones of its UTC day (SomethingNewRules `lookReqs`):
/// a relay comparing them with the inbox's sees the same REQ again and learns nothing it did not have. Two days after the
/// last full listen there is nothing to send, and the look of the ID's inbox waits for Foxy to be opened.
enum CashuIDPeek {
    /// One REQ: its keys, x-only, in the order the inbox sent them, and its `since`.
    struct Ask: Equatable {
        let keys: [[UInt8]]
        let since: Int
    }

    /// How many keys a REQ names (NostrInbox.askKeys: three days of sixteen).
    static let keysPerAsk = CashuID.pairsPerAsk * CashuID.dropSlots

    /// A kept REQ read back: nil unless it is exactly `keysPerAsk` keys of 32 bytes each and a `since` that can be one.
    static func ask(since: Int, keys: [String]) -> Ask? {
        guard since >= 0, keys.count == keysPerAsk else { return nil }
        var out: [[UInt8]] = []
        for k in keys {
            guard k.count == 64, let b = unhex(k), b.count == 32 else { return nil }
            out.append(b)
        }
        return Ask(keys: out, since: since)
    }

    static func hex(_ b: [UInt8]) -> String { b.map { String(format: "%02x", $0) }.joined() }

    static func unhex(_ s: String) -> [UInt8]? {
        guard s.count % 2 == 0 else { return nil }
        var out: [UInt8] = []
        var i = s.startIndex
        while i < s.endIndex {
            let j = s.index(i, offsetBy: 2)
            guard let v = UInt8(s[i..<j], radix: 16) else { return nil }
            out.append(v)
            i = j
        }
        return out
    }
}
