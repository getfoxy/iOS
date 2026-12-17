import Foundation

/// What the seed and counter actions need from the phone. `live` is the app's:
/// SeedVault's keychain, the counter file, the typed words and the migration
/// window. FoxyTests and tools/nativetests run the same actions with a vault of
/// their own, so every reply can be checked for words (review L12).
struct SeedEnvironment {
    /// SeedVault.seedForSecrets: the saved seed, under its unlock and prompt.
    var savedSeed: () -> SeedVault.SecretsSeed
    /* Whether a seed is there, without reading it and without asking the
     * person for anything: true, false, or nil when the keychain would not
     * say. The launch uses this; reading is for when the secret is wanted. */
    var seedPresent: () -> Bool? = { SeedVault.seedIsThere() }
    /// SeedVault.write: nil when written. `confirmReplace` is asked only when a
    /// different seed is saved and `replace` is true.
    var write: (_ words: String, _ replace: Bool, _ keepCandidate: String?, _ confirmReplace: () -> Bool) -> String?
    /// SeedVault.delete: true only when no seed is left.
    var delete: () -> Bool
    var counters: CounterStore
    var candidates: SeedCandidates
    var wordlist: () -> [String]?
    var generate: (_ wordlist: [String]) throws -> String
    var migrationWindowOpen: () -> Bool
    var closeMigrationWindow: (_ why: String) -> Void
    /// Where countersImport records that it has answered.
    var defaults: UserDefaults
    /// SeedVault.passcodeSet. A phone with no passcode has no Face ID or passcode
    /// to ask before a replace or delete, so it goes ahead on the alert, and the
    /// page warns (a deliberate decision).
    var passcodeSet: () -> Bool = { true }
    /// What the person asked to stand in front of the seed (SeedVault.protection).
    var protection: () -> SeedVault.Protection = { SeedVault.protection }
    /// SeedVault.setProtection: nil when the seed is where the mode says.
    var setProtection: (_ mode: SeedVault.Protection) -> String? = { SeedVault.setProtection($0) }
    /// An ERASE's new wallet starts as a new installation's does, with nothing in front of its seed (SeedVault.protection
    /// `.none`): the page, wiped too, offers SECURE FOXY again, and kept at `.device` the phone said otherwise (STR-M7).
    var resetProtection: () -> Void = { SeedVault.protection = .none }
    /// CounterStore.moveAside, for a seed that has just been replaced. FoxyTests
    /// stands in one that fails, which is the case `adopt` must survive.
    var setCountersAside: (_ store: CounterStore) throws -> Void = { try $0.moveAside() }
    /// Told each step of a seed change as it is done (SeedActions.step…); FoxyTests take the phone as a killed
    /// process leaves it there (SeedAdoptOrderTests).
    var step: (String) -> Void = { _ in }
    /// Every card's viewing key (CardViewKeys, `foxy.card.view.v1.*`) let go when the seed is deleted or replaced: the next
    /// wallet on this phone reads no notes about the old one's cards (outside review of Build 31, H14). A card's secret c
    /// (CardSecrets) is not touched (the keeper, 2026-11-23). Nothing by default, so a test never reaches the Mac's keychain.
    var forgetCardViews: () -> Void = {}

    /// `live`'s forgetCardViews: the keychain items under CardViewKeys.prefix, by name alone (no value read, no prompt).
    static func forgetCardViewsInKeychain() {
        let gone = SeedStore.deleteAll(prefix: CardViewKeys.prefix)
        if gone > 0 { print("[foxy] seed: \(gone) card viewing key(s) let go with the seed") }
    }

    /// Every 24-hour Cashu-code Nostr inbox key (`RequestKeys`) let go when the seed is deleted or replaced.
    /// Nothing by default, so a test never reaches the Mac's keychain unless wired.
    var forgetRequestKeys: () -> Void = {}

    static func forgetRequestKeysInKeychain() {
        if RequestKeys.forgetAll() {
            print("[foxy] seed: saved request keys let go with the seed")
        }
    }

    /// The tag of the seed on the phone when it is known without reading the seed or asking the person anything
    /// (`StoreSeedTag.current`: this process's own knowledge, or the keychain note the seed's date vouches for), nil
    /// otherwise. The counter actions that read no seed settle the files with it (`settleCounters`); nil, they read
    /// the seed instead. FoxyTests give their own; nil by default, so a test never reads the Mac's keychain.
    var currentTag: () -> String? = { nil }

    /* The native store keeps a fingerprint of the seed it was made under (StoreSeedTag, Foxy/WebStore/StoreLaunch.swift):
     * told here of a seed read for something else (never read for this alone, so never a prompt of its own), and of
     * every seed made, replaced or deleted, in the same step. nil outside the app. */
    static var seedSeen: ((NUT13.Seed) -> Void)?
    static var seedChanged: ((NUT13.Seed?) -> Void)?
    /// true: the seed read is not the one the native store's file was made under while the file is the wallet's truth
    /// (StoreSeedTag.refuses): nothing is derived from it for that wallet, and the session is stopped.
    static var seedRefused: ((NUT13.Seed) -> Bool)?

    static let live = SeedEnvironment(
        savedSeed: { SeedVault.seedForSecrets() },
        write: { words, replace, keep, confirm in
            SeedVault.write(words, replace: replace, keepCandidate: keep, confirmReplace: confirm)
        },
        delete: { SeedVault.delete() },
        counters: .shared,
        candidates: .shared,
        wordlist: { BIP39.english },
        generate: { try BIP39.generate(wordlist: $0) },
        migrationWindowOpen: { SeedMigrationWindow.isOpen },
        closeMigrationWindow: { SeedMigrationWindow.close($0) },
        defaults: .standard,
        passcodeSet: { SeedVault.passcodeSet },
        forgetCardViews: { SeedEnvironment.forgetCardViewsInKeychain() },
        forgetRequestKeys: { SeedEnvironment.forgetRequestKeysInKeychain() },
        currentTag: { StoreSeedTag.current() })
}

/// An action's answer to the page: JSON text, or a plain error. Never both.
struct SeedReply: Equatable {
    let text: String?
    let error: String?

    static func answer(_ text: String) -> SeedReply { SeedReply(text: text, error: nil) }
    static func refuse(_ error: String) -> SeedReply { SeedReply(text: nil, error: error) }
}

/// The seed and counter actions (THREAT-MODEL.md §1, SEED-HANDLING.md) after
/// their input checks, apart from the bridge. NativeSeedBridge.swift runs each on
/// seedQueue with `SeedEnvironment.live`. A reply is one of the agreed JSON
/// objects, NUT13.reply, or a fixed message: no words, and no seed, ever.
enum SeedActions {
    /// A keyset's counters: `start` is unused by counterReserve.
    struct CounterRequest: Equatable {
        /// Lowercase, so "00AB…" and "00ab…" are one keyset's counters, not two.
        let keysetId: String
        let version: UInt8
        let start: UInt64
        let count: Int
    }

