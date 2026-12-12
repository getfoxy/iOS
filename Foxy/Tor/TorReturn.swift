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

    /// (Build 34 review of reply-fast, M2) The ids of the circuits Tor lists (GETINFO circuit-status, any lines of its
    /// answer, lines joined or not) as made for `login` (SOCKS_USERNAME="<login>"), so a screen's watch can close its own
    /// circuits and none other. Only a plain login (letters, digits, '-', '_'); anything else finds nothing.
    static func circuitIDs(login: String, status: [String]) -> [String] {
        guard !login.isEmpty, login.utf8.count <= 255,
              login.unicodeScalars.allSatisfy({ CharacterSet.alphanumerics.contains($0) && $0.isASCII || $0 == "-" || $0 == "_" }) else { return [] }
        let want = "SOCKS_USERNAME=\"" + login + "\""
        var out: [String] = []
        for block in status {
            for raw in block.split(whereSeparator: { $0.isNewline }) {
                // (review N1) Tor's one-line answer, one circuit: "circuit-status=7 BUILT …" (as OnionLedger.detachedIDs reads its own)
                var line = Substring(raw)
                if let eq = line.range(of: "circuit-status=") { line = line[eq.upperBound...] }
                let words = line.split(separator: " ", omittingEmptySubsequences: true)
                guard words.count >= 2, words[0].allSatisfy({ $0.isASCII && $0.isNumber }),
                      words.dropFirst(2).contains(where: { $0 == want }) else { continue }
                out.append(String(words[0]))
            }
        }
        return out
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

    // MARK: An onion delivery's own events

    /// The address of one of this phone's own onion services whose descriptor reached a directory: Tor's
    /// "HS_DESC UPLOADED <address> …", lower case. Nil for any other line.
    static func onionUploaded(_ line: String) -> String? {
        let w = line.split(separator: " ").map(String.init)
        guard w.count >= 3, w[0] == "HS_DESC", w[1] == "UPLOADED", !w[2].isEmpty else { return nil }
        return w[2].lowercased()
    }

    /// A payer's descriptor event (HS_DESC REQUESTED, RECEIVED, FAILED) in a few calm words, with the milliseconds since
    /// the delivery began reaching their phone: never the address, the directory or the relays (FieldLog.troubles reads
    /// "failed" as trouble, and a directory without a descriptor is Tor's routine). Nil for anything else.
    static func onionDescriptorWords(_ line: String, ms: Int) -> String? {
        let w = line.split(separator: " ").map(String.init)
        guard w.count >= 3, w[0] == "HS_DESC" else { return nil }
        let reason = w.first(where: { $0.hasPrefix("REASON=") }).map { " (" + $0.dropFirst(7).lowercased() + ")" } ?? ""
        switch w[1] {
        case "REQUESTED": return "+\(ms) ms their address's descriptor asked of a directory"
        case "RECEIVED": return "+\(ms) ms their address's descriptor came"
        case "FAILED": return "+\(ms) ms a directory did not have their descriptor\(reason); Tor asks another"
        default: return nil
        }
    }

    /// An onion circuit's step in the same words: a payer's to a directory, its introduction and its rendezvous, and
    /// this phone's own rendezvous for a payer (`ms` nil: said with no clock). Built and not built only.
    static func onionCircuitWords(_ e: Event, ms: Int?) -> String? {
        guard e.kind == .circuit, e.status == "BUILT" || e.status == "FAILED" else { return nil }
        let what: String
        switch e.purpose {
        case "HS_CLIENT_HSDIR": what = "a circuit to a directory"
        case "HS_CLIENT_INTRO": what = "the introduction circuit"
        case "HS_CLIENT_REND": what = "the rendezvous circuit"
        case "HS_SERVICE_REND": what = "this phone's rendezvous circuit for a payer"
        default: return nil
        }
        let why = e.reason.isEmpty ? "" : " (\(e.reason.lowercased()))"
        return (ms.map { "+\($0) ms " } ?? "") + what + (e.status == "BUILT" ? " built" : " not built\(why)")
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
    /// unanswered, say Tor is not carrying traffic, whatever its
    /// circuit-established says.
    ///
    /// A phone back after 44 s away had Tor's circuit up and a new SOCKS port,
    /// and every request to the mint went unanswered for about 100 s, through
    /// ten askings on other circuits, until Tor rebuilt on its own. Another
    /// fresh circuit is no help then: it is built through the same guards.
    static let rebuildAfterSilent = 3

    /// After one request for new circuits, another waits at least this long,
    /// across returns too.
    static let rebuildCoolDown: TimeInterval = 60

    /// The page's askings that went unanswered in a row, and the request for
    /// new circuits they may lead to (SIGNAL NEWNYM: Tor marks every circuit it
    /// has as not for new requests and builds new ones). Never a restart, never
    /// Tor's network off and on: that is `Restart`'s, the second stage, when
    /// these were not enough.
    ///
    /// The count is the page's: consecutive askings on another circuit, back to
    /// none whenever any mint answers. It counts from launch, not only after a
    /// return from the background (REL-CONN-23): a fresh launch, a return of a
    /// few seconds and a walk from Wi-Fi onto cellular with Foxy in front all
    /// left Tor's stalled circuits as they were, because nothing was counted
    /// before Foxy had been put away and parked once. And it is not once per
    /// return any more: Tor is asked again whenever `rebuildAfterSilent` in a
    /// row go unanswered and `rebuildCoolDown` has passed since the last time,
    /// so a stall later in a long session is helped too. Inside the cool-down
    /// the askings go on to the second stage (`coolingDown`).
    ///
    /// `signal` sends the command on the control link Tor already has, and
    /// answers false at once when there is none (nothing is used up then);
    /// its `done` says whether Tor took it. Main queue, as TorService.
    final class Rebuild {
        enum Answer: String {
            /// Tor was asked for new circuits.
            case sent = "rebuilding"
            /// Fewer than `rebuildAfterSilent` in a row.
            case tooFew = "counted"
            /// Tor was asked within `rebuildCoolDown`: the second stage decides.
            case coolingDown = "asked a moment ago"
            /// Tor is not up, or has no control link to ask on.
            case noLink = "no control link"
        }

        private let signal: (_ done: @escaping (_ took: Bool) -> Void) -> Bool
        private(set) var lastAsked: Date?
        /// Says what Tor answered, for the log.
        var told: ((_ took: Bool) -> Void)?

        init(signal: @escaping (_ done: @escaping (_ took: Bool) -> Void) -> Bool) {
            self.signal = signal
        }

        /// Foxy came back from the background with Tor parked. Kept for the
        /// diary's sake and for `Restart`; the count is the page's, and the
        /// cool-down holds across returns.
        func returned() {}

        /// The page counted `silent` askings in a row that went unanswered.
        func silent(_ silent: Int, now: Date = Date()) -> Answer {
            // inside the minute every asking goes to the second stage, whatever the count, as it did once per return
            if let last = lastAsked, now.timeIntervalSince(last) < TorReturn.rebuildCoolDown { return .coolingDown }
            guard silent >= TorReturn.rebuildAfterSilent else { return .tooFew }
            let told = self.told
            guard signal({ took in told?(took) }) else { return .noLink }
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

    /// After a request for new circuits, how long Foxy waits for any host to answer before Tor's network is switched off
    /// and on, however few askings were made meanwhile (Build 30, the keeper: `Restart.timed`). Once a return.
    static let nudgeAfterRebuild: TimeInterval = 10

    /// The second stage, after `Rebuild`: Tor's network off and on (TorService's
    /// `nudge`), which closes every connection Tor has, guards included, and
    /// connects again.
    ///
    /// Only after a request for new circuits (`rebuilt`), only when
    /// `restartAfterSilent` more askings have gone unanswered within
    /// `restartWithin`, only while no host at all has answered since that
    /// request (`answered`: a mint, the price source, an explorer, anything
    /// through the route), at most once per request for new circuits, never
    /// within `restartCoolDown` of the last time Tor's network was switched off
    /// and on, and never while a request that moves money is out (`moneyOut`):
    /// it waits for that, and the next asking unanswered may do it. `nudge`
    /// switches the network and answers false at once when there is no control
    /// link (nothing is used up then). Main queue, as TorService.
    final class Restart {
        enum Answer: String {
            /// Tor's network was switched off and on.
            case sent = "restarting"
            /// Fewer than `restartAfterSilent` since the new circuits, or not within `restartWithin`.
            case tooFew = "counted after new circuits"
            /// No request for new circuits yet.
            case notAfterRebuild = "no new circuits asked for on this return"
            /// Some host answered since the new circuits: Tor carries, and the silence is that host's.
            case answered = "a host answered since the return"
            /// Already restarted after the last request for new circuits.
            case doneThisReturn = "already restarted on this return"
            case coolingDown = "Tor's connections started again a moment ago"
            /// A swap or a restore is out: it is not cut.
            case moneyOut = "money in flight"
            case noLink = "no control link"
            /// `nudgeAfterRebuild` has not passed since the new circuits (`timed`).
            case tooSoon = "new circuits asked for a moment ago"
            /// Tor's network was switched off and on by `timed` already on this return.
            case timedThisReturn = "already started again on this return, by the clock"
        }

        private let nudge: () -> Bool
        private var rebuiltAt: Date?
        private var heard = false
        private var doneThisReturn = false
        private var timedDone = false
        private var times: [Date] = []

        init(nudge: @escaping () -> Bool) {
            self.nudge = nudge
        }

        /// Foxy came back from the background with Tor parked: everything starts over.
        func returned() {
            rebuiltAt = nil
            heard = false
            doneThisReturn = false
            timedDone = false
            times = []
        }

        /// Tor was asked for new circuits (`Rebuild` answered `.sent`): a second stage may follow these,
        /// once, if nothing answers after them (REL-CONN-23: not once per return any more).
        func rebuilt(now: Date = Date()) {
            rebuiltAt = now
            heard = false
            doneThisReturn = false
            times = []
        }

        /// A host answered through the route, whatever it said: Tor carries.
        func answered() {
            heard = true
            times = []
        }

        /// Whether any host has answered since the return or the last new circuits.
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

        /// The clock's turn, `nudgeAfterRebuild` after the new circuits (TorService arms it as NEWNYM goes): Tor's network
        /// off and on if no host has answered since, however few askings the page made meanwhile. A return whose askings
        /// went quiet after three (each waits its own timeout) sat a minute and more on new circuits built through the same
        /// stuck guards. At most once a return (`returned`), never within `restartCoolDown` of the last switch, never with
        /// money out, and not after the count's own switch for these new circuits (`silent`).
        func timed(now: Date = Date(), lastNudge: Date?, moneyOut: Bool) -> Answer {
            guard let since = rebuiltAt, now >= since else { return .notAfterRebuild }
            guard now.timeIntervalSince(since) >= TorReturn.nudgeAfterRebuild else { return .tooSoon }
            guard !timedDone else { return .timedThisReturn }
            guard !doneThisReturn else { return .doneThisReturn }
            guard !heard else { return .answered }
            if let last = lastNudge, now.timeIntervalSince(last) < TorReturn.restartCoolDown { return .coolingDown }
            guard !moneyOut else { return .moneyOut }
            guard nudge() else { return .noLink }
            timedDone = true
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

    // MARK: The control link: its cookie, a refusal, a wait

    /// Tor's control cookie is 32 bytes (control-spec, COOKIE and SAFECOOKIE).
    static let cookieLength = 32

    /// Is this the whole cookie? A file read while Tor is still writing it is
    /// shorter, and authenticating with it is refused (REL-CONN-05): the read is
    /// made again until it is all there.
    static func cookieComplete(_ cookie: Data?) -> Bool { cookie?.count == cookieLength }

    /// How many times a refused authentication is tried again, on a cookie read
    /// afresh half a second later, before Foxy says it could not connect. Tor
    /// writes a new cookie when it reloads (the control listener's recovery,
    /// SIGHUP), and a link that raced the new file used to end in CANNOT
    /// CONNECT at the first refusal (REL-CONN-05).
    static let authRefusalRetries = 2
    static let authRefusalWait: TimeInterval = 0.5

    static func retriesRefusedAuth(refusedSoFar: Int) -> Bool { refusedSoFar < authRefusalRetries }

    /// How long to wait before looking again for something Tor is about to
    /// write (its control port file and cookie, its SOCKS listener): at once,
    /// then 25, 50, 100 ms and doubling, never more than `cap` (PERF-APP-07).
    /// They were fixed half-second and one-second sleeps, which put up to a
    /// second and a half of waiting into every start of Tor for files that are
    /// there within milliseconds.
    static func pollDelay(attempt: Int, cap: TimeInterval) -> TimeInterval {
        guard attempt > 0 else { return 0 }
        return min(cap, 0.025 * pow(2, Double(min(attempt - 1, 16))))
    }

    /// How long a loopback probe of Tor's listeners on a return may take. The
    /// kernel answers a loopback connect at once; this bounds a probe that
    /// gets no answer, off the main queue (PERF-APP-07).
    static let probeWait: TimeInterval = 0.15

    // MARK: Directory info

    /// GETINFO status/enough-dir-info: "1" enough, "0" not, and anything else
    /// (the empty answer of a timeout above all) unknown, nil, which is asked
    /// again (REL-CONN-53). A timeout used to read as enough, `!= "0"`, and Tor
    /// was called ready before it could build the next destination's circuit.
    static func dirInfoAnswer(_ values: [String]) -> Bool? {
        switch values.first?.trimmingCharacters(in: .whitespacesAndNewlines) {
        case "1": return true
        case "0": return false
        default: return nil
        }
    }

    /// How many times an unknown answer is asked again, a second apart.
    static let dirInfoAsks = 5

    // MARK: The phone moving between networks

    /// Is this path change a move from one network to another while there is
    /// one (REL-CONN-08)? Wi-Fi to cellular and back, another Wi-Fi, a VPN
    /// turned on or off. Tor's connections to its guards were made through the
    /// old one, and they stay half open on an address the phone no longer has,
    /// for 30 to 120 seconds, while Tor still says its circuit is up: every
    /// request in that time waits on nothing. Only a change seen while there is
    /// a network on both sides: none to some is the network coming back, and
    /// unknown is the first answer, neither a move.
    ///
    /// `print`: what identifies the network (its kind, the interfaces it uses,
    /// its gateways), never logged and never shown.
    static func isHandoff(wasKind: String, nowKind: String, wasPrint: String, nowPrint: String) -> Bool {
        let away: Set<String> = ["none", "unknown", ""]
        guard !away.contains(wasKind), !away.contains(nowKind) else { return false }
        return wasKind != nowKind || wasPrint != nowPrint
    }

    /// A gap of no network this short between two networks is a move too (review L5): Wi-Fi to none to cellular
    /// inside it never took Tor off the network (`networkWentAway` waits as long), so the network coming back found
    /// nothing to set up, and Tor's guard connections stayed on the old network. `last*` is the network before the gap.
    static let handoffGap: TimeInterval = 1.5

    static func isHandoffAcrossGap(lastKind: String, lastPrint: String, nowKind: String, nowPrint: String,
                                   gap: TimeInterval) -> Bool {
        gap >= 0 && gap < handoffGap && isHandoff(wasKind: lastKind, nowKind: nowKind, wasPrint: lastPrint, nowPrint: nowPrint)
    }

    /// One interface of the path, as the fingerprint reads it: its name, its kind (wifi, cellular, wired, other) and
    /// whether it is a VPN's tunnel.
    struct PathInterface: Equatable {
        let name: String
        let kind: String
        let tunnel: Bool
    }

    /// Which network the phone is on, beyond its kind (review M2): the interfaces of the kind in use, the tunnels when a
    /// VPN is up, and the gateways. Not every interface the path may use: on Wi-Fi with cellular data on, iOS lists the
    /// cellular interface too, and cellular dropping in and out in a lift, with the phone on Wi-Fi throughout, read as a
    /// move each time. Kept in memory, never logged.
    static func pathFingerprint(kind: String, interfaces: [PathInterface], gateways: [String]) -> String {
        let used = interfaces.filter { $0.tunnel || $0.kind == kind }.map(\.name)
        return kind + "|" + used.joined(separator: ",") + "|" + gateways.sorted().joined(separator: ",")
    }

    /// A move is acted on once it has held this long, so the two or three
    /// path changes a move between networks makes (IPv4, then IPv6, then the
    /// VPN on top) are one.
    static let handoffSettle: TimeInterval = 0.5

    /// While a request that moves money is out, the move waits for it, looking again every second, for as long as
    /// the longest money request may itself take (a melt: 90 s, its bridge 100 s), not less (review L1): given up at
    /// 20 s, recovery fell to new circuits, which ride the same half-open guard connections.
    static let handoffMoneyWait: TimeInterval = 100

    /// Two restarts for moves between networks of the same kind are at least this far apart (review M2): a network
    /// that keeps changing must not restart Tor on every change, each one cutting every circuit and counting
    /// reconnections against the guards. A change of kind (Wi-Fi to cellular) is acted on whatever the time.
    static let handoffCoolDown: TimeInterval = 30

    enum OnHandoff: Equatable {
        /// nothing to do: Tor is not up, is parked, or has no control link; or money kept it waiting too long
        case nothing
        /// a request that moves money is out: it is not cut; look again in a second
        case wait
        /// a move of the same kind inside the cool-down: put off, and looked at again this many seconds on, when it ends
        /// (review round 2 N2: dropped, Wi-Fi A then B then C left Tor on C with B's half-open guard connections)
        case later(TimeInterval)
        /// Tor's network off and on (`nudge`): every connection closed and made again on the new network
        case restart
    }

    /// What a move between networks does to Tor (REL-CONN-08).
    ///
    /// Tor's network off and on, not SIGNAL NEWNYM: new circuits are built over
    /// the guard connections Tor already holds, and those are the half-open
    /// ones. Only while Tor is up, in front and has its link (a set-up running
    /// makes its own connections, and a parked Tor has none). Never with money
    /// out: the request is not cut, and the move waits for it up to
    /// `handoffMoneyWait`; after that it is left to the askings' own recovery
    /// (`Rebuild`, `Restart`), which also waits for money. A second move of the
    /// same kind inside `handoffCoolDown` is put off to the cool-down's end.
    static func onHandoff(ready: Bool, parked: Bool, hasLink: Bool, moneyOut: Bool, waited: TimeInterval,
                          kindChanged: Bool = true, sinceLastRestart: TimeInterval? = nil) -> OnHandoff {
        guard ready, !parked, hasLink else { return .nothing }
        if !kindChanged, let since = sinceLastRestart, since < handoffCoolDown { return .later(handoffCoolDown - max(0, since)) }
        guard moneyOut else { return .restart }
        return waited < handoffMoneyWait ? .wait : .nothing
    }

    // MARK: Tor's microdescriptor journal

    /// The most `cached-microdescs.new` may be before a start of Tor throws it
    /// away (REL-CONN-07). Tor appends every microdescriptor it fetches to this
    /// journal and folds it into `cached-microdescs` once it grows; the
    /// mmap-cache patch Tor.framework carried broke that fold, and a phone's
    /// journal reached 44 MB, which Tor read whole before its control loop
    /// started: more than twelve seconds of nothing on every launch.
    static let journalMost: UInt64 = 16 * 1024 * 1024

    /// Throws away an oversized journal in Tor's data directory `dir`, before
    /// Tor starts; answers its size when it did. Only that file: `state` (the
    /// guards Tor keeps for months on purpose), the consensus and
    /// `cached-microdescs` are left as they are. Tor fetches what the journal
    /// held again, a few hundred kilobytes over a circuit, and checks each
    /// one against the signed consensus as always.
    @discardableResult
    static func healMicrodescJournal(in dir: URL, most: UInt64 = journalMost) -> UInt64? {
        let fm = FileManager.default
        let journal = dir.appendingPathComponent("cached-microdescs.new")
        guard let size = (try? fm.attributesOfItem(atPath: journal.path))?[.size] as? NSNumber,
              size.uint64Value > most else { return nil }
        do {
            try fm.removeItem(at: journal)
        } catch {
            return nil
        }
        return size.uint64Value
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
