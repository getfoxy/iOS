import XCTest
import Security
import CryptoKit
@testable import Foxy

/// Every seed and counter action, run with a stub vault holding a known phrase:
/// their rules end to end (review: H1, M1, M2, M4, M6, M8, L5), and
/// that no reply text or error ever holds a word of the phrase or the seed
/// (L12). seedShow and seedEnter answer only `verified` and a candidate id and
/// draw screens, so they are FoxyTests' NativeSeedTests and the device tests'.
/// Runs in FoxyTests and in tools/nativetests.
final class SeedActionsTests: XCTestCase {
    private let saved = "legal winner thank year wave sausage worth useful legal winner thank yellow"
    private let made = "letter advice cage absurd amount doctor acoustic avoid letter advice cage above"
    private let typedOther = "ozone drill grab fiber curtain grace pudding thank cruise elder eight picnic"
    private let v00 = "009a1f293253e41e"
    private let v01 = "01" + String(repeating: "ab", count: 32)
    private let abandonAbout = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
    /// A card's compressed public key (secp256k1's generator), as the page gives it and as bytes.
    private let cardKey = "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"
    private var cardKeyBytes: [UInt8] { (try? NUT13.bytes(hex: cardKey)) ?? [] }

    private var folder: URL!
    private var suite: String!
    private var vault: StubVault!
    private var env: SeedEnvironment!
    /// Every reply any test here saw.
    private var replies: [SeedReply] = []

    /// The keychain as SeedVault's rules treat it, in memory.
    final class StubVault {
        var words: String?
        var failRead = false
        var deleteSucceeds = true
        var writeProblem: String?
        var writes: [String] = []
        var confirms = 0
        var windowOpen = true
        var windowClosedBy: [String] = []
        /// How many times the seed was asked for.
        var reads = 0

        func savedSeed() -> SeedVault.SecretsSeed {
            reads += 1
            if failRead { return .failed }
            guard let words else { return .absent }
            guard let seed = try? NUT13.seed(mnemonic: words) else { return .failed }
            return .found(seed)
        }
    }

    override func setUpWithError() throws {
        folder = FileManager.default.temporaryDirectory.appendingPathComponent("seed-actions-" + UUID().uuidString)
        suite = "foxy.tests.actions.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        let wordlist = BIP39.wordlist(try Data(contentsOf: repoRoot().appendingPathComponent("Foxy/Keychain/bip39-english.txt")))
        let vault = StubVault()
        vault.words = saved
        self.vault = vault
        let candidates = SeedCandidates()
        let madePhrase = made
        env = SeedEnvironment(
            savedSeed: { vault.savedSeed() },
            write: { words, replace, keep, confirm in
                // SeedVault.write's rules (writeStep), against the stub
                if vault.failRead { return "The keychain did not answer (status -25308), so nothing was written." }
                if let current = vault.words, current != words {
                    guard replace else { return "A different seed is already saved on this phone. Foxy did not replace it." }
                    vault.confirms += 1
                    guard confirm() else { return "The saved seed was not replaced." }
                }
                if let problem = vault.writeProblem { return problem }
                vault.words = words
                vault.writes.append(words)
                candidates.forgetAll(except: keep)
                return nil
            },
            delete: {
                guard vault.deleteSucceeds else { return false }
                vault.words = nil
                return true
            },
            counters: CounterStore(directory: folder),
            candidates: candidates,
            wordlist: { wordlist },
            generate: { _ in madePhrase },
            migrationWindowOpen: { vault.windowOpen },
            closeMigrationWindow: { why in
                vault.windowOpen = false
                vault.windowClosedBy.append(why)
            },
            defaults: defaults)
        replies = []
    }

    override func tearDownWithError() throws {
        // L12: whatever the test did, no reply held a word or the seed
        assertNoWords(in: replies)
        try? FileManager.default.removeItem(at: folder)
        UserDefaults().removePersistentDomain(forName: suite)
    }

    @discardableResult
    private func run(_ reply: SeedReply, file: StaticString = #filePath, line: UInt = #line) -> SeedReply {
        replies.append(reply)
        XCTAssertTrue((reply.text == nil) != (reply.error == nil), "an answer or an error, never both", file: file, line: line)
        return reply
    }

    private func range(_ id: String, _ start: UInt64, _ count: Int) -> SeedActions.CounterRequest {
        SeedActions.CounterRequest(keysetId: id, version: NUT13.keysetVersion(id) ?? 9, start: start, count: count)
    }

    private func parsed(_ reply: SeedReply) -> [String: Any] {
        guard let text = reply.text, let object = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else {
            return [:]
        }
        return object
    }

    private func assertNoWords(in replies: [SeedReply], file: StaticString = #filePath, line: UInt = #line) {
        var secrets = Set<String>()
        for phrase in [saved, made, typedOther, abandonAbout] {
            phrase.split(separator: " ").forEach { secrets.insert(String($0)) }
        }
        var seeds: [String] = []
        for phrase in [saved, made, typedOther, abandonAbout] {
            if let seed = try? NUT13.seed(mnemonic: phrase) {
                seeds.append(seed.key.withUnsafeBytes { NUT13.hex(Array($0)) })
            }
        }
        for reply in replies {
            for text in [reply.text, reply.error].compactMap({ $0 }) {
                let lower = text.lowercased()
                let tokens = Set(lower.split(whereSeparator: { !$0.isLetter }).map(String.init))
                for word in secrets where tokens.contains(word) {
                    XCTFail("a reply holds the word \"\(word)\": \(text)", file: file, line: line)
                }
                for seed in seeds where lower.contains(seed) || lower.contains(String(seed.prefix(32))) || lower.contains(String(seed.suffix(32))) {
                    XCTFail("a reply holds seed bytes: \(text)", file: file, line: line)
                }
            }
        }
    }

    // MARK: No words, anywhere (L12)

    func testEveryActionAnswersWithoutTheWordsOrTheSeed() throws {
        let counters = env.counters
        let candidates = env.candidates
        // status, create, migrate in each state
        run(SeedActions.status(env))
        run(SeedActions.create(env))
        run(SeedActions.migrate(saved, env: env) { true })
        run(SeedActions.migrate(typedOther, env: env) { true })
        vault.failRead = true
        run(SeedActions.status(env))
        run(SeedActions.create(env))
        run(SeedActions.migrate(saved, env: env) { true })
        run(SeedActions.counterReserve(range(v00, 0, 3), env: env))
        vault.failRead = false
        // counters
        run(SeedActions.countersImport([v00: 5, v01: 2], env: env))
        run(SeedActions.countersImport([v00: 6], env: env))
        run(SeedActions.counterSnapshot(env))
        run(SeedActions.counterAdvance(.init(keysetId: v00, next: 20), env: env))
        run(SeedActions.counterAdvance(.init(keysetId: v00, next: 90_000), env: env))
        run(SeedActions.counterReserve(range(v00, 0, 0), env: env))
        run(SeedActions.counterReserve(range(v00, 0, 4), env: env))
        run(SeedActions.counterReserve(range(v01, 0, 4), env: env))
        run(SeedActions.counterReserveAt(range(v00, 0, 2), env: env))
        run(SeedActions.counterReserveAt(range(v00, 30, 2), env: env))
        run(SeedActions.counterReserveAt(range(v00, 9_000, 2), env: env))
        // restores
        run(SeedActions.restoreSecrets(.init(range: range(v00, 0, 50), candidate: nil), env: env))
        run(SeedActions.restoreSecrets(.init(range: range(v00, 5_000, 1), candidate: nil), env: env))
        let other = try candidates.add(typedOther)
        let same = try candidates.add(saved)
        run(SeedActions.restoreSecrets(.init(range: range(v00, 0, 100), candidate: other), env: env))
        run(SeedActions.restoreSecrets(.init(range: range(v00, 900, 1), candidate: other), env: env))
        run(SeedActions.restoreSecrets(.init(range: range(v01, 0, 10), candidate: same), env: env))
        run(SeedActions.restoreSecrets(.init(range: range(v00, 0, 1), candidate: "0123456789abcdef0123456789abcdef"), env: env))
        // the keys a payment request locks ecash to
        run(SeedActions.p2pkReserve(count: 0, env: env))
        run(SeedActions.p2pkReserve(count: 8, env: env))
        run(SeedActions.p2pkPubkeys(.init(start: 0, count: 300), env: env))
        run(SeedActions.p2pkKey(index: 0, env: env))
        run(SeedActions.p2pkKey(index: 19_999, env: env))
        run(SeedActions.p2pkKey(index: 1_000_000, env: env))
        // a card's owner key and its signatures, and what they refuse
        run(SeedActions.cardOwnerKey(key: cardKeyBytes, env: env))
        run(SeedActions.cardOwnerKey(key: [0x04] + cardKeyBytes.dropFirst(), env: env))
        run(SeedActions.cardOwnerKey(key: [], env: env))
        for label in CardOwner.Label.allCases {
            run(SeedActions.cardOwnerSign(sampleRequest(label), env: env))
        }
        run(SeedActions.cardOwnerSign(.init(key: cardKeyBytes, label: .setLimit, nonce: nonceBytes, value: [1, 2, 3]), env: env))
        // adopt: the saved words, declined, unknown, replaced
        run(SeedActions.adopt(same, env: env) { false })
        run(SeedActions.adopt(other, env: env) { false })
        run(SeedActions.adopt("0123456789abcdef0123456789abcdef", env: env) { true })
        run(SeedActions.adopt(other, env: env) { true })
        run(SeedActions.candidateForget(other, env: env))
        // wipe, failing and working
        vault.deleteSucceeds = false
        run(SeedActions.wipe(env))
        vault.deleteSucceeds = true
        run(SeedActions.wipe(env))
        // with no seed at all
        vault.words = nil
        vault.windowOpen = false
        run(SeedActions.migrate(saved, env: env) { true })
        run(SeedActions.status(env))
        run(SeedActions.counterReserve(range(v00, 0, 1), env: env))
        run(SeedActions.cardOwnerKey(key: cardKeyBytes, env: env))
        run(SeedActions.cardOwnerSign(sampleRequest(.load), env: env))
        _ = counters
        XCTAssertGreaterThanOrEqual(replies.count, 35)
        XCTAssertTrue(replies.contains { $0.text?.contains("\"secrets\":[\"") == true }, "secrets were answered, and checked")
        // the fixed messages of SeedVault and its read rules, too
        let messages = [
            SeedVault.writeStep(current: .failed("x"), words: saved, replace: true),
            SeedVault.writeStep(current: .found(made), words: saved, replace: false),
        ].compactMap { step -> String? in if case .refuse(let why) = step { return why }; return nil }
            + [SeedVault.hiddenBehindPasscode, SeedVault.describe(errSecUserCanceled), SeedVault.describe(-1)]
        replies += messages.map { SeedReply.refuse($0) }
    }

    // MARK: H1: a second id of one derivation path

    func testAnAliasReachesTheRealKeysetsCounterAndBurnsIt() throws {
        let aliases = CounterRulesTests.aliases
        run(SeedActions.counterReserve(range(aliases[0], 0, 40), env: env))
        for alias in aliases.dropFirst() {
            XCTAssertEqual(run(SeedActions.counterReserveAt(range(alias, 0, 10), env: env)).error, "range already issued", alias)
            XCTAssertEqual(run(SeedActions.counterReserveAt(range(alias, 39, 1), env: env)).error, "range already issued", alias)
        }
        let at = run(SeedActions.counterReserveAt(range(aliases[3], 40, 10), env: env))
        XCTAssertEqual(parsed(at)["start"] as? Int, 40)
        XCTAssertEqual(try env.counters.next(aliases[0]), 50, "reserving through an alias burnt the real keyset's counters")
        let next = run(SeedActions.counterReserve(range(aliases[0], 0, 1), env: env))
        XCTAssertEqual(parsed(next)["start"] as? Int, 50, "never the alias's range again")
        XCTAssertEqual(parsed(run(SeedActions.counterSnapshot(env)))["counters"] as? [String: Int], [aliases[0]: 51],
                       "one entry, under the first id")
    }

