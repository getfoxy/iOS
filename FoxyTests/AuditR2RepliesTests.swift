import XCTest
import CryptoKit
#if canImport(FoxyDiagnostics)
@testable import FoxyDiagnostics
#else
@testable import Foxy
#endif

/// The outside audit #2 of the app (Build 34-r2), group "replies", as its verifier proved it
/// (Local/reports/build34/VERIFY-APP-R2-replies.md): NEW-H1 (a reply's lookup held back 140 s after every return to Foxy,
/// whether or not a beta batch could go) and H7's remainder (a report that claims between a try's check and its leaving).
/// Runs in tools/nativetests (module FoxyDiagnostics) and in FoxyTests.
final class AuditR2RepliesTests: XCTestCase {
    private let onion = "http://" + String(repeating: "a", count: 52) + "abcd.onion/r"
    private var clock = Date(timeIntervalSince1970: 1_794_672_000)
    private var tor = true
    private var posts = 0
    private var dirs: [URL] = []

    override func tearDownWithError() throws {
        dirs.forEach { try? FileManager.default.removeItem(at: $0) }
    }

    private func reports(beta: Bool) -> Diagnostics {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("r2-replies-" + UUID().uuidString)
        dirs.append(dir)
        let env = Diagnostics.Env(enabled: beta, build: "34", ios: "26", phone: "iPhone17,1", network: { "wifi" },
                                  torUp: { [unowned self] in self.tor }, now: { [unowned self] in self.clock },
                                  random: { n in (0..<n).map { _ in UInt8.random(in: 0...255) } })
        return Diagnostics(dir: dir, env: env, destination: onion) { [unowned self] _, _, _, _, done in
            self.posts += 1
            done(.took)
        }
    }

    private let good: [String: Any] = ["step": "mint.swap", "ms": 5635, "outcome": "ok", "code": "http.200",
                                       "mint": "minibits", "counts": ["pieces": 21, "outputs": 3]]

    /// The app's hooks, run at once (the reports' queue and the main one alike).
    private func front(_ r: Diagnostics) -> DiagnosticsPutAway {
        DiagnosticsPutAway(reports: r, reserve: 5, hooks: DiagnosticsPutAway.Hooks(
            beginTask: { _ in 1 }, endTask: { _ in }, remaining: { 30 }, after: { _, _ in },
            onQueue: { $0() }, onMain: { $0() }, log: { _ in }))
    }

    /// One return to Foxy as DiagnosticsApp.schedule makes it: the plan dropped, then planned only if a try could send.
    private func returnToFoxy(_ r: Diagnostics, _ s: OnionSpacing) -> Date {
        let planned = clock.addingTimeInterval(20)
        s.diagPlanned(nil)
        front(r).planFront(at: planned, spacing: s, still: { true })
        return planned
    }

    /// The first second, after the return, in which a reply's lookup is let through (nil: none in five minutes).
    private func firstFree(_ s: OnionSpacing, from t: Date) -> Int? {
        (0...300).first { s.replyClaim(t.addingTimeInterval(Double($0))) }
    }

