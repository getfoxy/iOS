import XCTest
#if canImport(FoxyTorReturn)
@testable import FoxyTorReturn
#else
@testable import Foxy
#endif

/// Build 4's Tor resilience items (Foxy/Tor/TorReturn.swift, and where TorService and Route ask those rules):
/// the control link and its recovery (REL-CONN-05), a move between networks (REL-CONN-08), zombie pluggable
/// transports (REL-CONN-19), directory info (REL-CONN-53), quicker polling and a return that does not hold the main
/// queue (PERF-APP-07), and an oversized microdescriptor journal (REL-CONN-07). The rules run here; TorService needs
/// Tor.framework, so where it asks them is read as source. Runs in FoxyTests and in tools/nativetests, as
/// TorReturnTests does.
final class TorResilienceTests: XCTestCase {

    private func source(_ path: String) throws -> String {
        try String(contentsOf: repoRoot().appendingPathComponent(path), encoding: .utf8)
    }

    /// The text of the function whose declaration starts with `head`, up to its closing brace at four spaces.
    private func body(_ src: String, _ head: String) -> String {
        guard let a = src.range(of: head) else { return "" }
        let rest = src[a.lowerBound...]
        guard let end = rest.range(of: "\n    }\n") else { return String(rest) }
        return String(rest[..<end.upperBound])
    }

    // MARK: REL-CONN-05: the control link

    func testOnlyAWholeCookieIsTaken() {
        XCTAssertEqual(TorReturn.cookieLength, 32)
        XCTAssertFalse(TorReturn.cookieComplete(nil))
        XCTAssertFalse(TorReturn.cookieComplete(Data()))
        XCTAssertFalse(TorReturn.cookieComplete(Data(count: 16)), "half written: read again")
        XCTAssertTrue(TorReturn.cookieComplete(Data(count: 32)))
        XCTAssertFalse(TorReturn.cookieComplete(Data(count: 33)))
    }

    func testARefusalIsTriedAgainTwiceOnAFreshCookie() {
        XCTAssertTrue(TorReturn.retriesRefusedAuth(refusedSoFar: 0))
        XCTAssertTrue(TorReturn.retriesRefusedAuth(refusedSoFar: 1))
        XCTAssertFalse(TorReturn.retriesRefusedAuth(refusedSoFar: 2), "then CANNOT CONNECT, as before")
        XCTAssertEqual(TorReturn.authRefusalWait, 0.5)
    }

    /// A link that did not connect is handed to the recovery in every build, never authenticated on; a recovery that
    /// does not start leaves nothing authenticating; a timeout while parked uses up no tries; a refusal reads the
    /// cookie again; the cookie is taken only whole.
    func testConnectControlHandsADeadLinkToTheRecoveryInEveryBuild() throws {
        let src = try source("Foxy/Tor/TorService.swift")
        let connect = body(src, "    private static func connectControl() {")
        guard let dead = connect.range(of: "            if !connected {"),
              let auth = connect.range(of: "ctrl.authenticate(with: cookie)") else {
            return XCTFail("connectControl's dead-link branch or its authentication is not where it was")
        }
        let branch = String(connect[dead.lowerBound..<auth.lowerBound])
        XCTAssertTrue(branch.contains("if !recoverControlListener() {") && branch.contains("authenticating = false"),
                      "a recovery that bails leaves the next connectControl free")
        XCTAssertTrue(branch.contains("\n                return\n            }"), "nothing more is done on a dead link")
        XCTAssertFalse(branch.contains("#if DEBUG"), "the return is not a debug build's only")
        XCTAssertTrue(connect.contains("TorReturn.cookieComplete(read)"), "only a whole cookie")
        XCTAssertTrue(connect.contains("TorReturn.pollDelay(attempt: attempt, cap: 0.25)"), "looked for at the quick pace")
        XCTAssertFalse(connect.contains("Thread.sleep(forTimeInterval: 0.5)"))
        XCTAssertTrue(connect.contains("TorReturn.retriesRefusedAuth(refusedSoFar: authRefusals)"), "a refusal is tried again")
        let recover = body(src, "    private static func recoverControlListener() -> Bool {")
        XCTAssertTrue(recover.contains("if recoveringControl { return true }"), "one already running owns the link")
        XCTAssertTrue(recover.contains("let t = thread, !t.isFinished else { return false }"), "a bail-out says so")
        let timedOut = body(src, "    private static func authenticationTimedOut(")
        guard let parked = timedOut.range(of: "guard !parked else {"), let tries = timedOut.range(of: "authTries += 1") else {
            return XCTFail("authenticationTimedOut no longer stops while parked")
        }
        XCTAssertLessThan(parked.lowerBound, tries.lowerBound, "no try is used up while Foxy is put away")
    }

