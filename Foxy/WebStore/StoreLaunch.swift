import Foundation
import WebKit
import CryptoKit

/// The launch of the native store (docs/STORAGE.md, "Launch"), between the lock gate and the page.
///
///  - `begin`: off the main queue, a START EMPTY cut short is finished, then the file is opened and checked whole
///    (NativeStore.open), with the phone asked whether it is unlocked before and after. Runs beside the host's look
///    at WebKit's old stores (WebStore.look), which reads them from copies and writes nothing.
///  - `decide`: every decision is StoreStages.decide's. A new file is made at stage 3 only after a file there is
///    renamed aside, with the old stores' on-chain address records in the same transaction (WebStore.carryOnchain)
///    and the meta naming them, and nothing is ever deleted or written in WebKit's store. Where the old stores hold only leftovers (`Leftovers`),
///    their mints are asked first (`LeftoverCheck`), and what is live is written in that same transaction (or, on a
///    file that is the wallet already, in one transaction of its own) as a bring-in round, with the file's meta naming
///    the old stores asked about. An answer that is not clear is the "oldStore" stop, with nothing written.
///  - `preparePage`: a new `gen`, the document-start script, and `.store.js` armed; then the page loads.
///
/// Every step is safe to run twice, so a launch killed anywhere starts again cleanly: nothing is renamed before it is
/// closed, and a new file is made only after the rename.
///
/// Threads. The file's connection is opened without a mutex, so it is used by one thread at a time: by `openQueue`
/// while it is opened, set aside, made or closed (one launch after another, so a launch begun while the one before is
/// still opening waits for it rather than finding the file locked), by the main queue for the launch's own reads
/// before the writer exists, and by the writer's queue alone from then on.
final class StoreLaunch {

    /// The launch outcome for the host.
    enum Outcome {
        /// Load the page: the store is ready for it.
        case load
        /// Back to the lock gate: nothing was decided.
        case wait
        /// A message instead of the page: nothing is sent, nothing changed.
        case stop(String)
    }

    let folder: URL
    let defaults: UserDefaults
    var log: (String) -> Void = { print("[foxy] store: " + $0) }
    /// Whether protected data can be read now (unlocked).
    var unlocked: () -> Bool = { true }

    private(set) var store: NativeStore?
    private(set) var writer: StoreWriter?
    private(set) var link: StoreLink?
    /// The page's mode: the file alone, always.
    let mode = StoreStages.stage
    private(set) var plan: StoreStages.Plan?
    /// The report rows the page is given.
    private var reportRows: [String] = []
    /// What `begin` found, once it has.
    private var opened: Opened?
    /// The old stores' on-chain address records, as `decide` was given them: written into a new file, and only there
    /// (the launch's own, or START EMPTY's), with the meta naming each record given (`WebStore.onchainGiven`).
    private var oldOnchain: [String] = []
    private var oldOnchainGiven = ""
    /// The old stores that hold leftovers, as `decide` was given them, and the rows their mints' answers bring in: the
    /// bring-in record's new value and the meta naming the stores asked about, written with the file's next transaction.
    private var oldLeftovers: [Leftovers.Store] = []
    private var oldLeftoverPrint = ""
    /// The new file's bring-in record and the meta naming the stores asked about (nil while an answer is still owed).
    private var leftoverWrite: (record: String?, print: String?, carried: String?, asked: String?)?
    /// Run once the new file holding them is made (`Answers.brought`).
    private var leftoversWritten: (() -> Void)?
    /// What the launch found (`gather`), once it has.
    private var found: StoreStages.Found?
    /// What the person may choose to leave in the previous version's store at this launch's stop (`LEAVE IT THERE`).
    private var letGoOffer: WebStore.LetGo?
    /// The check under way, if any (`LeftoverCheck`).
    private var check: LeftoverCheck?
    /// Told when the leftovers' check starts (true) and ends (false), for the host's wait.
    var checking: ((Bool) -> Void)?

    /// How the launch asks a mint about the old stores' leftovers. Set by the app (Route, over Tor); nil: nobody can be
    /// asked, and leftovers stop the launch as money does.
    static var leftoverSend: LeftoverCheck.Send?
    /// Whether a request would go anywhere now (Tor up, or the open connection the person chose).
    static var leftoverReady: () -> Bool = { false }
    /// A piece's `Y` from its secret (HashToCurve), nil when it could not be worked out.
    static var leftoverY: (String) -> String? = { _ in nil }
    /// Tests: how long the check waits for a route, and for each answer.
    static var leftoverRouteWait: TimeInterval = 120
    /// Tests: the time the check decides by (an invoice's expiry).
    static var leftoverNow: () -> Date = { Date() }
    static var leftoverAnswerWait: TimeInterval = 45
    /// Tests: how long a check with only invoices whose time ran out waits for a route (LeftoverCheck.extraRouteWait).
    static var leftoverExtraRouteWait: TimeInterval = 20
    /// Tests: how long an invoice whose time ran out waits for its answer (LeftoverCheck.extraAnswerWait).
    static var leftoverExtraAnswerWait: TimeInterval = 15
    /// Tests: the new file, as soon as it is opened and before anything is written to it (on `openQueue`).
    static var newFileOpened: ((NativeStore) -> Void)?
    private var openWaiters: [() -> Void] = []
    /// The page's document-start script for its `gen`.
    private(set) var modeScript: WKUserScript?

    /// The unreadable opens in a row, across launches.
    static let streakKey = "foxy.nativeStore.unreadable"
    /// The tag of a seed this build made, replaced or deleted, until the file has taken it: a write the file refused
    /// (a full disk) is made again by the next read of that seed, or by the next launch when the note vouches for it.
    static let pendingTagKey = "foxy.nativeStore.seedTagPending"
    /// Beside the file: START EMPTY begun, `{"stage": n, "job": "…", "tag": "…"}`, forced to the flash before anything is set
    /// aside and removed when the new file is whole. A launch that finds it finishes the job first.
    static let startingEmptyName = "starting-empty"
    /// In the file START EMPTY made: the id of the job (also in its mark) that made it.
    static let startedEmptyJobKey = "startedEmptyJob"

    /// Every open, set-aside, new file and close of the file, one after another.
    static let openQueue = DispatchQueue(label: "foxy.store.open", qos: .userInitiated)

    static weak var current: StoreLaunch?

    init(folder: URL, defaults: UserDefaults = .standard) {
        self.folder = folder
        self.defaults = defaults
        Self.current = self
    }

    // MARK: The open

    enum Opened {
        case missing
        case good(NativeStore)
        case bad(String, reached: Int?)
        case unreadable(String)
        var state: StoreStages.FileState {
            switch self {
            case .missing: return .missing
            case .good: return .good
            case .bad: return .bad
            case .unreadable: return .unreadable
            }
        }
    }
    private var hint: Int?
    private var wasUnlocked = true

    /// What the open read of a good file, on the open's own thread, so nothing later reads the connection from main.
    private struct Facts {
        var reached = 0
        var seedTag: String?
        /// A seed read in an earlier session that was not the file's (`meta.seedReadOther`): the stop is kept.
        var seedReadOther: String?
        /// The old stores whose leftovers the file was given (`meta.leftovers`).
        var leftovers: String?
        /// The old stores' on-chain records the file was made with (`meta.onchain`, `WebStore.onchainGiven`).
        var onchain: String?
        /// The old stores whose rows carried whole the file was given (`meta.carried`, `Leftovers.carriedMetaKey`).
        var carried: String?
        /// What the file was given of the old stores' questions so far (`meta.leftoversAsked`, `AskedInFile`).
        var asked: String?
        /// A file a START EMPTY finished from an older build's mark, which named no records: this launch's look gives
        /// them (`meta.onchainFromLook` "1"), before anything else is decided.
        var fromLook = false
    }
    private var facts = Facts()
    /// What the seed check said at this launch (StoreSeedLink.against), for the launch's line.
    private var seedSaid = "none"

    /// An open given up (`abandon`): whatever it opens is closed on `openQueue`.
    private final class InFlight {
        let lock = NSLock()
        var given = false
        var isGiven: Bool { lock.lock(); defer { lock.unlock() }; return given }
    }
    private let inFlight = InFlight()

    /// Off the main queue. A missing file is opened (and so made) only once the launch has decided to make one.
    func begin() {
        // a session stopped by a seed read refused every read until now, the next launch
        if StoreSeedLink.truthTag == StoreSeedLink.refuseEvery { StoreSeedLink.truthTag = nil }
        let folder = self.folder
        let unlockedNow = unlocked
        let before = Self.onMain(unlockedNow)
        let box = inFlight
        let log = self.log
        // a tag this build gave the file that the file refused (a full disk at a seed change): written by the open when
        // the keychain's note vouches that the seed on the phone is that one
        let pending = defaults.string(forKey: Self.pendingTagKey).flatMap { $0.isEmpty ? nil : $0 }
        let pendingVouched = pending != nil && StoreSeedLink.known() == pending
        let defaults = self.defaults
        Self.openQueue.async {
            if let said = Self.finishStartEmpty(folder: folder, unlocked: { Self.onMain(unlockedNow) }) {
                DispatchQueue.main.async { log(said) }
            }
            let hint = NativeStore.readHint(folder: folder)
            let result: Opened
            var facts = Facts()
            if FileManager.default.fileExists(atPath: folder.appendingPathComponent(Self.startingEmptyName).path) {
                // START EMPTY chosen and not yet finished (the phone locked, say): nothing is decided until it is
                result = .unreadable("START EMPTY is not finished yet")
            } else if !NativeStore.exists(in: folder) {
                result = .missing
            } else {
                switch NativeStore.open(folder: folder, unlocked: { Self.onMain(unlockedNow) }) {
                case .good(let s):
                    result = .good(s)
                    if let pending, pendingVouched, pending != s.seedTag {
                        // written here, on the open's own thread, never as a forced commit on the main queue
                        do {
                            try s.setMeta(["seedTag": pending, "seedReadOther": nil])
                            defaults.removeObject(forKey: Self.pendingTagKey)
                            DispatchQueue.main.async { log("the seed's tag the file had refused is written now") }
                        } catch {
                            DispatchQueue.main.async { log("the seed's tag the file had refused could not be written yet (\(error))") }
                        }
                    }
                    facts = Facts(reached: s.reached, seedTag: s.seedTag, seedReadOther: s.meta("seedReadOther"),
                                  leftovers: s.meta(Leftovers.metaKey), onchain: s.meta(WebStore.onchainMetaKey), carried: s.meta(Leftovers.carriedMetaKey),
                                  asked: s.meta(AskedInFile.metaKey),
                                  fromLook: s.meta(Self.fromLookKey) == "1")
                case .bad(let why, let reached): result = .bad(why, reached: reached)
                case .unreadable(let why): result = .unreadable(why)
                }
            }
            box.lock.lock()
            let given = box.given
            if given, case .good(let s) = result { s.close() }
            box.lock.unlock()
            if given { return }
            let after = Self.onMain(unlockedNow)
            DispatchQueue.main.async {
                guard !self.inFlight.isGiven else {
                    // given up after the open's thread looked: closed where every open is, never left open
                    if case .good(let s) = result { Self.openQueue.async { s.close() } }
                    return
                }
                self.hint = hint
                self.wasUnlocked = before && after
                self.facts = facts
                self.opened = result
                if case .good(let s) = result { self.store = s }
                let waiting = self.openWaiters
                self.openWaiters = []
                waiting.forEach { $0() }
            }
        }
    }

