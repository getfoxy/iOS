import XCTest
@testable import Foxy

/// Red team FSG-H5: a reinstall deleted the seed and a fixed list of items, and left the ones named per card (its secret c)
/// and per cashier code (its Nostr key). `SeedStore.deleteAll(prefix:)` takes those: by their accounts' names alone, reading
/// no value, never a seed item. Run on a keychain of the test's own (SeedStore.calls), never the phone's or a Mac's.
final class SeedStoreDeleteAllTests: XCTestCase {
    private final class Keychain {
        var items: [String: Data] = [:]
        var valuesAsked = 0
        func calls() -> SeedStore.Calls {
            func account(_ q: CFDictionary) -> String { ((q as NSDictionary)[kSecAttrAccount as String] as? String) ?? "" }
            return SeedStore.Calls(
                update: { _, _ in errSecItemNotFound },
                add: { _ in errSecIO },
                delete: { q in self.items.removeValue(forKey: account(q)) == nil ? errSecItemNotFound : errSecSuccess },
                copy: { q, out in
                    let d = q as NSDictionary
                    if (d[kSecReturnData as String] as? Bool) == true { self.valuesAsked += 1 }
                    guard (d[kSecMatchLimit as String] as? String) == (kSecMatchLimitAll as String),
                          (d[kSecReturnAttributes as String] as? Bool) == true else { return errSecParam }
                    if self.items.isEmpty { return errSecItemNotFound }
                    out?.pointee = self.items.keys.sorted().map { [kSecAttrAccount as String: $0] } as CFArray
                    return errSecSuccess
                })
        }
    }

    func testOnlyTheItemsUnderThePrefixGoAndNoValueIsRead() {
        let saved = SeedStore.calls
        let keychain = Keychain()
        SeedStore.calls = keychain.calls()
        defer { SeedStore.calls = saved }
        let one = Data("x".utf8)
        for key in [CardSecrets.prefix + "02aa", CardSecrets.prefix + "03bb", "till.nostr.abc", "foxy.card.pegs",
                    SeedStore.protectedKey, SeedStore.mnemonicKey, SeedStore.heldKey] { keychain.items[key] = one }
        XCTAssertEqual(SeedStore.deleteAll(prefix: CardSecrets.prefix), 2)
        XCTAssertEqual(SeedStore.deleteAll(prefix: "till.nostr."), 1)
        XCTAssertEqual(SeedStore.deleteAll(prefix: ""), 0, "an empty prefix deletes nothing")
        // a prefix that a seed item's name begins with still never takes the seed
        XCTAssertEqual(SeedStore.deleteAll(prefix: "foxy.seed"), 1, "the held note goes, the two seed items do not")
        XCTAssertEqual(Set(keychain.items.keys), ["foxy.card.pegs", SeedStore.protectedKey, SeedStore.mnemonicKey])
        XCTAssertEqual(keychain.valuesAsked, 0, "no item's value was asked for")
    }
}
