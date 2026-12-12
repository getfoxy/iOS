import XCTest
#if canImport(FoxyTorReturn)
@testable import FoxyTorReturn
#else
@testable import Foxy
#endif

/// The rules a set-up runs by on the way back to Tor (Foxy/Tor/TorReturn.swift),
/// and that TorService still asks them where it decides. Runs in FoxyTests and
/// in tools/nativetests, where the file is its own module, FoxyTorReturn.
final class TorReturnTests: XCTestCase {

    // MARK: Tor's events

    /// (Build 34 review of reply-fast, M2) The circuits a login made, from Tor's circuit-status: a screen's watch closes
    /// its own when the screen goes, and no other.
    func testTheCircuitsOfOneLoginAreFoundInCircuitStatus() {
        let lines = [
            "circuit-status=",
            "7 BUILT $A~a,$B~b,$C~c BUILD_FLAGS=IS_INTERNAL,NEED_CAPACITY PURPOSE=HS_CLIENT_REND HS_STATE=HSCR_JOINED REND_QUERY=abc SOCKS_USERNAME=\"reply-w-0123456789abcdef\" SOCKS_PASSWORD=\"reply-w-0123456789abcdef\"",
            "8 BUILT $A~a,$B~b,$C~c PURPOSE=GENERAL SOCKS_USERNAME=\"mint-1\"",
            "9 EXTENDED $A~a PURPOSE=HS_CLIENT_INTRO SOCKS_USERNAME=\"reply-w-0123456789abcdef\"\r\n12 BUILT $A~a PURPOSE=HS_CLIENT_REND SOCKS_USERNAME=\"reply-w-0123456789abcdef0\"",
            "13 BUILT $A~a PURPOSE=GENERAL",
            "OK",
        ]
        XCTAssertEqual(TorReturn.circuitIDs(login: "reply-w-0123456789abcdef", status: lines), ["7", "9"])
        XCTAssertEqual(TorReturn.circuitIDs(login: "mint-1", status: lines), ["8"])
        XCTAssertEqual(TorReturn.circuitIDs(login: "", status: lines), [], "no login, nothing")
        // (review N1) Tor's one-line answer, with one circuit: the key and the circuit on the same line
        let one = ["circuit-status=7 BUILT $A~a,$B~b PURPOSE=HS_CLIENT_REND SOCKS_USERNAME=\"reply-w-0123456789abcdef\"", "OK"]
        XCTAssertEqual(TorReturn.circuitIDs(login: "reply-w-0123456789abcdef", status: one), ["7"])
        XCTAssertEqual(TorReturn.circuitIDs(login: "reply-w-0123456789abcdef",
                                            status: ["250-circuit-status=7 BUILT $A~a PURPOSE=GENERAL SOCKS_USERNAME=\"reply-w-0123456789abcdef\""]), ["7"])
        XCTAssertEqual(TorReturn.circuitIDs(login: "a\" PURPOSE=GENERAL", status: lines), [], "never a login that is not a plain name")
    }

    func testACircuitEventIsReadWithoutItsRelays() {
        let e = TorReturn.parse("CIRC 12 EXTENDED $AAAA~guard,$BBBB~middle BUILD_FLAGS=NEED_CAPACITY PURPOSE=GENERAL TIME_CREATED=2026-10-22T10:00:00.000000")
        XCTAssertEqual(e, TorReturn.Event(kind: .circuit, id: "12", status: "EXTENDED", hops: 2, purpose: "GENERAL", reason: ""))
        let words = TorReturn.words(e!)
        XCTAssertEqual(words, "circuit 12 extended, 2 relays")
        XCTAssertFalse(words.contains("AAAA") || words.contains("guard"), "never a relay's name or fingerprint")
    }

    func testALaunchedCircuitHasNoPath() {
        let e = TorReturn.parse("CIRC 3 LAUNCHED BUILD_FLAGS=NEED_CAPACITY PURPOSE=GENERAL TIME_CREATED=2026-10-22T10:00:00.000000")
        XCTAssertEqual(e?.hops, 0)
        XCTAssertEqual(TorReturn.words(e!), "circuit 3 launched")
    }

