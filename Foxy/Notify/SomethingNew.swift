import Foundation
import UIKit
import UserNotifications
import BackgroundTasks

/// SOMETHING NEW (Build 34; docs/NOTIFICATIONS.md): off by default. Turned on, the phone registers its push token with
/// Foxy's relay over Tor, the relay sends the same empty silent push to every such phone at 00, 06, 12 and 18 UTC, and
/// the phone checks its own mints and inboxes then (SomethingNewWake.swift) and says "You have something new in Foxy"
/// only if something came. The rules are SomethingNewRules.swift; this is the phone's side of them.
///
/// What leaves the phone for this, and nothing else: the token, to the relay's onion, on turning on and when iOS
/// changes it (POST /r), and its removal on turning off, deleting the wallet or a token change (POST /u).
enum SomethingNew {
    static let onKey = "foxy.new.on"
    static let ledgerKey = "foxy.new.ledger"
    static let tokenKey = "foxy.new.token"
    /// What an earlier Build 34 kept in UserDefaults, which iOS backs up: moved to `kept` and wiped (review M3).
    static let oldKeys = (ids: "foxy.new.ids", wraps: "foxy.new.wraps", told: "foxy.new.told")
    /// The BGAppRefreshTask's name (tools/app.plist BGTaskSchedulerPermittedIdentifiers): iOS's own background time, the
    /// fallback for a push that does not come.
    static let refreshTask = "foxy.new.check"
    static let title = "Foxy"
    static let body = "You have something new in Foxy"
    static let identifier = "foxy.new"

    static var store: UserDefaults = .standard
    /// The told hashes, the wraps read and the look's REQs: a file out of backups (SomethingNewRules.KeptFile).
    static var keptFile = SomethingNewRules.KeptFile(url: FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("SomethingNew", isDirectory: true).appendingPathComponent("kept.json"))
    /// (outside audit #2 M12) iOS's push token and what the relay was told: a file out of backups, beside the kept one, that
    /// outlives the switch turned off while a removal is owed (SomethingNewRules.PushFile).
    static var pushFile = SomethingNewRules.PushFile(url: FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("SomethingNew", isDirectory: true).appendingPathComponent("push.json"))
    /// (outside audit #2 OPEN-H5) The tag of the seed on the phone now, when known without asking the person (StoreSeedTag);
    /// a test's stand-in.
    static var seedTag: () -> String? = { StoreSeedTag.current() }

    /// A Debug build is signed for Apple's sandbox push service; TestFlight and the App Store for production.
    static var sandbox: Bool {
        #if DEBUG
        return true
        #else
        return false
        #endif
    }

    static var enabled: Bool { store.bool(forKey: onKey) }

    // MARK: What the tests stand in for

    protocol Center {
        func status(_ done: @escaping (UNAuthorizationStatus) -> Void)
        func request(_ done: @escaping (Bool) -> Void)
        func post(_ request: UNNotificationRequest)
        func removeDelivered(identifiers: [String])
    }

