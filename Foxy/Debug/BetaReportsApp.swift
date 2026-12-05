import Foundation
import UIKit
import Security

/* The app's side of beta reports (BetaReports.swift): which build this is, the
 * phone's model and network, Tor, and the one way out, which is OnionPost to an
 * onion address through Tor's own port. Nothing here can reach the clear net:
 * OnionPost refuses any name that is not an onion and any moment Tor is not up,
 * and so does BetaReports before it gets here. Continuing without Tor changes
 * nothing for this: no Tor, no batch. */
extension BetaReports {

    /// A beta build: TestFlight or Xcode, never the App Store (BetaGate, by the
    /// receipt). FOXY_APP_STORE would turn it off as well, but no build sets it.
    static var isBetaBuild: Bool {
        #if FOXY_APP_STORE
        return false
        #else
        return BetaGate.allows(receiptName: Bundle.main.appStoreReceiptURL?.lastPathComponent)
        #endif
    }

    static let shared: BetaReports = {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        let env = Env(
            beta: isBetaBuild,
            build: Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "",
            ios: String(UIDevice.current.systemVersion.split(separator: ".").first ?? ""),
            phone: modelIdentifier(),
            network: { Route.network },
            torUp: {
                #if canImport(Tor)
                return TorService.isRunning
                #else
                return false
                #endif
            },
            now: { Date() },
            random: { n in
                var bytes = [UInt8](repeating: 0, count: n)
                if SecRandomCopyBytes(kSecRandomDefault, n, &bytes) != errSecSuccess {
                    var g = SystemRandomNumberGenerator()
                    bytes = (0..<n).map { _ in UInt8.random(in: 0...255, using: &g) }
                }
                return bytes
            })
        return BetaReports(dir: base.appendingPathComponent("foxy-beta", isDirectory: true), env: env) { url, body, circuit, timeout, done in
            // the batch is made on `flushQueue`; the request leaves from the main queue, as every OnionPost does
            DispatchQueue.main.async {
                /* (Build 32) Reaching the collector and sending, then the answer, within `timeout` in all. With an answer clock
                 * given, OnionPost tells a batch that never went (`.timedOut`, `.lostBeforeSending`, `.unreachable`) from one
                 * that went and had no answer (`.answerLost`): only the second may be with the collector. */
                let answer = max(4, (timeout / 4).rounded())
                OnionPost.send(url, body: body, circuit: circuit, timeout: timeout - answer, answerTimeout: answer,
                               what: "batch") { result in
                    switch result {
                    case .success(let answer): done((200...204).contains(answer.status) ? .took : .refused)
                    // it went, and broke or had no answer: the collector may have it, so it counts as a try
                    case .failure(.broken), .failure(.answerLost): done(.refused)
                    // nothing of it went (no Tor, the onion not found, out of time before it went): kept whole, no wait
                    case .failure: done(.unreachable)
                    }
                }
            }
        }
    }()

    /// "iPhone17,1": the model, shared by every phone of it. The simulator says so.
    static func modelIdentifier() -> String {
        #if targetEnvironment(simulator)
        return "simulator"
        #else
        var info = utsname()
        uname(&info)
        let raw = withUnsafeBytes(of: &info.machine) { buf in
            String(decoding: buf.prefix { $0 != 0 }, as: UTF8.self)
        }
        return BetaSchema.phoneField(raw)
        #endif
    }