    func testAFailedCircuitSaysWhy() {
        let e = TorReturn.parse("CIRC 7 FAILED $AAAA~a BUILD_FLAGS=NEED_CAPACITY PURPOSE=GENERAL REASON=TIMEOUT")
        XCTAssertEqual(e?.reason, "TIMEOUT")
        XCTAssertEqual(TorReturn.words(e!), "circuit 7 not built, 1 relay (timeout)")
        XCTAssertFalse(TorReturn.isProgress(e!), "a failure is not progress: a Tor failing every circuit is stuck")
    }

    func testAnOnionCircuitDoesNotSayWhatItIsFor() {
        // the diary is kept across a relaunch and says nothing about a payment
        let e = TorReturn.parse("CIRC 9 BUILT $A~a,$B~b,$C~c BUILD_FLAGS=IS_INTERNAL,NEED_CAPACITY,NEED_UPTIME PURPOSE=HS_SERVICE_INTRO HS_STATE=HSSI_ESTABLISHED")
        XCTAssertEqual(e?.purpose, "HS_SERVICE_INTRO")
        XCTAssertEqual(TorReturn.words(e!), "circuit 9 built, 3 relays")
        let r = TorReturn.parse("CIRC 10 EXTENDED $A~a PURPOSE=HS_CLIENT_REND HS_STATE=HSCR_CONNECTING")!
        XCTAssertFalse(TorReturn.words(r).lowercased().contains("hs_"), TorReturn.words(r))
    }

