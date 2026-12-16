import Foundation
import UIKit
import WebKit

/// SOMETHING NEW's background run: the relay's silent push, or iOS's own background time (BGAppRefreshTask), wakes Foxy
/// and this runs. It looks, collects paid invoices whose quotes are already on the phone (since r2-wake), and notifies:
/// no new swaps, sends, or relays are initiated; everything else happens when Foxy is opened, as always. In order, the work ending by
/// `SomethingNewRules.workEnds` and the whole run, Tor parked again included, by `deadline` (28 s, review L1):
///
///  1. Tor, started or brought back on the network (at most `torWait`). No Tor, nothing is asked: the run ends, cut.
///  2. What is owed to the relay (SomethingNew.settle).
///  3. The page, if Foxy has one loaded (`FoxyWallet.newBackground`, build/wallet/08s-something-new.js), in its background
///     look: it asks each mint only about what is outstanding there (an invoice paid, a deposit) and the collector about a
///     reply to a problem report. The page is never told the route is open (`quietPage`), and takes in no route change
///     while it looks (`newLooking`): no sweep, claim, outbox, till, connect or warm circuit of its own starts (review M4).
///  4. Beside it, the Ecash ID's inbox is looked at with no seed (NewPeek): the inbox's own REQs of the day, resent.
///  5. The notification, once, only for what was not told before (SomethingNew.tell).
///  6. A beta batch, if one is waiting and beta reports are on, with `betaNeeds` left.
///  7. Tor off the network again and the door shut, as when Foxy is put away; then the page is told the route as it is.
///
/// Each step waits only for the time left (`stepWait`, review L2): a step cut by it ends nothing but the wait, and every
/// step is a question (GET, a REQ, the collector's lookup), so nothing is left half done.
extension SomethingNew {
    /// True while a run is under way: the page is not told of the route (FoxyBridge's `pushPrivacy`).
    static var quietPage = false
    private static var running = false
    /// True while a run is under way (FoxyWebView's putting-away does not shut the door or park Tor under it: audit H9).
    static var isRunning: Bool { running }
    /// (Build 34 audit H9) True while Foxy's own putting-away still works: money, the change top-up or a request out, before
    /// Tor is held or parked (FoxyWebView `appEnteredBackground`). A run waits for it (`SomethingNewRules.start`).
    static var putAwayWorking = false
    /// (Build 34 audit review R2) How many times Foxy has begun being put away (FoxyWebView): a run that sees it move has a
    /// newer putting-away beside it, which parks Tor itself.
    static var putAways = 0
    /// (Build 34 audit review R4) Ends the run under way at once (iOS's background time ran out); nil with none. (Outside
    /// audit #2, L BGAppRefreshTask) `then` runs once Tor has parked (or `parkWaitMost` on), so iOS hears the task is over
    /// only after the park, never before it.
    static var endRun: ((_ then: @escaping () -> Void) -> Void)?

    /// The relays the Ecash ID's inbox listens on, one picked at random for the look.
    static var peekRelay: () -> URL? = { NostrInbox.listenRelays.randomElement().flatMap(URL.init(string:)) }

