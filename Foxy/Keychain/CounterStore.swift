import Foundation
import CryptoKit

/// The NUT-13 counters, kept by native in every build: per keyset, the next
/// counter a secret is derived from. A new install, or one from before stage 4,
/// has no file: the store starts empty, the page's counters come across once
/// with countersImport, and the first write makes the folder and the file.
///
/// A counter handed out twice makes outputs the mint has already signed, and
/// secrets a page could use twice. So a counter only moves forward, and no range
/// is handed out until the file that records it has been written.
///
/// One JSON file, `Application Support/foxy-counters.json`, `{keysetId: next}`:
/// - one entry per derivation path (CounterRules): a `00` keyset's entry is
///   keyed by the first id stored for its derivation index, and every id with
///   that index reaches it; a `01` keyset's by its id. A file from before, with
///   two ids of one index, is merged at the larger value when it is read;
/// - at most 256 keysets;
/// - written whole to a temporary file beside it, flushed to the disk with
///   F_FULLFSYNC, then renamed over it, so a crash or a power loss leaves the old
///   file or the new one, never half of one and never an older one;
/// - protected `completeUntilFirstUserAuthentication`: unreadable from a phone
///   that has not been unlocked since it started, readable after, so a payment
///   finishing while the phone locks still gets its counters;
/// - excluded from backups, set again after every write, because the renamed
///   file is a new file and would not keep the old one's exclusion.
///
/// Moves are capped (CounterRules): counterAdvance goes at most 100 past the
/// counter, or to the end of what a restore served this process; counterReserveAt
/// starts at most 100 past it; countersImport answers once per install.
///
/// The counters belong to the seed in use. When that seed is replaced or wiped
/// the file is moved aside, to `foxy-counters.replaced.<unix time>.<tag>.json`
/// (the tag of the seed they counted for, or `unknown`), and the store starts
/// empty: the old seed's counters carried into a new seed would leave gaps a
/// restore in another wallet gives up at. A seed that comes back takes back
/// the highest of its own (`bringBackLocked`).
///
/// **A second file, `foxy-p2pk.json`, `{"next": n}`**: the next index a payment
/// request's lock key is derived from (P2PK.swift). It is written the same way
/// — whole, flushed, renamed — and moved aside with the counters when the seed
/// changes.
///
/// Beside `next` it keeps `"quote"` (Build 33): the next index a mint quote's NUT-20 key is derived from (P2PK.Use.quote,
/// its own path), counted apart from the lock keys, with no daily pace and room to 2^31 − 1, so an invoice a minute for
/// years never touches the lock keys' 20,000 or their 2,000 a day. Absent, it is the lock keys' `next` (the quote keys of
/// the first Build 33 candidates came from the lock keys' own index, and none of them is below that). An older Foxy reads
/// `next` alone and ignores it (`parseP2PK`); one that writes the file back drops it, and quote keys then start again at
/// the lock keys' `next`: at worst a quote key used twice, two invoices the mint can link, never money.
///
/// It is a file of its own and not an entry in `foxy-counters.json`, and that is
/// deliberate. `parse` refuses the whole counter file when any key is not a
/// keyset id, because dropping an entry it did not understand would take that
/// keyset back to zero. An older Foxy installed over this one would find a
/// `"p2pk"` key there, refuse the file, and hand out no counter at all — the
/// wallet would stop making outputs. A file it has never heard of it simply does
/// not open.
///
/// **A third, `foxy-counters-seed.json`, `{"seed": "<tag>", "files": {…}}`**:
/// which seed the counter, lock-key and reach files count for, as the seed's
/// tag (StoreSeedTag.tag: 16 hex characters of a hash of a public key, no
/// secret), and the counter and lock-key files as this build last left them
/// (`fingerprint`), written again ahead of every write of either, naming it as it
/// will land (`precedeRecordLocked`). Every counter action
/// first calls `belongTo`, which sets another seed's files aside before
/// anything is derived, so a seed change cut off between the seed's write and
/// the set-aside never counts the new seed on from the old seed's counters;
/// files changed since the record are an older build's, counted for the seed
/// saved now, and are kept for it (docs/SEED-ADOPT-ORDER.md). It is never
/// deleted.
final class CounterStore {
    enum Failure: Error, Equatable {
        /// The file is there and could not be read, or is not a counter list.
        /// Nothing is handed out: starting from zero would reuse counters.
        case unreadable
        case unwritable
        /// counterReserveAt below the keyset's next counter.
        case alreadyIssued
        /// Past the keyset version's last counter.
        case outOfRange
        /// counterAdvance or counterReserveAt past what CounterRules allows.
        case tooFarAhead
        /// A 257th keyset.
        case tooManyKeysets
        /// countersImport a second time on this install.
        case alreadyImported
        /// A lock-key reservation past what a restore walks (P2PK.lastScanned): a key there would be one the words never find again.
        case pastLockKeys
        /// More lock keys asked for than the pace gives (`P2PK.pace`): a burst of 256, one every 10 s, 2,000 a launch.
        case tooManyLockKeys
        /// A quote-key reservation past the last normal BIP-32 index: the page makes a random key instead (P2PK.Use.quote).
        case pastQuoteKeys

        var message: String {
            switch self {
            case .unreadable: return "the counters could not be read"
            case .unwritable: return "the counters could not be saved"
            case .alreadyIssued: return "range already issued"
            case .outOfRange: return "outside the keyset's counters"
            case .tooFarAhead: return "too far ahead"
            case .tooManyKeysets: return "too many keysets"
            case .alreadyImported: return "counters were already imported"
            case .pastLockKeys: return "past the lock keys a restore walks"
            case .tooManyLockKeys: return "too many lock keys asked for; try again later"
            case .pastQuoteKeys: return "past the last quote key"
            }
        }
    }

    static let fileName = "foxy-counters.json"

    /// The lock-key index, in its own file for the reason the class comment gives.
    static let p2pkFileName = "foxy-p2pk.json"
    /// Per slot, how far typed words were read when they were adopted (`raiseReach`).
    static let reachFileName = "foxy-reach.json"
    /// The tag of the seed the three files count for (docs/SEED-ADOPT-ORDER.md).
    static let seedFileName = "foxy-counters-seed.json"

    /// The steps of `moveAside`, for the tests that cut a seed change off at each (SeedAdoptOrderTests).
    static let stepReachDropped = "reachDropped"
    static let stepCountersMoved = "countersMoved"
    static let stepIndexMoved = "indexMoved"
    /// seedAdopt's reach moved out of the way before the write (`parkReach`).
    static let stepReachParked = "reachParked"
    /// A seed's own set-aside numbers brought back, after the record names the seed (`claimLocked`).
    static let stepBroughtBack = "broughtBack"

    /// UserDefaults: countersImport has answered on this install. It goes with
    /// the app on an uninstall, as the counter file does.
    static let importedKey = "foxy.counters.imported"

    /// The largest `next` stored: one past a 01 keyset's last counter, 2^53 − 1.
    static let largestNext: UInt64 = 1 << 53