    /// FieldLog's trouble words, read from its source, so the two cannot drift apart.
    private func fieldLogTroubles() throws -> [String] {
        let src = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Debug/FieldLog.swift"), encoding: .utf8)
        guard let a = src.range(of: "private static let troubles = ["),
              let b = src[a.upperBound...].range(of: "]") else { XCTFail("FieldLog.troubles not found"); return [] }
        let list = src[a.upperBound..<b.lowerBound].split(separator: ",").map {
            $0.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "\""))
        }.filter { !$0.isEmpty }
        XCTAssertTrue(list.contains("failed") && list.contains("refused") && list.contains("error"), "\(list)")
        return list
    }

    func testRoutineCircuitsAndConnectionsAreNotTrouble() throws {
        let troubles = try fieldLogTroubles()
        // every status and reason Tor's control spec gives CIRC and ORCONN
        let circReasons = ["", "NONE", "TORPROTOCOL", "INTERNAL", "REQUESTED", "HIBERNATING", "RESOURCELIMIT",
                           "CONNECTFAILED", "OR_IDENTITY", "CHANNEL_CLOSED", "FINISHED", "TIMEOUT", "DESTROYED",
                           "NOPATH", "NOSUCHSERVICE", "MEASUREMENT_EXPIRED", "IP_NOW_REDUNDANT", "OR_CONN_CLOSED"]
        let orReasons = ["", "MISC", "DONE", "CONNECTREFUSED", "IDENTITY", "CONNECTRESET", "TIMEOUT", "NOROUTE",
                         "IOERROR", "RESOURCELIMIT", "PT_MISSING"]
        var lines: [String] = []
        for st in ["LAUNCHED", "EXTENDED", "BUILT", "FAILED", "CLOSED"] {
            for r in circReasons { lines.append("CIRC 4 \(st) $A~a PURPOSE=GENERAL" + (r.isEmpty ? "" : " REASON=\(r)")) }
        }
        for st in ["NEW", "LAUNCHED", "CONNECTED", "FAILED", "CLOSED"] {
            for r in orReasons { lines.append("ORCONN $A~a \(st)" + (r.isEmpty ? "" : " REASON=\(r)") + " ID=3") }
        }
        for l in lines {
            let w = TorReturn.words(TorReturn.parse(l)!).lowercased()
            for t in troubles { XCTAssertFalse(w.contains(t), "\"\(w)\" reads as trouble (\(t))") }
        }
    }

    func testTheSetUpsOwnLinesAreNotTrouble() throws {
        let troubles = try fieldLogTroubles()
        let src = try torService()
        // the diary lines of a return that are routine: a link iOS took, an ask for a circuit, one not built
        for needle in ["step(\"the control link said nothing in", "\"nothing back yet\"", "\"Tor said no (",
                       "why: \"circuit \\(e.id) not built\")"] {
            guard let r = src.range(of: needle) else { XCTFail("not found: \(needle)"); continue }
            let line = String(src[r.lowerBound...].prefix(while: { $0 != "\n" })).lowercased()
            for t in troubles { XCTAssertFalse(line.contains(t), "\(line) (\(t))") }
        }
    }

    func testARelayConnectionIsReadWithoutItsAddress() {
        let e = TorReturn.parse("ORCONN $ABCDEF~someguard CONNECTED ID=41")
        XCTAssertEqual(e, TorReturn.Event(kind: .relayLink, id: "41", status: "CONNECTED", hops: 0, purpose: "", reason: ""))
        XCTAssertEqual(TorReturn.words(e!), "relay connection 41 connected")
        let f = TorReturn.parse("ORCONN 192.0.2.7:9001 FAILED REASON=CONNECTREFUSED NCIRCS=2 ID=42")
        XCTAssertEqual(TorReturn.words(f!), "relay connection 42 not opened (connect turned away)")
        XCTAssertFalse(TorReturn.words(f!).contains("192.0.2.7"), "never a relay's address")
    }

    func testOtherLinesAreNotEvents() {
        XCTAssertNil(TorReturn.parse("STATUS_CLIENT NOTICE CIRCUIT_ESTABLISHED"))
        XCTAssertNil(TorReturn.parse("OK"))
        XCTAssertNil(TorReturn.parse("CIRC 1"))
    }

    func testProgressIsAnOpenConnectionOrAnotherRelayReached() {
        let yes = ["CIRC 1 EXTENDED $A~a PURPOSE=GENERAL", "CIRC 1 BUILT $A~a,$B~b,$C~c PURPOSE=GENERAL", "ORCONN $A~a CONNECTED ID=1"]
        let no = ["CIRC 1 LAUNCHED PURPOSE=GENERAL", "CIRC 1 FAILED PURPOSE=GENERAL REASON=TIMEOUT", "CIRC 1 CLOSED PURPOSE=GENERAL",
                  "ORCONN $A~a LAUNCHED ID=1", "ORCONN $A~a FAILED REASON=DONE ID=1", "ORCONN $A~a CLOSED ID=1"]
        for l in yes { XCTAssertTrue(TorReturn.isProgress(TorReturn.parse(l)!), l) }
        for l in no { XCTAssertFalse(TorReturn.isProgress(TorReturn.parse(l)!), l) }
    }

    func testOpenRelayConnectionsAreCounted() {
        var open: Set<String> = []
        for l in ["ORCONN $A~a LAUNCHED ID=1", "ORCONN $A~a CONNECTED ID=1", "ORCONN $B~b CONNECTED ID=2"] {
            open = TorReturn.openLinks(open, after: TorReturn.parse(l)!)
        }
        XCTAssertEqual(open, ["1", "2"])
        open = TorReturn.openLinks(open, after: TorReturn.parse("ORCONN $A~a CLOSED REASON=DONE ID=1")!)
        open = TorReturn.openLinks(open, after: TorReturn.parse("ORCONN $C~c FAILED REASON=TIMEOUT ID=3")!)
        XCTAssertEqual(open, ["2"])
        open = TorReturn.openLinks(open, after: TorReturn.parse("CIRC 5 BUILT $A~a PURPOSE=GENERAL")!)
        XCTAssertEqual(open, ["2"], "a circuit event leaves the connections as they are")
    }

    func testOnlyAnAskedCircuitThatFailedIsAskedForAgain() {
        let failed = TorReturn.parse("CIRC 5 FAILED $A~a PURPOSE=GENERAL REASON=TIMEOUT")!
        XCTAssertTrue(TorReturn.askAgain(after: failed, asked: ["5"], circuitUp: false))
        XCTAssertFalse(TorReturn.askAgain(after: failed, asked: ["6"], circuitUp: false), "Tor's own circuits are Tor's to retry")
        XCTAssertFalse(TorReturn.askAgain(after: failed, asked: ["5"], circuitUp: true), "nothing more once a circuit is up")
        let closed = TorReturn.parse("CIRC 5 CLOSED $A~a PURPOSE=GENERAL REASON=TIMEOUT")!
        XCTAssertFalse(TorReturn.askAgain(after: closed, asked: ["5"], circuitUp: false), "its CLOSED follows its FAILED: once")
    }

    // MARK: A return

    func testAReturnSoonAfterTorWasBroughtBackLeavesItUp() {
        // Foxy away four minutes, Tor brought back on the network ten seconds ago and up: left as it is
        XCTAssertTrue(TorReturn.returnFindsRouteUp(ready: true, wasParked: false, away: 240, sinceBroughtBack: 10))
        // the old rule, which still holds: away under half a minute
        XCTAssertTrue(TorReturn.returnFindsRouteUp(ready: true, wasParked: false, away: 2, sinceBroughtBack: 900))
        XCTAssertTrue(TorReturn.returnFindsRouteUp(ready: true, wasParked: false, away: 2, sinceBroughtBack: nil))
    }

    func testAReturnThatFindsTheListenerDeadSetsUp() {
        // iOS reclaimed the suspended app's listener: up by its flags, dead on loopback; set up, however short the time away
        XCTAssertFalse(TorReturn.returnFindsRouteUp(ready: true, wasParked: false, away: 2, sinceBroughtBack: nil, listenerUp: false))
        XCTAssertFalse(TorReturn.returnFindsRouteUp(ready: true, wasParked: false, away: 240, sinceBroughtBack: 10, listenerUp: false))
        XCTAssertTrue(TorReturn.returnFindsRouteUp(ready: true, wasParked: false, away: 2, sinceBroughtBack: nil, listenerUp: true))
        XCTAssertTrue(TorReturn.returnFindsRouteUp(ready: true, wasParked: false, away: 2, sinceBroughtBack: nil, listenerUp: nil), "not probed is not dead")
    }

    func testAFoxyNeverPutAwayReckonsWithHalfAMinuteAtLeast() {
        // launched in the background and in front for the first time: the time suspended is unknown
        XCTAssertEqual(TorReturn.awayReckoned(away: 0, leftKnown: false), TorReturn.upLeftAlone)
        XCTAssertEqual(TorReturn.awayReckoned(away: 900, leftKnown: false), 900)
        XCTAssertEqual(TorReturn.awayReckoned(away: 0, leftKnown: true), 0, "put away and back: its own time")
        XCTAssertEqual(TorReturn.awayReckoned(away: 2, leftKnown: true), 2)
        // and with that time a Tor left up is set up again, unless brought back on the network since
        XCTAssertFalse(TorReturn.returnFindsRouteUp(ready: true, wasParked: false, away: TorReturn.awayReckoned(away: 0, leftKnown: false), sinceBroughtBack: nil))
        XCTAssertTrue(TorReturn.returnFindsRouteUp(ready: true, wasParked: false, away: TorReturn.awayReckoned(away: 0, leftKnown: false), sinceBroughtBack: 10))
    }

    func testOnlyAFirstTimeInFrontLongAfterLaunchHasAnUnknownTimeAway() {
        // put away and back: known, whatever else
        XCTAssertTrue(TorReturn.leftKnown(wentAway: true, firstFront: true, sinceLaunch: 600))
        // the card sheet, Face ID, Control Center: Foxy was in front before, the focus comes back, no time away
        XCTAssertTrue(TorReturn.leftKnown(wentAway: false, firstFront: false, sinceLaunch: 600))
        // an ordinary launch: in front within a second of it
        XCTAssertTrue(TorReturn.leftKnown(wentAway: false, firstFront: true, sinceLaunch: 0.2))
        // launched in the background for the accessory, suspended, opened minutes later: unknown
        XCTAssertFalse(TorReturn.leftKnown(wentAway: false, firstFront: true, sinceLaunch: 655))
        XCTAssertFalse(TorReturn.leftKnown(wentAway: false, firstFront: true, sinceLaunch: TorReturn.launchedAwayAfter))
    }

    func testAReturnLongAfterBothSetsUpAsBefore() {
        // a connection left up through half a minute or more away may be one a suspension broke
        XCTAssertFalse(TorReturn.returnFindsRouteUp(ready: true, wasParked: false, away: 240, sinceBroughtBack: 300))
        XCTAssertFalse(TorReturn.returnFindsRouteUp(ready: true, wasParked: false, away: 240, sinceBroughtBack: nil))
        XCTAssertFalse(TorReturn.returnFindsRouteUp(ready: true, wasParked: false, away: 30, sinceBroughtBack: 30))
        XCTAssertFalse(TorReturn.returnFindsRouteUp(ready: false, wasParked: false, away: 2, sinceBroughtBack: 2), "not up")
        XCTAssertFalse(TorReturn.returnFindsRouteUp(ready: true, wasParked: true, away: 2, sinceBroughtBack: 2), "parked")
    }

    func testAReturnAfterTorWasParkedAlwaysSetsUp() {
        XCTAssertFalse(TorReturn.returnLeavesSetUpAlone(wasParked: true, away: 0, failed: false, stuck: false,
                                                        setUpRunning: true, setUpAge: 1, quiet: 0))
    }

    func testFocusTakenAndGivenBackLeavesARunningSetUp() {
        XCTAssertTrue(TorReturn.returnLeavesSetUpAlone(wasParked: false, away: 0, failed: false, stuck: false,
                                                       setUpRunning: true, setUpAge: 40, quiet: 20))
        XCTAssertFalse(TorReturn.returnLeavesSetUpAlone(wasParked: false, away: 0, failed: true, stuck: false,
                                                        setUpRunning: true, setUpAge: 1, quiet: 0), "a failure is set up again")
        XCTAssertFalse(TorReturn.returnLeavesSetUpAlone(wasParked: false, away: 0, failed: false, stuck: false,
                                                        setUpRunning: false, setUpAge: nil, quiet: 0), "nothing running: set up")
    }

    func testAYoungSetUpThatIsMovingIsNotStartedOver() {
        XCTAssertTrue(TorReturn.returnLeavesSetUpAlone(wasParked: false, away: 6, failed: false, stuck: false,
                                                       setUpRunning: true, setUpAge: 4, quiet: 0.5))
    }

    func testAnOldQuietOrStuckSetUpIsStartedOver() {
        XCTAssertFalse(TorReturn.returnLeavesSetUpAlone(wasParked: false, away: 6, failed: false, stuck: false,
                                                        setUpRunning: true, setUpAge: TorReturn.youngSetUp + 1, quiet: 0.5), "old")
        XCTAssertFalse(TorReturn.returnLeavesSetUpAlone(wasParked: false, away: 6, failed: false, stuck: false,
                                                        setUpRunning: true, setUpAge: 4, quiet: TorReturn.movingWithin + 1), "quiet")
        XCTAssertFalse(TorReturn.returnLeavesSetUpAlone(wasParked: false, away: 6, failed: false, stuck: true,
                                                        setUpRunning: true, setUpAge: 4, quiet: 0.5), "stuck")
        XCTAssertFalse(TorReturn.returnLeavesSetUpAlone(wasParked: false, away: 6, failed: false, stuck: false,
                                                        setUpRunning: true, setUpAge: nil, quiet: 0.5), "no age known")
    }

    func testAReturnWaitsLessForADeadControlLink() {
        XCTAssertLessThan(TorReturn.linkAnswerWait(onReturn: true), TorReturn.linkAnswerWait(onReturn: false))
        XCTAssertEqual(TorReturn.linkAnswerWait(onReturn: false), 3)
    }

    /// A slow but live link on a return: torn down at one second, the new link is given three, and a set-up connects a silent link
    /// again twice at most, then waits on the one it has.
    func testALinkConnectedAgainIsGivenTheFullWaitAndIsConnectedAgainTwiceAtMost() {
        XCTAssertEqual(TorReturn.linkAnswerWait(onReturn: true, relinked: 0), 1)
        XCTAssertEqual(TorReturn.linkAnswerWait(onReturn: true, relinked: 1), 3)
        XCTAssertEqual(TorReturn.linkAnswerWait(onReturn: false, relinked: 2), 3)
        XCTAssertEqual(TorReturn.deadLinkReconnects, 2)
        XCTAssertTrue(TorReturn.reconnectsDeadLink(relinked: 0))
        XCTAssertTrue(TorReturn.reconnectsDeadLink(relinked: 1))
        XCTAssertFalse(TorReturn.reconnectsDeadLink(relinked: 2))
    }

    /// A return that finds a listener refused (iOS reclaimed the suspended app's sockets) connects the control link again at
    /// once, with nothing sent on it and no second of silence waited first (speed: the return probe). Only the first link of a
    /// return's set-up; a listener not asked, or answering, leaves the link to be tried as before.
    func testAReturnThatFindsAListenerRefusedConnectsTheLinkAgainAtOnce() {
        XCTAssertTrue(TorReturn.linkDeadOnReturn(onReturn: true, relinked: 0, socksListener: false, controlListener: nil))
        XCTAssertTrue(TorReturn.linkDeadOnReturn(onReturn: true, relinked: 0, socksListener: true, controlListener: false))
        XCTAssertTrue(TorReturn.linkDeadOnReturn(onReturn: true, relinked: 0, socksListener: nil, controlListener: false))
        XCTAssertFalse(TorReturn.linkDeadOnReturn(onReturn: true, relinked: 0, socksListener: true, controlListener: true),
                       "both answer: the link is tried, a second given as before")
        XCTAssertFalse(TorReturn.linkDeadOnReturn(onReturn: true, relinked: 0, socksListener: nil, controlListener: nil),
                       "not asked is not dead")
        XCTAssertFalse(TorReturn.linkDeadOnReturn(onReturn: false, relinked: 0, socksListener: false, controlListener: false),
                       "RETRY, a network back: Tor may be busy, and the three seconds stay")
        XCTAssertFalse(TorReturn.linkDeadOnReturn(onReturn: true, relinked: 1, socksListener: false, controlListener: false),
                       "a link connected since is new, not one iOS took")
    }

    // MARK: Direct's patience

    func testNoRelayConnectionRestartsAsBefore() {
        XCTAssertEqual(TorReturn.onDirectDeadline(relayLinksOpen: 0, extensions: 0), .restart)
    }

    func testAnOpenRelayConnectionGetsAnotherCircuitTwiceThenTheRestart() {
        XCTAssertEqual(TorReturn.onDirectDeadline(relayLinksOpen: 1, extensions: 0), .anotherCircuit)
        XCTAssertEqual(TorReturn.onDirectDeadline(relayLinksOpen: 1, extensions: 1), .anotherCircuit)
        XCTAssertEqual(TorReturn.onDirectDeadline(relayLinksOpen: 1, extensions: 2), .restart)
    }

    // MARK: Where TorService asks

    private func torService() throws -> String {
        try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Tor/TorService.swift"), encoding: .utf8)
    }

    private func body(_ src: String, _ signature: String) -> String {
        guard let start = src.range(of: signature) else { return "" }
        let rest = src[start.lowerBound...]
        guard let end = rest.range(of: "\n    }\n") else { return String(rest) }
        return String(rest[..<end.upperBound])
    }

    func testAReturnAsksTheRuleBeforeSettingUp() throws {
        let resumed = body(try torService(), "static func resumed(away given: TimeInterval, leftKnown: Bool = true)")
        guard let rule = resumed.range(of: "TorReturn.returnLeavesSetUpAlone("),
              let setUp = resumed.range(of: "setUp(\"back after") else {
            return XCTFail("resumed no longer asks TorReturn.returnLeavesSetUpAlone before its set-up")
        }
        XCTAssertLessThan(rule.lowerBound, setUp.lowerBound)
    }

    func testAReturnAsksWhetherTheRouteIsUpFirst() throws {
        let src = try torService()
        let resumed = body(src, "static func resumed(away given: TimeInterval, leftKnown: Bool = true)")
        guard let up = resumed.range(of: "TorReturn.returnFindsRouteUp("),
              let alone = resumed.range(of: "TorReturn.returnLeavesSetUpAlone("),
              let setUp = resumed.range(of: "setUp(\"back after") else {
            return XCTFail("resumed no longer asks TorReturn.returnFindsRouteUp before its set-up")
        }
        XCTAssertLessThan(up.lowerBound, alone.lowerBound)
        XCTAssertLessThan(alone.lowerBound, setUp.lowerBound)
        // and the listeners are asked on loopback (off the main queue), and the away time reckoned, before the route-up rule hears either
        guard let probe = resumed.range(of: "probeListeners { listenerUp, controlUp in"), let reckoned = resumed.range(of: "TorReturn.awayReckoned(") else {
            return XCTFail("resumed no longer probes the SOCKS listener or reckons the away time of a Foxy never put away")
        }
        XCTAssertLessThan(probe.lowerBound, up.lowerBound)
        XCTAssertLessThan(reckoned.lowerBound, up.lowerBound)
        XCTAssertFalse(resumed.contains("away < 30"), "the half minute is the rule's, counted from the later of the two")
        // brought back is noted only when the return takes Tor from parked
        XCTAssertTrue(resumed.contains("            if wasParked { broughtBackAt = Date() }"))
    }

    func testTheDeadlineAsksTheRuleBeforeRestartingDirect() throws {
        let expired = body(try torService(), "private static func deadlineExpired()")
        guard let rule = expired.range(of: "TorReturn.onDirectDeadline("),
              let restart = expired.range(of: "setUp(\"direct did not move\")") else {
            return XCTFail("deadlineExpired no longer asks TorReturn.onDirectDeadline before restarting direct")
        }
        XCTAssertLessThan(rule.lowerBound, restart.lowerBound)
    }

    /// The return asks both listeners before its set-up, and the set-up asks the rule before it sends anything on the link.
    func testTheReturnProbesTheListenersAndTheSetUpSendsNothingOnADeadLink() throws {
        let src = try torService()
        let resumed = body(src, "static func resumed(away given: TimeInterval")
        XCTAssertTrue(resumed.contains("probeListeners { listenerUp, controlUp in") && resumed.contains("returnProbe = (socks: listenerUp, control: controlUp)"),
                      "a return asks the SOCKS and the control listener over loopback")
        let setUp = body(src, "static func setUp(_ reason: String")
        guard let rule = setUp.range(of: "TorReturn.linkDeadOnReturn("),
              let skip = setUp.range(of: "if deadNow {"),
              let send = setUp.range(of: "setConf(ctrl, [\"DisableNetwork=1\"], timeout: 4) { _, _ in\n                guard firstAnswer()") else {
            return XCTFail("setUp no longer asks TorReturn.linkDeadOnReturn before it sends on the link")
        }
        XCTAssertLessThan(rule.lowerBound, skip.lowerBound)
        XCTAssertLessThan(skip.lowerBound, send.lowerBound, "nothing is sent on a link the return found dead")
        XCTAssertTrue(setUp.contains("(deadNow ? 0 : wait)"), "and it is connected again at once")
    }

    func testTheRouteStillOpensOnTorsOwnAnnouncement() throws {
        let src = try torService()
        XCTAssertTrue(src.contains("forCircuitEstablished"), "ready comes from Tor's CIRCUIT_ESTABLISHED")
        let established = body(src, "private static func established()")
        XCTAssertTrue(established.contains("guard dirInfo") && established.contains("guard socksPort != 0"),
                      "the route opens only with directory info and the SOCKS port known")
    }
}