    private static func onMain(_ f: @escaping () -> Bool) -> Bool {
        if Thread.isMainThread { return f() }
        return DispatchQueue.main.sync { f() }
    }

    var isOpened: Bool { opened != nil }

    /// A launch given up (the phone locked, the launch started again): the file closed, nothing decided. An open still
    /// in flight is closed where it lands, before the next launch's open is begun (both are on `openQueue`), so the
    /// next launch never finds the file locked by this one.
    func abandon() {
        openWaiters = []
        if check != nil { check?.cancel(); check = nil; checking?(false) }
        inFlight.lock.lock(); inFlight.given = true; inFlight.lock.unlock()
        closeForSession()
    }

    /// Runs `then` once the open has answered (main queue).
    func whenOpened(_ then: @escaping () -> Void) {
        if opened != nil { then() } else { openWaiters.append(then) }
    }

    // MARK: The decision

    /// Once the open has answered, with what WebKit's old stores hold (`WebStore.look`, read from copies). `evaluate`
    /// runs a line of script in the page. `done` on the main queue.
    func decide(old: WebStore.Old, evaluate: @escaping (String) -> Void, done: @escaping (Outcome) -> Void) {
        whenOpened { [weak self] in
            guard let self else { return }
            if self.facts.fromLook, case .good(let s)? = self.opened {
                self.giveFromLook(s, old: old) { self.decideNow(old: old, evaluate: evaluate, done: done) }
                return
            }
            self.decideNow(old: old, evaluate: evaluate, done: done)
        }
    }

    /// Meta naming a file a START EMPTY finished from a mark that named no records (`Facts.fromLook`).
    static let fromLookKey = "onchainFromLook"

    /* A file a START EMPTY finished from an older build's mark: given the records this launch reads in the old stores,
     * with the meta naming them, in one transaction that also says it was done, while it holds nothing else. Their
     * counter ranges are left out, as the seed that reserved them is not known. Over old stores that stop the launch
     * nothing is written. A file that holds rows by then is given nothing, and only the mark that asked is put down. */
    private func giveFromLook(_ s: NativeStore, old: WebStore.Old, then: @escaping () -> Void) {
        let log = self.log
        let stops = StoreStages.oldStops(old.kind)
        let carried = WebStore.carryOnchain(WebStore.onchainWithoutRanges(old.onchain))
        let given = old.onchainGiven
        Self.openQueue.async {
            var wrote: String?
            if !stops {
                do {
                    if s.rows == 0 {
                        var meta = [Self.fromLookKey: "0"]
                        var rows: [NativeStore.Change] = []
                        if let carried {
                            rows.append(NativeStore.Change(key: WebStore.onchainKey as NSString, value: carried.value as NSString))
                            meta[WebStore.onchainMetaKey] = given
                        }
                        try s.put(rows, meta: meta)
                        wrote = carried == nil ? "" : given
                    } else {
                        try s.setMeta([Self.fromLookKey: nil])
                    }
                } catch {
                    DispatchQueue.main.async { log("the on-chain address records could not be given to the file START EMPTY made (\(error)); the next launch tries again") }
                }
            }
            DispatchQueue.main.async {
                guard !self.inFlight.isGiven else { return }     // the launch was given up meanwhile: nothing more
                if let wrote {
                    self.facts.fromLook = false
                    if !wrote.isEmpty { self.facts.onchain = wrote }
                    log("the file START EMPTY made is given the on-chain address records the previous version's store holds"
                        + (carried.map { " (\($0.records))" } ?? " (none)"))
                }
                then()
            }
        }
    }

    private func decideNow(old: WebStore.Old, evaluate: @escaping (String) -> Void, done: @escaping (Outcome) -> Void) {
        var old = old
        letGoOffer = nil
        leaveOffer = nil
        leaveMints = []
        if old.kind == "money", let lg = old.letGo,
           // words are offered only on a phone that holds a seed of its own
           !lg.families.contains("foxy.seed.v1") || StoreSeedLink.known() != nil {
            if Self.letGoChosen(defaults).contains(Self.moneyPrefix + lg.print) {
                // the person chose LEAVE IT THERE over this very store: it stays as it is, and the rest goes on as without it
                self.log("the previous version's store holds only what the person chose to leave there ("
                    + lg.families.joined(separator: ", ") + "); it is left as it is")
                old.money = []
                old.letGo = nil
            } else {
                letGoOffer = lg
            }
        }
        let found = self.gather(old: old)
        self.found = found
        let p = StoreStages.decide(found)
        self.oldOnchain = old.onchain
        self.oldOnchainGiven = old.onchainGiven
        self.oldLeftovers = old.leftoverStores
        self.oldLeftoverPrint = old.leftoverPrint
        if StoreStages.oldStops(found.old) {
            self.log("the previous version's store " + (old.unread.isEmpty ? "holds " + old.money.joined(separator: ", ")
                : "could not be read (" + old.unread.joined(separator: "; ") + ")") + "; nothing is changed in either store")
        } else if found.old == "leftovers" {
            self.log("the previous version's store holds only what its mint can say is done with ("
                + old.leftovers.joined(separator: ", ") + ")" + (p.check ? "; its mint is asked first"
                : p.stop == "oldStore" ? "; nothing is changed in either store" : "; asked already"))
        }
        if found.onchainOwed && !StoreStages.oldStops(found.old) {
            self.log("the previous version's store holds on-chain address records that may still be money; "
                + (found.onchainDone ? "the file has them already" : p.newFile ? "they come into the new file"
                   : found.file != .good ? "the file cannot be read to check" + (p.stop == "oldStore" ? ", so nothing is changed in either store" : "")
                   : p.stop == "oldStore" ? "the file was not made with them, so nothing is changed in either store" : "nothing is decided yet"))
        }
        self.finish(p, evaluate: evaluate, done: done)
    }

    /// What the launch found, from the open's facts and the old stores.
    private func gather(old: WebStore.Old) -> StoreStages.Found {
        let state = opened?.state ?? .missing
        var streak = defaults.integer(forKey: Self.streakKey)
        if state == .unreadable { streak += 1; defaults.set(streak, forKey: Self.streakKey) }
        else if streak != 0 { defaults.removeObject(forKey: Self.streakKey) }
        var reached: Int? = nil
        var fileTag: String? = nil
        switch opened {
        case .good?: reached = facts.reached; fileTag = facts.seedTag
        case .bad(_, let r)?: reached = r
        default: break
        }
        // the seed's tag as the keychain's note has it, without a prompt and without any page having read the seed
        var seedTag = StoreSeedLink.against(fileTag)
        if seedTag == "none", let other = facts.seedReadOther, !other.isEmpty, other != fileTag, case .good? = opened {
            /* Nothing the keychain will say, but a session read a seed that was not the file's. The words may have been
             * put back since, which nothing but a read can tell: the CHECK stop, whose one read decides ("same" opens and
             * forgets the read kept, "different" is the seedChanged stop). */
            seedTag = "unknown"
        }
        var found = StoreStages.Found(file: state)
        found.reached = reached
        found.hint = hint
        found.unreadableStreak = state == .unreadable ? streak : 0
        found.seedTag = seedTag
        found.old = old.kind
        found.leftoversLight = old.kind == "leftovers" && old.leftoversLight
        if case .good? = opened, facts.reached >= 2, !old.leftoverPrint.isEmpty {
            found.leftoversDone = facts.leftovers == old.leftoverPrint
            /* A file an older carry gave these stores' rows (Build 27: the mark is the print alone) is given the rows
             * carried since, once, where the stores hold any (STR-C4: a card's own rows). */
            if found.leftoversDone {
                let owed = Leftovers.carriedOwed(mark: facts.carried, print: old.leftoverPrint)
                let now = Self.leftoverNow()
                found.carriedOwed = !owed.isEmpty && old.leftoverStores.contains { $0.carries(owed, now: now) }
            }
        }
        found.onchainOwed = old.onchainLive
        if case .good? = opened, facts.reached >= 2, !old.onchain.isEmpty {
            // by record: every one these stores hold, with its text, is one the file was given
            found.onchainDone = WebStore.onchainHas(facts.onchain, old.onchain)
            /* A file that has been the wallet is given every record it was not (a quiet one too: an address made on a
             * trip back to the previous version can be paid at any time, and its key is in that record alone). */
            if !found.onchainDone, facts.reached >= StoreStages.stage, old.onchainCarriable, WebStore.carryOnchain(old.onchain) != nil {
                found.onchainOwed = true
            }
        }
        seedSaid = seedTag
        return found
    }