    static let shared = CounterStore(
        directory: FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0])

    let directory: URL
    var fileURL: URL { directory.appendingPathComponent(Self.fileName) }
    var p2pkURL: URL { directory.appendingPathComponent(Self.p2pkFileName) }
    var reachURL: URL { directory.appendingPathComponent(Self.reachFileName) }
    var seedURL: URL { directory.appendingPathComponent(Self.seedFileName) }

    private let now: () -> Date
    private let lock = NSLock()
    /// The file as last read or written; nil until the first request reads it.
    private var counters: [String: UInt64]?
    /// Per slot (CounterRules.slot), the end of the furthest range restoreSecrets
    /// served this process, for the saved seed or typed words. Memory only.
    private var served: [String: UInt64] = [:]
    /// `foxy-p2pk.json` as last read or written; nil until the first request reads it.
    private var p2pkStored: UInt64?
    /// Its `"quote"` as last read or written (nil: not in the file, so the lock keys' `next`). Read with `p2pkStored`,
    /// and cleared wherever that is.
    private var p2pkQuoteStored: UInt64?
    /// (outside audit #3, Android M3 parity) The file's `"quote"` as it was written, where it is there and cannot be read: no quote
    /// key is handed out (`loadQuoteNext`), and the lock keys' writes keep it as it is, so it never falls back to their `next`.
    private var p2pkQuoteUnreadable: Any?
    /// The end of the furthest range p2pkPubkeys served this process. Memory only,
    /// like `served`, and for the same reason: it widens what may be asked for
    /// only while the app that did the asking is still running.
    private var p2pkServedEnd: UInt64 = 0
    /// The same for the quote keys' walks (`p2pkPubkeys` with use quote): their own, so a quote walk opens no lock key.
    private var p2pkQuoteServedEnd: UInt64 = 0
    /// When a restore the person started on the phone's own screen was adopted (`restoreStarted`): for `restoreLasts`
    /// after it, p2pkConfirm may move `next` as far as a walk found (STR-H5). Memory only, and cleared with what was
    /// served: a seed change ends it.
    private var restoreSince: Date?
    /// `foxy-reach.json` as last read or written; nil until first read.
    private var reachStored: [String: UInt64]?
    /// `foxy-counters-seed.json` as last read or written; nil until read (and after a read that failed).
    private var seedRecordStored: SeedRecord?
    /// The seed last found to be the files' (`belongTo`), held weakly, and its tag: not derived again for it.
    private weak var seenSeed: NUT13.Seed?
    private var seenTag: String?
    /// The tag whose set-aside numbers this process has brought back (and older builds' set-asides re-tagged) since the
    /// last set-aside: nothing but this process changes the folder while it runs, so they are not looked for again.
    private var settledTag: String?

    /// `directory` and `now` are for FoxyTests; the app uses `shared`.
    init(directory: URL, now: @escaping () -> Date = Date.init) {
        self.directory = directory
        self.now = now
    }

    func snapshot() throws -> [String: UInt64] {
        try locked { try load() }
    }

    // MARK: How far a restore read (review W2, 2026-11-19)

    /// Per slot (CounterRules.slot), the end of what a restore from typed words
    /// was served when they were adopted. The saved seed may be restored that far
    /// and RestoreWindow.beyond past it: reading only, the counter does not move
    /// with it. A mint that signs nothing it can prove keeps the counter 900 past
    /// the last proved signature (the page's rule), and money it signed past that
    /// was found only after a refused receive; now RESTORE finds it. Those
    /// secrets were already handed out by the restore, so nothing new is exposed.
    /// A file of its own, deleted when the seed changes. Not money: an unreadable
    /// file widens nothing.
    func reach(_ keysetId: String) -> UInt64 {
        guard let slot = CounterRules.slot(keysetId) else { return 0 }
        return locked { loadReach()[slot] ?? 0 }
    }

    func reachAll() -> [String: UInt64] {
        locked { loadReach() }
    }

    /// Raised to `ends` (by keyset id), never lowered; at most mostKeysets slots.
    func raiseReach(_ ends: [String: UInt64]) {
        locked {
            var r = loadReach()
            let before = r
            // sorted, so which slots a full file takes is not up to the dictionary (as Android's toSortedMap)
            for (id, end) in ends.sorted(by: { $0.key < $1.key }) {
                guard let slot = CounterRules.slot(id), let version = NUT13.keysetVersion(id), end > 0 else { continue }
                guard r[slot] != nil || r.count < CounterRules.mostKeysets else { continue }
                r[slot] = max(r[slot] ?? 0, CounterRules.capped(end, version: version))
            }
            guard r != before else { return }
            do {
                try write(r.mapValues { NSNumber(value: $0) } as [String: Any], to: reachURL)
                reachStored = r
            } catch {
                print("[foxy] counters: how far the restore read was not saved (\(error))")
            }
        }
    }

    /// Lock held.
    private func loadReach() -> [String: UInt64] {
        if let reachStored { return reachStored }
        var out: [String: UInt64] = [:]
        if let data = try? Data(contentsOf: reachURL),
           let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            for (slot, value) in object {
                guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { continue }
                let double = number.doubleValue
                guard double.isFinite, double >= 0, double.rounded(.towardZero) == double, double <= Double(Self.largestNext) else { continue }
                out[slot] = UInt64(double)
            }
        }
        reachStored = out
        return out
    }

    /// How a file is deleted (`dropReach`, `discard`); FoxyTests make it fail.
    var removeFile: (URL) throws -> Void = { try FileManager.default.removeItem(at: $0) }
    /// How a file is set aside (`moveAside`); FoxyTests make it fail.
    var moveFile: (URL, URL) throws -> Void = { try FileManager.default.moveItem(at: $0, to: $1) }
    /// How the reach is written empty when it cannot be deleted (`dropReach`); FoxyTests make it fail.
    lazy var emptyReach: () throws -> Void = { [unowned self] in try self.write([:], to: self.reachURL) }
    /// Told each step of `moveAside` as it is done; FoxyTests take the folder as a killed process leaves it there.
    var step: (String) -> Void = { _ in }
    /* TEST-ONLY HOOKS: `fileOp` and `syncs` are set nowhere but FoxyTests (tools/smoke.py checks that no file outside
     * FoxyTests and tools sets them); the app leaves them as they are here, telling nothing and always flushing. They
     * are not behind #if DEBUG on purpose: smoke's rule is that no seed file has code under #if, so what ships is
     * exactly what was tested (review of b21/seed-claim: internal, unreachable from the app or the bridge). */
    /// Told after each temporary file is written and after each rename of `write`; FoxyTests (SeedOrderSweepTests)
    /// kill a process at every file operation.
    var fileOp: (String) -> Void = { _ in }
    /// Whether `write` flushes to the disk; FoxyTests' sweeps, which write hundreds of thousands of files, turn it off.
    var syncs = true

    /// Lock held. The reach is the seed's that is going. A file that cannot be
    /// deleted is written empty instead: left as it was, the next launch read the
    /// old seed's reach for the new seed (review X2). False when it could be
    /// neither: the set-aside then fails, as one whose counters could not go
    /// does (review 2026-11-20 Y3, Android 416d710). A reach parked under
    /// `parkedOf` (seedAdopt's, `parkReach`) is the same seed's and goes too;
    /// one that will not go is not read until that seed comes back.
    private func dropReach(parkedOf tag: String?) -> Bool {
        let fm = FileManager.default
        if let tag {
            let parked = parkedReachURL(tag)
            if fm.fileExists(atPath: parked.path) { try? removeFile(parked) }
        }
        reachStored = [:]
        guard fm.fileExists(atPath: reachURL.path) else { return true }
        do {
            try removeFile(reachURL)
            if !fm.fileExists(atPath: reachURL.path) { return true }
        } catch {
            print("[foxy] counters: how far the old seed was read could not be deleted (\(error)); emptied instead")
        }
        do {
            try emptyReach()
            return true
        } catch {
            print("[foxy] counters: how far the old seed was read could not be emptied either (\(error))")
            reachStored = nil
            return false
        }
    }

    // MARK: Whose counters these are (docs/SEED-ADOPT-ORDER.md)

    /// `foxy-counters-seed.json` as read.
    enum SeedRecord: Equatable {
        /// No file: no build of this scheme has named the files (an older build's, or none).
        case absent
        /// A file there that is not a record this build can take: another seed's files, which seed not known.
        case malformed
        /// The tag of the seed the files count for, and the counter and lock-key files as this build last left them,
        /// by name (`fingerprint`); nil in a file of the first form, `{"seed": "<tag>"}` alone, which vouches for
        /// nothing.
        case record(tag: String, files: [String: String]?)
    }

    /// The tag in the names of files set aside whose seed is not known.
    static let unknownTag = "unknown"

    /// The tag of the seed the files count for: nil when no file names one, `unknownTag` for a file that is not a
    /// record. Throws `.unreadable` when the file is there and cannot be read now.
    func seedTag() throws -> String? {
        try locked {
            switch try loadSeedRecord() {
            case .absent: return nil
            case .malformed: return Self.unknownTag
            case .record(let tag, _): return tag
            }
        }
    }

    /// The files now count for the seed tagged `tag` (`claimLocked`: what was set aside under the same tag brought
    /// back, then the record written). Throws `.unwritable`, or `.unreadable` for a file that cannot be read now.
    /// Called after a seed change has set the old files aside, never before: a kill between the two must leave the
    /// old seed's tag beside the old seed's files.
    func markSeed(_ tag: String) throws {
        try locked { try claimLocked(tag) }
    }

    /// Before `seed` is used with these files: `belongTo(tag:)` with its tag. Throws `.unreadable` for a seed whose
    /// tag cannot be made.
    func belongTo(_ seed: NUT13.Seed) throws {
        let known: String? = locked { seenSeed === seed ? seenTag : nil }
        guard let tag = known ?? StoreSeedTag.tag(seed) else { throw Failure.unreadable }
        try belongTo(tag: tag)
        locked {
            seenSeed = seed
            seenTag = tag
        }
    }

    /// Before the seed tagged `tag` is used with these files (docs/SEED-ADOPT-ORDER.md, "Using the files with a
    /// seed"):
    /// - no seed file: an older build's files, or none: this seed's;
    /// - the same tag: this seed's; what was set aside under the tag is brought back (a seed change cut off after its
    ///   write, then the same seed again: review 2026-11-20 round 2, M2), and the record is brought up to the files;
    /// - another tag, the counter file or the index file not as the record names it, and a seed change begun since
    ///   the record (`movedSinceLocked`: a file it names, set aside; or an older build's set-aside stamped since), or a
    ///   record that names no files: counted for the seed saved now after that change: this seed's. A file still as
    ///   the record names it is the record's seed's and is set aside under its tag; the reach goes;
    /// - another tag, changed, and no such sign: another seed's counted on in place (a seed change cut off between its
    ///   write and its set-aside, then an older build counting on): set aside, the safe side (M1);
    /// - another tag and nothing changed, a record of the first form, or a seed file that is not a record: another
    ///   seed's files: set aside (under that tag where the record vouches for a file, `unknownTag` otherwise), else
    ///   deleted, else refused (`.unwritable`).
    /// An older build's set-aside of a file exactly as the record names it is named for the record's seed first.
    /// Then the files are claimed for this seed (`claimLocked`). Throws `.unreadable` for a seed file, counter file
    /// or index file that is there and cannot be read now (before the first unlock): that passes by itself, and
    /// nothing is derived meanwhile.
    ///
    /// This and the use that follows it (a reserve, a read) are two holds of the lock, not one. No seed change can
    /// come between them because every seed and counter action runs on the one serial `seedQueue`
    /// (NativeSeedBridge), seed changes included, and nothing else calls these (review 2026-11-20 E).
    func belongTo(tag: String) throws {
        guard Self.isTag(tag) else { throw Failure.unreadable }
        try locked {
            let stored = try loadSeedRecord()
            if case .record(let named, _) = stored, named == tag, settledTag == tag {
                try refreshRecordLocked(tag)
                return
            }
            // an older build's set-asides of the files as the record names them, named for the record's seed (M1, L3)
            retagOlderAsidesLocked()
            if case .record(let named, _) = stored, named == tag {
                // its own numbers set aside before, by a seed change cut off after its write, brought back (M2)
                try bringBackLocked(tag)
                try refreshRecordLocked(tag)
                restoreParkedReachLocked(tag)
                settleLocked(tag)
                return
            }
            switch stored {
            case .absent:
                break   // an older build's files, or none
            case .record(let named, let files?) where try changedSinceLocked(files):
                if files.isEmpty || movedSinceLocked(files) {
                    /* A seed change since this build named the files (this build's, cut off after its set-aside began,
                     * or an older build's), then counting for the seed saved now: what changed is this seed's. A file
                     * still exactly as the record names it was never moved or counted on: the record's seed's, set aside
                     * under its tag (an older build's seed change cut off part way). */
                    print("[foxy] counters: counted after a seed change since this build named them; they are this seed's")
                    guard dropReach(parkedOf: named) else { throw Failure.unwritable }
                    /* File by file: one the record names that did not itself move (no set-aside of its own since) was
                     * never moved by that seed change, so whatever it holds was counted before it, for the record's
                     * seed (an older build counted on, then its seed change was cut off part way). Set aside. */
                    let current = try currentFilesLocked()
                    let stays = Set(current.keys.filter { name in
                        guard let was = files[name] else { return false }
                        return current[name] == was || !movedSinceLocked(files, only: name)
                    })
                    if !stays.isEmpty { try setAsideOrDiscardLocked(only: stays) }
                } else {
                    /* Changed, with no sign of a seed change since the record: a seed change of this build cut off
                     * between its write and its set-aside, then an older build counting on, for the new seed, from the
                     * old seed's files (or that older build's own seed change cut off the same way). Set aside, the safe
                     * side: a counter too high for its seed loses money, too low loses none (review 2026-11-20 round
                     * 2, M1). */
                    print("[foxy] counters: changed since this build named them for another seed, with no seed change since; set aside")
                    try setAsideOrDiscardLocked(only: nil)
                }
            default:
                print("[foxy] counters: counted for another seed; set aside before this seed uses them")
                try setAsideOrDiscardLocked(only: nil)
            }
            try claimLocked(tag)
        }
    }

    /// Lock held. Set aside (`only`: just these of the counter and index files), else deleted, else `.unwritable`.
    private func setAsideOrDiscardLocked(only: Set<String>?) throws {
        do {
            try moveAsideLocked(only: only)
        } catch {
            guard discardLocked(only: only) else {
                print("[foxy] counters: another seed's could be neither set aside nor deleted; none is handed out")
                throw Failure.unwritable
            }
        }
    }

    // MARK: Seed changes since the record, and older builds' set-asides (review 2026-11-20 round 2, M1)

    /// How far past this clock an older build's set-aside stamp may be and still count as a seed change since the record
    /// (`movedSinceLocked`): a day.
    static let futureSlack: UInt64 = 86_400

    /// `foxy-counters.replaced.<digits>.json` or `foxy-p2pk.replaced.<digits>.json`: the name Build 26 and Build 27
    /// set a seed's files aside under (no tag; so did the first form of this scheme). Returns the stamp, nil otherwise.
    static func untaggedStamp(_ name: String, prefix: String) -> UInt64? {
        let suffix = ".json"
        guard name.hasPrefix(prefix), name.hasSuffix(suffix), name.count > prefix.count + suffix.count else { return nil }
        let digits = name.dropFirst(prefix.count).dropLast(suffix.count)
        guard digits.allSatisfy({ $0.isASCII && $0.isNumber }) else { return nil }
        return UInt64(digits)
    }

    /// Lock held. Every set-aside file here, any naming: (its name, the file it was: `fileName` or `p2pkFileName`).
    private func asidesLocked() -> [(name: String, file: String)] {
        let names = ((try? FileManager.default.contentsOfDirectory(atPath: directory.path)) ?? []).sorted()
        return names.compactMap { name in
            if name.hasPrefix("foxy-counters.replaced."), name.hasSuffix(".json") { return (name, Self.fileName) }
            if name.hasPrefix("foxy-p2pk.replaced."), name.hasSuffix(".json") { return (name, Self.p2pkFileName) }
            return nil
        }
    }

    /// Lock held. Whether a seed change began after this build last wrote the record (`files` non-empty), by either of
    /// two signs, both positive evidence:
    /// - a file the record names, set aside (any naming): its fingerprint is the record's (a rename keeps the bytes and
    ///   the time), and a file is set aside only after the record that names it was written;
    /// - an older build's set-aside (untagged) stamped at or after the record file's modification time, in whole
    ///   seconds: an older build counted on for the record's seed and then changed seeds, all after a downgrade.
    /// Without either, nothing moved: files changed since are another seed's counted on in place (`belongTo`).
    /// `only`: the signs for that one of the two files alone.
    ///
    /// A stamp more than a day past this clock (`futureSlack`) is no sign: a clock set wrong when an older build set
    /// the files aside, or a stamp from before a record written later with the clock put right, would read as "since"
    /// for every record to come. Passed over, the files go the safe side, set aside (review 2026-11-20 round 3, L-d).
    private func movedSinceLocked(_ files: [String: String], only: String? = nil) -> Bool {
        var st = stat()
        let recorded: UInt64? = lstat(seedURL.path, &st) == 0 ? UInt64(max(0, st.st_mtimespec.tv_sec)) : nil
        let latest = UInt64(max(0, now().timeIntervalSince1970)) + Self.futureSlack
        for aside in asidesLocked() where only == nil || aside.file == only {
            let prefix = aside.file == Self.fileName ? "foxy-counters.replaced." : "foxy-p2pk.replaced."
            if let recorded, let stamp = Self.untaggedStamp(aside.name, prefix: prefix), stamp >= recorded, stamp <= latest {
                return true
            }
            if let named = files[aside.file],
               (try? Self.fingerprint(directory.appendingPathComponent(aside.name))) == named { return true }
        }
        return false
    }

    /// Lock held. An older build's set-aside (untagged) of a file exactly as the record names it is that file, and so
    /// the record's seed's: renamed to carry the record's tag, so the seed's numbers come back when it does
    /// (`bringBackLocked`). A rename that fails is passed over. Nothing for no record, a malformed one, or one that
    /// names no files: those have no fingerprint to prove a file by, and their set-asides stay as they are (L3).
    private func retagOlderAsidesLocked() {
        guard case .record(let tag, let files?)? = try? loadSeedRecord(), Self.isTag(tag), !files.isEmpty else { return }
        let fm = FileManager.default
        for aside in asidesLocked() {
            let prefix = aside.file == Self.fileName ? "foxy-counters.replaced." : "foxy-p2pk.replaced."
            guard let stamp = Self.untaggedStamp(aside.name, prefix: prefix), let named = files[aside.file] else { continue }
            let url = directory.appendingPathComponent(aside.name)
            guard (try? Self.fingerprint(url)) == named else { continue }
            let target = directory.appendingPathComponent("\(prefix)\(stamp).\(tag).json")
            guard !fm.fileExists(atPath: target.path) else { continue }
            do {
                try moveFile(url, target)
                print("[foxy] counters: \(aside.name), set aside by an older build, is the seed's the record names; named for it")
            } catch {
                print("[foxy] counters: \(aside.name) could not be named for its seed (\(error))")
            }
        }
    }

    /// Whether any file of the seed's is here with anything in it: counters (or a counter file that cannot be
    /// read), a lock-key index, a reach.
    func holdsAnything() -> Bool {
        locked {
            if FileManager.default.fileExists(atPath: p2pkURL.path) || !loadReach().isEmpty { return true }
            do {
                return !(try load()).isEmpty
            } catch {
                return true
            }
        }
    }

    /// Lock held. The record naming `tag` with the files as they are now, then whatever was set aside under `tag`
    /// brought back (`bringBackLocked`), each write named by the record before it lands as every write is, then a
    /// reach parked under `tag` put back. The record comes first (review 2026-11-20 android-2, M2): brought back
    /// before it, a kill between the two left this seed's numbers under a record of the last seed, naming files
    /// since set aside, and an older build's seed change cut off after that had them taken for its seed.
    private func claimLocked(_ tag: String) throws {
        guard Self.isTag(tag) else { throw Failure.unwritable }
        retagOlderAsidesLocked()
        try writeRecordLocked(tag, files: try currentFilesLocked())
        try bringBackLocked(tag)
        step(Self.stepBroughtBack)
        restoreParkedReachLocked(tag)
        settleLocked(tag)
    }

    /// Lock held. The files are now `tag`'s. What a restore or a scan served is this session's and was served for the
    /// seed before, so a change from one tag to another clears it (B3-H8); the first settle (nothing before it) keeps what was noted.
    private func settleLocked(_ tag: String) {
        if let was = settledTag, was != tag {
            served.removeAll()
            p2pkServedEnd = 0
            p2pkQuoteServedEnd = 0
            restoreSince = nil
        }
        settledTag = tag
    }

    /// Lock held. The record of `tag` rewritten when the files are no longer as it names them: a write of this build
    /// cut off between its record and its rename (the record names a file that never landed), or an older build
    /// counting on for this same seed.
    private func refreshRecordLocked(_ tag: String) throws {
        let files = try currentFilesLocked()
        if case .record(let named, let recorded)? = seedRecordStored, named == tag, recorded == files { return }
        try writeRecordLocked(tag, files: files)
    }

    /// Lock held. Before this build's write of the counter file or the index file (`name`) lands, the record names
    /// it: the same tag, the other file as it is now, and this one by `fingerprint`, its temporary file's, which the
    /// rename keeps (review 2026-11-20 android-2, M2). So every file this build leaves is one the record names, and a
    /// file the record does not name is an older build's (or a hand-made one): never this build's own write, for the
    /// record's seed, taken for another seed after a seed change cut off (an older build's, after a downgrade). A kill
    /// between the two leaves the record naming a file that never landed beside the file before it: a record just
    /// written, naming nothing that was ever set aside. Nothing for no record or a malformed one (as before: nothing
    /// for them to follow). A record that cannot be written refuses the write (`.unwritable`); the file stays as it
    /// was.
    private func precedeRecordLocked(_ name: String, _ fingerprint: String) throws {
        guard case .record(let tag, _)? = try? loadSeedRecord() else { return }
        var files = try currentFilesLocked()
        files[name] = fingerprint
        if case .record(let named, let recorded)? = seedRecordStored, named == tag, recorded == files { return }
        try writeRecordLocked(tag, files: files)
    }

    /// Lock held. Whether the counter file or the index file is there and is not as `recorded` names it.
    private func changedSinceLocked(_ recorded: [String: String]) throws -> Bool {
        try currentFilesLocked().contains { recorded[$0.key] != $0.value }
    }

    /// Lock held. The counter file and the index file, by name, as they are now; a file not there is not named.
    private func currentFilesLocked() throws -> [String: String] {
        var out: [String: String] = [:]
        for url in [fileURL, p2pkURL] {
            if let fp = try Self.fingerprint(url) { out[url.lastPathComponent] = fp }
        }
        return out
    }

    /// Lock held. The tag files set aside now are named with: the record's, when the counter and index files are as
    /// it names them (so they are that seed's), otherwise `unknownTag`, which nothing ever brings back.
    private func asideTagLocked() -> String {
        guard case .record(let tag, let files?)? = try? loadSeedRecord(),
              (try? changedSinceLocked(files)) == false else { return Self.unknownTag }
        return tag
    }

    /// Lock held. The tag each file is set aside under, file by file (review 2026-11-20 round 2, M1): the record's for a
    /// file exactly as it names it; for a lock-key index it names otherwise, the record's too unless an older build
    /// changed seeds since (it then descends from that seed's index, so it is that seed's or higher: never a key handed
    /// out again); `unknownTag` otherwise (no record, a malformed one, one with no `files`).
    private func asideTagsLocked() -> (counters: String, index: String) {
        guard case .record(let tag, let files?)? = try? loadSeedRecord(),
              let now = try? currentFilesLocked() else { return (Self.unknownTag, Self.unknownTag) }
        let counters = now[Self.fileName] == files[Self.fileName] ? tag : Self.unknownTag
        let index: String
        if now[Self.p2pkFileName] == files[Self.p2pkFileName] {
            index = tag
        } else {
            index = files[Self.p2pkFileName] == nil || movedSinceLocked(files, only: Self.p2pkFileName) ? Self.unknownTag : tag
        }
        return (counters, index)
    }

    /// A file as this build left it: `<SHA-256 of its bytes, 64 hex> <size> <mtime seconds>.<9-digit nanoseconds>`,
    /// nil when it is not there. Compared whole, never parsed. Any write (a temporary file renamed over it, by this
    /// build or an older one) gives it a new modification time, so even the same bytes written again read as
    /// changed. Not the inode: a copy of the folder keeps the time and not the inode, and the kill tests take one.
    /// Throws `.unreadable` for a file there that cannot be read now.
    static func fingerprint(_ url: URL) throws -> String? {
        var st = stat()
        guard lstat(url.path, &st) == 0 else {
            if errno == ENOENT { return nil }
            throw Failure.unreadable
        }
        guard let data = try? Data(contentsOf: url) else { throw Failure.unreadable }
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        return "\(hash) \(data.count) \(st.st_mtimespec.tv_sec).\(String(format: "%09ld", st.st_mtimespec.tv_nsec))"
    }

    /// Lock held. Read once and kept; a file that cannot be read now is not kept, so it is read again next time.
    private func loadSeedRecord() throws -> SeedRecord {
        if let seedRecordStored { return seedRecordStored }
        guard FileManager.default.fileExists(atPath: seedURL.path) else {
            seedRecordStored = .absent
            return .absent
        }
        let data: Data
        do {
            data = try Data(contentsOf: seedURL)
        } catch {
            print("[foxy] counters: whose they are cannot be read now (\(error)); no counter is handed out until it can be")
            throw Failure.unreadable
        }
        let record = Self.parseSeedRecord(data)
        if record == .malformed {
            print("[foxy] counters: whose they are is not a record this build can read; taken as another seed's")
        }
        seedRecordStored = record
        return record
    }

    /// `{"seed": "<16 lowercase hex>", "files": {"foxy-counters.json": "<fingerprint>", "foxy-p2pk.json": "…"}}`,
    /// `files` naming only the files that are there, or `{"seed": "<tag>"}` alone; anything else is `.malformed`.
    static func parseSeedRecord(_ data: Data) -> SeedRecord {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let tag = object["seed"] as? String, isTag(tag) else { return .malformed }
        guard let raw = object["files"] else { return .record(tag: tag, files: nil) }
        guard let files = raw as? [String: String],
              files.allSatisfy({ ($0.key == fileName || $0.key == p2pkFileName) && !$0.value.isEmpty }) else { return .malformed }
        return .record(tag: tag, files: files)
    }

    static func isTag(_ tag: String) -> Bool {
        tag.utf8.count == 16 && tag.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }

    /// Lock held.
    private func writeRecordLocked(_ tag: String, files: [String: String]) throws {
        guard Self.isTag(tag) else { throw Failure.unwritable }
        do {
            try write(["seed": tag, "files": files], to: seedURL)
        } catch {
            seedRecordStored = nil
            print("[foxy] counters: whose they are was not saved (\(error)); no counter is handed out")
            throw Failure.unwritable
        }
        seedRecordStored = .record(tag: tag, files: files)
    }

    // MARK: A seed that comes back (review 2026-11-20 A3)

    /// Lock held. The largest lock-key index, and per keyset the largest counter, set aside under `tag`
    /// (`foxy-p2pk.replaced.<time>.<tag>.json`, `foxy-counters.replaced.<time>.<tag>.json`), where larger than what
    /// is here: a seed that comes back (A, then B, then A again) never hands out its own lock keys or counters a
    /// second time. Only ever raises: a counter raised skips secrets, never reuses one. Never another tag's,
    /// `unknownTag`'s or an untagged name (an older build's, or this scheme's first form). A set-aside file that
    /// cannot be read is passed over, and so is a here file that cannot be read (its own refusal stands).
    private func bringBackLocked(_ tag: String) throws {
        guard Self.isTag(tag) else { return }
        let names = ((try? FileManager.default.contentsOfDirectory(atPath: directory.path)) ?? []).sorted()
        var index: UInt64?
        // the quote keys' index set aside with it (its `"quote"`, else its `next`, which stood for it)
        var quoteIndex: UInt64?
        var aside: [[String: UInt64]] = []
        for name in names {
            let url = directory.appendingPathComponent(name)
            if Self.isSetAside(name, prefix: "foxy-p2pk.replaced.", tag: tag) {
                guard let data = try? Data(contentsOf: url), let n = Self.parseP2PK(data) else {
                    print("[foxy] lock keys: \(name) could not be read; not brought back")
                    continue
                }
                guard n <= P2PK.largestNext - Self.bringBackMargin else {
                    print("[foxy] lock keys: \(name) holds \(n), within \(Self.bringBackMargin) of the last index; not brought back")
                    continue
                }
                index = max(index ?? 0, n)
                if Self.unreadableP2PKQuote(data) != nil {
                    print("[foxy] quote keys: \(name) holds an unreadable quote index; not brought back")
                } else if let q = Self.parseP2PKQuote(data) ?? Optional(n), q <= P2PK.largestNext - Self.bringBackMargin {
                    quoteIndex = max(quoteIndex ?? 0, q)
                }
            } else if Self.isSetAside(name, prefix: "foxy-counters.replaced.", tag: tag) {
                guard let data = try? Data(contentsOf: url), let c = Self.parse(data) else {
                    print("[foxy] counters: \(name) could not be read; not brought back")
                    continue
                }
                aside.append(CounterRules.merged(c))
            }
        }
        if let index {
            if let here = try? loadP2PK() {
                if index > here {
                    try saveP2PK(index)
                    print("[foxy] lock keys: this seed was here before; its index brought back to \(index)")
                }
                // and the quote keys': a seed that comes back never hands out its quote keys a second time either
                if let quoteIndex, quoteIndex > (p2pkQuoteStored ?? (p2pkStored ?? 0)) {
                    try saveP2PKQuote(quoteIndex)
                    print("[foxy] quote keys: this seed was here before; their index brought back to \(quoteIndex)")
                }
            } else {
                print("[foxy] lock keys: the index here cannot be read; the one set aside was not brought back")
            }
        }
        if !aside.isEmpty {
            if var c = try? load() {
                let before = c
                for file in aside {
                    for (id, value) in file.sorted(by: { $0.key < $1.key }) {
                        guard let version = NUT13.keysetVersion(id) else { continue }
                        guard value <= CounterRules.ceiling(version: version) - Self.bringBackMargin else {
                            print("[foxy] counters: a set-aside counter of \(value) is within \(Self.bringBackMargin) of its keyset's last; not brought back")
                            continue
                        }
                        guard let k = try? key(id, in: c) else { continue }
                        c[k] = max(c[k] ?? 0, value)
                    }
                }
                if c != before {
                    try save(c)
                    print("[foxy] counters: this seed was here before; its counters brought back where higher")
                }
            } else {
                print("[foxy] counters: the counter file here cannot be read; the ones set aside were not brought back")
            }
        }
    }

    /// How near the top a set-aside number may be and still be brought back (review 2026-11-20 round 2, L2): 2^20
    /// below one past the last counter of its keyset's version (2^31 for `00`, 2^53 for `01`) or the last lock-key index
    /// (2^31). A seed's own counters never get near; a number up there is a planted or broken file, and brought back it
    /// stopped every reserve ("outside the keyset's counters") for good. Passed over, the counter stays where it is
    /// (too low loses nothing: the mint refuses what it signed) and the seed keeps at least 2^20 counters and indices.
    static let bringBackMargin: UInt64 = 1 << 20

    /// `<prefix><digits>.<tag>.json`.
    static func isSetAside(_ name: String, prefix: String, tag: String) -> Bool {
        let suffix = "." + tag + ".json"
        guard name.hasPrefix(prefix), name.hasSuffix(suffix), name.count > prefix.count + suffix.count else { return false }
        let stamp = name.dropFirst(prefix.count).dropLast(suffix.count)
        return stamp.allSatisfy { $0.isASCII && $0.isNumber }
    }

    // MARK: The reach while a seed is replaced (review 2026-11-20 F)

    /// Where the reach waits while a seed is replaced: `foxy-reach.parked.<tag>.json`.
    func parkedReachURL(_ tag: String) -> URL {
        directory.appendingPathComponent("foxy-reach.parked.\(tag).json")
    }

    /// seedAdopt, after the person's yes and before the new seed is written: the reach moved out of the way, under
    /// the tag of the seed it is the reach of, so it cannot stop the set-aside after the write. A write that does
    /// not happen puts it back (`unparkReach`); a kill before the write leaves it parked, and the seed's next use
    /// puts it back (`restoreParkedReachLocked`). A reach that cannot be moved is copied there and then deleted,
    /// else emptied, as the set-aside would; one that cannot go either way refuses the adoption here, with nothing
    /// changed (`.unwritable`).
    func parkReach() throws {
        try locked {
            let fm = FileManager.default
            guard fm.fileExists(atPath: reachURL.path) else { return }
            let target = parkedReachURL(asideTagLocked())
            if fm.fileExists(atPath: target.path) { try? removeFile(target) }
            do {
                try moveFile(reachURL, target)
            } catch {
                print("[foxy] counters: how far the seed was read could not be moved out of the way (\(error)); copied and dropped instead")
                let kept = loadReach()
                do {
                    try write(kept.mapValues { NSNumber(value: $0) } as [String: Any], to: target)
                } catch {
                    print("[foxy] counters: nor copied (\(error)); the seed is not replaced")
                    throw Failure.unwritable
                }
                guard dropReach(parkedOf: nil) else {
                    print("[foxy] counters: nor dropped; the seed is not replaced")
                    try? removeFile(target)
                    reachStored = nil
                    throw Failure.unwritable
                }
            }
            reachStored = [:]
            step(Self.stepReachParked)
        }
    }

    /// The seed was not replaced after all: the parked reach back where it was.
    func unparkReach() {
        locked {
            let tag = asideTagLocked()
            putBackLocked(parkedReachURL(tag))
        }
    }

    /// Lock held. A reach parked under `tag`, back for the seed tagged `tag`: where a reach is here already, it is
    /// newer, and the parked one goes.
    private func restoreParkedReachLocked(_ tag: String) {
        putBackLocked(parkedReachURL(tag))
    }

    /// Lock held.
    private func putBackLocked(_ parked: URL) {
        let fm = FileManager.default
        guard fm.fileExists(atPath: parked.path) else { return }
        if fm.fileExists(atPath: reachURL.path) {
            try? removeFile(parked)
            return
        }
        do {
            try moveFile(parked, reachURL)
            reachStored = nil
            print("[foxy] counters: how far the seed was read is back")
        } catch {
            print("[foxy] counters: how far the seed was read could not be put back (\(error))")
        }
    }

    /// The counter of this id's entry: another id with the same derivation
    /// index reads the same one.
    func next(_ keysetId: String) throws -> UInt64 {
        try locked {
            let c = try load()
            return c[CounterRules.storedKey(keysetId, in: c.keys)] ?? 0
        }
    }

    /// The page's counters, when it moves them here: per keyset the larger of
    /// the two, so neither side's history is lowered, each cut to its version's
    /// last counter.
    func importMax(_ incoming: [String: UInt64]) throws -> [String: UInt64] {
        try locked {
            var c = try load()
            let before = c
            // sorted, so which of two aliases in one import is stored is not up to the dictionary
            for (id, value) in incoming.sorted(by: { $0.key < $1.key }) {
                guard let version = NUT13.keysetVersion(id) else { continue }
                let k = try key(id, in: c)
                c[k] = max(c[k] ?? 0, CounterRules.capped(value, version: version))
            }
            if c != before { try save(c) }
            return c
        }
    }

    /// countersImport: importMax, once per install. A failure (a file that
    /// cannot be read or saved) leaves the import still to do.
    func importOnce(_ incoming: [String: UInt64], defaults: UserDefaults) throws -> [String: UInt64] {
        guard !defaults.bool(forKey: Self.importedKey) else { throw Failure.alreadyImported }
        let merged = try importMax(incoming)
        defaults.set(true, forKey: Self.importedKey)
        return merged
    }

    /// Reserves `next ..< next + count` and returns its start. A count of 0 only
    /// reads `next`. The range is written before it is returned.
    func reserve(_ keysetId: String, version: UInt8, count: Int) throws -> UInt64 {
        try locked {
            var c = try load()
            let k = CounterRules.storedKey(keysetId, in: c.keys)
            let start = c[k] ?? 0
            guard count > 0 else { return start }
            guard NUT13.countersFit(version: version, start: start, count: count) else { throw Failure.outOfRange }
            let stored = try key(keysetId, in: c)
            c[stored] = start + UInt64(count)
            try save(c)
            return start
        }
    }

    /// Reserves `start ..< start + count`, burning every counter below `start`.
    /// A start below `next` has been handed out already and is refused, and one
    /// more than 100 past it is too far ahead.
    func reserve(_ keysetId: String, version: UInt8, at start: UInt64, count: Int) throws {
        try locked {
            var c = try load()
            let k = try key(keysetId, in: c)
            let current = c[k] ?? 0
            guard start >= current else { throw Failure.alreadyIssued }
            guard CounterRules.reserveAt(current: current, start: start) == .allowed else { throw Failure.tooFarAhead }
            guard count > 0, NUT13.countersFit(version: version, start: start, count: count) else { throw Failure.outOfRange }
            c[k] = start + UInt64(count)
            try save(c)
        }
    }

    /// Moves `next` up to `value`, never down, and returns what is stored. At
    /// most 100 past the counter, or to the end of what a restore served.
    func advance(_ keysetId: String, to value: UInt64) throws -> UInt64 {
        try locked {
            var c = try load()
            guard let version = NUT13.keysetVersion(keysetId), let slot = CounterRules.slot(keysetId) else {
                throw Failure.outOfRange
            }
            let found = CounterRules.storedKey(keysetId, in: c.keys)
            let current = c[found] ?? 0
            guard value > current else { return current }
            guard CounterRules.advance(current: current, next: value, highest: served[slot] ?? 0, version: version) == .allowed else {
                throw Failure.tooFarAhead
            }
            let k = try key(keysetId, in: c)
            c[k] = value
            try save(c)
            return value
        }
    }

    /// Typed words adopted, or found to be the saved seed (seedAdopt): each
    /// entry raised to at least the end served for its keyset, never lowered,
    /// cut to the version's last counter. One write for all of them.
    func raise(_ ends: [String: UInt64]) throws -> [String: UInt64] {
        try locked {
            var c = try load()
            let before = c
            for (id, end) in ends.sorted(by: { $0.key < $1.key }) {
                guard let version = NUT13.keysetVersion(id), end > 0 else { continue }
                let k = try key(id, in: c)
                c[k] = max(c[k] ?? 0, CounterRules.capped(end, version: version))
            }
            if c != before { try save(c) }
            return c
        }
    }

    /// restoreSecrets handed out `..< end` for this keyset's entry.
    func noteServed(_ keysetId: String, end: UInt64) {
        guard let slot = CounterRules.slot(keysetId) else { return }
        locked { served[slot] = max(served[slot] ?? 0, end) }
    }

    /// The end of the furthest range a restore served this keyset's entry this process.
    func highestServed(_ keysetId: String) -> UInt64 {
        guard let slot = CounterRules.slot(keysetId) else { return 0 }
        return locked { served[slot] ?? 0 }
    }

    // MARK: The lock-key index (P2PK.swift)

    /// The next index a payment request's lock key is derived from.
    func p2pkNext() throws -> UInt64 {
        try locked { try loadP2PK() }
    }

    /// Reserves `next ..< next + count` and returns its start, written before it
    /// is returned — the same rule the counters follow, for a weaker reason.
    ///
    /// An index handed out twice is not the disaster a counter handed out twice
    /// is: two requests would carry the same lock, which links two payments to
    /// one another and is worth avoiding, but neither payment is lost. It is
    /// written first anyway, because a reservation the disk does not know about
    /// is exactly the kind of thing that is right until the day the app is
    /// killed mid-request.
    ///
    /// A count of 0 only reads `next`, and reads no seed.
    ///
    /// At most `P2PK.mostReserved` in one call, and never past `P2PK.lastScanned`: a key past the walk's end is one a restore from
    /// the words never finds, so money locked to it is lost with the phone, and a script calling this over and over (313 calls of 64)
    /// put every later request there. Refused out loud instead (neon audit 2026-11-25, FOXY-HIGH-19).
    func p2pkReserve(count: Int) throws -> UInt64 {
        try locked {
            let start = try loadP2PK()
            guard count > 0 else { return start }
            guard count <= P2PK.mostReserved, P2PK.indicesFit(start: start, count: count) else { throw Failure.outOfRange }
            guard start + UInt64(count) <= P2PK.lastScanned else { throw Failure.pastLockKeys }
            // and at a pace a person's requests never meet: 313 calls in a row walked the index to its end for good (R4); refused
            // before anything moves
            guard let pace = takePaceLocked(count) else { throw Failure.tooManyLockKeys }
            try saveP2PK(start + UInt64(count))
            // the day's count after the index (which makes the folder where none is yet); in memory too, where the file is not written
            try? saveReserveDay(day: pace.day, used: pace.used)
            return start
        }
    }

    /// Lock held. `count` lock keys taken from the reservation pace (P2PK.pace), or nil when it does not give them. The
    /// pace in memory is refilled either way; the caller writes the day's count once its own write is done.
    private func takePaceLocked(_ count: Int) -> P2PK.ReservePace? {
        var was = reservePace
        // the later day of the file's and the memory's, and on the same day the larger count; a day still to come (a clock set
        // forward once) is carried into today once and never kept as that day (P2PK.carriedDay, review R4, as Android)
        if let kept = loadReserveDay(), kept.day >= was.day { was.used = kept.day > was.day ? kept.used : max(kept.used, was.used); was.day = kept.day }
        was = P2PK.carriedDay(was, at: Int64(now().timeIntervalSince1970))
        let (pace, may) = P2PK.pace(was, taking: count, at: Int64(now().timeIntervalSince1970))
        reservePace = pace
        return may ? pace : nil
    }

    /// What `p2pkReserve`'s pace still gives: the burst in memory, the day's count on disk (`loadReserveDay`).
    private var reservePace = P2PK.ReservePace()

    /// `foxy-lock-key-day.json`: the UTC day and how many lock keys it reserved (P2PK.mostReservedPerDay), so that opening Foxy again
    /// does not reset it. Not seed-bound and not money: kept when the seed changes. One that cannot be read counts from the memory's.
    private struct ReserveDay: Codable { var day: Int64; var used: Int }
    private var reserveDayURL: URL { directory.appendingPathComponent("foxy-lock-key-day.json") }
    private func loadReserveDay() -> ReserveDay? {
        guard let data = try? Data(contentsOf: reserveDayURL) else { return nil }
        return try? JSONDecoder().decode(ReserveDay.self, from: data)
    }
    private func saveReserveDay(day: Int64, used: Int) throws {
        try JSONEncoder().encode(ReserveDay(day: day, used: used)).write(to: reserveDayURL, options: .atomic)
    }

    /// The highest index p2pkConfirm moves `next` past: room is left for one reservation below `P2PK.lastScanned`.
    static let p2pkConfirmLast: UInt64 = P2PK.lastScanned - UInt64(P2PK.mostReserved)

    /// p2pkPubkeys handed out `..< end`.
    func noteP2PKServed(end: UInt64) {
        locked { p2pkServedEnd = max(p2pkServedEnd, end) }
    }

    /// The end of the furthest range p2pkPubkeys served this process.
    func highestP2PKServed() -> UInt64 {
        locked { p2pkServedEnd }
    }

    /// How long after a restore the person started (`restoreStarted`) p2pkConfirm may move `next` far: long enough for
    /// the page's walks after the words are adopted, and the cards and requests it looks at then.
    static let restoreLasts: TimeInterval = 60 * 60

    /// Typed words were adopted (seedAdopt, after the person typed them on the phone's own restore screen, seedEnter):
    /// a restore the phone itself started. For `restoreLasts` p2pkConfirm may move `next` as far as a walk found (STR-H5).
    func restoreStarted() {
        locked { restoreSince = now() }
    }

    /// Whether a restore the person started is still running (`restoreStarted`, `restoreLasts`).
    func restoreRunning() -> Bool {
        locked { restoringLocked() }
    }

    /// Lock held. A clock that went back before the start ends it.
    private func restoringLocked() -> Bool {
        guard let since = restoreSince else { return false }
        let gone = now().timeIntervalSince(since)
        return gone >= 0 && gone < Self.restoreLasts
    }

    /// A scan's index whose key is asked for (p2pkKey): `next` moved past it, so the window still reaches it after a
    /// relaunch and a new request never reuses it (STR-H5). Only inside what a scan served this session, so a page
    /// cannot move it further than it walked. Never lowered; true when the file now reaches past `index`.
    /// Never to within `P2PK.mostReserved` of `P2PK.lastScanned` (`p2pkConfirmLast`): one scan to the walk's end and its last key
    /// moved `next` to 20,000, and every later request's lock key past what a restore walks (neon audit 2026-11-25, FOXY-HIGH-19).
    ///
    /// Far only during a restore the person started (B4-H13, the keeper's decision of 2026-12-02, 6b): then a walk's find
    /// below `p2pkConfirmLast` moves it, however far. Otherwise a page could walk one index near the end, ask its key and
    /// use up the range in three calls; so outside a restore `next` moves by at most `P2PK.mostReserved`, taken from the
    /// reservation pace as a reservation of that many is, and a farther find leaves `next` where it is (false). The key
    /// itself is answered either way (p2pkKey): an honest caller asking one index anywhere gets it, and a key past `next`
    /// is found again by its one-index walk after a relaunch.
    @discardableResult
    func p2pkConfirm(_ index: UInt64) throws -> Bool {
        try locked {
            guard index < p2pkServedEnd, index < Self.p2pkConfirmLast else { return false }
            let next = try loadP2PK()
            guard index >= next else { return true }
            if restoringLocked() {
                try saveP2PK(index + 1)
                return true
            }
            let moved = index + 1 - next
            guard moved <= UInt64(P2PK.mostReserved), let pace = takePaceLocked(Int(moved)) else { return false }
            try saveP2PK(index + 1)
            try? saveReserveDay(day: pace.day, used: pace.used)
            return true
        }
    }

    // MARK: The quote keys' index (P2PK.Use.quote, Build 33)

    /// Lock held. The next index a mint quote's NUT-20 key is derived from: the file's `"quote"`, else the lock keys' `next`.
    private func loadQuoteNext() throws -> UInt64 {
        let next = try loadP2PK()
        if p2pkQuoteUnreadable != nil {
            print("[foxy] quote keys: the index could not be read; no quote key is handed out")
            throw Failure.unreadable
        }
        return p2pkQuoteStored ?? next
    }

    /// The next quote-key index.
    func p2pkQuoteNext() throws -> UInt64 {
        try locked { try loadQuoteNext() }
    }

    /// Reserves quote-key indices `next ..< next + count` and returns the start, written before it is returned, as a lock
    /// key's is. Its own count (`"quote"`), never the lock keys': no pace, no daily most and no 20,000 (review of
    /// b33/receive-keys, H2: a dollar receive screen asks an invoice a minute, and spent the lock keys' lifetime in six weeks).
    /// The page walks back for a quote's key from the newest index it knows, so how far this goes costs a restore nothing.
    /// Past the last normal BIP-32 index (2^31 − 1) it refuses (`pastQuoteKeys`), and the page makes a random key: never no
    /// invoice. A count of 0 only reads `next`.
    func p2pkQuoteReserve(count: Int) throws -> UInt64 {
        try locked {
            let start = try loadQuoteNext()
            guard count > 0 else { return start }
            guard count <= P2PK.mostReserved else { throw Failure.outOfRange }
            guard P2PK.indicesFit(start: start, count: count) else { throw Failure.pastQuoteKeys }
            try saveP2PKQuote(start + UInt64(count))
            return start
        }
    }

    /// p2pkPubkeys with use quote handed out `..< end`.
    func noteQuoteServed(end: UInt64) {
        locked { p2pkQuoteServedEnd = max(p2pkQuoteServedEnd, end) }
    }

    /// The end of the furthest quote-key range p2pkPubkeys served this process.
    func highestQuoteServed() -> UInt64 {
        locked { p2pkQuoteServedEnd }
    }

    /// A quote key a walk found, asked for (p2pkKey, use quote): the quote keys' `next` moved past it, so a restored phone's
    /// next invoice never takes a key its old phone already used (review of b33/receive-keys, L5). Only inside what a walk
    /// served this session, and by at most `P2PK.quoteConfirmMost` outside a restore the person started (`restoreStarted`),
    /// as a lock key's confirm is held: a page cannot run the quote index out in one call (and run out, invoices take random
    /// keys; no money is in it). During one, however far: the old phone's keys may be a million on. Never lowered; true when
    /// `next` is now past `index`.
    @discardableResult
    func p2pkQuoteConfirm(_ index: UInt64) throws -> Bool {
        try locked {
            guard index < p2pkQuoteServedEnd, index < P2PK.lastIndex else { return false }
            let next = try loadQuoteNext()
            guard index >= next else { return true }
            guard restoringLocked() || index + 1 - next <= P2PK.quoteConfirmMost else { return false }
            try saveP2PKQuote(index + 1)
            return true
        }
    }

    // MARK: Set aside

    /// The seed changed: the files go aside, kept for manual recovery and read
    /// by nothing, and the store starts empty. A file that could not be read goes
    /// aside too: whatever seed it counted for, it is not the new one. Returns
    /// where the counter file went, or nil when there was none.
    ///
    /// Both files, under one stamp, so a seed's counters and its lock indices are
    /// recognisable afterwards as one pair.
    ///
    /// A reach that can be neither deleted nor emptied fails it before anything
    /// is moved (`.unwritable`), so the caller's fallback (`discard`) or refusal
    /// follows (review 2026-11-20 Y3).
    @discardableResult
    func moveAside() throws -> URL? {
        try locked { try moveAsideLocked() }
    }

    /// Lock held. `only`: just these of the counter file and the index file (`belongTo`, a seed change since the
    /// record: the files it left as the record names them); the reach is dropped only with both.
    @discardableResult
    private func moveAsideLocked(only: Set<String>? = nil) throws -> URL? {
        let fm = FileManager.default
        /* The served window is this app session's, and the session is now
         * looking at a different seed. Cleared whatever the moves do; the
         * restores' served ends with it, so counterAdvance cannot reach what
         * another seed's scan (a candidate's words) was served (P2-H13). */
        p2pkServedEnd = 0
        p2pkQuoteServedEnd = 0
        restoreSince = nil
        served.removeAll()
        settledTag = nil
        // named before anything moves, while the files can still be compared with the record
        let tag = asideTagLocked()
        let tags = asideTagsLocked()
        if only == nil {
            guard dropReach(parkedOf: tag) else { throw Failure.unwritable }
            step(Self.stepReachDropped)
        }
        let hasCounters = only?.contains(Self.fileName) != false && fm.fileExists(atPath: fileURL.path)
        let hasIndex = only?.contains(Self.p2pkFileName) != false && fm.fileExists(atPath: p2pkURL.path)
        guard hasCounters || hasIndex else {
            if only == nil {
                counters = [:]
                p2pkStored = 0; p2pkQuoteStored = nil; p2pkQuoteUnreadable = nil
            }
            return nil
        }
        var stamp = Int(now().timeIntervalSince1970)
        while (hasCounters && fm.fileExists(atPath: Self.replacedURL(directory, stamp, tags.counters).path))
            || (hasIndex && fm.fileExists(atPath: Self.replacedP2PKURL(directory, stamp, tags.index).path)) {
            stamp += 1
        }
        var moved: URL?
        if hasCounters {
            let target = Self.replacedURL(directory, stamp, tags.counters)
            do {
                try moveFile(fileURL, target)
            } catch {
                print("[foxy] counters: could not be set aside: \(error)")
                throw Failure.unwritable
            }
            moved = target
            print("[foxy] counters: set aside as \(target.lastPathComponent)")
            step(Self.stepCountersMoved)
            counters = [:]
        } else if only == nil {
            counters = [:]
        }
        if hasIndex {
            let target = Self.replacedP2PKURL(directory, stamp, tags.index)
            do {
                try moveFile(p2pkURL, target)
                p2pkStored = 0; p2pkQuoteStored = nil; p2pkQuoteUnreadable = nil
                print("[foxy] lock keys: the index set aside as \(target.lastPathComponent)")
            } catch {
                /* An index that will not move (review 2026-11-20 round 2, L1). Left to count on under the new seed,
                 * the old seed found its own index gone when it came back and handed its lock keys out again. Its
                 * value is copied aside under its tag, then the file deleted, else written back to 0: the new seed
                 * starts fresh, as it would have. A copy that cannot be written, or a file that can be neither deleted
                 * nor reset, fails the set-aside (`.unwritable`); the caller then deletes, else refuses. */
                print("[foxy] lock keys: the index file could not be set aside (\(error)); copied, then reset")
                try copyIndexLocked(to: target)
                do {
                    try removeFile(p2pkURL)
                } catch {
                    /* Written with no record ahead of it: the record still names this seed's index as it was, so the
                     * reset reads as changed. Safe: 0 is too high for no seed, so whichever seed it is claimed for or
                     * set aside under counts from 0 or brings back nothing, and the copy just written holds the value. */
                    do {
                        try write(["next": NSNumber(value: 0)], to: p2pkURL)
                    } catch {
                        print("[foxy] lock keys: the index file could be neither deleted nor reset (\(error))")
                        p2pkStored = nil; p2pkQuoteStored = nil; p2pkQuoteUnreadable = nil
                        throw Failure.unwritable
                    }
                }
                p2pkStored = 0; p2pkQuoteStored = nil; p2pkQuoteUnreadable = nil
            }
            step(Self.stepIndexMoved)
        } else if only == nil {
            p2pkStored = 0; p2pkQuoteStored = nil; p2pkQuoteUnreadable = nil
        }
        return moved
    }

    /// Lock held. The lock-key index's value written to `target` (a set-aside's name). Throws `.unreadable` for an index
    /// that cannot be read, `.unwritable` for a copy that cannot be written.
    private func copyIndexLocked(to target: URL) throws {
        let value = try loadP2PK()
        var object: [String: Any] = ["next": NSNumber(value: value)]
        // and the quote keys' index with it, so the seed that comes back takes that back too (`bringBackLocked`)
        if let quote = p2pkQuoteStored { object["quote"] = NSNumber(value: quote) } else if let kept = p2pkQuoteUnreadable { object["quote"] = kept }
        do {
            try write(object, to: target)
        } catch {
            print("[foxy] lock keys: the index could not be copied aside (\(error))")
            throw Failure.unwritable
        }
    }

    /// The files deleted, when they could not be set aside, and the store
    /// empty: true when neither is left and the reach went too. For a seed
    /// already replaced, whose old counters must not count on under the new one.
    /// Kept, they put the new seed's next ecash at the old seed's high counters,
    /// past where any restore from the new words looks; gone, a restore scans
    /// from zero and finds it.
    func discard() -> Bool {
        locked { discardLocked() }
    }

    /// Lock held. `only`: just these of the two files, and the reach left.
    private func discardLocked(only: Set<String>? = nil) -> Bool {
        let fm = FileManager.default
        let tag = asideTagLocked()
        settledTag = nil
        if let only {
            for url in [fileURL, p2pkURL] where only.contains(url.lastPathComponent) && fm.fileExists(atPath: url.path) {
                try? removeFile(url)
            }
            let gone = only.allSatisfy { !fm.fileExists(atPath: directory.appendingPathComponent($0).path) }
            if only.contains(Self.fileName) { counters = nil }
            if only.contains(Self.p2pkFileName) { p2pkStored = nil; p2pkQuoteStored = nil; p2pkQuoteUnreadable = nil }
            return gone
        }
        for url in [fileURL, p2pkURL] where fm.fileExists(atPath: url.path) {
            do {
                try removeFile(url)
            } catch {
                print("[foxy] \(url.lastPathComponent): could not be deleted either: \(error)")
            }
        }
        p2pkServedEnd = 0
        p2pkQuoteServedEnd = 0
        served.removeAll()
        let reachGone = dropReach(parkedOf: tag)
        let gone = !fm.fileExists(atPath: fileURL.path) && !fm.fileExists(atPath: p2pkURL.path)
        counters = gone ? [:] : nil
        p2pkStored = gone ? 0 : nil; p2pkQuoteStored = nil; p2pkQuoteUnreadable = nil
        return gone && reachGone
    }

    /// `foxy-counters.replaced.<unix time>.<tag>.json`: the tag of the seed they counted for (`asideTagLocked`), or
    /// `unknown`, so a seed that comes back takes its own back and no other's (`bringBackLocked`).
    static func replacedURL(_ directory: URL, _ stamp: Int, _ tag: String) -> URL {
        directory.appendingPathComponent("foxy-counters.replaced.\(stamp).\(tag).json")
    }

    static func replacedP2PKURL(_ directory: URL, _ stamp: Int, _ tag: String) -> URL {
        directory.appendingPathComponent("foxy-p2pk.replaced.\(stamp).\(tag).json")
    }

    // MARK: The file

    private func locked<T>(_ body: () throws -> T) rethrows -> T {
        lock.lock()
        defer { lock.unlock() }
        return try body()
    }

    /// Lock held. Where an id's counter goes: its slot's stored id, or a new
    /// entry, which a full file refuses.
    private func key(_ keysetId: String, in c: [String: UInt64]) throws -> String {
        let k = CounterRules.storedKey(keysetId, in: c.keys)
        guard c[k] != nil || c.count < CounterRules.mostKeysets else { throw Failure.tooManyKeysets }
        return k
    }

    /// Lock held.
    private func load() throws -> [String: UInt64] {
        if let counters { return counters }
        guard FileManager.default.fileExists(atPath: fileURL.path) else {
            counters = [:]
            return [:]
        }
        guard let data = try? Data(contentsOf: fileURL), let parsed = Self.parse(data) else {
            print("[foxy] counters: the file could not be read; no counter is handed out")
            throw Failure.unreadable
        }
        // one entry per derivation path; written back with the next change
        let merged = CounterRules.merged(parsed)
        if merged.count != parsed.count {
            print("[foxy] counters: \(parsed.count - merged.count) entries of the same derivation path merged")
        }
        counters = merged
        return merged
    }

    /// A counter file, or nil if any entry is not a lowercase 00 or 01 keyset id
    /// with a whole number from 0 to 2^53. One bad entry refuses the whole file:
    /// dropping it would lower that keyset's counter to zero.
    static func parse(_ data: Data) -> [String: UInt64]? {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        var out: [String: UInt64] = [:]
        for (id, value) in object {
            guard NUT13.keysetVersion(id) != nil, id == id.lowercased(),
                  let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
            let double = number.doubleValue
            guard double.isFinite, double >= 0, double.rounded(.towardZero) == double,
                  double <= Double(largestNext) else { return nil }
            out[id] = UInt64(double)
        }
        return out
    }

    /// Lock held. Memory changes only once the file has. The record of whose
    /// they are names the new file before it lands (`precedeRecordLocked`).
    private func save(_ c: [String: UInt64]) throws {
        do {
            try write(c.mapValues { NSNumber(value: $0) } as [String: Any], to: fileURL,
                      beforeRename: { try self.precedeRecordLocked(Self.fileName, $0) })
        } catch {
            print("[foxy] counters: not saved (\(error)); no counter is handed out")
            throw Failure.unwritable
        }
        counters = c
    }

    /// Lock held. The lock-key index, read once and kept.
    ///
    /// A file that is there and cannot be read hands out nothing, as the counter
    /// file does. Starting again from zero would derive lock keys this phone has
    /// already put in requests, and a request whose lock this phone cannot open
    /// is money destroyed by paying it.
    private func loadP2PK() throws -> UInt64 {
        if let p2pkStored { return p2pkStored }
        guard FileManager.default.fileExists(atPath: p2pkURL.path) else {
            p2pkStored = 0; p2pkQuoteStored = nil; p2pkQuoteUnreadable = nil
            return 0
        }
        guard let data = try? Data(contentsOf: p2pkURL), let parsed = Self.parseP2PK(data) else {
            print("[foxy] lock keys: the index file could not be read; no lock key is handed out")
            throw Failure.unreadable
        }
        p2pkStored = parsed
        p2pkQuoteStored = Self.parseP2PKQuote(data)
        p2pkQuoteUnreadable = p2pkQuoteStored == nil ? Self.unreadableP2PKQuote(data) : nil
        return parsed
    }

    /// Lock held. The lock keys' `next`, written with the quote keys' as it stands.
    private func saveP2PK(_ next: UInt64) throws {
        try saveP2PKFile(next: next, quote: p2pkQuoteStored)
    }

    /// Lock held. The quote keys' `next`, written with the lock keys' as it stands.
    private func saveP2PKQuote(_ quote: UInt64) throws {
        try saveP2PKFile(next: try loadP2PK(), quote: quote)
    }

    /// Lock held. `{"next": n}`, and `"quote"` where there is one.
    private func saveP2PKFile(next: UInt64, quote: UInt64?) throws {
        var object: [String: Any] = ["next": NSNumber(value: next)]
        if let quote { object["quote"] = NSNumber(value: quote) } else if let kept = p2pkQuoteUnreadable { object["quote"] = kept }
        do {
            try write(object, to: p2pkURL,
                      beforeRename: { try self.precedeRecordLocked(Self.p2pkFileName, $0) })
        } catch {
            print("[foxy] lock keys: the index was not saved (\(error)); no lock key is handed out")
            throw Failure.unwritable
        }
        p2pkStored = next
        p2pkQuoteStored = quote
        if quote != nil { p2pkQuoteUnreadable = nil }
    }

    /// The file's `"quote"` (the quote keys' `next`), or nil when it has none, or one that is not a whole number an index
    /// could be. None: the lock keys' `next` stands for it, which is never below a quote key the first Build 33 candidates made.
    /// One that cannot be read hands out no quote key (`unreadableP2PKQuote`, outside audit #3).
    static func parseP2PKQuote(_ data: Data) -> UInt64? {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let number = object["quote"] as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
        let double = number.doubleValue
        guard double.isFinite, double >= 0, double.rounded(.towardZero) == double,
              double <= Double(P2PK.largestNext) else { return nil }
        return UInt64(double)
    }

    /// (outside audit #3, Android M3 parity) The file's `"quote"` where it is there and is not one `parseP2PKQuote` reads; nil
    /// where it is missing (the lock keys' `next` then stands for it, as before) or readable.
    static func unreadableP2PKQuote(_ data: Data) -> Any? {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let raw = object["quote"] else { return nil }
        return parseP2PKQuote(data) == nil ? raw : nil
    }

    /// `{"next": n}`, or nil when `next` is missing or is not a whole number an
    /// index could be.
    ///
    /// Keys this build does not know are left alone rather than refused — unlike
    /// the counter file, where every key is a keyset id and an unknown one means
    /// the file is not a counter file at all. Here a newer Foxy may have written
    /// something beside `next`, and ignoring it costs nothing: `next` is the only
    /// value that must not go backwards, and it is read.
    static func parseP2PK(_ data: Data) -> UInt64? {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let number = object["next"] as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
        let double = number.doubleValue
        guard double.isFinite, double >= 0, double.rounded(.towardZero) == double,
              double <= Double(P2PK.largestNext) else { return nil }
        return UInt64(double)
    }

    /// Lock held. Written to a temporary file in the same folder, flushed with
    /// F_FULLFSYNC, renamed over the file, and the folder flushed so the rename
    /// is on the disk too. Then excluded from backups again, because the renamed
    /// file is a new file and would not keep the old one's exclusion.
    ///
    /// `beforeRename`, given the temporary file's fingerprint, runs between the flush and the rename: the counter and
    /// index files' record is written there (`precedeRecordLocked`), so the file is named before it lands. A rename
    /// keeps the bytes and the time, so the file renamed has that fingerprint. If it throws, nothing is renamed.
    private func write(_ object: [String: Any], to url: URL, beforeRename: ((String) throws -> Void)? = nil) throws {
        let fm = FileManager.default
        let temporary = directory.appendingPathComponent(".\(url.lastPathComponent).\(UUID().uuidString).tmp")
        do {
            try fm.createDirectory(at: directory, withIntermediateDirectories: true)
            let data = try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
            try data.write(to: temporary, options: [.withoutOverwriting, .completeFileProtectionUntilFirstUserAuthentication])
            if syncs { try Self.flush(temporary) }
            fileOp("tmpWritten:" + url.lastPathComponent)
            if let beforeRename {
                guard let fingerprint = try Self.fingerprint(temporary) else { throw Failure.unwritable }
                try beforeRename(fingerprint)
            }
            guard rename(temporary.path, url.path) == 0 else { throw Failure.unwritable }
            fileOp("renamed:" + url.lastPathComponent)
            // the rename is the folder's change; losing it would bring the old file back
            if syncs { try? Self.flush(directory) }
        } catch {
            try? fm.removeItem(at: temporary)
            throw error
        }
        var target = url
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        do {
            try target.setResourceValues(values)
        } catch {
            // these are saved, and are not secret; a backup holding them is untidy, not a loss
            print("[foxy] \(url.lastPathComponent): saved, but not excluded from backups: \(error)")
        }
    }

    /// F_FULLFSYNC: the drive writes its cache out, not only the kernel. A file
    /// system that cannot (a test's temporary folder on some disks) gets fsync.
    static func flush(_ url: URL) throws {
        let fd = open(url.path, O_RDONLY)
        guard fd >= 0 else { throw Failure.unwritable }
        defer { close(fd) }
        if fcntl(fd, F_FULLFSYNC) != 0, fsync(fd) != 0 {
            throw Failure.unwritable
        }
    }
}
