import Foundation

/// SOMETHING NEW's look at the Ecash ID's inbox with no seed (docs/NOTIFICATIONS.md, "The Ecash ID").
///
/// In the background the seed cannot be read where Face ID guards it, so the ID's inbox cannot be opened. It can be
/// looked at: a payment to the ID is a wrap addressed to one of the day's sixteen drop keys, and those keys are worked
/// out from the ID's public delivery key alone (`CashuID.dropKey`). A wrap there that the phone has not read before is
/// something new.
///
/// Only REQs the inbox itself sends are sent: today's group of three days, `CashuID.pairsPerAsk` (ID, day) pairs to a
/// REQ, each of exactly `askKeys` real keys, sorted, as the inbox sorts a REQ with stable fillers (NostrInbox `build`):
/// a full REQ has no fillers, so it is the very REQ the inbox sends for the same IDs that day, and a relay comparing
/// the two learns nothing it did not have. A REQ that would need fillers (an ID that has not listened in two days, or a
/// group's power-of-two filler REQs) is not sent: its fillers come from the seed, and fresh ones would show which keys
/// are real. So the look covers every ID that listened in the last two days, which is every ID of a phone opened since.
enum CashuIDPeek {
    /// An Ecash ID this phone listens for: its index and its delivery key (x-only, 32 bytes).
    struct ID: Equatable {
        let index: UInt32
        let nostr: [UInt8]
    }

    /// One REQ: its keys, x-only, sorted by their hex, and its `since`.
    struct Ask: Equatable {
        let keys: [[UInt8]]
        let since: Int
    }

    /// How many keys a full REQ names (NostrInbox.askKeys: three days of sixteen).
    static let keysPerAsk = CashuID.pairsPerAsk * CashuID.dropSlots

    /// Today's group's full REQs for `ids`, in the inbox's order. Empty for no IDs or a key that is not one.
    static func asks(ids: [ID], today: Int) -> [Ask] {
        guard !ids.isEmpty else { return [] }
        let byIndex = Dictionary(ids.map { ($0.index, $0.nostr) }, uniquingKeysWith: { a, _ in a })
        let plan = CashuID.listenAsks(ids: ids.map { CashuID.ListenID(index: $0.index, oldest: today - 2) }, today: today)
        var out: [Ask] = []
        for ask in plan where ask.group == 0 && ask.pairs.count == CashuID.pairsPerAsk {
            var keys: [[UInt8]] = []
            for pair in ask.pairs {
                guard let q = byIndex[pair.index], q.count == 32, pair.day >= 0 else { return [] }
                for slot in 0..<UInt8(CashuID.dropSlots) {
                    guard let k = try? CashuID.dropKey(nostr: q, day: UInt32(pair.day), slot: slot) else { return [] }
                    keys.append(k)
                }
            }
            guard keys.count == keysPerAsk else { continue }
            keys.sort { hex($0) < hex($1) }
            out.append(Ask(keys: keys, since: ask.since))
        }
        return out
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
