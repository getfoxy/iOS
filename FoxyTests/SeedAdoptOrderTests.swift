import XCTest
@testable import Foxy

/// The seed's counters across a seed change cut off at every step (docs/SEED-ADOPT-ORDER.md; review 2026-11-20 (a),
/// Android's SeedAdoptOrderTest).
///
/// The counter files name the seed they count for (`foxy-counters-seed.json`, StoreSeedTag.tag); the first use of the
/// seed in a process sets aside files made under another seed before anything is derived. Each case runs a seed change
/// (adopt, wipe) and takes the phone as a process killed at one step leaves it: the counter folder and the keychain's
/// words as they were when that step was told (a copy, taken in the step's hook), with nothing of the process's
/// memory. A new process over that folder and keychain then asks for what a payment asks first (a counter range, a
/// lock key, the restore window). The phone must hold either the old seed with all of its counters, its lock-key
/// index and its reach, or the new seed with counters that are not the old seed's.
///
/// Android throws out of the step to stop its run; Swift cannot throw out of a closure that does not throw, and the
/// set-aside's own `catch` would take it, so here the run goes on and the folder taken at the step is what the next
/// process finds. Nothing after the step can change that copy.
/// Runs in FoxyTests and in tools/nativetests.
final class SeedAdoptOrderTests: XCTestCase {
    private let saved = "legal winner thank year wave sausage worth useful legal winner thank yellow"
    private let made = "letter advice cage absurd amount doctor acoustic avoid letter advice cage above"
    private let typedOther = "ozone drill grab fiber curtain grace pudding thank cruise elder eight picnic"
    private let a = CounterRulesTests.aliases[0]

    private var root: URL!
    private var folder: URL { root.appendingPathComponent("counters") }
    private var shot: URL { root.appendingPathComponent("killed") }
    private var suite: String!
    private var defaults: UserDefaults!
    private var wordlist: [String] = []
    /// The keychain's words: they outlive a process, as the keychain does.
    private var keychain: String?
    /// Where the run was cut off, and the keychain then.
    private var killedAt: String?
    private var keychainAtKill: String?

