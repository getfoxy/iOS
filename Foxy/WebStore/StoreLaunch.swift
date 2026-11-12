import Foundation
import WebKit

/// The launch of the native store (docs/STORAGE.md, "Launch"), between the lock
/// gate and the page: L1 to L7, around the WebKit check that runs as it always has.
///
///  - L1 `begin`: off the main queue, the file is opened and checked whole
///    (NativeStore.open), with the phone asked whether it is unlocked before and
///    after. Runs beside the WebKit scan.
///  - L3: the WebKit check (WebStoreCheck), as Build 26 runs it while the old
///    store is the truth; about the spare from stage 2 (`spareCheck`).
///  - L2, L4 to L6 `afterCheck`: the old store is read by the check page
///    (WebStore.exportScript), every decision is StoreStages.decide's, and each
///    step changes one store or nothing. In mode 1 the comparison and the
///    correction are the writer's first item, never waited for by the page.
///  - L7 `preparePage`: a new `gen`, the mode's document-start script, and
///    `.store.js` armed; then the page loads.
///
/// Every step is safe to run twice, so a launch killed anywhere starts again
/// cleanly: nothing is renamed before it is closed, a new file is made only
/// after the rename, and the old store is only ever written by one of the
/// check page's scripts, each of which can be cut off and run again.
///
/// Threads. The file's connection is opened without a mutex, so it is used by
/// one thread at a time: by `openQueue` while it is opened, set aside, made or
/// closed (one launch after another, so a launch begun while the one before is
/// still opening waits for it rather than finding the file locked), by the main
/// queue for the launch's own reads before the writer exists, and by the
/// writer's queue alone from then on.
final class StoreLaunch {

    /// The launch outcome for the host.
    enum Outcome {
        /// Load the page (the store, if any, is ready for it).
        case load
        /// Back to the lock gate: nothing was decided.
        case wait
        /// A message instead of the page: nothing is sent, both stores kept.
        case stop(String)
    }

    let folder: URL
    let defaults: UserDefaults
    var log: (String) -> Void = { print("[foxy] store: " + $0) }
    /// Whether protected data can be read now.
    var unlocked: () -> Bool = { true }
    /// The build stage this launch may move a phone to: StoreStages.build, or in
    /// a Debug build `-FoxyStoreBuild N` (a Release build never reads it).
    var build: Int = StoreStages.build
    /// The free space for important use on the store's volume, in bytes; nil when the phone will not say.
    var freeBytes: () -> Int64?

    private(set) var store: NativeStore?
    private(set) var writer: StoreWriter?
    private(set) var link: StoreLink?
    private(set) var mode = 1
    private(set) var plan: StoreStages.Plan?
    /// Whether the page is told the old store holds the offer.
    private(set) var offered = false
    /// This launch made the offer (L5): only once a read of the seed from before it was forgotten.
    private var offerMade = false
    /// Whether the write that forgets a read of the seed from before the offer went through, and why not.
    private final class Forgotten { var done = false; var why: String? }
    /// The report rows the page is given: read before this launch's comparison is queued, and each later row added as
    /// it lands, so `.store.js` never waits for the queue in mode 1.
    private var reportRows: [String] = []
    /// What L1 found, once it has.
    private var opened: Opened?
    private var openWaiters: [() -> Void] = []
    /// The page's document-start script for its mode and `gen`.
    private(set) var modeScript: WKUserScript?

    /// Whether this launch is the first of this app process (a hand-over is
    /// confirmed only then: only then is what the check page reads known to
    /// come from disk).
    private static var processLaunched = false
    /// Whether this launch is a new app process (the tests set it for each of their "processes").
    var newProcess: Bool

    /// The unreadable opens in a row, across launches.
    static let streakKey = "foxy.nativeStore.unreadable"
    /// The launches in a row whose old store could not be read while the file is the truth (B1 in the fix notes).
    static let exportStreakKey = "foxy.nativeStore.exportFailed"
    /// The tag of a seed this build made, replaced or deleted, until the file has taken it: a write the file refused
    /// (a full disk) is made again by the next read of that seed, or by the next launch when the note vouches for it.
    static let pendingTagKey = "foxy.nativeStore.seedTagPending"
    /// Beside the file: START EMPTY begun, `{"stage": n, "job": "…", "tag": "…"}`, forced to the flash before anything is set
    /// aside and removed when the new file is whole. A launch that finds it finishes the job first.
    static let startingEmptyName = "starting-empty"
    /// In the file START EMPTY made: the id of the job (also in its mark) that made it.
    static let startedEmptyJobKey = "startedEmptyJob"
    /// In the file before the hand-over is confirmed: the tag of the last seed read since the offer.
    static let readSinceOfferKey = "seedReadSinceOffer"
    /// ERASE ran since the last comparison (set by `erased`, removed once a comparison has run): a file left holding
    /// money then is corrected to empty, never kept (StoreStages.Found.erased).
    static let erasedKey = "foxy.nativeStore.erased"
    /// The WebKit check's time (WebStore.lastCheckKey) as this build last saw it after its own check. Another value at
    /// the next launch: a check this build did not run, so another version of Foxy used the phone in between.
    static let checkSeenKey = "foxy.nativeStore.checkSeen"
    /// Stage 1 launches in a row that made no file for want of free space, said in the first copy's report row.
    static let lowSpaceKey = "foxy.nativeStore.lowSpace"
    /// At stage 1 no file is made with less free space than this: the old store, the truth, may need the room.
    static let freeFloor: Int64 = 64 * 1024 * 1024
    /// How long the file's open may take at launch before a session whose old store is the truth goes on without it.
    static var openDeadline: TimeInterval = 5
    /// Tests: run on the open's queue after the hint is read and before the file is opened (a slow disk).
    static var openPause: (() -> Void)?
    /// Set by the host before the launch decides: this process wrote the install marker, so this is the install's first
    /// launch (StoreStages.Found.firstLaunch).
    static var firstLaunch = false
    /// The last launch opened a file a new wallet started without touching WebKit's store (Plan.genesis, oldUntouched):
    /// the host then waits for the file and the scan before it loads any check page (`waitsBeforeCheck`). Only a sign
    /// for when to load it: what the launch does is decided from the file's own `meta.startedNew` and the scan.
    static let startedNewKey = "foxy.nativeStore.startedNew"

    /// Every open, set-aside, new file and close of the file, one after another.
    static let openQueue = DispatchQueue(label: "foxy.store.open", qos: .userInitiated)

    static weak var current: StoreLaunch?

    init(folder: URL, defaults: UserDefaults = .standard) {
        self.folder = folder
        self.defaults = defaults
        freeBytes = { Self.volumeFree(near: folder) }
        newProcess = !Self.processLaunched
        Self.processLaunched = true
        #if DEBUG
        let forced = UserDefaults.standard.integer(forKey: "FoxyStoreBuild")
        if (1...3).contains(forced) { build = forced }
        #endif
        Self.current = self
    }

    // MARK: L1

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

