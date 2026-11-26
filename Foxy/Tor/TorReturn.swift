import Foundation

/// The rules that decide how fast a set-up (TorService.setUp) gets Foxy back
/// onto Tor, as plain functions: what Tor says about its circuits and its relay
/// connections, whether a return leaves a set-up alone, and what direct's
/// patience running out does to a circuit that is being built.
///
/// No Tor here, so tools/nativetests can build it on a Mac (FoxyTorReturn) and
/// TorReturnTests can hold the rules without a phone.
enum TorReturn {

    // MARK: What Tor says about circuits and relay connections

    /// One CIRC or ORCONN event from the control link, as the set-up reads it.
    ///
    /// Never a relay's name, fingerprint or address: the diary says how a
    /// circuit went, not which relays carried it. A guard named in a log that
    /// gets pasted is a way to tell this phone from another.
    struct Event: Equatable {
        enum Kind: Equatable { case circuit, relayLink }
        let kind: Kind
        /// The circuit's id; for a relay connection, Tor's ID= for it (empty when Tor gave none).
        let id: String
        /// LAUNCHED, EXTENDED, BUILT, FAILED, CLOSED; for a relay connection NEW, LAUNCHED, CONNECTED, FAILED, CLOSED.
        let status: String
        /// How many relays the circuit has reached (0 when the event names no path).
        let hops: Int
        /// GENERAL, HS_SERVICE_INTRO, …; empty for a relay connection.
        let purpose: String
        /// Tor's REASON=, when it gave one.
        let reason: String
    }

    /// The line Tor.framework hands over, without its "650 ": "CIRC 12 BUILT $A~a,$B~b,$C~c BUILD_FLAGS=… PURPOSE=GENERAL …"
    /// or "ORCONN $A~a CONNECTED ID=7". Anything else is nil.
    static func parse(_ line: String) -> Event? {
        let words = line.split(separator: " ", omittingEmptySubsequences: true).map(String.init)
        guard words.count >= 3 else { return nil }
        func value(_ key: String) -> String {
            for w in words.dropFirst(2) where w.hasPrefix(key + "=") {
                return String(w.dropFirst(key.count + 1)).replacingOccurrences(of: "\"", with: "")
            }
            return ""
        }
        switch words[0] {
        case "CIRC":
            var hops = 0
            if words.count >= 4, !words[3].contains("=") {
                hops = words[3].split(separator: ",").count
            }
            return Event(kind: .circuit, id: words[1], status: words[2], hops: hops,
                         purpose: value("PURPOSE"), reason: value("REASON"))
        case "ORCONN":
            return Event(kind: .relayLink, id: value("ID"), status: words[2], hops: 0,
                         purpose: "", reason: value("REASON"))
        default:
            return nil
        }
    }

    /// The event in the diary's words.
    ///
    /// In calm words: circuits that are not built and relay connections that
    /// do not open are Tor's routine, and the field log reads "failed",
    /// "refused" and "error" as trouble (FieldLog.troubles), which would put
    /// every one of them on the ERRORS screen. Nor what a circuit is for: the
    /// diary is kept across a relaunch and says nothing about a payment, and
    /// an onion circuit's purpose would say that one was being made or taken.
    static func words(_ e: Event) -> String {
        let why = e.reason.isEmpty ? "" : " (\(reasonWords(e.reason)))"
        switch e.kind {
        case .circuit:
            let reach = e.hops > 0 ? ", \(e.hops) relay\(e.hops == 1 ? "" : "s")" : ""
            let status = e.status == "FAILED" ? "not built" : e.status.lowercased()
            return "circuit \(e.id) \(status)\(reach)\(why)"
        case .relayLink:
            let status = e.status == "FAILED" ? "not opened" : e.status.lowercased()
            return "relay connection\(e.id.isEmpty ? "" : " " + e.id) \(status)\(why)"
        }
    }

    /// Tor's REASON= for the diary: its own word in lower case, except the
    /// three that hold a word the field log takes for trouble.
    static func reasonWords(_ reason: String) -> String {
        switch reason.uppercased() {
        case "CONNECTFAILED": return "connect did not go through"
        case "CONNECTREFUSED": return "connect turned away"
        case "IOERROR": return "input/output"
        default: return reason.lowercased()
        }
    }