    // MARK: PERF-APP-07: polling and the return

    func testThePollRampsFromAMomentToItsCap() {
        XCTAssertEqual(TorReturn.pollDelay(attempt: 0, cap: 0.25), 0, "looked for at once")
        XCTAssertEqual(TorReturn.pollDelay(attempt: 1, cap: 0.25), 0.025, accuracy: 1e-9)
        XCTAssertEqual(TorReturn.pollDelay(attempt: 2, cap: 0.25), 0.05, accuracy: 1e-9)
        XCTAssertEqual(TorReturn.pollDelay(attempt: 3, cap: 0.25), 0.1, accuracy: 1e-9)
        XCTAssertEqual(TorReturn.pollDelay(attempt: 4, cap: 0.25), 0.2, accuracy: 1e-9)
        XCTAssertEqual(TorReturn.pollDelay(attempt: 5, cap: 0.25), 0.25, accuracy: 1e-9)
        XCTAssertEqual(TorReturn.pollDelay(attempt: 500, cap: 1), 1, "never past its cap")
        // the SOCKS listener is still asked for about twenty seconds in all, as it was at a second each
        let src = (try? source("Foxy/Tor/TorService.swift")) ?? ""
        guard let m = src.range(of: "static let socksReads = "),
              let n = Int(src[m.upperBound...].prefix { $0.isNumber }) else { return XCTFail("socksReads not found") }
        let total = (1...n).reduce(0.0) { $0 + TorReturn.pollDelay(attempt: $1, cap: 1) }
        XCTAssertGreaterThan(total, 19)
        XCTAssertLessThan(total, 25)
    }

    /// The return's two loopback probes run off the main queue, together, each for 150 ms at most; and putting Foxy
    /// away calls a return still probing off.
    func testTheReturnProbesOffTheMainQueue() throws {
        let src = try source("Foxy/Tor/TorService.swift")
        let resumed = body(src, "    static func resumed(away given: TimeInterval")
        XCTAssertFalse(resumed.contains("socksListenerAnswers()"), "a probe on the main queue")
        XCTAssertFalse(resumed.contains("controlListenerAnswers()"), "a probe on the main queue")
        guard let gen = resumed.range(of: "resumeGen += 1"), let probe = resumed.range(of: "probeListeners { listenerUp, controlUp in"),
              let guardGen = resumed.range(of: "guard rg == resumeGen"),
              let unpark = resumed.range(of: "parked = false", range: guardGen.upperBound..<resumed.endIndex) else {
            return XCTFail("resumed no longer probes off the main queue")
        }
        XCTAssertLessThan(gen.lowerBound, probe.lowerBound)
        XCTAssertLessThan(probe.lowerBound, guardGen.lowerBound)
        XCTAssertLessThan(guardGen.lowerBound, unpark.lowerBound, "parked until the probes answer")
        /* Before the probes, Tor is unparked only by a return before the directory seed is down, when Tor has no thread to
         * probe (b4/launch's review L1, `seedLaunch.cameBack()` in the `thread != nil` guard): nothing else (the build-3
         * trunk's merge of b4/launch). */
        let early = String(resumed[..<probe.lowerBound])
        XCTAssertEqual(early.components(separatedBy: "parked = false").count,
                       early.components(separatedBy: "if seedLaunch.cameBack() { parked = false }").count,
                       "parked until the probes answer, but for a return before the seed is down")
        let probes = body(src, "    private static func probeListeners(")
        XCTAssertTrue(probes.contains("DispatchQueue.global(") && probes.contains("concurrentPerform(iterations: 2)")
                      && probes.contains("DispatchQueue.main.async { done("))
        XCTAssertTrue(src.contains("poll(&pfd, 1, Int32(TorReturn.probeWait * 1000))"))
        XCTAssertEqual(TorReturn.probeWait, 0.15)
        let away = body(src, "    static func backgrounded(")
        guard let off = away.range(of: "resumeGen += 1"), let early = away.range(of: "guard thread != nil, !parked") else {
            return XCTFail("putting Foxy away does not call off a return still probing")
        }
        XCTAssertLessThan(off.lowerBound, early.lowerBound, "even when parked already")
    }