    /// What L1 read of a good file, on the open's own thread, so nothing later reads the connection from main.
    private struct Facts {
        var reached = 0
        var oldCleared = false
        var seedTag: String?
        var fromSpare = false
        var startedEmpty = false
        /// A seed read in an earlier session that was not the file's (`meta.seedReadOther`): the stop is kept.
        var seedReadOther: String?
        /// A file at reached 0 or 1 holds money or history (StoreStages.holdsMoney).
        var money = false
        /// At reached 2 or 3: the prints of the old stores a launch put in the file and the page has not brought in yet,
        /// and the print of the last one it brought in (StoreStages.bringInKey, broughtInKey).
        var bringInPrints: [String] = []
        var broughtInPrint: String?
        /// The file was made by a new wallet's launch (`meta.startedNew`).
        var startedNew = false
    }
    private var facts = Facts()
    /// What the seed check said at this launch (StoreSeedLink.against), for the launch's line.
    private var seedSaid = "none"
    /// The file's open did not answer within `openDeadline` on a phone whose old store is the truth.
    private var openTimedOut = false
    /// Another version of Foxy ran a WebKit check since this build's last one (`checkSeenKey`).
    private var otherVersionRan = false
    /// The name a file holding money the old store lacked was kept under (StoreStages.Plan.keptMoney).
    private var keptAs: String?
    /// The old store's print at this launch (StoreStages.oldPrint), when it is back without its tombstone over a good file
    /// at reached 2 or 3.
    private var oldPrintNow: String?
    /// What the launch puts in the file to bring the old store in (Plan.bringInNow): its rows the file does not hold alike.
    private var bringInRowsNow: [(key: NSString, value: NSString)] = []

    /// The open in flight, for `abandon`: whatever it opens is closed on `openQueue` if the launch was given up.
    private final class InFlight {
        let lock = NSLock()
        var given = false
        var store: NativeStore?
        /// The hint, once the open's thread has read it (before the file's open itself).
        var hintRead = false
        var hint: Int?
        var isGiven: Bool { lock.lock(); defer { lock.unlock() }; return given }
    }
    private let inFlight = InFlight()