    func testAnAliasGetsTheRealKeysetsRestoreWindowNotItsOwn() {
        let aliases = CounterRulesTests.aliases
        run(SeedActions.counterReserve(range(aliases[0], 0, 10), env: env))
        // the window is the real keyset's: 10 + 1000
        XCTAssertNil(run(SeedActions.restoreSecrets(.init(range: range(aliases[1], 910, 100), candidate: nil), env: env)).error)
        XCTAssertEqual(run(SeedActions.restoreSecrets(.init(range: range(aliases[2], 911, 100), candidate: nil), env: env)).error,
                       "outside the restore window")
        // advancing an alias moves the one counter, capped as the real one
        XCTAssertEqual(run(SeedActions.counterAdvance(.init(keysetId: aliases[3], next: 5_000), env: env)).error, "too far ahead")
        XCTAssertEqual(try env.counters.next(aliases[0]), 10)
    }

    // MARK: M1: capped moves

    func testCounterAdvanceIsCappedAtAHundredOrWhatARestoreServed() throws {
        run(SeedActions.counterReserve(range(v00, 0, 40), env: env))
        XCTAssertEqual(run(SeedActions.counterAdvance(.init(keysetId: v00, next: 10_040), env: env)).error, "too far ahead")
        XCTAssertEqual(parsed(run(SeedActions.counterAdvance(.init(keysetId: v00, next: 140), env: env)))["next"] as? Int, 140)
        XCTAssertEqual(parsed(run(SeedActions.counterAdvance(.init(keysetId: v00, next: 3), env: env)))["next"] as? Int, 140,
                       "never lower")
        // a restore of the saved seed served to 440: adopting what it found may move there
        XCTAssertNil(run(SeedActions.restoreSecrets(.init(range: range(v00, 340, 100), candidate: nil), env: env)).error)
        XCTAssertEqual(parsed(run(SeedActions.counterAdvance(.init(keysetId: v00, next: 440), env: env)))["next"] as? Int, 440)
        XCTAssertEqual(run(SeedActions.counterAdvance(.init(keysetId: v00, next: 10_000), env: env)).error, "too far ahead")
        // typed words' scans do not (B3-H8): only the saved seed's restore moves what counterAdvance may reach
        let id = try env.candidates.add(saved)
        for start in stride(from: UInt64(0), to: 2_000, by: 400) {
            XCTAssertNil(run(SeedActions.restoreSecrets(.init(range: range(v01, start, 400), candidate: id), env: env)).error)
        }
        XCTAssertEqual(run(SeedActions.counterAdvance(.init(keysetId: v01, next: 2_000), env: env)).error, "too far ahead")
        XCTAssertNil(run(SeedActions.counterAdvance(.init(keysetId: v01, next: 100), env: env)).error)
    }

    func testCounterReserveAtStartsAtMostAHundredAheadBeforeAnyPrompt() throws {
        run(SeedActions.counterReserve(range(v01, 0, 12), env: env))
        vault.failRead = true   // a Face ID prompt would be this read
        XCTAssertEqual(run(SeedActions.counterReserveAt(range(v01, 113, 5), env: env)).error, "too far ahead")
        XCTAssertEqual(run(SeedActions.counterReserveAt(range(v01, 11, 5), env: env)).error, "range already issued")
        vault.failRead = false
        XCTAssertNil(run(SeedActions.counterReserveAt(range(v01, 112, 5), env: env)).error)
        XCTAssertEqual(try env.counters.next(v01), 117)
    }

    func testCountersImportAnswersOnce() throws {
        let first = run(SeedActions.countersImport([v00: 30, v01: 9_007_199_254_740_991], env: env))
        XCTAssertEqual(parsed(first)["counters"] as? [String: Int], [v00: 30, v01: 9_007_199_254_740_991])
        XCTAssertEqual(run(SeedActions.countersImport([v00: 31], env: env)).error, "counters were already imported")
        XCTAssertEqual(run(SeedActions.countersImport([:], env: env)).error, "counters were already imported")
        XCTAssertEqual(try env.counters.next(v00), 30)
        XCTAssertTrue(env.defaults.bool(forKey: "foxy.counters.imported"))
    }