    struct System: Center {
        func status(_ done: @escaping (UNAuthorizationStatus) -> Void) {
            UNUserNotificationCenter.current().getNotificationSettings { done($0.authorizationStatus) }
        }
        func request(_ done: @escaping (Bool) -> Void) {
            UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { granted, _ in done(granted) }
        }
        func post(_ request: UNNotificationRequest) { UNUserNotificationCenter.current().add(request) }
        func removeDelivered(identifiers: [String]) {
            UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: identifiers)
        }
    }

    static var center: Center = System()
    /// Whether Foxy is in front now (never post a SOMETHING NEW banner while Foxy is already open).
    static var inFront: () -> Bool = { UIApplication.shared.applicationState == .active }
    /// iOS's push registration (UIApplication), on the main queue.
    static var registerPush: () -> Void = { UIApplication.shared.registerForRemoteNotifications() }
    static var unregisterPush: () -> Void = { UIApplication.shared.unregisterForRemoteNotifications() }
    /// One request to the relay: true only for its 204. Over Tor, to the onion, as every beta batch goes (OnionPost).
    static var send: (_ url: URL, _ body: Data, _ done: @escaping (Bool) -> Void) -> Void = { url, body, done in
        let circuit = "new-" + UUID().uuidString.lowercased()
        OnionPost.send(url, body: body, circuit: circuit, timeout: 50, answerTimeout: 10, what: "registration") { result in
            if case .success(let answer) = result { done(answer.status == 204) } else { done(false) }
        }
    }
    /// Whether Tor can carry a request now.
    static var torUp: () -> Bool = {
        #if canImport(Tor)
        return TorService.isRunning
        #else
        return false
        #endif
    }
    static var relayAddress = SomethingNewRules.relayAddress

    // MARK: The switch

    /// The page's `somethingNew` action (FoxyBridge). `op`:
    ///   - "first": the one ask by itself, on the first home screen (the keeper, 2026-12-10): iOS's sheet if it was never
    ///     shown, and on with a yes; "ok" (on), "refused" (no, or refused before), "skip" (already allowed for the
    ///     reminder: left off, nothing asked; the person turns it on in SETTINGS).
    ///   - "on": the switch turned on: iOS's sheet if it was never shown; "ok" or "refused" (refused in Settings: the page
    ///     says how to allow it there).
    ///   - "off": the switch turned off: "ok"; the relay is told when it can be.
    ///   - "status": "on" or "off", the phone's own word.
    static func handle(op: String, done: @escaping (String) -> Void) {
        handle(op: op, body: [:], done: done)
    }

    static func handle(op: String, body: [String: Any], done: @escaping (String) -> Void) {
        switch op {
        case "first": turnOn(first: true, done: done)
        case "on": turnOn(first: false, done: done)
        case "off": turnOff(); done("ok")
        case "status": done(enabled ? "on" : "off")
        // (outside audit #2 H10) a new Ecash ID shown: the next day's REQs, made for the IDs before it, go
        case "lookDrop": withKept { $0 = SomethingNewRules.lookNextDropped($0) }; done("ok")
        case "marks":
            let today = (body["today"] as? NSNumber)?.intValue ?? Int(Date().timeIntervalSince1970) / 86_400
            let raw = body["marks"] as? [Any] ?? []
            var parsed: [SomethingNewRules.Mark] = []
            parsed.reserveCapacity(min(raw.count, SomethingNewRules.marksMost))
            for item in raw {
                if let pair = item as? [Any], pair.count >= 2,
                   let p = pair[0] as? String, let d = (pair[1] as? NSNumber)?.intValue {
                    parsed.append(SomethingNewRules.Mark(p: p, d: d))
                } else if let obj = item as? [String: Any],
                          let p = obj["p"] as? String, let d = (obj["d"] as? NSNumber)?.intValue {
                    parsed.append(SomethingNewRules.Mark(p: p, d: d))
                }
            }
            keepMarks(parsed, today: today)
            done("ok")
        default: done("")
        }
    }

    /// Re-reads iOS's notification permission (launch and returning to the front): if notifications were turned off in
    /// iOS Settings while SOMETHING NEW was on, turns it off here too so the relay is told (`/u`) and wakes stop.
    static func syncPermission(_ done: (() -> Void)? = nil) {
        guard enabled else { done?(); return }
        center.status { status in
            DispatchQueue.main.async {
                if enabled, SomethingNewRules.permissionRevoked(statusRaw: status.rawValue) {
                    turnOff()
                }
                done?()
            }
        }
    }

    static func turnOn(first: Bool, done: @escaping (String) -> Void) {
        center.status { status in
            DispatchQueue.main.async {
                switch status {
                case .authorized, .provisional, .ephemeral:
                    if first { done("skip"); return }
                    switchedOn()
                    done("ok")
                case .notDetermined:
                    center.request { granted in
                        DispatchQueue.main.async {
                            if granted { switchedOn() }
                            done(granted ? "ok" : "refused")
                        }
                    }
                default:
                    done("refused")
                }
            }
        }
    }

    private static func switchedOn() {
        store.set(true, forKey: onKey)
        registerPush()
        scheduleRefresh()
        settle()
    }

    static func turnOff() {
        store.set(false, forKey: onKey)
        withPush { $0.ledger = SomethingNewRules.turnedOff($0.ledger) }
        // what the phone kept for the look goes with it: the look's REQs, the wraps read, what was told
        keptLock.lock(); keptFile.remove(); keptLock.unlock()
        wipeOld()
        unregisterPush()
        // (Build 34 audit M12) iOS's token goes too. Turned on again, iOS hands it back (`tokenArrived`); a removal still owed
        // is in the ledger, which needs no token of its own. (outside audit #2 M12) Both are in the push file, out of backups;
        // an earlier build's copy in UserDefaults goes as well
        withPush { $0.token = nil }
        store.removeObject(forKey: tokenKey)
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: refreshTask)
        settle()
    }

    /// DELETE ALL DATA: off, and the relay told. The ledger stays only while a removal is owed; the token never (audit M12).
    static func walletDeleted() {
        withPush { $0.token = nil }
        store.removeObject(forKey: tokenKey)
        guard enabled || !ledger.told.isEmpty || !ledger.owedOff.isEmpty || !(ledger.tried ?? []).isEmpty else { return }
        turnOff()
    }

    // MARK: The token and the relay

    static var ledger: SomethingNewRules.Ledger { withPush { $0.ledger } ?? .init() }

    private static let pushLock = NSLock()

    /// (outside audit #2 M12) Reads the push file (moving an earlier build's token and ledger out of UserDefaults into it
    /// once), lets `change` alter it and writes it back if it did. nil, and nothing written, where it cannot be read now.
    @discardableResult
    static func withPush<T>(_ change: (inout SomethingNewRules.Push) -> T) -> T? {
        pushLock.lock(); defer { pushLock.unlock() }
        guard var p = pushFile.load() else { return nil }
        let before = p
        let oldToken = store.string(forKey: tokenKey), oldLedger = store.data(forKey: ledgerKey)
        let hadOld = oldToken != nil || oldLedger != nil
        if hadOld { p = SomethingNewRules.pushMoved(p, oldToken: oldToken, oldLedger: oldLedger) }
        let out = change(&p)
        if p != before || hadOld {
            // the old copies go only once the file holds what they held
            if pushFile.save(p), hadOld { store.removeObject(forKey: tokenKey); store.removeObject(forKey: ledgerKey) }
        }
        return out
    }

    /// iOS gave a token (AppDelegate). Kept, and the relay told if it is new.
    static func tokenArrived(_ token: Data) {
        guard let hex = SomethingNewRules.tokenHex(token) else { return }
        withPush { $0.token = hex }
        settle()
    }

    private static var settling = false

    /// Sends what is owed to the relay, one request at a time, removals first. Runs on every turn of the switch, every
    /// token, Tor coming up, and each background run; does nothing with no relay address, no Tor, or nothing owed.
    static func settle() {
        DispatchQueue.main.async {
            guard !settling, torUp() else { return }
            // (audit M12) nothing where the push file cannot be read now
            guard let push = withPush({ $0 }) else { return }
            let token = push.token, l = push.ledger
            guard let call = SomethingNewRules.calls(on: enabled, token: token, sandbox: sandbox, ledger: l).first else { return }
            let url: URL?, body: Data?
            switch call {
            case .register(let t): url = SomethingNewRules.relayURL("/r", address: relayAddress); body = SomethingNewRules.registerBody(token: t, sandbox: sandbox)
            case .unregister(let t): url = SomethingNewRules.relayURL("/u", address: relayAddress); body = SomethingNewRules.unregisterBody(token: t)
            }
            guard let url, let body else { return }
            withPush { $0.ledger = SomethingNewRules.before(call, ledger: $0.ledger) }
            settling = true
            send(url, body) { ok in
                DispatchQueue.main.async {
                    settling = false
                    print("[foxy] something new: the relay " + (ok ? "took" : "did not take") + " a "
                          + ({ if case .register = call { return "registration" } else { return "removal" } }()))
                    guard ok else { return }
                    withPush { $0.ledger = SomethingNewRules.after(call, sandbox: sandbox, ledger: $0.ledger) }
                    settle()
                }
            }
        }
    }

    // MARK: iOS's own background time

    /// Asks iOS for background time near the next slot: the fallback for a push that does not come. iOS decides when,
    /// and may never; the relay's push is the reliable way.
    static func scheduleRefresh(now: Date = Date()) {
        guard enabled else { return }
        let req = BGAppRefreshTaskRequest(identifier: refreshTask)
        req.earliestBeginDate = nextSlot(after: now)
        try? BGTaskScheduler.shared.submit(req)
    }

    static func nextSlot(after now: Date) -> Date { SomethingNewRules.nextSlot(after: now) }

    // MARK: What is kept for the look (a file out of backups)

    private static let keptLock = NSLock()

    /// At launch: an earlier build's lists moved into the file while on (where it can be read now), wiped while off.
    static func tidyOld() {
        let had = store.object(forKey: oldKeys.ids) != nil || store.object(forKey: oldKeys.wraps) != nil || store.object(forKey: oldKeys.told) != nil
        guard had else { return }
        if enabled { withKept { _ in } } else { wipeOld() }
    }

    /// The earlier lists in UserDefaults, wiped.
    static func wipeOld() {
        store.removeObject(forKey: oldKeys.ids)
        store.removeObject(forKey: oldKeys.wraps)
        store.removeObject(forKey: oldKeys.told)
    }

    /// Reads the file (moving an earlier build's lists into it once), lets `change` alter it and writes it back if it did.
    /// nil, and nothing written, where the file cannot be read now (the phone not unlocked since it started).
    @discardableResult
    static func withKept<T>(_ change: (inout SomethingNewRules.Kept) -> T) -> T? {
        keptLock.lock(); defer { keptLock.unlock() }
        guard var k = keptFile.load() else { return nil }
        let before = k
        let oldTold = store.stringArray(forKey: oldKeys.told) ?? []
        let oldWraps = store.stringArray(forKey: oldKeys.wraps) ?? []
        let hadOld = !oldTold.isEmpty || !oldWraps.isEmpty || store.object(forKey: oldKeys.ids) != nil
        if hadOld { k = SomethingNewRules.migrated(k, oldTold: oldTold, oldWraps: oldWraps) }
        let out = change(&k)
        if k != before || hadOld { keptFile.save(k) }
        if hadOld { wipeOld() }
        return out
    }

    /// The listen that heard every ID: today's REQs of today's group as the inbox sent them, and the next day's as it will
    /// send them (FoxyBridge+CashuID.swift). Kept only while SOMETHING NEW is on.
    static func keepLook(_ look: SomethingNewRules.Look) {
        guard enabled, !(look.today.isEmpty && look.tomorrow.isEmpty) else { return }
        // (outside audit #2 OPEN-H5) under the seed it was made with: another seed's look, wraps and told hashes go first
        let tag = seedTag()
        withKept { k in
            k = SomethingNewRules.underSeed(k, tag: tag)
            k.look = look
            if k.seed == nil { k.seed = tag }
        }
    }

    /// (outside audit #2 OPEN-H5) The seed changed (made, replaced or restored: StoreSeedTag's sink, FoxyWebView): what was
    /// kept under another seed goes now, its salt kept. Deleted (nil) is `walletDeleted`'s.
    static func seedIs(_ tag: String?) {
        guard enabled, tag != nil else { return }
        withKept { $0 = SomethingNewRules.underSeed($0, tag: tag) }
    }

    /// (Build 34 audit H10) A listen begins on `day` with the IDs' plan whose hash is `plan`: a look kept for another plan
    /// of that day goes, so the look never sends REQs the inbox itself no longer sends (their fillers would show the real keys).
    static func planSeen(day: Int, plan: String) {
        guard enabled else { return }
        withKept { k in
            if let look = k.look, SomethingNewRules.lookStale(look, day: day, plan: plan) { k.look = nil }
        }
    }

    /// The REQs the look sends today: the inbox's own, or none.
    static func lookAsks(day: Int) -> [CashuIDPeek.Ask] {
        // (outside audit #2 OPEN-H5) never another seed's: a look kept under it goes
        let tag = seedTag()
        let reqs = withKept { k -> [SomethingNewRules.Req] in
            k = SomethingNewRules.underSeed(k, tag: tag)
            // (outside audit #3 IOS-H1) only under the seed they were kept under: none with no seed known (`underSeed` keeps them)
            return SomethingNewRules.lookReqs(k, day: day, tag: tag)
        } ?? []
        return reqs.compactMap { CashuIDPeek.ask(since: $0.since, keys: $0.keys) }
    }

    /// Wraps the inbox read, waiting to be written (one write for many: a listen reads them one after another).
    private static var wrapsWaiting: [String] = []
    private static var wrapsWriteSoon = false

    /// A wrap to one of the ID's keys was read by the inbox: never news again.
    static func wrapRead(_ id: String) {
        guard enabled, id.count == 64 else { return }
        keptLock.lock()
        if !wrapsWaiting.contains(id) { wrapsWaiting.append(id) }
        let schedule = !wrapsWriteSoon
        wrapsWriteSoon = true
        keptLock.unlock()
        if schedule { DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 0.5) { flushWraps() } }
    }

    /// The wraps waiting, written.
    static func flushWraps() {
        keptLock.lock()
        let waiting = wrapsWaiting
        wrapsWaiting = []
        wrapsWriteSoon = false
        keptLock.unlock()
        guard !waiting.isEmpty, enabled else { return }
        withKept { k in
            for id in waiting where !k.wraps.contains(id) { k.wraps.append(id) }
            if k.wraps.count > SomethingNewRules.wrapsMost { k.wraps = Array(k.wraps.suffix(SomethingNewRules.wrapsMost)) }
        }
    }

    /// (Build 34, wake-collect) Wraps the look was sent, kept sealed for the open (SomethingNewRules `hold`): how many
    /// were new to the file. Nothing is kept while off, or where the file cannot be read.
    @discardableResult
    static func keepHeld(_ events: [(id: String, json: String)]) -> Int {
        guard enabled, !events.isEmpty else { return 0 }
        return withKept { k -> Int in
            let before = k.held?.count ?? 0
            k = SomethingNewRules.hold(k, events)
            return max(0, (k.held?.count ?? 0) - before)
        } ?? 0
    }

    /// The wraps kept for the open, taken (the file keeps none of them after): the Ecash ID's inbox opens them first,
    /// before any relay answers (FoxyBridge+CashuID.swift). Empty where none, or the file cannot be read.
    static func takeHeld() -> [String] {
        withKept { SomethingNewRules.takeHeld(&$0) } ?? []
    }

    /// The wraps kept for the open, left in the file (review L2): the inbox is handed them, and `dropHeld` lets go of
    /// those it took.
    static func heldNow() -> [String] {
        withKept { SomethingNewRules.heldNow($0) } ?? []
    }

    /// `tried`: every wrap handed to the inbox this open; one never taken at `heldTriesMost` opens goes (review L-c).
    static func dropHeld(_ ids: Set<String>, tried: Set<String> = []) {
        guard !ids.isEmpty || !tried.isEmpty else { return }
        withKept { $0 = SomethingNewRules.dropHeld($0, ids: ids, tried: tried) }
    }

    /// The wraps read, or nil where the file cannot be read now.
    static var wrapsRead: Set<String>? {
        flushWraps()
        return withKept { Set($0.wraps) }
    }

    /// Copy marks for later copies of already-dealt-with Ecash ID payments, saved under the current seed while on.
    static func keepMarks(_ marks: [SomethingNewRules.Mark], today: Int) {
        guard enabled, !marks.isEmpty else { return }
        let tag = seedTag()
        withKept { k in
            k = SomethingNewRules.underSeed(k, tag: tag)
            k = SomethingNewRules.addMarks(k, marks, today: today)
            if k.seed == nil { k.seed = tag }
        }
    }

    /// Active copy marks for UTC `day` under the current seed, pruning expired marks.
    static func activeMarks(day: Int) -> Set<String> {
        let tag = seedTag()
        return withKept { k -> Set<String> in
            k = SomethingNewRules.underSeed(k, tag: tag)
            k = SomethingNewRules.pruneMarks(k, today: day)
            guard let tag, k.seed == tag else { return [] }
            return SomethingNewRules.activeMarks(k, today: day)
        } ?? []
    }

    // MARK: The notification

    /// Removes any delivered SOMETHING NEW alert from Notification Center (called when Foxy opens / comes to the front).
    static func clearDelivered() {
        center.removeDelivered(identifiers: [identifier])
    }

    static func request() -> UNNotificationRequest {
        let content = UNMutableNotificationContent()
        content.title = FoxyLang.t(title)
        content.body = FoxyLang.t(body)
        content.sound = .default
        content.userInfo = ["foxy": true]
        // one at a time: a new one replaces the last
        return UNNotificationRequest(identifier: identifier, content: content, trigger: nil)
    }

    /// Findings (SomethingNewRules `fresh`): the notification once, only for what was not read since the look started
    /// and not told before, and never while Foxy is in front. True if shown.
    @discardableResult
    static func tell(_ found: [String]) -> Bool {
        guard enabled, !found.isEmpty, !inFront() else { return false }
        flushWraps()
        // only salted hashes are kept of what was told, in the file out of backups (review M3); none told where it cannot be read
        let fresh = withKept { k -> Bool in
            let remaining = SomethingNewRules.unread(found, wraps: k.wraps)
            let fresh = SomethingNewRules.fresh(remaining, told: k.told, salt: k.salt)
            guard !fresh.isEmpty else { return false }
            k.told = SomethingNewRules.remember(fresh, told: k.told)
            return true
        } ?? false
        guard fresh, !inFront() else { return false }
        center.post(request())
        return true
    }
}

extension SomethingNewRules.Ledger {
    var encoded: Data { (try? JSONEncoder().encode(self)) ?? Data() }
}
