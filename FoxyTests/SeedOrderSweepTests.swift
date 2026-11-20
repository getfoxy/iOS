import XCTest
@testable import Foxy

/// Sequences of seed and counter events, each cut off at every file operation or not at all, then two fresh processes
/// that reserve a counter and a lock key for the seed saved (docs/SEED-ADOPT-ORDER.md, "Any kill leaves one seed with
/// its own counters"). The red team's sweeps (Local/reports/redteam-2026-11-20/seed-order-round2 and -round3, SeqSweep
/// and Round3Sweep), brought into the repository after Android's catch-up review 2 (M2) found a counter crossing in
/// four events that pairs and triples never reach.
///
/// Oracle, per seed (A, B, C):
/// - end: the end of what was handed out (answered) for it, by any build;
/// - bound: the most its own files could hold: end plus every reservation tried for it (cut off or not).
/// A reserve answering below end is REUSE (a lock key or counter handed out again: privacy, or outputs the mint refuses
/// as signed; no money lost); above bound is CROSS (counted on from another seed's numbers: a counter there is money a
/// restore from the words may not find); a refusal in a fresh process with a seed saved is BRICK.
///
/// Events named "old…" play an older build (Build 26 and 27, after a downgrade TestFlight allows) at the file level:
/// no record, untagged set-aside names stamped with the clock, the counter and index files written by a temporary file
/// renamed, the keychain written before the set-aside. Every "old" event and every kill can happen on a phone; the rule
/// is BRICK never, REUSE and a lock-key CROSS only after an older build's event (an older build cannot be made to
/// follow the record, and the scheme errs to "too low" wherever it cannot tell), and a counter CROSS never, except the
/// older build's own hole: two older-build events, one cut right after its keychain write, and none of this build's
/// from the first of them on (`judge`).
///
/// The saved seed's tag is known without a prompt (StoreSeedTag.current), as the app knows it.
///
/// The traced sequence and the four-event sample (3,000 sequences, FOXY_SEED_SWEEP_FOUR to change it, and its random
/// seed in hex, FOXY_SEED_SWEEP_SEED) run every time;
/// the full pairs and the triples from a stale record (about fifteen minutes on a Mac) with FOXY_SEED_SWEEP=1:
///
///     FOXY_SEED_SWEEP=1 swift test --package-path tools/nativetests --filter SeedOrderSweepTests
///
/// Runs in FoxyTests and in tools/nativetests.
final class SeedOrderSweepTests: XCTestCase {
    static let aWords = "legal winner thank year wave sausage worth useful legal winner thank yellow"
    static let bWords = "ozone drill grab fiber curtain grace pudding thank cruise elder eight picnic"
    static let cWords = "letter advice cage absurd amount doctor acoustic avoid letter advice cage above"
    static let words = ["A": aWords, "B": bWords, "C": cWords]
    let ks = CounterRulesTests.aliases[0]

    private var root: URL!
    private var folder: URL { root.appendingPathComponent("counters") }
    private var shot: URL { root.appendingPathComponent("killed") }
    private var suite: String!
    private var defaults: UserDefaults!
    private var wordlist: [String] = []
    /// The keychain's words: they outlive a process, as the keychain does.
    private var keychain: String?

    override func setUpWithError() throws {
        root = FileManager.default.temporaryDirectory.appendingPathComponent("seed-order-sweep-" + UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        suite = "foxy.tests.seed-order-sweep.\(UUID().uuidString)"
        defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        wordlist = try XCTUnwrap(BIP39.wordlist(try Data(contentsOf: repoRoot().appendingPathComponent("Foxy/Keychain/bip39-english.txt"))))
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: root)
        UserDefaults().removePersistentDomain(forName: suite)
    }

    // MARK: The kill: every file operation, every step, the keychain's write and delete

    private var ops: [String] = []
    private var killAt: Int?
    private var killedLabel: String?
    private var keychainAtKill: String??

