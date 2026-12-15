import XCTest
@testable import Foxy

/// Build 35 Step 1A (receiver side): 24-hour Cashu-code Nostr inbox keys in Keychain (`RequestKeys`).
/// Uses an in-memory stub Keychain via `SeedStore.calls`, never touching macOS Keychain.
final class RequestKeysTests: XCTestCase {

    private final class StubKeychain {
        var items: [String: Data] = [:]
        var accessibility: [String: CFString] = [:]

        func calls() -> SeedStore.Calls {
            func account(_ q: CFDictionary) -> String { ((q as NSDictionary)[kSecAttrAccount as String] as? String) ?? "" }
            return SeedStore.Calls(
                update: { q, attrs in
                    let k = account(q)
                    guard self.items[k] != nil else { return errSecItemNotFound }
                    let d = attrs as NSDictionary
                    if let data = d[kSecValueData as String] as? Data { self.items[k] = data }
                    if let acc = d[kSecAttrAccessible as String] { self.accessibility[k] = (acc as! CFString) }
                    return errSecSuccess
                },
                add: { q in
                    let d = q as NSDictionary
                    let k = account(q)
                    guard self.items[k] == nil else { return errSecDuplicateItem }
                    guard let data = d[kSecValueData as String] as? Data else { return errSecParam }
                    self.items[k] = data
                    if let acc = d[kSecAttrAccessible as String] { self.accessibility[k] = (acc as! CFString) }
                    return errSecSuccess
                },
                delete: { q in
                    let k = account(q)
                    return self.items.removeValue(forKey: k) == nil ? errSecItemNotFound : errSecSuccess
                },
                copy: { q, out in
                    let d = q as NSDictionary
                    let k = account(q)
                    guard let data = self.items[k] else { return errSecItemNotFound }
                    if (d[kSecReturnData as String] as? Bool) == true {
                        out?.pointee = data as CFData
                        return errSecSuccess
                    }
                    return errSecParam
                }
            )
        }
    }

    private let pubA = String(repeating: "a", count: 64)
    private let secA = String(repeating: "1", count: 64)
    private let pubB = String(repeating: "b", count: 64)
    private let secB = String(repeating: "2", count: 64)

    func testKeepLiveAnd24HourExpiryPurgesKeychain() {
        let saved = SeedStore.calls
        let kc = StubKeychain()
        SeedStore.calls = kc.calls()
        defer { SeedStore.calls = saved }

        let t0: TimeInterval = 1_750_000_000
        XCTAssertTrue(RequestKeys.keep(id: "deadbeef", pub: pubA, secret: secA, now: t0))
        XCTAssertEqual(kc.accessibility[RequestKeys.key], kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
                       "request keys must be WhenUnlockedThisDeviceOnly")

        // Still live 1 second before 24 hours
        let beforeExpiry = RequestKeys.live(now: t0 + RequestKeys.ttl - 1)
        XCTAssertEqual(beforeExpiry.count, 1)
        XCTAssertEqual(beforeExpiry.first?.id, "deadbeef")
        XCTAssertEqual(beforeExpiry.first?.secret, secA)

        // Purged at exactly 24 hours, and Keychain item removed when empty
        let atExpiry = RequestKeys.live(now: t0 + RequestKeys.ttl)
        XCTAssertTrue(atExpiry.isEmpty, "expired key must not be returned at 24h")
        XCTAssertNil(kc.items[RequestKeys.key], "Keychain item must be deleted when all keys expire")
    }

    func testKeepPurgesExpiredAndEnforcesCap() {
        let saved = SeedStore.calls
        let kc = StubKeychain()
        SeedStore.calls = kc.calls()
        defer { SeedStore.calls = saved }

        let t0: TimeInterval = 1_750_000_000
        XCTAssertTrue(RequestKeys.keep(id: "00000001", pub: pubA, secret: secA, now: t0))
        // 25 hours later, adding a new key purges the expired one
        let t1 = t0 + 25 * 3600
        XCTAssertTrue(RequestKeys.keep(id: "00000002", pub: pubB, secret: secB, now: t1))
        let live1 = RequestKeys.live(now: t1)
        XCTAssertEqual(live1.map(\.id), ["00000002"])

        // Cap at maxKeys (40): adding 45 keys keeps the 40 newest
        for i in 1...45 {
            let id = String(format: "%08x", i + 100)
            XCTAssertTrue(RequestKeys.keep(id: id, pub: pubA, secret: secA, now: t1 + Double(i)))
        }
        let capped = RequestKeys.live(now: t1 + 100)
        XCTAssertEqual(capped.count, RequestKeys.maxKeys)
        XCTAssertFalse(capped.contains(where: { $0.id == "00000002" }))
        XCTAssertTrue(capped.contains(where: { $0.id == String(format: "%08x", 145) }))
    }

