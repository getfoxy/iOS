import XCTest

/// Build 3's fixes from the red team of 2026-11-23 (REPORT-POSTFIX) that live in native code needing a phone, Bluetooth, the
/// camera or Tor to run (TapLink, the bridge, the web view, the scanners, TorService). Read from the sources, as
/// RedTeamLowsSourceTests reads them; what each does is said in the comment beside it in the source.
final class RedTeamPostfixSourceTests: XCTestCase {
    private func source(_ path: String) throws -> String {
        try String(contentsOf: repoRoot().appendingPathComponent(path), encoding: .utf8)
    }

    /// The function or block that begins with `signature`, to its closing brace at the same indent.
    private func body(_ src: String, _ signature: String, indent: String = "    ") -> String {
        guard let start = src.range(of: signature) else { return "" }
        let rest = src[start.lowerBound...]
        guard let end = rest.range(of: "\n" + indent + "}\n") else { return String(rest) }
        return String(rest[..<end.upperBound])
    }

    // MARK: TapLink (TAP.md)

    /// P2 `personWait`: a person asked on the other phone who never answers ends the send as lost and lets the link go;
    /// `retry`, a no-op while linked, is only for a link not made yet.
    func testAPersonNeverAnsweringEndsTheSendAndLetsTheLinkGo() throws {
        let src = try source("Foxy/Bluetooth/TapLink.swift")
        XCTAssertTrue(src.contains("withTimeInterval: Self.personWait,") && src.contains("self?.personNeverCame()"))
        XCTAssertFalse(src.contains("self?.retry(\"they never came back from asking a person\")"))
        let gaveUp = body(src, "    private func personNeverCame() {")
        XCTAssertTrue(gaveUp.contains("guard linked else { retry("), gaveUp)
        XCTAssertTrue(gaveUp.contains("if sendDone != nil { finishSend(.lost("))
        XCTAssertTrue(gaveUp.contains("manager?.cancelPeripheralConnection(t)"))
    }

    /// External audit 2026-11-23 (post-link `.stop`): a message the session refuses once linked ends a waiting send as lost
    /// and lets the link go. `retry` does nothing on a link, so the send waited its forty seconds on a link that could no
    /// longer read anything.
    func testAStopOnALinkEndsTheSendAndLetsTheLinkGo() throws {
        let src = try source("Foxy/Bluetooth/TapLink.swift")
        guard let at = src.range(of: "            case .stop(let why):\n                made.stopped(why)\n") else {
            return XCTFail("the payer's .stop")
        }
        let stop = String(src[at.upperBound...].prefix(1200))
        guard let linkedAt = stop.range(of: "if linked {"), let retryAt = stop.range(of: "retry(why)") else {
            return XCTFail(stop)
        }
        let onLink = String(stop[linkedAt.upperBound..<retryAt.lowerBound])
        XCTAssertTrue(onLink.contains("if sendDone != nil { finishSend(.lost("), onLink)
        XCTAssertTrue(onLink.contains("manager?.cancelPeripheralConnection(t)"), onLink)
        XCTAssertTrue(onLink.contains("} else {"), "retry only off a link: \(onLink)")
    }

    /// External audit 2026-11-23 (TAP-H1): the price card is a person deciding before any payment. Only one heard after the
    /// payment went starts the person clock and the once-only guard; one before it only says so to the page.
    func testAPersonDecidingBeforeThePaymentDoesNotStartThePersonClock() throws {
        let src = try source("Foxy/Bluetooth/TapLink.swift")
        guard let at = src.range(of: "            case .asking:\n") else { return XCTFail("the payer's .asking") }
        let asking = String(src[at.upperBound...].prefix(2000))
        guard let early = asking.range(of: "guard paymentSent else {"),
              let once = asking.range(of: "guard !waitingOnPerson else {") else { return XCTFail(asking) }
        XCTAssertLessThan(early.lowerBound, once.lowerBound)
        let before = String(asking[early.upperBound..<once.lowerBound])
        XCTAssertTrue(before.contains("onStage(.asking)") && before.contains("break"), before)
    }