    private func finish(_ p: StoreStages.Plan, evaluate: @escaping (String) -> Void, done: @escaping (Outcome) -> Void) {
        plan = p
        log("launch: file \(opened?.state.rawValue ?? "?"), plan " + (p.open == "stop" ? "stop \(p.stop ?? "?")" : p.open)
            + (p.check ? ", the leftovers asked first" : "")
            + (p.setAside ? ", set aside" : "") + (p.newFile ? ", a new file at stage \(StoreStages.stage)" : "")
            + (p.advance ? ", stage 3 committed" : "") + ", seed \(seedSaid)")
        switch p.open {
        case "wait":
            log("the file could not be read (\(unreadableWhy())); back to the lock gate, nothing decided")
            closeForSession()
            done(.wait)
            return
        case "cannotOpen":
            closeForSession()
            done(.stop(Self.stopWords("cannotOpen")))
            return
        case "stop":
            // START EMPTY (the stop screen's one button) for a damaged store or a changed seed
            canStartEmpty = p.stop == "damaged" || p.stop == "seedChanged"
            stopKind = p.stop
            // LEAVE IT THERE for an old store holding only what the previous version cannot move out either
            let leave = p.stop == "oldStore" ? letGoOffer : nil
            leaveOffer = leave.map { Self.moneyPrefix + $0.print }
            if let leave { leaveConfirm = Self.leftBehind(leave).confirm }
            closeForSession()
            done(.stop(leave.map(Self.leftBehindWords) ?? Self.stopWords(p.stop)))
            return
        default: break
        }
        if p.check {
            askLeftovers(p, evaluate: evaluate, done: done)
            return
        }
        guard p.setAside || p.newFile else {
            act(p, evaluate: evaluate, done: done)
            return
        }
        /* A file there is renamed aside (it is closed first), then a new one is made at stage 3, with its seed tag when
         * the keychain's note says it, all on the open's queue, never on main. */
        let folder = self.folder
        let setAside = p.setAside
        let was = store
        store = nil
        defaults.removeObject(forKey: Self.pendingTagKey)            // a tag pending for a file this replaces is not this file's
        let tag = StoreSeedLink.known()
        let log = self.log
        /* The on-chain address records of the old stores, which held nothing else that may be money (or the launch
         * would have stopped): each with the random key a claim on its address is signed with, which nothing else holds.
         * The meta naming them is written with them, so a later launch over the same stores knows the file has them. */
        let carried = WebStore.carryOnchain(oldOnchain)
        let onchainGiven = oldOnchainGiven
        let leftovers = leftoverWrite
        let opened = Self.newFileOpened
        let box = inFlight
        Self.openQueue.async {
            was?.close()
            // given up before anything was set aside or made (the phone locked, a second launch begun): nothing more (STR-H15)
            if box.isGiven { return }
            var said = ""
            if setAside {
                do { said = "the store there is kept as " + (try NativeStore.setAside(folder: folder)).lastPathComponent }
                catch {
                    DispatchQueue.main.async {
                        log("the store there could not be set aside (\(error)); nothing was made")
                        done(.stop(Self.stopWords("cannotOpen")))
                    }
                    return
                }
            }
            var made: NativeStore?
            var why = ""
            switch NativeStore.open(folder: folder, unlocked: { true }) {
            case .good(let s) where s.rows != 0 || s.reached != 0:
                /* Not the empty file this launch decided to make: another launch's, made since. Nothing is put into it,
                 * and the next launch decides from what is there. */
                s.close()
                why = "a file was there already, made since this launch looked"
            case .good(let s):
                opened?(s)
                do {
                    /* One transaction: the stage that makes the file the wallet, its seed's tag, and the records carried.
                     * A kill before it commits leaves a file at stage 0, which the next launch sets aside and makes
                     * again, records and all; after it, the wallet has every one. The hint is written beside the file
                     * once reached is committed (NativeStore.put). */
                    var meta: [String: String] = ["reached": String(StoreStages.stage), "quiet": "0", "startedNew": "1"]
                    if let tag { meta["seedTag"] = tag }
                    var rows = carried.map { [NativeStore.Change(key: WebStore.onchainKey as NSString, value: $0.value as NSString)] } ?? []
                    if carried != nil { meta[WebStore.onchainMetaKey] = onchainGiven }
                    /* And what the old stores' mints said is live, as a bring-in round, with the meta that names those
                     * stores asked about: in this one transaction, so the wallet never exists without them. */
                    if let leftovers {
                        if let print = leftovers.print { meta[Leftovers.metaKey] = print }
                        if let carried = leftovers.carried { meta[Leftovers.carriedMetaKey] = carried }
                        if let asked = leftovers.asked { meta[AskedInFile.metaKey] = asked }
                        if let record = leftovers.record { rows.append(NativeStore.Change(key: Leftovers.recordKey as NSString, value: record as NSString)) }
                    }
                    try s.put(rows, meta: meta)
                    var more = carried.map { "; \($0.records) on-chain address record(s) carried from the previous version's store" } ?? ""
                    if let leftovers { more += leftovers.record == nil ? "; nothing the previous version left is still money" : "; what the previous version left that is still money is in the file, to be brought in" }
                    if !more.isEmpty { said += said.isEmpty ? String(more.dropFirst(2)) : more }
                    let o: [String: Any] = ["at": Int(Date().timeIntervalSince1970),
                                            "said": "a new wallet, started on the file" + (said.isEmpty ? "" : "; " + said)]
                    if let d = try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys]) { try? s.addReport(String(decoding: d, as: UTF8.self)) }
                    made = s
                } catch {
                    why = "\(error)"
                    s.close()
                }
            case .bad(let w, _): why = w
            case .unreadable(let w): why = w
            }
            DispatchQueue.main.async {
                if !said.isEmpty { log(said) }
                guard !box.isGiven else {
                    // given up while the file was made: closed where every open is, never left holding its lock (STR-H15)
                    if let s = made { Self.openQueue.async { s.close() } }
                    return
                }
                guard let s = made else {
                    log("a new file could not be made (\(why)); the page is not started")
                    done(.stop(Self.stopWords("cannotOpen")))
                    return
                }
                self.store = s
                self.opened = .good(s)
                self.leftoversWritten?()
                self.leftoversWritten = nil
                self.facts = Facts(reached: StoreStages.stage, seedTag: tag, onchain: carried == nil ? nil : onchainGiven, carried: leftovers?.carried,
                                   asked: leftovers?.asked)
                self.act(p, evaluate: evaluate, done: done)
            }
        }
    }

    /* The old stores hold only leftovers: each is put to its mint (`LeftoverCheck`) before anything is written. An
     * answer that is not clear (no route in time, a mint that does not answer, an answer this cannot read) is the
     * "oldStore" stop, with nothing made, set aside or written in either store, as over money. Otherwise what is live
     * becomes a bring-in round, written with the meta naming these stores asked about: in the transaction that makes a
     * new file, or in one of its own on the file that is the wallet already. */
    private func askLeftovers(_ p: StoreStages.Plan, evaluate: @escaping (String) -> Void, done: @escaping (Outcome) -> Void) {
        /* The leftovers are asked about unless the file names them asked already; the check may run for the on-chain
         * records alone (a file that is the wallet, not given them: `carryOnchain`). */
        let withLeftovers = found.map { $0.old == "leftovers" && !$0.leftoversDone } ?? true
        let carryOnchain = (found.map { $0.onchainOwed && !$0.onchainDone } ?? false) && !p.newFile
        // the rows carried since an older carry, alone, for a file whose leftovers are asked already: nothing is asked
        let carryOnly = !withLeftovers && (found?.carriedOwed ?? false)
        let stores = withLeftovers || carryOnly ? oldLeftovers : []
        let print = oldLeftoverPrint
        /* The carried rows this file still lacks of these stores (`Leftovers.carriedOwed`, by the file's `carried` mark): a
         * file made or set aside now holds none of them. */
        let carryNow = (p.newFile || p.setAside) ? (print.isEmpty ? [] : Leftovers.carried) : Leftovers.carriedOwed(mark: facts.carried, print: print)
        let onchainValues = oldOnchain
        let onchainGiven = oldOnchainGiven
        let now = Self.leftoverNow()
        var asks: [Leftovers.Ask] = [], extra: [Leftovers.Ask] = []
        for st in stores where withLeftovers {
            let a = st.asks(now: now)
            a.needed.forEach { if !asks.contains($0) { asks.append($0) } }
            a.extra.forEach { if !extra.contains($0) { extra.append($0) } }
        }
        extra.removeAll { asks.contains($0) }
        // with nobody to ask (no route this build can make), leftovers that need asking are money
        guard Self.leftoverSend != nil || (asks.isEmpty && extra.isEmpty) else { stopForLeftovers("nobody can be asked", done: done); return }
        let send: LeftoverCheck.Send = Self.leftoverSend ?? { _, answer in answer(nil, "nobody can be asked") }
        // answers kept from a launch cut short over these same stores (`Answers`): what is done with is not asked again
        let defaults = self.defaults
        var kept = Answers.load(defaults, print: print)
        /* LEAVE IT THERE chosen over these same stores, for these exact mints (`leftoversChoice`): a question to one of them
         * with no clear answer now, a route up, is left owed, and the check goes on with the rest. Anything else that is
         * not clear keeps the stop, and shows what is new; and nothing owed lets the stores be named asked. */
        let chosenMints = print.isEmpty ? [] : Self.chosenMints(defaults, print: print)
        let c = LeftoverCheck(send: send, ready: Self.leftoverReady, yOf: Self.leftoverY)
        c.routeWait = Self.leftoverRouteWait
        c.answerWait = Self.leftoverAnswerWait
        c.extraAnswerWait = Self.leftoverExtraAnswerWait
        c.extraRouteWait = Self.leftoverExtraRouteWait
        c.giveUpMints = chosenMints
        /* Answered already for these stores: what is done with, and what was live and is in the file since (`brought`),
         * neither asked again. So with no route, a launch whose only open questions are at mints the person chose to
         * leave there, or invoices whose time ran out at a mint that has been silent, opens: nothing new is hidden. */
        /* What the file itself holds the round of (`AskedInFile`, in its own meta, so a file set aside, or made new by START
         * EMPTY, holds none of it and the questions are asked again) is not asked again either. */
        let inFile = AskedInFile(meta: facts.asked, print: print)
        for a in asks + extra where kept.done.contains(Answers.id(a)) || inFile.brought.contains(Answers.id(a)) { c.known[a] = .done }
        c.skipMints = kept.failedToday(now).union(kept.weeklyWaiting(now))
        // a mint that has been silent is asked about invoices whose time ran out only with a route up already, briefly
        c.quickMints = Set(kept.failedFirst.keys)
        c.onVerdict = { a, v in
            kept.answered(a.mint)
            if v == .done, !print.isEmpty { kept.done.insert(Answers.id(a)) }
            kept.save(defaults)
        }
        check = c
        checking?(true)
        if carryOnly { log("the rows carried since an older carry come into the file (\(carryNow.sorted().joined(separator: ", "))), with nothing asked") }
        else { log("asking \(Set((asks + extra).map { $0.mint }).count) mint(s) \(asks.count) question(s) about what the previous version left"
            + (extra.isEmpty ? "" : ", and \(extra.count) about invoices whose time ran out")
            + (c.known.isEmpty ? "" : "; \(c.known.count) answered at an earlier launch")
            + (c.giveUpMints.isEmpty ? "" : "; what \(c.giveUpMints.count) mint(s) that have not answered for a day do not answer is left there, as chosen")) }
        c.run(asks, extra: extra, facts: { Leftovers.quoteFacts(stores, $0) }, now: now) { [weak self] outcome in
            guard let self, self.check === c else { return }
            self.check = nil
            self.checking?(false)
            kept.failed(c.failedMints, at: now)
            kept.save(defaults)
            switch outcome {
            case .unclear(let why):
                /* LEAVE IT THERE only where every mint that failed did so with a route up at a launch a day or more before
                 * this one too, and every thing it is asked about has an amount the stop can say: never for a phone that is
                 * simply offline, never at a first failure, never beside a mint Foxy would not ask. */
                let said = { (a: Leftovers.Ask) -> String? in stores.lazy.compactMap { $0.described(a) }.first }
                let all = asks.map { said($0) ?? Leftovers.plain($0) }
                var leave: Leave?
                let failing = c.unclearMints.sorted()
                let refused = c.refusedMints.sorted()
                /* A host Foxy does not ask is never asked, so no wait makes it clear: it may be left there at once, its
                 * amounts said. A mint that failed, only a day on. */
                let firsts = failing.compactMap { kept.failedFirst[$0] }
                if !c.noRoute, !(failing.isEmpty && refused.isEmpty), firsts.count == failing.count,
                   firsts.allSatisfy({ now.timeIntervalSince1970 - $0 >= Answers.day }) {
                    let theirs = c.unclearAsks.filter { failing.contains($0.mint) || refused.contains($0.mint) }
                    let items = theirs.compactMap(said)
                    if items.count == theirs.count, !items.isEmpty {
                        leave = Leave(mints: failing + refused, hosts: failing.map(Self.host), since: Date(timeIntervalSince1970: firsts.min() ?? now.timeIntervalSince1970),
                                      items: items, refusedHosts: refused.map(Self.host))
                    }
                }
                let words = c.noRoute ? Self.uncheckedWords(items: all, failing: [], refused: [], leave: nil)
                    : Self.uncheckedWords(items: all, failing: failing.map(Self.host), refused: refused.map(Self.host), leave: leave)
                self.leaveMints = leave?.mints ?? []
                self.stopForLeftovers(why, words: "leftoversUnchecked", done: done, said: words, confirm: leave.map(Self.uncheckedConfirm))
            case .answered(var verdicts):
                /* An invoice whose own record says it ran out, at a mint that has not answered about it, a route up, for a
                 * week and more (`Answers.extraCarry`): it is never taken as done with, since one paid and not collected is
                 * money. It comes into the file once, as the previous version held it: the page asks its mint in the
                 * background from then on (`_sweepAway`), collects it if it was paid, and says once that it came in (the
                 * bring-in's line). It stays owed here, so the stores are not named asked, and the launch asks once a week,
                 * only with a route up already and a short wait (`weekly`), until the mint answers clearly. */
                let owed = c.open
                var carriedNow: [String] = []
                for a in owed where extra.contains(a) && !inFile.carried.contains(Answers.id(a))
                    && now.timeIntervalSince1970 - (kept.failedFirst[a.mint] ?? now.timeIntervalSince1970) >= Answers.extraCarry {
                    verdicts[a] = .live
                    carriedNow.append(Answers.id(a))
                }
                kept.save(defaults)
                // what comes into the file now, noted once the file has it, so it is not asked again (`brought`)
                // (an invoice carried unanswered is not one: it stays owed, asked weekly)
                let broughtNow = verdicts.filter { $0.value == .live && c.known[$0.key] == nil }.map { Answers.id($0.key) }
                    .filter { !carriedNow.contains($0) }
                let at = Int(now.timeIntervalSince1970)
                // the rows carried whole come once for these stores (meta `carried`, by version), whatever else is still owed
                var rounds = stores.compactMap { $0.round(verdicts: verdicts, now: now, at: at, carried: carryNow) }
                if carryOnchain, let r = Leftovers.onchainRound(onchainValues, at: at) { rounds.append(r) }
                let live = verdicts.values.filter { $0 == .live }.count
                /* An answer still owed (a token or an invoice left there as chosen, a mint silent about an invoice whose time
                 * ran out) keeps the stores unnamed in the meta: they are asked about again at a later launch, and what was
                 * done with is not (`Answers`). */
                self.log("the mints answered: \(live) of \(verdicts.count) still money" + (rounds.isEmpty ? "; nothing is brought in" : "; brought into the file")
                    + (owed.isEmpty ? "" : "; \(owed.count) not answered, asked again at a later launch"))
                let metaPrint = withLeftovers && owed.isEmpty && !print.isEmpty ? print : nil
                let carriedPrint = (withLeftovers || carryOnly) && !print.isEmpty && !carryNow.isEmpty ? Leftovers.carriedMark(print) : nil
                var q = p
                q.check = false
                // what this file is given now, in the same transaction as its round (a new file starts from none)
                var given = (q.newFile || q.setAside) ? AskedInFile(meta: nil, print: print) : inFile
                given.brought.formUnion(broughtNow)
                given.carried.formUnion(carriedNow)
                let askedMeta = withLeftovers && !print.isEmpty && (!broughtNow.isEmpty || !carriedNow.isEmpty) ? given.meta : nil
                let written = { if metaPrint != nil { Answers.clear(defaults) } }
                if q.newFile || q.setAside {
                    self.leftoverWrite = (rounds.isEmpty ? nil : Leftovers.record(adding: rounds, to: nil), metaPrint, carriedPrint, askedMeta)
                    self.leftoversWritten = written
                    self.finish(q, evaluate: evaluate, done: done)
                } else {
                    self.writeLeftovers(rounds, print: metaPrint, carried: carriedPrint, asked: askedMeta, onchain: carryOnchain ? onchainGiven : nil) { ok in
                        if ok {
                            written()
                            self.act(q, evaluate: evaluate, done: done)
                        } else { self.stopForLeftovers("the file did not take them", done: done) }
                    }
                }
            }
        }
    }

    /* The questions whose round a file was given, in that file's own meta (`leftoversAsked`), beside `leftovers` and
     * `carried`: those answered live (`brought`), not asked again; and the invoices carried unanswered after a week
     * (`carried`), carried once and still asked weekly. Kept with the file, never the phone: a file set aside, or a new one
     * START EMPTY or changed words make, holds none of them, so every question is asked again for it. By the old stores'
     * print: other stores, other questions. */
    struct AskedInFile {
        static let metaKey = "leftoversAsked"
        var print: String
        var brought = Set<String>()
        var carried = Set<String>()

        init(meta: String?, print: String) {
            self.print = print
            guard let meta, let o = Leftovers.json(meta) as? [String: Any], o["print"] as? String == print else { return }
            brought = Set((o["brought"] as? [String]) ?? [])
            carried = Set((o["carried"] as? [String]) ?? [])
        }

        var meta: String {
            let o: [String: Any] = ["print": print, "brought": brought.sorted(), "carried": carried.sorted()]
            return (try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys])).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
        }
    }

    /// What LEAVE IT THERE on the "couldn't check" stop would leave: the exact mints, as hosts, since when they have not
    /// answered, and each thing asked of them with its amount.
    struct Leave {
        var mints: [String]
        /// The mints that failed, as hosts (asked again each day); `refusedHosts`: hosts Foxy does not ask (never asked).
        var hosts: [String]
        var since: Date
        var items: [String]
        var refusedHosts: [String] = []
    }

    /// The mints the stop's LEAVE IT THERE covers (`leaveBehind` writes one choice for each).
    private var leaveMints: [String] = []

    /// The mints the person chose to leave there over these stores.
    static func chosenMints(_ d: UserDefaults, print: String) -> Set<String> {
        let head = leftoversPrefix + print + "|"
        return Set(letGoChosen(d).filter { $0.hasPrefix(head) }.map { String($0.dropFirst(head.count)) })
    }

    /* The answers a check was given about one set of old stores (their print), kept in the defaults until the file names
     * those stores asked: what a mint said was done with (a token spent, an invoice collected or run out unpaid, which
     * never changes back), by a print of the question; and, for each mint that gave no clear answer while a route was
     * up, when it first and last did so. A mint that failed within the last day is not waited on again for what stops
     * nothing; one that failed a day or more before and fails again may be left there by the person's choice; one that
     * has not answered about an invoice whose time ran out for a week is taken as done with it. A clear answer from a
     * mint forgets its failures. A launch cut short starts from there. */
    struct Answers {
        static let key = "foxy.nativeStore.leftoverAnswers"
        static let day: TimeInterval = 86400
        /// N: the days a mint may not answer about an invoice whose time ran out before the invoice is carried into the file
        /// as it is, for the page to ask in the background.
        static let extraCarryDays = 7
        static let extraCarry: TimeInterval = Double(extraCarryDays) * day
        var print = ""
        var done = Set<String>()
        var failedFirst: [String: Double] = [:]
        var failedLast: [String: Double] = [:]

        static func id(_ a: Leftovers.Ask) -> String {
            let text: String
            switch a {
            case .token(let mint, let secrets): text = "token\n" + mint + "\n" + secrets.joined(separator: "\n")
            case .quote(let mint, let id): text = "quote\n" + mint + "\n" + id
            }
            return SHA256.hash(data: Data(text.utf8)).prefix(16).map { String(format: "%02x", $0) }.joined()
        }

        static func load(_ d: UserDefaults, print: String) -> Answers {
            var out = Answers()
            out.print = print
            guard !print.isEmpty, let o = d.dictionary(forKey: key), o["print"] as? String == print else { return out }
            out.done = Set((o["done"] as? [String]) ?? [])
            out.failedFirst = (o["failedFirst"] as? [String: Double]) ?? [:]
            out.failedLast = (o["failedLast"] as? [String: Double]) ?? [:]

            return out
        }

        func save(_ d: UserDefaults) {
            guard !print.isEmpty else { return }
            d.set(["print": print, "done": done.sorted(), "failedFirst": failedFirst, "failedLast": failedLast],
                  forKey: Self.key)
        }

        static func clear(_ d: UserDefaults) { d.removeObject(forKey: key) }

        /// Mints that failed within the last day.
        func failedToday(_ now: Date) -> Set<String> {
            Set(failedLast.filter { now.timeIntervalSince1970 - $0.value < Self.day && $0.value <= now.timeIntervalSince1970 }.keys)
        }

        /// Mints whose first failure was a day or more ago.

        mutating func failed(_ mints: Set<String>, at now: Date) {
            for m in mints {
                if failedFirst[m] == nil { failedFirst[m] = now.timeIntervalSince1970 }
                failedLast[m] = now.timeIntervalSince1970
            }
        }

        /// Mints that have not answered for `extraCarry`: asked once a week, without a wait.
        func weekly(_ now: Date) -> Set<String> {
            Set(failedFirst.filter { now.timeIntervalSince1970 - $0.value >= Self.extraCarry }.keys)
        }

        /// Of those, the ones asked within the last week.
        func weeklyWaiting(_ now: Date) -> Set<String> {
            weekly(now).filter { now.timeIntervalSince1970 - (failedLast[$0] ?? 0) < Self.extraCarry }
        }

        mutating func answered(_ mint: String) {
            failedFirst[mint] = nil
            failedLast[mint] = nil
        }
    }

    static func host(_ mint: String) -> String { URL(string: mint)?.host ?? mint }

    /// `words`: "leftoversUnchecked" where the mint could not be reached or gave no clear answer (open again when online),
    /// "oldStore" where the file would not take what was brought.
    private func stopForLeftovers(_ why: String, words: String = "oldStore", done: @escaping (Outcome) -> Void, said: String? = nil,
                                  confirm: (title: String, message: String, confirm: String)? = nil) {
        log("what the previous version left could not be checked (\(why)); nothing is changed in either store")
        plan = StoreStages.Plan(open: "stop", stop: "oldStore")
        canStartEmpty = false
        stopKind = "oldStore"
        // a mint that has not answered for a day, a route up: the person may leave what it is asked about there
        leaveOffer = words == "leftoversUnchecked" && !oldLeftoverPrint.isEmpty && confirm != nil && !leaveMints.isEmpty
            ? Self.leftoversPrefix + oldLeftoverPrint : nil
        if let confirm { leaveConfirm = confirm }
        closeForSession()
        done(.stop(said ?? Self.stopWords(words)))
    }

    /// On the file that is the wallet already: the round after any the file holds, and the meta, in one transaction.
    /// A record the file holds that this side did not write is left, and nothing is added.
    private func writeLeftovers(_ rounds: [String], print: String?, carried: String?, asked: String?, onchain: String?, _ then: @escaping (Bool) -> Void) {
        guard let s = store else { then(false); return }
        let log = self.log
        let box = inFlight
        Self.openQueue.async {
            // given up meanwhile: the store is closed after this on the same queue, and nothing is written to it (STR-H15)
            if box.isGiven { return }
            var ok = false
            do {
                var changes: [NativeStore.Change] = []
                if !rounds.isEmpty {
                    let had = s.value(Leftovers.recordKey) as String?
                    guard let record = Leftovers.record(adding: rounds, to: had) else {
                        throw NativeStore.BadFile(why: "a bring-in record this side did not write")
                    }
                    changes.append(NativeStore.Change(key: Leftovers.recordKey as NSString, value: record as NSString))
                }
                var meta: [String: String] = [:]
                if let print { meta[Leftovers.metaKey] = print }
                if let carried { meta[Leftovers.carriedMetaKey] = carried }
                if let asked { meta[AskedInFile.metaKey] = asked }
                // the on-chain records given, named as a new file names them, so a later launch finds them had
                if let onchain { meta[WebStore.onchainMetaKey] = onchain }
                if !changes.isEmpty || !meta.isEmpty { try s.put(changes, meta: meta) }
                ok = true
            } catch {
                DispatchQueue.main.async { log("what the previous version left could not be written to the file (\(error))") }
            }
            DispatchQueue.main.async {
                guard !box.isGiven else { return }
                then(ok)
            }
        }
    }

    private func unreadableWhy() -> String {
        if case .unreadable(let why)? = opened { return why }
        return "?"
    }

    /// The build a phone goes back to for money the previous version still holds. The one place it is named.
    static let previousBuild = "Build 26"

    /// The stop over an old store holding only what the person may leave there (`WebStore.LetGo`): what it is, the way
    /// back to it, and LEAVE IT THERE.
    static func leftBehindWords(_ lg: WebStore.LetGo) -> String { leftBehind(lg).words }

    /// After the way back's steps: how to come back to this version.
    static let comeBack = "To come back, install the newest Foxy in TestFlight."

    /// The month the previous version leaves TestFlight, as the words say it.
    static let previousBuildEnds = "about February 2027"

    /// "a", "a and b", "a, b and c".
    static func joinedList(_ xs: [String]) -> String {
        xs.count <= 1 ? (xs.first ?? "") : xs.dropLast().joined(separator: ", ") + " and " + xs.last!
    }

    static func units(_ m: [String: Int]) -> [(String, Int)] {
        m.keys.sorted { $0 == "sat" ? true : $1 == "sat" ? false : $0 < $1 }.map { ($0, m[$0] ?? 0) }
    }

    /// The stop over an old store holding only what the person may leave there (`WebStore.LetGo`): every thing and its
    /// amount, the way back to it, and LEAVE IT THERE; and the confirmation, naming the same.
    static func leftBehind(_ lg: WebStore.LetGo) -> (words: String, confirm: (title: String, message: String, confirm: String)) {
        var lines: [String] = [], short: [String] = []
        switch lg.words {
        case "different"?:
            lines.append("the recovery words of another wallet, not this one"); short.append("the other wallet's recovery words")
        case "invalid"?:
            lines.append("a list of words that aren't valid recovery words"); short.append("that list of words")
        default: break
        }
        for (unit, n) in units(lg.dust) {
            lines.append(Leftovers.amountWords(n, unit) + " (too little to send)")
            short.append(Leftovers.amountWords(n, unit))
        }
        for (unit, n) in units(lg.owed) {
            lines.append(Leftovers.amountWords(n, unit) + " waiting to go onto a card")
            short.append("the " + Leftovers.amountWords(n, unit) + " for a card")
        }
        let many = lines.count > 1
        let it = many ? "them" : "it"
        let list = joinedList(short)
        var out = "SOMETHING IS LEFT IN THE PREVIOUS VERSION\n\nThe previous version of Foxy still holds:\n\n"
            + lines.map { "\u{2022} " + $0 }.joined(separator: "\n") + "\n\nNothing was changed or sent.\n\n"
        if lg.words == "different" {
            out += "Recovery words are how you get back into that other wallet's money, and Foxy can't show them. "
                + "If that wallet might hold money, find where you wrote its words down before you leave them behind.\n\n"
        }
        out += "To reach \(it), go back to the previous version:\n\n"
            + "1. Open the TestFlight app.\n2. Tap Foxy.\n3. Tap Previous Builds.\n4. Install \(previousBuild).\n\n" + comeBack + "\n\n"
            + "Or tap \(leaveButton). Foxy opens without \(list). \(many ? "They stay" : "It stays") in the previous version until "
            + "that version leaves TestFlight, in \(previousBuildEnds). After that, you can't go back for \(it)."
        let confirm = (title: "Leave \(list) in the previous version?",
                       message: "Foxy opens without \(it). You can go back for \(it) in \(previousBuild) until \(previousBuildEnds). "
                           + "After that, you can't.",
                       confirm: many ? "Leave them there" : "Leave it there")
        return (out, confirm)
    }

    /// "a.test", "a.test and b.test", "a.test, b.test and c.test"; "a.test or b.test" with `or`.
    static func hostList(_ hosts: [String], or: Bool = false) -> String {
        hosts.count <= 1 ? (hosts.first ?? "your mint") : hosts.dropLast().joined(separator: ", ") + (or ? " or " : " and ") + hosts.last!
    }

    /// The stop over leftovers Foxy could not check: every one and its amount, and every mint involved (`failing`: no
    /// clear answer, a route up; `refused`: a host Foxy does not ask). Offline, or at a first failure: open again. A host
    /// Foxy does not ask: the way back, and no promise of an answer. Where every failing mint has not answered for a day
    /// with a route up (`leave`), LEAVE IT THERE for what is asked of those mints, which are asked again each day.
    static func uncheckedWords(items: [String], failing: [String], refused: [String], leave: Leave?) -> String {
        let many = items.count > 1
        let them = many ? "them" : "it"
        var out = "FOXY COULDN'T CHECK WITH YOUR MINT\n\nThe previous version of Foxy left \(many ? "these" : "this") on this phone:\n\n"
            + items.map { "\u{2022} " + $0 }.joined(separator: "\n") + "\n\n"
        // the way back: only steps that are true for anything listed (sending money out clears nothing here)
        let back = "1. Open the TestFlight app.\n2. Tap Foxy.\n3. Tap Previous Builds.\n4. Install \(previousBuild).\n\n" + comeBack
        if failing.isEmpty && refused.isEmpty {
            return out + "Foxy couldn't reach your mint to check \(them). Nothing was changed or sent.\n\n"
                + "Open Foxy again when you're online.\n\nIf it stops again, you can reach \(them) in the previous version:\n\n" + back
        }
        if !failing.isEmpty { out += "Foxy couldn't reach \(hostList(failing, or: true)) to check \(them). " }
        if !refused.isEmpty {
            out += "Foxy doesn't connect to \(hostList(refused, or: true)), so it can't check what's there. "
        }
        out += "Nothing was changed or sent.\n\n"
        guard let leave else {
            if !refused.isEmpty { return out + "To reach \(them), go back to the previous version:\n\n" + back }
            return out + "Open Foxy again later.\n\nIf it stops again, you can reach \(them) in the previous version:\n\n" + back
        }
        let theirs = leave.items.count > 1
        let left = theirs ? "them" : "it"
        if !leave.hosts.isEmpty {
            let f = DateFormatter()
            f.locale = Locale(identifier: "en_US")
            f.setLocalizedDateFormatFromTemplate("MMMMd")
            out += "\(hostList(leave.hosts)) \(leave.hosts.count > 1 ? "haven't" : "hasn't") answered since \(f.string(from: leave.since)).\n\n"
        }
        out += "To reach \(them) now, go back to the previous version:\n\n" + back + "\n\n"
            + "Or tap \(leaveButton). Foxy opens without \(joinedList(leave.items)). "
        if !leave.hosts.isEmpty {
            let hosts = hostList(leave.hosts)
            out += "When it opens online, it asks \(hosts) again, at most once a day. "
                + "If \(leave.hosts.count > 1 ? "they answer" : "it answers"), Foxy brings in anything still unclaimed. Until then, "
                + "\(theirs ? "they stay" : "it stays") in the previous version. "
        } else {
            out += "\(theirs ? "They stay" : "It stays") in the previous version. If Foxy can connect to \(hostList(leave.refusedHosts, or: true)) "
                + "later, it brings \(left) in. "
        }
        out += "You can go back for \(left) until that version leaves TestFlight, in \(previousBuildEnds). "
            + "After that, you can't go back for \(left)."
        return out
    }

    static func uncheckedConfirm(_ leave: Leave) -> (title: String, message: String, confirm: String) {
        let theirs = leave.items.count > 1
        let left = theirs ? "them" : "it"
        let asks = leave.hosts.isEmpty ? "Foxy opens without \(left). " : "Foxy opens without \(left) and asks \(hostList(leave.hosts)) again, at most once a day. "
        return (title: "Leave \(joinedList(leave.items)) in the previous version?",
                message: asks + "You can go back for \(left) in \(previousBuild) until \(previousBuildEnds)."
                    + (leave.hosts.isEmpty ? " After that, you can't." : ""),
                confirm: theirs ? "Leave them there" : "Leave it there")
    }

    static func stopWords(_ why: String?) -> String {
        switch why {
        case "oldStore":
            return "YOUR MONEY IS IN THE PREVIOUS VERSION\n\nNothing was changed or sent. To get your money:\n\n"
                + "1. Open the TestFlight app.\n2. Tap Foxy.\n3. Tap Previous Builds.\n4. Install \(previousBuild).\n"
                + "5. Open Foxy and send your money to another wallet.\n6. Back in TestFlight, install the newest Foxy."
        case "leftoversUnchecked":
            return "FOXY COULDN'T CHECK WITH YOUR MINT\n\nThe previous version of Foxy left a few things on this phone, like a token you sent "
                + "or an old invoice. Foxy couldn't reach your mint to check them. Nothing was changed or sent.\n\n"
                + "Open Foxy again when you're online.\n\nIf it stops again, you can reach them in the previous version:\n\n"
                + "1. Open the TestFlight app.\n2. Tap Foxy.\n3. Tap Previous Builds.\n4. Install \(previousBuild).\n\n" + comeBack
        case "seedChanged":
            return "The wallet's words on this phone are not the ones its store was made with.\n\nThe store is kept exactly as it is. Nothing was sent. Restore with your words, or ask for help."
        case "seedUnknown":
            return "Foxy must check that the wallet's words on this phone are the ones its store was made with.\n\nNothing was sent. Tap CHECK and approve, as when you pay."
        case "cannotOpen":
            return "Foxy could not open its stored wallet.\n\nNothing was changed or removed. Close Foxy and open it again."
        case "newer":
            return "A newer version of Foxy used this phone, and this version cannot read its store.\n\nNothing was sent or changed. Install the newest Foxy to open this wallet."
        default:
            return "Foxy could not read its store on this phone. Restore with your words.\n\nNothing was sent, and the damaged store is kept on the phone."
        }
    }

    /// With a good, open file at stage 2 or 3: the writer, the seed's links, the page's link.
    private func act(_ p: StoreStages.Plan, evaluate: @escaping (String) -> Void, done: @escaping (Outcome) -> Void) {
        guard let s = store else { done(.stop(Self.stopWords("cannotOpen"))); return }
        /* Every read of the file this launch needs, made here on main before the writer is given the connection: from
         * the writer's first item on, the connection is used on its queue alone (it is opened without a mutex). */
        reportRows = s.reports()
        let w = StoreWriter(store: s)
        writer = w
        let log = self.log
        // the hint beside the file, written again where an earlier write of it did not land (it is written with no retry)
        if facts.reached >= 2, (NativeStore.readHint(folder: folder) ?? 0) < min(facts.reached, StoreStages.lastStage),
           !NativeStore.writeHint(folder: folder, reached: min(facts.reached, StoreStages.lastStage)) {
            log("the hint beside the file could not be written; the next launch tries again")
        }
        if p.advance {
            // a file a stage-2 build left: stage 3 from now; a commit that fails is tried again at the next launch
            w.onQueue { st in
                do { try st.setMeta(["reached": String(StoreStages.stage)]) }
                catch { DispatchQueue.main.async { log("reached 3 could not be committed (\(error)); the next launch tries again") } }
            }
        }
        let defaults = self.defaults
        let pendingKey = Self.pendingTagKey
        StoreSeedLink.sink = { [weak w] tag in
            // this build changed the seed: the file follows it, and until it has, the tag is pending
            defaults.set(tag ?? "", forKey: pendingKey)
            if StoreSeedLink.truthTag != nil { StoreSeedLink.truthTag = tag }
            w?.onQueue { st in
                do {
                    try st.setMeta(["seedTag": tag ?? "", "seedReadOther": nil])
                    if defaults.string(forKey: pendingKey) == (tag ?? "") { defaults.removeObject(forKey: pendingKey) }
                } catch {
                    DispatchQueue.main.async { log("the seed's tag could not be written to the file (\(error)); it is written again at the next read of the seed") }
                }
            }
        }
        StoreSeedLink.fill = { [weak self, weak w] tag in
            w?.onQueue { st in
                let had = st.seedTag ?? ""
                let pending = defaults.string(forKey: pendingKey)
                // an empty tag takes the seed read, and so does a file whose tag this build changed and could not write
                if had.isEmpty || (had != tag && pending == tag) {
                    do {
                        try st.setMeta(["seedTag": tag, "seedReadOther": nil])
                        if pending == tag { defaults.removeObject(forKey: pendingKey) }
                    } catch {
                        DispatchQueue.main.async { log("the seed's tag could not be written to the file: \(error)") }
                    }
                } else if had == tag {
                    if st.meta("seedReadOther") != nil { try? st.setMeta(["seedReadOther": nil]) }
                } else {
                    /* The seed read now is not the one the file was made under: a seed changed that the launch could
                     * not see (the keychain kept the date back). The session stops here, before anything is derived
                     * from this seed for that file, and the next launch stops too. */
                    try? st.setMeta(["seedReadOther": tag])
                    try? st.addReport("{\"said\":\"the seed read in a session is not the file's; the session was stopped\"}")
                    DispatchQueue.main.async {
                        log("THE SEED READ NOW IS NOT THE ONE THE FILE WAS MADE UNDER; the session stops, and so does the next launch")
                        self?.seedNotTheFiles()
                    }
                }
            }
        }
        // the tag the keychain's note vouches for, given to the file as a read would give it
        if let known = StoreSeedLink.known() { StoreSeedLink.fill?(known) }
        link = StoreLink(writer: w, evaluate: evaluate)
        // the file is the truth: its tag, after whatever this launch queued, is published before the page loads, so a
        // seed read that is not its own is refused in the same step (StoreSeedTag.refuses)
        w.onQueue { st in
            let t = st.seedTag ?? ""
            DispatchQueue.main.async {
                if self.writer === w { StoreSeedLink.truthTag = t.isEmpty ? nil : t }
                done(.load)
            }
        }
    }

    // MARK: The page

    /// Before each load of the page: a new `gen`, its script, `.store.js` armed. Nothing is armed with no store.
    func preparePage(webView: WKWebView, server: WebSchemeHandler) {
        // the store's own document-start script, and only it, is replaced: an earlier launch's (or none) goes first
        let ucc = webView.configuration.userContentController
        let others = ucc.userScripts.filter { !$0.source.hasPrefix(Self.modeScriptPrefix) }
        ucc.removeAllUserScripts()
        others.forEach { ucc.addUserScript($0) }
        modeScript = nil
        guard let l = link, let w = writer else { server.disarmStoreScript(); return }
        if case .broken = l.gate.down { w.resume() }
        let gen = l.newPage()
        let script = WKUserScript(source: StoreScript.modeScript(gen: gen), injectionTime: .atDocumentStart, forMainFrameOnly: true)
        ucc.addUserScript(script)
        modeScript = script
        // a page loaded while the store is stalled is told so by its own script (and by `_stalled` if it changes later)
        server.armStoreScript(w.storeScriptMaker(gen: gen, stalled: { [weak l] in l?.stalledNow ?? false }))
    }

    static let modeScriptPrefix = "window.__foxyStoreMode="

    /// Nothing of the file this session. The connection is closed on `openQueue` (so the next launch's open comes
    /// after it), and once a writer has it, on the writer's queue after whatever it is doing. `truth`: what the truth
    /// tag becomes in the same step, nil but for a session stopped by a seed read (`seedNotTheFiles`).
    private func closeForSession(truth: String? = nil) {
        let s = store, w = writer
        writer = nil
        link = nil
        store = nil
        if w != nil { StoreSeedLink.sink = nil; StoreSeedLink.fill = nil; StoreSeedLink.truthTag = truth }
        guard let s else { return }
        Self.openQueue.async {
            if let w {
                w.queue.sync {}            // what it had been given before this is done
                w.stop()
                w.queue.sync { s.close() }
            } else {
                s.close()
            }
        }
    }

    // MARK: A stop

    /// Why this launch stopped (StoreStages.Plan.stop), or why its session was stopped.
    private(set) var stopKind: String?
    /// Set by the host: the session stopped after the page loaded (a seed read that is not the file's), with the words.
    var sessionStopped: ((String) -> Void)?

    /// The seed read in this session is not the file's: the store is closed for the session and the host shows the
    /// stop, with START EMPTY, as the next launch will.
    private func seedNotTheFiles() {
        guard writer != nil else { return }
        canStartEmpty = true
        stopKind = "seedChanged"
        /* Every seed read is refused until the next launch: one already waiting when the stop landed included. The
         * truth tag goes from the file's straight to that, in one write, never through nil. */
        closeForSession(truth: StoreSeedLink.refuseEvery)
        sessionStopped?(Self.stopWords("seedChanged"))
    }

    /// The stop screen's one button for this launch's stop: "CHECK" (one approved read of the seed decides), "START
    /// EMPTY" or "LEAVE IT THERE" (each behind the system's confirmation), or nil (no button). The host shows what this
    /// says.
    var stopButton: String? {
        if stopKind == "seedUnknown" { return "CHECK" }
        if leaveOffer != nil { return Self.leaveButton }
        return canStartEmpty ? "START EMPTY" : nil
    }

    // MARK: LEAVE IT THERE

    static let leaveButton = "LEAVE IT THERE"
    /// The system's confirmation before LEAVE IT THERE for this launch's stop (the host shows it).
    private(set) var leaveConfirm = (title: "", message: "", confirm: "Leave it there")
    /// The prints of old stores the person chose to leave as they are (`leaveBehind`), newest last, each under its kind:
    /// `moneyPrefix` (WebStore.LetGo's print) or `leftoversPrefix` (the leftovers' print), so one never stands for the
    /// other.
    static let letGoKey = "foxy.nativeStore.letGo"
    static let moneyPrefix = "money:"
    static let leftoversPrefix = "leftovers:"
    static let letGoKept = 20

    /// The print this launch's stop offers to leave there: the old stores holding only what the previous version cannot
    /// move out either (`WebStore.LetGo`), or the leftovers a mint never answered about.
    private(set) var leaveOffer: String?

    static func letGoChosen(_ d: UserDefaults) -> [String] { d.stringArray(forKey: letGoKey) ?? [] }

    /* LEAVE IT THERE, once the system's confirmation was given: the stores' print is noted as left by the person's own
     * choice, and the launch run again goes on as without what it offered (the money there; or, for the leftovers, what
     * no mint answers about). Nothing in either store is written or removed: the old store stays exactly as it is, for
     * the previous version to find. The same stores holding anything else give another print, and stop again. */
    func leaveBehind(_ done: @escaping (Bool) -> Void) {
        guard let offer = leaveOffer else { done(false); return }
        // a money print as it is; the leftovers' print once for each exact mint the stop named
        let entries = offer.hasPrefix(Self.leftoversPrefix) ? leaveMints.map { offer + "|" + $0 } : [offer]
        var list = Self.letGoChosen(defaults).filter { !entries.contains($0) }
        list.append(contentsOf: entries)
        defaults.set(Array(list.suffix(Self.letGoKept)), forKey: Self.letGoKey)
        log("LEAVE IT THERE: what the previous version's store holds is left there, as the person chose")
        done(true)
    }

    /// START EMPTY needs the seed's tag for its new file, and this process does not know it without asking (the
    /// keychain keeps the date back): the host reads the seed once, with the person's approval, before `startEmpty`.
    var startEmptyNeedsRead: Bool { canStartEmpty && StoreSeedLink.known() == nil }

    // MARK: START EMPTY

    /// Set by a stop for a damaged store or a changed seed.
    private(set) var canStartEmpty = false

    /// The stop screen's one button (STORAGE.md, "The stop screen"), behind the system's own confirmation: the file
    /// there is set aside (never deleted), and a new empty one made at stage 3, so the wallet opens as on a new phone
    /// and offers the restore with the words. The seed and the counters are native and untouched. `done(true)` on the
    /// main queue once the new file is on disk; then the launch is run again.
    ///
    /// One step as a kill sees it: the choice is written beside the file first, forced to the flash, and removed only
    /// when the new file is whole; a launch that finds it finishes the job before anything else (`finishStartEmpty`).
    /// `stopAfter` (tests) returns after that many steps, as a kill would.
    ///
    /// The new file is born with the seed's tag: where this process cannot know the tag without asking, nothing is
    /// done until one read of the seed has told it (`startEmptyNeedsRead`); `noSeed`, the host's read found no seed on
    /// the phone: the file takes the tag of the seed this build makes next. Each job has its own id, in the mark and in
    /// the file it makes, so only its own file is ever taken as "done already".
    func startEmpty(stopAfter: Int? = nil, noSeed: Bool = false, _ done: @escaping (Bool) -> Void) {
        guard canStartEmpty else { done(false); return }
        let stage = StoreStages.stage
        let folder = self.folder
        let tag = StoreSeedLink.known()
        let log = self.log
        guard tag != nil || noSeed else {
            log("START EMPTY waits: the seed's tag is not known without a read of the seed; nothing was changed")
            done(false)
            return
        }
        let job = UUID().uuidString
        /* The old stores' on-chain address records, as this launch read them, go into the new file as into any new file
         * (`finish`): an address can be paid at any time, and its key is in its record alone. They are in the mark too,
         * so a START EMPTY cut short is finished with them. */
        /* After a changed seed, their counter ranges are left out: another seed reserved them. */
        let values = stopKind == "seedChanged" ? WebStore.onchainWithoutRanges(oldOnchain) : oldOnchain
        let onchain = WebStore.carryOnchain(values).map { Carried(value: $0.value, given: oldOnchainGiven) }
        let given = oldOnchainGiven
        defaults.removeObject(forKey: Self.pendingTagKey)
        closeForSession()
        Self.openQueue.async {
            var said: [String] = []
            var ok = false
            do {
                var o: [String: Any] = ["stage": stage, "job": job]
                if let tag { o["tag"] = tag }
                // the meta's name is always in the mark, so a mark that names no records is told from an older build's
                o[Self.markOnchainGiven] = given
                if let onchain { o[Self.markOnchain] = onchain.value }
                try NativeStore.writeForced(try JSONSerialization.data(withJSONObject: o, options: [.sortedKeys]),
                                            to: folder.appendingPathComponent(Self.startingEmptyName))
                if stopAfter == 0 { DispatchQueue.main.async { done(false) }; return }
                said = try Self.makeEmpty(folder: folder, stage: stage, tag: tag, job: job, onchain: onchain, stopAfter: stopAfter)
                ok = stopAfter == nil
            } catch {
                said.append("\(error)")
            }
            DispatchQueue.main.async {
                log(ok ? "START EMPTY: a new empty file at stage \(stage); " + said.joined(separator: "; ")
                       : "START EMPTY could not be done: " + said.joined(separator: "; ") + "; the next launch finishes it")
                done(ok)
            }
        }
    }

    /// The on-chain records a new file START EMPTY makes is given, and the meta naming them.
    struct Carried {
        var value: String
        var given: String
    }
    /// The mark's names for them.
    static let markOnchain = "onchain"
    static let markOnchainGiven = "onchainGiven"

    /// START EMPTY's steps after its mark, on `openQueue`: the file there set aside unless it is this job's new one
    /// already, a new file made (or the one a kill left) given its stage, tag, job, the old stores' on-chain records
    /// and the meta naming them, in one transaction, then the mark removed.
    private static func makeEmpty(folder: URL, stage: Int, tag: String?, job: String?, onchain: Carried?, fromLook: Bool = false,
                                  stopAfter: Int?, unlocked: () -> Bool = { true }) throws -> [String] {
        var said: [String] = []
        let mark = folder.appendingPathComponent(startingEmptyName)
        if NativeStore.exists(in: folder) {
            switch NativeStore.open(folder: folder, unlocked: unlocked) {
            case .good(let s):
                if let job, s.meta(startedEmptyJobKey) == job {
                    // this job's own file, whole (a kill came before the mark was removed): only the mark is left. A file
                    // an earlier START EMPTY made is another wallet now, and is set aside like any other
                    s.close()
                    try? FileManager.default.removeItem(at: mark)
                    return ["the new file was whole already"]
                }
                // the new file a kill left before its stage was written: empty, at 0, and made by nothing else
                let isNew = s.rows == 0 && s.reached == 0
                s.close()
                if !isNew {
                    let to = try NativeStore.setAside(folder: folder)
                    said.append("the store that could not be used is kept as " + to.lastPathComponent)
                }
            case .bad:
                let to = try NativeStore.setAside(folder: folder)
                said.append("the store that could not be used is kept as " + to.lastPathComponent)
            case .unreadable(let why):
                throw NativeStore.BadFile(why: "the file could not be read (\(why))")
            }
        }
        if stopAfter == 1 { return said }
        guard case .good(let s) = NativeStore.open(folder: folder, unlocked: unlocked) else { throw NativeStore.BadFile(why: "a new file could not be made") }
        defer { s.close() }
        if stopAfter == 2 { return said }
        var meta: [String: String] = ["reached": String(stage), "startedEmpty": "1"]
        if let job { meta[startedEmptyJobKey] = job }
        if let tag { meta["seedTag"] = tag }
        var rows: [NativeStore.Change] = []
        if let onchain {
            rows.append(NativeStore.Change(key: WebStore.onchainKey as NSString, value: onchain.value as NSString))
            meta[WebStore.onchainMetaKey] = onchain.given
            said.append("the on-chain address records come into it")
        } else if fromLook {
            // an older build's mark names no records: this launch's look of the old stores gives them (`giveFromLook`)
            meta[fromLookKey] = "1"
        }
        try s.put(rows, meta: meta)
        let o: [String: Any] = ["at": Int(Date().timeIntervalSince1970), "said": "started empty at stage \(stage)", "steps": said]
        if let d = try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys]) { try s.addReport(String(decoding: d, as: UTF8.self)) }
        try? FileManager.default.removeItem(at: mark)
        return said
    }

    /// A START EMPTY a kill or a failure cut short, finished before the launch opens the file (`openQueue`). nil when
    /// there was none; otherwise what was done, for the log. A mark of an older build (stage 2) is finished at stage 3.
    static func finishStartEmpty(folder: URL, unlocked: () -> Bool) -> String? {
        let mark = folder.appendingPathComponent(startingEmptyName)
        guard let d = try? Data(contentsOf: mark) else { return nil }
        guard let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any], let stage = o["stage"] as? Int, (2...3).contains(stage) else {
            // a mark that cannot be read is no choice of anyone's: it goes, and the launch decides as without it
            try? FileManager.default.removeItem(at: mark)
            return "a START EMPTY mark that could not be read was removed"
        }
        do {
            var onchain: Carried?
            if let value = o[markOnchain] as? String, let given = o[markOnchainGiven] as? String { onchain = Carried(value: value, given: given) }
            let said = try makeEmpty(folder: folder, stage: StoreStages.stage, tag: o["tag"] as? String, job: o["job"] as? String,
                                     onchain: onchain, fromLook: o[markOnchainGiven] == nil, stopAfter: nil, unlocked: unlocked)
            return "START EMPTY cut short is finished: a new empty file at stage \(StoreStages.stage)" + (said.isEmpty ? "" : "; " + said.joined(separator: "; "))
        } catch {
            return "START EMPTY cut short could not be finished yet (\(error)); tried again next launch"
        }
    }

    // MARK: Put away, and ERASE

    /// Foxy put away: the log folded inside a background task, and how this session's door went kept for the report.
    func putAway(_ done: @escaping () -> Void) {
        guard let w = writer, let l = link else { done(); return }
        let measured = l.measures()
        w.putAway { ok in
            w.onQueue { st in
                /* The writer's times are its queue's, read on it (STR-H14): read from the main queue they raced the
                 * commit appending to them. */
                var last = measured
                last["commitP95"] = Self.p95(w.commitTimes)
                last["checkpointP95"] = Self.p95(w.checkpointTimes)
                let text = (try? JSONSerialization.data(withJSONObject: last, options: [.sortedKeys])).map { String(decoding: $0, as: UTF8.self) }
                var meta: [String: String?] = ["quiet": ok ? "1" : "0"]
                if let text { meta["lastSession"] = text }
                try? st.setMeta(meta)
                DispatchQueue.main.async { done() }
            }
        }
    }

    static func p95(_ xs: [Double]) -> Double {
        guard !xs.isEmpty else { return 0 }
        let s = xs.sorted()
        return (s[min(s.count - 1, Int(Double(s.count) * 0.95))] * 10).rounded() / 10
    }

    /// ERASE: the files set aside are whole wallets, and the person asked for the wallet to go.
    func erased() {
        let folder = self.folder
        if let w = writer {
            w.onQueue { st in
                st.checkpoint(.truncate)
                let gone = NativeStore.removeSetAside(folder: folder)
                if !gone.isEmpty { print("[foxy] store: ERASE removed \(gone.count) file(s) set aside") }
            }
        } else {
            DispatchQueue.global(qos: .utility).async { _ = NativeStore.removeSetAside(folder: folder) }
        }
    }
}

