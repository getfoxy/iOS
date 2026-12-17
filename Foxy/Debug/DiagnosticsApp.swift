import Foundation
import UIKit
import Security
import CoreTelephony

/* The app's side of beta reports (Diagnostics.swift): which build this is, the
 * phone's model and network, Tor, and the one way out, which is OnionPost to an
 * onion address through Tor's own port. Nothing here can reach the clear net:
 * OnionPost refuses any name that is not an onion and any moment Tor is not up,
 * and so does Diagnostics before it gets here. Continuing without Tor changes
 * nothing for this: no Tor, no batch. */
extension Diagnostics {

    /// A beta build: TestFlight or Xcode, never the App Store (DiagnosticsGate, by the
    /// receipt). FOXY_APP_STORE would turn it off as well, but no build sets it. (The keeper, 2026-12-12) It no longer
    /// decides whether reports are kept and sent: every build keeps them (`keepsReports`); every build names them Diagnostics on screen. It
    /// decides only REPORT A PROBLEM's own gate (ProblemReports.maySend).
    static var isSandboxBuild: Bool {
        #if FOXY_APP_STORE
        return false
        #else
        return DiagnosticsGate.allows(receiptName: Bundle.main.appStoreReceiptURL?.lastPathComponent)
        #endif
    }

    /// (The keeper, 2026-12-12) Every build keeps and sends the reports, TestFlight and the App Store alike, after the same
    /// one-time notice, one tap off, named Diagnostics on screen.
    static let keepsReports = true