    /// `sealResult`'s stale path touches the clock and the answer only when the clock is that stale session's own.
    func testAStaleAnswerLeavesTheCurrentSessionsClockAlone() throws {
        let src = try source("Foxy/Bluetooth/TapLink.swift")
        let seal = body(src, "    private func sealResult(_ code: Int, _ why: String, heard: ObjectIdentifier? = nil, from: UUID? = nil) {")
        guard let stale = seal.range(of: "if let heard, !TapPlace.answerGoesTo("),
              let clock = seal.range(of: "resultTimer?.invalidate(); resultTimer = nil\n        guard let made = session") else {
            return XCTFail("sealResult's order: \(seal.prefix(400))")
        }
        XCTAssertLessThan(stale.lowerBound, clock.lowerBound, "the stale check comes before the clock is stopped")
        let path = String(seal[stale.lowerBound..<clock.lowerBound])
        XCTAssertTrue(path.contains("if clockFor == heard {"), path)
        XCTAssertTrue(src.contains("clockFor = heard\n                    resultTimer = Timer.scheduledTimer(withTimeInterval: Self.resultWait,"))
    }

    /// `sendAsking`'s clock answers to its own session and payer, as the payment's does.
    func testTheAskingClockAnswersItsOwnSession() throws {
        let src = try source("Foxy/Bluetooth/TapLink.swift")
        let asking = body(src, "    func sendAsking() -> Bool {")
        XCTAssertTrue(asking.contains("let heard = ObjectIdentifier(made), heardFrom = talkingTo"))
        XCTAssertTrue(asking.contains("self?.sealResult(504, \"They did not answer in time.\", heard: heard, from: heardFrom)"))
    }

    /// P2 `stop(whenIdle:)`: a stop while a person is asked (M9 sent) waits the asking clock, not the payment's 27 s.
    func testAStopWaitsTheAskingClockOnceAPersonIsAsked() throws {
        let src = try source("Foxy/Bluetooth/TapLink.swift")
        let stop = body(src, "    func stop(whenIdle: (() -> Void)? = nil) -> Bool {")
        XCTAssertTrue(stop.contains(".now() + (askingSent ? Self.askingWait : Self.resultWait) + 2"), stop)
        XCTAssertTrue(body(src, "    func sendAsking() -> Bool {").contains("askingSent = true"))
    }

    // MARK: The lock (NATIVE.md)

    /// F8: a share or export sheet asked for before a trip to the background is not presented after it: the generation is
    /// taken before the async, and the block refuses unless Foxy is active and the generation unchanged, answering "cancelled".
    func testASheetAskedBeforeTheBackgroundIsNeverPresentedAfterIt() throws {
        let src = try source("Foxy/Bridge/FoxyBridge.swift")
        XCTAssertTrue(body(src, "    func closeForBackground() {").contains("backgroundGen += 1"))
        for signature in ["    private func presentShare(id: String, text: String) {",
                          "    private func presentTextExport(id: String, text: String, label: String) {"] {
            let b = body(src, signature)
            guard let gen = b.range(of: "let gen = backgroundGen\n        DispatchQueue.main.async {"),
                  let guardAt = b.range(of: "guard UIApplication.shared.applicationState == .active, gen == self.backgroundGen else {"),
                  let present = b.range(of: "presenter.present(sheet, animated: true)") else {
                return XCTFail("\(signature): \(b.prefix(300))")
            }
            XCTAssertLessThan(gen.lowerBound, guardAt.lowerBound)
            XCTAssertLessThan(guardAt.lowerBound, present.lowerBound)
            XCTAssertTrue(b[guardAt.upperBound...].prefix(260).contains("self.resolve(id: id, text: \"cancelled\", error: nil)"), signature)
        }
        // the export's file is written only after the check, so a refused one leaves none behind
        let export = body(src, "    private func presentTextExport(id: String, text: String, label: String) {")
        if let check = export.range(of: "gen == self.backgroundGen"), let write = export.range(of: "TextExport.write(") {
            XCTAssertLessThan(check.lowerBound, write.lowerBound)
        } else { XCTFail("no check or write") }
    }

    /// LOCK-H2/H3b: going to the background took the paste button away. There is none to take now (the keeper, 2026-11-24):
    /// nothing of a paste control is left for the background to close.
    func testThePasteButtonGoesWithTheBackgroundAndALateCheckPlacesNone() throws {
        let src = try source("Foxy/Bridge/FoxyBridge.swift")
        let close = body(src, "    func closeForBackground() {")
        XCTAssertFalse(close.isEmpty)
        XCTAssertFalse(src.contains("pasteHost") || src.contains("pasteGen") || src.contains("startPasteControl"))
    }

    // MARK: Inboxes

