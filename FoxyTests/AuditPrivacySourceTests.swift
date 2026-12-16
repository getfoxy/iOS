import XCTest
@testable import Foxy
#if canImport(FoxyNotify)
@testable import FoxyNotify
#endif

/// The outside audit of 2026-12-11 (Local/reports/build34/VERIFY-AUDIT-privacy.md) in files that need the whole app (the
/// background run, the bridge, the app delegate, putting Foxy away), read as source: H7, H9, H10, M4, M12, L4. Their rules
/// run in AuditPrivacyNotifyTests and AuditPrivacyHelpTests. In tools/nativetests and FoxyTests alike.
final class AuditPrivacySourceTests: XCTestCase {

    private func source(_ path: String) throws -> String {
        try String(contentsOf: repoRoot().appendingPathComponent(path), encoding: .utf8)
    }

    /// The text of the function or block that starts at `start`, to the first line that is `end` (indentation included).
    private func block(_ s: String, from start: String, to end: String) throws -> String {
        let a = try XCTUnwrap(s.range(of: start), "no \(start)")
        let b = try XCTUnwrap(s.range(of: end, range: a.upperBound..<s.endIndex), "no end after \(start)")
        return String(s[a.lowerBound..<b.upperBound])
    }

    /// H7 (review R1): a batch is noted only as it leaves; the run's batch asks the spacing; a report is never held by the
    /// phone, only answered "not yet", and never sent from the background.
    func testTheRunAndTheReportKeepTheSpacing() throws {
        let wake = try source("Foxy/Notify/SomethingNewWake.swift")
        let end = try block(wake, from: "func end(found:", to: "\n        }\n\n")
        XCTAssertTrue(end.contains("spacingWait: OnionSpacing.shared.betaWait()"))
        XCTAssertFalse(end.contains("betaTried"), "noted as the batch leaves, not before")
        let app = try source("Foxy/Debug/BetaReportsApp.swift")
        XCTAssertFalse(app.contains("betaTried()"), "never on a try that may send nothing (review R1)")
        let reports = try source("Foxy/Debug/BetaReports.swift")
        let tried = try XCTUnwrap(reports.range(of: "spacing.betaTried(now)")), post = try XCTUnwrap(reports.range(of: "transport(url, p.body, circuit, timeout)"))
        XCTAssertLessThan(tried.lowerBound, post.lowerBound)
        let bridge = try source("Foxy/Bridge/FoxyBridge+Problem.swift")
        let send = try block(bridge, from: "private func sendReport(", to: "\n    }\n")
        let away = try XCTUnwrap(send.range(of: "applicationState == .active")), claim = try XCTUnwrap(send.range(of: "OnionSpacing.shared.reportClaim(claimedAt)"))
        let notYet = try XCTUnwrap(send.range(of: "ProblemReports.reportNotYet(wait)")), go = try XCTUnwrap(send.range(of: "OnionPost.send("))
        XCTAssertLessThan(away.lowerBound, claim.lowerBound)
        XCTAssertLessThan(notYet.lowerBound, go.lowerBound)
        XCTAssertFalse(send.contains("asyncAfter"), "the phone holds nothing")
        let page = try source("build/wallet/08q-problem.js")
        XCTAssertTrue(page.contains("var PROBLEM_SEND_WAIT_MS = 100000;"), "longer than the phone's 60 + 30 s: one outcome")
        XCTAssertTrue(page.contains("var PROBLEM_NOT_YET = /^Not yet: ([0-9]{1,3}) s$/;"))
        XCTAssertFalse(try source("Foxy/Debug/HelpTeam.swift").contains("options: .regularExpression) != nil { return \"secret\" }"),
                       "review R5: the compiled list")
    }

    /// H9: the deadline parks Tor and shuts the door; the run waits for the putting-away; the hold leaves a run alone.
    func testTheRunAndThePuttingAwayDoNotCross() throws {
        let wake = try source("Foxy/Notify/SomethingNewWake.swift")
        let ending = try block(wake, from: "func endNow(", to: "\n        }\n")
        XCTAssertTrue(ending.contains("Route.shutDoor()") && ending.contains("TorService.backgrounded"), "the deadline parks Tor")
        // review R2: never under money in flight nor a newer putting-away
        XCTAssertTrue(ending.contains("SomethingNewRules.deadlinePark(") && ending.contains("newerPutAway: putAways != putAwaysAtStart"))
        XCTAssertTrue(wake.contains("endNow(\"the run reached its deadline\")"))
        // review R2b: the run's normal end by the same rule, before it shuts the door
        let close = try block(wake, from: "func putAway(_ then:", to: "\n            step()\n")
        let rule = try XCTUnwrap(close.range(of: "SomethingNewRules.deadlinePark(")), closeShut = try XCTUnwrap(close.range(of: "Route.shutDoor()"))
        XCTAssertLessThan(rule.lowerBound, closeShut.lowerBound)
        XCTAssertTrue(close.contains("newerPutAway: putAways != putAwaysAtStart"))
        XCTAssertTrue(wake.contains("afterPutAway { bringUpTor("), "the run starts only after the putting-away")
        let web = try source("Foxy/FoxyWebView.swift")
        let hold = try block(web, from: "        func hold() {", to: "\n        }\n")
        let skip = try XCTUnwrap(hold.range(of: "if SomethingNew.isRunning")), shut = try XCTUnwrap(hold.range(of: "Route.shutDoor()"))
        XCTAssertLessThan(skip.lowerBound, shut.lowerBound, "the hold neither shuts the door nor parks Tor under a run")
        XCTAssertTrue(web.contains("SomethingNew.putAwayWorking = true\n        SomethingNew.putAways += 1"))
        XCTAssertGreaterThanOrEqual(web.components(separatedBy: "SomethingNew.putAwayWorking = false").count - 1, 4,
                                    "cleared when the work ends, when it finishes, and on both returns")
    }