/// How long Foxy was away, as the page is told it and the lock is raised by (LOCK-C1).
final class SecondsAwayTests: XCTestCase {
    private let s: UInt64 = 1_000_000_000

    func testTheDateSetBackWhileAwayIsALongTripNotNone() {
        // ten minutes away on the clock that counts sleep, the date set back a day meanwhile
        let away = TorReturn.secondsAway(monoLeft: 5 * s, monoNow: 605 * s, wallLeft: 1_000_000, wallNow: 1_000_000 - 86_400)
        XCTAssertGreaterThanOrEqual(away, 1, "the lock is raised: setting the date back is no way past it")
        XCTAssertEqual(away, 600)
        // a few seconds away and the date set back: still a long trip
        XCTAssertEqual(TorReturn.secondsAway(monoLeft: 0, monoNow: 2 * s, wallLeft: 1_000_000, wallNow: 999_000),
                       Int(TorReturn.upLeftAlone))
        // the date set back, and only a moment away on the other clock: still locked
        XCTAssertGreaterThanOrEqual(TorReturn.secondsAway(monoLeft: 0, monoNow: s / 2, wallLeft: 1_000_000, wallNow: 999_999), 1)
    }

    func testTimeAwayIsTheClockThatCountsSleepAndNotTheDate() {
        // the date moved forward a year: the time away is what passed
        XCTAssertEqual(TorReturn.secondsAway(monoLeft: 10 * s, monoNow: 70 * s, wallLeft: 0, wallNow: 31_536_000), 60)
        // an ordinary hour in a pocket, asleep
        XCTAssertEqual(TorReturn.secondsAway(monoLeft: 0, monoNow: 3_600 * s, wallLeft: 100, wallNow: 3_700), 3_600)
    }