    /// P2 NostrInbox `close()`: an open still waiting (one relay at a time, or every relay at once) is answered no, once, on
    /// the next turn; and `answerInboxOpen` hands the page an onion only while it is still the one the request is paid to.
    func testAClosedInboxAnswersItsOpenAndAStaleOnionIsNotHandedOver() throws {
        let nostr = try source("Foxy/Nostr/NostrInbox.swift")
        let close = body(nostr, "    func close() {")
        XCTAssertTrue(close.contains("let waiting = answer ?? manyAnswer") && close.contains("manyAnswer = nil")
                      && close.contains("if let waiting { DispatchQueue.main.async { waiting(false) } }"), close)
        let open = body(nostr, "    func open(_ done: @escaping (Bool) -> Void) {")
        XCTAssertTrue(open.contains("manyAnswer = done") && open.contains("let waiting = self.manyAnswer"), "every relay's report goes through the one answer")
        XCTAssertFalse(open.contains("var answered = false"))
        let delivery = try source("Foxy/Bridge/FoxyBridge+Delivery.swift")
        let answer = body(delivery, "    private func answerInboxOpen(id: String, onion: String?, of onionInbox: OnionInbox? = nil) {")
        XCTAssertTrue(answer.contains("if let onionInbox, self.inbox !== onionInbox || !onionInbox.isOpen {"), answer)
        XCTAssertEqual(delivery.components(separatedBy: "answerInboxOpen(id: id, onion: url.absoluteString, of: ").count, 4, "every caller names its inbox")
    }

    // MARK: The camera and the alerts

    /// LOCK-H2/H3c: the full-screen scanner starts and stops its session on one serial queue, and stops it always, so a
    /// cancel while the start is still under way does not leave the camera on; no session is set up once it has finished.
    func testTheScannerAlwaysStopsItsCameraOnTheStartsQueue() throws {
        let src = try source("Foxy/Scanner/QRScannerViewController.swift")
        /* PERF-APP-09: the session is set up as one change on that same queue, then started there, after the commit */
        let set = body(src, "    private func configure() {")
        guard let queued = set.range(of: "sessionQueue.async { [weak self] in"), let commit = set.range(of: "self.session.commitConfiguration()\n\n"),
              let start = set.range(of: "self.session.startRunning()") else { return XCTFail(set) }
        XCTAssertLessThan(queued.lowerBound, commit.lowerBound)
        XCTAssertLessThan(commit.lowerBound, start.lowerBound)
        XCTAssertTrue(set.contains("self.session.beginConfiguration()") && set.contains("output.setMetadataObjectsDelegate(self, queue: self.decodeQueue)"), set)
        let finish = body(src, "    private func finish(_ result: Result<String, Error>, animated: Bool = true) {")
        XCTAssertTrue(finish.contains("sessionQueue.async { self.session.stopRunning() }"), finish)
        XCTAssertFalse(finish.contains("if session.isRunning"))
        XCTAssertFalse(src.contains("DispatchQueue.global(qos: .userInitiated).async { self.session"))
        XCTAssertTrue(body(src, "    private func configure() {").contains("guard !finished else { return }"))
    }

    /// P2 LiveScanner: set up only once the camera's input is in (a first set-up that failed is tried again), and what is
    /// wanted is read on the work queue behind a lock.
    func testTheLivePaneIsSetUpAgainAfterAFailureAndItsWishIsLocked() throws {
        let src = try source("Foxy/Scanner/LiveScanner.swift")
        let configure = body(src, "    private func configure() {")
        /* PERF-APP-09: the input goes in on `work`; one the session will not take sets `configured` back, so the next pane
         * sets up again, and the preview made for it goes */
        guard let device = configure.range(of: "let input = try? AVCaptureDeviceInput(device: device) else"),
              let set = configure.range(of: "configured = true"),
              let refused = configure.range(of: "guard self.session.canAddInput(input) else {"),
              let again = configure.range(of: "self.configured = false"),
              let input = configure.range(of: "self.session.addInput(input)") else {
            return XCTFail(configure)
        }
        XCTAssertLessThan(device.lowerBound, set.lowerBound)
        XCTAssertLessThan(refused.lowerBound, again.lowerBound)
        XCTAssertLessThan(again.lowerBound, input.lowerBound)
        XCTAssertTrue(configure.contains("output.setMetadataObjectsDelegate(self, queue: self.decode)"), configure)
        XCTAssertTrue(src.contains("private let wantedLock = NSLock()") && src.contains("get { wantedLock.lock(); defer { wantedLock.unlock() }; return wantedValue }"))
    }

    /// LOCK-H2/H3a: the alerts going down for the background go at once, with no animation over the lock.
    func testAlertsCancelledForTheBackgroundGoDownAtOnce() throws {
        let src = try source("Foxy/Bridge/NativePrompts.swift")
        XCTAssertTrue(body(src, "    func cancelAll() {").contains("(shown.dismissAtOnce ?? shown.dismiss)()"))
        XCTAssertTrue(src.contains("alert.dismiss(animated: false)"))
    }

