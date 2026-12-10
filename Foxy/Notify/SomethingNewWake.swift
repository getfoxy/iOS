import Foundation
import UIKit
import WebKit

/// SOMETHING NEW's background run: the relay's silent push, or iOS's own background time (BGAppRefreshTask), wakes Foxy
/// and this runs, within the 30 seconds or so iOS gives (SomethingNewRules `budget`). In order:
///
///  1. Tor, started or brought back on the network (at most `torWait`). No Tor, nothing is asked: the run ends, cut.
///  2. What is owed to the relay (SomethingNew.settle).
///  3. The page, if Foxy has one loaded (`FoxyWallet.newBackground`, build/wallet/08s-something-new.js): with the seed to
///     hand without a prompt it COLLECTS first with the app's own open-time steps (paid invoices claimed, deposits on
///     chain claimed, the Ecash ID's inbox read and its payments swapped in, this phone's own payments still out settled),
///     each started only with `stepNeeds` left; then it LOOKS at what is still waiting (an invoice paid, a deposit, a reply
///     to a problem report), asking a mint only about what is outstanding there. With no seed to hand it only looks.
///     Beside it, the Ecash ID's inbox is looked at with no seed (NewPeek).
///  4. The notification, once, only for what was not told before (SomethingNew.tell).
///  5. A beta batch, if one is waiting and beta reports are on, with `betaNeeds` left.
///  6. Money requests out waited for, then Tor off the network again and the door shut, as when Foxy is put away.
///
/// The page is not told the route is open while it only looks (`quietPage`): nothing of its own starts behind the run.
extension SomethingNew {
    /// True while a run is under way and the page is not to hear of the route (FoxyBridge's TorService.onChange).
    static var quietPage = false
    private static var running = false

    /// Whether the seed can be had with no prompt: kept in memory for this visit, or behind the phone's own lock only
    /// with the phone unlocked. Where Face ID guards it (the default) it cannot, in the background.
    static var seedQuiet: () -> Bool = {
        SeedVault.kept() != nil || (SeedVault.protection == .none && UIApplication.shared.isProtectedDataAvailable)
    }

    /// The relays the Ecash ID's inbox listens on, one picked at random for the look.
    static var peekRelay: () -> URL? = { NostrInbox.listenRelays.randomElement().flatMap(URL.init(string:)) }

    /// One run. `done(found)` on the main queue, always, before the budget is out.
    static func wake(_ why: String, done: @escaping (Bool) -> Void) {
        dispatchPrecondition(condition: .onQueue(.main))
        // never when off: nothing is asked, nothing is shown
        guard enabled else { print("[foxy] something new: woke (\(why)) and it is off; nothing done"); done(false); return }
        guard !running else { done(false); return }
        running = true
        quietPage = true
        let began = Date()
        func left() -> TimeInterval { SomethingNewRules.budget - Date().timeIntervalSince(began) }
        print("[foxy] something new: woke (\(why))")
        scheduleRefresh()

        var torMs = 0
        bringUpTor(within: min(SomethingNewRules.torWait, left())) { up in
            torMs = Int(Date().timeIntervalSince(began) * 1000)
            BetaReports.note("tor.return", ms: torMs, outcome: up ? "ok" : "cut")
            guard up else { end(found: [], checks: 0, plan: .peek, cut: true); return }
            Route.openDoor()
            settle()
            let host = WebHostController.current?.newPage
            pageReady(host?.webView) { ready in
                let plan = SomethingNewRules.plan(storeOpen: ready || UIApplication.shared.isProtectedDataAvailable,
                                                  seedQuiet: seedQuiet(), page: ready)
                if plan == .collect { host?.bridge.newRouteToPage() }
                print("[foxy] something new: Tor in \(torMs) ms; " + (plan == .collect ? "collecting, then looking" : plan == .look ? "looking only (no seed without a prompt)" : "the Ecash ID's inbox only (no page)"))
                var found: [String] = []
                var checks = 0
                var cut = false
                let group = DispatchGroup()
                // the page: collect where it may, then look
                if plan != .peek, let web = host?.webView {
                    group.enter()
                    let ms = Int(max(0, left() - SomethingNewRules.margin - 1) * 1000)
                    let pageBegan = Date()
                    runPage(web, ms: ms, collect: plan == .collect) { keys, asked, pageCut in
                        found += keys; checks += asked; cut = cut || pageCut
                        print("[foxy] something new: the page took \(Int(Date().timeIntervalSince(pageBegan) * 1000)) ms, \(asked) check(s), \(keys.count) finding(s)")
                        group.leave()
                    }
                }
                // the Ecash ID's inbox, looked at with no seed
                let asks = CashuIDPeek.asks(ids: ids, today: Int(Date().timeIntervalSince1970) / 86_400)
                if !asks.isEmpty, let relay = peekRelay() {
                    group.enter()
                    let peek = NewPeek()
                    let peekBegan = Date()
                    peek.run(asks, relay: relay, read: wrapsRead, within: max(1, left() - SomethingNewRules.margin - 1)) { fresh, ended in
                        withExtendedLifetime(peek) {}
                        found += fresh.map { "w:" + $0 }; checks += 1; cut = cut || !ended
                        print("[foxy] something new: the Ecash ID's inbox looked at in \(Int(Date().timeIntervalSince(peekBegan) * 1000)) ms, \(fresh.count) new")
                        group.leave()
                    }
                }
                group.notify(queue: .main) {
                    end(found: found, checks: checks, plan: plan, cut: cut)
                }
            }
        }

        func end(found: [String], checks: Int, plan: SomethingNewRules.Plan, cut: Bool) {
            let shown = tell(found)
            let finish = {
                let ms = Int(Date().timeIntervalSince(began) * 1000)
                let s = SomethingNewRules.betaStep(ms: ms, found: !found.isEmpty, cut: cut, checks: checks, plan: plan)
                BetaReports.note("notify.check", ms: s.ms, outcome: s.outcome, code: s.code, counts: s.counts)
                print("[foxy] something new: done in \(ms) ms; \(found.count) finding(s), " + (shown ? "told" : "nothing new to tell") + (cut ? "; cut short" : ""))
                putAway {
                    running = false
                    quietPage = false
                    done(shown)
                }
            }
            if BetaReports.isBetaBuild, left() >= SomethingNewRules.betaNeeds, BetaReports.shared.wantsBackgroundSend() {
                BetaReports.shared.flushInBackground(timeout: max(2, left() - SomethingNewRules.margin - 2)) { _ in
                    DispatchQueue.main.async { finish() }
                }
            } else {
                finish()
            }
        }

        /* Money requests still out are waited for (the most the budget allows), then Tor leaves the network again, as when
         * Foxy is put away; not when Foxy came to the front meanwhile. */
        func putAway(_ then: @escaping () -> Void) {
            let bridge = WebHostController.current?.newPage?.bridge
            func step() {
                if UIApplication.shared.applicationState != .background { then(); return }
                if let bridge, !bridge.moneyInFlight.isEmpty, left() > 0.5 {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { step() }
                    return
                }
                Route.shutDoor()
                #if canImport(Tor)
                TorService.backgrounded { DispatchQueue.main.async { then() } }
                #else
                then()
                #endif
            }
            step()
        }
    }