    struct RestoreRequest: Equatable {
        let range: CounterRequest
        let candidate: String?
    }

    struct AdvanceRequest: Equatable {
        let keysetId: String
        let next: UInt64
    }

    /// p2pkPubkeys' range of lock-key indices.
    struct P2PKRange: Equatable {
        let start: UInt64
        let count: Int
    }

    /// A refusal that is its own message.
    struct Refusal: Error {
        let message: String
    }

    /// The steps of a seed change (`SeedEnvironment.step`), for the tests that cut one off at each
    /// (SeedAdoptOrderTests; the same names as Android's SeedActions.STEP_…).
    static let stepSeedChecked = "seedChecked"
    static let stepWritten = "written"
    static let stepSetAside = "setAside"
    static let stepMarked = "marked"
    static let stepRaised = "raised"
    static let stepReached = "reached"
    static let stepDeleted = "deleted"
    /// seedWipe: the files settled for the saved seed, before the delete.
    static let stepSettled = "settled"

    // MARK: Replies

    /// A JSON object as text, keys sorted.
    static func json(_ object: [String: Any]) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]),
              let text = String(data: data, encoding: .utf8) else { return "{}" }
        return text
    }

    static func countersReply(_ counters: [String: UInt64]) -> String {
        json(["counters": counters.mapValues { NSNumber(value: $0) }])
    }

    static func problem(_ error: Error) -> String {
        switch error {
        case let refusal as Refusal:
            return refusal.message
        case let failure as CounterStore.Failure:
            return failure.message
        case let failure as SeedCandidates.Failure:
            switch failure {
            case .unknown: return "unknown candidate"
            case .outsideWindow: return "outside the restore window"
            case .full: return "too many candidates"
            case .tooManyKeysets: return CounterStore.Failure.tooManyKeysets.message
            case .notAPhrase, .platform: return "the words could not be read"
            }
        // An index no window reaches, and one past 2^31, are the same answer:
        // not a lock key you may have now. The bridge refuses the second before
        // it gets here, so this is belt and braces.
        case P2PK.Failure.badIndex:
            return "outside the lock-key window"
        // an Ecash ID's one-time key (CashuID.swift)
        case CashuID.Failure.notLocked:
            return "That ecash is not locked to this Ecash ID."
        case CashuID.Failure.badPoint, CashuID.Failure.badTweak:
            return "That is not a payment to this Ecash ID."
        default:
            // NUT13: an invalid BIP-32 child or r = 0, about 1 in 2^127, never a different key instead
            return "the secrets could not be derived"
        }
    }

    /// The saved seed for derivation. On seedQueue.
    static func readSavedSeed(_ env: SeedEnvironment) throws -> NUT13.Seed {
        switch env.savedSeed() {
        case .found(let seed):
            SeedEnvironment.seedSeen?(seed)
            if SeedEnvironment.seedRefused?(seed) == true {
                throw Refusal(message: "the words on this phone are not the ones this wallet's store was made with")
            }
            return seed
        case .absent: throw Refusal(message: "no seed")
        case .failed: throw Refusal(message: "the seed could not be read")
        }
    }

    /// The saved seed, for a use of the counter, lock-key or reach files with it: those files are made the seed's
    /// first (CounterStore.belongTo), so files another seed's change left behind are never counted on for this one
    /// (docs/SEED-ADOPT-ORDER.md).
    ///
    /// `belongTo` and the use that follows are two holds of CounterStore's lock; no seed change comes between them
    /// because every seed and counter action runs on the one serial seedQueue (NativeSeedBridge), and a seed change is
    /// one of those actions (review 2026-11-20 E).
    static func seedForCounters(_ env: SeedEnvironment) throws -> NUT13.Seed {
        let seed = try readSavedSeed(env)
        try env.counters.belongTo(seed)
        return seed
    }

    /// The saved seed for a lock-key walk (p2pkPubkeys) and the key a walk opened (p2pkKey): the files made the seed's
    /// where they can be, as `seedForCounters` does, but a counter or index file that cannot be read, or made the seed's,
    /// does not stop them: they read neither, and a walk is the only way a locked token whose row is gone is opened
    /// (STR-L1). What a walk served goes with any seed change (CounterStore.moveAside).
    static func seedForWalk(_ env: SeedEnvironment) throws -> NUT13.Seed {
        let seed = try readSavedSeed(env)
        do { try env.counters.belongTo(seed) } catch { print("[foxy] lock keys: the files are not settled for the seed (\(problem(error))); the walk goes on") }
        return seed
    }

    /// For the counter actions that derive nothing (counterSnapshot, a peek, counterAdvance, countersImport): the
    /// files made the saved seed's before they are read or moved, as for the ones that derive (review 2026-11-20
    /// F1). Left to the next reserve, another seed's files answered for this seed, and a move into them was set aside
    /// with them. With the seed's tag known without a prompt (`currentTag`) the seed is not read; otherwise it is,
    /// as a reserve reads it.
    static func settleCounters(_ env: SeedEnvironment) throws {
        if let tag = env.currentTag(), CounterStore.isTag(tag) {
            try env.counters.belongTo(tag: tag)
        } else {
            _ = try seedForCounters(env)
        }
    }

    /// The files now count for `words`' seed (CounterStore.markSeed), tried twice; false when that could not be
    /// written.
    @discardableResult
    private static func markSeed(_ env: SeedEnvironment, words: String) -> Bool {
        guard let seed = try? NUT13.seed(mnemonic: words), let tag = StoreSeedTag.tag(seed) else { return false }
        for attempt in 1...2 {
            do {
                try env.counters.markSeed(tag)
                return true
            } catch {
                print("[foxy] seed: whose counters these are was not written (\(problem(error)), attempt \(attempt))")
            }
        }
        return false
    }

    // MARK: Seed status and creation

    /// seedStatus { quiet } → {"exists": true|false}.
    ///
    /// Quiet answers from the keychain's own record that an item is there,
    /// which asks the person for nothing. Otherwise it reads the seed, which
    /// is Face ID or the passcode — the page uses that deliberately, once per
    /// visit, to have the seed ready (FoxyWallet.openSeedForVisit).
    ///
    /// The launch asks quietly now: a fresh install with no money was made to
    /// show a Face ID prompt before it had anything to protect.
    static func status(_ env: SeedEnvironment, quiet: Bool = false) -> SeedReply {
        let noPasscodeQuiet = !env.passcodeSet()
        if quiet {
            switch env.seedPresent() {
            case .some(true):
                env.closeMigrationWindow("a seed is saved")
                return .answer(json(noPasscodeQuiet ? ["exists": true, "passcode": false] : ["exists": true]))
            case .some(false):
                return .answer(json(noPasscodeQuiet ? ["exists": false, "passcode": false] : ["exists": false]))
            case .none:
                return .refuse("the seed could not be read")
            }
        }
        return statusByReading(env)
    }

    private static func statusByReading(_ env: SeedEnvironment) -> SeedReply {
        // "passcode": false only when there is none, so the answer on a phone with
        // one is unchanged
        let noPasscode = !env.passcodeSet()
        switch env.savedSeed() {
        case .found:
            env.closeMigrationWindow("a seed is saved")
            return .answer(json(noPasscode ? ["exists": true, "passcode": false] : ["exists": true]))
        case .absent:
            return .answer(json(noPasscode ? ["exists": false, "passcode": false] : ["exists": false]))
        case .failed:
            return .refuse("the seed could not be read")
        }
    }

    /// seedCreate {} → {"created": true}, or "a seed already exists". Twelve
    /// words made here, where no seed is saved, and written with SeedVault's
    /// rules, which never replace a saved seed.
    static func create(_ env: SeedEnvironment) -> SeedReply {
        switch env.savedSeed() {
        case .found: return .refuse("a seed already exists")
        case .failed: return .refuse("the seed could not be read")
        case .absent: break
        }
        /* No seed: no wallet owns a card viewing key left on the phone. A wipe cut off between its delete and its
         * forgetCardViews left the old wallet's keys for the next one to read (outside review of Build 32, L9; H14). */
        env.forgetCardViews()
        env.forgetRequestKeys()
        guard let wordlist = env.wordlist() else { return .refuse("the wordlist could not be checked") }
        // Counters, a lock-key index or a reach with no seed beside them belong
        // to a seed that is gone. The new seed starts from zero, where another
        // wallet's restore looks.
        if env.counters.holdsAnything() {
            do {
                try env.counters.moveAside()
            } catch {
                return .refuse(problem(error))
            }
        }
        let words: String
        do {
            words = try env.generate(wordlist)
        } catch {
            return .refuse("the seed could not be made")
        }
        if let problem = env.write(words, false, nil, { false }) { return .refuse(problem) }
        env.step(stepWritten)
        /* Not refused when this fails twice: the seed is saved, and "not made" would be untrue. Nothing counts on
         * meanwhile: the files are set aside and empty (a lock-key index that would not move counts on under another
         * seed, which reuses no key), and every counter action, those that derive nothing included, settles them for
         * the saved seed first (CounterStore.belongTo, settleCounters). */
        if !markSeed(env, words: words) {
            print("[foxy] seed: made and saved; whose counters these are is written at the seed's first use")
        }
        env.step(stepMarked)
        SeedEnvironment.seedChanged?(try? NUT13.seed(mnemonic: words))
        print("[foxy] seed: made on the phone and saved")
        env.closeMigrationWindow("a seed was made on the phone")
        return .answer(json(["created": true]))
    }

    // MARK: Moving words the page still holds

    /// The decision, apart from the keychain: a different saved seed is never
    /// written over, a saved seed is compared whether the window is open or not,
    /// and words are written only where the window is open and no seed is saved.
    /// `write` is SeedVault.write with replace false. On seedQueue.
    static func decideMigration(_ phrase: String, windowOpen: Bool, saved: SeedVault.SecretsSeed,
                                write: (String) -> String?) -> SeedMigrationWindow.Outcome {
        let compared: SeedMigrationWindow.Saved
        switch saved {
        case .failed:
            compared = .failed
        case .absent:
            compared = .absent
        case .found(let seed):
            // compared as BIP-39 seeds, as seedAdopt compares: the seed is what the money is under
            guard let typed = try? NUT13.seed(mnemonic: phrase) else { return .refused("the words could not be read") }
            compared = .found(same: seed.sameBytes(as: typed))
        }
        switch SeedMigrationWindow.step(open: windowOpen, saved: compared) {
        case .answer(let outcome):
            if outcome == .different {
                print("[foxy] seed migrate: the page held words of a different seed than the saved one; nothing was changed")
            }
            return outcome
        case .write:
            guard let problem = write(phrase) else { return .migrated }
            // A seed saved between the read and the write: SeedVault.write reads
            // again and refuses to replace it. Still the different-seed answer.
            if problem.hasPrefix("A different seed") {
                print("[foxy] seed migrate: a different seed was saved meanwhile; nothing was changed")
                return .different
            }
            return .refused(problem)
        }
    }

    static func migrateReply(_ outcome: SeedMigrationWindow.Outcome) -> SeedReply {
        switch outcome {
        case .migrated: return .answer(json(["migrated": true]))
        case .same: return .answer(json(["migrated": false, "same": true]))
        case .different: return .answer(json(["migrated": false, "different": true]))
        case .refused(let why): return .refuse(why)
        }
    }

    /// seedMigrate {words}, checked → migrated, same or different; "no migration
    /// here" only with the window closed and no seed saved. The words live in
    /// this request only. The counters are left alone.
    ///
    /// `confirmWrite` is asked before words are written, and only then: the
    /// alert and Face ID or the passcode that seedAdopt asks (the bridge's). It
    /// was the one way into the seed that asked nobody, so a script in the page,
    /// in the window and with no seed saved, could make words it knew the
    /// wallet's seed. A no is "Nothing was changed.", which leaves the window
    /// open, so an old install's words can still be moved at the next launch.
    static func migrate(_ phrase: String, env: SeedEnvironment, confirmWrite: () -> Bool) -> SeedReply {
        let outcome = decideMigration(phrase, windowOpen: env.migrationWindowOpen(), saved: env.savedSeed()) { words in
            guard confirmWrite() else { return "Nothing was changed." }
            /* No seed is saved (only then is anything written): files here are a seed's that is gone (an ERASE cut off
             * after its delete), set aside before the write as seedCreate does, so the words written never count on
             * from them. Their own seed takes them back when it returns (review 2026-11-20 round 2, L4). */
            if env.counters.holdsAnything() {
                do {
                    try env.counters.moveAside()
                } catch {
                    return problem(error)
                }
            }
            if let problem = env.write(words, false, nil, { false }) { return problem }
            /* A seed saved where there was none: told as seedCreate and seedAdopt tell it, so the store's seed tag and this
             * process's note of it are the new seed's at once (outside audit 2026-12-11, M8). */
            SeedEnvironment.seedChanged?(try? NUT13.seed(mnemonic: words))
            return nil
        }
        if outcome == .migrated { print("[foxy] seed migrate: the page's old words are now the saved seed") }
        if SeedMigrationWindow.closes(after: outcome) { env.closeMigrationWindow("seedMigrate answered") }
        return migrateReply(outcome)
    }

    // MARK: Counters

    /// countersImport {counters} → {"counters": {...}}, once per install.
    static func countersImport(_ incoming: [String: UInt64], env: SeedEnvironment) -> SeedReply {
        do {
            try settleCounters(env)
            return .answer(countersReply(try env.counters.importOnce(incoming, defaults: env.defaults)))
        } catch {
            return .refuse(problem(error))
        }
    }

    /// counterSnapshot {} → {"counters": {...}, "reach": {slot: end}}: the reach is
    /// how far a restore from typed words read each slot (CounterStore.reach).
    static func counterSnapshot(_ env: SeedEnvironment) -> SeedReply {
        do {
            try settleCounters(env)
            let counters = try env.counters.snapshot()
            let reach = env.counters.reachAll()
            return .answer(json(["counters": counters.mapValues { NSNumber(value: $0) },
                                 "reach": reach.mapValues { NSNumber(value: $0) }]))
        } catch {
            return .refuse(problem(error))
        }
    }

    /// counterAdvance {keysetId, next} → {"keysetId", "next"}: the value now stored.
    static func counterAdvance(_ request: AdvanceRequest, env: SeedEnvironment) -> SeedReply {
        do {
            try settleCounters(env)
            let stored = try env.counters.advance(request.keysetId, to: request.next)
            return .answer(json(["keysetId": request.keysetId, "next": NSNumber(value: stored)]))
        } catch {
            return .refuse(problem(error))
        }
    }

    /// counterReserve {keysetId, count}: `next ..< next + count`, reserved first.
    static func counterReserve(_ request: CounterRequest, env: SeedEnvironment) -> SeedReply {
        do {
            guard request.count > 0 else {
                // a peek: nothing moved, and nothing derived; the seed read only where its tag is not known
                try settleCounters(env)
                let next = try env.counters.reserve(request.keysetId, version: request.version, count: 0)
                return .answer(NUT13.reply(keysetId: request.keysetId, start: next, pairs: []))
            }
            // the seed before the counters: without one, none are used up
            let seed = try seedForCounters(env)
            let start = try env.counters.reserve(request.keysetId, version: request.version, count: request.count)
            let pairs = try NUT13.derive(seed: seed, keysetId: request.keysetId, start: start, count: request.count)
            return .answer(NUT13.reply(keysetId: request.keysetId, start: start, pairs: pairs))
        } catch {
            return .refuse(problem(error))
        }
    }

    /// counterReserveAt {keysetId, start, count}: exactly that range; the counters
    /// below it are burnt. Below next is "range already issued"; more than 100 past
    /// it is "too far ahead". Both are refused before any Face ID prompt.
    static func counterReserveAt(_ request: CounterRequest, env: SeedEnvironment) -> SeedReply {
        do {
            let current = try env.counters.next(request.keysetId)
            guard current <= request.start else { throw CounterStore.Failure.alreadyIssued }
            guard CounterRules.reserveAt(current: current, start: request.start) == .allowed else {
                throw CounterStore.Failure.tooFarAhead
            }
            // the files the seed's first; reserve(at:) checks "already issued" and "too far ahead" again against them
            let seed = try seedForCounters(env)
            try env.counters.reserve(request.keysetId, version: request.version, at: request.start, count: request.count)
            let pairs = try NUT13.derive(seed: seed, keysetId: request.keysetId, start: request.start, count: request.count)
            return .answer(NUT13.reply(keysetId: request.keysetId, start: request.start, pairs: pairs))
        } catch {
            return .refuse(problem(error))
        }
    }

    // MARK: Restore

    /// restoreSecrets {keysetId, start, count, candidate?}: counters unchanged.
    /// The saved seed only inside RestoreWindow; a candidate's words from 0,
    /// contiguously, up to 20,000 per derivation path. Each range handed out is
    /// noted for its counter entry: counterAdvance may move the counter to it.
    static func restoreSecrets(_ request: RestoreRequest, env: SeedEnvironment) -> SeedReply {
        let range = request.range
        do {
            let seed: NUT13.Seed
            if let candidate = request.candidate {
                seed = try env.candidates.serve(candidate, keysetId: range.keysetId, start: range.start, count: range.count)
            } else {
                // as far as the counter, or as far as an adopted restore already read (CounterStore.reach)
                func inside() throws -> Bool {
                    let next = max(try env.counters.next(range.keysetId), env.counters.reach(range.keysetId))
                    return RestoreWindow.savedSeedAllowed(start: range.start, count: range.count, next: next)
                }
                guard try inside() else { throw Refusal(message: "outside the restore window") }
                let saved = try seedForCounters(env)
                // and again once the files are the seed's: another seed's counters and reach widen nothing
                guard try inside() else { throw Refusal(message: "outside the restore window") }
                seed = saved
            }
            let pairs = try NUT13.derive(seed: seed, keysetId: range.keysetId, start: range.start, count: range.count)
            // a candidate's seed widens nothing for the saved seed's counters (B3-H8)
            if request.candidate == nil {
                env.counters.noteServed(range.keysetId, end: range.start + UInt64(range.count))
            }
            return .answer(NUT13.reply(keysetId: range.keysetId, start: range.start, pairs: pairs))
        } catch {
            return .refuse(problem(error))
        }
    }

    // MARK: The keys a payment request locks ecash to (P2PK.swift)

    /// p2pkReserve {count} → {"start", "next", "pubkeys"}: the public keys for
    /// `next ..< next + count`, which is reserved first. A count of 0 is a peek,
    /// with no seed read and nothing moved.
    ///
    /// Only the public halves come back. The private half of one index is
    /// p2pkKey's answer, asked for when there is ecash to open, so a page that
    /// primes a pool of locks is not also holding the keys that open them.
    /// `use`: a lock key's path or a quote key's (P2PK.Use), each from its own index (CounterStore.p2pkQuoteReserve: the
    /// quote keys' has no pace and no 20,000); the answer says which.
    static func p2pkReserve(count: Int, env: SeedEnvironment, use: P2PK.Use = .lock) -> SeedReply {
        do {
            guard count > 0 else {
                // a peek, settled as counterReserve's is
                try settleCounters(env)
                let next = use == .quote ? try env.counters.p2pkQuoteReserve(count: 0) : try env.counters.p2pkReserve(count: 0)
                return .answer(P2PK.pubkeysReply(start: next, next: next, pubkeys: [], use: use))
            }
            // the seed before the index: without one, no index is used up
            let seed = try seedForCounters(env)
            let start = use == .quote ? try env.counters.p2pkQuoteReserve(count: count) : try env.counters.p2pkReserve(count: count)
            let keys = try P2PK.publicKeys(seed: seed, start: start, count: count, use: use)
            return .answer(P2PK.pubkeysReply(start: start, next: start + UInt64(count), pubkeys: keys, use: use))
        } catch {
            return .refuse(problem(error))
        }
    }

    /// p2pkPubkeys {start, count} → the same shape, moving nothing.
    ///
    /// This is the restore: a token in hand is locked to a public key, and
    /// nothing on this phone says which index derived it — the row that knew was
    /// in the old phone's storage. The page walks the path and compares. Each
    /// range is noted, so p2pkKey will answer for an index inside it.
    ///
    /// It needs no index file and must not be stopped by one. Reserving on a file
    /// that cannot be read is rightly refused — starting again from 0 would
    /// derive keys this phone has already put in requests — but this reads
    /// nothing and moves nothing, and refusing it over a damaged one-number file
    /// would make every P2PK-locked token in hand unopenable, for good, with no
    /// way out of the app (review finding). `next` is told for information;
    /// unreadable, it is told as 0.
    static func p2pkPubkeys(_ range: P2PKRange, env: SeedEnvironment, use: P2PK.Use = .lock) -> SeedReply {
        do {
            /* The saved seed, with the files made its own where they can be; a counter or index file that cannot be
             * read must not stop a walk that reads neither (STR-L1). A seed change resets what was served either way. */
            let seed = try seedForWalk(env)
            let keys = try P2PK.publicKeys(seed: seed, start: range.start, count: range.count, use: use)
            // (each use's own index and its own served end: a quote walk opens no lock key)
            let next = (try? (use == .quote ? env.counters.p2pkQuoteNext() : env.counters.p2pkNext())) ?? 0
            if use == .quote {
                env.counters.noteQuoteServed(end: range.start + UInt64(range.count))
            } else {
                env.counters.noteP2PKServed(end: range.start + UInt64(range.count))
            }
            return .answer(P2PK.pubkeysReply(start: range.start, next: next, pubkeys: keys, use: use))
        } catch {
            return .refuse(problem(error))
        }
    }

    /// p2pkKey {index} → {"index", "privkey", "pubkey"}: the private half, for
    /// an index inside the window (P2PK.keyAllowed).
    ///
    /// The public key goes back with it so the page can check the key it is about
    /// to spend with against the one its row kept. A row written under a seed
    /// that has since been replaced names a public key this seed does not derive,
    /// and that comparison is the only thing that catches it — the index alone
    /// says nothing about which seed it belonged to.
    static func p2pkKey(index: UInt64, env: SeedEnvironment, use: P2PK.Use = .lock) -> SeedReply {
        do {
            /* The window a scan opened is memory's, and needs no file.
             *
             * Asked in that order on purpose. An index a scan has already walked
             * to is answered whether the index file can be read or not; reading
             * the file first made a damaged one-number file the end of every
             * P2PK-locked token in hand, for good, with the scan that found the
             * key having worked perfectly (review finding). The other half
             * of the window — "near what has been reserved" — is what the file
             * is the only record of, so that half still needs it, and a file
             * that cannot be read still refuses there.
             *
             * `index` past the last normal child is refused either way:
             * `keyAllowed` says no, and `P2PK.derive` would throw `.badIndex`. */
            // (a quote key's window is its own index's and its own walks', Build 33)
            let served = { use == .quote ? env.counters.highestQuoteServed() : env.counters.highestP2PKServed() }
            func inside() throws -> Bool {
                if P2PK.keyAllowed(index: index, next: 0, served: served()) { return true }
                let next = use == .quote ? try env.counters.p2pkQuoteNext() : try env.counters.p2pkNext()
                return P2PK.keyAllowed(index: index, next: next, served: served())
            }
            guard try inside() else { throw Refusal(message: "outside the lock-key window") }
            /* Inside what a scan walked this session: the saved seed is enough, and a counter or index file that
             * cannot be read (or made the seed's) does not stop it (STR-L1). The walk was this seed's: a seed change
             * clears what was served. Otherwise the files are made the seed's first, as every use of them is. */
            let seed: NUT13.Seed
            if index < served() {
                seed = try seedForWalk(env)
            } else {
                seed = try seedForCounters(env)
            }
            // and again once the index is the seed's
            guard try inside() else { throw Refusal(message: "outside the lock-key window") }
            var pair = try P2PK.key(seed: seed, index: index, use: use)
            defer { pair.wipe() }
            /* A key asked for at an index a scan found is one this seed used: the index file moved past it, so the key
             * is still answered after a relaunch and no new request reuses it (STR-H5). Not written is not refused. */
            if use == .quote {
                _ = try? env.counters.p2pkQuoteConfirm(index)
            } else {
                _ = try? env.counters.p2pkConfirm(index)
            }
            return .answer(P2PK.keyReply(pair, use: use))
        } catch {
            return .refuse(problem(error))
        }
    }

    // MARK: The Ecash ID (CashuID.swift)

    /// cashuIdSign's request, checked (NativeSeedBridge.cashuIdSignCheck).
    struct CashuIdSignRequest: Equatable {
        let pieces: [CashuID.Piece]
        /// Which of this phone's IDs the pieces were paid to (the one whose inbox heard them); 0 when not said.
        var index: UInt32 = 0
    }

    /// cashuIdSignUnblinded's request, checked (NativeSeedBridge.cashuIdSignUnblindedCheck): the secrets alone.
    struct CashuIdSignUnblindedRequest: Equatable {
        let secrets: [String]
        var index: UInt32 = 0
    }

    /// cashuIdTag's request: the other ID, and the E the tag is bound to.
    struct CashuIdTagRequest: Equatable {
        let peer: [UInt8]
        let e: [UInt8]
        /// Which of this phone's IDs the tag is made with: the one paid, or the one this phone pays as.
        var index: UInt32 = 0
    }

    /// cashuIdEphemeral's request: the receiver's ID, the payment's index and its locktime.
    struct CashuIdEphemeralRequest: Equatable {
        let id: [UInt8]
        let index: UInt32
        let locktime: UInt64
    }

    /// cashuIdPublic {index} → {"id", "nostr", "sig", "recovery"}: ID `index`'s public key (33
    /// bytes), its delivery key's x-only public key (32), from the seed at their own
    /// paths, the ID key's signature binding the two (CashuID.bindDigest), and the
    /// recovery key's x-only public key (32), one for every index. No counter moves; nothing private is answered.
    static func cashuIdPublic(_ env: SeedEnvironment, index: UInt32 = 0) -> SeedReply {
        guard index < CashuID.indexLimit else { return .refuse("bad request") }
        do {
            let keys = try CashuID.publicKeys(seed: try readSavedSeed(env), index: index)
            return .answer(CashuID.publicReply(keys))
        } catch {
            return .refuse(problem(error))
        }
    }

    /// cashuIdSign {pieces: [{secret, e}]} → {"sigs"}: signatures by each piece's
    /// one-time key, over secrets whose lock key is this ID blinded by that piece's
    /// E (NUT-28) and nothing else. The key itself is never answered: with an e of
    /// its own choosing the page could take the ID key out of it (CashuID.swift).
    static func cashuIdSign(pieces: [CashuID.Piece], index: UInt32 = 0, env: SeedEnvironment) -> SeedReply {
        guard !pieces.isEmpty, pieces.count <= CashuID.mostSecrets, index < CashuID.indexLimit,
              pieces.allSatisfy({ CashuID.isPoint($0.e) && CashuID.lockOf($0.secret) != nil }) else { return .refuse("bad request") }
        do {
            let sigs = try CashuID.sign(seed: try readSavedSeed(env), pieces: pieces, index: index)
            return .answer(CashuID.signReply(sigs))
        } catch {
            return .refuse(problem(error))
        }
    }

    /// cashuIdSignUnblinded {secrets} → {"sigs"}: signatures by the ID key itself, over secrets locked to the ID
    /// as it is (not blinded), for one delivery the receiver chose to take anyway (TAKE IT ANYWAY, docs/ECASH-ID.md).
    /// Nothing else is signed by the ID key but the binding of its delivery key. Logged every time it signs; the
    /// key is never answered.
    static func cashuIdSignUnblinded(secrets: [String], index: UInt32 = 0, env: SeedEnvironment) -> SeedReply {
        guard !secrets.isEmpty, secrets.count <= CashuID.mostSecrets, index < CashuID.indexLimit,
              secrets.allSatisfy({ CashuID.lockOf($0) != nil }) else { return .refuse("bad request") }
        do {
            let sigs = try CashuID.signUnblinded(seed: try readSavedSeed(env), secrets: secrets, index: index)
            print("[foxy] ecash id: the ID key of ID \(index) itself signed \(sigs.count) piece(s) of one delivery paid to it unblinded,"
                  + " on the receiver's TAKE IT ANYWAY")
            return .answer(CashuID.signReply(sigs))
        } catch {
            return .refuse(problem(error))
        }
    }

    /// cashuIdTag {peer, e} → {"tag"}: SHA-256("foxy-cashu-id-from-v1" ‖ x(d·peer) ‖ E),
    /// the payer's name on a delivery proved; the same on both sides.
    static func cashuIdTag(peer: [UInt8], e: [UInt8], index: UInt32 = 0, env: SeedEnvironment) -> SeedReply {
        guard CashuID.isPoint(peer), CashuID.isPoint(e), index < CashuID.indexLimit else { return .refuse("bad request") }
        do {
            let tag = try CashuID.tag(seed: try readSavedSeed(env), peer: peer, e: e, index: index)
            return .answer(CashuID.tagReply(tag))
        } catch {
            return .refuse(problem(error))
        }
    }

    /// cashuIdEphemeral {to, index, locktime} → {"base"}: what one payment's
    /// throwaway keys come from (CashuID.payBase). Its keys are the payer's own, for
    /// that payment alone; the paying key itself is never answered.
    static func cashuIdEphemeral(id: [UInt8], index: UInt32, locktime: UInt64, env: SeedEnvironment) -> SeedReply {
        guard CashuID.isPoint(id) else { return .refuse("bad request") }
        do {
            let base = try CashuID.payBase(seed: try readSavedSeed(env), id: id, index: index, locktime: locktime)
            return .answer(CashuID.baseReply(base))
        } catch {
            return .refuse(problem(error))
        }
    }

    /// The delivery key's private half, for the inbox that listens on it and for
    /// nothing else (FoxyBridge+CashuID.swift). Native only: no action answers it.
    /// The caller wipes it.
    static func cashuIdDeliverySecret(_ env: SeedEnvironment) throws -> [UInt8] {
        let seed = try readSavedSeed(env)
        return try CashuID.secret(seed: seed, path: CashuID.deliveryPath)
    }

    /// The delivery keys of the IDs at `indexes`, in that order, the seed read once: for the inbox that listens on all
    /// of them together, and for nothing else. Native only. The caller wipes them.
    static func cashuIdDeliverySecrets(_ env: SeedEnvironment, indexes: [UInt32]) throws -> [[UInt8]] {
        let seed = try readSavedSeed(env)
        var out: [[UInt8]] = []
        do {
            for index in indexes { out.append(try CashuID.secret(seed: seed, path: CashuID.deliveryPath(index))) }
        } catch {
            for i in out.indices { NUT13.wipe(&out[i]) }
            throw error
        }
        return out
    }

    /// The recovery key's private half, for the inbox that reads this phone's own
    /// copies back after a restore and for nothing else (FoxyBridge+CashuID.swift).
    /// Native only: no action answers it. The caller wipes it.
    static func cashuIdRecoverySecret(_ env: SeedEnvironment) throws -> [UInt8] {
        let seed = try readSavedSeed(env)
        return try CashuID.secret(seed: seed, path: CashuID.recoveryPath)
    }

    // MARK: A card's owner key

    /// cardOwnerKey {key} → {"pub"}: the owner PUBLIC key for the card whose
    /// compressed public key is `key`, 65 bytes uncompressed as 130 lowercase hex
    /// characters (CardOwner, in NUT13.swift). The page gives it to the card at
    /// set-up, with SET_OWNER.
    ///
    /// It depends on the seed and the key and nothing else, so no counter moves
    /// and no window applies. Only the public half is answered.
    static func cardOwnerKey(key: [UInt8], env: SeedEnvironment) -> SeedReply {
        // the bridge refuses this first; here too, so no caller reads the seed for a key that is not one
        guard CardOwner.isCardKey(key) else { return .refuse("bad request") }
        do {
            let seed = try readSavedSeed(env)
            let pub = try CardOwner.publicKey(seed: seed, cardKey: key)
            return .answer(json(["pub": NUT13.hex(pub)]))
        } catch {
            return .refuse(problem(error))
        }
    }

    /// cardOwnerSign {key, label, nonce, value} → {"sig"}: the owner key's
    /// signature, DER as lowercase hex, over "CashuCard/" and the label, the
    /// nonce and the value. The label is one of six and the value has the shape
    /// that label takes; anything else is refused before the seed is read, so the
    /// page cannot have the key sign LOCK_CARD, a time, or anything else it
    /// invents. The answer is the signature and nothing else.
    ///
    /// A page that had been got at can ask for a signature for any card whose key
    /// it knows, but the card gives a nonce only in the tap that holds it, and
    /// only that nonce is good for it.
    ///
    /// A new owner key must be a key (CardOwner.isOwnerKey), checked before the
    /// seed is read. Which requests need the keeper's yes first is the bridge's
    /// (CardOwner.matches, CardOwner.signsUnasked).
    ///
    /// A record (set-card) is signed only when the key its money goes back to is
    /// this phone's own: the lock key this seed derives at the index the request
    /// names (P2PK), an index inside the lock keys the wallet walks (`P2PK.lastScanned`).
    /// Any other key, none, or no index is CardOwner.declined: a
    /// record pointing a card's leftover money at a key the page chose is not
    /// signed, whatever its mint and unit.
    static func cardOwnerSign(_ request: CardOwner.SignRequest, env: SeedEnvironment) -> SeedReply {
        // the bridge checks every shape first; here too, so a request built another way reads no seed
        guard request.isWellFormed else { return .refuse("bad request") }
        guard request.label != .setOwner || CardOwner.isOwnerKey(request.value) else { return .refuse("bad request") }
        if request.label == .setCard, request.refundIndex == nil { return .refuse(CardOwner.declined) }
        // a refund key past the lock keys the wallet walks (P2PK.lastScanned) is one it would never find again
        if request.label == .setCard, let index = request.refundIndex, index >= P2PK.lastScanned { return .refuse(CardOwner.declined) }
        do {
            let seed = try readSavedSeed(env)
            if request.label == .setCard, let index = request.refundIndex {
                let mine = try P2PK.publicKeys(seed: seed, start: index, count: 1).first
                guard let mine, Array(request.value[1..<34]) == mine else {
                    print("[foxy] card: a record whose refund key is not this phone's was not signed")
                    return .refuse(CardOwner.declined)
                }
            }
            let sig = try CardOwner.signature(for: request, seed: seed)
            return .answer(json(["sig": NUT13.hex(sig)]))
        } catch {
            return .refuse(problem(error))
        }
    }

    /// cardOwnerC {key, pinKey, pinSig} → {"envelope", "check"}, {key, c} → {"n"}, or {key, n} → {"c"}: the card's c from these words (CardOwnerC.swift).
    /// The first: s for the card, sealed to its PIN key (whose signature by the card key was checked before this), and the sixteen
    /// bytes a claim ends with; s itself is never answered. The second: which n from 1 the c the card gave back is, 0 where none:
    /// a c the card took from somebody else's envelope. No counter moves and no window applies.
    static func cardOwnerC(_ request: CardOwner.CRequest, env: SeedEnvironment) -> SeedReply {
        guard CardOwner.isCardKey(request.card) else { return .refuse("bad request") }
        do {
            let seed = try readSavedSeed(env)
            var s = CardOwner.ownerS(seed: seed, cardKey: request.card)
            defer { NUT13.wipe(&s) }
            switch request {
            case .seal(_, let pinKey, _):
                let envelope = try CardOwner.envelope(s: s, pinKey: pinKey)
                return .answer(json(["envelope": NUT13.hex(envelope), "check": NUT13.hex(CardOwner.cCheck(s: s))]))
            case .find(_, let c):
                return .answer(json(["n": Int(CardOwner.cNumber(s: s, c: c) ?? 0)]))
            case .derive(_, let n):
                return .answer(json(["c": NUT13.hex(CardOwner.ownerC(s: s, n: n))]))
            }
        } catch {
            return .refuse(problem(error))
        }
    }

    // MARK: Adopting typed words, and wiping

    /// seedAdopt {candidate} → {"adopted": false, "same": true} for the saved
    /// seed's words; otherwise, where a different seed is saved, `confirmReplace`
    /// (the Replace alert, then Face ID or the passcode), then {"adopted": true}
    /// or "Nothing was changed.".
    ///
    /// Either way each counter is raised to at least 300 short of the end the
    /// typed words were served for its keyset (review M2). A scan
    /// ends with three empty batches of 100, so that is the end of the last batch
    /// that held a signature: at most 99 past the last counter used, inside every
    /// restore's reach. Raising to the served end itself put the next ecash past
    /// the three empty batches where every restore stops (found by the live
    /// multi-unit test). A script that walked the words further than
    /// the scan still holds no more than the 300 counters past the raised one. The
    /// candidate is kept: scans still running with it can finish (M6).
    ///
    /// `counters`, where the page sends them: the counters its scans proved, which
    /// are raised to instead, each no further than its keyset was served
    /// (RestoreWindow.adoptedCounters(_:proved:), review R6).
    ///
    /// `reach`, where the page sends it: how far its walks proved each keyset is the
    /// mint's own. Only that raises the reach, each no further than its slot was
    /// served: a mint's made-up answers pushed the served end to 20,000, and the
    /// saved seed then handed out secrets that far (review X1).
    static func adopt(_ candidate: String, counters: [String: UInt64]? = nil, reach: [String: UInt64]? = nil,
                      env: SeedEnvironment, confirmReplace: () -> Bool) -> SeedReply {
        guard let words = env.candidates.phrase(candidate),
              let typed = try? env.candidates.seed(candidate) else {
            return .refuse("unknown candidate")
        }
        let ends = env.candidates.servedEnds(candidate)
        let reachTo = RestoreWindow.adoptedCounters(ends, proved: reach ?? [:])
        let served = counters.map { RestoreWindow.adoptedCounters(ends, proved: $0) } ?? RestoreWindow.adoptedCounters(ends)
        let savedNow = env.savedSeed()
        switch savedNow {
        case .failed:
            return .refuse("the seed could not be read")
        case .found(let saved) where saved.sameBytes(as: typed):
            do {
                try env.counters.belongTo(saved)
                _ = try env.counters.raise(served)
            } catch {
                return .refuse(problem(error))
            }
            env.counters.raiseReach(reachTo)
            // words the person typed on the phone's own restore screen (only seedEnter makes a candidate): a restore the
            // phone started, so for a while a walk's find may move the lock index far (B4-H13, the keeper 2026-12-02, 6b).
            // Only at the candidate's first adoption: the candidate is kept after it (M6), and adopting it again must not
            // reopen the hour (review b30/security L1).
            if env.candidates.firstAdoption(candidate) { env.counters.restoreStarted() }
            return .answer(json(["adopted": false, "same": true]))
        case .found(let saved):
            /* The files named for the seed saved now, and the record brought up to them as they are, before it is
             * replaced: cut off after the write, the next use of the new seed finds them another seed's, unchanged
             * since, and sets them aside (docs/SEED-ADOPT-ORDER.md). An older build's files, named by nothing, would
             * otherwise be taken as the new seed's, and so would the file a write cut off between its record and its
             * rename left. */
            do {
                try env.counters.belongTo(saved)
            } catch {
                return .refuse(problem(error))
            }
        case .absent:
            break
        }
        env.step(stepSeedChecked)
        /* The reach is moved out of the way before the write, after the person's yes (review 2026-11-20 F): one that
         * can be neither deleted nor emptied used to fail the set-aside after the seed was already replaced. Here, a
         * reach that can go neither way (moved, or copied and dropped) refuses the adoption with nothing changed, and
         * one out of the way cannot stop the set-aside. A write that does not happen puts it back. */
        var parkFailed = false
        func park() -> Bool {
            do {
                try env.counters.parkReach()
                return true
            } catch {
                parkFailed = true
                return false
            }
        }
        if case .absent = savedNow, env.counters.holdsAnything() {
            /* No seed saved: whatever is here is a seed's that is gone (an ERASE cut off after its delete), set aside
             * before the write, as seedCreate does, so nothing of it can be taken for the words written. */
            do {
                try env.counters.moveAside()
            } catch {
                return .refuse(problem(error))
            }
        }
        // SeedVault.write asks only when a different seed is saved, and a page
        // script can ask for this, not answer it.
        var declined = false
        let written = env.write(words, true, candidate) {
            let yes = confirmReplace()
            declined = !yes
            return yes && park()
        }
        if parkFailed { return .refuse(CounterStore.Failure.unwritable.message) }
        if declined {
            env.counters.unparkReach()
            return .refuse("Nothing was changed.")
        }
        if let written {
            env.counters.unparkReach()
            /* The keychain, read again after a problem, would not say what it holds (SeedVault.unknownOutcome): taken as
             * written, so the page keeps what it holds as the old seed's (review 2026-11-20 round 3, H1-bis). The
             * counter files stay named for the seed saved before: whichever seed is there at its next use sets them
             * aside or takes them back by the record. */
            if written.hasPrefix(SeedVault.unknownOutcome) {
                print("[foxy] seed: typed words may have been written; the keychain would not say")
                // the new seed is likely written: the old one's card viewing keys go as on success (H14; Build 32, L9).
                // A card's keys are learned again at its next tap.
                env.forgetCardViews()
        env.forgetRequestKeys()
                return .refuse(replacedUnchecked + " (" + written.dropFirst(SeedVault.unknownOutcome.count) + ")")
            }
            return .refuse(written)
        }
        env.step(stepWritten)
        SeedEnvironment.seedChanged?(typed)
        // another seed's wallet now: the old one's card viewing keys go (H14)
        env.forgetCardViews()
        env.forgetRequestKeys()
        env.closeMigrationWindow("typed words were adopted")
        /* The old seed's counters must not count on under the new one. Set aside
         * is how they go; when that fails they are deleted instead, counter
         * file and lock-key index both. Left where they were, the new seed's
         * next ecash took the old seed's high counters, and a restore from the
         * new words, which scans from zero, never reached them. Only when they
         * can be neither set aside nor deleted is this refused, and then nothing
         * more is done with them. */
        var deleted = false
        do {
            try env.setCountersAside(env.counters)
        } catch {
            guard env.counters.discard() else {
                print("[foxy] seed: replaced by typed words; the old counters could be neither set aside nor deleted")
                return .refuse("the seed was replaced, but its old counters could be neither set aside nor deleted")
            }
            deleted = true
        }
        env.step(stepSetAside)
        // only now named for the new seed: from here the files count for it
        do {
            guard let tag = StoreSeedTag.tag(typed) else { throw CounterStore.Failure.unwritable }
            try env.counters.markSeed(tag)
        } catch {
            return .refuse("the seed was replaced, but its counters could not be raised")
        }
        env.step(stepMarked)
        do {
            _ = try env.counters.raise(served)
        } catch {
            return .refuse("the seed was replaced, but its counters could not be raised")
        }
        env.step(stepRaised)
        env.counters.raiseReach(reachTo)
        if env.candidates.firstAdoption(candidate) { env.counters.restoreStarted() }
        env.step(stepReached)
        print(deleted
              ? "[foxy] seed: replaced by typed words; the old counters could not be set aside, so they were deleted, and the new ones raised to what was served"
              : "[foxy] seed: replaced by typed words; the old counters set aside, the new ones raised to what was served")
        return .answer(json(["adopted": true]))
    }

    /// seedAdopt's answer when the keychain would not say whether the words were written: the prefix every refusal
    /// after the write has ("the seed was replaced, but"), so a page that knows only that keeps what it holds.
    static let replacedUnchecked = "the seed was replaced, but the keychain could not say so"

    /// seedAdopt's refusals that come before its keychain write, word for word (tests/fixtures/native-rules.json
    /// `adoptBeforeWrite`; the page's ADOPT_BEFORE_WRITE). The page takes only these, "same", and the keychain's own
    /// "The keychain did not answer (…), so nothing was written." as nothing replaced; every refusal after the write
    /// begins "the seed was replaced, but", and any other answer is taken as maybe written (review 2026-11-20 round 3,
    /// H1-bis). A refusal added before the write goes here too, or the page marks every proof for it, which is safe.
    static let adoptRefusedBeforeWrite = [
        "bad request", "unknown candidate", "the seed could not be read", "Nothing was changed.",
        "Another change to the seed is still waiting. Nothing was changed.",
        CounterStore.Failure.unreadable.message, CounterStore.Failure.unwritable.message,
        CounterStore.Failure.tooManyKeysets.message,
    ]

    /// seedCandidateForget {candidate} → {"forgotten": true}, known or not.
    static func candidateForget(_ candidate: String, env: SeedEnvironment) -> SeedReply {
        env.candidates.forget(candidate)
        return .answer(json(["forgotten": true]))
    }

    /// seedWipe, after the yes: the seed deleted, and checked gone, then its
    /// counters set aside, every candidate dropped and a new seed made.
    // MARK: What stands in front of the seed

    /// seedProtection {} → {"mode": "device"|"none", "passcode": true|false}.
    /// Asks the person for nothing.
    static func protection(_ env: SeedEnvironment) -> SeedReply {
        .answer(json(["mode": env.protection().rawValue, "passcode": env.passcodeSet()]))
    }

    /// seedProtect { mode } → {"mode": …}. The SECURE FOXY card's answer.
    static func setProtection(_ env: SeedEnvironment, mode raw: String) -> SeedReply {
        guard let mode = SeedVault.Protection(rawValue: raw) else {
            return .refuse("that is not a way to keep the seed")
        }
        if let problem = env.setProtection(mode) { return .refuse(problem) }
        return .answer(json(["mode": env.protection().rawValue]))
    }

    static func wipe(_ env: SeedEnvironment) -> SeedReply {
        /* The files settled for the saved seed first, as seedAdopt does before its write (review 2026-11-20 round 2,
         * M2): a record not as the files are (a write cut off between its record and its rename, or an older build's
         * write) left them named `unknown` by the set-aside below, and the seed, restored later, never had them back.
         *
         * Only with the seed's tag known without a prompt (StoreSeedTag.current): an ERASE asks Face ID or the passcode
         * once, and reading the seed here would ask again (round 3, L-b). And never a refusal (round 3, L-a): a tag not
         * known, a record that cannot be written, a file that cannot be read, a full disk: logged, and the ERASE goes
         * on. The set-aside then names what it cannot vouch for `unknown`, which loses no money. */
        if let tag = env.currentTag(), CounterStore.isTag(tag) {
            do {
                try env.counters.belongTo(tag: tag)
            } catch {
                print("[foxy] seed: wiping; the counters not settled first (\(problem(error)))")
            }
        } else {
            print("[foxy] seed: wiping; the counters not settled first (the seed's tag is not known without asking)")
        }
        env.step(stepSettled)
        // the seed items and note, the kept seed and the candidates
        guard env.delete() else { return .refuse("the seed could not be deleted") }
        env.step(stepDeleted)
        SeedEnvironment.seedChanged?(nil)
        env.forgetCardViews()
        env.forgetRequestKeys()
        env.candidates.forgetAll()
        env.resetProtection()
        do {
            try env.counters.moveAside()
        } catch {
            return .refuse("the seed was deleted, but its counters could not be set aside")
        }
        let made = create(env)
        if let error = made.error {
            return .refuse("the seed was deleted, but a new one was not made: \(error)")
        }
        return .answer(json(["wiped": true, "created": true]))
    }
}