    /// H10: every listen tells the kept look its plan, and a look is kept with the plans it was made for.
    func testTheListenTellsTheLookItsPlan() throws {
        let b = try source("Foxy/Bridge/FoxyBridge+CashuID.swift")
        let open = try block(b, from: "func handleCashuIdInboxOpen(", to: "Self.seedQueue.async {")
        XCTAssertTrue(open.contains("SomethingNew.planSeen(day: today, plan: Self.cashuIdPlanHash(plan))"))
        XCTAssertTrue(b.contains("plan: Self.cashuIdPlanHash(plan), next: nextPlan))"))
    }

    /// M4: the answer's failure words, and the page's longer wait.
    func testAnAnswersTimeOutBeforeItWentIsNotMaybeSent() throws {
        let bridge = try source("Foxy/Bridge/FoxyBridge+Problem.swift")
        XCTAssertTrue(bridge.contains("if case .timedOut = failure { return HelpTeam.answerNotReached }"))
        XCTAssertTrue(bridge.contains("error: Self.answerFailureText(failure))"))
        let help = try source("build/wallet/08s-help.js")
        XCTAssertTrue(help.contains("{ op: 'answer', key: c.k, case: code, body: text }, 120000)"))
    }

    /// M12: iOS's push token leaves UserDefaults (backed up) when SOMETHING NEW is turned off or the wallet deleted.
    func testThePushTokenGoesWhenTurnedOffOrDeleted() throws {
        let s = try source("Foxy/Notify/SomethingNew.swift")
        XCTAssertTrue(try block(s, from: "static func turnOff()", to: "\n    }\n").contains("store.removeObject(forKey: tokenKey)"))
        let deleted = try block(s, from: "static func walletDeleted()", to: "\n    }\n")
        let gone = try XCTUnwrap(deleted.range(of: "store.removeObject(forKey: tokenKey)")), guardAt = try XCTUnwrap(deleted.range(of: "guard enabled"))
        XCTAssertLessThan(gone.lowerBound, guardAt.lowerBound, "even when it was never on")
    }

    /// L4: a run only in the background, and the background task's end on the main queue, once.
    func testARunOnlyInTheBackground() throws {
        let app = try source("Foxy/FoxyApp.swift")
        XCTAssertFalse(app.contains("applicationState != .active"), "inactive is not the background")
        XCTAssertEqual(app.components(separatedBy: "guard application.applicationState == .background else").count - 1, 2)
        // review R4: and the run ends with iOS's time
        // (outside audit #2, L BGAppRefreshTask) and the task is completed only once the run has parked Tor
        XCTAssertTrue(app.contains("if let end = SomethingNew.endRun { end { complete(false) } } else { complete(false) }"))
        XCTAssertFalse(app.contains("complete(false); SomethingNew.endRun"), "never completed before the run ends")
        // (review of r2) and iOS calling time reports the task as not done, even where the run's own end answers first
        let expire = try XCTUnwrap(app.range(of: "expired = true")), endRun = try XCTUnwrap(app.range(of: "if let end = SomethingNew.endRun"))
        XCTAssertLessThan(expire.lowerBound, endRun.lowerBound)
        XCTAssertTrue(app.contains("SomethingNew.wake(\"background time\") { _ in complete(!expired) }"))
        let wake = try source("Foxy/Notify/SomethingNewWake.swift")
        XCTAssertTrue(wake.contains("endRun = { then in endNow(\"iOS's background time ran out\", then: then) }") && wake.contains("endRun = nil"))
        let park = try XCTUnwrap(wake.range(of: "parkGate.park({ done in TorService.backgrounded { DispatchQueue.main.async { done() } } }, then: end)"))
        let cap = try XCTUnwrap(wake.range(of: "SomethingNewRules.parkWaitMost) { end() }", range: park.upperBound..<wake.endIndex))
        XCTAssertLessThan(park.lowerBound, cap.lowerBound)
        XCTAssertFalse(wake.contains("TorService.backgrounded {}\n            #endif\n            }\n            finish(false)"), "never finished before the park")
        XCTAssertLessThanOrEqual(SomethingNewRules.deadline - 0.25 + SomethingNewRules.parkWaitMost, 29.5, "inside iOS's 30 s")
    }
}