    // MARK: The web view

    /// The cover's 4 s backstop takes away only the cover of its own return, and the store's 0.5 s retry is only its own launch's.
    func testTheCoversBackstopAndTheStoresRetryAreTheirOwnRunsOnly() throws {
        let src = try source("Foxy/FoxyWebView.swift")
        XCTAssertTrue(src.contains("""
                    let run = parkRun
                    DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in
                        guard let self, run == self.parkRun else { return }
                        self.removeCover()
        """))
        let open = body(src, "    private func openStore() {")
        guard let wait = open.range(of: "case .wait:") else { return XCTFail("no wait") }
        XCTAssertTrue(open[wait.upperBound...].prefix(500).contains("guard let self, run == self.storeRun else { return }"), String(open[wait.upperBound...].prefix(500)))
        XCTAssertFalse(src.contains("asyncAfter(deadline: .now() + 0.5) { [weak self] in self?.openStore() }"))
    }

    // MARK: Tor

    /// P2 TorService: a control link made again while Foxy is put away keeps Tor off the network and leaves the set-up for the
    /// return; a set-up on a link clears what waited for one; a set-up with the network there is off for a blackout no longer;
    /// and an Orbot change during a set-up runs the set-up again instead of applying the old transport under it.
    func testTorStaysOffWhilePutAwayAndASetUpRunsWithOrbotAsItIs() throws {
        let src = try source("Foxy/Tor/TorService.swift")
        XCTAssertTrue(src.contains("setConf(ctrl, [\"DisableNetwork=1\"], timeout: 4) { _, _ in }\n                    } else {"), "parked: off on the link")
        let setUp = body(src, "    static func setUp(_ reason: String, returning: Bool = false, continuing: Bool = false) {")
        guard let link = setUp.range(of: "guard let ctrl = controller else {"), let clear = setUp.range(of: "        setUpPending = false\n"),
              let blackout = setUp.range(of: "if !Route.hasNetwork {"), let off = setUp.range(of: "        offForBlackout = false\n") else {
            return XCTFail("setUp: \(setUp.prefix(300))")
        }
        XCTAssertLessThan(link.lowerBound, clear.lowerBound)
        XCTAssertLessThan(blackout.lowerBound, off.lowerBound)
        let reapply = body(src, "    private static func reapply() {")
        XCTAssertTrue(reapply.contains("if !ready, deadline != nil, !parked {\n            let wasTried = tried\n            keepClock = true\n            setUp(\"Orbot changed\", continuing: true)\n            tried.formUnion(wasTried)\n            return\n        }"), reapply)
    }

    /// External audit 2026-11-23, B3-H10 part 1: Foxy put away while the control link is being made again is parked all the
    /// same (the early return on no controller left `parked` false, the deadline armed and the set-up owed), and a link that
    /// connects while parked is switched off before anything else: no Orbot change and no set-up runs on it until the return.
    func testPutAwayWithNoControlLinkStillParks() throws {
        let src = try source("Foxy/Tor/TorService.swift")
        let away = body(src, "    static func backgrounded(_ done: @escaping () -> Void) {")
        // (the seed window's parking above the guard is review L1's, TorReturnTests: this is the running Tor's)
        guard let first = away.range(of: "guard thread != nil, !parked else { done(); return }"),
              let park = away.range(of: "parked = true", range: first.upperBound..<away.endIndex),
              let link = away.range(of: "guard let ctrl = controller else {") else {
            return XCTFail("backgrounded: \(away.prefix(500))")
        }
        XCTAssertLessThan(first.lowerBound, park.lowerBound)
        XCTAssertLessThan(park.lowerBound, link.lowerBound, "parked before the link is looked for")
        let parking = String(away[park.lowerBound..<link.lowerBound])
        for step in ["setUpGen += 1", "keepClock = false", "stallOff()", "deadline?.cancel()", "deadline = nil", "ready = false"] {
            XCTAssertTrue(parking.contains(step), "\(step) before the link: \(parking)")
        }
        XCTAssertFalse(parking.contains("setUpPending = false"), "a set-up owed for a link not made yet stays owed for the return")
        guard let up = src.range(of: "                    watchForStall()\n") else { return XCTFail("connectControl") }
        let after = String(src[up.upperBound...].prefix(1800))
        guard let parkedAt = after.range(of: "if parked {"), let orbot = after.range(of: "if orbotPending {"),
              let pending = after.range(of: "if setUpPending {") else { return XCTFail(after) }
        XCTAssertLessThan(parkedAt.lowerBound, orbot.lowerBound, "parked is asked before an Orbot change is applied")
        XCTAssertLessThan(parkedAt.lowerBound, pending.lowerBound, "and before a set-up runs")
    }

