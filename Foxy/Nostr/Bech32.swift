import Foundation

/// bech32, for the `nprofile` (NIP-19) at both ends: reading the one a payment
/// request names, and writing the one Foxy's own request carries.
enum Bech32 {
    private static let alphabet = Array("qpzry9x8gf2tvdw0s3jn54khce6mua7l")

    /// The data part of a bech32 string, as bytes, with its prefix. nil when the
    /// checksum, the characters or the case do not hold up. NIP-19 lifts
    /// bech32's 90-character limit, so length is not checked here.
    static func decode(_ text: String) -> (prefix: String, data: [UInt8])? {
        let lower = text.lowercased()
        guard lower == text || text.uppercased() == text, lower.count >= 8, lower.count <= 5000,
              let split = lower.lastIndex(of: "1"), split > lower.startIndex else { return nil }
        let prefix = String(lower[lower.startIndex..<split])
        /* The prefix as bech32 allows it, printable ASCII only, before the checksum reads it: a scalar past 0xFF made
         * `UInt8($0.value >> 5)` trap, and Foxy crashed on a crafted nprofile (red team 2026-11-22 NOSTR-H1). */
        guard prefix.unicodeScalars.allSatisfy({ $0.value >= 33 && $0.value <= 126 }) else { return nil }
        let body = lower[lower.index(after: split)...]
        var values = [UInt8]()
        for character in body {
            guard let at = alphabet.firstIndex(of: character) else { return nil }
            values.append(UInt8(at))
        }
        guard values.count > 6, verify(prefix: prefix, values: values) else { return nil }
        let data = Array(values[0..<(values.count - 6)])
        // no loose padding: at most four bits left over, and those zero (BIP-173; NOSTR-L3)
        let spare = (data.count * 5) % 8
        guard spare < 5, let last = data.last, Int(last) & ((1 << spare) - 1) == 0 else { return nil }
        return (prefix, bits(data))
    }

    /// The TLVs of an nprofile: type 0 the 32-byte key, type 1 a relay. Unknown
    /// types are skipped, as NIP-19 says.
    static func nprofile(_ text: String) -> (pubkey: [UInt8], relays: [String])? {
        guard let (prefix, data) = decode(text), prefix == "nprofile" else { return nil }
        var pubkey: [UInt8]?
        var relays = [String]()
        var at = 0
        while at + 2 <= data.count {
            let type = data[at]
            let length = Int(data[at + 1])
            guard at + 2 + length <= data.count else { return nil }
            let value = Array(data[(at + 2)..<(at + 2 + length)])
            if type == 0, length == 32 { pubkey = value }
            if type == 1, let url = String(bytes: value, encoding: .utf8) { relays.append(url) }
            at += 2 + length
        }
        guard let pubkey else { return nil }
        return (pubkey, relays)
    }

    /// An `nprofile` naming `pubkey` and the relays it is listened on.
    static func nprofile(pubkey: [UInt8], relays: [String]) -> String? {
        guard pubkey.count == 32 else { return nil }
        var tlv: [UInt8] = [0, 32] + pubkey
        for relay in relays {
            let value = Array(relay.utf8)
            guard value.count <= 255 else { continue }
            tlv += [1, UInt8(value.count)] + value
        }
        return encode(prefix: "nprofile", data: tlv)
    }

    static func encode(prefix: String, data: [UInt8]) -> String? {
        guard !prefix.isEmpty, prefix.unicodeScalars.allSatisfy({ $0.value >= 33 && $0.value <= 126 }) else { return nil }
        let values = fiveBit(data)
        let sum = checksum(prefix: prefix, values: values)
        return prefix + "1" + (values + sum).map { String(alphabet[Int($0)]) }.joined()
    }

    /// Eight-bit bytes to five-bit groups, the last one zero-padded — the
    /// inverse of `bits`.
    private static func fiveBit(_ data: [UInt8]) -> [UInt8] {
        var out = [UInt8]()
        var accumulator = 0
        var held = 0
        for byte in data {
            accumulator = (accumulator << 8) | Int(byte)
            held += 8
            while held >= 5 {
                held -= 5
                out.append(UInt8((accumulator >> held) & 31))
            }
        }
        if held > 0 { out.append(UInt8((accumulator << (5 - held)) & 31)) }
        return out
    }

    // not private: the tests make strings with loose padding from it (ParsersTests)
    static func checksum(prefix: String, values: [UInt8]) -> [UInt8] {
        var expanded = prefix.unicodeScalars.map { UInt8($0.value >> 5) }
        expanded.append(0)
        expanded += prefix.unicodeScalars.map { UInt8($0.value & 31) }
        let polynomial = polymod(expanded + values + [0, 0, 0, 0, 0, 0]) ^ 1
        return (0..<6).map { UInt8((polynomial >> (5 * (5 - UInt32($0)))) & 31) }
    }

    private static func bits(_ values: [UInt8]) -> [UInt8] {
        var out = [UInt8]()
        var accumulator = 0
        var held = 0
        for value in values {
            accumulator = (accumulator << 5) | Int(value)
            held += 5
            while held >= 8 {
                held -= 8
                out.append(UInt8((accumulator >> held) & 0xFF))
            }
        }
        return out
    }

    private static func verify(prefix: String, values: [UInt8]) -> Bool {
        var expanded = prefix.unicodeScalars.map { UInt8($0.value >> 5) }
        expanded.append(0)
        expanded += prefix.unicodeScalars.map { UInt8($0.value & 31) }
        return polymod(expanded + values) == 1
    }

    private static func polymod(_ values: [UInt8]) -> UInt32 {
        let generator: [UInt32] = [0x3b6a_57b2, 0x2650_8e6d, 0x1ea1_19fa, 0x3d42_33dd, 0x2a14_62b3]
        var check: UInt32 = 1
        for value in values {
            let top = check >> 25
            check = (check & 0x1ff_ffff) << 5 ^ UInt32(value)
            for i in 0..<5 where (top >> UInt32(i)) & 1 == 1 { check ^= generator[i] }
        }
        return check
    }
}