    /// Tor up within `within` seconds: started if it never was (a Foxy woke with no screen), brought back on the network
    /// if it was parked as Foxy was put away. Answers on the main queue.
    static func bringUpTor(within: TimeInterval, _ done: @escaping (Bool) -> Void) {
        #if canImport(Tor)
        let until = Date().addingTimeInterval(max(0, within))
        if TorService.isParked {
            TorService.resumed(away: 3600, leftKnown: true)
        } else if !TorService.isRunning {
            /* A Foxy iOS started for the push: its page, if iOS connects one, starts Tor itself once Orbot has answered
             * (FoxyBridge, OrbotLink.start), and a second start beside it made a second control link that never
             * authenticated (seen on the simulator: 15 s with no Tor). So Tor is started here only where no page comes. */
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
                if !TorService.isRunning, !TorService.isParked, WebHostController.current == nil { TorService.start() }
            }
        }
        func look() {
            if TorService.isRunning { done(true); return }
            if Date() >= until || TorService.state == "stopped" { done(false); return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { look() }
        }
        look()
        #else
        done(false)
        #endif
    }

    /// Whether the page is loaded and has the run (`FoxyWallet.newBackground`), within two seconds.
    static func pageReady(_ web: WKWebView?, _ done: @escaping (Bool) -> Void) {
        guard let web else { done(false); return }
        var answered = false
        let once = { (ok: Bool) in if !answered { answered = true; done(ok) } }
        web.evaluateJavaScript("!!(window.FoxyWallet && window.FoxyWallet.newBackground)") { v, _ in
            DispatchQueue.main.async { once((v as? Bool) == true) }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { once(false) }
    }

    /// The page's run: its findings, how many questions it asked, and whether it was cut short (by its own budget, or not
    /// answering within it).
    static func runPage(_ web: WKWebView, ms: Int, collect: Bool,
                        _ done: @escaping (_ found: [String], _ checks: Int, _ cut: Bool) -> Void) {
        var answered = false
        let once = { (f: [String], c: Int, cut: Bool) in if !answered { answered = true; done(f, c, cut) } }
        let js = "return JSON.stringify(await window.FoxyWallet.newBackground({ ms: ms, collect: collect }));"
        web.callAsyncJavaScript(js, arguments: ["ms": ms, "collect": collect], in: nil, in: .page) { result in
            DispatchQueue.main.async {
                guard case .success(let v) = result, let text = v as? String,
                      let obj = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else {
                    once([], 0, true); return
                }
                let found = (obj["found"] as? [String] ?? []).filter { $0.count <= 200 }
                once(Array(found.prefix(64)), obj["checks"] as? Int ?? 0, obj["cut"] as? Bool ?? false)
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(ms + 1000)) { once([], 0, true) }
    }
}