    /// NEW-H1: on a build that keeps no reports, with reports off, and with nothing due, a return to Foxy plans nothing, so a
    /// reply's lookup goes in the first second, not 140 s later (the verifier's probe measured T+140 for all three).
    func testAReplyLookupGoesWithinSecondsOfReturningToFoxyWhenNoBatchCanGo() {
        let store = reports(beta: false)
        let s1 = OnionSpacing(); store.spacing = s1
        store.markSeen(); store.record(good)
        clock = clock.addingTimeInterval(8 * 3600)
        let t1 = clock
        _ = returnToFoxy(store, s1)
        XCTAssertEqual(firstFree(s1, from: t1.addingTimeInterval(1)), 0, "a build that keeps no reports: the lookup goes at T+1")

        let off = reports(beta: true)
        let s2 = OnionSpacing(); off.spacing = s2
        off.markSeen(); off.setOn(false)
        let t2 = clock
        _ = returnToFoxy(off, s2)
        XCTAssertEqual(firstFree(s2, from: t2.addingTimeInterval(1)), 0, "beta reports off: the lookup goes at T+1")

        let empty = reports(beta: true)
        let s3 = OnionSpacing(); empty.spacing = s3
        empty.markSeen(); empty.setOn(true)
        let t3 = clock
        _ = returnToFoxy(empty, s3)
        XCTAssertEqual(firstFree(s3, from: t3.addingTimeInterval(1)), 0, "nothing due: the lookup goes at T+1")

        tor = false
        let noTor = reports(beta: true)
        let s4 = OnionSpacing(); noTor.spacing = s4
        noTor.markSeen(); noTor.setOn(true); noTor.record(good)
        clock = clock.addingTimeInterval(8 * 3600)
        let t4 = clock
        _ = returnToFoxy(noTor, s4)
        XCTAssertEqual(firstFree(s4, from: t4.addingTimeInterval(1)), 0, "Tor not up yet: nothing planned (its opening plans again)")
        tor = true
        XCTAssertEqual(posts, 0)
    }

    /// NEW-H1 control: where a batch is due and may go, the try is planned and lookups wait for it, as before.
    func testATryThatCanSendIsStillPlanned() {
        let r = reports(beta: true)
        let s = OnionSpacing(); r.spacing = s
        r.markSeen(); r.setOn(true); r.record(good)
        clock = clock.addingTimeInterval(8 * 3600)
        _ = returnToFoxy(r, s)
        XCTAssertFalse(s.replyClaim(clock.addingTimeInterval(1)), "a batch planned at T+20: the lookup waits")
        // a try no longer current (a newer return replaced it) plans nothing
        let s2 = OnionSpacing(); r.spacing = s2
        front(r).planFront(at: clock.addingTimeInterval(20), spacing: s2, still: { false })
        XCTAssertTrue(s2.replyClaim(clock.addingTimeInterval(1)))
    }

    /// NEW-H1: a planned try that ends sending nothing (skipped as Foxy went to the background, or nothing left by the time it
    /// ran) takes its plan away; a later plan stays.
    func testATryThatSentNothingTakesItsPlanAway() {
        let r = reports(beta: true)
        let s = OnionSpacing(); r.spacing = s
        r.markSeen(); r.setOn(true); r.record(good)
        clock = clock.addingTimeInterval(8 * 3600)
        let t = clock
        let planned = returnToFoxy(r, s)
        XCTAssertFalse(s.replyClaim(t.addingTimeInterval(21)))
        // the try comes due with Tor gone: nothing leaves, and the done takes the plan away (DiagnosticsApp's `.send`)
        tor = false
        clock = planned
        var ended = false
        r.flushIfDue { _ in DiagnosticsPutAway.frontEnded(at: planned, spacing: s); ended = true }
        XCTAssertTrue(ended)
        XCTAssertEqual(posts, 0)
        XCTAssertTrue(s.replyClaim(planned.addingTimeInterval(1)), "nothing left: the lookup goes at once")
        // `.skip`: the plan goes; a newer plan is not taken by an older try's end
        let s2 = OnionSpacing()
        s2.diagPlanned(planned)
        DiagnosticsPutAway.frontEnded(at: planned, spacing: s2)
        XCTAssertTrue(s2.replyClaim(t.addingTimeInterval(1)))
        let s3 = OnionSpacing()
        s3.diagPlanned(planned.addingTimeInterval(20))
        DiagnosticsPutAway.frontEnded(at: planned, spacing: s3)
        XCTAssertFalse(s3.replyClaim(t.addingTimeInterval(1)), "the newer try's plan stays")
        tor = true
    }