/// The questions the launch puts to mints about what an older version left (`Leftovers`), one after another, each over
/// the route the app gives (`send`), once there is one (`ready`). Every answer must be clear, or the whole is unclear:
/// NUT-07's state for every piece asked about, NUT-04's state for an invoice. Main queue in, main queue out.
final class LeftoverCheck {
    struct Answer {
        var status: Int
        var body: Data
    }
    /// One request, and its answer or why there was none, on any queue, once.
    typealias Send = (URLRequest, @escaping (Answer?, String?) -> Void) -> Void

    enum Outcome: Equatable {
        case answered([Leftovers.Ask: Leftovers.Verdict])
        case unclear(String)
    }

    let send: Send
    let ready: () -> Bool
    let yOf: (String) -> String?
    var routeWait: TimeInterval = 120
    /// How long a check with only invoices whose time ran out waits for a route: none of them stops anything, so the
    /// page is not held back long for them.
    var extraRouteWait: TimeInterval = 20
    var answerWait: TimeInterval = 45
    /// How long an invoice whose time ran out waits for its answer: it stops nothing, so it holds the page back less.
    var extraAnswerWait: TimeInterval = 15
    /// Answers given at an earlier launch (`StoreLaunch.Answers`): not asked again.
    var known: [Leftovers.Ask: Leftovers.Verdict] = [:]
    /// Mints that did not answer at a launch within the last day, while a route was up: their invoices whose time ran
    /// out are not asked about now and stay owed, and so is any question to one of `giveUpMints`.
    var skipMints: Set<String> = []
    /// Mints asked about invoices whose time ran out only with a route up already and a short wait (a week silent).
    var quickMints: Set<String> = []
    var quickAnswerWait: TimeInterval = 5
    /// LEAVE IT THERE chosen, and these mints failed while a route was up on an earlier day too: a question to one of
    /// them with no clear answer now, a route up, is left owed rather than stopping everything. A question to any other
    /// mint with no clear answer, and any question with no route, still stops.
    var giveUpMints: Set<String> = []
    /// Every clear answer, as it comes (main queue).
    var onVerdict: ((Leftovers.Ask, Leftovers.Verdict) -> Void)?
    /// The questions left without a clear answer once the check answered: the launch does not name the stores asked.
    private(set) var open: [Leftovers.Ask] = []
    /// The mints that gave no clear answer while a route was up (each with no answer, or one that could not be read).
    private(set) var failedMints: Set<String> = []
    /// The check found no route in time: nothing was asked.
    private(set) var noRoute = false
    /// When the check was not clear with a route up: every question that may be money with no clear answer, the mints
    /// that failed on them, and the mints Foxy would not ask at all (`refused`).
    private(set) var unclearAsks: [Leftovers.Ask] = []
    private(set) var unclearMints: Set<String> = []
    private(set) var refusedMints: Set<String> = []
    /// A send's answer that starts with this was never sent: a host Foxy does not ask (an http address that is not an
    /// onion, a host not allowed). Such a mint "can't be asked", which is not a mint that failed.
    static let refusedPrefix = "not asked: "
    private var over = false