    override func setUpWithError() throws {
        root = FileManager.default.temporaryDirectory.appendingPathComponent("seed-adopt-order-" + UUID().uuidString)
        suite = "foxy.tests.adopt-order.\(UUID().uuidString)"
        defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        wordlist = try XCTUnwrap(BIP39.wordlist(try Data(contentsOf: repoRoot().appendingPathComponent("Foxy/Keychain/bip39-english.txt"))))
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: root)
        UserDefaults().removePersistentDomain(forName: suite)
    }

    /// One run of the app over the folder: its own counter store and candidates, as a new process has.
    private final class Process {
        let counters: CounterStore
        let candidates = SeedCandidates()
        var env: SeedEnvironment!
        init(_ folder: URL) { counters = CounterStore(directory: folder) }
    }

    private func process(killAt: String? = nil) -> Process {
        let p = Process(folder)
        let candidates = p.candidates
        let take: (String) -> Void = { [unowned self] step in
            guard step == killAt, self.killedAt == nil else { return }
            self.killedAt = step
            self.keychainAtKill = self.keychain
            try? FileManager.default.removeItem(at: self.shot)
            do {
                if FileManager.default.fileExists(atPath: self.folder.path) {
                    try FileManager.default.copyItem(at: self.folder, to: self.shot)
                } else {
                    try FileManager.default.createDirectory(at: self.shot, withIntermediateDirectories: true)
                }
            } catch {
                XCTFail("the folder at \(step) could not be kept: \(error)")
            }
        }
        p.counters.step = take
        let madePhrase = made
        let words = wordlist
        var env = SeedEnvironment(
            savedSeed: { [unowned self] in
                guard let words = self.keychain else { return .absent }
                guard let seed = try? NUT13.seed(mnemonic: words) else { return .failed }
                return .found(seed)
            },
            write: { [unowned self] words, replace, keep, confirm in
                if let current = self.keychain, current != words {
                    guard replace else { return "A different seed is already saved on this phone. Foxy did not replace it." }
                    guard confirm() else { return "The saved seed was not replaced." }
                }
                self.keychain = words
                candidates.forgetAll(except: keep)
                return nil
            },
            delete: { [unowned self] in
                self.keychain = nil
                return true
            },
            counters: p.counters,
            candidates: candidates,
            wordlist: { words },
            generate: { _ in madePhrase },
            migrationWindowOpen: { false },
            closeMigrationWindow: { _ in },
            defaults: defaults)
        env.step = take
        p.env = env
        return p
    }

    /// The process killed: the next one finds the folder and the keychain as they were at the step.
    private func restart(_ at: String, file: StaticString = #filePath, line: UInt = #line) throws {
        XCTAssertEqual(killedAt, at, "the run reached \(at)", file: file, line: line)
        try? FileManager.default.removeItem(at: folder)
        try FileManager.default.copyItem(at: shot, to: folder)
        keychain = keychainAtKill
    }

    private func range(_ id: String, _ start: UInt64, _ count: Int) -> SeedActions.CounterRequest {
        SeedActions.CounterRequest(keysetId: id, version: NUT13.keysetVersion(id) ?? 9, start: start, count: count)
    }

    private func start(_ reply: SeedReply, _ what: String, file: StaticString = #filePath, line: UInt = #line) -> UInt64? {
        XCTAssertNil(reply.error, "\(what): \(reply.error ?? "")", file: file, line: line)
        guard let text = reply.text, let o = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
              let n = o["start"] as? NSNumber else { return nil }
        return n.uint64Value
    }

    /// The next counter range's start, as a payment's first ask reserves it.
    private func reserveStart(_ p: Process, file: StaticString = #filePath, line: UInt = #line) -> UInt64? {
        start(SeedActions.counterReserve(range(a, 0, 1), env: p.env), "reserve", file: file, line: line)
    }

    private func lockStart(_ p: Process, file: StaticString = #filePath, line: UInt = #line) -> UInt64? {
        start(SeedActions.p2pkReserve(count: 1, env: p.env), "lock key", file: file, line: line)
    }

    private func savedSeedIs(_ words: String) -> Bool {
        guard let k = keychain, let s = try? NUT13.seed(mnemonic: k), let w = try? NUT13.seed(mnemonic: words) else { return false }
        return s.sameBytes(as: w)
    }

    /// The old seed in use: counter 5,000 on `a`, lock keys to 10, a reach of 20,000 on `a`.
    private func oldSeedInUse() throws {
        try? FileManager.default.removeItem(at: root)
        killedAt = nil
        keychainAtKill = nil
        keychain = saved
        let p = process()
        XCTAssertEqual(reserveStart(p), 0)
        _ = try p.counters.raise([a: 5_000])
        for _ in 0..<10 { _ = lockStart(p) }
        p.counters.raiseReach([a: 20_000])
    }

    /// What the next process finds: the old seed with all of its counters, or the new one with none of them.
    private func holds(_ at: String, newWords: String, raised: UInt64?, file: StaticString = #filePath, line: UInt = #line) throws {
        let p = process()
        if savedSeedIs(saved) {
            XCTAssertEqual(reserveStart(p), 5_000, "\(at): the old seed keeps its counter", file: file, line: line)
            XCTAssertEqual(lockStart(p), 10, "\(at): and its lock-key index", file: file, line: line)
            XCTAssertEqual(p.counters.reach(a), 20_000, "\(at): and its reach", file: file, line: line)
        } else {
            XCTAssertTrue(savedSeedIs(newWords), "\(at): the new seed", file: file, line: line)
            let s = reserveStart(p)
            XCTAssertNotEqual(s, 5_000, "\(at): the new seed never counts on from the old seed's 5,000", file: file, line: line)
            XCTAssertTrue(s == 0 || s == raised, "\(at): from 0 or from what the page proved (\(String(describing: s)))",
                          file: file, line: line)
            XCTAssertEqual(lockStart(p), 0, "\(at): a lock-key index of its own", file: file, line: line)
            XCTAssertNotEqual(p.counters.reach(a), 20_000, "\(at): and not the old seed's reach", file: file, line: line)
            XCTAssertNotNil(SeedActions.restoreSecrets(.init(range: range(a, 19_000, 100), candidate: nil), env: p.env).error,
                            "\(at): no saved-seed restore past what the new seed's page proved", file: file, line: line)
            XCTAssertEqual(try p.counters.seedTag(), StoreSeedTag.tag(try NUT13.seed(mnemonic: newWords)),
                           "\(at): the files now name the new seed", file: file, line: line)
        }
        // and the process after that agrees with this one
        let again = process()
        XCTAssertEqual(try again.counters.next(a), try p.counters.next(a), "\(at): settled", file: file, line: line)
        XCTAssertEqual(try again.counters.p2pkNext(), try p.counters.p2pkNext(), "\(at): settled", file: file, line: line)
    }

    private let adoptSteps = [
        SeedActions.stepSeedChecked, SeedActions.stepWritten,
        CounterStore.stepReachDropped, CounterStore.stepCountersMoved, CounterStore.stepIndexMoved,
        SeedActions.stepSetAside, SeedActions.stepMarked, SeedActions.stepRaised, SeedActions.stepReached,
    ]

    func testAnAdoptionCutOffAtAnyStepLeavesOneSeedWithItsOwnCounters() throws {
        for at in adoptSteps {
            try oldSeedInUse()
            let p = process(killAt: at)
            let c = try p.candidates.add(typedOther)
            for s in stride(from: UInt64(0), to: 2_000, by: 1_000) {
                XCTAssertNil(SeedActions.restoreSecrets(.init(range: range(a, s, 1_000), candidate: c), env: p.env).error)
            }
            XCTAssertEqual(SeedActions.adopt(c, counters: [a: 900], reach: [a: 1_500], env: p.env) { true }.text, #"{"adopted":true}"#)
            try restart(at)
            try holds(at, newWords: typedOther, raised: 900)
        }
    }

    func testAnAdoptionThatRunsThroughCountsTheNewSeedFromWhatThePageProved() throws {
        try oldSeedInUse()
        let p = process()
        let c = try p.candidates.add(typedOther)
        XCTAssertNil(SeedActions.restoreSecrets(.init(range: range(a, 0, 1_000), candidate: c), env: p.env).error)
        XCTAssertEqual(SeedActions.adopt(c, counters: [a: 900], reach: [a: 1_000], env: p.env) { true }.text, #"{"adopted":true}"#)
        let q = process()
        XCTAssertEqual(reserveStart(q), 900)
        XCTAssertEqual(q.counters.reach(a), 1_000)
        XCTAssertEqual(try q.counters.seedTag(), StoreSeedTag.tag(try NUT13.seed(mnemonic: typedOther)))
    }

    func testAWipeCutOffAtAnyStepLeavesOneSeedWithItsOwnCounters() throws {
        for at in [SeedActions.stepDeleted, CounterStore.stepReachDropped, CounterStore.stepCountersMoved,
                   CounterStore.stepIndexMoved, SeedActions.stepWritten, SeedActions.stepMarked] {
            try oldSeedInUse()
            let p = process(killAt: at)
            XCTAssertEqual(SeedActions.wipe(p.env).text, #"{"created":true,"wiped":true}"#)
            try restart(at)
            let q = process()
            if keychain == nil {
                // cut off with no seed: the page makes one (seedCreate), which starts from nothing
                XCTAssertEqual(SeedActions.create(q.env).text, #"{"created":true}"#, at)
            }
            try holds(at, newWords: made, raised: nil)
        }
    }

    /// A seed made with no seed saved: whatever was left (here a lock-key index alone, which the old check of the
    /// counters alone let through) is set aside first, and a cut after the write still counts nothing on.
    func testACreateCutOffAfterItsWriteCountsNothingOn() throws {
        for at in [SeedActions.stepWritten, SeedActions.stepMarked] {
            try oldSeedInUse()
            let pre = process()
            _ = try XCTUnwrap(try pre.counters.moveAside())
            for _ in 0..<7 { _ = lockStart(pre) }   // the old seed's index alone, as a cut wipe may leave it
            keychain = nil
            let p = process(killAt: at)
            XCTAssertEqual(SeedActions.create(p.env).text, #"{"created":true}"#)
            try restart(at)
            let q = process()
            XCTAssertTrue(savedSeedIs(made))
            XCTAssertEqual(lockStart(q), 0, "\(at): the old seed's lock-key index does not count on")
            XCTAssertEqual(reserveStart(q), 0, at)
        }
    }

    // MARK: The seed file itself

    func testFilesFromAnOlderBuildWithNoSeedFileAreTheSavedSeedsAndAreNamedSoAtTheFirstUse() throws {
        keychain = saved
        let p = process()
        _ = try p.counters.raise([a: 77])
        XCTAssertFalse(FileManager.default.fileExists(atPath: p.counters.seedURL.path), "raise names no seed")
        let q = process()
        XCTAssertEqual(reserveStart(q), 77)
        XCTAssertEqual(try q.counters.seedTag(), StoreSeedTag.tag(try NUT13.seed(mnemonic: saved)))
        let text = try String(contentsOf: q.counters.seedURL, encoding: .utf8)
        XCTAssertEqual(text, #"{"seed":""# + (try q.counters.seedTag() ?? "") + #""}"#, "exactly {\"seed\":\"<tag>\"}")
    }

    func testASeedFileThatCannotBeReadStopsEveryCounterAsAnUnreadableCounterFileDoes() throws {
        try oldSeedInUse()
        let url = process().counters.seedURL
        for bad in [#"{"seed":5}"#, "not json", #"{"seed":"ABCDEF0123456789"}"#, #"{"seed":"0123"}"#] {
            try Data(bad.utf8).write(to: url)
            let q = process()
            XCTAssertEqual(SeedActions.counterReserve(range(a, 0, 1), env: q.env).error, "the counters could not be read", bad)
            XCTAssertEqual(SeedActions.p2pkReserve(count: 1, env: q.env).error, "the counters could not be read", bad)
            XCTAssertEqual(try q.counters.next(a), 5_000, "nothing moved")
        }
    }

    func testFilesOfAnotherSeedThatCanBeNeitherSetAsideNorDeletedStopEveryCounter() throws {
        try oldSeedInUse()
        let q = process()
        try Data(#"{"seed":"0000000000000000"}"#.utf8).write(to: q.counters.seedURL)
        q.counters.removeFile = { _ in throw CocoaError(.fileWriteNoPermission) }
        q.counters.moveFile = { _, _ in throw CocoaError(.fileWriteNoPermission) }
        q.counters.emptyReach = { throw CocoaError(.fileWriteNoPermission) }
        XCTAssertEqual(SeedActions.counterReserve(range(a, 0, 1), env: q.env).error, "the counters could not be saved")
        XCTAssertEqual(SeedActions.p2pkReserve(count: 1, env: q.env).error, "the counters could not be saved")
        XCTAssertTrue(FileManager.default.fileExists(atPath: q.counters.fileURL.path), "nothing moved")
        XCTAssertEqual(try q.counters.seedTag(), "0000000000000000", "and the files still name the other seed")
    }

    /// A window checked before the seed was read is checked again once the files are the seed's: another seed's
    /// counter widened the restore window, and set aside it widens nothing.
    func testTheRestoreWindowIsCheckedAgainOnceTheFilesAreTheSeeds() throws {
        try oldSeedInUse()
        let q = process()
        try Data(#"{"seed":"0000000000000000"}"#.utf8).write(to: q.counters.seedURL)
        XCTAssertEqual(SeedActions.restoreSecrets(.init(range: range(a, 5_500, 100), candidate: nil), env: q.env).error,
                       "outside the restore window", "the 5,000 was another seed's")
        XCTAssertEqual(try q.counters.next(a), 0, "set aside")
        let left = try FileManager.default.contentsOfDirectory(atPath: folder.path)
        XCTAssertTrue(left.contains { $0.hasPrefix("foxy-counters.replaced.") }, "kept aside, not deleted: \(left)")
        XCTAssertTrue(left.contains { $0.hasPrefix("foxy-p2pk.replaced.") }, "\(left)")
    }

    func testTheTagIsNoSecretAndIsTheStoresTag() throws {
        let seed = try NUT13.seed(mnemonic: saved)
        let tag = try XCTUnwrap(StoreSeedTag.tag(seed))
        XCTAssertTrue(CounterStore.isTag(tag))
        let hex = seed.key.withUnsafeBytes { NUT13.hex(Array($0)) }
        XCTAssertFalse(hex.contains(tag), "not part of the seed")
        XCTAssertNotEqual(tag, StoreSeedTag.tag(try NUT13.seed(mnemonic: typedOther)))
    }
}