    private func observe(_ label: String) {
        ops.append(label)
        guard let k = killAt, ops.count == k, killedLabel == nil else { return }
        killedLabel = label
        keychainAtKill = .some(keychain)
        try? FileManager.default.removeItem(at: shot)
        if FileManager.default.fileExists(atPath: folder.path) {
            try! FileManager.default.copyItem(at: folder, to: shot)
        } else {
            try! FileManager.default.createDirectory(at: shot, withIntermediateDirectories: true)
        }
    }

    private final class Process {
        let counters: CounterStore
        let candidates = SeedCandidates()
        var env: SeedEnvironment!
        init(_ folder: URL) { counters = CounterStore(directory: folder) }
    }

    /// One run of the app over the folder, as a new process has it. `observed`: every operation is counted (and may be
    /// where the process dies).
    private func process(observed: Bool = false) -> Process {
        let p = Process(folder)
        p.counters.syncs = false
        if observed {
            p.counters.step = { [unowned self] in self.observe("cs:" + $0) }
            p.counters.fileOp = { [unowned self] in self.observe("op:" + $0) }
            p.counters.moveFile = { [unowned self] from, to in
                try FileManager.default.moveItem(at: from, to: to)
                self.observe("op:moved:" + from.lastPathComponent + "->" + to.lastPathComponent)
            }
            p.counters.removeFile = { [unowned self] url in
                try FileManager.default.removeItem(at: url)
                self.observe("op:removed:" + url.lastPathComponent)
            }
        }
        let candidates = p.candidates
        let words = wordlist
        var env = SeedEnvironment(
            savedSeed: { [unowned self] in
                guard let w = self.keychain else { return .absent }
                guard let seed = try? NUT13.seed(mnemonic: w) else { return .failed }
                return .found(seed)
            },
            write: { [unowned self] w, replace, keep, confirm in
                if let current = self.keychain, current != w {
                    guard replace else { return "A different seed is already saved on this phone. Foxy did not replace it." }
                    guard confirm() else { return "The saved seed was not replaced." }
                }
                self.keychain = w
                if observed { self.observe("keychainWritten") }
                candidates.forgetAll(except: keep)
                return nil
            },
            delete: { [unowned self] in
                self.keychain = nil
                if observed { self.observe("keychainDeleted") }
                return true
            },
            counters: p.counters,
            candidates: candidates,
            wordlist: { words },
            generate: { _ in Self.cWords },
            migrationWindowOpen: { false },
            closeMigrationWindow: { _ in },
            defaults: defaults)
        if observed { env.step = { [unowned self] in self.observe("sa:" + $0) } }
        // StoreSeedTag.current: the saved seed's tag known without a prompt, as the app knows it from its keychain note
        // (ERASE settles with it; with it unknown, a write cut before its rename then an ERASE sets the counters aside
        // as `unknown`, the documented limit, and the seed restored later restarts its counters lower)
        env.currentTag = { [unowned self] in self.keychain.map { self.tag($0) } }
        p.env = env
        return p
    }

    // MARK: The ledger and the folder between events

    private struct Ledger: Equatable { var cEnd: UInt64 = 0; var cBound: UInt64 = 0; var lEnd: UInt64 = 0; var lBound: UInt64 = 0 }
    private struct State { var dir: URL; var keychain: String?; var ledger: [String: Ledger]; var imported: Bool }
    private var ledger: [String: Ledger] = [:]
    private var snapN = 0
    private var violations: [String] = []
    private var ctx = ""

    private func snap() -> State {
        snapN += 1
        let d = root.appendingPathComponent("snap\(snapN)")
        if FileManager.default.fileExists(atPath: folder.path) { try! FileManager.default.copyItem(at: folder, to: d) }
        else { try! FileManager.default.createDirectory(at: d, withIntermediateDirectories: true) }
        return State(dir: d, keychain: keychain, ledger: ledger, imported: defaults.bool(forKey: CounterStore.importedKey))
    }

    private func load(_ s: State) {
        try? FileManager.default.removeItem(at: folder)
        try! FileManager.default.copyItem(at: s.dir, to: folder)
        keychain = s.keychain
        ledger = s.ledger
        defaults.set(s.imported, forKey: CounterStore.importedKey)
    }