    init(send: @escaping Send, ready: @escaping () -> Bool, yOf: @escaping (String) -> String?) {
        self.send = send
        self.ready = ready
        self.yOf = yOf
    }

    func cancel() { over = true }

    /// `facts`: an invoice's record, as the old stores hold it (whether a claim was under way, when it runs out).
    /// `extra`: questions asked after the rest whose answer, when it is not clear, is left owed (`open`) rather than
    /// stopping everything; after one such question a mint does not answer, its others are not asked.
    ///
    /// A question that may be money with no clear answer, a route up, stops the check once the rest are asked, so the
    /// stop names every mint involved; with no route it stops at once. Only a question to one of `giveUpMints` is owed
    /// instead; and where every question still to ask is at one of them and there is no route now, nothing waits for one.
    func run(_ asks: [Leftovers.Ask], extra: [Leftovers.Ask] = [], facts: @escaping (Leftovers.Ask) -> Leftovers.QuoteFacts, now: Date,
             _ done: @escaping (Outcome) -> Void) {
        var verdicts: [Leftovers.Ask: Leftovers.Verdict] = [:]
        for a in asks + extra { if let v = known[a] { verdicts[a] = v } }
        let needed = asks.filter { known[$0] == nil }
        let extras = extra.filter { known[$0] == nil }
        var finished = false
        let finish: (Outcome) -> Void = { [weak self] o in
            guard let self, !self.over, !finished else { return }
            finished = true
            done(o)
        }
        open = []
        failedMints = []
        noRoute = false
        unclearAsks = []
        unclearMints = []
        refusedMints = []
        var silent = Set<String>()
        var lastWhy = "no clear answer"
        func owe(_ a: Leftovers.Ask) { if !open.contains(a) { open.append(a) } }
        func failed(_ mint: String) { silent.insert(mint); if ready() { failedMints.insert(mint) } }
        func more(_ i: Int) {
            guard !over, !finished else { return }
            guard i < extras.count else { finish(.answered(verdicts)); return }
            let a = extras[i]
            if silent.contains(a.mint) || refusedMints.contains(a.mint) || skipMints.contains(a.mint) { owe(a); more(i + 1); return }
            let quick = quickMints.contains(a.mint)
            if quick && !ready() { owe(a); more(i + 1); return }
            ask(a, facts: facts(a), now: now, wait: min(answerWait, quick ? quickAnswerWait : extraAnswerWait)) { [weak self] v, why in
                if let v { verdicts[a] = v; self?.onVerdict?(a, v) }
                else if why?.hasPrefix(Self.refusedPrefix) == true { self?.refusedMints.insert(a.mint); owe(a) }
                else { failed(a.mint); owe(a) }
                more(i + 1)
            }
        }
        func step(_ i: Int) {
            guard !over, !finished else { return }
            guard i < needed.count else {
                if unclearAsks.isEmpty { more(0) } else { finish(.unclear(lastWhy)) }
                return
            }
            let a = needed[i]
            let mayGiveUp = giveUpMints.contains(a.mint)
            if mayGiveUp && (silent.contains(a.mint) || refusedMints.contains(a.mint) || skipMints.contains(a.mint)) { owe(a); step(i + 1); return }
            // a mint that failed, or was not asked, at this launch already: the same, without asking again
            if silent.contains(a.mint) || refusedMints.contains(a.mint) { unclearAsks.append(a); step(i + 1); return }
            ask(a, facts: facts(a), now: now, wait: answerWait) { [weak self] v, why in
                guard let self else { return }
                guard let v else {
                    lastWhy = why ?? "no clear answer"
                    if why?.hasPrefix(Self.refusedPrefix) == true {
                        self.refusedMints.insert(a.mint)
                        if mayGiveUp { owe(a); step(i + 1); return }
                        self.unclearAsks.append(a)
                        step(i + 1)
                        return
                    }
                    guard self.ready() else { self.noRoute = true; finish(.unclear(lastWhy)); return }
                    failed(a.mint)
                    if mayGiveUp { owe(a); step(i + 1); return }
                    self.unclearAsks.append(a)
                    self.unclearMints.insert(a.mint)
                    step(i + 1)
                    return
                }
                verdicts[a] = v
                self.onVerdict?(a, v)
                step(i + 1)
            }
        }
        guard !needed.isEmpty || !extras.isEmpty else { DispatchQueue.main.async { finish(.answered(verdicts)) }; return }
        // everything that may be money is at a mint the person chose to leave there: no wait for a route that is not up
        if !needed.isEmpty && needed.allSatisfy({ giveUpMints.contains($0.mint) }) && !ready() {
            (needed + extras).forEach(owe)
            DispatchQueue.main.async { finish(.answered(verdicts)) }
            return
        }
        // nothing but invoices at mints asked weekly, or skipped: no wait for a route
        let waitless = needed.isEmpty && extras.allSatisfy { quickMints.contains($0.mint) || skipMints.contains($0.mint) }
        let wait = waitless ? 0 : needed.isEmpty ? min(routeWait, extraRouteWait) : routeWait
        whenReady(until: Date().addingTimeInterval(wait)) { ok in
            guard ok else {
                // with no route, what stops nothing is owed and the rest goes on; anything else is not clear, and no mint
                // is taken as failed for it
                if needed.isEmpty { extras.forEach(owe); finish(.answered(verdicts)); return }
                self.noRoute = true
                finish(.unclear("no route to the mints within \(Int(wait)) s"))
                return
            }
            step(0)
        }
    }