    /// The connecting screen's hold after Tor is through: under half a second, where it was nearly a second and a half.
    func testTheGateHoldsUnderHalfASecondOnceThrough() throws {
        let gate = try source("Web/foxy-tor-gate.js")
        func ms(_ name: String) -> Int? {
            guard let r = gate.range(of: "var \(name) = ") else { return nil }
            return Int(gate[r.upperBound...].prefix { $0.isNumber })
        }
        guard let seal = ms("SEAL_MS"), let done = ms("DONE_MS"), let fade = ms("FADE_MS") else {
            return XCTFail("the gate's hold is not where it was")
        }
        XCTAssertLessThanOrEqual(seal + done + fade, 450)
        XCTAssertGreaterThan(fade, 0, "it still fades, rather than vanishing")
    }

    // MARK: REL-CONN-53: directory info

    func testOnlyAOneIsEnoughDirectoryInfo() {
        XCTAssertEqual(TorReturn.dirInfoAnswer(["1"]), true)
        XCTAssertEqual(TorReturn.dirInfoAnswer(["0"]), false)
        XCTAssertNil(TorReturn.dirInfoAnswer([]), "a timeout is not enough")
        XCTAssertNil(TorReturn.dirInfoAnswer([""]))
        XCTAssertNil(TorReturn.dirInfoAnswer(["yes"]))
    }

    func testDirectoryInfoIsNotAssumed() throws {
        let src = try source("Foxy/Tor/TorService.swift")
        XCTAssertTrue(src.contains("private static var dirInfo = false"), "not enough until Tor says so")
        XCTAssertFalse(src.contains("values.first != \"0\""), "a timeout read as enough")
        let ask = body(src, "    private static func askDirInfo(")
        XCTAssertTrue(ask.contains("TorReturn.dirInfoAnswer(values)") && ask.contains("TorReturn.dirInfoAsks"), "asked again on no answer")
    }

    // MARK: REL-CONN-08: a move between networks

    func testAMoveIsOneNetworkToAnother() {
        let wifi = "wifi|en0|gw-a", wifi2 = "wifi|en0|gw-b", cell = "cellular|pdp_ip0|", vpn = "wifi|utun4,en0|gw-a"
        XCTAssertTrue(TorReturn.isHandoff(wasKind: "wifi", nowKind: "cellular", wasPrint: wifi, nowPrint: cell), "Wi-Fi to cellular")
        XCTAssertTrue(TorReturn.isHandoff(wasKind: "cellular", nowKind: "wifi", wasPrint: cell, nowPrint: wifi), "and back")
        XCTAssertTrue(TorReturn.isHandoff(wasKind: "wifi", nowKind: "wifi", wasPrint: wifi, nowPrint: wifi2), "another Wi-Fi")
        XCTAssertTrue(TorReturn.isHandoff(wasKind: "wifi", nowKind: "wifi", wasPrint: wifi, nowPrint: vpn), "a VPN on")
        XCTAssertTrue(TorReturn.isHandoff(wasKind: "wifi", nowKind: "wifi", wasPrint: vpn, nowPrint: wifi), "a VPN off")
        XCTAssertFalse(TorReturn.isHandoff(wasKind: "wifi", nowKind: "wifi", wasPrint: wifi, nowPrint: wifi), "nothing changed")
        XCTAssertFalse(TorReturn.isHandoff(wasKind: "none", nowKind: "wifi", wasPrint: "", nowPrint: wifi), "the network back is not a move")
        XCTAssertFalse(TorReturn.isHandoff(wasKind: "wifi", nowKind: "none", wasPrint: wifi, nowPrint: ""), "nor is it going")
        XCTAssertFalse(TorReturn.isHandoff(wasKind: "unknown", nowKind: "wifi", wasPrint: "", nowPrint: wifi), "nor the first answer")
    }