    static let shared: Diagnostics = {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        let env = Env(
            enabled: keepsReports,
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
            },
            // (Build 33) read as each step is kept, on the reports' own queue
            heat: { heatWord(ProcessInfo.processInfo.thermalState) },
            gen: { generation() },
            lowData: { Route.lowData },
            sessionBegan: { sessionBegan },
            platform: "ios")
        return Diagnostics(dir: base.appendingPathComponent("foxy-beta", isDirectory: true), env: env) { url, body, circuit, timeout, done in
            // the batch is made on `flushQueue`; the request leaves from the main queue, as every OnionPost does
            DispatchQueue.main.async {
                /* (Build 32) Reaching the collector and sending, then the answer, within `timeout` in all. With an answer clock
                 * given, OnionPost tells a batch that never went (`.timedOut`, `.lostBeforeSending`, `.unreachable`) from one
                 * that went and had no answer (`.answerLost`): only the second may be with the collector. */
                let answer = max(4, (timeout / 4).rounded())
                OnionPost.send(url, body: body, circuit: circuit, timeout: timeout - answer, answerTimeout: answer,
                               what: "batch") { result in
                    done(outcomeFor(result))
                }
            }
        }
    }()

    /// (Build 32) What one post's end means for the batch (Diagnostics.Outcome).
    static func outcomeFor(_ result: Result<(status: Int, body: String), OnionPost.Failure>) -> Outcome {
        switch result {
        // only an exact 400 may be the collector's "seen" (FoxyBeta lib/http.js); 408, 413 and 5xx are the server's own
        case .success(let answer):
            return (200...204).contains(answer.status) ? .took : answer.status == 400 ? .refused : .refusedOther
        // it went, and broke or had no whole answer: the collector may have it, so it goes again as it is
        case .failure(.broken), .failure(.answerLost): return .answerLost
        // nothing of it went (no Tor, the onion not found, out of time before it went): kept whole, no wait
        case .failure: return .unreachable
        }
    }

    /// (Build 33) The phone's heat as a word (DiagnosticsSchema.heats).
    static func heatWord(_ s: ProcessInfo.ThermalState) -> String {
        switch s {
        case .nominal: return "nominal"
        case .fair: return "fair"
        case .serious: return "serious"
        case .critical: return "critical"
        @unknown default: return "nominal"
        }
    }

    /// (Build 33) The cellular generation as a word (DiagnosticsSchema.gens), from the radio's technology: never the carrier, never its name.
    /// Read only for a step kept on cellular (DiagnosticsEvent.make).
    static func generation() -> String {
        telephonyLock.lock(); defer { telephonyLock.unlock() }
        let techs = Array((telephony.serviceCurrentRadioAccessTechnology ?? [:]).values)
        return generationWord(techs)
    }
    private static let telephony = CTTelephonyNetworkInfo()
    private static let telephonyLock = NSLock()

    /// The best generation among the phone's lines' technologies (CTRadioAccessTechnology*), "unknown" for none.
    static func generationWord(_ techs: [String]) -> String {
        func gen(_ t: String) -> Int {
            switch t {
            case CTRadioAccessTechnologyNR, CTRadioAccessTechnologyNRNSA: return 5
            case CTRadioAccessTechnologyLTE: return 4
            case CTRadioAccessTechnologyWCDMA, CTRadioAccessTechnologyHSDPA, CTRadioAccessTechnologyHSUPA,
                 CTRadioAccessTechnologyCDMAEVDORev0, CTRadioAccessTechnologyCDMAEVDORevA, CTRadioAccessTechnologyCDMAEVDORevB,
                 CTRadioAccessTechnologyeHRPD: return 3
            case CTRadioAccessTechnologyGPRS, CTRadioAccessTechnologyEdge, CTRadioAccessTechnologyCDMA1x: return 2
            default: return 0
            }
        }
        let best = techs.map(gen).max() ?? 0
        return best == 0 ? "unknown" : "\(best)g"
    }

    /// (Build 33) When this session began: the launch, then each time Foxy comes back to the front (`begin`). Read on the reports'
    /// queue as a step is kept (`since`).
    private static let sessionLock = NSLock()
    private static var sessionStart = Date()
    static var sessionBegan: Date {
        sessionLock.lock(); defer { sessionLock.unlock() }
        return sessionStart
    }
    static func newSession() {
        sessionLock.lock(); sessionStart = Date(); sessionLock.unlock()
    }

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
        return DiagnosticsSchema.phoneField(raw)
        #endif
    }

    /// At launch: made (an App Store build deletes anything an earlier beta kept), and the batch's tries: twenty seconds
    /// after Foxy comes to the front or Tor's route opens, with Foxy still in front and nothing busy then; and as Foxy is
    /// put away, inside iOS's half minute (`backgrounded`). With the address empty, a try is nothing.
    ///
    /// Not in a return's first seconds (Build 29): a batch started on a return that was over a few seconds later failed
    /// with it, the onion's circuits rebuilt eight times in the wake's busiest moment (a phone, 2026-11-28). The put-away's
    /// try (Build 32) fits inside the put-away's own hold of Tor (Route.holding, appEnteredBackground), and holds neither
    /// the seed nor the door.
    static func begin() {
        newSession()
        _ = shared
        /* (Build 33, review L1) The queue's file read on the reports' own queue, not here: a full queue (2,000 steps) took 14 to 18 ms
         * on a Mac, and this is didFinishLaunching, before the first frame. Making `shared` reads only the small state file. */
        flushQueue.async { shared.warm() }
        /* (Build 34 outside audit #2, NEW-H1) A build that keeps no reports has no tries to plan, so no observers. A planned try
         * holds a reply's lookups back for two minutes either side (OnionSpacing), and every return to Foxy planned one, so a
         * reply was looked up only 140 s after Foxy came back; a try is now planned only where it could send (`schedule`).
         * (The keeper, 2026-12-12) every build keeps them, App Store builds too. */
        guard keepsReports else { return }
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
            // (Build 33) and a new session: a step's `since` counts from here
            newSession()
            flushQueue.async { shared.newStretch() }
        }
        NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
            backgrounded()
        }
    }

    /// The front's try, `after` seconds on: the batch made ahead first (`prepareAhead` before), then the try. Each checks
    /// that Foxy is still in front and nothing is busy (`busy`); a busy moment moves both on (`DiagnosticsPutAway.frontStep`).
    private static func schedule(after: TimeInterval, postponed: Int) {
        wakeTry?.cancel()
        prepareTry?.cancel()
        let ready = DispatchWorkItem {
            prepareTry = nil
            guard UIApplication.shared.applicationState == .active, !busy() else { return }
            flushQueue.async { shared.prepare() }
        }
        let planned = Date().addingTimeInterval(after)
        let work = DispatchWorkItem {
            wakeTry = nil
            // a reply's lookup went within two minutes: this try waits until it is two minutes behind (OnionSpacing, M1)
            let apart = OnionSpacing.shared.diagWait()
            if apart > 0 { schedule(after: apart, postponed: postponed); return }
            switch DiagnosticsPutAway.frontStep(active: UIApplication.shared.applicationState == .active, busy: busy(),
                                         postponed: postponed) {
            case .skip: DiagnosticsPutAway.frontEnded(at: planned, spacing: OnionSpacing.shared)
            case .postpone: schedule(after: afterBusy, postponed: postponed + 1)
            case .send:
                // (audit review R1) noted by the spacing only if a batch leaves (Diagnostics.attempt); (outside audit #2,
                // NEW-H1) a try that sent nothing takes its plan away
                flushQueue.async {
                    shared.flushIfDue { _ in
                        DispatchQueue.main.async { DiagnosticsPutAway.frontEnded(at: planned, spacing: OnionSpacing.shared) }
                    }
                }
            }
        }
        prepareTry = ready
        wakeTry = work
        // (outside audit #2, NEW-H1) the try that was planned before this one is gone; this one is planned only if it could send
        OnionSpacing.shared.diagPlanned(nil)
        frontPlan.planFront(at: planned, spacing: OnionSpacing.shared, still: { wakeTry === work })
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

    /// (Build 32) Foxy put away: the put-away's try (DiagnosticsPutAway, where its rules are tested), with iOS's hooks.
    private static func backgrounded() {
        wakeTry?.cancel(); wakeTry = nil
        prepareTry?.cancel(); prepareTry = nil
        OnionSpacing.shared.diagPlanned(nil)
        // a reply's lookup went within two minutes: no put-away try this time; the batch waits for the next (M1)
        if OnionSpacing.shared.diagWait() > 0 { return }
        // (audit review R1) noted by the spacing only if a batch leaves (Diagnostics.attempt)
        putAway.putAway()
    }

    /// The front's plan (DiagnosticsPutAway.planFront), with the same hooks as the put-away's.
    private static var frontPlan: DiagnosticsPutAway { putAway }

    private static let putAway = DiagnosticsPutAway(reports: shared, reserve: Route.holdReserve, hooks: DiagnosticsPutAway.Hooks(
        beginTask: { expired in
            let id = UIApplication.shared.beginBackgroundTask(withName: "Foxy's diagnostics") { expired() }
            return id == .invalid ? nil : id.rawValue
        },
        endTask: { UIApplication.shared.endBackgroundTask(UIBackgroundTaskIdentifier(rawValue: $0)) },
        remaining: { UIApplication.shared.backgroundTimeRemaining },
        after: { seconds, work in DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work) },
        onQueue: { flushQueue.async(execute: $0) },
        onMain: { DispatchQueue.main.async(execute: $0) },
        log: { print($0) }))

    /// How long Foxy must have been in front before a batch is tried.
    static let afterWake: TimeInterval = 20
    /// The batch is made this long before its try (`prepare`): ready if Foxy is put away first.
    static let prepareAhead: TimeInterval = 12
    /// A try that found Foxy busy waits this long more, at most `DiagnosticsPutAway.mostPostponed` times.
    static let afterBusy: TimeInterval = 20
    private static var wakeTry: DispatchWorkItem?
    private static var prepareTry: DispatchWorkItem?

    /// Where a batch is made, one at a time.
    static let flushQueue = DispatchQueue(label: "foxy.diagnostics", qos: .utility)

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
            "beta": s.enabled, "on": s.on, "seen": s.seen, "count": s.count,
            "addressed": !s.destination.isEmpty,
            "envelope": envelopeText,
            "waiting": waiting.map { ["hour": $0.hour, "text": $0.wireText] },
        ]
        guard let d = try? JSONSerialization.data(withJSONObject: out) else { return "{}" }
        return String(decoding: d, as: UTF8.self)
    }
}