    func testDropRemovesOnlyTargetIdAndPreservesSiblingSharingPubkey() {
        let saved = SeedStore.calls
        let kc = StubKeychain()
        SeedStore.calls = kc.calls()
        defer { SeedStore.calls = saved }

        let t0: TimeInterval = 1_750_000_000
        XCTAssertTrue(RequestKeys.keep(id: "aaaa1111", pub: pubA, secret: secA, now: t0))
        XCTAssertTrue(RequestKeys.keep(id: "aaaa2222", pub: pubA, secret: secA, now: t0 + 1))
        XCTAssertTrue(RequestKeys.drop(id: "aaaa1111", now: t0 + 10))

        let left = RequestKeys.live(now: t0 + 10)
        XCTAssertEqual(left.map(\.id), ["aaaa2222"])

        XCTAssertTrue(RequestKeys.drop(id: "aaaa2222", now: t0 + 20))
        XCTAssertNil(kc.items[RequestKeys.key], "Keychain item deleted once last request is dropped")
    }

    func testValidationRejectsMalformedInputsAndBadSince() {
        let saved = SeedStore.calls
        let kc = StubKeychain()
        SeedStore.calls = kc.calls()
        defer { SeedStore.calls = saved }

        let t0: TimeInterval = 1_750_000_000
        XCTAssertNil(RequestKeys.validID("short"))
        XCTAssertNil(RequestKeys.validID("DEADBEEF"))
        XCTAssertNil(RequestKeys.validID("../foxy.seed"))
        XCTAssertFalse(RequestKeys.keep(id: "deadbeef", pub: pubA, secret: String(repeating: "0", count: 64), now: t0))
        XCTAssertFalse(RequestKeys.keep(id: "deadbeef", pub: "zz", secret: secA, now: t0))
        XCTAssertTrue(kc.items.isEmpty)

        let now = 1_750_000_000
        XCTAssertEqual(RequestKeys.listenSince(NSNumber(value: true), now: now), now - RequestKeys.listenWindow)
        XCTAssertEqual(RequestKeys.listenSince(NSNumber(value: now + 100), now: now), now - RequestKeys.listenWindow)
        XCTAssertEqual(RequestKeys.listenSince(NSNumber(value: now - RequestKeys.listenWindow - 1), now: now), now - RequestKeys.listenWindow)
        XCTAssertEqual(RequestKeys.listenSince(NSNumber(value: now - 3600), now: now), now - 3600)
    }

    func testDeleteAllDataAndReplaceSeedEraseRequestKeys() throws {
        let saved = SeedStore.calls
        let kc = StubKeychain()
        SeedStore.calls = kc.calls()
        defer { SeedStore.calls = saved }

        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("foxy-reqkeys-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let wordsA = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
        let wordsB = "zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong"
        var storedWords: String? = wordsA
        let candidates = SeedCandidates()
        let counters = CounterStore(directory: dir)
        let suite = "foxy.test.reqkeys.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }

        let env = SeedEnvironment(
            savedSeed: {
                guard let w = storedWords, let s = try? NUT13.seed(mnemonic: w) else { return .absent }
                return .found(s)
            },
            write: { words, _, _, confirm in
                if storedWords != nil && storedWords != words && !confirm() { return "Nothing was changed." }
                storedWords = words
                return nil
            },
            delete: {
                storedWords = nil
                return true
            },
            counters: counters,
            candidates: candidates,
            wordlist: { ["abandon", "about", "zoo", "wrong"] },
            generate: { _ in wordsA },
            migrationWindowOpen: { false },
            closeMigrationWindow: { _ in },
            defaults: defaults,
            forgetCardViews: {},
            forgetRequestKeys: { SeedEnvironment.forgetRequestKeysInKeychain() }
        )

        // 1. Replace Seed erases stored request keys
        let t0: TimeInterval = 1_750_000_000
        XCTAssertTrue(RequestKeys.keep(id: "cafe0001", pub: pubA, secret: secA, now: t0))
        XCTAssertEqual(RequestKeys.live(now: t0).count, 1)
        let candId = try candidates.add(wordsB)
        let adoptReply = SeedActions.adopt(candId, env: env, confirmReplace: { true })
        XCTAssertNil(adoptReply.error, "adopt should succeed: \(adoptReply.error ?? "")")
        XCTAssertTrue(RequestKeys.live(now: t0).isEmpty, "Replace Seed must erase all stored request keys")
        XCTAssertNil(kc.items[RequestKeys.key])

        // 2. DELETE ALL DATA (wipe) erases stored request keys
        XCTAssertTrue(RequestKeys.keep(id: "cafe0002", pub: pubB, secret: secB, now: t0))
        XCTAssertEqual(RequestKeys.live(now: t0).count, 1)
        let wipeReply = SeedActions.wipe(env)
        XCTAssertNil(wipeReply.error, "wipe should succeed: \(wipeReply.error ?? "")")
        XCTAssertTrue(RequestKeys.live(now: t0).isEmpty, "DELETE ALL DATA must erase all stored request keys")
        XCTAssertNil(kc.items[RequestKeys.key])
    }
}