    func testTheAppMeasuresTimeAwayThisWay() throws {
        let src = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/FoxyWebView.swift"), encoding: .utf8)
        guard let start = src.range(of: "@objc private func appBecameActive()") else { return XCTFail("appBecameActive not found") }
        let active = String(src[start.lowerBound...].prefix(6_000))
        XCTAssertTrue(active.contains("TorReturn.secondsAway("), "the time away the page is told comes from secondsAway")
        XCTAssertTrue(active.contains("CLOCK_MONOTONIC_RAW"), "on the clock that counts sleep")
        XCTAssertFalse(active.contains("max(0, Int(Date().timeIntervalSince"), "not the wall clock held at 0")
        XCTAssertTrue(active.contains("_resumed(\\(TorReturn.pageAway(wentAway: wentAway, away: away)))"),
                      "the page is told a real trip as one second at least")
        XCTAssertTrue(src.contains("static func coverOffAtOnce(wentAway: Bool, away: Int) -> Bool {\n        !wentAway\n    }"),
                      "the cover comes off at once only where Foxy never left")
        XCTAssertTrue(src.contains("backgroundedMono = clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)"), "the moment Foxy left, on that clock")
    }

    func testAnyRealTripLocksAndAFocusGivenBackDoesNot() {
        // half a second in the background, through the app switcher: the page is told 1, and locks
        let half = TorReturn.secondsAway(monoLeft: 0, monoNow: s / 2, wallLeft: 100, wallNow: 100.5)
        XCTAssertEqual(half, 0)
        XCTAssertEqual(TorReturn.pageAway(wentAway: true, away: half), 1, "a real trip under a second locks")
        XCTAssertEqual(TorReturn.pageAway(wentAway: true, away: 600), 600)
        // a Face ID prompt (or Control Center, the card's sheet): no background at all, told 0, which the page lets by
        XCTAssertEqual(TorReturn.pageAway(wentAway: false, away: 0), 0, "a focus taken and given back does not lock")
        XCTAssertEqual(TorReturn.secondsAway(monoLeft: 0, monoNow: s, wallLeft: 100, wallNow: 101), 1)
    }