    /// External audit 2026-11-23 (recoverControlListener): the torrc a recovery writes keeps Tor off the network through the
    /// reload. SIGHUP reloads the launch's command line and turns the network on, so with only ControlSocket in it Tor dialled
    /// relays directly with the launch-time transport (a bridge or Orbot bypass chosen since dropped) until the set-up ran.
    func testARecoveryReloadComesUpOffTheNetwork() throws {
        let src = try source("Foxy/Tor/TorService.swift")
        let recover = body(src, "    private static func recoverControlListener(")
        XCTAssertTrue(recover.contains("try Data(\"ControlSocket \\(socket.path)\\nDisableNetwork 1\\n\".utf8).write(to: recoveryTorrc(dataDir), options: .atomic)"),
                      recover.prefix(1500).description)
        XCTAssertTrue(recover.contains("setUpPending = true"), "the set-up that follows switches it on")
    }

    /// Review of the post-fix follow-ups (2026-11-23), 5: an Orbot change during a set-up keeps the fallback clock (`keepClock`), so an
    /// Orbot that changes more often than a transport's patience cannot put the fallback off for ever. setUp, with the clock kept,
    /// neither cancels the deadline nor arms it again for that set-up (`clockKeptFor`).
    func testAnOrbotFlapKeepsTheFallbackClock() throws {
        let src = try source("Foxy/Tor/TorService.swift")
        let reapply = body(src, "    private static func reapply() {")
        guard let keep = reapply.range(of: "keepClock = true\n"), let run = reapply.range(of: "setUp(\"Orbot changed\", continuing: true)") else {
            return XCTFail("reapply: \(reapply.prefix(600))")
        }
        XCTAssertLessThan(keep.lowerBound, run.lowerBound, "the clock is kept before the set-up runs again")
        let setUp = body(src, "    static func setUp(_ reason: String, returning: Bool = false, continuing: Bool = false) {")
        XCTAssertTrue(setUp.contains("let keep = keepClock\n        keepClock = false\n        clockKeptFor = keep ? gen : -1"), setUp)
        XCTAssertTrue(setUp.contains("if !keep {\n            deadline?.cancel()\n            deadline = nil\n        }"), setUp)
        XCTAssertTrue(src.contains("if clockKeptFor != gen { armDeadline() }"))
    }

    /// External audit 2026-11-23, B3-H2: a pooled session is taken and its task made on the main queue, and the pool's end and
    /// expiry, with the invalidate they hand back, run there too. `end` ran on the session's delegate queue and could invalidate a
    /// session another request had just taken, before its `dataTask`: an Objective-C exception, the app gone mid-payment.
    func testThePoolIsOnlyChangedOnTheMainQueue() throws {
        let src = try source("Foxy/Network/Route.swift")
        let pooled = body(src, "    private static func startPooled(")
        guard let pre = pooled.range(of: "dispatchPrecondition(condition: .onQueue(.main))"), let take = pooled.range(of: "jobs.take(") else {
            return XCTFail("startPooled: \(pooled.prefix(400))")
        }
        XCTAssertLessThan(pre.lowerBound, take.lowerBound, "the queue is checked before the pool is touched")
        guard let hop = pooled.range(of: "DispatchQueue.main.async {"), let end = pooled.range(of: "jobs.end("),
              let done = pooled.range(of: "done(data, response, error)") else {
            return XCTFail("startPooled's completion: \(pooled)")
        }
        XCTAssertLessThan(hop.lowerBound, end.lowerBound, "end runs on main")
        XCTAssertLessThan(hop.lowerBound, done.lowerBound, "queued on main before the answer goes on, so a next request finds the pool ended")
        XCTAssertTrue(pooled.contains("DispatchQueue.main.asyncAfter(deadline: .now() + jobs.idle + 0.1) {"), "expiry on main")
        XCTAssertFalse(pooled.contains("DispatchQueue.global"), pooled)
    }

    // MARK: Tools

    /// The pre-push hook runs FoxyTests once: inside check-all when a simulator is named, never again after it.
    func testThePrePushHookRunsFoxyTestsOnce() throws {
        let src = try source("tools/hooks/pre-push")
        XCTAssertFalse(src.contains("sh tools/unit-tests.sh"), "tests/pre-push-hook.js runs the hook itself")
    }
}