    func testAnImportThatFailsCanBeSentAgain() throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("garbage".utf8).write(to: folder.appendingPathComponent(CounterStore.fileName))
        XCTAssertEqual(run(SeedActions.countersImport([v00: 3], env: env)).error, "the counters could not be read")
        XCTAssertFalse(env.defaults.bool(forKey: CounterStore.importedKey))
    }

    func testImportedValuesAreCappedPerVersion() {
        let reply = run(SeedActions.countersImport([v00: 9_007_199_254_740_991], env: env))
        XCTAssertEqual(parsed(reply)["counters"] as? [String: Int], [v00: 1 << 31])
        XCTAssertEqual(run(SeedActions.counterReserve(range(v00, 0, 1), env: env)).error, "outside the keyset's counters")
    }

    // MARK: M2 and M6: typed words raise the counters, and stay

    func testAdoptedCountersStop1000ShortOfWhatWasServed() {
        // a scan ends with ten empty batches of 100: the served end less 1000 is
        // the end of its last batch with a signature, inside every restore's reach
        XCTAssertEqual(RestoreWindow.adoptedCounters([v00: 1403, v01: 250, "00b4cd27d8861a44": 300]),
                       [v00: 403, v01: 0, "00b4cd27d8861a44": 0])
    }

    func testAdoptingTheSavedWordsRaisesCounters1000ShortOfWhereTheyWereServed() throws {
        let aliases = CounterRulesTests.aliases
        run(SeedActions.counterReserve(range(aliases[1], 0, 40), env: env))
        let id = try env.candidates.add(saved)
        for start in stride(from: UInt64(0), to: 20_000, by: 1_000) {
            XCTAssertNil(run(SeedActions.restoreSecrets(.init(range: range(aliases[0], start, 1_000), candidate: id), env: env)).error)
        }
        XCTAssertNil(run(SeedActions.restoreSecrets(.init(range: range(v01, 0, 250), candidate: id), env: env)).error)
        let reply = run(SeedActions.adopt(id, env: env) { XCTFail("the saved words need no yes"); return true })
        XCTAssertEqual(reply.text, #"{"adopted":false,"same":true}"#)
        XCTAssertEqual(try env.counters.next(aliases[1]), 19_000, "at most 1000 handed-out secrets ahead of the counter")
        XCTAssertEqual(try env.counters.next(v01), 0, "a scan that found nothing raises nothing")
        XCTAssertTrue(vault.writes.isEmpty)
        XCTAssertTrue(env.candidates.contains(id))
        // never lowered
        run(SeedActions.counterAdvance(.init(keysetId: v01, next: 90), env: env))
        XCTAssertEqual(run(SeedActions.adopt(id, env: env) { true }).text, #"{"adopted":false,"same":true}"#)
        XCTAssertEqual(try env.counters.next(v01), 90)
    }

    // Review R6 (2026-11-19): a walk served to 20,000 by a mint answering made-up signatures raised the counter to 19,000.
    // With the page's proved counters, only those are raised to, and each no further than its slot was served.
    func testAdoptedCountersFromThePageAreHeldToWhatWasServed() {
        let aliases = CounterRulesTests.aliases
        XCTAssertEqual(RestoreWindow.adoptedCounters([aliases[0]: 20_000, v01: 250], proved: [aliases[1]: 37]),
                       [aliases[1].lowercased(): 37], "a slot served to 20,000 is raised to what was proved, by its other id too")
        XCTAssertEqual(RestoreWindow.adoptedCounters([v01: 250], proved: [v01: 900]), [v01: 250], "never past what was served")
        XCTAssertEqual(RestoreWindow.adoptedCounters([v01: 250], proved: [v00: 40]), [:], "nothing for a keyset never served")
        XCTAssertEqual(RestoreWindow.adoptedCounters([v01: 250], proved: [:]), [:], "and none where nothing was proved")
    }

    // Review N8: more ids than the counter file holds keysets are merged by slot and capped, never refused.
    func testThePagesCountersAreMergedBySlotAndCapped() {
        let aliases = CounterRulesTests.aliases
        XCTAssertEqual(RestoreWindow.countersBySlot([aliases[0]: 5, aliases[1]: 9, v01: 3], most: 256),
                       [aliases[1].lowercased(): 9, v01: 3], "one per slot, the highest")
        var many: [String: UInt64] = [:]
        for i in 0..<300 { many["01" + String(format: "%064x", i)] = UInt64(i + 1) }
        let capped = RestoreWindow.countersBySlot(many, most: 256)
        XCTAssertEqual(capped.count, 256)
        XCTAssertEqual(capped.values.min(), 45, "the 256 highest are kept")
    }

    // Review W2: the saved seed may be restored as far as typed words were read when they were adopted, without the
    // counter moving there; a new seed drops it.
    func testTheSavedSeedIsRestoredAsFarAsAdoptedWordsWereRead() throws {
        let aliases = CounterRulesTests.aliases
        let id = try env.candidates.add(saved)
        for start in stride(from: UInt64(0), to: 20_000, by: 1_000) {
            XCTAssertNil(run(SeedActions.restoreSecrets(.init(range: range(aliases[0], start, 1_000), candidate: id), env: env)).error)
        }
        XCTAssertEqual(run(SeedActions.adopt(id, counters: [aliases[0]: 900], reach: [aliases[0]: 20_000], env: env) { true }).text,
                       #"{"adopted":false,"same":true}"#)
        XCTAssertEqual(try env.counters.next(aliases[0]), 900, "the counter is the page's, not the walk's end")
        XCTAssertNil(run(SeedActions.restoreSecrets(.init(range: range(aliases[1], 20_000, 100), candidate: nil), env: env)).error,
                     "the saved seed reads past the counter, as far as the words were read and 1000 more")
        XCTAssertEqual(run(SeedActions.restoreSecrets(.init(range: range(aliases[1], 21_000, 100), candidate: nil), env: env)).error,
                       "outside the restore window")
        XCTAssertNotNil(parsed(run(SeedActions.counterSnapshot(env)))["reach"] as? [String: Any])
        try env.counters.moveAside()
        XCTAssertEqual(env.counters.reach(aliases[0]), 0, "a seed change drops it")
    }

    // Review X1 (Q12): a walk served far by a mint's made-up answers, with nothing proved, raises no reach.
    func testServedWithNothingProvedRaisesNoReach() throws {
        let aliases = CounterRulesTests.aliases
        let id = try env.candidates.add(saved)
        for start in stride(from: UInt64(0), to: 20_000, by: 1_000) {
            XCTAssertNil(run(SeedActions.restoreSecrets(.init(range: range(aliases[0], start, 1_000), candidate: id), env: env)).error)
        }
        XCTAssertEqual(run(SeedActions.adopt(id, counters: [aliases[0]: 900], env: env) { true }).text, #"{"adopted":false,"same":true}"#)
        XCTAssertEqual(env.counters.reach(aliases[0]), 0)
        XCTAssertEqual(run(SeedActions.restoreSecrets(.init(range: range(aliases[1], 15_000, 100), candidate: nil), env: env)).error,
                       "outside the restore window")
    }

    // Review X2: a reach file that cannot be deleted at a seed change is emptied, never read for the new seed.
    func testAReachFileThatCannotBeDeletedIsEmptied() throws {
        let aliases = CounterRulesTests.aliases
        env.counters.raiseReach([aliases[0]: 5_000])
        XCTAssertEqual(env.counters.reach(aliases[0]), 5_000)
        env.counters.removeFile = { _ in throw CocoaError(.fileWriteNoPermission) }
        try env.counters.moveAside()
        let again = CounterStore(directory: env.counters.directory)
        XCTAssertEqual(again.reach(aliases[0]), 0, "the next launch reads no reach from the old seed")
    }

    // Review 2026-11-20 Y3 (Android 416d710): a reach that can be neither deleted nor emptied fails the set-aside
    // before anything moves, and discard() with it, so an adoption that cannot drop it is refused, as one whose
    // counters could not go is. Before, the old seed's reach stayed and widened the new seed's restore window.
    func testAReachThatCanBeNeitherDeletedNorEmptiedFailsTheSetAsideAndTheDiscard() throws {
        let aliases = CounterRulesTests.aliases
        run(SeedActions.counterReserve(range(v00, 0, 7), env: env))
        env.counters.raiseReach([aliases[0]: 5_000])
        env.counters.removeFile = { _ in throw CocoaError(.fileWriteNoPermission) }
        env.counters.emptyReach = { throw CocoaError(.fileWriteNoPermission) }
        XCTAssertThrowsError(try env.counters.moveAside()) { XCTAssertEqual($0 as? CounterStore.Failure, .unwritable) }
        XCTAssertTrue(FileManager.default.fileExists(atPath: env.counters.fileURL.path), "nothing moved")
        XCTAssertFalse(env.counters.discard(), "the reach did not go")
        XCTAssertEqual(CounterStore(directory: env.counters.directory).reach(aliases[0]), 5_000, "it is still there")
    }

    // Review 2026-11-20 F: the reach is moved out of the way after the yes and before the write. One that cannot
    // move refuses the adoption with nothing changed; before, the refusal came after the seed was already replaced.
    func testAnAdoptionWhoseOldReachCannotMoveIsRefusedWithNothingChanged() throws {
        let aliases = CounterRulesTests.aliases
        run(SeedActions.counterReserve(range(v00, 0, 7), env: env))
        env.counters.raiseReach([aliases[0]: 5_000])
        let id = try env.candidates.add(typedOther)
        XCTAssertNil(run(SeedActions.restoreSecrets(.init(range: range(v01, 0, 1_420), candidate: id), env: env)).error)
        let reach = env.counters.reachURL
        env.counters.removeFile = { _ in throw CocoaError(.fileWriteNoPermission) }
        env.counters.emptyReach = { throw CocoaError(.fileWriteNoPermission) }
        env.counters.moveFile = { from, to in
            if from == reach { throw CocoaError(.fileWriteNoPermission) }
            try FileManager.default.moveItem(at: from, to: to)
        }
        XCTAssertEqual(run(SeedActions.adopt(id, env: env) { true }).error, "the counters could not be saved")
        XCTAssertEqual(vault.words, saved, "the seed was not replaced")
        XCTAssertEqual(vault.writes, [], "nothing was written")
        let fresh = CounterStore(directory: env.counters.directory)
        XCTAssertEqual(try fresh.next(v00), 7, "the old seed keeps its counters")
        XCTAssertEqual(fresh.reach(aliases[0]), 5_000, "and its reach")
        XCTAssertEqual(try fresh.seedTag(), StoreSeedTag.tag(try NUT13.seed(mnemonic: saved)), "and the files still name it")
    }

    /// A reach that can be neither deleted nor emptied, but moves: the adoption goes through, and the new seed has
    /// none of the old seed's reach.
    func testAnAdoptionWhoseOldReachCanBeNeitherDeletedNorEmptiedGoesThroughWithoutIt() throws {
        let aliases = CounterRulesTests.aliases
        run(SeedActions.counterReserve(range(v00, 0, 7), env: env))
        env.counters.raiseReach([aliases[0]: 5_000])
        let id = try env.candidates.add(typedOther)
        XCTAssertNil(run(SeedActions.restoreSecrets(.init(range: range(v01, 0, 1_420), candidate: id), env: env)).error)
        let reach = env.counters.reachURL
        env.counters.removeFile = { url in
            if url == reach { throw CocoaError(.fileWriteNoPermission) }
            try FileManager.default.removeItem(at: url)
        }
        env.counters.emptyReach = { throw CocoaError(.fileWriteNoPermission) }
        XCTAssertEqual(run(SeedActions.adopt(id, env: env) { true }).text, #"{"adopted":true}"#)
        XCTAssertEqual(vault.words, typedOther)
        let fresh = CounterStore(directory: env.counters.directory)
        XCTAssertEqual(fresh.reach(aliases[0]), 0, "the old seed's reach never reached the new seed")
        XCTAssertEqual(try fresh.next(v00), 0, "and its counters start from zero")
        XCTAssertEqual(try fresh.seedTag(), StoreSeedTag.tag(try NUT13.seed(mnemonic: typedOther)))
        let left = try FileManager.default.contentsOfDirectory(atPath: env.counters.directory.path)
        XCTAssertFalse(left.contains { $0.hasPrefix("foxy-reach") }, "the parked reach went with the old seed: \(left)")
    }

    /// A replace declined, or a write refused after the yes: the reach moved out of the way is back.
    func testAReplaceThatDoesNotHappenPutsTheReachBack() throws {
        let aliases = CounterRulesTests.aliases
        run(SeedActions.counterReserve(range(v00, 0, 7), env: env))
        env.counters.raiseReach([aliases[0]: 5_000])
        let id = try env.candidates.add(typedOther)
        XCTAssertNil(run(SeedActions.restoreSecrets(.init(range: range(v01, 0, 1_420), candidate: id), env: env)).error)
        XCTAssertEqual(run(SeedActions.adopt(id, env: env) { false }).error, "Nothing was changed.")
        XCTAssertEqual(CounterStore(directory: env.counters.directory).reach(aliases[0]), 5_000, "declined")
        vault.writeProblem = "the keychain refused the write"
        XCTAssertEqual(run(SeedActions.adopt(id, env: env) { true }).error, "the keychain refused the write")
        XCTAssertEqual(vault.words, saved)
        let fresh = CounterStore(directory: env.counters.directory)
        XCTAssertEqual(fresh.reach(aliases[0]), 5_000, "refused after the yes")
        XCTAssertEqual(try fresh.next(v00), 7)
    }

    // MARK: Counter actions that derive nothing (review 2026-11-20 F1)

    /// The saved seed's files left named for another seed (a seed change cut off after its write): what a reserve
    /// would set aside next. Here the old seed counted 5,000 and five lock keys.
    private func filesOfTheSeedBefore() throws {
        run(SeedActions.counterReserve(range(v00, 0, 1), env: env))
        _ = try env.counters.raise([v00: 5_000])
        run(SeedActions.p2pkReserve(count: 5, env: env))
        vault.words = typedOther
        let c = env.counters
        env.counters = CounterStore(directory: c.directory)               // a new process
    }

    func testASnapshotAndAPeekAnswerForTheSavedSeedNotTheOneBefore() throws {
        try filesOfTheSeedBefore()
        XCTAssertEqual(parsed(run(SeedActions.counterSnapshot(env)))["counters"] as? [String: Int], [:])
        XCTAssertEqual(parsed(run(SeedActions.counterReserve(range(v00, 0, 0), env: env)))["start"] as? Int, 0)
        XCTAssertEqual(parsed(run(SeedActions.p2pkReserve(count: 0, env: env)))["start"] as? Int, 0)
        XCTAssertEqual(try env.counters.seedTag(), StoreSeedTag.tag(try NUT13.seed(mnemonic: typedOther)))
    }

    func testAnAdvanceIsNotLostToTheSetAsideThatFollowsIt() throws {
        try filesOfTheSeedBefore()
        XCTAssertEqual(parsed(run(SeedActions.counterAdvance(.init(keysetId: v00, next: 50), env: env)))["next"] as? Int, 50)
        XCTAssertEqual(parsed(run(SeedActions.counterReserve(range(v00, 0, 1), env: env)))["start"] as? Int, 50,
                       "the next reserve starts where the advance put it, not at 0")
    }

    func testAnImportIsNotLostToTheSetAsideThatFollowsIt() throws {
        try filesOfTheSeedBefore()
        XCTAssertNil(run(SeedActions.countersImport([v00: 70], env: env)).error)
        XCTAssertEqual(parsed(run(SeedActions.counterReserve(range(v00, 0, 1), env: env)))["start"] as? Int, 70)
    }

    /// With the seed's tag known without a prompt (StoreSeedTag.current), settling reads no seed; without it, the
    /// seed is read as a reserve reads it.
    func testSettlingReadsTheSeedOnlyWhenItsTagIsNotKnown() throws {
        try filesOfTheSeedBefore()
        env.currentTag = { [typedOther] in StoreSeedTag.tag(try! NUT13.seed(mnemonic: typedOther)) }
        let before = vault.reads
        XCTAssertEqual(parsed(run(SeedActions.counterSnapshot(env)))["counters"] as? [String: Int], [:])
        run(SeedActions.counterAdvance(.init(keysetId: v00, next: 20), env: env))
        XCTAssertEqual(vault.reads, before, "the seed was not asked for")
        env.currentTag = { nil }
        run(SeedActions.counterSnapshot(env))
        XCTAssertEqual(vault.reads, before + 1)
        // and with no seed at all, nothing is answered for one
        vault.words = nil
        XCTAssertEqual(run(SeedActions.counterSnapshot(env)).error, "no seed")
    }

    func testAdoptingWithThePagesCountersRaisesOnlyThose() throws {
        let aliases = CounterRulesTests.aliases
        let id = try env.candidates.add(saved)
        for start in stride(from: UInt64(0), to: 20_000, by: 1_000) {
            XCTAssertNil(run(SeedActions.restoreSecrets(.init(range: range(aliases[0], start, 1_000), candidate: id), env: env)).error)
        }
        let reply = run(SeedActions.adopt(id, counters: [aliases[0]: 37], env: env) { XCTFail("the saved words need no yes"); return true })
        XCTAssertEqual(reply.text, #"{"adopted":false,"same":true}"#)
        XCTAssertEqual(try env.counters.next(aliases[0]), 37, "not 19,000")
    }

    func testReplacingTheSeedSetsCountersAsideThenRaisesThemAndKeepsTheCandidate() throws {
        run(SeedActions.counterReserve(range(v00, 0, 7_000), env: env))
        let id = try env.candidates.add(typedOther)
        let spare = try env.candidates.add(made)
        XCTAssertNil(run(SeedActions.restoreSecrets(.init(range: range(v01, 0, 1_420), candidate: id), env: env)).error)
        let reply = run(SeedActions.adopt(id, env: env) { true })
        XCTAssertEqual(reply.text, #"{"adopted":true}"#)
        XCTAssertEqual(vault.confirms, 1)
        XCTAssertEqual(vault.words, typedOther)
        XCTAssertEqual(try env.counters.snapshot(), [v01: 420], "the old seed's counters aside, the new one's raised")
        XCTAssertTrue(env.candidates.contains(id), "a scan still running with the words can finish")
        XCTAssertFalse(env.candidates.contains(spare), "every other candidate went with the write")
        XCTAssertNil(run(SeedActions.restoreSecrets(.init(range: range(v01, 420, 100), candidate: id), env: env)).error)
        XCTAssertTrue(vault.windowClosedBy.contains("typed words were adopted"))
        // a later seed change drops it too
        vault.deleteSucceeds = true
        XCTAssertNil(run(SeedActions.wipe(env)).error)
        XCTAssertFalse(env.candidates.contains(id))
    }

    // MARK: M8: the yes, and the passcode after it

    func testADeclinedReplaceChangesNothing() throws {
        run(SeedActions.counterReserve(range(v00, 0, 5), env: env))
        let id = try env.candidates.add(typedOther)
        XCTAssertEqual(run(SeedActions.adopt(id, env: env) { false }).error, "Nothing was changed.")
        XCTAssertEqual(vault.words, saved)
        XCTAssertEqual(try env.counters.snapshot(), [v00: 5])
        XCTAssertTrue(env.candidates.contains(id))
        XCTAssertEqual(run(SeedActions.adopt("feed", env: env) { true }).error, "unknown candidate")
        vault.failRead = true
        XCTAssertEqual(run(SeedActions.adopt(id, env: env) { true }).error, "the seed could not be read")
    }

    // MARK: M4: seedMigrate once its window has closed

    func testMigrateStillComparesWithTheWindowClosedAndNeverWrites() {
        vault.windowOpen = false
        XCTAssertEqual(run(SeedActions.migrate(saved, env: env) { true }).text, #"{"migrated":false,"same":true}"#)
        XCTAssertEqual(run(SeedActions.migrate(typedOther, env: env) { true }).text, #"{"different":true,"migrated":false}"#)
        vault.words = nil
        XCTAssertEqual(run(SeedActions.migrate(saved, env: env) { true }).error, "no migration here")
        XCTAssertTrue(vault.writes.isEmpty)
        XCTAssertNil(vault.words)
        vault.failRead = true
        XCTAssertEqual(run(SeedActions.migrate(saved, env: env) { true }).error, "the seed could not be read")
    }

    func testMigrateWritesOnlyWithTheWindowOpenAndClosesItOnAnAnswer() {
        vault.words = nil
        vault.failRead = true
        XCTAssertEqual(run(SeedActions.migrate(saved, env: env) { true }).error, "the seed could not be read")
        XCTAssertTrue(vault.windowOpen, "an error leaves it open for the words to come again")
        vault.failRead = false
        XCTAssertEqual(run(SeedActions.migrate(saved, env: env) { true }).text, #"{"migrated":true}"#)
        XCTAssertEqual(vault.writes, [saved])
        XCTAssertEqual(vault.windowClosedBy, ["seedMigrate answered"])
    }

    /// Outside audit 2026-12-11, M8: a migration that writes the words tells seedChanged with their seed, as seedCreate and
    /// seedAdopt do, so the store's seed tag is the new seed's at once; a compare, a refusal or a no tells nothing.
    func testMigrateThatWritesTellsSeedChanged() throws {
        var told: [NUT13.Seed?] = []
        SeedEnvironment.seedChanged = { s in told.append(s) }
        defer { SeedEnvironment.seedChanged = nil }
        // a saved seed: compared, nothing told
        XCTAssertEqual(run(SeedActions.migrate(saved, env: env) { true }).text, #"{"migrated":false,"same":true}"#)
        XCTAssertTrue(told.isEmpty)
        // no seed, the window open, the person says no: nothing written, nothing told
        vault.words = nil
        vault.windowOpen = true
        XCTAssertEqual(run(SeedActions.migrate(saved, env: env) { false }).error, "Nothing was changed.")
        XCTAssertTrue(told.isEmpty)
        // a write refused: nothing told
        vault.writeProblem = "The keychain did not answer (status -25308), so nothing was written."
        XCTAssertNotNil(run(SeedActions.migrate(saved, env: env) { true }).error)
        XCTAssertTrue(told.isEmpty)
        vault.writeProblem = nil
        // written: told once, with the words' seed
        XCTAssertEqual(run(SeedActions.migrate(saved, env: env) { true }).text, #"{"migrated":true}"#)
        XCTAssertEqual(told.count, 1)
        let want = try NUT13.seed(mnemonic: saved)
        XCTAssertEqual(told.first??.sameBytes(as: want), true, "told with the words' own seed")
    }

    /// Words are written only after the alert and Face ID or the passcode,
    /// and asking is for a write alone: a compare asks nothing.
    func testMigrateAsksBeforeItWritesAndOnlyThen() {
        var asked = 0
        // a saved seed: compared, nobody asked
        XCTAssertEqual(run(SeedActions.migrate(saved, env: env) { asked += 1; return true }).text, #"{"migrated":false,"same":true}"#)
        XCTAssertEqual(asked, 0)
        // no seed, the window open (the compare above closed it): asked, and a no writes nothing and leaves it open
        vault.words = nil
        vault.windowOpen = true
        XCTAssertEqual(run(SeedActions.migrate(saved, env: env) { asked += 1; return false }).error, "Nothing was changed.")
        XCTAssertEqual(asked, 1)
        XCTAssertTrue(vault.writes.isEmpty)
        XCTAssertNil(vault.words)
        XCTAssertTrue(vault.windowOpen, "a no leaves the old install's words to be moved at the next launch")
        // and the one-time move still works once the person says yes
        XCTAssertEqual(run(SeedActions.migrate(saved, env: env) { asked += 1; return true }).text, #"{"migrated":true}"#)
        XCTAssertEqual(asked, 2)
        XCTAssertEqual(vault.writes, [saved])
        XCTAssertFalse(vault.windowOpen)
        // the window closed, with no seed: nobody is asked
        vault.words = nil
        XCTAssertEqual(run(SeedActions.migrate(saved, env: env) { asked += 1; return true }).error, "no migration here")
        XCTAssertEqual(asked, 2)
    }

    /// The old seed's counters cannot be set aside after the replace: deleted,
    /// counter file and lock-key index both, so the new seed counts from where
    /// its own words were found and a restore from them reaches its ecash.
    func testAReplaceWhoseCountersCannotBeSetAsideDeletesThem() throws {
        run(SeedActions.counterReserve(range(v00, 0, 7_000), env: env))
        run(SeedActions.p2pkReserve(count: 8, env: env))
        XCTAssertTrue(FileManager.default.fileExists(atPath: env.counters.fileURL.path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: env.counters.p2pkURL.path))
        let id = try env.candidates.add(typedOther)
        XCTAssertNil(run(SeedActions.restoreSecrets(.init(range: range(v01, 0, 1_420), candidate: id), env: env)).error)
        env.setCountersAside = { _ in throw CounterStore.Failure.unwritable }
        let reply = run(SeedActions.adopt(id, env: env) { true })
        XCTAssertEqual(reply.text, #"{"adopted":true}"#)
        XCTAssertEqual(vault.words, typedOther)
        XCTAssertEqual(try env.counters.snapshot(), [v01: 420], "the old seed's 7,000 counted on under the new seed")
        XCTAssertEqual(try env.counters.p2pkNext(), 0, "the old lock-key index counted on under the new seed")
        let left = try FileManager.default.contentsOfDirectory(atPath: folder.path)
        XCTAssertFalse(left.contains { $0.hasPrefix("foxy-p2pk") }, "\(left)")
        XCTAssertFalse(left.contains { $0.contains("replaced") }, "nothing was set aside: \(left)")
    }

    // MARK: H14 (outside review of Build 31): the card viewing keys go with the seed

    /// DELETE ALL DATA and an adoption of other words let every card's viewing key go (`foxy.card.view.v1.*`): the next
    /// wallet reads no notes about the old one's cards. A card's secret c stays (the keeper, 2026-11-23); the same words
    /// adopted again, or an adoption declined, keep them. On a keychain of the test's own (SeedStore.calls).
    func testH14WipeAndAdoptLetTheCardViewingKeysGo() throws {
        final class Keychain {
            var items: [String: Data] = [:]
            func calls() -> SeedStore.Calls {
                func account(_ q: CFDictionary) -> String { ((q as NSDictionary)[kSecAttrAccount as String] as? String) ?? "" }
                return SeedStore.Calls(
                    update: { _, _ in errSecItemNotFound },
                    add: { _ in errSecIO },
                    delete: { q in self.items.removeValue(forKey: account(q)) == nil ? errSecItemNotFound : errSecSuccess },
                    copy: { q, out in
                        let d = q as NSDictionary
                        guard (d[kSecMatchLimit as String] as? String) == (kSecMatchLimitAll as String) else { return errSecItemNotFound }
                        if self.items.isEmpty { return errSecItemNotFound }
                        out?.pointee = self.items.keys.sorted().map { [kSecAttrAccount as String: $0] } as CFArray
                        return errSecSuccess
                    })
            }
        }
        let was = SeedStore.calls
        let keychain = Keychain()
        SeedStore.calls = keychain.calls()
        defer { SeedStore.calls = was }
        env.forgetCardViews = { SeedEnvironment.forgetCardViewsInKeychain() }
        let view = CardViewKeys.account(cardKey), secret = CardSecrets.prefix + cardKey
        func fill() { keychain.items[view] = Data("v".utf8); keychain.items[secret] = Data("c".utf8) }

        fill()
        XCTAssertEqual(run(SeedActions.wipe(env)).text, #"{"created":true,"wiped":true}"#)
        XCTAssertNil(keychain.items[view], "DELETE ALL DATA lets the card's viewing key go")
        XCTAssertNotNil(keychain.items[secret], "and keeps its secret c")

        fill()
        let same = try env.candidates.add(made)
        XCTAssertEqual(run(SeedActions.adopt(same, env: env) { true }).text, #"{"adopted":false,"same":true}"#)
        XCTAssertNotNil(keychain.items[view], "the same words adopted again keep it")
        let other = try env.candidates.add(typedOther)
        XCTAssertEqual(run(SeedActions.adopt(other, env: env) { false }).error, "Nothing was changed.")
        XCTAssertNotNil(keychain.items[view], "an adoption declined keeps it")
        XCTAssertEqual(run(SeedActions.adopt(other, env: env) { true }).text, #"{"adopted":true}"#)
        XCTAssertNil(keychain.items[view], "other words adopted let it go")
        XCTAssertNotNil(keychain.items[secret], "and keep the card's secret c")
    }

    /// Outside review of Build 32, L9: the two ways the old wallet's card viewing keys outlived it. An adoption the keychain
    /// would not answer for (SeedVault.unknownOutcome: the new seed is likely written) let none go, and neither did the next
    /// launch's seedCreate after a wipe cut off between its delete and its forgetCardViews. Each lets them go now; a
    /// seedCreate refused because a seed is saved does not.
    func testCardViewsGoOnAnUnknownAdoptionAndAtACreateWithNoSeed() throws {
        var forgot = 0
        env.forgetCardViews = { forgot += 1 }
        let other = try env.candidates.add(typedOther)
        vault.writeProblem = SeedVault.unknownOutcome + "status -25308"
        XCTAssertNotNil(run(SeedActions.adopt(other, env: env) { true }).error)
        XCTAssertEqual(forgot, 1, "an adoption the keychain would not answer for lets the old card viewing keys go")
        vault.writeProblem = nil

        forgot = 0
        XCTAssertEqual(run(SeedActions.create(env)).error, "a seed already exists")
        XCTAssertEqual(forgot, 0, "a seed saved: its card viewing keys stay")

        // a wipe killed after its delete: the next launch finds no seed and makes one
        vault.words = nil
        XCTAssertEqual(run(SeedActions.create(env)).text, #"{"created":true}"#)
        XCTAssertEqual(forgot, 1, "no seed: no wallet owns the card viewing keys left behind")
    }

    // MARK: L5: a wipe that could not delete

    func testAWipeThatLeavesTheSeedMovesNothing() throws {
        run(SeedActions.counterReserve(range(v00, 0, 9), env: env))
        _ = try env.candidates.add(typedOther)
        vault.deleteSucceeds = false
        XCTAssertEqual(run(SeedActions.wipe(env)).error, "the seed could not be deleted")
        XCTAssertEqual(try env.counters.snapshot(), [v00: 9], "counters not set aside")
        XCTAssertEqual(vault.words, saved)
        vault.deleteSucceeds = true
        XCTAssertEqual(run(SeedActions.wipe(env)).text, #"{"created":true,"wiped":true}"#)
        XCTAssertEqual(vault.words, made)
        XCTAssertEqual(try env.counters.snapshot(), [:])
        XCTAssertEqual(env.candidates.count, 0)
    }

    func testCreateNeverWritesOverASavedSeed() {
        XCTAssertEqual(run(SeedActions.create(env)).error, "a seed already exists")
        vault.words = nil
        XCTAssertEqual(run(SeedActions.create(env)).text, #"{"created":true}"#)
        XCTAssertEqual(vault.words, made)
        XCTAssertTrue(vault.windowClosedBy.contains("a seed was made on the phone"))
    }

    func testStatusClosesTheWindowOnlyWhenASeedIsFound() {
        vault.words = nil
        XCTAssertEqual(run(SeedActions.status(env)).text, #"{"exists":false}"#)
        XCTAssertTrue(vault.windowOpen)
        vault.words = saved
        XCTAssertEqual(run(SeedActions.status(env)).text, #"{"exists":true}"#)
        // on a phone with no passcode, and only there, the answer says so
        env.passcodeSet = { false }
        XCTAssertTrue(run(SeedActions.status(env)).text?.contains(#""passcode":false"#) == true)
        XCTAssertTrue(run(SeedActions.status(env)).text?.contains(#""exists":true"#) == true)
        XCTAssertFalse(vault.windowOpen)
    }

    // MARK: The keys a payment request locks ecash to

    private func pubkeys(_ reply: SeedReply) -> [String] {
        (parsed(reply)["pubkeys"] as? [String]) ?? []
    }

    /// The index moves, the public keys come back, and the private halves do not.
    func testReservingLockKeysMovesTheIndexAndAnswersPublicKeysOnly() throws {
        XCTAssertEqual(run(SeedActions.p2pkReserve(count: 0, env: env)).text,
                       #"{"start":0,"next":0,"pubkeys":[]}"#)
        XCTAssertEqual(try env.counters.p2pkNext(), 0, "a peek moves nothing")

        let first = run(SeedActions.p2pkReserve(count: 8, env: env))
        XCTAssertEqual(parsed(first)["start"] as? Int, 0)
        XCTAssertEqual(parsed(first)["next"] as? Int, 8)
        XCTAssertEqual(pubkeys(first).count, 8)
        XCTAssertEqual(try env.counters.p2pkNext(), 8, "written before the keys came back")
        for key in pubkeys(first) {
            XCTAssertEqual(key.count, 66)
            XCTAssertTrue(key.hasPrefix("02") || key.hasPrefix("03"))
        }
        XCTAssertEqual(Set(pubkeys(first)).count, 8, "one key per index, never shared")
        XCTAssertNil(parsed(first)["privkeys"])
        XCTAssertFalse(first.text?.contains("priv") == true)

        // and the next reservation carries on from there
        let second = run(SeedActions.p2pkReserve(count: 2, env: env))
        XCTAssertEqual(parsed(second)["start"] as? Int, 8)
        XCTAssertEqual(parsed(second)["next"] as? Int, 10)

        // the same index, derived alone, is the same key
        let alone = try P2PK.key(seed: try NUT13.seed(mnemonic: saved), index: 3)
        XCTAssertEqual(pubkeys(first)[3], NUT13.hex(alone.publicKey))
    }

    /// A mint quote's NUT-20 key (Build 33) comes from the same index file as a lock key and from its own path: a
    /// reservation for a quote moves the one index, so no index is a lock and a quote both; its answer says "quote";
    /// and its private half, asked for by index, is the one the words derive at m/129373'/30'/0'/0'/{index}.
    func testAQuoteKeyIsReservedFromItsOwnIndexOnItsOwnPath() throws {
        let locks = run(SeedActions.p2pkReserve(count: 2, env: env))
        XCTAssertEqual(parsed(locks)["start"] as? Int, 0)
        XCTAssertNil(parsed(locks)["use"], "a lock key's answer is as it was")
        // a peek says the quote keys' next, and says it is theirs
        let peek = parsed(run(SeedActions.p2pkReserve(count: 0, env: env, use: .quote)))
        XCTAssertEqual(peek["next"] as? Int, 2, "none written yet: the lock keys' next stands for it")
        XCTAssertEqual(peek["use"] as? String, "quote")
        let quote = run(SeedActions.p2pkReserve(count: 1, env: env, use: .quote))
        XCTAssertEqual(parsed(quote)["start"] as? Int, 2)
        XCTAssertEqual(parsed(quote)["use"] as? String, "quote")
        XCTAssertEqual(try env.counters.p2pkNext(), 2, "the lock keys' index did not move (review H2)")
        XCTAssertEqual(try env.counters.p2pkQuoteNext(), 3)
        let words = try NUT13.seed(mnemonic: saved)
        XCTAssertEqual(pubkeys(quote).first, NUT13.hex(try P2PK.key(seed: words, index: 2, use: .quote).publicKey))
        XCTAssertNotEqual(pubkeys(quote).first, NUT13.hex(try P2PK.key(seed: words, index: 2).publicKey))

        let key = parsed(run(SeedActions.p2pkKey(index: 2, env: env, use: .quote)))
        XCTAssertEqual(key["use"] as? String, "quote")
        XCTAssertEqual(key["pubkey"] as? String, pubkeys(quote).first)
        XCTAssertEqual(key["privkey"] as? String, NUT13.hex(try P2PK.key(seed: words, index: 2, use: .quote).privateKey))

        // a restore's walk of the quote path moves nothing and says which path it walked
        let walk = run(SeedActions.p2pkPubkeys(.init(start: 0, count: 3), env: env, use: .quote))
        XCTAssertEqual(parsed(walk)["use"] as? String, "quote")
        XCTAssertEqual(parsed(walk)["next"] as? Int, 3, "the quote keys' next")
        XCTAssertEqual(pubkeys(walk)[2], pubkeys(quote).first)
        XCTAssertEqual(try env.counters.p2pkNext(), 2)
        XCTAssertEqual(env.counters.highestP2PKServed(), 0, "a quote walk opens no lock key")
    }

    /// A quote walk goes past the lock keys' 20,000, and its find is answered and moves the quote index past it (L5); the
    /// lock keys' window is not widened by it.
    func testAQuoteWalkPastTheLockKeysEndFindsAndConfirms() throws {
        XCTAssertFalse(P2PK.scanFits(start: 60_000, count: 3), "a lock walk stops at 20,000")
        XCTAssertTrue(P2PK.quoteScanFits(start: 60_000, count: 3))
        XCTAssertFalse(P2PK.quoteScanFits(start: P2PK.lastIndex, count: 2))
        let walk = run(SeedActions.p2pkPubkeys(.init(start: 60_000, count: 3), env: env, use: .quote))
        let words = try NUT13.seed(mnemonic: saved)
        XCTAssertEqual(pubkeys(walk)[1], NUT13.hex(try P2PK.key(seed: words, index: 60_001, use: .quote).publicKey))
        XCTAssertNotNil(run(SeedActions.p2pkKey(index: 60_001, env: env, use: .quote)).text)
        XCTAssertEqual(try env.counters.p2pkQuoteNext(), 60_002, "a restored phone's next invoice never reuses a key it found")
        XCTAssertEqual(SeedActions.p2pkKey(index: 60_001, env: env).error, "outside the lock-key window")
        XCTAssertEqual(try env.counters.p2pkNext(), 0)
    }

    /// No seed, no index: a reservation that cannot derive must not spend one.
    func testAReservationWithNoSeedMovesNothing() {
        vault.words = nil
        XCTAssertEqual(run(SeedActions.p2pkReserve(count: 4, env: env)).error, "no seed")
        XCTAssertEqual(try? env.counters.p2pkNext(), 0)
        vault.words = saved
        vault.failRead = true
        XCTAssertEqual(run(SeedActions.p2pkReserve(count: 4, env: env)).error, "the seed could not be read")
        XCTAssertEqual(try? env.counters.p2pkNext(), 0)
    }

    /// The scan a restore does: public keys for a range, nothing moved, and the
    /// range noted so the key at an index it walked can be asked for.
    func testAScanMovesNothingAndOpensWhatItWalked() throws {
        run(SeedActions.p2pkReserve(count: 1, env: env))
        XCTAssertEqual(try env.counters.p2pkNext(), 1)

        // outside the window, and nothing has walked there
        XCTAssertEqual(run(SeedActions.p2pkKey(index: 1480, env: env)).error, "outside the lock-key window")

        let walked = run(SeedActions.p2pkPubkeys(.init(start: 1300, count: 300), env: env))
        XCTAssertEqual(parsed(walked)["start"] as? Int, 1300)
        XCTAssertEqual(parsed(walked)["next"] as? Int, 1, "the index is reported and not moved")
        XCTAssertEqual(pubkeys(walked).count, 300)
        XCTAssertEqual(try env.counters.p2pkNext(), 1)

        let key = run(SeedActions.p2pkKey(index: 1480, env: env))
        XCTAssertEqual(parsed(key)["index"] as? Int, 1480)
        XCTAssertEqual(parsed(key)["pubkey"] as? String, pubkeys(walked)[180],
                       "the same key the walk found, which is how the page matches a lock")
        let privateKey = try XCTUnwrap(parsed(key)["privkey"] as? String)
        XCTAssertEqual(privateKey.count, 64)
        XCTAssertNil(parsed(key)["chain"], "the parent's chain code gives every other index")
        XCTAssertEqual(Set(parsed(key).keys), ["index", "privkey", "pubkey"])

        // no restore the person started: a find 1,479 past `next` leaves it where it is (B4-H13, the keeper 2026-12-02,
        // 6b; before, it moved to 1481), and the key is answered all the same
        XCTAssertEqual(try env.counters.p2pkNext(), 1)
        // and past both the walk and the window is still refused
        XCTAssertEqual(run(SeedActions.p2pkKey(index: 2481, env: env)).error, "outside the lock-key window")
    }

    /// STR-H5: a key a scan found on a restored phone stays answerable after a relaunch, and no new request
    /// reuses its index. Before, `next` stayed at 0 and the scan's window was memory only.
    /// During a restore the person started (B4-H13, the keeper 2026-12-02, 6b: the far jump is the restore's).
    func testAKeyAScanFoundIsStillAnsweredAfterARelaunch() throws {
        env.counters.restoreStarted()
        let walked = run(SeedActions.p2pkPubkeys(.init(start: 900, count: 300), env: env))
        XCTAssertNotNil(parsed(run(SeedActions.p2pkKey(index: 1000, env: env)))["privkey"])
        XCTAssertEqual(try env.counters.p2pkNext(), 1001, "written past the key the scan found")
        // a walk alone moves nothing
        XCTAssertEqual(parsed(walked)["next"] as? Int, 0)

        env.counters = CounterStore(directory: env.counters.directory)   // a new process: nothing served
        XCTAssertEqual(env.counters.highestP2PKServed(), 0)
        let again = run(SeedActions.p2pkKey(index: 1000, env: env))
        XCTAssertEqual(parsed(again)["pubkey"] as? String, pubkeys(walked)[100])
        // the next request starts past it
        XCTAssertEqual(parsed(run(SeedActions.p2pkReserve(count: 1, env: env)))["start"] as? Int, 1001)
        // and an index below next never moves it back
        run(SeedActions.p2pkKey(index: 5, env: env))
        XCTAssertEqual(try env.counters.p2pkNext(), 1002)
    }

    // MARK: B4-H13: the lock-key range a page could use up (the keeper's decision of 2026-12-02, 6b)

    /// The review's three calls: walk one index just below where a confirm may still move `next`, ask its key, and
    /// reserve. Before, `next` jumped to 19,936 and one reservation later every request was refused for good. Now the key
    /// is answered and `next` stays, so requests go on.
    func testThreeCallsNoLongerUseUpTheLockKeyRange() throws {
        let near = CounterStore.p2pkConfirmLast - 1
        run(SeedActions.p2pkPubkeys(.init(start: near, count: 1), env: env))
        XCTAssertNotNil(parsed(run(SeedActions.p2pkKey(index: near, env: env)))["privkey"], "the key itself is answered")
        XCTAssertEqual(try env.counters.p2pkNext(), 0, "no restore the person started: next does not jump")
        XCTAssertFalse(try env.counters.p2pkConfirm(near))
        for _ in 0..<4 {
            XCTAssertNotNil(run(SeedActions.p2pkReserve(count: 64, env: env)).text, "requests go on")
        }
        XCTAssertEqual(try env.counters.p2pkNext(), 256)
    }

    /// Outside a restore a find near `next` (at most P2PK.mostReserved past it) still moves it, taken from the reservation
    /// pace; a farther one does not, and neither does one the pace does not give.
    func testOutsideARestoreOnlyANearFindMovesTheIndexAtThePace() throws {
        var t: TimeInterval = 2_000_000_000
        env.counters = CounterStore(directory: env.counters.directory, now: { Date(timeIntervalSince1970: t) })
        run(SeedActions.p2pkPubkeys(.init(start: 0, count: 300), env: env))
        XCTAssertTrue(try env.counters.p2pkConfirm(63), "64 past next")
        XCTAssertEqual(try env.counters.p2pkNext(), 64)
        XCTAssertFalse(try env.counters.p2pkConfirm(64 + 64), "65 past next")
        XCTAssertEqual(try env.counters.p2pkNext(), 64)
        // the burst is 256: 64 taken, three reservations of 64 take the rest, and then a near find waits too
        for _ in 0..<3 { _ = try env.counters.p2pkReserve(count: 64) }
        XCTAssertEqual(try env.counters.p2pkNext(), 256)
        XCTAssertFalse(try env.counters.p2pkConfirm(260), "the pace gives nothing now")
        XCTAssertEqual(try env.counters.p2pkNext(), 256)
        t += TimeInterval(5 * P2PK.reserveRefill)
        XCTAssertTrue(try env.counters.p2pkConfirm(260))
        XCTAssertEqual(try env.counters.p2pkNext(), 261)
    }

    /// A restore the person started (typed words adopted, the same as saved or new) lets a walk's find move `next` far,
    /// for `CounterStore.restoreLasts`; a page cannot start one (only seedEnter makes a candidate); a seed change ends it.
    func testARestoreThePersonStartedMovesTheIndexFarForAWhile() throws {
        var t: TimeInterval = 2_000_000_000
        env.counters = CounterStore(directory: env.counters.directory, now: { Date(timeIntervalSince1970: t) })
        XCTAssertFalse(env.counters.restoreRunning())
        let same = try env.candidates.add(saved)
        XCTAssertEqual(run(SeedActions.adopt(same, env: env) { true }).text, #"{"adopted":false,"same":true}"#)
        XCTAssertTrue(env.counters.restoreRunning())
        run(SeedActions.p2pkPubkeys(.init(start: 1200, count: 300), env: env))
        XCTAssertNotNil(parsed(run(SeedActions.p2pkKey(index: 1480, env: env)))["privkey"])
        XCTAssertEqual(try env.counters.p2pkNext(), 1481, "the restore's deliberate jump (STR-H5)")
        // an hour on, it is over
        t += CounterStore.restoreLasts
        XCTAssertFalse(env.counters.restoreRunning())
        run(SeedActions.p2pkPubkeys(.init(start: 4000, count: 300), env: env))
        XCTAssertNotNil(parsed(run(SeedActions.p2pkKey(index: 4200, env: env)))["privkey"])
        XCTAssertEqual(try env.counters.p2pkNext(), 1481)
        // other words adopted: a restore again, on the new seed's own index
        let other = try env.candidates.add(typedOther)
        XCTAssertEqual(run(SeedActions.adopt(other, env: env) { true }).text, #"{"adopted":true}"#)
        XCTAssertTrue(env.counters.restoreRunning())
        run(SeedActions.p2pkPubkeys(.init(start: 900, count: 300), env: env))
        run(SeedActions.p2pkKey(index: 1000, env: env))
        XCTAssertEqual(try env.counters.p2pkNext(), 1001)
        // and a seed change ends it
        try env.counters.moveAside()
        XCTAssertFalse(env.counters.restoreRunning())
        // a clock set back before the start ends it as well
        env.counters.restoreStarted()
        t -= 10
        XCTAssertFalse(env.counters.restoreRunning())
    }

    /// Review b30/security L1: the candidate is kept after its adoption (M6), so a page could call seedAdopt again with
    /// the same words and start the hour over. Only the first adoption of a candidate starts a restore, for the same
    /// words as saved and for new words alike.
    func testAdoptingTheSameCandidateAgainDoesNotReopenTheRestore() throws {
        var t: TimeInterval = 2_000_000_000
        env.counters = CounterStore(directory: env.counters.directory, now: { Date(timeIntervalSince1970: t) })
        let same = try env.candidates.add(saved)
        XCTAssertEqual(run(SeedActions.adopt(same, env: env) { true }).text, #"{"adopted":false,"same":true}"#)
        XCTAssertTrue(env.counters.restoreRunning())
        t += CounterStore.restoreLasts - 60
        XCTAssertEqual(run(SeedActions.adopt(same, env: env) { true }).text, #"{"adopted":false,"same":true}"#,
                       "adopting again is still answered")
        t += 120
        XCTAssertFalse(env.counters.restoreRunning(), "the second adoption did not start the hour over")

        // new words: the first adoption writes them and starts a restore; the kept candidate adopted again does not
        let other = try env.candidates.add(typedOther)
        XCTAssertEqual(run(SeedActions.adopt(other, env: env) { true }).text, #"{"adopted":true}"#)
        XCTAssertTrue(env.counters.restoreRunning())
        t += CounterStore.restoreLasts - 60
        XCTAssertTrue(env.candidates.contains(other), "the candidate is kept after its write (M6)")
        XCTAssertEqual(run(SeedActions.adopt(other, env: env) { true }).text, #"{"adopted":false,"same":true}"#)
        t += 120
        XCTAssertFalse(env.counters.restoreRunning(), "the kept candidate adopted again did not start the hour over")
    }

    /// The honest callers that ask one index anywhere (p2pkKeyAt, lockPoolOfThisSeed, the till, card delivery and drop-off,
    /// the Foxy ID code): a one-index walk then its key, outside any restore, at an index far past `next`, and again after
    /// a relaunch, when nothing is served. And walkForLock's walk from 0 in steps of 300.
    func testOneIndexAnywhereAndTheWalkStillWorkOutsideARestore() throws {
        for index in [0, 299, 5_000, 19_935, 19_999] as [UInt64] {
            for _ in 0..<2 {
                env.counters = CounterStore(directory: env.counters.directory)   // a relaunch: nothing served
                let one = run(SeedActions.p2pkPubkeys(.init(start: index, count: 1), env: env))
                let key = run(SeedActions.p2pkKey(index: index, env: env))
                XCTAssertEqual(parsed(key)["pubkey"] as? String, pubkeys(one).first, "\(index)")
            }
        }
        XCTAssertEqual(try env.counters.p2pkNext(), 1, "only the find at 0, next to next, moved it")
        var at: UInt64 = 0
        while at < 1_200 {
            run(SeedActions.p2pkPubkeys(.init(start: at, count: 300), env: env))
            at += 300
        }
        XCTAssertNotNil(parsed(run(SeedActions.p2pkKey(index: 1_111, env: env)))["privkey"], "walkForLock's find")
    }

    /// STR-H5: only an index a scan served moves the file, and never past what it served.
    func testOnlyAServedIndexMovesTheLockIndex() throws {
        XCTAssertFalse(try env.counters.p2pkConfirm(10), "nothing served")
        XCTAssertEqual(try env.counters.p2pkNext(), 0)
        run(SeedActions.p2pkPubkeys(.init(start: 0, count: 50), env: env))
        XCTAssertFalse(try env.counters.p2pkConfirm(50), "one past what was served")
        XCTAssertTrue(try env.counters.p2pkConfirm(49))
        XCTAssertEqual(try env.counters.p2pkNext(), 50)
    }

    /// STR-L1: counter files that cannot be read (here, whose they are) do not stop a walk, nor the key it opened.
    func testADamagedCounterFileStillLetsAWalkFindAndOpenAKey() throws {
        // a record that cannot be read: a folder where the file should be
        try FileManager.default.createDirectory(at: folder.appendingPathComponent(CounterStore.seedFileName),
                                                withIntermediateDirectories: true)
        XCTAssertThrowsError(try SeedActions.seedForCounters(env))
        let walked = run(SeedActions.p2pkPubkeys(.init(start: 0, count: 300), env: env))
        XCTAssertEqual(pubkeys(walked).count, 300)
        let key = run(SeedActions.p2pkKey(index: 250, env: env))
        XCTAssertEqual(parsed(key)["pubkey"] as? String, pubkeys(walked)[250])
    }

    /// P2-H13: what a restore was served goes with the seed: after a seed change counterAdvance is held to 100 again.
    func testWhatARestoreServedGoesWithTheSeed() throws {
        // the saved seed's restore (B3-H8: a candidate's words note nothing served)
        run(SeedActions.restoreSecrets(.init(range: range(v00, 0, 100), candidate: nil), env: env))
        XCTAssertEqual(env.counters.highestServed(v00), 100)
        try env.counters.moveAside()
        XCTAssertEqual(env.counters.highestServed(v00), 0, "set aside with the files")
        run(SeedActions.restoreSecrets(.init(range: range(v00, 0, 100), candidate: nil), env: env))
        XCTAssertTrue(env.counters.discard())
        XCTAssertEqual(env.counters.highestServed(v00), 0, "deleted with the files")
    }

    /// B3-H8: a candidate's words are served for the scan, but never widen what counterAdvance may reach for the saved seed.
    func testACandidatesRestoreWidensNothingForTheCounter() throws {
        let other = try env.candidates.add(typedOther)
        run(SeedActions.restoreSecrets(.init(range: range(v00, 0, 1_000), candidate: other), env: env))
        XCTAssertEqual(env.counters.highestServed(v00), 0, "a candidate's words note nothing served")
    }

    /// B3-H8: a seed's served ends do not carry over when the files are claimed for another seed.
    func testServedEndsDoNotSurviveAClaimForAnotherSeed() throws {
        try env.counters.belongTo(tag: "0123456789abcdef")
        env.counters.noteServed(v00, end: 5_000)
        env.counters.noteP2PKServed(end: 700)
        // no record of whose the files are (an older build's files, or none): nothing is set aside, only claimed
        try FileManager.default.removeItem(at: folder.appendingPathComponent(CounterStore.seedFileName))
        try env.counters.belongTo(tag: "fedcba9876543210")
        XCTAssertEqual(env.counters.highestServed(v00), 0)
        XCTAssertEqual(env.counters.highestP2PKServed(), 0)
    }

    /// The first settle of the files (no tag before it) keeps what was noted while they were unsettled.
    func testTheFirstSettleKeepsWhatWasNoted() throws {
        env.counters.noteP2PKServed(end: 700)
        try env.counters.belongTo(tag: "0123456789abcdef")
        XCTAssertEqual(env.counters.highestP2PKServed(), 700)
    }

    /// A key near what has been reserved needs no walk: every row this install
    /// wrote is below its own index.
    func testAKeyNearWhatIsReservedNeedsNoWalk() {
        run(SeedActions.p2pkReserve(count: 8, env: env))
        for index in [0, 7, 8, 1007] as [UInt64] {
            XCTAssertNotNil(run(SeedActions.p2pkKey(index: index, env: env)).text, "\(index)")
        }
        XCTAssertEqual(run(SeedActions.p2pkKey(index: 1008, env: env)).error, "outside the lock-key window")
    }

    /// A new seed derives a different key at every index — which is why the page
    /// compares the public key it is answered with against the one its row kept.
    func testTheIndexGoesAsideWithTheSeedAndTheKeysChange() throws {
        let before = pubkeys(run(SeedActions.p2pkReserve(count: 4, env: env)))
        let candidate = try env.candidates.add(typedOther)
        XCTAssertEqual(run(SeedActions.adopt(candidate, env: env) { true }).text, #"{"adopted":true}"#)
        XCTAssertEqual(vault.words, typedOther)
        XCTAssertEqual(try env.counters.p2pkNext(), 0, "the lock index went aside with the counters")
        let after = pubkeys(run(SeedActions.p2pkReserve(count: 4, env: env)))
        XCTAssertEqual(after.count, 4)
        XCTAssertTrue(Set(before).isDisjoint(with: Set(after)),
                      "the same indices under another seed give other keys, which the page's row check catches")
    }

    /// STR-M7: an ERASE's new wallet starts with nothing in front of its seed, as a new installation's does, and before
    /// the new seed is written.
    func testAWipeResetsWhatStandsInFrontOfTheSeed() {
        var order: [String] = []
        env.resetProtection = { order.append("reset") }
        let write = env.write
        env.write = { w, r, k, c in order.append("write"); return write(w, r, k, c) }
        XCTAssertEqual(run(SeedActions.wipe(env)).text, #"{"created":true,"wiped":true}"#)
        XCTAssertEqual(order, ["reset", "write"])
    }

    /// A wipe takes them too: the new seed's lock keys start at zero.
    func testAWipeTakesTheLockIndex() {
        run(SeedActions.p2pkReserve(count: 5, env: env))
        XCTAssertEqual(try? env.counters.p2pkNext(), 5)
        XCTAssertEqual(run(SeedActions.wipe(env)).text, #"{"created":true,"wiped":true}"#)
        XCTAssertEqual(try? env.counters.p2pkNext(), 0)
    }

    /// An index file that cannot be read must not end every locked token in hand.
    ///
    /// Reserving is rightly refused — starting again from 0 would derive keys
    /// already put in requests. Walking the path is not: it reads nothing and
    /// moves nothing, and it is the only way a token whose row is gone is ever
    /// opened. Before this, one damaged one-number file made every P2PK-locked
    /// token on the phone unopenable for good (review finding).
    func testADamagedIndexFileStillLetsAWalkFindAndOpenAKey() throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("not json at all".utf8).write(to: folder.appendingPathComponent("foxy-p2pk.json"))
        XCTAssertThrowsError(try env.counters.p2pkNext())

        // reserving is refused, because it would have to know where to start
        XCTAssertEqual(run(SeedActions.p2pkReserve(count: 4, env: env)).error, "the counters could not be read")

        // the walk answers, and opens what it walked
        let walked = run(SeedActions.p2pkPubkeys(.init(start: 0, count: 300), env: env))
        XCTAssertEqual(pubkeys(walked).count, 300)
        XCTAssertEqual(parsed(walked)["next"] as? Int, 0, "told as 0 rather than refused; the page ignores it")
        let key = run(SeedActions.p2pkKey(index: 250, env: env))
        XCTAssertEqual(parsed(key)["pubkey"] as? String, pubkeys(walked)[250])

        // and one the walk did not reach is still refused, because that half of
        // the window is what the file is the only record of
        XCTAssertEqual(run(SeedActions.p2pkKey(index: 5_000, env: env)).error, "the counters could not be read")
    }

    // MARK: A card's owner key

    private func bytes(_ hex: String) -> [UInt8] { (try? NUT13.bytes(hex: hex)) ?? [] }

    private let nonce = "000102030405060708090a0b0c0d0e0f"
    private var nonceBytes: [UInt8] { bytes(nonce) }

    /// A request of each label with a value of the shape it takes.
    private func sampleValue(_ label: CardOwner.Label) -> String {
        switch label {
        case .changePin: return "31323334"
        case .setLimit: return "000186a0"
        // a new owner key is a point on P-256: its generator
        case .setOwner: return "04" + "6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296"
            + "4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5"
        // a record whose refund key is this phone's own lock key at index 3 (`refundIndex`): the one kind of record signed
        case .setCard: return "01" + refundHex + "04" + String(repeating: "33", count: 64) + "03" + "6d6d6d"
        case .load, .reset: return ""
        // REFRESH: a block header, 80 bytes
        case .refresh: return String(repeating: "00", count: 80)
        }
    }

    private func sampleRequest(_ label: CardOwner.Label, key: String? = nil) -> CardOwner.SignRequest {
        CardOwner.SignRequest(key: bytes(key ?? cardKey), label: label, nonce: nonceBytes, value: bytes(sampleValue(label)),
                              refundIndex: label == .setCard ? 3 : nil)
    }

    /// The stub vault's seed's lock key at index 3, as hex: this phone's own refund key in a sample record.
    private var refundHex: String {
        guard let seed = try? NUT13.seed(mnemonic: vault.words ?? saved),
              let key = try? P2PK.publicKeys(seed: seed, start: 3, count: 1).first else { return String(repeating: "22", count: 33) }
        return NUT13.hex(key)
    }

    private func fixtureCases() throws -> [[String: Any]] {
        let data = try Data(contentsOf: repoRoot().appendingPathComponent("tests/fixtures/card-owner-vectors.json"))
        let all = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        return try XCTUnwrap(all["cases"] as? [[String: Any]])
    }

    /// What the page is given: one `pub`, 130 lowercase hex characters.
    private func ownerPub(_ key: String) -> String? {
        let reply = run(SeedActions.cardOwnerKey(key: bytes(key), env: env))
        let object = parsed(reply)
        let want: Set<String> = reply.text == nil ? [] : ["pub"]
        XCTAssertEqual(Set(object.keys), want, "nothing but the public key")
        return object["pub"] as? String
    }

    /// The signature, or nil: one `sig` and nothing else.
    private func ownerSig(_ request: CardOwner.SignRequest) -> String? {
        let reply = run(SeedActions.cardOwnerSign(request, env: env))
        let object = parsed(reply)
        let want: Set<String> = reply.text == nil ? [] : ["sig"]
        XCTAssertEqual(Set(object.keys), want, "nothing but the signature")
        return object["sig"] as? String
    }

    /// Whether `sig` is the owner key's signature, as CryptoKit reads it, over "CashuCard/" + label || nonce || value.
    private func verifies(_ sig: String?, pub: String?, label: String, nonce: String, value: String) -> Bool {
        guard let sig, let pub,
              let key = try? P256.Signing.PublicKey(x963Representation: Data(bytes(pub))),
              let signature = try? P256.Signing.ECDSASignature(derRepresentation: Data(bytes(sig))) else { return false }
        return key.isValidSignature(signature, for: Data(Array("CashuCard/\(label)".utf8) + bytes(nonce) + bytes(value)))
    }

    /// The public key is Node's, for the two phrases the stub vault can hold, and moves nothing.
    func testTheOwnerPublicKeyIsTheSeedAndTheKeysAndMovesNothing() throws {
        let cases = try fixtureCases()
        vault.words = abandonAbout
        XCTAssertEqual(ownerPub(cardKey), cases[0]["pub"] as? String)
        XCTAssertEqual(ownerPub(cardKey), cases[0]["pub"] as? String, "asked again, answered the same")
        // the same words on a new phone give the same key; other words, another
        vault.words = saved
        XCTAssertEqual(cases[1]["mnemonic"] as? String, saved)
        let elsewhere = ownerPub(try XCTUnwrap(cases[1]["cardKey"] as? String))
        XCTAssertEqual(elsewhere, cases[1]["pub"] as? String)
        XCTAssertNotEqual(elsewhere, cases[0]["pub"] as? String)
        // another card under the same seed, and one bit of the key
        let sameSeed = ownerPub(cardKey)
        XCTAssertNotEqual(sameSeed, ownerPub("03" + String(cardKey.dropFirst(2))))
        XCTAssertNotEqual(sameSeed, ownerPub(String(cardKey.dropLast(2)) + "99"))
        let pub = try XCTUnwrap(elsewhere)
        XCTAssertEqual(pub.count, 130)
        XCTAssertTrue(pub.hasPrefix("04"))
        XCTAssertEqual(pub, pub.lowercased())
        // no counter and no index moved
        XCTAssertEqual(try env.counters.snapshot(), [:])
        XCTAssertEqual(try env.counters.p2pkNext(), 0)
    }

    /// A signature made on the phone verifies against the key cardOwnerKey gave, for each label, and only for what was asked.
    func testASignatureVerifiesAgainstTheOwnerKeyForWhatWasAskedAndNothingElse() throws {
        vault.words = abandonAbout
        let pub = ownerPub(cardKey)
        for label in CardOwner.Label.allCases {
            let value = sampleValue(label)
            let sig = ownerSig(sampleRequest(label))
            XCTAssertTrue(verifies(sig, pub: pub, label: label.rawValue, nonce: nonce, value: value), label.rawValue)
            // over the label, the nonce and the value together: change any one and it is no signature
            for other in CardOwner.Label.allCases where other != label {
                XCTAssertFalse(verifies(sig, pub: pub, label: other.rawValue, nonce: nonce, value: value), "\(label.rawValue) as \(other.rawValue)")
            }
            XCTAssertFalse(verifies(sig, pub: pub, label: "lock", nonce: nonce, value: value), "not a lock")
            XCTAssertFalse(verifies(sig, pub: pub, label: "time", nonce: nonce, value: value), "not a time")
            XCTAssertFalse(verifies(sig, pub: pub, label: label.rawValue, nonce: "ff" + String(nonce.dropFirst(2)), value: value), "another nonce")
            XCTAssertFalse(verifies(sig, pub: pub, label: label.rawValue, nonce: nonce, value: value + "00"), "a longer value")
            if !value.isEmpty {
                let changed = String(value.dropLast(2)) + (value.hasSuffix("00") ? "01" : "00")
                XCTAssertFalse(verifies(sig, pub: pub, label: label.rawValue, nonce: nonce, value: changed), "another value")
            }
            // and not another card's key, or another seed's
            XCTAssertFalse(verifies(sig, pub: ownerPub("03" + String(cardKey.dropFirst(2))), label: label.rawValue, nonce: nonce, value: value))
        }
        // the signature is for this card: asked for another card's, it is that key's
        let sig3 = ownerSig(sampleRequest(.load, key: "03" + String(cardKey.dropFirst(2))))
        XCTAssertTrue(verifies(sig3, pub: ownerPub("03" + String(cardKey.dropFirst(2))), label: "load", nonce: nonce, value: ""))
        XCTAssertFalse(verifies(sig3, pub: pub, label: "load", nonce: nonce, value: ""))
        // another seed signs as another owner
        vault.words = saved
        let alien = ownerSig(sampleRequest(.load))
        XCTAssertFalse(verifies(alien, pub: pub, label: "load", nonce: nonce, value: ""))
        XCTAssertTrue(verifies(alien, pub: ownerPub(cardKey), label: "load", nonce: nonce, value: ""))
        XCTAssertEqual(try env.counters.snapshot(), [:])
        XCTAssertEqual(try env.counters.p2pkNext(), 0)
    }

    /// Node's own signatures verify here (NUT13Tests), and ours verify against Node's public keys: the stub vault holds two of its phrases.
    func testOurSignaturesVerifyAgainstTheKeysNodeWorkedOut() throws {
        let cases = try fixtureCases()
        for (index, c) in cases.enumerated() {
            guard let words = c["mnemonic"] as? String else { continue }
            vault.words = words
            let card = try XCTUnwrap(c["cardKey"] as? String)
            for s in try XCTUnwrap(c["signatures"] as? [[String: String]]) {
                let label = try XCTUnwrap(s["label"]), value = try XCTUnwrap(s["value"]), nonce = try XCTUnwrap(s["nonce"])
                let body: [String: Any] = ["key": card, "label": label, "nonce": nonce, "value": value]
                let request = try XCTUnwrap(CardOwner.signRequest(body), "case \(index) \(label)")
                // the fixture's records name refund keys of no seed here: not signed (CardOwner.signature signs them, NUT13Tests)
                if label == "set-card" {
                    XCTAssertEqual(run(SeedActions.cardOwnerSign(request, env: env)).error, CardOwner.declined, "case \(index)")
                    continue
                }
                XCTAssertTrue(verifies(ownerSig(request), pub: c["pub"] as? String, label: label, nonce: nonce, value: value), "case \(index) \(label)")
            }
        }
    }

    /// A record is signed only when the key its money goes back to is this phone's own: the lock key its seed
    /// derives at the index the request names. Another key, the right key at another index, no index, or no key
    /// at all is not signed, whatever the record's mint and unit.
    func testARecordIsSignedOnlyWithThisPhonesOwnRefundKey() throws {
        vault.words = abandonAbout
        let good = sampleRequest(.setCard)
        XCTAssertNil(run(SeedActions.cardOwnerSign(good, env: env)).error)
        let value = good.value
        var foreign = value
        foreign.replaceSubrange(1..<34, with: [0x02] + [UInt8](repeating: 0x22, count: 32))
        var none = value
        none.replaceSubrange(1..<34, with: [UInt8](repeating: 0, count: 33))
        for (what, request) in [("another key", CardOwner.SignRequest(key: cardKeyBytes, label: .setCard, nonce: nonceBytes, value: foreign, refundIndex: 3)),
                                ("another index", CardOwner.SignRequest(key: cardKeyBytes, label: .setCard, nonce: nonceBytes, value: value, refundIndex: 4)),
                                ("no index", CardOwner.SignRequest(key: cardKeyBytes, label: .setCard, nonce: nonceBytes, value: value)),
                                ("no key", CardOwner.SignRequest(key: cardKeyBytes, label: .setCard, nonce: nonceBytes, value: none, refundIndex: 3))] {
            let reply = run(SeedActions.cardOwnerSign(request, env: env))
            XCTAssertNil(reply.text, what)
            XCTAssertEqual(reply.error, CardOwner.declined, what)
        }
        // another seed's phone: its own key at that index is another key
        vault.words = saved
        XCTAssertEqual(run(SeedActions.cardOwnerSign(good, env: env)).error, CardOwner.declined)
        // and the page's index is read as a whole number for set-card only
        let body: [String: Any] = ["key": cardKey, "label": "set-card", "nonce": nonce, "value": NUT13.hex(value), "refundIndex": 3]
        XCTAssertEqual(CardOwner.signRequest(body)?.refundIndex, 3)
        for bad in [-1, 1.5, Double(1 << 31), Double(P2PK.lastScanned), true, "3"] as [Any] {
            var b = body
            b["refundIndex"] = bad
            XCTAssertNil(CardOwner.signRequest(b), "\(bad)")
        }
        var onLoad: [String: Any] = ["key": cardKey, "label": "load", "nonce": nonce, "value": ""]
        onLoad["refundIndex"] = 3
        XCTAssertNil(CardOwner.signRequest(onLoad), "an index on anything but a record")
    }

    /// A record's refund key must be at an index the wallet walks for its own lock keys (P2PK.lastScanned): this phone's own
    /// key past it is a key the wallet would never find again, and is not signed.
    func testARefundKeyPastTheWalkIsNotSigned() throws {
        vault.words = abandonAbout
        let seed = try NUT13.seed(mnemonic: abandonAbout)
        func record(at index: UInt64) throws -> CardOwner.SignRequest {
            let key = try XCTUnwrap(P2PK.publicKeys(seed: seed, start: index, count: 1).first)
            var value = sampleRequest(.setCard).value
            value.replaceSubrange(1..<34, with: key)
            return CardOwner.SignRequest(key: cardKeyBytes, label: .setCard, nonce: nonceBytes, value: value, refundIndex: index)
        }
        XCTAssertNil(run(SeedActions.cardOwnerSign(try record(at: P2PK.lastScanned - 1), env: env)).error, "the last index walked")
        for index in [P2PK.lastScanned, 2_000_000_000] {
            let reply = run(SeedActions.cardOwnerSign(try record(at: index), env: env))
            XCTAssertNil(reply.text, "\(index)")
            XCTAssertEqual(reply.error, CardOwner.declined, "\(index)")
        }
    }

    /// A card's record with its design after the mint (card software 1.10 and on) is signed whole: the signature
    /// is over the three bytes too, which is what the card checks. Three zeros there are no design, and signed the
    /// same. What follows a mint and is no design is refused before the seed is read.
    func testARecordThatCarriesTheCardsDesignIsSignedWhole() throws {
        vault.words = abandonAbout
        let pub = ownerPub(cardKey)
        let plain = sampleValue(.setCard)
        for design in ["465831", "000000"] {                  // FX1, and none
            let value = plain + design
            let body: [String: Any] = ["key": cardKey, "label": "set-card", "nonce": nonce, "value": value, "refundIndex": 3]
            let request = try XCTUnwrap(CardOwner.signRequest(body), "a record and \(design)")
            let sig = ownerSig(request)
            XCTAssertTrue(verifies(sig, pub: pub, label: "set-card", nonce: nonce, value: value), "a record and \(design)")
            XCTAssertFalse(verifies(sig, pub: pub, label: "set-card", nonce: nonce, value: plain), "not the record without them")
            XCTAssertFalse(verifies(sig, pub: pub, label: "set-card", nonce: nonce, value: plain + "464c31"), "nor with another design")
        }
        let before = vault.reads
        for design in ["667831", "4658", "46583141", "004658"] {       // fx1; FX; FX1A; a zero, F and X
            let request = CardOwner.SignRequest(key: cardKeyBytes, label: .setCard, nonce: nonceBytes, value: bytes(plain + design))
            XCTAssertFalse(request.isWellFormed, design)
            let reply = run(SeedActions.cardOwnerSign(request, env: env))
            XCTAssertNil(reply.text, design)
            XCTAssertEqual(reply.error, "bad request", design)
        }
        XCTAssertEqual(vault.reads, before, "the seed was not asked for")
    }

    func testTheOwnerAnswersHoldNeitherTheWordsNorTheSeedNorTheKey() throws {
        vault.words = abandonAbout
        let seed = try NUT13.seed(mnemonic: abandonAbout)
        var scalar = try XCTUnwrap(CardOwner.scalar(seed: seed, cardKey: cardKeyBytes))
        defer { NUT13.wipe(&scalar) }
        let scalarHex = NUT13.hex(scalar)
        let seedHex = seed.key.withUnsafeBytes { NUT13.hex(Array($0)) }
        var texts: [String] = []
        let key = run(SeedActions.cardOwnerKey(key: cardKeyBytes, env: env))
        XCTAssertNil(key.error)
        let pubText = try XCTUnwrap(key.text)
        let pub = try XCTUnwrap(parsed(key)["pub"] as? String)
        XCTAssertEqual(pubText, "{\"pub\":\"\(pub)\"}")
        texts.append(pubText)
        for label in CardOwner.Label.allCases {
            let reply = run(SeedActions.cardOwnerSign(sampleRequest(label), env: env))
            XCTAssertNil(reply.error)
            let text = try XCTUnwrap(reply.text)
            let sig = try XCTUnwrap(parsed(reply)["sig"] as? String)
            XCTAssertEqual(text, "{\"sig\":\"\(sig)\"}")
            XCTAssertEqual(sig, sig.lowercased())
            XCTAssertTrue(sig.hasPrefix("30"), "DER")
            texts.append(text)
        }
        // refusals say a fixed thing too
        vault.words = nil
        texts += [run(SeedActions.cardOwnerKey(key: cardKeyBytes, env: env)), run(SeedActions.cardOwnerSign(sampleRequest(.load), env: env))].compactMap { $0.error }
        for text in texts {
            let lower = text.lowercased()
            for part in [seedHex, String(seedHex.prefix(32)), String(seedHex.suffix(32)), scalarHex, String(scalarHex.prefix(32)), String(scalarHex.suffix(32)), "abandon", "about"] {
                XCTAssertFalse(lower.contains(part), "an answer holds \(part.prefix(12))")
            }
        }
        // the public key is not the private one's bytes either
        XCTAssertFalse(pub.contains(scalarHex))
        XCTAssertEqual(pub.count, 130)
    }

    /// With no seed there is nothing to derive from: a refusal, and no answer. A seed that cannot be read is another.
    func testWithNoSeedTheOwnerKeyAndItsSignaturesAreRefused() {
        vault.words = nil
        for reply in [run(SeedActions.cardOwnerKey(key: cardKeyBytes, env: env)),
                      run(SeedActions.cardOwnerSign(sampleRequest(.changePin), env: env))] {
            XCTAssertNil(reply.text)
            XCTAssertEqual(reply.error, "no seed")
        }
        vault.words = saved
        vault.failRead = true
        for reply in [run(SeedActions.cardOwnerKey(key: cardKeyBytes, env: env)),
                      run(SeedActions.cardOwnerSign(sampleRequest(.setCard), env: env))] {
            XCTAssertNil(reply.text)
            XCTAssertEqual(reply.error, "the seed could not be read")
        }
    }

    /// A key that is not a compressed public key, and a request that is not whole,
    /// are refused before the seed is read (the bridge refuses them first; this is the second guard).
    func testARequestThatIsNotWholeIsRefusedBeforeTheSeedIsRead() {
        let body = [UInt8](repeating: 0x11, count: 32)
        let before = vault.reads
        let notCardKeys: [[UInt8]] = [[], [0x02] + body.dropLast(), [0x04] + body, [0x00] + body, [0x02] + body + [0x11], [0x04] + body + body]
        for key in notCardKeys {
            let reply = run(SeedActions.cardOwnerKey(key: key, env: env))
            XCTAssertNil(reply.text, "\(key.count) bytes starting \(key.first ?? 0)")
            XCTAssertEqual(reply.error, "bad request")
            // a signature for a key that is not a card's
            let sign = run(SeedActions.cardOwnerSign(.init(key: key, label: .load, nonce: nonceBytes, value: []), env: env))
            XCTAssertNil(sign.text)
            XCTAssertEqual(sign.error, "bad request")
        }
        let wrongShapes: [CardOwner.SignRequest] = [
            .init(key: cardKeyBytes, label: .load, nonce: nonceBytes, value: [0]),                          // load takes nothing
            .init(key: cardKeyBytes, label: .changePin, nonce: nonceBytes, value: [0x31, 0x32, 0x33]),      // three digits
            .init(key: cardKeyBytes, label: .changePin, nonce: nonceBytes, value: [0x31, 0x32, 0x33, 0x3A]),
            .init(key: cardKeyBytes, label: .setLimit, nonce: nonceBytes, value: [0, 0, 0]),
            .init(key: cardKeyBytes, label: .setOwner, nonce: nonceBytes, value: [0x02] + [UInt8](repeating: 0, count: 64)),
            .init(key: cardKeyBytes, label: .setCard, nonce: nonceBytes, value: bytes(sampleValue(.setCard)).dropLast().map { $0 }),
            .init(key: cardKeyBytes, label: .setCard, nonce: nonceBytes, value: []),
            .init(key: cardKeyBytes, label: .load, nonce: Array(nonceBytes.dropLast()), value: []),         // a nonce of 15 bytes
            .init(key: cardKeyBytes, label: .load, nonce: nonceBytes + [0], value: []),                    // and of 17
            .init(key: cardKeyBytes, label: .load, nonce: [], value: []),
        ]
        for request in wrongShapes {
            XCTAssertFalse(request.isWellFormed)
            let reply = run(SeedActions.cardOwnerSign(request, env: env))
            XCTAssertNil(reply.text, "\(request.label) \(request.value.count) bytes")
            XCTAssertEqual(reply.error, "bad request")
        }
        XCTAssertEqual(vault.reads, before, "the seed was not asked for")
        // a new owner key of the right shape that is no point on the curve: a card given it would answer nobody again
        for notAKey in [[0x04] + [UInt8](repeating: 0xab, count: 64), [0x04] + [UInt8](repeating: 0, count: 64),
                        [0x04] + [UInt8](repeating: 0xff, count: 64)] {
            let request = CardOwner.SignRequest(key: cardKeyBytes, label: .setOwner, nonce: nonceBytes, value: notAKey)
            XCTAssertTrue(request.isWellFormed, "the shape is right; the point is not")
            XCTAssertEqual(run(SeedActions.cardOwnerSign(request, env: env)).error, "bad request")
        }
        XCTAssertEqual(vault.reads, before, "the seed was not asked for")
        // and a whole one is the one thing that asks for it
        _ = run(SeedActions.cardOwnerKey(key: cardKeyBytes, env: env))
        XCTAssertEqual(vault.reads, before + 1)
        _ = run(SeedActions.cardOwnerSign(sampleRequest(.load), env: env))
        XCTAssertEqual(vault.reads, before + 2)
    }

    // MARK: The native store's seed tag (StoreSeedTag)

    /// B17 in the fix notes: every seed read, made, replaced and deleted by these actions reaches the native store's
    /// seed note and its file (StoreSeedTag.install wires them). With any one of the calls taken out, every test was
    /// green and the launch's seed check did nothing on a phone.
    func testEverySeedReadMadeReplacedAndDeletedReachesTheStore() throws {
        let savedKeychain = StoreSeedTag.keychain
        var note: StoreSeedTag.Note?
        StoreSeedTag.keychain = .init(stamp: { .at("t") }, read: { note }, write: { note = $0; return true })
        var sunk: [String?] = [], filled: [String] = [], erased = 0
        StoreSeedTag.sink = { sunk.append($0) }
        StoreSeedTag.fill = { filled.append($0) }
        StoreSeedTag.forgetForTests()
        StoreSeedTag.install(erased: { erased += 1 })
        defer {
            StoreSeedTag.keychain = savedKeychain
            StoreSeedTag.sink = nil; StoreSeedTag.fill = nil
            SeedEnvironment.seedSeen = nil; SeedEnvironment.seedChanged = nil; SeedEnvironment.seedRefused = nil
            SeedStore.seedItemWritten = nil; SeedStore.seedItemDeleted = nil
            StoreSeedTag.forgetForTests()
        }
        func tag(_ words: String) throws -> String { try XCTUnwrap(StoreSeedTag.tag(try NUT13.seed(mnemonic: words))) }

        run(SeedActions.counterReserve(range(v00, 0, 3), env: env))
        XCTAssertEqual(filled, [try tag(saved)], "a seed read reaches the file's empty tag")
        XCTAssertEqual(note?.tag, try tag(saved), "and the note")

        let id = try env.candidates.add(typedOther)
        XCTAssertEqual(run(SeedActions.adopt(id, env: env) { true }).text, #"{"adopted":true}"#)
        XCTAssertEqual(sunk, [try tag(typedOther)], "typed words adopted: the file follows")
        XCTAssertEqual(StoreSeedTag.current(), try tag(typedOther))

        XCTAssertNil(run(SeedActions.wipe(env)).error)
        XCTAssertEqual(sunk.count, 3)
        // a count short of three is a failure already: the indexes below would end the whole run instead
        guard sunk.count >= 3 else { return XCTFail("the sink heard \(sunk.count) seed change(s), not 3") }
        XCTAssertEqual(sunk[1], nil, "ERASE: the file follows the seed deleted")
        XCTAssertEqual(erased, 1, "and the files set aside go with the wallet")
        XCTAssertEqual(sunk[2], try tag(made), "the seed made after it: the file follows")
        XCTAssertEqual(note?.tag, try tag(made))

        vault.words = nil
        XCTAssertEqual(run(SeedActions.create(env)).text, #"{"created":true}"#)
        XCTAssertEqual(sunk.count, 4, "a seed made on the phone reaches the file")

        // a seed the store refuses (not the file's, the file the truth) is never used: nothing derived, no counter moved
        let before = try env.counters.snapshot()
        SeedEnvironment.seedRefused = { _ in true }
        XCTAssertNotNil(run(SeedActions.counterReserve(range(v00, 0, 3), env: env)).error)
        XCTAssertEqual(try env.counters.snapshot(), before)
        SeedEnvironment.seedRefused = nil
    }
}