    /// Does this event say the set-up is getting somewhere? A relay connection
    /// that opened, or a circuit that reached another relay. A failure is not
    /// progress: a Tor failing its circuits over and over is stuck, and must
    /// still be shown as stuck.
    static func isProgress(_ e: Event) -> Bool {
        switch e.kind {
        case .circuit: return e.status == "EXTENDED" || e.status == "BUILT"
        case .relayLink: return e.status == "CONNECTED"
        }
    }

    /// A circuit the set-up asked for (EXTENDCIRCUIT 0) failed before it was
    /// built: another is asked for at once, rather than on the next five-second
    /// round. Only while no circuit is up.
    static func askAgain(after e: Event, asked: Set<String>, circuitUp: Bool) -> Bool {
        e.kind == .circuit && e.status == "FAILED" && asked.contains(e.id) && !circuitUp
    }

    /// The relay connections open now, by Tor's id, after this event.
    static func openLinks(_ open: Set<String>, after e: Event) -> Set<String> {
        guard e.kind == .relayLink, !e.id.isEmpty else { return open }
        var next = open
        switch e.status {
        case "CONNECTED": next.insert(e.id)
        case "FAILED", "CLOSED": next.remove(e.id)
        default: break
        }
        return next
    }

    // MARK: A return to the foreground

    /// A Tor that is up, and was brought back on the network less than this
    /// long ago, is left as it is by a return.
    static let upLeftAlone: TimeInterval = 30

    /// Does Foxy coming back find the route up, with nothing to set up?
    ///
    /// Up and not parked, and brought back on the network less than half a
    /// minute ago: counted from when Foxy was put away, or from when Tor was
    /// last brought back on the network, whichever is later. Tor is kept on
    /// the network after Foxy is put away while a payment or the change top-up
    /// is with the mint, and it can be brought back while Foxy is still away;
    /// a set-up on the return then switches its network off in the middle of
    /// that, cuts the request that is out and leaves its sats held. After half
    /// a minute away from both, the connection may be one a suspension broke,
    /// and it is set up again as before.
    ///
    /// Never when Tor's SOCKS listener does not answer (`listenerUp` false): iOS
    /// reclaims every socket of a suspended app, the listeners included, and a
    /// Tor whose flags still say ready behind a dead listener refuses every
    /// request in milliseconds until it is set up again. The listener was
    /// found dead three times on the way back from a suspension, each time
    /// with "nothing to set up" said a moment before, and each time the
    /// person killed Foxy to get connected. Not probed (`nil`) is not dead.
    static func returnFindsRouteUp(ready: Bool, wasParked: Bool, away: TimeInterval,
                                   sinceBroughtBack: TimeInterval?, listenerUp: Bool? = nil) -> Bool {
        guard ready, !wasParked, listenerUp != false else { return false }
        return min(away, sinceBroughtBack ?? away) < upLeftAlone
    }

    /// How long Foxy was in the background, in whole seconds, as the page is told it (`_resumed`) and the lock is raised by
    /// (LOCK-C1).
    ///
    /// Counted on a clock that runs while the phone sleeps and that setting the date cannot move (`monoLeft`/`monoNow`,
    /// nanoseconds of CLOCK_MONOTONIC_RAW, which on Darwin counts sleep; `systemUptime` does not, so a phone put down for
    /// an hour would come back a few seconds away). It was the wall clock once, held at 0 when it went backwards: somebody
    /// holding the unlocked phone set the date back while Foxy was in the background and came back to an open wallet, the
    /// lock never raised. The wall clock (`wallLeft`/`wallNow`, seconds) is the backstop only: one that went backwards is
    /// a long trip, whatever the other says. A trip shorter than a second reads 0 here; what the page is told of it is
    /// `pageAway`, which makes any real trip at least one.
    static func secondsAway(monoLeft: UInt64, monoNow: UInt64, wallLeft: TimeInterval, wallNow: TimeInterval) -> Int {
        let mono = monoNow >= monoLeft ? Int((monoNow - monoLeft) / 1_000_000_000) : Int(upLeftAlone)
        if wallNow < wallLeft { return max(mono, Int(upLeftAlone)) }
        return mono
    }

