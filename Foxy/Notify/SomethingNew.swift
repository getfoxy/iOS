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
    static let idsKey = "foxy.new.ids"
    static let wrapsKey = "foxy.new.wraps"
    static let toldKey = "foxy.new.told"
    /// The BGAppRefreshTask's name (tools/app.plist BGTaskSchedulerPermittedIdentifiers): iOS's own background time, the
    /// fallback for a push that does not come.
    static let refreshTask = "foxy.new.check"
    static let title = "Foxy"
    static let body = "You have something new in Foxy"
    static let identifier = "foxy.new"

    static var store: UserDefaults = .standard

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
    }

    struct System: Center {
        func status(_ done: @escaping (UNAuthorizationStatus) -> Void) {
            UNUserNotificationCenter.current().getNotificationSettings { done($0.authorizationStatus) }
        }
        func request(_ done: @escaping (Bool) -> Void) {
            UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { granted, _ in done(granted) }
        }
        func post(_ request: UNNotificationRequest) { UNUserNotificationCenter.current().add(request) }
    }

    static var center: Center = System()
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
        switch op {
        case "first": turnOn(first: true, done: done)
        case "on": turnOn(first: false, done: done)
        case "off": turnOff(); done("ok")
        case "status": done(enabled ? "on" : "off")
        default: done("")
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
        store.set(SomethingNewRules.turnedOff(ledger).encoded, forKey: ledgerKey)
        // what the phone kept for the look goes with it: the IDs' public keys, the wraps read, what was told
        store.removeObject(forKey: idsKey)
        store.removeObject(forKey: wrapsKey)
        store.removeObject(forKey: toldKey)
        unregisterPush()
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: refreshTask)
        settle()
    }

    /// DELETE ALL DATA: off, and the relay told. The ledger stays only while a removal is owed.
    static func walletDeleted() {
        guard enabled || !ledger.told.isEmpty || !ledger.owedOff.isEmpty else { return }
        turnOff()
    }

    // MARK: The token and the relay

    static var ledger: SomethingNewRules.Ledger {
        guard let d = store.data(forKey: ledgerKey),
              let l = try? JSONDecoder().decode(SomethingNewRules.Ledger.self, from: d) else { return .init() }
        return l
    }

    /// iOS gave a token (AppDelegate). Kept, and the relay told if it is new.
    static func tokenArrived(_ token: Data) {
        guard let hex = SomethingNewRules.tokenHex(token) else { return }
        store.set(hex, forKey: tokenKey)
        settle()
    }

    private static var settling = false

    /// Sends what is owed to the relay, one request at a time, removals first. Runs on every turn of the switch, every
    /// token, Tor coming up, and each background run; does nothing with no relay address, no Tor, or nothing owed.
    static func settle() {
        DispatchQueue.main.async {
            guard !settling, torUp() else { return }
            let token = store.string(forKey: tokenKey)
            let l = ledger
            guard let call = SomethingNewRules.calls(on: enabled, token: token, sandbox: sandbox, ledger: l).first else { return }
            let url: URL?, body: Data?
            switch call {
            case .register(let t): url = SomethingNewRules.relayURL("/r", address: relayAddress); body = SomethingNewRules.registerBody(token: t, sandbox: sandbox)
            case .unregister(let t): url = SomethingNewRules.relayURL("/u", address: relayAddress); body = SomethingNewRules.unregisterBody(token: t)
            }
            guard let url, let body else { return }
            settling = true
            send(url, body) { ok in
                DispatchQueue.main.async {
                    settling = false
                    print("[foxy] something new: the relay " + (ok ? "took" : "did not take") + " a "
                          + ({ if case .register = call { return "registration" } else { return "removal" } }()))
                    guard ok else { return }
                    store.set(SomethingNewRules.after(call, sandbox: sandbox, ledger: ledger).encoded, forKey: ledgerKey)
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

    // MARK: The Ecash ID's keys and the wraps read (CashuIDPeek)

    /// The IDs the inbox last listened for, by their public delivery keys: kept only while SOMETHING NEW is on.
    static func keepIDs(_ ids: [CashuIDPeek.ID]) {
        guard enabled, !ids.isEmpty else { return }
        store.set(ids.map { [String($0.index), CashuIDPeek.hex($0.nostr)] }, forKey: idsKey)
    }

    static var ids: [CashuIDPeek.ID] {
        (store.array(forKey: idsKey) as? [[String]] ?? []).compactMap { pair in
            guard pair.count == 2, let i = UInt32(pair[0]), let q = CashuIDPeek.unhex(pair[1]), q.count == 32 else { return nil }
            return CashuIDPeek.ID(index: i, nostr: q)
        }
    }

    private static let wrapsLock = NSLock()
    static let wrapsMost = 2048

    /// A wrap to one of the ID's keys was read by the inbox: never news again.
    static func wrapRead(_ id: String) {
        guard enabled, id.count == 64 else { return }
        wrapsLock.lock(); defer { wrapsLock.unlock() }
        var all = store.stringArray(forKey: wrapsKey) ?? []
        guard !all.contains(id) else { return }
        all.append(id)
        if all.count > wrapsMost { all = Array(all.suffix(wrapsMost)) }
        store.set(all, forKey: wrapsKey)
    }

    static var wrapsRead: Set<String> {
        wrapsLock.lock(); defer { wrapsLock.unlock() }
        return Set(store.stringArray(forKey: wrapsKey) ?? [])
    }

    // MARK: The notification

    static func request() -> UNNotificationRequest {
        let content = UNMutableNotificationContent()
        content.title = FoxyLang.t(title)
        content.body = FoxyLang.t(body)
        content.sound = .default
        content.userInfo = ["foxy": true]
        // one at a time: a new one replaces the last
        return UNNotificationRequest(identifier: identifier, content: content, trigger: nil)
    }

    /// Findings (SomethingNewRules `fresh`): the notification once, only for what was not told before. True if shown.
    @discardableResult
    static func tell(_ found: [String]) -> Bool {
        let told = store.stringArray(forKey: toldKey) ?? []
        let fresh = SomethingNewRules.fresh(found, told: told)
        guard !fresh.isEmpty, enabled else { return false }
        store.set(SomethingNewRules.remember(fresh, told: told), forKey: toldKey)
        center.post(request())
        return true
    }
}

extension SomethingNewRules.Ledger {
    var encoded: Data { (try? JSONEncoder().encode(self)) ?? Data() }
}