    private func drop(_ s: State) { try? FileManager.default.removeItem(at: s.dir) }

    private var tags: [String: String] = [:]

    private func tag(_ words: String) -> String {
        if let t = tags[words] { return t }
        let t = StoreSeedTag.tag(try! NUT13.seed(mnemonic: words))!
        tags[words] = t
        return t
    }

    private var saved: String? {
        guard let k = keychain else { return nil }
        return Self.words.first { $0.value == k }?.key
    }

    private func other() -> String { saved == "A" ? "B" : "A" }

    private func touch(_ s: String) { if ledger[s] == nil { ledger[s] = Ledger() } }

    private static func start(_ r: SeedReply) -> UInt64? {
        guard r.error == nil, let t = r.text, let o = try? JSONSerialization.jsonObject(with: Data(t.utf8)) as? [String: Any],
              let n = o["start"] as? NSNumber else { return nil }
        return n.uint64Value
    }

    private func reserve(_ p: Process, count: Int) -> SeedReply {
        SeedActions.counterReserve(.init(keysetId: ks, version: NUT13.keysetVersion(ks) ?? 0, start: 0, count: count), env: p.env)
    }

    private func lock(_ p: Process) -> SeedReply { SeedActions.p2pkReserve(count: 1, env: p.env) }

    private func check(_ s: String, counter v: UInt64) {
        let l = ledger[s] ?? Ledger()
        if v < l.cEnd { violations.append("REUSE counter \(s): \(v) < \(l.cEnd)  [\(ctx)]") }
        if v > max(l.cBound, l.cEnd) { violations.append("CROSS counter \(s): \(v) > bound \(l.cBound)  [\(ctx)]") }
    }

    private func check(_ s: String, lock v: UInt64) {
        let l = ledger[s] ?? Ledger()
        if v < l.lEnd { violations.append("REUSE lock \(s): \(v) < \(l.lEnd)  [\(ctx)]") }
        if v > max(l.lBound, l.lEnd) { violations.append("CROSS lock \(s): \(v) > bound \(l.lBound)  [\(ctx)]") }
    }

    // MARK: Events: this build's

    private typealias Event = (name: String, run: (Process) -> Void)

    private func evReserve(_ p: Process) {
        guard let s = saved else { return }
        touch(s)
        ledger[s]!.cBound = max(ledger[s]!.cBound, ledger[s]!.cEnd) + 5
        if let v = Self.start(reserve(p, count: 5)), killedLabel == nil { check(s, counter: v); ledger[s]!.cEnd = max(ledger[s]!.cEnd, v + 5) }
    }

    private func evLock(_ p: Process) {
        guard let s = saved else { return }
        touch(s)
        ledger[s]!.lBound = max(ledger[s]!.lBound, ledger[s]!.lEnd) + 1
        if let v = Self.start(lock(p)), killedLabel == nil { check(s, lock: v); ledger[s]!.lEnd = max(ledger[s]!.lEnd, v + 1) }
    }

    private func evAdvance(_ p: Process) {
        guard let s = saved else { return }
        touch(s)
        let to = ledger[s]!.cEnd + 50
        ledger[s]!.cBound = max(ledger[s]!.cBound, to)
        let r = SeedActions.counterAdvance(.init(keysetId: ks, next: to), env: p.env)
        if r.error == nil, killedLabel == nil { ledger[s]!.cEnd = max(ledger[s]!.cEnd, to) }
    }

    private func evImport(_ p: Process) {
        guard let s = saved else { return }
        touch(s)
        let to = ledger[s]!.cEnd + 70
        ledger[s]!.cBound = max(ledger[s]!.cBound, to)
        let r = SeedActions.countersImport([ks: to], env: p.env)
        if r.error == nil, killedLabel == nil { ledger[s]!.cEnd = max(ledger[s]!.cEnd, to) }
    }

    private func evAdopt(_ p: Process) {
        guard let c = try? p.candidates.add(Self.words[other()]!) else { return }
        _ = SeedActions.adopt(c, env: p.env, confirmReplace: { true })
    }

