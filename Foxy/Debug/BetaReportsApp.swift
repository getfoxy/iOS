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
        return BetaReports(dir: base.appendingPathComponent("foxy-beta", isDirectory: true), env: env) { url, body, circuit, done in
            // the batch is made on `flushQueue`; the request leaves from the main queue, as every OnionPost does
            DispatchQueue.main.async {
                OnionPost.send(url, body: body, circuit: circuit, timeout: 90, what: "batch") { result in
                    switch result {
                    case .success(let answer): done((200...204).contains(answer.status) ? .took : .refused)
                    // cut or out of time once under way: the collector may have it, so this counts as the hour's try
                    case .failure(.timedOut), .failure(.broken), .failure(.answerLost): done(.refused)
                    // not reached at all (no Tor, the onion not found, the connection to Tor gone before it went)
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

    /// At launch: made (an App Store build deletes anything an earlier beta kept),
    /// and a batch tried a while after Foxy comes to the front, or Tor's route opens,
    /// with Foxy still in front then. With the address empty, a try is nothing.
    ///
    /// Not as Foxy is put away, and not in a return's first seconds (Build 29): Tor leaves the network at a put-away, and
    /// a batch started on a return that was over a few seconds later failed with it, the onion's circuits rebuilt eight
    /// times in the wake's busiest moment (a phone, 2026-11-28).
    static func begin() {
        _ = shared
        /* Off the main thread (PERF-APP-04, FOXY-MED-66). A batch carries a proof of work (`powBits`, about 65,000
         * hashes) made under the queue's lock, and these observers are added before the page's: on the main thread it
         * ran ahead of the app-switcher cover, while iOS took the switcher's picture. */
        // one try `afterWake` on, if Foxy is in front then; a later wake moves it on
        for name in [UIApplication.didBecomeActiveNotification, NostrInbox.routeOpened] {
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in
                wakeTry?.cancel()
                let work = DispatchWorkItem {
                    wakeTry = nil
                    guard UIApplication.shared.applicationState == .active else { return }
                    flushQueue.async { shared.flushIfDue() }
                }
                wakeTry = work
                DispatchQueue.main.asyncAfter(deadline: .now() + afterWake, execute: work)
            }
        }
    }

    /// How long Foxy must have been in front before a batch is tried.
    static let afterWake: TimeInterval = 20
    private static var wakeTry: DispatchWorkItem?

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