    // MARK: Put away while the directory seed is laid down (review L1)

    func testPutAwayWhileTheSeedIsLaidDownStartsTorOffTheNetwork() {
        var s = TorReturn.SeedLaunch()
        XCTAssertFalse(s.putAway(), "no seed being laid down: nothing for the launch to note")
        s.began()
        XCTAssertTrue(s.putAway(), "put away in the window: Tor is parked though it has no thread")
        XCTAssertTrue(s.finished(), "the seed down with Foxy still away: Tor starts off the network")
        XCTAssertFalse(s.seeding)
        XCTAssertFalse(s.putAway(), "after the seed, backgrounding is TorService's ordinary path")
    }

    func testBackBeforeTheSeedIsDownStartsTorOnTheNetwork() {
        var s = TorReturn.SeedLaunch()
        s.began()
        XCTAssertFalse(s.cameBack(), "never away: nothing to unpark")
        XCTAssertTrue(s.putAway())
        XCTAssertTrue(s.cameBack(), "back within the window: unparked")
        XCTAssertFalse(s.finished(), "Foxy in front when the seed is down: Tor starts on the network")
    }

    /// TorService asks the rule where it decides: backgrounded parks in the window, resumed unparks, and the launch
    /// starts Tor with its network off when the seed finished away.
    func testTorServiceAsksTheSeedRule() throws {
        let src = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Tor/TorService.swift"), encoding: .utf8)
        XCTAssertTrue(src.contains("if thread == nil, seedLaunch.putAway() {\n            parked = true"), "backgrounded does not park in the seed window")
        XCTAssertTrue(src.contains("if seedLaunch.cameBack() { parked = false }"), "resumed does not unpark a return within the window")
        XCTAssertTrue(src.contains("launchTor(dir: dir, away: seedLaunch.finished())"), "the launch does not ask whether Foxy is away")
        XCTAssertTrue(src.contains("c.arguments.add(\"--DisableNetwork\")"), "Tor started away is not started off the network")
    }
}