    /// H7 remainder: a report the person sends between a try's `diagWait` and the batch leaving keeps the batch back
    /// (nothing posted, nothing noted); the same batch goes at a later try, two minutes after the report.
    func testAReportJustBeforeABatchLeavesKeepsTheBatchBack() {
        let r = reports(beta: true)
        let s = OnionSpacing(); r.spacing = s
        r.markSeen(); r.setOn(true); r.record(good)
        clock = clock.addingTimeInterval(8 * 3600)
        XCTAssertEqual(s.diagWait(clock), 0, "the try's check: nothing near")
        XCTAssertEqual(s.reportClaim(clock), 0, "the person's report goes now")
        var outcome: Bool?
        r.flushIfDue { outcome = $0 }
        XCTAssertEqual(outcome, false)
        XCTAssertEqual(posts, 0, "no batch within two minutes of the report")
        XCTAssertTrue(r.wantsBackgroundSend(), "the batch is kept whole, nothing marked as tried")
        clock = clock.addingTimeInterval(121)
        r.flushIfDue()
        XCTAssertEqual(posts, 1)
    }

    /// NEW-H1 in the app's own file: no observers (no tries, no plans) on an App Store build, and no plan noted without
    /// asking whether the try could send.
    func testTheAppPlansOnlyTriesThatCanSend() throws {
        let app = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Debug/DiagnosticsApp.swift"), encoding: .utf8)
        let begin = try XCTUnwrap(app.range(of: "static func begin()"))
        let gate = try XCTUnwrap(app.range(of: "guard keepsReports else { return }", range: begin.upperBound..<app.endIndex))
        let firstObserver = try XCTUnwrap(app.range(of: "addObserver", range: begin.upperBound..<app.endIndex))
        XCTAssertLessThan(gate.lowerBound, firstObserver.lowerBound, "a build that keeps no reports adds no observers")
        // (the keeper, 2026-12-12) every build keeps them, the App Store's too, named Diagnostics there
        XCTAssertTrue(app.contains("static let keepsReports = true"))
        XCTAssertTrue(app.contains("enabled: keepsReports,"), "the reports' gate is keepsReports, not the receipt")
        XCTAssertFalse(app.contains("guard isSandboxBuild else"))
        let wake = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Notify/SomethingNewWake.swift"), encoding: .utf8)
        XCTAssertTrue(wake.contains("wakeSendsDiagnostics(enabled: Diagnostics.keepsReports"), "a background run sends on an App Store build too")
        XCTAssertFalse(app.contains("diagPlanned(Date()"), "never planned unasked")
        XCTAssertTrue(app.contains("frontPlan.planFront(at: planned"))
        XCTAssertTrue(app.contains("case .skip: DiagnosticsPutAway.frontEnded(at: planned"))
        XCTAssertTrue(app.contains("shared.flushIfDue { _ in"))
    }

    /// L FoxySeal.expand: the app's copy is FoxyOps 250cca0's (an Int counter); every length up to 8,160 expands, and as
    /// CryptoKit's own HKDF does (the UInt8 counter trapped from 8,129 on).
    func testFoxySealExpandsEveryLengthTheRfcAllows() {
        let prk = [UInt8](repeating: 7, count: 32), info = Array("foxy".utf8)
        for n in [32, 8128, 8129, 8159, 8160] {
            let mine = FoxySeal.expand(prk, info, n)
            let kit = HKDF<SHA256>.expand(pseudoRandomKey: SymmetricKey(data: prk), info: info, outputByteCount: n)
            XCTAssertEqual(mine, kit.withUnsafeBytes { [UInt8]($0) }, "length \(n)")
        }
    }