    /// At launch: made (an App Store build deletes anything an earlier beta kept), and the batch's tries: twenty seconds
    /// after Foxy comes to the front or Tor's route opens, with Foxy still in front and nothing busy then; and as Foxy is
    /// put away, inside iOS's half minute (`backgrounded`). With the address empty, a try is nothing.
    ///
    /// Not in a return's first seconds (Build 29): a batch started on a return that was over a few seconds later failed
    /// with it, the onion's circuits rebuilt eight times in the wake's busiest moment (a phone, 2026-11-28). The put-away's
    /// try (Build 32) keeps Tor on the network for itself, as a request still out does (Route.hold, appEnteredBackground).
    static func begin() {
        _ = shared
        /* Off the main thread (PERF-APP-04, FOXY-MED-66). A batch carries a proof of work (`powBits`, about 65,000
         * hashes) made under the queue's lock, and these observers are added before the page's: on the main thread it
         * ran ahead of the app-switcher cover, while iOS took the switcher's picture. */
        // one try `afterWake` on, if Foxy is in front then; a later wake moves it on
        for name in [UIApplication.didBecomeActiveNotification, NostrInbox.routeOpened] {
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in
                schedule(after: afterWake, postponed: 0)
            }
        }
        // a new stretch in front: a try that failed while Foxy was away no longer holds this visit's
        NotificationCenter.default.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { _ in
            flushQueue.async { shared.newStretch() }
        }
        NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
            backgrounded()
        }
    }

    /// The front's try, `after` seconds on: the batch made ahead first (`prepareAhead` before), then the try. Each checks
    /// that Foxy is still in front and nothing is busy (`busy`); a busy moment moves both on, `mostPostponed` times at most.
    private static func schedule(after: TimeInterval, postponed: Int) {
        wakeTry?.cancel()
        prepareTry?.cancel()
        let ready = DispatchWorkItem {
            prepareTry = nil
            guard UIApplication.shared.applicationState == .active, !busy() else { return }
            flushQueue.async { shared.prepare() }
        }
        let work = DispatchWorkItem {
            wakeTry = nil
            guard UIApplication.shared.applicationState == .active else { return }
            if busy() {
                if postponed < mostPostponed { schedule(after: afterBusy, postponed: postponed + 1) }
                return
            }
            flushQueue.async { shared.flushIfDue() }
        }
        prepareTry = ready
        wakeTry = work
        DispatchQueue.main.asyncAfter(deadline: .now() + max(0, after - prepareAhead), execute: ready)
        DispatchQueue.main.asyncAfter(deadline: .now() + after, execute: work)
    }

    /// Whether Foxy is in the middle of something a batch must not compete with: money out over Tor (a swap, melt, mint
    /// or payment delivery: TorService.moneyOut, the bridge's), or the card sheet up. Main queue.
    private static func busy() -> Bool {
        #if canImport(Tor)
        if TorService.moneyOut() { return true }
        #endif
        return CardReader.sessionOpen
    }

    /// (Build 32) Foxy put away. Only when a batch would go (or one from the front is still out): iOS's background time
    /// asked for, Tor kept on the network for it as for any request out (`Route.hold`, counted in `Route.out`), and one
    /// try within `backgroundGiveUp`, or what iOS has left less Tor's own reserve. Every way out ends the task once: the
    /// try's answer, the give-up clock, and iOS calling time.
    private static func backgrounded() {
        wakeTry?.cancel(); wakeTry = nil
        prepareTry?.cancel(); prepareTry = nil
        // nothing at all off a beta build (fixed for the run, read with no lock)
        guard shared.isBeta else { return }
        /* Taken here, on the main queue, ahead of the page's put-away (whose first look at what is out is 0.4 s on), and let
         * go at once below where nothing goes: whether a batch goes is asked on the reports' own queue, never here, where
         * a step being kept could hold the queue's lock ahead of the app-switcher cover. */
        let release = Route.hold()
        var task = UIBackgroundTaskIdentifier.invalid
        var ended = false
        let end = {
            dispatchPrecondition(condition: .onQueue(.main))
            guard !ended else { return }
            ended = true
            release()
            if task != .invalid { UIApplication.shared.endBackgroundTask(task); task = .invalid }
        }
        task = UIApplication.shared.beginBackgroundTask(withName: "Foxy's beta report") { end() }
        guard task != .invalid else { end(); return }
        // what iOS has left, less what Tor needs to leave the network before iOS suspends Foxy (Route.holdReserve)
        let budget = min(backgroundGiveUp, UIApplication.shared.backgroundTimeRemaining - Route.holdReserve)
        // the give-up: whatever the try does, the task and Tor's hold end here
        DispatchQueue.main.asyncAfter(deadline: .now() + max(0, budget) + 1, execute: end)
        flushQueue.async {
            // a new stretch: a try that failed while Foxy was in front no longer holds this put-away's
            shared.newStretch()
            guard budget >= 8, shared.wantsBackgroundSend() else { DispatchQueue.main.async { end() }; return }
            print("[foxy] beta: a batch tried as Foxy is put away, \(Int(budget))s at most")
            shared.flushInBackground(timeout: budget) { outcome in
                DispatchQueue.main.async {
                    if let outcome { print("[foxy] beta: the put-away's batch: \(outcome)") }
                    end()
                }
            }
        }
    }

    /// How long Foxy must have been in front before a batch is tried.
    static let afterWake: TimeInterval = 20
    /// The batch is made this long before its try (`prepare`): ready if Foxy is put away first.
    static let prepareAhead: TimeInterval = 12
    /// A try that found Foxy busy waits this long more, at most `mostPostponed` times.
    static let afterBusy: TimeInterval = 20
    static let mostPostponed = 6
    private static var wakeTry: DispatchWorkItem?
    private static var prepareTry: DispatchWorkItem?

    /// Where a batch is made, one at a time.
    static let flushQueue = DispatchQueue(label: "foxy.beta-reports", qos: .utility)

    /// One step measured in native code, through the same check as the page's.
    static func note(_ step: String, ms: Int, outcome: String, code: String? = nil, mint: String? = nil,
                     counts: [String: Int]? = nil) {
        var given: [String: Any] = ["step": step, "ms": ms, "outcome": outcome]
        if let code { given["code"] = code }
        if let mint { given["mint"] = mint }
        if let counts { given["counts"] = counts }
        // (Build 32) off the caller's thread: keeping one writes a file, and the caller is a request or Tor's set-up
        flushQueue.async { shared.record(given) }
    }

    /// The page's state for the switch, the notice and the BETA REPORTS screen.
    func pageState() -> String {
        let s = state
        let out: [String: Any] = [
            "beta": s.beta, "on": s.on, "seen": s.seen, "count": s.count,
            "addressed": !s.destination.isEmpty,
            "envelope": envelopeText,
            "waiting": waiting.map { ["hour": $0.hour, "text": $0.wireText] },
        ]
        guard let d = try? JSONSerialization.data(withJSONObject: out) else { return "{}" }
        return String(decoding: d, as: UTF8.self)
    }
}