    /// One run. `done(found)` on the main queue, always, by `deadline` after it began.
    static func wake(_ why: String, done: @escaping (Bool) -> Void) {
        dispatchPrecondition(condition: .onQueue(.main))
        // never when off: nothing is asked, nothing is shown
        guard enabled else { print("[foxy] something new: woke (\(why)) and it is off; nothing done"); done(false); return }
        guard !running else { done(false); return }
        running = true
        quietPage = true
        let began = Date()
        func elapsed() -> TimeInterval { Date().timeIntervalSince(began) }
        func wait() -> TimeInterval { SomethingNewRules.stepWait(elapsed: elapsed()) }
        print("[foxy] something new: woke (\(why))")
        scheduleRefresh()

        // whatever happens below, iOS hears the run is over by the deadline (review L1)
        var over = false
        let putAwaysAtStart = putAways
        func finish(_ shown: Bool) {
            guard !over else { return }
            over = true
            endRun = nil
            running = false
            quietPage = false
            // the page hears the route as it is now: parked in the background, up if Foxy came to the front meanwhile
            WebHostController.current?.newPage?.bridge.routeToPageAfterRun()
            done(shown)
        }
        /* (Build 34 audit H9) Ended early (its deadline, or iOS's time running out): Tor off the network and the door shut on
         * the way out, as `putAway` would have, since the run opened both; but (review R2) never under money in flight nor
         * under a newer putting-away, which parks Tor itself when its work is over. */
        var ending = false
        var parking = false
        var parkWaiters: [() -> Void] = []
        var endThens: [() -> Void] = []
        func endNow(_ why: String, then: (() -> Void)? = nil) {
            guard !over else { then?(); return }
            if let then { endThens.append(then) }
            // already ending (waiting for the park): told when it is over
            guard !ending else { return }
            ending = true
            print("[foxy] something new: \(why); ended")
            let bridge = WebHostController.current?.newPage?.bridge
            /* (outside audit #2, L BGAppRefreshTask) the run, and with it iOS's task, ends once Tor has parked: before, the task
             * was completed first and iOS could suspend Foxy with Tor still on the network. At most `parkWaitMost`, so the
             * end still falls inside iOS's time. */
            let end = {
                finish(false)
                let thens = endThens
                endThens = []
                thens.forEach { $0() }
            }
            if parking {
                /* A normal-end `putAway` is already parking Tor: wait for it rather than calling `TorService.backgrounded`
                 * a second time (which answers at once because `parked` is already true). */
                parkWaiters.append(end)
                DispatchQueue.main.asyncAfter(deadline: .now() + SomethingNewRules.parkWaitMost) { end() }
                DispatchQueue.main.asyncAfter(deadline: .now() + SomethingNewRules.parkWait(elapsed: elapsed())) { end() }
                return
            }
            if SomethingNewRules.deadlinePark(background: UIApplication.shared.applicationState == .background,
                                              moneyOut: !(bridge?.moneyInFlight.isEmpty ?? true),
                                              putAwayWorking: putAwayWorking, newerPutAway: putAways != putAwaysAtStart) {
                Route.shutDoor()
                #if canImport(Tor)
                parking = true
                TorService.backgrounded {
                    DispatchQueue.main.async {
                        parking = false
                        let waiters = parkWaiters
                        parkWaiters = []
                        waiters.forEach { $0() }
                        end()
                    }
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + SomethingNewRules.parkWaitMost) { end() }
                /* (outside audit #2 OPEN-H9 d; the merge of r2-money and r2-wake) and never past the run's own deadline: iOS
                 * hears the run is over once Tor is off the network, `parkWaitMost` on, or at the deadline, whichever is first
                 * (`parkWait`) */
                DispatchQueue.main.asyncAfter(deadline: .now() + SomethingNewRules.parkWait(elapsed: elapsed())) { end() }
                return
                #endif
            }
            end()
        }
        endRun = { then in endNow("iOS's background time ran out", then: then) }
        DispatchQueue.main.asyncAfter(deadline: .now() + SomethingNewRules.deadline - 0.25) {
            endNow("the run reached its deadline")
        }

        // (Build 34 audit H9) never under Foxy's own putting-away while it still works: waited for, then done nothing
        func afterPutAway(_ go: @escaping () -> Void) {
            switch SomethingNewRules.start(putAwayWorking: putAwayWorking, waited: elapsed()) {
            case .go: go()
            case .wait: DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { if !over { afterPutAway(go) } }
            case .skip:
                print("[foxy] something new: Foxy was still being put away with too little time left; nothing looked at this time")
                finish(false)
            }
        }

        var torMs = 0
        afterPutAway { bringUpTor(within: min(SomethingNewRules.torWait, wait())) { up in
            torMs = Int(elapsed() * 1000)
            BetaReports.note("tor.return", ms: torMs, outcome: up ? "ok" : "cut")
            guard up, !over else { end(found: [], checks: 0, plan: .peek, cut: true); return }
            Route.openDoor()
            settle()
            let host = WebHostController.current?.newPage
            pageReady(host?.webView) { ready in
                let plan = SomethingNewRules.plan(storeOpen: ready || UIApplication.shared.isProtectedDataAvailable, page: ready)
                print("[foxy] something new: Tor in \(torMs) ms; " + (plan == .look ? "looking" : "the Ecash ID's inbox only (no page)"))
                var found: [String] = []
                var checks = 0
                var cut = false
                var collected = 0, quotes = 0, wraps = 0
                let group = DispatchGroup()
                // the page: its background look
                /* (outside audit #3 IOS-M2) not once Foxy came to the front meanwhile (`cameToFrontDuringRun`): the page was told
                 * the route, and a look begun now would make it deaf to the route again for the run's time */
                if SomethingNewRules.pageLooks(plan: plan, quiet: quietPage, background: UIApplication.shared.applicationState == .background, wait: wait()),
                   let web = host?.webView {
                    group.enter()
                    let ms = Int(wait() * 1000)
                    let pageBegan = Date()
                    runPage(web, ms: ms) { keys, asked, pageCut, more in
                        found += keys; checks += asked; cut = cut || pageCut
                        collected += more.collected; quotes += more.quotes
                        print("[foxy] something new: the page took \(Int(Date().timeIntervalSince(pageBegan) * 1000)) ms, \(asked) check(s), \(keys.count) finding(s)"
                              + (more.collected > 0 ? ", \(more.collected) invoice(s) collected" : ""))
                        group.leave()
                    }
                }
                // the Ecash ID's inbox, looked at with no seed: the inbox's own REQs of the day, resent
                let today = Int(Date().timeIntervalSince1970) / 86_400
                let asks = lookAsks(day: today)
                if !asks.isEmpty, let read = wrapsRead, let relay = peekRelay(), wait() >= 1 {
                    group.enter()
                    let peek = NewPeek()
                    let peekBegan = Date()
                    let marks = activeMarks(day: today)
                    peek.run(asks, relay: relay, read: read, marks: marks, within: wait()) { fresh, ended in
                        withExtendedLifetime(peek) {}
                        found += fresh.map { "w:" + $0 }; checks += 1; cut = cut || !ended
                        // kept sealed for the open, where the inbox opens them first (prefetch)
                        wraps += keepHeld(peek.held)
                        print("[foxy] something new: the Ecash ID's inbox looked at in \(Int(Date().timeIntervalSince(peekBegan) * 1000)) ms, \(fresh.count) new")
                        group.leave()
                    }
                }
                group.notify(queue: .main) {
                    end(found: found, checks: checks, plan: plan, cut: cut, collected: collected, wraps: wraps, quotes: quotes)
                }
            }
        } }

        func end(found: [String], checks: Int, plan: SomethingNewRules.Plan, cut: Bool, collected: Int = 0, wraps: Int = 0, quotes: Int = 0) {
            guard !over, !ending else { return }
            let shown = tell(found)
            let close = {
                let ms = Int(elapsed() * 1000)
                let s = SomethingNewRules.betaStep(ms: ms, found: !found.isEmpty, cut: cut, checks: checks, plan: plan,
                                                   collected: collected, wraps: wraps, quotes: quotes)
                BetaReports.note("notify.check", ms: s.ms, outcome: s.outcome, code: s.code, counts: s.counts)
                print("[foxy] something new: done in \(ms) ms; \(found.count) finding(s), " + (shown ? "told" : "nothing new to tell") + (cut ? "; cut short" : ""))
                putAway { finish(shown) }
            }
            // (Build 34 audit H7) never within two minutes of the look's reply lookup (OnionSpacing), and noted as it goes
            if SomethingNewRules.wakeSendsBeta(isBeta: BetaReports.keepsReports, timeLeft: wait(),
                                               wants: BetaReports.keepsReports && BetaReports.shared.wantsBackgroundSend(),
                                               spacingWait: OnionSpacing.shared.betaWait()) {
                // (noted by the spacing as it leaves: BetaReports.attempt, audit review R1)
                BetaReports.shared.flushInBackground(timeout: max(2, wait() - 1)) { _ in
                    DispatchQueue.main.async { close() }
                }
            } else {
                close()
            }
        }

        /* Tor leaves the network again and the door shuts, as when Foxy is put away; not when Foxy came to the front
         * meanwhile. Nothing of the run moves money; a money request of the app's own still out from before it was put
         * away is waited for, but only until the work's time is up, so the park still fits before the deadline. */
        func putAway(_ then: @escaping () -> Void) {
            let bridge = WebHostController.current?.newPage?.bridge
            func step() {
                guard !over, !ending else { return }
                if parking { parkWaiters.append(then); return }
                if UIApplication.shared.applicationState != .background { then(); return }
                if let bridge, !bridge.moneyInFlight.isEmpty, elapsed() < SomethingNewRules.workEnds {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { step() }
                    return
                }
                /* (Build 34 audit review R2b) the same rule as an early end: never parked under money still in flight past
                 * the work's time, nor under a newer putting-away, which parks Tor itself when its work is over */
                guard SomethingNewRules.deadlinePark(background: true, moneyOut: !(bridge?.moneyInFlight.isEmpty ?? true),
                                                     putAwayWorking: putAwayWorking, newerPutAway: putAways != putAwaysAtStart) else {
                    print("[foxy] something new: Tor left as it is (money in flight, or Foxy put away again meanwhile)")
                    then()
                    return
                }
                Route.shutDoor()
                #if canImport(Tor)
                parking = true
                TorService.backgrounded {
                    DispatchQueue.main.async {
                        parking = false
                        let waiters = parkWaiters
                        parkWaiters = []
                        waiters.forEach { $0() }
                        then()
                    }
                }
                #else
                then()
                #endif
            }
            step()
        }
    }