    /// What the page is told of a return (`_resumed`), which raises the lock for one second or more (LOCK-C1).
    ///
    /// Any real trip to the background is at least one: there was a grace under a second once, and through the app
    /// switcher and back inside it the wallet came back open. It was never needed for what it was said to be for. Face ID,
    /// Control Center, the card's sheet, a share sheet, the camera's and the paste's prompts and the document picker take
    /// the focus without the background (`wentAway` false), and are told 0, which the page lets by as before.
    static func pageAway(wentAway: Bool, away: Int) -> Int {
        wentAway ? max(1, away) : 0
    }

    /// The time away a return reckons with.
    ///
    /// A Foxy that was put away knows how long ago (`leftKnown`). One that iOS
    /// launched in the background, for a Bluetooth accessory, and that was
    /// never in front has no such time: it was suspended for anything from
    /// seconds to hours, and its first coming to the front read as away for
    /// no time at all, which left a Tor broken by the suspension alone. With no
    /// time known, the return reckons with at least `upLeftAlone`: a set-up
    /// unless Tor was brought back on the network since, or is mid set-up.
    static func awayReckoned(away: TimeInterval, leftKnown: Bool) -> TimeInterval {
        leftKnown ? away : max(away, upLeftAlone)
    }

    /// A Foxy launched in the background and in front for the first time takes this
    /// long after launch, at least, to count as one whose time away is unknown.
    static let launchedAwayAfter: TimeInterval = 10

    /// Is the time away known, as the app comes to the front or back into focus?
    ///
    /// Known when Foxy was put away (`wentAway`: there is a time), and known
    /// (as none) when it has been in front before in this run: the card sheet,
    /// Face ID, Control Center and a screenshot all take the focus and hand it
    /// back without Foxy leaving, and every one of them reads as a return.
    /// Reckoning those as half a minute away set Tor up in the middle of a
    /// swap's melt, three seconds after the card sheet closed, and the melt
    /// was cut off with its outcome unknown. Unknown only on the first time in
    /// front of a run that began long enough ago to have been a launch in the
    /// background for the Bluetooth accessory, suspended since.
    static func leftKnown(wentAway: Bool, firstFront: Bool, sinceLaunch: TimeInterval) -> Bool {
        if wentAway { return true }
        if !firstFront { return true }
        return sinceLaunch < launchedAwayAfter
    }

    /// A set-up younger than this, that is still moving, is not started over by a return.
    static let youngSetUp: TimeInterval = 15
    /// "Still moving": something from Tor (a step, bytes from a relay, a relay
    /// connection, a circuit reaching a relay) within this long.
    static let movingWithin: TimeInterval = 3

    /// Does Foxy coming back leave the set-up that is running alone?
    ///
    /// Never after Tor was parked (it went off the network as Foxy left: the
    /// return is what sets it up), and never after a failure. Otherwise yes,
    /// in two cases:
    ///
    ///   the app's focus was taken and given back without Foxy leaving (Face ID,
    ///   Control Center, a permission alert): `away` under a second, as before;
    ///
    ///   a set-up begun moments ago that is still moving. Foxy put away and
    ///   brought back within seconds, while the connection was still being
    ///   made, started it over, and the new one switched Tor's network off in
    ///   the middle of a handshake with its guard. That cost the handshake, and
    ///   a guard connection cut before it opens counts against the guard.
    ///   A set-up that is not moving, or is old, is set up again as before:
    ///   that is still what cures one left broken by a suspension.
    static func returnLeavesSetUpAlone(wasParked: Bool, away: TimeInterval, failed: Bool, stuck: Bool,
                                       setUpRunning: Bool, setUpAge: TimeInterval?, quiet: TimeInterval) -> Bool {
        guard !wasParked, !failed, setUpRunning else { return false }
        if away < 1 { return true }
        guard !stuck, let age = setUpAge else { return false }
        return age < youngSetUp && quiet < movingWithin
    }