    func testAMoveRestartsTorsConnectionsOnlyWithTorUpAndNoMoneyOut() {
        XCTAssertEqual(TorReturn.onHandoff(ready: true, parked: false, hasLink: true, moneyOut: false, waited: 0.5), .restart)
        XCTAssertEqual(TorReturn.onHandoff(ready: false, parked: false, hasLink: true, moneyOut: false, waited: 0.5), .nothing,
                       "a set-up running makes its own connections")
        XCTAssertEqual(TorReturn.onHandoff(ready: true, parked: true, hasLink: true, moneyOut: false, waited: 0.5), .nothing)
        XCTAssertEqual(TorReturn.onHandoff(ready: true, parked: false, hasLink: false, moneyOut: false, waited: 0.5), .nothing)
        XCTAssertEqual(TorReturn.onHandoff(ready: true, parked: false, hasLink: true, moneyOut: true, waited: 0.5), .wait, "money is not cut")
        XCTAssertEqual(TorReturn.onHandoff(ready: true, parked: false, hasLink: true, moneyOut: true, waited: 19), .wait)
        XCTAssertEqual(TorReturn.onHandoff(ready: true, parked: false, hasLink: true, moneyOut: true, waited: 60), .wait,
                       "past 20 s: still waiting while the money request may still answer (review L1)")
        XCTAssertEqual(TorReturn.onHandoff(ready: true, parked: false, hasLink: true, moneyOut: true, waited: 99), .wait)
        XCTAssertEqual(TorReturn.onHandoff(ready: true, parked: false, hasLink: true, moneyOut: true, waited: 100), .nothing,
                       "and never cut: past the longest money request it is left to the askings' own recovery")
        XCTAssertGreaterThanOrEqual(TorReturn.handoffMoneyWait, 100, "no shorter than a melt's own bridge timeout")
        XCTAssertEqual(TorReturn.onHandoff(ready: true, parked: false, hasLink: true, moneyOut: false, waited: 12), .restart,
                       "the money back in: now")
        XCTAssertEqual(TorReturn.handoffSettle, 0.5)
    }

    /// The path monitor tells Tor of a move, Tor acts on the main queue only, with the network off and on, never NEWNYM.
    func testAMoveIsWiredFromThePathToTor() throws {
        let route = try source("Foxy/Network/Route.swift")
        XCTAssertTrue(route.contains("var moved = TorReturn.isHandoff(wasKind: was, nowKind: now, wasPrint: wasPrint, nowPrint: fingerprint)"))
        XCTAssertTrue(route.contains("guard was != now || moved else { return }"))
        XCTAssertTrue(route.contains("TorService.networkWent(now != \"none\", handoff: moved, kindChanged: kindChanged)"))
        XCTAssertTrue(route.contains("path.gateways"), "another Wi-Fi is told apart by its gateway")
        let tor = try source("Foxy/Tor/TorService.swift")
        let went = body(tor, "    static func networkWent(")
        XCTAssertTrue(went.contains("DispatchQueue.main.async { networkChanged(have, handoff: handoff, kindChanged: kindChanged) }"))
        XCTAssertFalse(went.contains("blackout"), "blackout written on the path monitor's queue (FOXY-LOW-25)")
        let settled = body(tor, "    private static func handoffSettled(")
        XCTAssertTrue(settled.contains("TorReturn.onHandoff(") && settled.contains("moneyOut()") && settled.contains("nudge()"))
        XCTAssertTrue(settled.contains("Route.letJobsGo()"), "the jobs' kept connections are let go, none cut")
        XCTAssertFalse(settled.contains("NEWNYM"), "new circuits ride the same half-open guard connections")
        let bridge = try source("Foxy/Bridge/FoxyBridge.swift")
        XCTAssertTrue(bridge.contains("TorService.moneyOut = { [weak self] in self?.moneyOutOverTor ?? false }"))
    }

    // MARK: REL-CONN-19: no transport left running