    /// (outside audit #2 OPEN-H9 b) Foxy came to the front while a run is under way (FoxyBridge `torResumed`): the page is
    /// told the route now, and takes it in (`_newLookEnd`), so the person does not wait out the run's time before Foxy
    /// connects, sweeps or pays. The run's own work finishes as before; its end tells the page the route once more.
    static func cameToFrontDuringRun(_ bridge: FoxyBridge) {
        guard running, quietPage else { return }
        quietPage = false
        bridge.evaluate("window.FoxyWallet && window.FoxyWallet._newLookEnd && window.FoxyWallet._newLookEnd()")
        bridge.routeToPageAfterRun()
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
                guard !TorService.isRunning, !TorService.isParked, WebHostController.current == nil else { return }
                /* (outside audit #2 OPEN-H9 c) as the page starts it (FoxyBridge `startTor`): after Orbot's first answer, so
                 * with Orbot on Tor goes past Orbot's tunnel and not into it (Tor over Tor is refused) */
                OrbotLink.start {
                    if !TorService.isRunning, !TorService.isParked, WebHostController.current == nil { TorService.start() }
                }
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

    /// The page's look: its findings, how many questions it asked, and whether it was cut short (by its own time, or not
    /// answering within it: then what it found is not known here, and the run says cut).
    static func runPage(_ web: WKWebView, ms: Int,
                        _ done: @escaping (_ found: [String], _ checks: Int, _ cut: Bool, _ more: (collected: Int, quotes: Int)) -> Void) {
        var answered = false
        let once = { (f: [String], c: Int, cut: Bool, more: (collected: Int, quotes: Int)) in
            if !answered { answered = true; done(f, c, cut, more) }
        }
        let js = "return JSON.stringify(await window.FoxyWallet.newBackground({ ms: ms }));"
        web.callAsyncJavaScript(js, arguments: ["ms": ms], in: nil, in: .page) { result in
            DispatchQueue.main.async {
                guard case .success(let v) = result, let text = v as? String,
                      let obj = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else {
                    once([], 0, true, (0, 0)); return
                }
                let found = (obj["found"] as? [String] ?? []).filter { $0.count <= 200 }
                let collected = max(0, min(64, obj["collected"] as? Int ?? 0)), quotes = max(0, min(64, obj["quotes"] as? Int ?? 0))
                once(Array(found.prefix(64)), obj["checks"] as? Int ?? 0, obj["cut"] as? Bool ?? false, (collected, quotes))
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(ms + 500)) { once([], 0, true, (0, 0)) }
    }
}