    /// L1, off the main queue. A missing file is opened (and so made) only once the
    /// launch has decided to make one (`afterCheck`).
    func begin() {
        // a session stopped by a seed read refused every read until now, the next launch (B21 in the fix notes)
        if StoreSeedLink.truthTag == StoreSeedLink.refuseEvery { StoreSeedLink.truthTag = nil }
        // a WebKit check this build did not run since its last: another version of Foxy used the phone in between
        if let seen = defaults.object(forKey: Self.checkSeenKey) as? Date {
            otherVersionRan = (defaults.object(forKey: WebStore.lastCheckKey) as? Date) != seen
        }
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
        let deadline = Self.openDeadline
        DispatchQueue.main.asyncAfter(deadline: .now() + deadline) { [weak self] in self?.openTookTooLong(deadline) }
        Self.openQueue.async {
            if let said = Self.finishStartEmpty(folder: folder, unlocked: { Self.onMain(unlockedNow) }) {
                DispatchQueue.main.async { log(said) }
            }
            let hint = NativeStore.readHint(folder: folder)
            box.lock.lock(); box.hintRead = true; box.hint = hint; box.lock.unlock()
            Self.openPause?()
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
                    facts = Facts(reached: s.reached, oldCleared: s.meta("oldCleared") == "1", seedTag: s.seedTag,
                                  fromSpare: s.meta("fromSpare") == "1", startedEmpty: s.meta("startedEmpty") == "1",
                                  seedReadOther: s.meta("seedReadOther"))
                    // at stage 0 or 1 whether the copy holds money, read here off the main queue
                    if s.reached <= 1 { facts.money = s.holdsMoney() }
                    else {
                        facts.bringInPrints = StoreStages.bringInPrints(s.value(StoreStages.bringInKey))
                        facts.broughtInPrint = StoreStages.broughtInPrint(s.value(StoreStages.broughtInKey))
                        facts.startedNew = s.meta("startedNew") == "1"
                    }
                case .bad(let why, let reached): result = .bad(why, reached: reached)
                case .unreadable(let why): result = .unreadable(why)
                }
            }
            box.lock.lock()
            let given = box.given
            if case .good(let s) = result { if given { s.close() } else { box.store = s } }
            box.lock.unlock()
            if given { return }
            let after = Self.onMain(unlockedNow)
            DispatchQueue.main.async {
                guard !self.inFlight.isGiven else { return }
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

    /// The free space for important use on the volume of `folder` (or of the first of its parents that exists).
    static func volumeFree(near folder: URL) -> Int64? {
        var at = folder
        while !FileManager.default.fileExists(atPath: at.path) && at.pathComponents.count > 1 { at = at.deletingLastPathComponent() }
        let values = try? at.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
        return values?.volumeAvailableCapacityForImportantUsage
    }

    private static func onMain(_ f: @escaping () -> Bool) -> Bool {
        if Thread.isMainThread { return f() }
        return DispatchQueue.main.sync { f() }
    }

    var isOpened: Bool { opened != nil }

    /// The file's open has not answered within the deadline. On a phone whose old store is the truth (the hint read and
    /// below 2) the launch goes on without the file this session, as Build 26; the open, when it lands, is closed. A
    /// phone whose file may be the truth, or whose hint could not be read yet, waits for the open as before.
    private func openTookTooLong(_ deadline: TimeInterval) {
        guard opened == nil else { return }
        inFlight.lock.lock()
        let may = !inFlight.given && inFlight.hintRead && (inFlight.hint ?? 0) < 2
        if may { inFlight.given = true; inFlight.store = nil }
        let hint = inFlight.hint
        inFlight.lock.unlock()
        guard may else { return }
        openTimedOut = true
        self.hint = hint
        wasUnlocked = true
        opened = .unreadable("the file's open did not answer within \(Int(deadline)) s")
        let waiting = openWaiters
        openWaiters = []
        waiting.forEach { $0() }
    }

    /// A launch given up (the phone locked, the check started again): the file closed, nothing decided. An open still
    /// in flight is closed where it lands, before the next launch's open is begun (both are on `openQueue`), so the
    /// next launch never finds the file locked by this one.
    func abandon() {
        openWaiters = []
        inFlight.lock.lock(); inFlight.given = true; inFlight.store = nil; inFlight.lock.unlock()
        closeForSession()
    }

    /// The check about the spare found it cannot be trusted to have followed: `follow = stale`, said in the report.
    func markSpareStale(in webView: WKWebView, why: String, then: @escaping () -> Void) {
        log("the spare stops following: \(why)")
        staleWhy = why
        webView.callAsyncJavaScript("if (localStorage.getItem(tombstoneKey) === tombstone) localStorage.setItem(followKey, 'stale'); return true;",
                                    arguments: WebStore.storeArguments(), in: nil, in: .page) { _ in then() }
    }
    private var staleWhy: String?

    /// Runs `then` once L1 has answered (main queue).
    func whenOpened(_ then: @escaping () -> Void) {
        if opened != nil { then() } else { openWaiters.append(then) }
    }

    /// What kind of WebKit check L3 runs, from the file alone: today's while the
    /// old store is or may be the truth, about the spare once the file is.
    var checkKind: String {
        guard case .good? = opened else { return "today" }
        let r = facts.reached
        if r >= 3 && facts.oldCleared { return "none" }
        // a file a new wallet started, while the scan found nothing in any of WebKit's stores: nothing to check or mark
        if r >= 2 && facts.startedNew && oldSeenEmpty == true { return "none" }
        return r >= 2 ? "spare" : "today"
    }

    /// What the host's scan of WebKit's stores (read from copies, never through a page) found: true when every one could
    /// be read and none holds anything. nil until the host has said.
    var oldSeenEmpty: Bool?

    /// The scan's answer as `oldSeenEmpty` takes it.
    static func nothingIn(_ scan: WebStore.Scan) -> Bool {
        scan.unread.isEmpty && scan.buckets.allSatisfy { $0.contents.items == 0 }
    }

    /// Whether the host waits for the file and the scan before it loads any check page: a phone that may be new
    /// (`mayStartNew`), or one whose last launch opened a file a new wallet started without touching WebKit's store.
    var waitsBeforeCheck: Bool {
        mayStartNew || defaults.bool(forKey: Self.startedNewKey)
    }

    /// The file is, or by the hint may be, the wallet's truth (stage 2 or 3): the page is then never started without
    /// it, whatever else fails. Read after L1 has answered.
    var fileIsTheTruth: Bool {
        if (hint ?? 0) >= 2 { return true }
        switch opened {
        case .good?: return facts.reached >= 2
        case .bad(_, let r)?: return (r ?? 0) >= 2
        default: return false
        }
    }

    // MARK: A new wallet

    /// Whether this launch may start a new wallet on the file alone (StoreStages.Plan.genesis): a build of stage 2 or 3
    /// on a phone that is new by what the host knows before any check. The host then runs no check page until
    /// `startNew` has answered.
    var mayStartNew: Bool {
        (2...StoreStages.lastStage).contains(build) && (Self.firstLaunch || !StoreSeedLink.seedKept())
    }

    /// Before any WebKit check: when the file is missing, there is no hint and the phone is new, the file is made at this
    /// build's stage with its hint, its seed tag left empty (the first seed made or read fills it), and the launch goes
    /// on in that mode. `oldEmpty`: the scan of WebKit's stores (read from copies) found nothing in any of them and
    /// read every one. `done(nil)`: not a new wallet, or the file could not be made; nothing was changed but a file
    /// begun, and the host runs the check as before. `webView` is the page's: nothing is run in it here.
    ///
    /// A file a new wallet started, at a later launch: when the scan found nothing in WebKit's stores, the launch is
    /// decided as after the check with that empty store, and only a plan that leaves it untouched (Plan.oldUntouched)
    /// is carried out here. Anything else: `done(nil)` with nothing changed, and the host runs the check as before.
    func startNew(oldEmpty: Bool, webView: WKWebView, done: @escaping (Outcome?) -> Void) {
        whenOpened { [weak self] in
            guard let self else { return }
            self.oldSeenEmpty = oldEmpty
            if !self.openTimedOut, case .good? = self.opened {
                guard oldEmpty, self.facts.startedNew, self.facts.reached >= 2 else { done(nil); return }
                let empty: [String: Any] = ["items": [Any](), "tombstone": false]
                let (found, old, _) = self.gather(exported: empty)
                let p = StoreStages.decide(found)
                guard p.oldUntouched, p.open == "go" else { done(nil); return }
                self.finish(p, webView: webView, items: [], old: old) { done($0) }
                return
            }
            guard !self.openTimedOut, case .missing? = self.opened else { done(nil); return }
            var found = StoreStages.Found(build: self.build, file: .missing)
            found.hint = self.hint
            found.unlocked = self.wasUnlocked && self.unlocked()
            found.firstLaunch = Self.firstLaunch
            found.seedKept = StoreSeedLink.seedKept()
            found.oldEmpty = oldEmpty
            let p = StoreStages.decide(found)
            guard p.genesis, p.open == "go", (2...StoreStages.lastStage).contains(p.newReached) else { done(nil); return }
            let stage = p.newReached
            let folder = self.folder
            self.defaults.removeObject(forKey: Self.pendingTagKey)
            Self.openQueue.async {
                var why: String?
                var store: NativeStore?
                switch NativeStore.open(folder: folder, unlocked: { true }) {
                case .good(let s):
                    do {
                        // the hint is written beside the file once reached is committed (NativeStore.setMeta)
                        try s.setMeta(["reached": String(stage), "quiet": "0", "startedNew": "1"])
                        let o: [String: Any] = ["at": Int(Date().timeIntervalSince1970), "said": "a new wallet, started on the file at stage \(stage)"]
                        if let d = try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys]) { try? s.addReport(String(decoding: d, as: UTF8.self)) }
                        store = s
                    } catch {
                        why = "\(error)"
                        s.close()
                    }
                case .bad(let w, _): why = w
                case .unreadable(let w): why = w
                }
                DispatchQueue.main.async {
                    guard let s = store else {
                        self.log("a new wallet's file could not be made (\(why ?? "?")); the launch goes on as before")
                        done(nil)
                        return
                    }
                    self.plan = p
                    self.store = s
                    self.opened = .good(s)
                    self.hint = stage
                    self.facts.reached = stage
                    self.log("launch: build \(self.build), file missing, plan mode \(p.mode), a new wallet on the file, no check")
                    self.act(p, webView: webView, items: [], old: StoreStages.Old(), made: true) { done($0) }
                }
            }
        }
    }

    // MARK: L2, L4 to L6

    /// After the WebKit check (or in place of it at a cleared stage 3), with the
    /// check page still loaded. `done` on the main queue.
    func afterCheck(in webView: WKWebView, done: @escaping (Outcome) -> Void) {
        // this build's own check has run: its time is the one the next launch expects to find
        if let at = defaults.object(forKey: WebStore.lastCheckKey) as? Date { defaults.set(at, forKey: Self.checkSeenKey) }
        whenOpened { [weak self] in
            guard let self else { return }
            webView.callAsyncJavaScript(WebStore.exportScript, arguments: WebStore.storeArguments(), in: nil, in: .page) { answer in
                guard case .success(let value) = answer, let r = value as? [String: Any] else {
                    let why: String = { if case .failure(let e) = answer { return e.localizedDescription }; return "no answer" }()
                    if self.fileIsTheTruth {
                        /* The file is the truth: a page started now would run on the old store alone, which is a spare
                         * or a tombstone, and what it took would be read by nothing (or cleared by the next launch). So
                         * the page is not started: back to the lock gate, and after three in a row the message. */
                        let n = self.defaults.integer(forKey: Self.exportStreakKey) + 1
                        self.defaults.set(n, forKey: Self.exportStreakKey)
                        self.log("THE OLD STORE COULD NOT BE READ (\(why)), \(n) launch(es) in a row; the file is the truth, so the page is not started without it")
                        self.noteRow(["said": "the old store could not be read at launch; the page was not started", "inARow": n])
                        self.closeForSession()
                        done(n >= StoreStages.unreadableBeforeMessage ? .stop(Self.stopWords("cannotOpen")) : .wait)
                        return
                    }
                    // the old store is the truth: nothing is decided on that, as a failed check decides nothing
                    self.log("the old store could not be read for the comparison (\(why)); this launch runs as Build 26 with no copy")
                    self.closeForSession()
                    done(.load)
                    return
                }
                self.defaults.removeObject(forKey: Self.exportStreakKey)
                self.decideAndAct(webView: webView, exported: r, done: done)
            }
        }
    }

    private func oldFrom(_ r: [String: Any]) -> (StoreStages.Old, [(key: NSString, value: NSString)]) {
        var old = StoreStages.Old()
        old.tombstone = r["tombstone"] as? Bool ?? false
        old.follow = r["follow"] as? String
        old.schemaKept = r["schemaKept"] as? Bool ?? false
        old.legacyWords = r["legacyWords"] as? Bool ?? false
        old.cleared = r["cleared"] as? Bool ?? false
        var items: [(key: NSString, value: NSString)] = []
        for case let pair as [Any] in (r["items"] as? [Any]) ?? [] where pair.count == 2 {
            guard let k = pair[0] as? NSString, let v = pair[1] as? NSString else { continue }
            items.append((k, v))
        }
        old.money = old.legacyWords || items.contains { WebStore.isMoney($0.key as String) }
        if (r["reserveKept"] as? Bool) == true { old.reserveKept = true }
        return (old, items)
    }

    private func decideAndAct(webView: WKWebView, exported r: [String: Any], done: @escaping (Outcome) -> Void) {
        if openTimedOut {
            let (old, _) = oldFrom(r)
            // the old store handed over (an offered phone): never a session without the file; back to the lock gate
            guard !old.tombstone else {
                log("the file's open did not answer in time and the old store was handed over; back to the lock gate, nothing decided")
                closeForSession()
                done(.wait)
                return
            }
            log("THE FILE'S OPEN DID NOT ANSWER IN TIME; this session runs on the old store as Build 26, with no copy, and the file is left as it is")
            var p = StoreStages.Plan()
            p.noFile = true
            plan = p
            closeForSession()
            done(.load)
            return
        }
        let (found, old, items) = gather(exported: r)
        var p = StoreStages.decide(found)
        if p.handover == "compareFirst" || (p.compare && build >= 2 && (found.reached ?? 0) == 1) {
            // a launch that may hand over waits for the comparison's answer (L4), then decides again with it
            guard let s = store else { finish(p, webView: webView, items: items, old: old, done: done); return }
            let sums = s.sums()
            let salt = s.salt
            var found = found
            DispatchQueue.global(qos: .userInitiated).async {
                let c = StoreReport.compare(old: items, file: sums, salt: salt)
                DispatchQueue.main.async {
                    found.equal = c.equal
                    p = StoreStages.decide(found)
                    self.finish(p, webView: webView, items: items, old: old, done: done)
                }
            }
            return
        }
        finish(p, webView: webView, items: items, old: old, done: done)
    }

    /// What the launch found, from the old store as read (`r`, the export's answer) and L1's facts.
    private func gather(exported r: [String: Any]) -> (StoreStages.Found, StoreStages.Old, [(key: NSString, value: NSString)]) {
        var (old, items) = oldFrom(r)
        let state = opened?.state ?? .missing
        var streak = defaults.integer(forKey: Self.streakKey)
        if state == .unreadable { streak += 1; defaults.set(streak, forKey: Self.streakKey) }
        else if streak != 0 { defaults.removeObject(forKey: Self.streakKey) }
        var reached: Int? = nil
        var oldCleared = false
        let fileTag: String?
        switch opened {
        case .good?: reached = facts.reached; oldCleared = facts.oldCleared; fileTag = facts.seedTag
        case .bad(_, let rr)?: reached = rr; fileTag = nil
        default: fileTag = nil
        }
        // an old store without its tombstone over a good file at stage 2 or 3: does it hold anything the file lacks
        var bringIn = "none"
        if case .good? = opened, let s = store, (reached ?? 0) >= 2, !old.tombstone {
            let sums = s.sums()
            old.holdsMore = StoreStages.holdsMore(old: items, legacyWords: old.legacyWords, fileSums: sums)
            // whether the file holds this very old store already, waiting for the page or brought in
            let print = StoreStages.oldPrint(items)
            oldPrintNow = print
            if facts.bringInPrints.contains(print) { bringIn = "pending" }
            else if facts.broughtInPrint == print { bringIn = "done" }
            if old.holdsMore { bringInRowsNow = StoreStages.bringInRows(items, fileSums: sums) }
        }
        // the seed's tag as the keychain's note has it, without a prompt and without any page having read the seed
        var seedTag = StoreSeedLink.against(fileTag)
        if seedTag == "none", let other = facts.seedReadOther, !other.isEmpty, other != fileTag, case .good? = opened {
            /* Nothing the keychain will say, but a session read a seed that was not the file's. The words may have been
             * put back since, which nothing but a read can tell: the CHECK stop, whose one read decides ("same" opens and
             * forgets the read kept, "different" is the seedChanged stop). It was "different", whose only button set
             * aside the wallet of the words put back (B20 in the fix notes). */
            seedTag = "unknown"
        }
        var found = StoreStages.Found(build: build, file: state)
        found.reached = reached
        found.old = old
        found.newProcess = newProcess
        found.unreadableStreak = state == .unreadable ? streak : 0
        found.oldCleared = oldCleared
        found.hint = hint
        found.unlocked = wasUnlocked && unlocked()
        found.seedTag = seedTag
        found.fileFromSpare = facts.fromSpare
        found.startedEmpty = facts.startedEmpty
        found.fileTagged = !(fileTag ?? "").isEmpty
        found.fileMoney = facts.money
        found.erased = defaults.bool(forKey: Self.erasedKey)
        found.bringIn = bringIn
        found.startedNew = state == .good && facts.startedNew
        // empty by the scan (every store, from copies) and by the read now: no item, and none of the store's own keys
        found.oldEmpty = oldSeenEmpty == true && items.isEmpty && !old.tombstone && old.follow == nil && !old.schemaKept
            && !old.reserveKept && !old.legacyWords
        seedSaid = seedTag
        return (found, old, items)
    }

    private func finish(_ p: StoreStages.Plan, webView: WKWebView, items: [(key: NSString, value: NSString)],
                        old: StoreStages.Old, done: @escaping (Outcome) -> Void) {
        plan = p
        log("launch: build \(build), file \(opened?.state.rawValue ?? "?"), plan mode \(p.mode)"
            + (p.noFile ? ", no file this session" : "") + (p.handover != "none" ? ", hand-over \(p.handover)" : "")
            + (p.stage3 != "none" ? ", stage 3 \(p.stage3)" : "") + ", seed \(seedSaid)"
            + (p.oldUntouched ? ", a new wallet's file, no check" : "")
            + (p.open == "go" && (oldPrintNow.map { facts.bringInPrints.contains($0) } ?? false) ? ", the old store waits to be brought in" : "")
            + (p.bringInNow ? ", the old store is put in the file to be brought in" : ""))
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
            // START EMPTY (the stop screen's one button) makes a new empty file at the stage the phone had reached,
            // never at a stage outside 2 to 3
            if p.stop == "damaged" || p.stop == "seedChanged" {
                startEmptyStage = min(StoreStages.lastStage, max(2, reachedAtStop(), hint ?? 0))
            }
            stopKind = p.stop
            closeForSession()
            done(.stop(Self.stopWords(p.stop)))
            return
        default: break
        }
        if p.noFile {
            log("THE FILE COULD NOT BE READ twice in a row (\(unreadableWhy())); this session runs on the old store as Build 26, with no copy, and the file is left as it is")
            closeForSession()
            done(.load)
            return
        }
        let making = p.setAside || p.newFile || store == nil
        // stage 1: no file is made with too little room left, which the old store (the truth) may need
        if making && p.mode == 1 && p.card == nil && !old.tombstone && (hint ?? 0) < 2,
           let free = freeBytes(), free < Self.freeFloor {
            let n = defaults.integer(forKey: Self.lowSpaceKey) + 1
            defaults.set(n, forKey: Self.lowSpaceKey)
            log("too little free space (\(free / (1024 * 1024)) MB, under \(Self.freeFloor / (1024 * 1024)) MB): no file is made this launch (\(n) in a row); this session runs on the old store as Build 26, with no copy")
            closeForSession()
            done(.load)
            return
        }
        // L2: a bad file is renamed aside (it is closed already), then a new one is made. A missing file is made now,
        // filled by the correction. Its seed tag is written in the same block on the open's queue, never on main.
        if making {
            let folder = self.folder
            let setAside = p.setAside
            let was = store
            store = nil
            defaults.removeObject(forKey: Self.pendingTagKey)            // a tag pending for the file this replaces is not this file's
            let tag = StoreSeedLink.known()
            Self.openQueue.async {
                was?.close()
                var why = ""
                var keptName: String?
                if setAside {
                    do { let to = try NativeStore.setAside(folder: folder); keptName = to.lastPathComponent; why = "set aside as " + to.lastPathComponent }
                    catch { why = "COULD NOT BE SET ASIDE: \(error)" }
                }
                let made = NativeStore.open(folder: folder, unlocked: { true })
                var tagError: String?
                if case .good(let s) = made, let tag {
                    do { try s.setSeedTag(tag) } catch { tagError = "\(error)" }
                }
                DispatchQueue.main.async {
                    if !why.isEmpty {
                        self.log((p.keptMoney ? "the copy held money the old store has none of; it was " : "the damaged file was ") + why)
                    }
                    if p.keptMoney { self.keptAs = keptName }
                    guard case .good(let s) = made else {
                        self.log((setAside ? "a new file" : "the file") + " could not be made; this session runs on the old store as Build 26, with no copy")
                        done(.load)
                        return
                    }
                    if let tagError { self.log("the new file's seed tag could not be written (\(tagError)); it is filled when the seed is next read") }
                    self.store = s
                    self.act(p, webView: webView, items: items, old: old, made: true, done: done)
                }
            }
            return
        }
        act(p, webView: webView, items: items, old: old, made: store?.madeNow ?? false, done: done)
    }

    /// The stage the phone had reached, as far as this launch could tell, for a stop.
    private func reachedAtStop() -> Int {
        switch opened {
        case .good?: return facts.reached
        case .bad(_, let r)?: return r ?? 0
        default: return 0
        }
    }

    /// One report row in the file, from main before the writer exists (a launch that stops or waits).
    private func noteRow(_ extra: [String: Any]) {
        guard writer == nil, let s = store else { return }
        var o = extra
        o["at"] = Int(Date().timeIntervalSince1970)
        o["build"] = (Bundle.main.infoDictionary?["CFBundleVersion"] as? String) ?? "?"
        guard let d = try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys]) else { return }
        do { try s.addReport(String(decoding: d, as: UTF8.self)) } catch { log("a report row could not be written: \(error)") }
    }

    private func unreadableWhy() -> String {
        if case .unreadable(let why)? = opened { return why }
        return "?"
    }

    static func stopWords(_ why: String?) -> String {
        switch why {
        case "twoWallets":
            return "Another version of Foxy used this phone after this one, and the money it took is in a separate store.\n\nBoth are kept exactly as they are. Nothing was sent. Do not erase anything; ask for help before going on."
        case "seedChanged":
            return "The wallet's words on this phone are not the ones its store was made with.\n\nBoth are kept exactly as they are. Nothing was sent. Restore with your words, or ask for help."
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

    /// L4 to L6 with a good, open file.
    private func act(_ p: StoreStages.Plan, webView: WKWebView, items: [(key: NSString, value: NSString)],
                     old: StoreStages.Old, made: Bool, done: @escaping (Outcome) -> Void) {
        guard let s = store else { done(.load); return }
        // the host's sign for the next launch: wait for the file and the scan before any check page, or not
        if p.genesis || p.oldUntouched { defaults.set(true, forKey: Self.startedNewKey) }
        else { defaults.removeObject(forKey: Self.startedNewKey) }
        /* Every read of the file this launch needs, made here on main before the writer is given the connection: from
         * the writer's first item on, the connection is used on its queue alone (it is opened without a mutex, and a
         * read here beside a write there crashed the process). */
        let quietBefore = s.meta("quiet") == "1"
        let lastSession = s.meta("lastSession")
        let sums = s.sums()
        let salt = s.salt
        reportRows = s.reports()
        let refollow = p.mode == 2 && !p.spareStale && p.handover == "none" && newProcess && unlocked() && old.tombstone
            && old.follow != StoreStages.live && !facts.startedEmpty
        let needRows = p.handover == "reoffer" || p.rewriteTombstone || refollow
        var fileRows: [(key: NSString, value: NSString)]? = nil
        if needRows {
            do { fileRows = try s.readAll() } catch { log("the file's rows could not be read for the old store (\(error)); it is not written this launch") }
        }
        let keptSchema = fileRows?.first(where: { $0.key as String == StoreStages.tombstoneKey })?.value

        let w = StoreWriter(store: s)
        writer = w
        // the old store's money, put in the file before the page can read it (its first item on the queue)
        if p.bringInNow { bringIn(on: w) }
        let log = self.log
        let defaults = self.defaults
        let pendingKey = Self.pendingTagKey
        StoreSeedLink.sink = { [weak w] tag in
            // this build changed the seed: the file follows it, and until it has, the tag is pending (B11 in the fix notes)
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
                /* An empty tag takes the seed read. So does a file in mode 1, a copy of the old store, which is the
                 * wallet of whatever seed the old store is used with; and a file whose tag this build changed and
                 * could not write. */
                /* Before the hand-over is confirmed (reached 0 or 1) the read is also kept as the one since the offer: where
                 * the keychain cannot vouch, the confirmation takes the file's tag only when a read since the offer agreed
                 * with it (B19 in the fix notes). */
                let since: [String: String?] = st.reached < 2 && st.meta(Self.readSinceOfferKey) != tag ? [Self.readSinceOfferKey: tag] : [:]
                if had.isEmpty || (had != tag && (st.reached < 2 || pending == tag)) {
                    do {
                        let change: [String: String?] = ["seedTag": tag, "seedReadOther": nil]
                        try st.setMeta(change.merging(since) { $1 })
                        if pending == tag { defaults.removeObject(forKey: pendingKey) }
                    } catch {
                        DispatchQueue.main.async { log("the seed's tag could not be written to the file: \(error)") }
                    }
                } else if had == tag {
                    var change = since
                    if st.meta("seedReadOther") != nil { change["seedReadOther"] = .some(nil) }
                    if !change.isEmpty { try? st.setMeta(change) }
                } else {
                    /* The file is the truth and the seed read now is not the one it was made under: a seed changed
                     * that the launch could not see (the keychain kept the date back). The session stops here, before
                     * anything is derived from this seed for that file, and the next launch stops too. */
                    try? st.setMeta(["seedReadOther": tag])
                    try? st.addReport("{\"said\":\"the seed read in a session is not the file's; the session was stopped\"}")
                    DispatchQueue.main.async {
                        log("THE SEED READ NOW IS NOT THE ONE THE FILE WAS MADE UNDER; the session stops, and so does the next launch")
                        self?.seedNotTheFiles()
                    }
                }
            }
        }
        // the tag the keychain's note vouches for, given to the file as a read would give it; no person approved it, so
        // on an offer launch it goes before the step below, which forgets every read from before the offer
        if let known = StoreSeedLink.known() { StoreSeedLink.fill?(known) }
        /* A read of the seed before this offer vouches for nothing the confirmation needs. It is
         * forgotten after every item about the seed this launch queued, and the offer (L5) is made only once that write
         * is known written: an offer made though it failed would be confirmed on the read from before it. `forgotten` is
         * written on the writer's queue before `forgetting` is left, and read on main after. */
        let forgetting = DispatchGroup()
        let forgotten = Forgotten()
        if p.handover == "offer" || p.handover == "reoffer" {
            forgetting.enter()
            w.onQueue { st in
                do { try st.setMeta([Self.readSinceOfferKey: nil]); forgotten.done = true }
                catch { forgotten.why = "\(error)" }
                forgetting.leave()
            }
        }
        nextMode = p.mode
        offered = old.tombstone && p.mode == 1
        var steps: [String] = []
        if p.keptMoney {
            steps.append("the copy held money while the old store held none; it is kept" + (keptAs.map { " as " + $0 } ?? ""))
        }
        if p.rollback { steps.append("tombstone missing, same seed: a rollback or a replaced WebKit store; written again") }
        if p.broughtIn { steps.append("the old store back without its tombstone was brought into the file; its tombstone is written again") }
        if p.forgetCleared {
            steps.append("the old store came back: it is cleared again")
            w.onQueue { st in
                do { try st.setMeta(["oldCleared": nil]) } catch { DispatchQueue.main.async { log("could not forget the clearing (\(error)); the next launch tries again") } }
            }
        }
        if p.noteCleared {
            steps.append("the old store is seen cleared")
            w.onQueue { st in
                do { try st.setMeta(["oldCleared": "1"]) } catch { DispatchQueue.main.async { log("could not note the clearing (\(error)); the next launch notes it") } }
            }
        }

        let then: () -> Void = { [weak self] in
            guard let self else { return }
            self.mode = self.nextMode
            self.offered = self.offered || self.offerMade
            self.makeLink(webView: webView)
            guard self.mode >= 2 else { done(.load); return }
            // the file is the truth from here: its tag, after whatever this launch queued, is published before the page
            // loads, so a seed read that is not its own is refused in the same step (StoreSeedTag.refuses)
            w.onQueue { st in
                let t = st.seedTag ?? ""
                DispatchQueue.main.async {
                    if self.writer === w { StoreSeedLink.truthTag = t.isEmpty ? nil : t }
                    done(.load)
                }
            }
        }

        // L4 (mode 1): compare with the file as it is now (before the page writes), report, correct, as the queue's first item
        if p.compare {
            let newReached = p.newReached > 0 ? p.newReached : max(1, min(facts.reached, 1))
            let buildName = (Bundle.main.infoDictionary?["CFBundleVersion"] as? String) ?? "?"
            let started = Date()
            let rollbackLine = steps
            let damagedCard = p.card
            let otherVersion = otherVersionRan
            let erasedBefore = defaults.bool(forKey: Self.erasedKey)
            let lowSpace = made ? defaults.integer(forKey: Self.lowSpaceKey) : 0
            var meta: [String: String] = ["reached": String(newReached), "quiet": "0"]
            // the spare rule's new file says so: a file at reached 1 on a phone whose hint is 2 is then not a damaged one
            if made && p.card == "damagedSpare" { meta["fromSpare"] = "1" }
            w.onQueue { [weak self] st in
                let c = StoreReport.compare(old: items, file: sums, salt: salt)
                let fixes = StoreReport.corrections(old: items, file: sums)
                var putError = ""
                do { try st.put(fixes, meta: meta) }
                catch { putError = "\(error)" }
                let said: String = {
                    if !putError.isEmpty { return "the copy could not be written" }
                    if made { return "first copy made" }
                    if c.equal { return "stores agree" }
                    let n = c.onlyOld + c.onlyFile + c.differ
                    let after = otherVersion ? "another version of Foxy used the phone" : quietBefore ? "a quiet stop" : "a stop mid-write"
                    return "\(n) key\(n == 1 ? "" : "s") differed after " + after
                }()
                var extra: [String: Any] = ["said": said, "quietBefore": quietBefore, "made": made,
                                            "ms": Int(Date().timeIntervalSince(started) * 1000), "mode": 1]
                if !putError.isEmpty { extra["error"] = putError }
                if let lastSession, let d = lastSession.data(using: .utf8), let j = try? JSONSerialization.jsonObject(with: d) {
                    extra["last"] = j
                }
                if !rollbackLine.isEmpty { extra["steps"] = rollbackLine }
                if let damagedCard { extra["card"] = damagedCard }
                if otherVersion { extra["otherVersion"] = true }
                if lowSpace > 0 && putError.isEmpty { extra["lowSpaceBefore"] = lowSpace }
                let line = StoreReport.line(at: Date(), build: buildName, comparison: c, extra: extra)
                var reportError = ""
                do { try st.addReport(line) } catch { reportError = "\(error)" }
                DispatchQueue.main.async {
                    guard let self else { return }
                    self.log("L4: \(said) (\(c.onlyOld) only in the old store, \(c.onlyFile) only in the file, \(c.differ) differ)")
                    if putError.isEmpty {
                        // the comparison ran and the file follows the old store: ERASE's mark and the count of launches
                        // with too little room have been used
                        if erasedBefore { defaults.removeObject(forKey: Self.erasedKey) }
                        if lowSpace > 0 { defaults.removeObject(forKey: Self.lowSpaceKey) }
                    }
                    if !reportError.isEmpty { self.log("the report row could not be written: \(reportError)") }
                    self.tellPage(line)
                }
            }
        } else if !steps.isEmpty {
            let line = (try? JSONSerialization.data(withJSONObject: ["at": Int(Date().timeIntervalSince1970), "steps": steps], options: [.sortedKeys]))
                .map { String(decoding: $0, as: UTF8.self) }
            if let line {
                w.onQueue { st in
                    do { try st.addReport(line) } catch { DispatchQueue.main.async { log("the report row could not be written: \(error)") } }
                }
            }
        }

        // L5: the hand-over (a stage-2 build or later; this build never offers at stage 1)
        switch p.handover {
        case "offer", "reoffer":
            var args = WebStore.storeArguments()
            if p.handover == "reoffer", let kept = keptSchema { args["keptSchema"] = kept }
            forgetting.notify(queue: .main) { [weak self] in
                guard let self else { return }
                guard forgotten.done else {
                    self.log("the seed read before the offer could not be forgotten (\(forgotten.why ?? "?")); no offer this launch, it is made at the next")
                    then()
                    return
                }
                self.offerMade = true
                webView.callAsyncJavaScript(WebStore.offerScript, arguments: args, in: nil, in: .page) { [weak self] answer in
                    if case .success(let v) = answer, let r = v as? [String: Any] {
                        let did = (r["did"] as? [String]) ?? []
                        if let e = r["error"] as? String { self?.log("the offer was not made (\(e)); did \(did); tried again next launch") }
                        else { self?.log("offered: \(did.joined(separator: ", "))") }
                    } else {
                        self?.log("the offer did not answer; tried again next launch")
                    }
                    then()
                }
            }
            return
        case "confirm":
            /* mode 2 only once reached 2 is known to be on disk: a commit that failed leaves this launch in mode 1. And
             * only on a file that carries the seed's tag (B12 in the fix notes): a file the truth with no tag could never
             * tell an erased wallet's file from this one. A tag the keychain says is not the seed's, or cannot vouch
             * for since a seed item was written ("unknown"), waits too; the next read of the seed puts it right (fill,
             * which at stage 1 follows the seed read). A phone whose keychain keeps the date back says "none": the
             * tag is taken only once a read of the seed since the offer agreed with it (B19 in the fix notes; the
             * offer may be older than a seed an older build made), and the first read in each session after checks
             * it (fill). */
            w.onQueue { [weak self] st in
                var failed: String?
                let tag = st.seedTag ?? ""
                let verdict = tag.isEmpty ? "no tag" : StoreSeedLink.against(tag)
                if verdict == "same" || (verdict == "none" && st.meta(Self.readSinceOfferKey) == tag) {
                    do { try st.setMeta(["reached": "2"]) } catch { failed = "\(error)" }
                } else if verdict == "none" {
                    failed = "the keychain cannot vouch for the file's seed tag and no read of the seed since the offer has; the next read does"
                } else {
                    failed = verdict == "no tag" ? "the file has no seed tag yet; it takes one at the next read of the seed"
                        : "the file's seed tag is \(verdict) to the keychain; the next read of the seed puts it right"
                }
                DispatchQueue.main.async {
                    guard let self else { return }
                    if let failed {
                        self.log("the hand-over could not be committed (\(failed)); this launch stays in mode 1 and the next confirms again")
                    } else {
                        self.log("the hand-over is confirmed: the file is the truth from this launch (reached 2)")
                        self.nextMode = 2
                    }
                    then()
                }
            }
            return
        default: break
        }

        // mode 2: the spare (never for a new wallet's file over an empty old store: nothing is run in WebKit's store)
        if !p.oldUntouched && (p.mode == 2 || p.rewriteTombstone || p.spareStale) {
            var chain: [(String, [String: Any])] = []
            if p.rewriteTombstone {
                var args = WebStore.storeArguments()
                if let kept = keptSchema { args["keptSchema"] = kept }
                chain.append((WebStore.offerScript, args))
            }
            if p.spareStale {
                chain.append(("localStorage.setItem(followKey, 'stale'); return true;", WebStore.storeArguments()))
            } else if refollow, let rows = fileRows {
                // a stale spare made live again from the file, before the page loads
                var args = WebStore.storeArguments()
                args["items"] = rows.map { [$0.key, $0.value] }
                chain.append((WebStore.refollowScript, args))
            }
            runScripts(chain, webView: webView) { [weak self] in
                self?.stage3(p, webView: webView, then: then)
            }
            return
        }
        stage3(p, webView: webView, then: then)
    }

    private func runScripts(_ chain: [(String, [String: Any])], webView: WKWebView, _ end: @escaping () -> Void) {
        guard let (src, args) = chain.first else { end(); return }
        webView.callAsyncJavaScript(src, arguments: args, in: nil, in: .page) { [weak self] answer in
            if case .failure(let e) = answer { self?.log("a script on the old store did not answer: \(e.localizedDescription)") }
            self?.runScripts(Array(chain.dropFirst()), webView: webView, end)
        }
    }

    /// L6: stage 3.
    private func stage3(_ p: StoreStages.Plan, webView: WKWebView, then: @escaping () -> Void) {
        guard p.stage3 != "none", let w = writer else { then(); return }
        let clear = { [weak self] in
            webView.callAsyncJavaScript(WebStore.clearScript, arguments: WebStore.storeArguments(), in: nil, in: .page) { answer in
                if case .success(let v) = answer, let r = v as? [String: Any] { self?.log("the old store cleared: \(r)") }
                then()
            }
        }
        if p.stage3 == "advance" {
            // reached 3 committed first, and only then the old store cleared; a commit that failed clears nothing
            w.onQueue { [weak self] st in
                var failed: String?
                do { try st.setMeta(["reached": "3"]) } catch { failed = "\(error)" }
                DispatchQueue.main.async {
                    guard let self else { return }
                    if let failed {
                        self.log("reached 3 could not be committed (\(failed)); the old store is not cleared, and this launch runs in mode 2")
                        self.nextMode = 2
                        then()
                    } else if p.oldUntouched {
                        // a new wallet's file: WebKit's store holds nothing, so nothing is cleared or written there
                        self.log("reached 3 committed; the old store holds nothing and is not touched")
                        then()
                    } else {
                        clear()
                    }
                }
            }
        } else {
            clear()
        }
    }

    // MARK: L7

    private func makeLink(webView: WKWebView) {
        guard let w = writer, let gm = StoreGate.Mode(rawValue: mode) else { return }
        let l = StoreLink(mode: gm, writer: w, evaluate: { [weak webView] js in webView?.evaluateJavaScript(js) })
        link = l
    }

    /// Before each load of the page: a new `gen`, the mode's script, `.store.js` armed.
    /// Nothing when this session runs without the file (Build 26 exactly).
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
        let script = WKUserScript(source: StoreScript.modeScript(mode: mode, gen: gen), injectionTime: .atDocumentStart, forMainFrameOnly: true)
        ucc.addUserScript(script)
        modeScript = script
        // mode 1 never waits for the queue: the rows read before this launch's comparison was queued, and each row told since
        // a page loaded while the store is stalled is told so by its own script (and by `_stalled` if it changes later)
        server.armStoreScript(w.storeScriptMaker(mode: mode, gen: gen, offered: offered, report: Array(reportRows.suffix(NativeStore.reportsKept)),
                                                 stalled: { [weak l] in l?.stalledNow ?? false }))
    }

    static let modeScriptPrefix = "window.__foxyStoreMode="

    /// A report row the page has not seen (mode 1's comparison lands after the page loaded).
    private func tellPage(_ line: String) {
        reportRows.append(line)
        guard let l = link else { return }
        l.evaluate("window.FoxyStore && FoxyStore._report && FoxyStore._report(\(l.gate.gen), \(StoreScript.jsonString(line as NSString)))")
    }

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

    /// The seed read in this session is not the file's while the file is the truth: the store is closed for the
    /// session and the host shows the stop, with START EMPTY, as the next launch will.
    private func seedNotTheFiles() {
        guard writer != nil else { return }
        startEmptyStage = max(2, facts.reached, hint ?? 0)
        stopKind = "seedChanged"
        /* Every seed read is refused until the next launch: one already waiting when the stop landed included. The
         * truth tag goes from the file's straight to that, in one write, never through nil, when a
         * read asking would be handed over. */
        closeForSession(truth: StoreSeedLink.refuseEvery)
        sessionStopped?(Self.stopWords("seedChanged"))
    }

    /// The stop screen's one button for this launch's stop: "CHECK" (one approved read of the seed decides), "START
    /// EMPTY" (behind the system's confirmation), or nil (no button). The host shows what this says.
    var stopButton: String? {
        if stopKind == "seedUnknown" { return "CHECK" }
        return startEmptyStage != nil ? "START EMPTY" : nil
    }

    /// START EMPTY needs the seed's tag for its new file, and this process does not know it without asking (the
    /// keychain keeps the date back): the host reads the seed once, with the person's approval, before `startEmpty`.
    var startEmptyNeedsRead: Bool { startEmptyStage != nil && StoreSeedLink.known() == nil }

    // MARK: Bringing an old store in

    /// Tests: false leaves the record's write out, as a kill before its commit leaves it.
    static var bringInHold: (() -> Bool)?

    /// An old store back without its tombstone under the same words (StoreStages.Plan.bringInNow): what that store holds
    /// and the file does not hold alike goes into the file as one row (StoreStages.bringInKey), in one transaction, as one
    /// more round beside any already there, on the writer's queue before the page can read the file. The old store is not
    /// touched: the page brings the money in, and only once it says so (StoreStages.broughtInKey) does a later launch
    /// write the tombstone again. A kill before the commit leaves nothing written, and the next launch writes it; after
    /// it, the page's job. A write that fails changes nothing, and the next launch tries again.
    private func bringIn(on w: StoreWriter) {
        guard let print = oldPrintNow else { log("the old store could not be brought in: no print of it"); return }
        let rows = bringInRowsNow
        let log = self.log
        let hold = Self.bringInHold
        w.onQueue { s in
            var said = ""
            var ok = false
            let had = s.value(StoreStages.bringInKey)
            if StoreStages.bringInPrints(had).contains(print) {
                ok = true; said = "it was in the file already"
            } else if let record = StoreStages.bringInRecord(adding: rows, print: print, at: Date(), to: had) {
                if hold?() == false { return }
                do {
                    try s.put([.init(key: StoreStages.bringInKey as NSString, value: record)])
                    let o: [String: Any] = ["at": Int(Date().timeIntervalSince1970), "rows": rows.count,
                                            "said": "the old store's rows are in the file for the page to bring in"]
                    if let d = try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys]) { try? s.addReport(String(decoding: d, as: UTF8.self)) }
                    ok = true
                    said = "\(rows.count) row(s) of the old store are in the file for the page to bring in"
                } catch {
                    said = "\(error)"
                }
            } else {
                said = "the file holds a record of another shape under its name"
            }
            DispatchQueue.main.async {
                log(ok ? "bring in: " + said : "the old store could not be brought in now (" + said + "); nothing was changed, the next launch tries again")
            }
        }
    }

    // MARK: START EMPTY

    /// Set by a stop for a damaged store or a changed seed: the stage START EMPTY makes its new file at.
    private(set) var startEmptyStage: Int?
    private var nextMode = 1

    /// The stop screen's one button (STORAGE.md, "A torn or damaged file"), behind the system's own confirmation:
    /// the file there is set aside (never deleted), and a new empty one made at the stage the phone had reached, so
    /// the wallet opens as on a new phone and offers the restore with the words. The seed and the counters are
    /// native and untouched. `done(true)` on the main queue once the new file is on disk; then the launch is run again.
    ///
    /// One step as a kill sees it (B13 in the fix notes): the choice is written beside the file first, forced to the
    /// flash, and removed only when the new file is whole; a launch that finds it finishes the job before anything
    /// else (`finishStartEmpty`), so a kill part way never opens the file set aside nor a copy from the old store.
    /// `stopAfter` (tests) returns after that many steps, as a kill would.
    ///
    /// The new file is the truth from its making, so it is born with the seed's tag (B23 in the fix notes): where this
    /// process cannot know the tag without asking, nothing is done until one read of the seed has told it
    /// (`startEmptyNeedsRead`); `noSeed`, the host's read found no seed on the phone: the file takes the tag of the
    /// seed this build makes next. Each job has its own id, in the mark and in the file it makes, so only its own
    /// file is ever taken as "done already" (B18 in the fix notes).
    func startEmpty(stopAfter: Int? = nil, noSeed: Bool = false, _ done: @escaping (Bool) -> Void) {
        guard let stage = startEmptyStage else { done(false); return }
        let folder = self.folder
        let tag = StoreSeedLink.known()
        let log = self.log
        guard tag != nil || noSeed else {
            log("START EMPTY waits: the seed's tag is not known without a read of the seed; nothing was changed")
            done(false)
            return
        }
        let job = UUID().uuidString
        defaults.removeObject(forKey: Self.pendingTagKey)
        closeForSession()
        Self.openQueue.async {
            var said: [String] = []
            var ok = false
            do {
                var o: [String: Any] = ["stage": stage, "job": job]
                if let tag { o["tag"] = tag }
                try NativeStore.writeForced(try JSONSerialization.data(withJSONObject: o, options: [.sortedKeys]),
                                            to: folder.appendingPathComponent(Self.startingEmptyName))
                if stopAfter == 0 { DispatchQueue.main.async { done(false) }; return }
                said = try Self.makeEmpty(folder: folder, stage: stage, tag: tag, job: job, stopAfter: stopAfter)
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

    /// START EMPTY's steps after its mark, on `openQueue`: the file there set aside unless it is this job's new one
    /// already, a new file made (or the one a kill left) given its stage, tag, job and mark, then the mark removed.
    private static func makeEmpty(folder: URL, stage: Int, tag: String?, job: String?, stopAfter: Int?, unlocked: () -> Bool = { true }) throws -> [String] {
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
        var meta: [String: String?] = ["reached": String(stage), "startedEmpty": "1"]
        if let job { meta[startedEmptyJobKey] = job }
        if let tag { meta["seedTag"] = tag }
        try s.setMeta(meta)
        let o: [String: Any] = ["at": Int(Date().timeIntervalSince1970), "said": "started empty at stage \(stage)", "steps": said]
        if let d = try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys]) { try s.addReport(String(decoding: d, as: UTF8.self)) }
        try? FileManager.default.removeItem(at: mark)
        return said
    }

    /// A START EMPTY a kill or a failure cut short, finished before the launch opens the file (`openQueue`). nil when
    /// there was none; otherwise what was done, for the log.
    static func finishStartEmpty(folder: URL, unlocked: () -> Bool) -> String? {
        let mark = folder.appendingPathComponent(startingEmptyName)
        guard let d = try? Data(contentsOf: mark) else { return nil }
        guard let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any], let stage = o["stage"] as? Int, (2...3).contains(stage) else {
            // a mark that cannot be read is no choice of anyone's: it goes, and the launch decides as without it
            try? FileManager.default.removeItem(at: mark)
            return "a START EMPTY mark that could not be read was removed"
        }
        do {
            let said = try makeEmpty(folder: folder, stage: stage, tag: o["tag"] as? String, job: o["job"] as? String, stopAfter: nil, unlocked: unlocked)
            return "START EMPTY cut short is finished: a new empty file at stage \(stage)" + (said.isEmpty ? "" : "; " + said.joined(separator: "; "))
        } catch {
            return "START EMPTY cut short could not be finished yet (\(error)); tried again next launch"
        }
    }

    // MARK: Put away, and the page gone

    /// Foxy put away: the log folded inside a background task, and how this
    /// session's door went kept for the next launch's report.
    func putAway(_ done: @escaping () -> Void) {
        guard let w = writer, let l = link else { done(); return }
        var last = l.measures()
        last["commitP95"] = Self.p95(w.commitTimes)
        last["checkpointP95"] = Self.p95(w.checkpointTimes)
        let text = (try? JSONSerialization.data(withJSONObject: last, options: [.sortedKeys])).map { String(decoding: $0, as: UTF8.self) }
        w.putAway { ok in
            w.onQueue { st in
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
        defaults.set(true, forKey: Self.erasedKey)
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

/// The launch's view of the seed. The app sets it from Foxy/Keychain/StoreSeedTag.swift (WebHostController), which
/// knows the seed's tag from a keychain note without a prompt; a test sets its own. Kept apart so the launch needs
/// nothing of the seed's code and is tested on a Mac with the store's other files.
enum StoreSeedLink {
    /// The seed on this phone against a file's tag: "same", "different", or "none" when nothing can be said.
    static var against: (String?) -> String = { _ in "none" }
    /// The tag of the seed on this phone, when known without asking the person anything.
    static var known: () -> String? = { nil }
    /// Whether the keychain holds a seed item or the seed's note (StoreStages.Found.seedKept). Held unless told otherwise.
    static var seedKept: () -> Bool = { true }
    /// Set by the launch, called by the seed's side: the file follows a seed made, replaced or deleted (nil) in the
    /// same step, and a file with no tag takes the tag of a seed read for something else.
    static var sink: ((String?) -> Void)?
    static var fill: ((String) -> Void)?
    /// The file's tag while the file is the wallet's truth in this session (mode 2 or 3), else nil: a seed read that is
    /// not it is refused in the same step (StoreSeedTag.refuses). Read from the seed's queue, set from the launch's.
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