    func testNoPluggableTransportIsLeftRunning() throws {
        let src = try source("Foxy/Tor/TorService.swift")
        XCTAssertFalse(src.contains("if transport != .direct { Bridges.stopAll() }"),
                       "after a switch to direct the guard let a transport from before run on")
        let switchTo = body(src, "    private static func switchTransport(to next: TorTransport) {")
        guard let stop = switchTo.range(of: "Bridges.stopAll()"), let start = switchTo.range(of: "transportSettings(next, dir: dir)") else {
            return XCTFail("switchTransport does not stop the transport before starting the next")
        }
        XCTAssertLessThan(stop.lowerBound, start.lowerBound)
        XCTAssertTrue(switchTo.contains("setUpGen += 1") && switchTo.contains("guard gen == setUpGen, !parked else { return }"),
                      "a switch is its own generation")
        XCTAssertTrue(body(src, "    private static func networkWentAway() {").contains("Bridges.stopAll()"), "nothing dials through a blackout")
        let rebuild = body(src, "    private static let rebuild: TorReturn.Rebuild = {")
        XCTAssertTrue(rebuild.contains("(c[0] == 250 && l.first == \"OK\")"), "NEWNYM takes only its own OK")
    }

    // MARK: REL-CONN-07: the microdescriptor journal