    private func evWipe(_ p: Process) { _ = SeedActions.wipe(p.env) }
    private func evCreate(_ p: Process) { _ = SeedActions.create(p.env) }

    // MARK: Events: an older build's, at the file level

    /// 0: the clock as it is (after the record); -1: set back an hour since the record; 2: the record file's own second.
    private var stampMode = 0

    private func recordSecond() -> Int? {
        var st = stat()
        return lstat(folder.appendingPathComponent(CounterStore.seedFileName).path, &st) == 0 ? Int(st.st_mtimespec.tv_sec) : nil
    }

    private func oldMoveAside(onlyIfCounters: Bool = false) {
        let fm = FileManager.default
        var stamp = Int(Date().timeIntervalSince1970) + snapN * 7   // distinct names
        if stampMode != 0, let r = recordSecond() { stamp = stampMode == -1 ? r - 3600 - snapN : r }
        while fm.fileExists(atPath: folder.appendingPathComponent("foxy-counters.replaced.\(stamp).json").path)
            || fm.fileExists(atPath: folder.appendingPathComponent("foxy-p2pk.replaced.\(stamp).json").path) { stamp += 1 }
        let c = folder.appendingPathComponent(CounterStore.fileName), i = folder.appendingPathComponent(CounterStore.p2pkFileName)
        if onlyIfCounters {   // Build 27's create: sets aside only a counter file with counters in it
            let d = (try? Data(contentsOf: c)).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
            if d.isEmpty { return }
        }
        if fm.fileExists(atPath: c.path) {
            try! fm.moveItem(at: c, to: folder.appendingPathComponent("foxy-counters.replaced.\(stamp).json"))
            observe("old:countersMoved")
        }
        if fm.fileExists(atPath: i.path) {
            try! fm.moveItem(at: i, to: folder.appendingPathComponent("foxy-p2pk.replaced.\(stamp).json"))
            observe("old:indexMoved")
        }
        let r = folder.appendingPathComponent(CounterStore.reachFileName)
        if fm.fileExists(atPath: r.path) { try! fm.removeItem(at: r); observe("old:reachRemoved") }
    }