    /// How long the first command of a set-up may go unanswered before its
    /// control link is taken for dead and connected again.
    ///
    /// Tor answers a SETCONF on 127.0.0.1 in milliseconds once its loop runs.
    /// On a return from the background the loop has been running all along,
    /// and the one way the answer does not come is a link iOS took away while
    /// Foxy was suspended: then every second waited is a second of the return,
    /// and connecting again costs a fraction of one. Elsewhere (RETRY, a
    /// network back, a restart of direct) Tor may be busy loading, and the
    /// three seconds stay.
    ///
    /// `relinked`: how many times this set-up has connected its link again
    /// already. A link connected again is new, not one iOS took away, and is
    /// given the three seconds: a slow but live link was torn down again and
    /// again at one second each, on every return.
    static func linkAnswerWait(onReturn: Bool, relinked: Int = 0) -> TimeInterval { onReturn && relinked == 0 ? 1 : 3 }

    /// Is the control link taken for dead on a return before anything is sent
    /// on it, with no second waited (`linkAnswerWait`)?
    ///
    /// The return asks over loopback whether Tor's SOCKS listener and its
    /// control listener still answer a connect (TorService.resumed): the
    /// kernel says at once. One that refuses is the mark iOS leaves when it
    /// has reclaimed a suspended app's sockets, and it reclaims them all: the
    /// control link, a socket like the others, went with it. The set-up used
    /// to send its first command on that link and wait a second for an answer
    /// that could not come before connecting it again. Now it connects again
    /// at once. Not asked (`nil`) is not dead: the link is tried as before.
    /// Only the first link of a set-up on a return: one connected since is new.
    static func linkDeadOnReturn(onReturn: Bool, relinked: Int, socksListener: Bool?, controlListener: Bool?) -> Bool {
        onReturn && relinked == 0 && (socksListener == false || controlListener == false)
    }

    /// A set-up connects a silent control link again at most this many times;
    /// after that it waits on the link it has (the set-up's clock still runs),
    /// rather than switching Tor's network off again on each new link.
    static let deadLinkReconnects = 2

    /// Whether a silent link is connected again, `relinked` times done already.
    static func reconnectsDeadLink(relinked: Int) -> Bool { relinked < deadLinkReconnects }

    // MARK: Direct's patience, out with no circuit

    enum OnDeadline: Equatable {
        /// set up again from the network off: a fresh guard connection, as before
        case restart
        /// keep the relay connection that is open, ask for another circuit, give it longer
        case anotherCircuit
    }

    /// Direct has had its patience (five seconds) and has no circuit.
    ///
    /// Restarting it switches the network off and on: right when no relay
    /// answers (the guard that will not answer, which is what the restart is
    /// for), and wasteful when Tor holds an open connection to its guard and a
    /// circuit is on its way through a slow relay, since the restart throws the
    /// open connection away with it and the next circuit starts with a new
    /// handshake. So with a relay connection open, another circuit is asked for
    /// over it and the clock given two more rounds; with none, or after those,
    /// the restart as before.
    static func onDirectDeadline(relayLinksOpen: Int, extensions: Int) -> OnDeadline {
        relayLinksOpen > 0 && extensions < 2 ? .anotherCircuit : .restart
    }

    // MARK: A circuit that is up and carries nothing

    /// How many askings in a row, each on a fresh circuit and each left
    /// unanswered, since a return from the background say Tor is not carrying
    /// traffic, whatever its circuit-established says.
    ///
    /// A phone back after 44 s away had Tor's circuit up and a new SOCKS port,
    /// and every request to the mint went unanswered for about 100 s, through
    /// ten askings on other circuits, until Tor rebuilt on its own. Another
    /// fresh circuit is no help then: it is built through the same guards.
    static let rebuildAfterSilent = 3

    /// After one request for new circuits, another waits at least this long,
    /// across returns too.
    static let rebuildCoolDown: TimeInterval = 60