    private func tempDir() throws -> URL {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("foxy-tor-heal-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: dir) }
        return dir
    }

    func testAnOversizedJournalIsThrownAwayAndTheGuardsKept() throws {
        let dir = try tempDir()
        let state = Data("Guard in=default rsa_id=ABCDEF sampled_on=2026-10-01T00:00:00\n".utf8)
        try state.write(to: dir.appendingPathComponent("state"))
        try Data(repeating: 7, count: 4096).write(to: dir.appendingPathComponent("cached-microdescs"))
        try Data(repeating: 9, count: 2048).write(to: dir.appendingPathComponent("cached-microdescs.new"))
        // the rule's own limit is 16 MB; a small one here stands for it
        XCTAssertNil(TorReturn.healMicrodescJournal(in: dir, most: 4096), "under the limit: kept")
        XCTAssertTrue(FileManager.default.fileExists(atPath: dir.appendingPathComponent("cached-microdescs.new").path))
        XCTAssertEqual(TorReturn.healMicrodescJournal(in: dir, most: 1024), 2048)
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.appendingPathComponent("cached-microdescs.new").path))
        XCTAssertEqual(try Data(contentsOf: dir.appendingPathComponent("state")), state, "the guards, byte for byte")
        XCTAssertTrue(FileManager.default.fileExists(atPath: dir.appendingPathComponent("cached-microdescs").path))
        XCTAssertNil(TorReturn.healMicrodescJournal(in: dir, most: 1024), "nothing there: nothing done")
        XCTAssertEqual(TorReturn.journalMost, 16 * 1024 * 1024)
    }

    func testTheJournalIsLookedAtBeforeTorStarts() throws {
        let src = try source("Foxy/Tor/TorService.swift")
        let launch = body(src, "    private static func launch() {")
        /* Tor itself starts in launchTor, once the directory seed is down (b4/launch, PERF-APP-01): the journal is looked at
         * in launch, before the seed and before launchTor is reached (the build-3 trunk's merge of b4/launch). */
        guard let heal = launch.range(of: "TorReturn.healMicrodescJournal(in: dir)"), let seed = launch.range(of: "seedLaunch.began()"),
              let start = launch.range(of: "launchTor(dir: dir") else {
            return XCTFail("launch no longer looks at the journal")
        }
        XCTAssertLessThan(heal.lowerBound, seed.lowerBound)
        XCTAssertLessThan(heal.lowerBound, start.lowerBound)
        XCTAssertTrue(body(src, "    private static func launchTor(dir: URL").contains("t.start()"), "Tor starts in launchTor")
    }

    // MARK: Review fixes (2026-11-26)

    /// M2: only the interface in use (and a VPN's tunnels) identify the network, so cellular coming and going under
    /// Wi-Fi is not a move; another Wi-Fi's gateway, or a VPN, still is.
    func testCellularComingAndGoingUnderWiFiIsNotAMove() {
        let wifi = TorReturn.PathInterface(name: "en0", kind: "wifi", tunnel: false)
        let cell = TorReturn.PathInterface(name: "pdp_ip0", kind: "cellular", tunnel: false)
        let vpn = TorReturn.PathInterface(name: "utun4", kind: "other", tunnel: true)
        let onWifi = TorReturn.pathFingerprint(kind: "wifi", interfaces: [wifi], gateways: ["192.168.1.1:0"])
        let cellToo = TorReturn.pathFingerprint(kind: "wifi", interfaces: [wifi, cell], gateways: ["192.168.1.1:0"])
        XCTAssertEqual(onWifi, cellToo, "cellular data on or off under Wi-Fi")
        XCTAssertFalse(TorReturn.isHandoff(wasKind: "wifi", nowKind: "wifi", wasPrint: onWifi, nowPrint: cellToo))
        let gatewaysReordered = TorReturn.pathFingerprint(kind: "wifi", interfaces: [wifi, cell], gateways: ["fe80::1", "192.168.1.1:0"])
        XCTAssertEqual(gatewaysReordered, TorReturn.pathFingerprint(kind: "wifi", interfaces: [wifi], gateways: ["192.168.1.1:0", "fe80::1"]))
        let otherWifi = TorReturn.pathFingerprint(kind: "wifi", interfaces: [wifi], gateways: ["10.0.0.1:0"])
        XCTAssertTrue(TorReturn.isHandoff(wasKind: "wifi", nowKind: "wifi", wasPrint: onWifi, nowPrint: otherWifi), "another Wi-Fi")
        let withVpn = TorReturn.pathFingerprint(kind: "wifi", interfaces: [vpn, wifi, cell], gateways: ["192.168.1.1:0"])
        XCTAssertTrue(TorReturn.isHandoff(wasKind: "wifi", nowKind: "wifi", wasPrint: onWifi, nowPrint: withVpn), "a VPN on")
        let route = (try? source("Foxy/Network/Route.swift")) ?? ""
        XCTAssertTrue(route.contains("TorReturn.pathFingerprint("), "Route builds the fingerprint by the rule")
        XCTAssertFalse(route.contains("path.availableInterfaces.map { $0.name }.joined"), "every available interface again")
    }

    /// M2: a second restart for a move of the same kind waits 30 s; a change of kind does not. N2: it waits, it is not
    /// dropped: a move inside the cool-down is put off to its end.
    func testMovesOfTheSameKindRestartAtMostEveryThirtySeconds() throws {
        XCTAssertEqual(TorReturn.handoffCoolDown, 30)
        XCTAssertEqual(TorReturn.onHandoff(ready: true, parked: false, hasLink: true, moneyOut: false, waited: 0.5,
                                           kindChanged: false, sinceLastRestart: 10), .later(20))
        XCTAssertEqual(TorReturn.onHandoff(ready: true, parked: false, hasLink: true, moneyOut: false, waited: 0.5,
                                           kindChanged: false, sinceLastRestart: 30), .restart)
        XCTAssertEqual(TorReturn.onHandoff(ready: true, parked: false, hasLink: true, moneyOut: false, waited: 0.5,
                                           kindChanged: true, sinceLastRestart: 10), .restart, "Wi-Fi to cellular whatever the time")
        XCTAssertEqual(TorReturn.onHandoff(ready: true, parked: false, hasLink: true, moneyOut: false, waited: 0.5,
                                           kindChanged: false, sinceLastRestart: nil), .restart)
        let tor = try source("Foxy/Tor/TorService.swift")
        let settled = body(tor, "    private static func handoffSettled(")
        XCTAssertTrue(settled.contains("sinceLastRestart: handoffRestartAt") && settled.contains("handoffRestartAt = ProcessInfo.processInfo.systemUptime"))
    }

    /// LOW 6 (review of b4/tor-lows): the cool-down is time since start-up, as its wait is (`DispatchTime`), never the wall
    /// clock: set back, `since` came out negative and the move was put off again every 30 s until the clock caught up.
    func testTheCoolDownIsTimedSinceStartUpNotByTheWallClock() throws {
        let tor = try source("Foxy/Tor/TorService.swift")
        XCTAssertTrue(tor.contains("private static var handoffRestartAt: TimeInterval?"), "kept as time since start-up")
        let settled = body(tor, "    private static func handoffSettled(")
        XCTAssertTrue(settled.contains("sinceLastRestart: handoffRestartAt.map { ProcessInfo.processInfo.systemUptime - $0 }"))
        XCTAssertTrue(settled.contains("handoffRestartAt = ProcessInfo.processInfo.systemUptime"))
        XCTAssertFalse(settled.contains("handoffRestartAt = Date()"), "not the wall clock")
        XCTAssertFalse(settled.contains("Date().timeIntervalSince($0)"), "not the wall clock")
    }

    /// N2 (round 2): Wi-Fi A, then B, then C inside the cool-down: C is not dropped but acted on once the cool-down ends,
    /// by the same rules then (money out still waits; a later move replaces it); a Tor not up has nothing put off.
    func testAMoveInsideTheCoolDownIsPutOffNotDropped() throws {
        XCTAssertEqual(TorReturn.onHandoff(ready: true, parked: false, hasLink: true, moneyOut: false, waited: 0.5,
                                           kindChanged: false, sinceLastRestart: 0), .later(30))
        XCTAssertEqual(TorReturn.onHandoff(ready: true, parked: false, hasLink: true, moneyOut: true, waited: 0.5,
                                           kindChanged: false, sinceLastRestart: 29.5), .later(0.5), "the cool-down first, then the money")
        XCTAssertEqual(TorReturn.onHandoff(ready: false, parked: false, hasLink: true, moneyOut: false, waited: 0.5,
                                           kindChanged: false, sinceLastRestart: 10), .nothing)
        XCTAssertEqual(TorReturn.onHandoff(ready: true, parked: true, hasLink: true, moneyOut: false, waited: 0.5,
                                           kindChanged: false, sinceLastRestart: 10), .nothing)
        let tor = try source("Foxy/Tor/TorService.swift")
        let settled = body(tor, "    private static func handoffSettled(")
        guard let later = settled.range(of: "case .later(let wait):") else { return XCTFail("a move put off is not handled") }
        let rest = settled[later.upperBound...]
        XCTAssertTrue(rest.contains("DispatchQueue.main.asyncAfter(deadline: .now() + wait)"), "asked again when the cool-down ends")
        XCTAssertTrue(rest.contains("handoffSettled(hg, began: Date(), first: false, kindChanged: kindChanged)"),
                      "the same move (a later one replaces it), its money wait counted from then")
        XCTAssertFalse(settled.contains("within \\(Int(TorReturn.handoffCoolDown))s of the last restart; left as it is"), "no longer dropped")
    }

    /// L5: Wi-Fi to none to cellular inside 1.5 s is a move; a longer gap is the network coming back.
    func testAMoveThroughAShortGapIsAMove() throws {
        XCTAssertTrue(TorReturn.isHandoffAcrossGap(lastKind: "wifi", lastPrint: "wifi|en0|g", nowKind: "cellular",
                                                   nowPrint: "cellular|pdp_ip0|", gap: 0.8))
        XCTAssertFalse(TorReturn.isHandoffAcrossGap(lastKind: "wifi", lastPrint: "wifi|en0|g", nowKind: "cellular",
                                                    nowPrint: "cellular|pdp_ip0|", gap: 1.5), "past the gap Tor went off the network")
        XCTAssertFalse(TorReturn.isHandoffAcrossGap(lastKind: "wifi", lastPrint: "wifi|en0|g", nowKind: "wifi",
                                                    nowPrint: "wifi|en0|g", gap: 0.3), "the same network back")
        XCTAssertFalse(TorReturn.isHandoffAcrossGap(lastKind: "", lastPrint: "", nowKind: "wifi", nowPrint: "wifi|en0|g", gap: 0.3))
        let route = try source("Foxy/Network/Route.swift")
        XCTAssertTrue(route.contains("TorReturn.isHandoffAcrossGap(lastKind: lastKind"))
    }

    /// M3: a circuit up and no directory info asks for it again whenever the deadline extends, so it cannot stay false.
    func testTheDeadlineAsksForDirectoryInfoAgain() throws {
        let tor = try source("Foxy/Tor/TorService.swift")
        let expired = body(tor, "    private static func deadlineExpired() {")
        guard let branch = expired.range(of: "if circuitUp && !dirInfo {"),
              let ask = expired.range(of: "askDirInfo(ctrl)", range: branch.upperBound..<expired.endIndex) else {
            return XCTFail("deadlineExpired no longer asks for directory info again")
        }
        XCTAssertLessThan(expired.distance(from: branch.upperBound, to: ask.lowerBound), 600, "inside that branch")
    }

    /// M1: Tor's network off and on forgets the directory info and asks for it ("1" only). Pinned here so the merge with
    /// b32/ios-native's nudge (which had `dirInfo = true` and `!= "0"`) cannot put them back unnoticed.
    func testANudgeForgetsDirectoryInfoAndAsksAgain() throws {
        let tor = try source("Foxy/Tor/TorService.swift")
        let nudge = body(tor, "    private static func nudge() {")
        XCTAssertTrue(nudge.contains("dirInfo = false"))
        XCTAssertTrue(nudge.contains("askDirInfo(ctrl)"))
        XCTAssertFalse(nudge.contains("dirInfo = true"))
        XCTAssertFalse(nudge.contains("!= \"0\""))
    }

    /// L3: the refusal count starts over on every way out, and a refusal while put away is not CANNOT CONNECT.
    func testARefusalWhileParkedIsQuietAndTheCountStartsOver() throws {
        let tor = try source("Foxy/Tor/TorService.swift")
        XCTAssertTrue(body(tor, "    private static func fail() {").contains("authRefusals = 0"))
        XCTAssertTrue(body(tor, "    static func setUp(_ reason: String").contains("if !continuing { authRefusals = 0 }"))
        let connect = body(tor, "    private static func connectControl() {")
        guard let parked = connect.range(of: "control authentication refused while Foxy is put away"),
              let failAt = connect.range(of: "print(\"[foxy] tor: control authentication refused\")") else {
            return XCTFail("a refusal while parked is not handled")
        }
        XCTAssertLessThan(parked.lowerBound, failAt.lowerBound, "parked is answered before fail()")
    }

    /// L2: deliveries count as money out, and a money request is counted before it leaves, not a main-queue hop later.
    func testDeliveriesAndMoneyAreCountedBeforeTheyLeave() throws {
        let bridge = try source("Foxy/Bridge/FoxyBridge.swift")
        guard let sync = bridge.range(of: "outOverTor.exchange { $0.union([id]) }"),
              let hop = bridge.range(of: "DispatchQueue.main.async { self.moneyInFlight.insert(id) }") else {
            return XCTFail("a money request is not counted at once")
        }
        XCTAssertLessThan(sync.lowerBound, hop.lowerBound)
        XCTAssertTrue(bridge.contains("self.outOverTor.exchange { $0.subtracting([id]) }"), "let go of on its answer")
        let delivery = try source("Foxy/Bridge/FoxyBridge+Delivery.swift")
        XCTAssertTrue(delivery.contains("func handleOnionPost(id: String, body: [String: Any]) {\n        outOverTor.exchange"),
                      "an onion post, which asks nothing first, from the top")
    }

    /// N1 (round 2): a Nostr send and an https post count as money out only once they leave, after the alert a new
    /// relay or website gets is answered: an alert left open held moves between networks (up to 100 s) and stage-2 nudges.
    func testADeliveryCountsOnlyOnceItsAlertIsAnswered() throws {
        let delivery = try source("Foxy/Bridge/FoxyBridge+Delivery.swift")
        // an https post: nothing counted in its handler, which asks first; only in `postPayment`, below
        XCTAssertFalse(body(delivery, "    func handleHttpsPost(id: String, body: [String: Any]) {").contains("outOverTor.exchange"),
                       "an https post counts before its alert")
        // a Nostr send: nothing counted before `go`, which runs only once the relay is allowed (at once where none is asked about)
        let nostr = body(delivery, "    func handleNostrSend(id: String, body: [String: Any]) {")
        guard let go = nostr.range(of: "let go: ([String]) -> Void = { [weak self] relays in") else { return XCTFail("no `go` in handleNostrSend") }
        XCTAssertFalse(nostr[..<go.lowerBound].contains("outOverTor.exchange"), "a Nostr send counts before its alert")
        guard let count = nostr.range(of: "self?.outOverTor.exchange { $0.union([id]) }"),
              let send = nostr.range(of: "NostrDelivery.send(payload:") else { return XCTFail("a Nostr send is not counted as it leaves") }
        XCTAssertTrue(go.upperBound <= count.lowerBound && count.upperBound <= send.lowerBound, "counted in `go`, before the send")
        let post = body(delivery, "    private func postPayment(id: String, request: URLRequest, url: URL, host: String) {")
        guard let pCount = post.range(of: "outOverTor.exchange { $0.union([id]) }"),
              let start = post.range(of: "Route.start(request") else { return XCTFail("an https post is not counted as it leaves") }
        XCTAssertLessThan(pCount.lowerBound, start.lowerBound)
    }
}