    private func oldWrite(_ object: [String: Any], _ file: String) {
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let url = folder.appendingPathComponent(file), tmp = folder.appendingPathComponent(".\(file).old.tmp")
        try! JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]).write(to: tmp)
        observe("old:tmp:" + file)
        _ = rename(tmp.path, url.path)
        observe("old:renamed:" + file)
    }

    private func oldRead(_ file: String) -> [String: Any] {
        guard let d = try? Data(contentsOf: folder.appendingPathComponent(file)) else { return [:] }
        return (try? JSONSerialization.jsonObject(with: d) as? [String: Any]) ?? [:]
    }

    private func evOldAdopt(_ p: Process) {
        keychain = Self.words[other()]
        observe("old:keychainWritten")
        oldMoveAside()
    }

    private func evOldReserve(_ p: Process) {
        guard let s = saved else { return }
        touch(s)
        var c = oldRead(CounterStore.fileName)
        let v = (c[ks] as? NSNumber)?.uint64Value ?? 0
        ledger[s]!.cBound = max(ledger[s]!.cBound, ledger[s]!.cEnd, v) + 5
        c[ks] = NSNumber(value: v + 5)
        oldWrite(c, CounterStore.fileName)
        if killedLabel == nil { ledger[s]!.cEnd = max(ledger[s]!.cEnd, v + 5) }
    }

    private func evOldLock(_ p: Process) {
        guard let s = saved else { return }
        touch(s)
        let v = (oldRead(CounterStore.p2pkFileName)["next"] as? NSNumber)?.uint64Value ?? 0
        ledger[s]!.lBound = max(ledger[s]!.lBound, ledger[s]!.lEnd, v) + 1
        oldWrite(["next": NSNumber(value: v + 1)], CounterStore.p2pkFileName)
        if killedLabel == nil { ledger[s]!.lEnd = max(ledger[s]!.lEnd, v + 1) }
    }

    /// ERASE and a new wallet: delete, set aside, write C.
    private func evOldWipe(_ p: Process) {
        keychain = nil
        observe("old:keychainDeleted")
        oldMoveAside()
        keychain = Self.cWords
        observe("old:keychainWritten")
    }

    /// Build 26/27's ERASE as its code runs: delete, set aside both, then create, which sets aside again only a counter
    /// file with counters in it, then writes C.
    private func evOldWipe27(_ p: Process) {
        keychain = nil
        observe("old:keychainDeleted")
        oldMoveAside()
        oldMoveAside(onlyIfCounters: true)
        keychain = Self.cWords
        observe("old:keychainWritten")
    }

    /// Its create where no seed is saved (after an ERASE cut off after its delete), and its migrate there.
    private func evOldCreate(_ p: Process) {
        guard keychain == nil else { return }
        oldMoveAside(onlyIfCounters: true)
        keychain = Self.cWords
        observe("old:keychainWritten")
    }

    private func evOldMigrate(_ p: Process) {
        guard keychain == nil else { return }
        keychain = Self.bWords
        observe("old:keychainWritten")
    }

    private func clocked(_ mode: Int, _ body: @escaping (Process) -> Void) -> (Process) -> Void {
        { [unowned self] p in self.stampMode = mode; body(p); self.stampMode = 0 }
    }

    private var events: [Event] {
        [("res", evReserve), ("lock", evLock), ("adv", evAdvance), ("imp", evImport), ("adopt", evAdopt),
         ("wipe", evWipe), ("create", evCreate), ("oldAdopt", evOldAdopt), ("oldRes", evOldReserve),
         ("oldLock", evOldLock), ("oldWipe", evOldWipe),
         ("oldAdoptBack", clocked(-1, evOldAdopt)), ("oldAdoptTie", clocked(2, evOldAdopt)),
         ("oldWipeBack", clocked(-1, evOldWipe)), ("oldWipeTie", clocked(2, evOldWipe)), ("oldWipe27", evOldWipe27),
         ("oldCreate", evOldCreate), ("oldMigrate", evOldMigrate)]
    }

    private func event(_ name: String) -> Event { events.first { $0.name == name }! }

    // MARK: Running

    /// `ev` from `s`, cut off at the k-th observed operation (nil: not cut). The state after (as the kill left it), and
    /// how many operations it observed.
    private func run(_ s: State, _ ev: Event, kill k: Int?) -> (State, Int) {
        load(s)
        ops = []
        killAt = k
        killedLabel = nil
        keychainAtKill = nil
        ev.run(process(observed: true))
        let n = ops.count
        killAt = nil
        if let killed = killedLabel {
            // a killed event answered nothing: the ledger keeps only its bounds
            try? FileManager.default.removeItem(at: folder)
            try! FileManager.default.copyItem(at: shot, to: folder)
            keychain = keychainAtKill!
            ctx += "!" + killed
        }
        return (snap(), n)
    }

    /// A in use: counter 5,000, lock keys to 10, a reach of 20,000.
    private func start() -> State {
        try? FileManager.default.removeItem(at: folder)
        keychain = Self.aWords
        let p = process()
        _ = reserve(p, count: 1)
        _ = try! p.counters.raise([ks: 5_000])
        for _ in 0..<10 { _ = lock(p) }
        p.counters.raiseReach([ks: 20_000])
        ledger = ["A": Ledger(cEnd: 5_000, cBound: 5_000, lEnd: 10, lBound: 10)]
        return snap()
    }

    /// Two fresh processes each reserve a counter and a lock key for the seed saved.
    private func finalChecks() {
        for round in 1...2 {
            let p = process()
            guard let s = saved else { return }
            touch(s)
            if let v = Self.start(reserve(p, count: 1)) {
                check(s, counter: v)
                ledger[s]!.cEnd = max(ledger[s]!.cEnd, v + 1)
                ledger[s]!.cBound = max(ledger[s]!.cBound, ledger[s]!.cEnd)
            } else {
                violations.append("BRICK counter (round \(round))  [\(ctx)]")
            }
            if let v = Self.start(lock(p)) {
                check(s, lock: v)
                ledger[s]!.lEnd = max(ledger[s]!.lEnd, v + 1)
                ledger[s]!.lBound = max(ledger[s]!.lBound, ledger[s]!.lEnd)
            } else {
                violations.append("BRICK lock (round \(round))  [\(ctx)]")
            }
        }
    }

    /// CROSS and BRICK never; REUSE only where an older build's event came before. Lock-key CROSS (an index too high
    /// for its seed: indices wasted, the safe side for the index) is allowed only after an older build's event too.
    private func judge(_ label: String, states: Int, file: StaticString = #filePath, line: UInt = #line) {
        func path(_ v: String) -> String { v.split(separator: "[").dropFirst().joined(separator: "[") }
        let crossCounter = violations.filter { $0.hasPrefix("CROSS counter") }
        let crossLock = violations.filter { $0.hasPrefix("CROSS lock") }
        let brick = violations.filter { $0.hasPrefix("BRICK") }
        let reuse = violations.filter { $0.hasPrefix("REUSE") }
        let unexplained = (reuse + crossLock).filter { !path($0).contains("old") }
        /* The older build's own hole (review of 1da57312): two older-build events, one of them cut right after its
         * keychain write, and no event of this build from the first of them on, can leave a seed's files beside another
         * seed with no sign this build can read, and the older build would count on from them itself. (android-2 M2's
         * traced sequence has this build's event between its two older ones, and stays a failure.) About 1 or 2 in 5,000 four-event sequences, the same before and after
         * android-2 M2's fix; the fixed sample happens to hold none. Any other counter CROSS fails. */
        func oldOwnHole(_ v: String) -> Bool {
            let events = path(v).components(separatedBy: " > ").map { $0.trimmingCharacters(in: CharacterSet(charactersIn: "] ")) }
            guard let first = events.firstIndex(where: { $0.hasPrefix("old") }) else { return false }
            let older = events[first...]
            // this build ran nothing from the older build's first event on: the files are the older build's doing
            return older.allSatisfy { $0.hasPrefix("old") } && older.count >= 2
                && older.contains { $0.hasSuffix("!old:keychainWritten") }
        }
        let olderHole = crossCounter.filter(oldOwnHole)
        let crossOurs = crossCounter.filter { !oldOwnHole($0) }
        print("[sweep] \(label): \(states) end states; CROSS counter \(crossCounter.count), CROSS lock \(crossLock.count), "
              + "BRICK \(brick.count), REUSE \(reuse.count) (counter \(reuse.filter { $0.hasPrefix("REUSE counter") }.count)), "
              + "with no older build's event before \(unexplained.count)")
        for v in crossLock + olderHole { print("[sweep] \(label) " + v) }
        if !olderHole.isEmpty { print("[sweep] \(label): \(olderHole.count) counter CROSS of the older build's own hole") }
        XCTAssertEqual(crossOurs, [], "\(label): a seed counted on from another seed's numbers", file: file, line: line)
        XCTAssertEqual(brick, [], "\(label): a seed saved and no counter handed out", file: file, line: line)
        XCTAssertEqual(unexplained, [], "\(label): REUSE or a lock-key CROSS that no older build's event explains", file: file, line: line)
    }

    // MARK: The sequences

    /// android-2 M2, the traced sequence: this build's A→B cut after the reach dropped (B saved, A's files and record);
    /// an older build adopts A (A's files aside, untagged); this build's next use of A names them for A and brings A's
    /// numbers back, and is cut off before the record names what it wrote; an older build adopts B and is cut off after
    /// its keychain write. Before the record was written ahead of each write, B then took A's brought-back 5,000 and
    /// lock key 10 as its own.
    func testTheTracedFourEventSequenceCountsNoSeedOnFromAnothersNumbers() throws {
        let s0 = start()
        func cut(_ s: State, _ name: String, at label: String) -> Int {
            let (t, _) = run(s, event(name), kill: nil)
            drop(t)
            guard let i = ops.firstIndex(of: label) else { XCTFail("\(name) has no \(label): \(ops)"); return 0 }
            return i + 1
        }
        let k1 = cut(s0, "adopt", at: "cs:" + CounterStore.stepReachDropped)
        ctx = "adopt@\(k1)"
        let (s1, _) = run(s0, event("adopt"), kill: k1)
        ctx += " > oldAdopt"
        let (s2, _) = run(s1, event("oldAdopt"), kill: nil)
        // every operation of the next use of A, the bring-back's writes and their record's among them
        let (t3, n3) = run(s2, event("res"), kill: nil)
        drop(t3)
        XCTAssertTrue(ops.contains("op:tmpWritten:" + CounterStore.seedFileName), "\(ops)")
        let base = ctx
        var states = 0
        for k3 in [nil] + (1...max(n3, 1)).map({ Optional($0) }) where k3 == nil || k3! <= n3 {
            ctx = base + " > res" + (k3.map { "@\($0)" } ?? "")
            let base3 = ctx
            let (s3, _) = run(s2, event("res"), kill: k3)
            for k4 in [nil, 1] as [Int?] {
                ctx = base3 + " > oldAdopt" + (k4.map { "@\($0)" } ?? "")
                let (s4, _) = run(s3, event("oldAdopt"), kill: k4)
                load(s4)
                finalChecks()
                drop(s4)
                states += 1
            }
            drop(s3)
        }
        judge("traced", states: states)
    }

    /// The same hole through a record that names no files (`{}`, a seed just made): this build's write cut off after
    /// its rename, before the record followed, then an older build's adoption of other words cut off after its keychain
    /// write. Before the record was written ahead, the `{}` rule took the made seed's file for the adopted words (they
    /// counted on from 5). Now the record names the file before it lands: another seed's, set aside.
    func testAWriteUnderARecordOfNoFilesIsNeverTakenForTheNextSeed() throws {
        let other = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
        try? FileManager.default.removeItem(at: folder)
        keychain = nil
        XCTAssertNil(SeedActions.create(process().env).error)
        let s0 = snap()
        let (t, _) = run(s0, event("res"), kill: nil)
        drop(t)
        let landed = try XCTUnwrap(ops.firstIndex(of: "op:renamed:" + CounterStore.fileName))
        let (s1, _) = run(s0, event("res"), kill: landed + 1)
        load(s1)
        keychain = other                                 // the older build's write; its set-aside never came
        XCTAssertEqual(Self.start(reserve(process(), count: 1)), 0, "the adopted words count from 0, not from the made seed's 5")
        XCTAssertEqual(Self.start(lock(process())), 0)
    }

    /// Four events, each cut off nowhere or at a random observed operation, sampled with Round3Sweep's fixed seed.
    func testFourEventSample() throws {
        let samples = Int(ProcessInfo.processInfo.environment["FOXY_SEED_SWEEP_FOUR"] ?? "") ?? 3_000
        let s0 = start()
        let seed = ProcessInfo.processInfo.environment["FOXY_SEED_SWEEP_SEED"].flatMap { UInt64($0, radix: 16) } ?? 0x5eed_2026_1120
        var rng = SplitMix(seed: seed)
        let evs = events
        for _ in 0..<samples {
            var s = s0
            var path: [String] = []
            var keep: [State] = []
            ctx = ""
            for _ in 0..<4 {
                let e = evs[Int(rng.next() % UInt64(evs.count))]
                let (t, n) = run(s, e, kill: nil)
                drop(t)
                let k: Int? = (rng.next() % 3 == 0 || n == 0) ? nil : Int(rng.next() % UInt64(n)) + 1
                ctx = path.joined(separator: " > ") + (path.isEmpty ? "" : " > ") + e.name + (k.map { "@\($0)" } ?? "")
                let (s2, _) = run(s, e, kill: k)
                path.append(e.name + (k.map { "@\($0)" } ?? ""))
                keep.append(s2)
                s = s2
            }
            load(s)
            finalChecks()
            keep.forEach(drop)
        }
        judge("four-event sample", states: samples)
    }

    /// Every pair of events, each cut off at every operation or not at all.
    func testPairs() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["FOXY_SEED_SWEEP"] == "1", "FOXY_SEED_SWEEP=1 runs the pairs")
        let s0 = start()
        var states = 0
        let evs = events
        for e1 in evs {
            let (t1, n1) = run(s0, e1, kill: nil)
            drop(t1)
            for k1 in [nil] + (1...max(n1, 1)).map({ Optional($0) }) where k1 == nil || k1! <= n1 {
                ctx = e1.name + (k1.map { "@\($0)" } ?? "")
                let base = ctx
                let (s1, _) = run(s0, e1, kill: k1)
                for e2 in evs {
                    ctx = base + " > " + e2.name
                    let (t2, n2) = run(s1, e2, kill: nil)
                    drop(t2)
                    for k2 in [nil] + (1...max(n2, 1)).map({ Optional($0) }) where k2 == nil || k2! <= n2 {
                        ctx = base + " > " + e2.name + (k2.map { "@\($0)" } ?? "")
                        let (s2, _) = run(s1, e2, kill: k2)
                        load(s2)
                        finalChecks()
                        drop(s2)
                        states += 1
                    }
                }
                drop(s1)
            }
        }
        judge("pairs", states: states)
    }

    /// A counter or index write cut off in the window where its record and its file disagree (now: after the record
    /// written ahead of it, before the file's rename), then every event cut off anywhere, then every event cut off at
    /// any of its first 12 operations.
    func testTriplesFromAStaleRecord() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["FOXY_SEED_SWEEP"] == "1", "FOXY_SEED_SWEEP=1 runs the triples")
        let s0 = start()
        var states = 0
        let evs = events
        for e1 in evs.filter({ ["res", "lock", "adv", "imp"].contains($0.name) }) {
            let (t, _) = run(s0, e1, kill: nil)
            drop(t)
            let files = ["op:renamed:" + CounterStore.fileName, "op:renamed:" + CounterStore.p2pkFileName]
            guard let first = ops.firstIndex(where: { files.contains($0) }),
                  let record = ops[..<first].lastIndex(of: "op:renamed:" + CounterStore.seedFileName) else {
                XCTFail("\(e1.name): no record written ahead of its write: \(ops)")
                continue
            }
            ctx = "\(e1.name)@\(record + 1)(stale record)"
            let base1 = ctx
            let (s1, _) = run(s0, e1, kill: record + 1)
            for e2 in evs {
                ctx = base1 + " > " + e2.name
                let (t2, n2) = run(s1, e2, kill: nil)
                drop(t2)
                for k2 in [nil] + (1...max(n2, 1)).map({ Optional($0) }) where k2 == nil || k2! <= n2 {
                    ctx = base1 + " > " + e2.name + (k2.map { "@\($0)" } ?? "")
                    let base2 = ctx
                    let (s2, _) = run(s1, e2, kill: k2)
                    for e3 in evs {
                        ctx = base2 + " > " + e3.name
                        let (t3, n3) = run(s2, e3, kill: nil)
                        drop(t3)
                        for k3 in [nil] + (1...max(min(n3, 12), 1)).map({ Optional($0) }) where k3 == nil || k3! <= n3 {
                            ctx = base2 + " > " + e3.name + (k3.map { "@\($0)" } ?? "")
                            let (s3, _) = run(s2, e3, kill: k3)
                            load(s3)
                            finalChecks()
                            drop(s3)
                            states += 1
                        }
                    }
                    drop(s2)
                }
            }
            drop(s1)
        }
        judge("triples from a stale record", states: states)
    }
}

/// SplitMix64: the four-event sample's fixed sequence, the red team's.
struct SplitMix {
    var state: UInt64
    init(seed: UInt64) { state = seed }
    mutating func next() -> UInt64 {
        state &+= 0x9e3779b97f4a7c15
        var z = state
        z = (z ^ (z >> 30)) &* 0xbf58476d1ce4e5b9
        z = (z ^ (z >> 27)) &* 0x94d049bb133111eb
        return z ^ (z >> 31)
    }
}
