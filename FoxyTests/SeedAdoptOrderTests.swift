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
    /// The seed's tag as StoreSeedTag.current knows it without a prompt; nil: not known.
    private var tagKnown: String?
    /// A problem the keychain's write reports after it has written (SeedVault.write's read-back), nil for none.
    private var writeProblem: String?
    /// Reads of the saved seed (each a Face ID or passcode prompt on the phone), and how many came before a delete.
    private var seedReads = 0
    private var seedReadsAtDelete: Int?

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
                self.seedReads += 1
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
                return self.writeProblem
            },
            delete: { [unowned self] in
                if self.seedReadsAtDelete == nil { self.seedReadsAtDelete = self.seedReads }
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
        env.currentTag = { [unowned self] in self.tagKnown }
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
        SeedActions.stepSeedChecked, CounterStore.stepReachParked, SeedActions.stepWritten,
        CounterStore.stepReachDropped, CounterStore.stepCountersMoved, CounterStore.stepIndexMoved,
        SeedActions.stepSetAside, CounterStore.stepBroughtBack, SeedActions.stepMarked, SeedActions.stepRaised,
        SeedActions.stepReached,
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
        for at in [SeedActions.stepSettled, SeedActions.stepDeleted, CounterStore.stepReachDropped, CounterStore.stepCountersMoved,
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
        // exactly {"seed": "<tag>", "files": {name: fingerprint}}, naming the files as they are now
        let tag = try XCTUnwrap(try q.counters.seedTag())
        let record = CounterStore.parseSeedRecord(try Data(contentsOf: q.counters.seedURL))
        XCTAssertEqual(record, .record(tag: tag, files: [
            CounterStore.fileName: try XCTUnwrap(try CounterStore.fingerprint(q.counters.fileURL)),
        ]))
        let object = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(contentsOf: q.counters.seedURL)) as? [String: Any])
        XCTAssertEqual(Set(object.keys), ["seed", "files"])
    }

    /// Review 2026-11-20 C: a seed file that is there and is not a record (cut short, empty, upper-case, too long, a
    /// number) is another seed's: the files are set aside as `unknown` and the saved seed starts afresh. It used to
    /// refuse every counter and lock key for good, and neither adopting nor erasing got out.
    func testASeedFileThatIsNotARecordIsTakenAsAnotherSeedsAndSetAside() throws {
        let tag = try XCTUnwrap(StoreSeedTag.tag(try NUT13.seed(mnemonic: saved)))
        for bad in ["", #"{"seed":5}"#, "not json", #"{"seed":"\#(tag.uppercased())"}"#, #"{"seed":"\#(tag)\#(tag)"}"#,
                    #"{"seed":"0123"}"#, #"{"seed":"\#(tag)","files":7}"#, #"{"seed":"\#(tag)","files":{"x.json":"1"}}"#,
                    String(#"{"seed":"\#(tag)"}"#.prefix(14))] {
            try oldSeedInUse()
            try Data(bad.utf8).write(to: process().counters.seedURL)
            let q = process()
            XCTAssertEqual(try q.counters.seedTag(), CounterStore.unknownTag, bad)
            XCTAssertEqual(reserveStart(q), 0, "\(bad): the saved seed starts afresh")
            XCTAssertEqual(lockStart(q), 0, bad)
            XCTAssertEqual(q.counters.reach(a), 0, bad)
            XCTAssertEqual(try q.counters.seedTag(), tag, "\(bad): the files now name the saved seed")
            let left = try FileManager.default.contentsOfDirectory(atPath: folder.path)
            XCTAssertTrue(left.contains { $0.hasPrefix("foxy-counters.replaced.") && $0.hasSuffix(".unknown.json") }, "\(bad): \(left)")
            XCTAssertTrue(left.contains { $0.hasPrefix("foxy-p2pk.replaced.") && $0.hasSuffix(".unknown.json") }, "\(bad): \(left)")
            XCTAssertEqual(reserveStart(process()), 1, "\(bad): settled")
        }
    }

    /// A seed file there that cannot be read now (before the first unlock: here, no permission) refuses while it
    /// cannot be read, moves nothing, and is read again as soon as it can be, in the same process.
    func testASeedFileThatCannotBeReadNowRefusesOnlyWhileItCannotBe() throws {
        try oldSeedInUse()
        let url = process().counters.seedURL
        XCTAssertEqual(chmod(url.path, 0), 0)
        defer { chmod(url.path, 0o644) }
        let q = process()
        XCTAssertEqual(SeedActions.counterReserve(range(a, 0, 1), env: q.env).error, "the counters could not be read")
        XCTAssertEqual(SeedActions.p2pkReserve(count: 1, env: q.env).error, "the counters could not be read")
        XCTAssertEqual(SeedActions.counterSnapshot(q.env).error, "the counters could not be read")
        XCTAssertEqual(chmod(url.path, 0o644), 0)
        XCTAssertEqual(reserveStart(q), 5_000, "readable again: the same seed's own counters")
        XCTAssertEqual(lockStart(q), 10)
        XCTAssertEqual(q.counters.reach(a), 20_000)
        XCTAssertEqual(reserveStart(process()), 5_001)
    }

    // MARK: An older build's seed change (review 2026-11-20 A1)

    /// An older build at work in the folder (Build 26 or 27 after a downgrade, which TestFlight allows): it knows no
    /// seed file and never touches it. Played here by a store run with the seed file out of the way, put back after.
    private func olderBuild(_ body: (CounterStore) throws -> Void) throws {
        let url = process().counters.seedURL
        let away = root.appendingPathComponent("seed-file-away")
        try FileManager.default.moveItem(at: url, to: away)
        try body(CounterStore(directory: folder))
        try FileManager.default.moveItem(at: away, to: url)
    }

    /// An older build's own set-aside: untagged names stamped with the wall clock's seconds as it moves them (Build 26
    /// and 27's `foxy-counters.replaced.<unix time>.json`), the reach deleted (it knows none).
    private func olderBuildSetsAside(_ store: CounterStore, stamp: Int = Int(Date().timeIntervalSince1970)) throws {
        let fm = FileManager.default
        for (from, to) in [(store.fileURL, "foxy-counters.replaced.\(stamp).json"), (store.p2pkURL, "foxy-p2pk.replaced.\(stamp).json")]
            where fm.fileExists(atPath: from.path) {
            try fm.moveItem(at: from, to: folder.appendingPathComponent(to))
        }
        try? fm.removeItem(at: store.reachURL)
    }

    func testAnOlderBuildsSeedChangeIsTakenForTheSeedSavedNow() throws {
        try oldSeedInUse()
        // the older build: words adopted, raised to what its walk proved, then counted on for weeks
        keychain = typedOther
        try olderBuild { old in
            try olderBuildSetsAside(old)
            _ = try old.raise([a: 900])
            XCTAssertEqual(try old.reserve(a, version: 0, count: 1_100), 900)
            for _ in 0..<7 { _ = try old.p2pkReserve(count: 1) }
        }
        let q = process()
        XCTAssertEqual(reserveStart(q), 2_000, "the seed saved now counts on from where the older build left it")
        XCTAssertEqual(lockStart(q), 7, "and hands out none of its lock keys again")
        XCTAssertEqual(q.counters.reach(a), 0, "no reach of the seed before")
        XCTAssertEqual(try q.counters.seedTag(), StoreSeedTag.tag(try NUT13.seed(mnemonic: typedOther)))
        XCTAssertEqual(reserveStart(process()), 2_001, "settled")
    }

    func testAnOlderBuildsEraseAndNewWalletIsTakenForTheNewWallet() throws {
        try oldSeedInUse()
        keychain = nil
        try olderBuild { old in try olderBuildSetsAside(old) }
        keychain = made
        try olderBuild { old in
            XCTAssertEqual(try old.reserve(a, version: 0, count: 300), 0)
            for _ in 0..<4 { _ = try old.p2pkReserve(count: 1) }
        }
        let q = process()
        XCTAssertEqual(reserveStart(q), 300)
        XCTAssertEqual(lockStart(q), 4)
    }

    /// The older build changed the seed and counted nothing for it: nothing to take; the new seed starts at 0.
    func testAnOlderBuildsSeedChangeWithNothingCountedStartsAfresh() throws {
        try oldSeedInUse()
        keychain = typedOther
        try olderBuild { old in try olderBuildSetsAside(old) }
        let q = process()
        XCTAssertEqual(reserveStart(q), 0)
        XCTAssertEqual(lockStart(q), 0)
    }

    /// The same bytes written again by an older build still read as written: the time is part of the fingerprint.
    func testAnOlderBuildsWriteOfTheSameBytesStillReadsAsChanged() throws {
        try oldSeedInUse()
        let q0 = process()
        let counterBytes = try Data(contentsOf: q0.counters.fileURL)
        keychain = typedOther
        try olderBuild { old in
            try olderBuildSetsAside(old)
            Thread.sleep(forTimeInterval: 0.01)
            try counterBytes.write(to: old.fileURL, options: .atomic)    // B happened to reach A's 5,000
        }
        XCTAssertEqual(reserveStart(process()), 5_000, "B's own 5,000, taken")
    }

    /// A record that did not follow this build's last write (a kill between the two) is brought up to date before a
    /// seed is replaced, so that write is never taken for an older build's after a seed change cut off.
    func testAStaleRecordIsBroughtUpToDateBeforeTheSeedIsReplaced() throws {
        try oldSeedInUse()
        let url = process().counters.seedURL
        let before = try Data(contentsOf: url)
        _ = try process().counters.raise([a: 6_000])                     // the record follows...
        try before.write(to: url)                                         // ...and a kill had lost that
        let p = process(killAt: SeedActions.stepWritten)
        let c = try p.candidates.add(typedOther)
        XCTAssertNil(SeedActions.restoreSecrets(.init(range: range(a, 0, 1_000), candidate: c), env: p.env).error)
        XCTAssertEqual(SeedActions.adopt(c, counters: [a: 900], env: p.env) { true }.text, #"{"adopted":true}"#)
        try restart(SeedActions.stepWritten)
        let q = process()
        XCTAssertTrue(savedSeedIs(typedOther))
        XCTAssertEqual(reserveStart(q), 0, "the old seed's 6,000 set aside, not taken")
        XCTAssertEqual(lockStart(q), 0)
    }

    /// Words adopted with no seed saved (an ERASE cut off after its delete): what was left is set aside before the
    /// write, as seedCreate does, so a cut after the write takes none of it, even beside a record left behind.
    func testAdoptingWithNoSeedSavedSetsTheLeftoversAsideBeforeTheWrite() throws {
        try oldSeedInUse()
        let url = process().counters.seedURL
        let before = try Data(contentsOf: url)
        _ = try process().counters.raise([a: 6_000])
        try before.write(to: url)                                         // the record left behind by a kill
        keychain = nil
        let p = process(killAt: SeedActions.stepWritten)
        let c = try p.candidates.add(typedOther)
        XCTAssertNil(SeedActions.restoreSecrets(.init(range: range(a, 0, 1_000), candidate: c), env: p.env).error)
        XCTAssertEqual(SeedActions.adopt(c, counters: [a: 900], env: p.env) { true }.text, #"{"adopted":true}"#)
        try restart(SeedActions.stepWritten)
        let q = process()
        XCTAssertTrue(savedSeedIs(typedOther))
        XCTAssertEqual(reserveStart(q), 0)
        XCTAssertEqual(lockStart(q), 0)
        XCTAssertEqual(q.counters.reach(a), 0)
    }

    // MARK: A seed that comes back (review 2026-11-20 A3)

    /// A, then B, then A again: A's lock-key index and counters come back from A's own set-aside files, never lower,
    /// and never B's; cut off at any step of the return, the next process agrees.
    func testASeedThatComesBackTakesBackItsOwnIndexAndCountersAtAnyStep() throws {
        for at in [nil] + adoptSteps {
            try oldSeedInUse()
            let p = process()
            let b = try p.candidates.add(typedOther)
            XCTAssertNil(SeedActions.restoreSecrets(.init(range: range(a, 0, 1_000), candidate: b), env: p.env).error)
            XCTAssertEqual(SeedActions.adopt(b, counters: [a: 900], reach: [a: 950], env: p.env) { true }.text, #"{"adopted":true}"#)
            XCTAssertEqual(lockStart(p), 0, "B takes none of A's index")
            for _ in 0..<20 { _ = lockStart(p) }                          // B's index to 21, past A's 10
            XCTAssertEqual(reserveStart(p), 900)
            let q = process(killAt: at)
            let back = try q.candidates.add(saved)
            XCTAssertNil(SeedActions.restoreSecrets(.init(range: range(a, 0, 1_000), candidate: back), env: q.env).error)
            // the page proved less than A had counted: the walk found its last signature lower
            XCTAssertEqual(SeedActions.adopt(back, counters: [a: 300], env: q.env) { true }.text, #"{"adopted":true}"#)
            if let at { try restart(at) }
            let label = at ?? "through"
            let r = process()
            if savedSeedIs(typedOther) {
                XCTAssertEqual(reserveStart(r), 901, "\(label): B keeps its own")
                XCTAssertEqual(lockStart(r), 21, label)
            } else {
                XCTAssertTrue(savedSeedIs(saved), label)
                XCTAssertEqual(reserveStart(r), 5_000, "\(label): A's own counter back, not the page's 300 nor B's")
                XCTAssertEqual(lockStart(r), 10, "\(label): A's own index back, not 0 and not B's 21")
            }
            XCTAssertEqual(try process().counters.p2pkNext(), try r.counters.p2pkNext(), "\(label): settled")
        }
    }

    /// The quote keys' index (`"quote"` in foxy-p2pk.json, Build 33) goes aside and comes back with the lock keys': a seed that
    /// comes back never hands out its own quote keys a second time.
    func testASeedThatComesBackTakesBackItsOwnQuoteIndex() throws {
        try oldSeedInUse()
        let p = process()
        XCTAssertEqual(quoteStart(p), 10, "none made yet: from the lock keys' next")
        for _ in 0..<29 { _ = quoteStart(p) }
        XCTAssertEqual(try p.counters.p2pkNext(), 10, "the lock keys' index untouched")
        let b = try p.candidates.add(typedOther)
        XCTAssertNil(SeedActions.restoreSecrets(.init(range: range(a, 0, 1_000), candidate: b), env: p.env).error)
        XCTAssertEqual(SeedActions.adopt(b, counters: [a: 900], reach: [a: 950], env: p.env) { true }.text, #"{"adopted":true}"#)
        XCTAssertEqual(quoteStart(p), 0, "B takes none of A's quote index")
        let q = process()
        let back = try q.candidates.add(saved)
        XCTAssertNil(SeedActions.restoreSecrets(.init(range: range(a, 0, 1_000), candidate: back), env: q.env).error)
        XCTAssertEqual(SeedActions.adopt(back, counters: [a: 300], env: q.env) { true }.text, #"{"adopted":true}"#)
        let r = process()
        XCTAssertEqual(quoteStart(r), 40, "A's own quote index back, not B's and not the lock keys'")
        XCTAssertEqual(lockStart(r), 10, "and its lock index as before")
    }

    private func quoteStart(_ p: Process, file: StaticString = #filePath, line: UInt = #line) -> UInt64? {
        start(SeedActions.p2pkReserve(count: 1, env: p.env, use: .quote), "quote key", file: file, line: line)
    }

    /// Set aside as `unknown` (no record vouched for them), files are never brought back to any seed.
    func testFilesSetAsideAsUnknownAreNeverBroughtBack() throws {
        try oldSeedInUse()
        try Data("not json".utf8).write(to: process().counters.seedURL)
        let q = process()
        XCTAssertEqual(lockStart(q), 0)
        XCTAssertEqual(reserveStart(q), 0)
        // the same seed adopted again: still nothing of the unknown files
        let back = try q.candidates.add(saved)
        XCTAssertNil(SeedActions.restoreSecrets(.init(range: range(a, 0, 1_000), candidate: back), env: q.env).error)
        XCTAssertEqual(SeedActions.adopt(back, env: q.env) { true }.text, #"{"adopted":false,"same":true}"#)
        XCTAssertEqual(lockStart(process()), 1)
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

    // MARK: Review 2026-11-20, round 2

    /// The record's tag and the folder's names, for the checks below.
    private func tag(_ words: String) throws -> String { try XCTUnwrap(StoreSeedTag.tag(try NUT13.seed(mnemonic: words))) }
    private func names() -> [String] { ((try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []).sorted() }

    /// An adoption cut off after its write, then (a downgrade) an older build that hands out one lock key for the new
    /// seed and changes no seed: nothing says a seed change began, so the files are another seed's: the counters set
    /// aside under the old seed's tag, the index too (it descends from the old seed's, so it is that seed's or higher),
    /// and the new seed starts fresh (R2-1). The old seed, back, has all of its own again.
    func testR2_1_aCutAdoptionThenAnOlderBuildsLockKeyTakesNoneOfTheOldSeedsCounters() throws {
        try oldSeedInUse()
        let p = process(killAt: SeedActions.stepWritten)
        let c = try p.candidates.add(typedOther)
        XCTAssertEqual(SeedActions.adopt(c, env: p.env) { true }.text, #"{"adopted":true}"#)
        try restart(SeedActions.stepWritten)
        try olderBuild { old in XCTAssertEqual(try old.p2pkReserve(count: 1), 10) }   // B's request, locked to index 10
        let q = process()
        XCTAssertTrue(savedSeedIs(typedOther))
        XCTAssertEqual(reserveStart(q), 0, "B never counts on from A's 5,000")
        XCTAssertEqual(lockStart(q), 0, "B counts on from none of A's indices (the older build's key at 10 may come again: privacy, no loss)")
        let a = try tag(saved)
        XCTAssertTrue(names().contains { $0.hasPrefix("foxy-counters.replaced.") && $0.hasSuffix(".\(a).json") }, "\(names())")
        // A again: its own counter and an index no lower than its own
        let back = try q.candidates.add(saved)
        XCTAssertEqual(SeedActions.adopt(back, env: q.env) { true }.text, #"{"adopted":true}"#)
        let r = process()
        XCTAssertEqual(reserveStart(r), 5_000)
        XCTAssertEqual(lockStart(r), 11, "A's 10 or higher: the older build's 11 counted on from it")
    }

    /// The same with no older build: nothing changed, everything set aside under A, B fresh.
    func testR2_1_aCutAdoptionWithNoOlderBuildSetsEverythingAside() throws {
        try oldSeedInUse()
        let p = process(killAt: SeedActions.stepWritten)
        let c = try p.candidates.add(typedOther)
        XCTAssertEqual(SeedActions.adopt(c, env: p.env) { true }.text, #"{"adopted":true}"#)
        try restart(SeedActions.stepWritten)
        let q = process()
        XCTAssertEqual(reserveStart(q), 0)
        XCTAssertEqual(lockStart(q), 0)
    }

    /// The older build's own hole: its adoption cut off between its write and its set-aside, then counting for the new
    /// seed on the old seed's files. No set-aside of its own, so no sign of a seed change: set aside, not taken. The
    /// new seed starts at 0 (too low, which loses nothing), its lock-key index too.
    func testAnOlderBuildsOwnCutSeedChangeIsSetAsideNotTaken() throws {
        try oldSeedInUse()
        keychain = typedOther
        try olderBuild { old in
            XCTAssertEqual(try old.reserve(a, version: 0, count: 5), 5_000)
            XCTAssertEqual(try old.p2pkReserve(count: 1), 10)
        }
        let q = process()
        XCTAssertEqual(reserveStart(q), 0)
        XCTAssertEqual(lockStart(q), 0)
    }

    /// An older build's set-aside stamped before this build last wrote the record is not a seed change since: a file
    /// of Build 26's, left from long ago, does not make a cut adoption's files the new seed's.
    func testAnOldUntaggedSetAsideFromBeforeTheRecordIsNoSignOfASeedChange() throws {
        try oldSeedInUse()
        try Data(#"{"009a1f293253e41e":7}"#.utf8).write(to: folder.appendingPathComponent("foxy-counters.replaced.1700000000.json"))
        let p = process(killAt: SeedActions.stepWritten)
        let c = try p.candidates.add(typedOther)
        XCTAssertEqual(SeedActions.adopt(c, env: p.env) { true }.text, #"{"adopted":true}"#)
        try restart(SeedActions.stepWritten)
        try olderBuild { old in _ = try old.p2pkReserve(count: 1) }
        XCTAssertEqual(reserveStart(process()), 0)
    }

    /// An older build's set-aside of the files exactly as the record names them is the record's seed's: named for it,
    /// and brought back when that seed returns (Build 27 A→B, then this build B→A; and Build 27 A→B→A).
    func testAnOlderBuildsSetAsideOfTheRecordsFilesIsBroughtBackForThatSeed() throws {
        try oldSeedInUse()
        keychain = typedOther
        try olderBuild { old in
            try olderBuildSetsAside(old)
            XCTAssertEqual(try old.reserve(a, version: 0, count: 3), 0)
        }
        let q = process()
        XCTAssertEqual(reserveStart(q), 3, "B's own, taken")
        let back = try q.candidates.add(saved)
        XCTAssertEqual(SeedActions.adopt(back, env: q.env) { true }.text, #"{"adopted":true}"#)
        let r = process()
        XCTAssertEqual(reserveStart(r), 5_000, "A's own, from the older build's set-aside")
        XCTAssertEqual(lockStart(r), 10)
        // the older build alone, A→B→A: this build finds A saved and A's files aside, untagged
        try oldSeedInUse()
        keychain = typedOther
        try olderBuild { old in try olderBuildSetsAside(old, stamp: Int(Date().timeIntervalSince1970)) }
        keychain = saved
        try olderBuild { old in try olderBuildSetsAside(old, stamp: Int(Date().timeIntervalSince1970) + 1) }
        let s = process()
        XCTAssertEqual(reserveStart(s), 5_000)
        XCTAssertEqual(lockStart(s), 10)
    }

    /// R2-2 (M2): an ERASE cut off after its delete, then the same words restored with no seed saved, cut off after
    /// the write: the files were set aside under the seed's own tag, and the record already names it; the same-tag
    /// branch brings them back.
    func testR2_2_aCutEraseThenTheSameWordsCutAfterTheWriteTakeBackTheirOwn() throws {
        try oldSeedInUse()
        let w = process(killAt: SeedActions.stepDeleted)
        XCTAssertEqual(SeedActions.wipe(w.env).text, #"{"created":true,"wiped":true}"#)
        try restart(SeedActions.stepDeleted)
        XCTAssertNil(keychain)
        killedAt = nil
        let p = process(killAt: SeedActions.stepWritten)
        let c = try p.candidates.add(saved)
        XCTAssertEqual(SeedActions.adopt(c, env: p.env) { true }.text, #"{"adopted":true}"#)
        try restart(SeedActions.stepWritten)
        let q = process()
        XCTAssertTrue(savedSeedIs(saved))
        XCTAssertEqual(reserveStart(q), 5_000)
        XCTAssertEqual(lockStart(q), 10)
        XCTAssertEqual(reserveStart(process()), 5_001, "settled")
    }

    /// M2 (ii): a write whose record did not follow it, then a normal ERASE: settled first, so the set-aside names the
    /// seed, and the seed restored later takes its counters back.
    func testAnEraseAfterAStaleRecordSetsTheFilesAsideUnderTheSeedsTag() throws {
        try oldSeedInUse()
        let url = process().counters.seedURL
        let before = try Data(contentsOf: url)
        _ = try process().counters.raise([a: 6_000])
        try before.write(to: url)                                         // a kill lost the record's follow
        tagKnown = try tag(saved)                                         // StoreSeedTag.current, no prompt
        XCTAssertEqual(SeedActions.wipe(process().env).text, #"{"created":true,"wiped":true}"#)
        tagKnown = nil
        let a = try tag(saved)
        XCTAssertTrue(names().contains { $0.hasPrefix("foxy-counters.replaced.") && $0.hasSuffix(".\(a).json") }, "\(names())")
        XCTAssertFalse(names().contains { $0.hasSuffix(".unknown.json") }, "\(names())")
        let q = process()
        let back = try q.candidates.add(saved)
        XCTAssertEqual(SeedActions.adopt(back, env: q.env) { true }.text, #"{"adopted":true}"#)
        XCTAssertEqual(reserveStart(process()), 6_000)
    }

    /// L1: a lock-key index that will not move at A→B: its value copied aside under A, the file deleted, B fresh; A
    /// back takes its index back. Where it can be neither moved nor deleted, it is written back to 0.
    func testAnIndexThatWillNotMoveIsCopiedAsideAndTheNewSeedStartsFresh() throws {
        for deletable in [true, false] {
            try oldSeedInUse()
            let p = process()
            p.counters.moveFile = { from, to in
                if from.lastPathComponent == CounterStore.p2pkFileName { throw CocoaError(.fileWriteNoPermission) }
                try FileManager.default.moveItem(at: from, to: to)
            }
            if !deletable {
                p.counters.removeFile = { url in
                    if url.lastPathComponent == CounterStore.p2pkFileName { throw CocoaError(.fileWriteNoPermission) }
                    try FileManager.default.removeItem(at: url)
                }
            }
            let c = try p.candidates.add(typedOther)
            XCTAssertEqual(SeedActions.adopt(c, env: p.env) { true }.text, #"{"adopted":true}"#)
            XCTAssertEqual(lockStart(p), 0, "deletable \(deletable): B starts fresh")
            let q = process()
            XCTAssertEqual(SeedActions.adopt(try q.candidates.add(saved), env: q.env) { true }.text, #"{"adopted":true}"#)
            XCTAssertEqual(lockStart(process()), 10, "deletable \(deletable): A's own index back")
        }
    }

    /// L2: a set-aside number near the top (planted, or a broken file) is not brought back: the seed keeps counting.
    func testASetAsideNumberNearTheTopIsNotBroughtBack() throws {
        try oldSeedInUse()
        let p = process()
        XCTAssertEqual(SeedActions.adopt(try p.candidates.add(typedOther), env: p.env) { true }.text, #"{"adopted":true}"#)
        let t = try tag(saved)
        let one = "01" + String(repeating: "ab", count: 32)
        for (name, body) in [("foxy-counters.replaced.1.\(t).json", #"{"\#(a)":2147483647,"\#(one)":9007199254740992}"#),
                             ("foxy-p2pk.replaced.1.\(t).json", #"{"next":2147483648}"#),
                             ("foxy-counters.replaced.2.\(t).json", #"{"\#(a)":\#((UInt64(1) << 31) - CounterStore.bringBackMargin + 1)}"#)] {
            try Data(body.utf8).write(to: folder.appendingPathComponent(name))
        }
        let q = process()
        XCTAssertEqual(SeedActions.adopt(try q.candidates.add(saved), env: q.env) { true }.text, #"{"adopted":true}"#)
        let r = process()
        XCTAssertEqual(reserveStart(r), 5_000, "A's own, not a planted top")
        XCTAssertEqual(lockStart(r), 10)
        XCTAssertNil(SeedActions.counterReserve(range(one, 0, 1), env: r.env).error, "a 01 keyset still counts")
        // a number just inside the bound is brought back: it leaves the seed 2^20 counters
        try Data(#"{"\#(a)":\#((UInt64(1) << 31) - CounterStore.bringBackMargin)}"#.utf8)
            .write(to: folder.appendingPathComponent("foxy-counters.replaced.3.\(t).json"))
        let s = process()
        XCTAssertEqual(SeedActions.adopt(try s.candidates.add(typedOther), env: s.env) { true }.text, #"{"adopted":true}"#)
        XCTAssertEqual(SeedActions.adopt(try s.candidates.add(saved), env: s.env) { true }.text, #"{"adopted":true}"#)
        XCTAssertEqual(reserveStart(process()), (UInt64(1) << 31) - CounterStore.bringBackMargin)
    }

    /// L4: words moved in with no seed saved (seedMigrate) set the leftovers aside before the write, so the words
    /// written never count on from them: here files no record names (an older build's, left by its cut ERASE), which
    /// the first use would otherwise take for the words; and files the record names, set aside under its tag.
    func testAMigrationSetsTheLeftoversAsideBeforeItsWrite() throws {
        try oldSeedInUse()
        try FileManager.default.removeItem(at: process().counters.seedURL)
        keychain = nil                                                    // an ERASE cut off after its delete
        var m = process()
        m.env.migrationWindowOpen = { true }
        XCTAssertEqual(SeedActions.migrate(typedOther, env: m.env) { true }.text, #"{"migrated":true}"#)
        m = process()
        XCTAssertEqual(reserveStart(m), 0, "no record: the leftovers are not taken for the migrated words")
        XCTAssertEqual(lockStart(m), 0)
        try oldSeedInUse()
        keychain = nil
        var p = process()
        p.env.migrationWindowOpen = { true }
        XCTAssertEqual(SeedActions.migrate(typedOther, env: p.env) { true }.text, #"{"migrated":true}"#)
        XCTAssertTrue(savedSeedIs(typedOther))
        p = process()
        XCTAssertEqual(reserveStart(p), 0)
        XCTAssertEqual(lockStart(p), 0)
        XCTAssertTrue(names().contains { $0.hasSuffix(".\(try! tag(saved)).json") }, "\(names())")
    }

    // MARK: Round 3 (review 2026-11-20): ERASE is never refused over counters, and asks for nothing more

    /// L-a: the settle before ERASE fails (the record cannot be written, as on a full disk; a counter file that cannot
    /// be read): logged, and the ERASE goes on; what it cannot vouch for is set aside as `unknown`.
    func testAnEraseIsNeverRefusedOverTheCounters() throws {
        for how in ["record unwritable", "counter file unreadable"] {
            try oldSeedInUse()
            let store = process().counters
            let before = try Data(contentsOf: store.seedURL)
            _ = try process().counters.raise([a: 6_000])
            try before.write(to: store.seedURL)                           // a stale record: the settle must write it
            let locked = how == "record unwritable" ? store.seedURL : store.fileURL
            if how == "record unwritable" {
                XCTAssertEqual(chflags(locked.path, UInt32(UF_IMMUTABLE)), 0)
            } else {
                XCTAssertEqual(chmod(locked.path, 0), 0)
            }
            tagKnown = try tag(saved)
            let reply = SeedActions.wipe(process().env)
            tagKnown = nil
            _ = chflags(locked.path, 0)
            _ = chmod(locked.path, 0o644)
            XCTAssertEqual(reply.text, #"{"created":true,"wiped":true}"#, "\(how): \(reply.error ?? "")")
            XCTAssertTrue(savedSeedIs(made), how)
            XCTAssertEqual(reserveStart(process()), 0, "\(how): the new seed counts from nothing")
        }
    }

    /// L-b: the settle uses the tag known without a prompt; not known, it is skipped and the seed is not read for it.
    func testAnEraseReadsNoSeedToSettleTheCounters() throws {
        try oldSeedInUse()
        seedReads = 0
        seedReadsAtDelete = nil
        tagKnown = nil
        XCTAssertEqual(SeedActions.wipe(process().env).text, #"{"created":true,"wiped":true}"#)
        XCTAssertEqual(seedReadsAtDelete, 0, "no seed read before the delete")
        try oldSeedInUse()
        seedReads = 0
        seedReadsAtDelete = nil
        tagKnown = try tag(saved)
        XCTAssertEqual(SeedActions.wipe(process().env).text, #"{"created":true,"wiped":true}"#)
        tagKnown = nil
        XCTAssertEqual(seedReadsAtDelete, 0, "settled by the tag, with no seed read")
    }

    /// H1-bis: a write that reported a problem with the keychain unable to say what it holds is answered as a write
    /// ("the seed was replaced, but"), never as a refusal before it; the refusals before the write are the list the
    /// page knows, word for word.
    func testAWriteTheKeychainCannotVouchForIsAnsweredAsReplaced() throws {
        try oldSeedInUse()
        writeProblem = SeedVault.unknownOutcome + "it did not read back"
        let p = process()
        let c = try p.candidates.add(typedOther)
        let reply = SeedActions.adopt(c, env: p.env) { true }
        writeProblem = nil
        XCTAssertEqual(reply.error, "the seed was replaced, but the keychain could not say so (it did not read back)")
        XCTAssertTrue(reply.error?.hasPrefix("the seed was replaced, but") == true)
        XCTAssertFalse(SeedActions.adoptRefusedBeforeWrite.contains(reply.error ?? ""))
        // the old seed's files are still named for it: the new seed's first use sets them aside, the old one's are kept
        XCTAssertTrue(savedSeedIs(typedOther))
        XCTAssertEqual(reserveStart(process()), 0)
        // a problem with another seed read back there is passed on as it is (not written)
        try oldSeedInUse()
        writeProblem = "the keychain refused the write"
        let q = process()
        let c2 = try q.candidates.add(typedOther)
        XCTAssertEqual(SeedActions.adopt(c2, env: q.env) { true }.error, "the keychain refused the write")
        writeProblem = nil
    }

    func testEveryRefusalBeforeTheWriteIsOnThePagesList() throws {
        try oldSeedInUse()
        var p = process()
        let before = SeedActions.adoptRefusedBeforeWrite
        XCTAssertTrue(before.contains(SeedActions.adopt("nobody", env: p.env) { true }.error ?? "-"), "unknown candidate")
        var c = try p.candidates.add(typedOther)
        XCTAssertTrue(before.contains(SeedActions.adopt(c, env: p.env) { false }.error ?? "-"), "the person's No")
        p = process()
        c = try p.candidates.add(typedOther)
        p.env.savedSeed = { .failed }
        XCTAssertTrue(before.contains(SeedActions.adopt(c, env: p.env) { true }.error ?? "-"), "the seed not read")
        // a counter file that cannot be read stops the settle before the write
        p = process()
        c = try p.candidates.add(typedOther)
        let store = process().counters
        let stale = try Data(contentsOf: store.seedURL)
        _ = try process().counters.raise([a: 6_000])
        try stale.write(to: store.seedURL)
        XCTAssertEqual(chmod(store.fileURL.path, 0), 0)
        let unreadable = SeedActions.adopt(c, env: p.env) { true }.error ?? "-"
        _ = chmod(store.fileURL.path, 0o644)
        XCTAssertTrue(before.contains(unreadable), unreadable)
        XCTAssertTrue(savedSeedIs(saved), "nothing written")
    }

    /// L-d: an older build's set-aside stamped more than a day past the clock is no sign of a seed change since the
    /// record: the files are set aside (the safe side), not taken for the seed saved now. Within a day, it is a sign.
    func testAnOlderBuildsStampFarInTheFutureIsNoSignOfASeedChange() throws {
        for (ahead, taken) in [(0, true), (CounterStore.futureSlack - 60, true), (2 * CounterStore.futureSlack, false)] {
            try oldSeedInUse()
            // the older build counts on for the saved seed (the files no longer as the record names them), then changes seed
            try olderBuild { old in
                _ = try old.raise([a: 6_000])
                try olderBuildSetsAside(old, stamp: Int(Date().timeIntervalSince1970) + Int(ahead))
            }
            keychain = typedOther
            try olderBuild { old in XCTAssertEqual(try old.reserve(a, version: 0, count: 300), 0) }
            XCTAssertEqual(reserveStart(process()), taken ? 300 : 0, "stamp \(ahead) s ahead")
        }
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