    /// The page's askings that went unanswered after a return, and the one
    /// request for new circuits they may lead to (SIGNAL NEWNYM: Tor marks
    /// every circuit it has as not for new requests and builds new ones). Never
    /// a restart, never Tor's network off and on: that is `Restart`'s, the
    /// second stage, when these were not enough.
    ///
    /// The count is the page's: consecutive askings on another circuit since
    /// Foxy came back, back to none whenever any mint answers. Tor is asked at
    /// most once per return, and not within `rebuildCoolDown` of the last time.
    /// `signal` sends the command on the control link Tor already has, and
    /// answers false at once when there is none (nothing is used up then);
    /// its `done` says whether Tor took it. Main queue, as TorService.
    final class Rebuild {
        enum Answer: String {
            /// Tor was asked for new circuits.
            case sent = "rebuilding"
            /// Fewer than `rebuildAfterSilent` in a row.
            case tooFew = "counted"
            /// No return from the background since launch, or the one asking already went on this return.
            case notAfterReturn = "not after a return"
            case doneThisReturn = "already asked on this return"
            case coolingDown = "asked a moment ago"
            /// Tor is not up, or has no control link to ask on.
            case noLink = "no control link"
        }

        private let signal: (_ done: @escaping (_ took: Bool) -> Void) -> Bool
        private var armed = false
        private var askedThisReturn = false
        private(set) var lastAsked: Date?
        /// Says what Tor answered, for the log.
        var told: ((_ took: Bool) -> Void)?

        init(signal: @escaping (_ done: @escaping (_ took: Bool) -> Void) -> Bool) {
            self.signal = signal
        }

        /// Foxy came back from the background with Tor parked: a return to count from.
        func returned() {
            armed = true
            askedThisReturn = false
        }

        /// The page counted `silent` askings in a row that went unanswered since the return.
        func silent(_ silent: Int, now: Date = Date()) -> Answer {
            guard armed else { return .notAfterReturn }
            guard !askedThisReturn else { return .doneThisReturn }
            guard silent >= TorReturn.rebuildAfterSilent else { return .tooFew }
            if let last = lastAsked, now.timeIntervalSince(last) < TorReturn.rebuildCoolDown { return .coolingDown }
            let told = self.told
            guard signal({ took in told?(took) }) else { return .noLink }
            askedThisReturn = true
            lastAsked = now
            return .sent
        }
    }

    // MARK: When new circuits were not enough

    /// After the request for new circuits, how many more askings unanswered
    /// lead to Tor's network off and on.
    ///
    /// New circuits are built through the guards Tor already holds, and SIGNAL
    /// NEWNYM leaves those connections as they are. A phone whose guards were
    /// going down, up and down again after a return was helped by nothing short
    /// of closing every connection Tor had and opening them again.
    static let restartAfterSilent = 3

    /// Those askings all fall within this many seconds.
    static let restartWithin: TimeInterval = 20

    /// No network off and on within this long of the last, of any cause.
    static let restartCoolDown: TimeInterval = 300

    /// The second stage, after `Rebuild`: Tor's network off and on (TorService's
    /// `nudge`), which closes every connection Tor has, guards included, and
    /// connects again.
    ///
    /// Only after the request for new circuits on this return (`rebuilt`), only
    /// when `restartAfterSilent` more askings have gone unanswered within
    /// `restartWithin`, only while no host at all has answered since the return
    /// (`answered`: a mint, the price source, an explorer, anything through the
    /// route), at most once per return, never within `restartCoolDown` of the
    /// last time Tor's network was switched off and on, and never while a
    /// request that moves money is out (`moneyOut`): it waits for that, and the
    /// next asking unanswered may do it. `nudge` switches the network and
    /// answers false at once when there is no control link (nothing is used up
    /// then). Main queue, as TorService.
    final class Restart {
        enum Answer: String {
            /// Tor's network was switched off and on.
            case sent = "restarting"
            /// Fewer than `restartAfterSilent` since the new circuits, or not within `restartWithin`.
            case tooFew = "counted after new circuits"
            /// No request for new circuits yet on this return.
            case notAfterRebuild = "no new circuits asked for on this return"
            /// Some host answered since the return: Tor carries, and the silence is that host's.
            case answered = "a host answered since the return"
            case doneThisReturn = "already restarted on this return"
            case coolingDown = "Tor's connections started again a moment ago"
            /// A swap or a restore is out: it is not cut.
            case moneyOut = "money in flight"
            case noLink = "no control link"
        }

        private let nudge: () -> Bool
        private var rebuiltAt: Date?
        private var heard = false
        private var doneThisReturn = false
        private var times: [Date] = []