    private func whenReady(until: Date, _ then: @escaping (Bool) -> Void) {
        if over { return }
        if ready() { then(true); return }
        if Date() >= until { then(false); return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in self?.whenReady(until: until, then) }
    }

    /// One request, answered on main once: its answer, or nil and why (no answer within `answerWait` among them).
    private func request(_ r: URLRequest, wait: TimeInterval, _ then: @escaping (Answer?, String?) -> Void) {
        var answered = false
        let once: (Answer?, String?) -> Void = { a, why in
            DispatchQueue.main.async {
                guard !answered else { return }
                answered = true
                then(a, why)
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + wait) { once(nil, "no answer within \(Int(wait)) s") }
        send(r, once)
    }

    private func ask(_ a: Leftovers.Ask, facts: Leftovers.QuoteFacts, now: Date, wait: TimeInterval, _ then: @escaping (Leftovers.Verdict?, String?) -> Void) {
        switch a {
        case .token(let mint, let secrets):
            var ys: [String] = []
            for s in secrets {
                guard let y = yOf(s) else { then(nil, "a piece's point could not be worked out"); return }
                ys.append(y)
            }
            guard let url = URL(string: mint + "/v1/checkstate") else { then(nil, "a mint's address"); return }
            var states: [String: String] = [:]
            let chunks = stride(from: 0, to: ys.count, by: 100).map { Array(ys[$0..<min($0 + 100, ys.count)]) }
            func next(_ k: Int) {
                guard k < chunks.count else { then(Leftovers.tokenVerdict(ys: ys, states: states), "a mint did not say what became of every piece"); return }
                var r = URLRequest(url: url)
                r.httpMethod = "POST"
                r.setValue("application/json", forHTTPHeaderField: "Content-Type")
                r.httpBody = try? JSONSerialization.data(withJSONObject: ["Ys": chunks[k]])
                request(r, wait: wait) { answer, why in
                    guard let answer else { then(nil, why); return }
                    guard (200..<300).contains(answer.status) else { then(nil, "a mint answered \(answer.status)"); return }
                    guard let o = (try? JSONSerialization.jsonObject(with: answer.body)) as? [String: Any],
                          let list = o["states"] as? [Any] else { then(nil, "a mint's answer could not be read"); return }
                    for e in list {
                        if let m = e as? [String: Any], let y = (m["Y"] as? String)?.lowercased(), let st = m["state"] as? String { states[y] = st }
                    }
                    next(k + 1)
                }
            }
            next(0)
        case .quote(let mint, let id):
            guard let enc = id.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-_.~"))),
                  let url = URL(string: mint + "/v1/mint/quote/bolt11/" + enc) else { then(nil, "an invoice's address"); return }
            var r = URLRequest(url: url)
            r.httpMethod = "GET"
            request(r, wait: wait) { answer, why in
                guard let answer else { then(nil, why); return }
                guard (200..<300).contains(answer.status) else { then(nil, "a mint answered \(answer.status) about an invoice"); return }
                guard let o = (try? JSONSerialization.jsonObject(with: answer.body)) as? [String: Any] else {
                    then(nil, "a mint's answer about an invoice could not be read"); return
                }
                then(Leftovers.quoteVerdict(o, facts: facts, now: now), "a mint's answer about an invoice was not clear")
            }
        }
    }
}

/// The launch's view of the seed. The app sets it from Foxy/Keychain/StoreSeedTag.swift (WebHostController), which
/// knows the seed's tag from a keychain note without a prompt; a test sets its own. Kept apart so the launch needs
/// nothing of the seed's code and is tested on a Mac with the store's other files.
enum StoreSeedLink {
    /// The seed on this phone against a file's tag: "same", "different", or "none" when nothing can be said.
    static var against: (String?) -> String = { _ in "none" }
    /// The tag of the seed on this phone, when known without asking the person anything.
    static var known: () -> String? = { nil }
    /// Set by the launch, called by the seed's side: the file follows a seed made, replaced or deleted (nil) in the
    /// same step, and a file with no tag takes the tag of a seed read for something else.
    static var sink: ((String?) -> Void)?
    static var fill: ((String) -> Void)?
    /// The file's tag while the file is the wallet's truth in this session, else nil: a seed read that is not it is
    /// refused in the same step (StoreSeedTag.refuses). Read from the seed's queue, set from the launch's.
    /// The truth tag after a session was stopped by a seed read that was not the file's: no seed's tag (those are hex),
    /// so every read is refused until the next launch begins.
    static let refuseEvery = "stopped"
    static var truthTag: String? {
        get { truthLock.lock(); defer { truthLock.unlock() }; return truthValue }
        set { truthLock.lock(); truthValue = newValue; truthWatch?(newValue); truthLock.unlock() }
    }
    private static let truthLock = NSLock()
    private static var truthValue: String?
    /// Tests: told of every value the truth tag is given, in order, under its lock (so it must not read the tag).
    static var truthWatch: ((String?) -> Void)?
}