    /// NEW-H3: the page gone ends every watch: each circuit named once, to close, and no lookup posted on any of them again.
    func testThePageGoneEndsEveryWatch() {
        let w = ReplyWatches()
        let a = "0123456789abcdef", b = "fedcba9876543210"
        XCTAssertNotNil(w.circuit(a, caseCode: "FX-7K3Q9P"))
        XCTAssertNotNil(w.circuit(b, caseCode: "FX-5N8R2W"))
        XCTAssertEqual(Set(w.endAll()), [ReplyWatches.circuitName(a), ReplyWatches.circuitName(b)])
        XCTAssertFalse(w.mayPost(a, moneyOut: false, cardUp: false))
        XCTAssertNil(w.circuit(b, caseCode: "FX-5N8R2W"), "an ended watch is never asked on again")
        XCTAssertEqual(w.endAll(), [], "nothing left to close")
    }

    /// NEW-H3 and Medium #5a/#5b in the bridge (read as source: it needs the app): the page gone stops every lookup in flight
    /// and closes its circuits; lookups in flight are kept by request, each clearing only its own; the spacing is claimed
    /// after the last check, right before the post.
    func testTheBridgeEndsWatchesWithThePageAndKeepsEachLookupApart() throws {
        let root = repoRoot()
        let bridge = try String(contentsOf: root.appendingPathComponent("Foxy/Bridge/FoxyBridge.swift"), encoding: .utf8)
        let gone = try XCTUnwrap(bridge.range(of: "func pageGone() {"))
        let end = try XCTUnwrap(bridge.range(of: "\n    }\n", range: gone.upperBound..<bridge.endIndex))
        XCTAssertTrue(bridge[gone.lowerBound..<end.upperBound].contains("endReplyWatch(nil, tellPage: false)"))
        let p = try String(contentsOf: root.appendingPathComponent("Foxy/Bridge/FoxyBridge+Problem.swift"), encoding: .utf8)
        XCTAssertTrue(p.contains("static var replyInFlight: [String: (watch: String, handle: OnionPost.Handle)]"))
        XCTAssertTrue(p.contains("Self.replyInFlight[id] = (watch, handle)"))
        XCTAssertTrue(p.contains("if kept, Self.replyInFlight.removeValue(forKey: id) == nil { return }"))
        XCTAssertFalse(p.contains("Self.replyInFlight[watch]"))
        let lookup = try XCTUnwrap(p.range(of: "case \"reply\":"))
        let mayPost = try XCTUnwrap(p.range(of: "Self.replyWatches.mayPost(", range: lookup.upperBound..<p.endIndex))
        let claim = try XCTUnwrap(p.range(of: "OnionSpacing.shared.replyClaim(claimedAt)", range: lookup.upperBound..<p.endIndex))
        let post = try XCTUnwrap(p.range(of: "OnionPost.send(url, body: lookup", range: lookup.upperBound..<p.endIndex))
        XCTAssertLessThan(mayPost.lowerBound, claim.lowerBound, "claimed after the last check")
        XCTAssertLessThan(claim.lowerBound, post.lowerBound)
    }

    /// M1-M3: the phone's never-check reads a text as a person sees it, as the page's `hcRefuse` does: fullwidth letters are
    /// letters, and a zero-width space or a soft hyphen hides nothing.
    func testTheNeverCheckReadsTextAsAPersonSeesIt() {
        let token = "cashuBo2FteCJodHRwczovL21pbnQuZXhhbXBsZS5vcmdhdWNzYXRhdIGiYWlIAJofKTJT5B5hcIOkYWEBYXN4QDQwN2"
        let nsec = "nsec1" + String(repeating: "q", count: 58)
        XCTAssertTrue(ProblemReports.holdsNever(token))
        let fullwidth = String(String.UnicodeScalarView(token.unicodeScalars.prefix(5).map { Unicode.Scalar($0.value + 0xFEE0)! }))
            + token.dropFirst(5)
        XCTAssertTrue(ProblemReports.holdsNever("see " + fullwidth), "fullwidth CASHU")
        XCTAssertTrue(ProblemReports.holdsNever(String(nsec.prefix(9)) + "\u{200B}" + nsec.dropFirst(9)), "a zero-width space")
        XCTAssertTrue(ProblemReports.holdsNever(String(token.prefix(12)) + "\u{00AD}" + token.dropFirst(12)), "a soft hyphen")
        XCTAssertTrue(ProblemReports.neverIn(["x": ["y": "\u{FEFF}" + String(nsec.prefix(20)) + "\u{2060}" + nsec.dropFirst(20)]]))
        XCTAssertFalse(ProblemReports.holdsNever("The SEND button is cut off \u{200B} on my phone"))
    }