        init(nudge: @escaping () -> Bool) {
            self.nudge = nudge
        }

        /// Foxy came back from the background with Tor parked: everything starts over.
        func returned() {
            rebuiltAt = nil
            heard = false
            doneThisReturn = false
            times = []
        }

        /// Tor was asked for new circuits on this return (`Rebuild` answered `.sent`).
        func rebuilt(now: Date = Date()) {
            rebuiltAt = now
            times = []
        }

        /// A host answered through the route, whatever it said: Tor carries.
        func answered() {
            heard = true
            times = []
        }

        /// Whether any host has answered since the return.
        var hostAnswered: Bool { heard }

        /// One more asking unanswered, told by the page after the new circuits.
        /// `lastNudge`: when Tor's network was last switched off and on, for any reason.
        func silent(now: Date = Date(), lastNudge: Date?, moneyOut: Bool) -> Answer {
            guard let since = rebuiltAt, now >= since else { return .notAfterRebuild }
            guard !doneThisReturn else { return .doneThisReturn }
            guard !heard else { return .answered }
            times.append(now)
            times = times.filter { now.timeIntervalSince($0) <= TorReturn.restartWithin }
            guard times.count >= TorReturn.restartAfterSilent else { return .tooFew }
            if let last = lastNudge, now.timeIntervalSince(last) < TorReturn.restartCoolDown { return .coolingDown }
            guard !moneyOut else { return .moneyOut }
            guard nudge() else { return .noLink }
            doneThisReturn = true
            times = []
            return .sent
        }
    }

    // MARK: An onion asked for while Tor's link comes back

    /// How long an .onion request waits for Tor that is on its way back.
    static let onionWaitsForTor: TimeInterval = 10

    /// A request to an .onion refused only because Tor was not up at that
    /// moment is checked once more when Tor is back, rather than failed.
    ///
    /// iOS reclaimed Tor's control listener in the background; a new control
    /// socket was open 4 s later, and the card clock's fetch from an onion in
    /// between failed at once with "An .onion address needs Tor". `problem` is
    /// the check (Route.urlProblem), `needsTor` its words for that one refusal,
    /// `torComing` whether Tor is on its way up (not stopped, failed or
    /// parked), and `wait` calls back when it is up or has had
    /// `onionWaitsForTor`. Anything else is answered at once, as before.
    static func onionWhenTorIsBack(problem: @escaping () -> String?, needsTor: String, torComing: () -> Bool,
                                   wait: (_ then: @escaping () -> Void) -> Void,
                                   done: @escaping (_ problem: String?) -> Void) {
        let first = problem()
        guard first == needsTor, torComing() else { done(first); return }
        wait { done(problem()) }
    }

    // MARK: Put away while the directory seed is laid down

    /// The launch's first moments, while the directory seed is unpacked off the main thread and Tor has no thread yet
    /// (TorService.launch, PERF-APP-01): Foxy put away then is noted, and Tor starts off the network if it is still away
    /// when the seed is down (review L1, the B3-H10 class: Tor's network on with Foxy away). A return before the seed is
    /// down clears it.
    struct SeedLaunch: Equatable {
        /// The seed is being laid down; Tor has not started.
        private(set) var seeding = false
        /// Foxy was put away while it was, and has not come back.
        private(set) var awayWhileSeeding = false

        /// The launch began laying the seed down.
        mutating func began() { seeding = true; awayWhileSeeding = false }

        /// Foxy put away. True when this is the seeding window, so the caller parks Tor (no thread yet to park).
        mutating func putAway() -> Bool {
            guard seeding else { return false }
            awayWhileSeeding = true
            return true
        }

        /// Foxy back. True when it came back within the seeding window, so the caller unparks Tor.
        mutating func cameBack() -> Bool {
            guard seeding, awayWhileSeeding else { return false }
            awayWhileSeeding = false
            return true
        }

        /// The seed is down: whether Tor must start off the network (Foxy still away).
        mutating func finished() -> Bool {
            let away = seeding && awayWhileSeeding
            seeding = false
            awayWhileSeeding = false
            return away
        }
    }
}
