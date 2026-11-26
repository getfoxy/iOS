import XCTest
@testable import Foxy

/// PERF-CARD-11: the card lists the owner key's rule reads at every answer a card gives are kept in memory once read
/// (SeedStore.cachedLists), and every write is still the keychain's, read back from the keychain. Run on a keychain of the
/// test's own (SeedStore.calls), never the phone's or a Mac's.
final class CardKeptCacheTests: XCTestCase {
    private final class Keychain {
        var items: [String: Data] = [:]
        var reads = 0
        var failReads = false
        func calls() -> SeedStore.Calls {
            func account(_ q: CFDictionary) -> String { ((q as NSDictionary)[kSecAttrAccount as String] as? String) ?? "" }
            return SeedStore.Calls(
                update: { q, u in
                    let key = account(q)
                    guard self.items[key] != nil else { return errSecItemNotFound }
                    self.items[key] = (u as NSDictionary)[kSecValueData as String] as? Data
                    return errSecSuccess
                },
                add: { q in
                    self.items[account(q)] = (q as NSDictionary)[kSecValueData as String] as? Data
                    return errSecSuccess
                },
                delete: { q in self.items.removeValue(forKey: account(q)) == nil ? errSecItemNotFound : errSecSuccess },
                copy: { q, out in
                    self.reads += 1
                    if self.failReads { return errSecInteractionNotAllowed }
                    guard let data = self.items[account(q)] else { return errSecItemNotFound }
                    out?.pointee = data as CFData
                    return errSecSuccess
                })
        }
    }

    private var saved = SeedStore.systemCalls
    private let keychain = Keychain()
    private let pegs = "foxy.card.pegs"

    override func setUp() {
        saved = SeedStore.calls
        SeedStore.calls = keychain.calls()
    }

    override func tearDown() { SeedStore.calls = saved }

    func testReadsAfterTheFirstDoNotTouchTheKeychain() {
        keychain.items[pegs] = Data("[\"a\"]".utf8)
        XCTAssertEqual(SeedStore.readList(key: pegs, of: String.self), ["a"])
        let after = keychain.reads
        for _ in 0..<8 { XCTAssertEqual(SeedStore.readList(key: pegs, of: String.self), ["a"]) }
        XCTAssertEqual(keychain.reads, after, "a card list was read from the keychain again at every answer")
        // an item not there is kept as not there
        XCTAssertEqual(SeedStore.readList(key: "foxy.card.lifts", of: String.self), [])
        let none = keychain.reads
        XCTAssertEqual(SeedStore.readList(key: "foxy.card.lifts", of: String.self), [])
        XCTAssertEqual(keychain.reads, none)
        // anything else is never kept
        XCTAssertNil(SeedStore.load(key: "something.else"))
        XCTAssertNil(SeedStore.load(key: "something.else"))
        XCTAssertEqual(keychain.reads, none + 2)
    }

    func testAWriteIsTheKeychainsAndTheReadAfterItIsTheKeychainsToo() {
        keychain.items[pegs] = Data("[\"a\"]".utf8)
        _ = SeedStore.readList(key: pegs, of: String.self)
        XCTAssertTrue(SeedStore.save("[\"b\"]", key: pegs))
        XCTAssertFalse(SeedStore.listKept(pegs), "a write left the list it wrote over in memory")
        let before = keychain.reads
        XCTAssertEqual(SeedStore.readList(key: pegs, of: String.self), ["b"])
        XCTAssertEqual(keychain.reads, before + 1, "the read-back after a write did not ask the keychain")
        XCTAssertTrue(SeedStore.deleteIfPresent(key: pegs))
        XCTAssertEqual(SeedStore.readList(key: pegs, of: String.self), [])
        // a write the keychain refuses leaves nothing in memory either
        keychain.items[pegs] = Data("[\"c\"]".utf8)
        _ = SeedStore.readList(key: pegs, of: String.self)
        SeedStore.calls.add = { _ in errSecIO }
        SeedStore.calls.update = { _, _ in errSecIO }
        XCTAssertFalse(SeedStore.save("[\"d\"]", key: pegs))
        XCTAssertFalse(SeedStore.listKept(pegs))
    }

    func testAReadTheKeychainRefusesIsNeverKeptAndFailsClosed() {
        keychain.items[pegs] = Data("[\"a\"]".utf8)
        keychain.failReads = true
        XCTAssertNil(SeedStore.readList(key: pegs, of: String.self), "a refused read was taken for a list")
        XCTAssertFalse(SeedStore.listKept(pegs))
        keychain.failReads = false
        XCTAssertEqual(SeedStore.readList(key: pegs, of: String.self), ["a"])
    }

    /// Foxy put away forgets them too (SeedVault.putAway): a refusal after the return is heard (review of b4/radio M3).
    func testFoxyPutAwayForgetsEveryList() {
        keychain.items[pegs] = Data("[\"a\"]".utf8)
        _ = SeedStore.readList(key: pegs, of: String.self)
        XCTAssertTrue(SeedStore.listKept(pegs))
        SeedVault.putAway()
        SeedVault.endLeaving()
        XCTAssertFalse(SeedStore.listKept(pegs), "put away with the card lists in memory")
        keychain.failReads = true
        XCTAssertNil(SeedStore.readList(key: pegs, of: String.self), "a refusal after the return was answered from memory")
    }

    func testASeedChangeOrAnInstallationForgottenForgetsEveryList() {
        keychain.items[pegs] = Data("[\"a\"]".utf8)
        _ = SeedStore.readList(key: pegs, of: String.self)
        XCTAssertTrue(SeedStore.listKept(pegs))
        SeedVault.noteSeedChanged()
        XCTAssertFalse(SeedStore.listKept(pegs), "a seed change kept the last seed's cards")
        _ = SeedStore.readList(key: pegs, of: String.self)
        _ = SeedStore.save("words", key: SeedStore.mnemonicKey)
        XCTAssertFalse(SeedStore.listKept(pegs), "a seed written kept the last seed's cards")
        _ = SeedStore.readList(key: pegs, of: String.self)
        _ = SeedStore.forgetInstallation(named: [])
        XCTAssertFalse(SeedStore.listKept(pegs))
    }
}