    /// NEW-H2 (read as source: TorService needs Tor): a watch's CLOSECIRCUIT is never sent while parked nor while another
    /// command waits for its answer; it takes only its own two answers; no other command takes an "Unknown circuit".
    func testACircuitCloseNeverTakesAnotherCommandsAnswer() throws {
        let tor = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Tor/TorService.swift"), encoding: .utf8)
        let close = try XCTUnwrap(tor.components(separatedBy: "static func closeCircuits(login: String, tries: Int = 0) {").dropFirst().first)
        let body = String(close.prefix(2000))
        XCTAssertTrue(body.contains("guard let ctrl = controller, !parked else { return }"), "nothing while parked")
        XCTAssertTrue(body.contains("if controlWaiting() > 0 {"), "nothing beside another command's wait")
        XCTAssertTrue(body.contains("sendCloseCircuits(ctrl, ids)"))
        XCTAssertTrue(tor.contains("control(ctrl, \"CLOSECIRCUIT\", [id], timeout: 5, counted: false, claims: closeCircuitClaims"))
        XCTAssertTrue(tor.contains("(c[0] == 552 && (l.first ?? \"\").hasPrefix(\"Unknown circuit\"))"), "its own refusal only")
        XCTAssertTrue(tor.contains("if !mayTakeCircuitAnswer, Self.isCircuitAnswer(c, l) { return false }"), "no other command takes it")
        XCTAssertTrue(tor.contains("lateFor: 60, claims: addOnionClaims"))
        let control = try XCTUnwrap(tor.components(separatedBy: "private static func control(").dropFirst().first)
        XCTAssertTrue(control.prefix(2800).contains("if counted { controlWaitingAdd(-1) }"), "counted down at its one done")
    }

    /// (The keeper, 2026-12-12) An App Store build keeps and sends the reports (Diagnostics) as TestFlight does: with them on
    /// and a step due, a return plans the try and the batch leaves; with nothing due, a reply's lookup still goes at once.
    func testAnAppStoreBuildSendsDiagnosticsAndStillLooksRepliesUpAtOnce() {
        let store = reports(beta: true)        // DiagnosticsApp: beta: keepsReports, true on every build
        let s = OnionSpacing(); store.spacing = s
        store.markSeen()
        XCTAssertTrue(store.state.on, "on by default once the notice was seen")
        let t0 = clock
        _ = returnToFoxy(store, s)
        XCTAssertEqual(firstFree(s, from: t0.addingTimeInterval(1)), 0, "nothing due: the lookup goes at T+1")
        store.record(good)
        clock = clock.addingTimeInterval(8 * 3600)
        let planned = returnToFoxy(store, s)
        XCTAssertFalse(s.replyClaim(clock.addingTimeInterval(1)), "a batch due and planned: the lookup waits for it")
        clock = planned
        var left = false
        store.flushIfDue { left = $0; DiagnosticsPutAway.frontEnded(at: planned, spacing: s) }
        XCTAssertTrue(left)
        XCTAssertEqual(posts, 1, "the due batch left")
        let after = clock
        _ = returnToFoxy(store, s)
        XCTAssertEqual(firstFree(s, from: after.addingTimeInterval(1)), 119, "two minutes after the batch, then at once")
        clock = clock.addingTimeInterval(3600)
        let later = clock
        _ = returnToFoxy(store, s)
        XCTAssertEqual(firstFree(s, from: later.addingTimeInterval(1)), 0, "nothing due again: at once")
    }
}
