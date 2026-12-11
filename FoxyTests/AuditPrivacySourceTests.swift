import XCTest
@testable import Foxy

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

    /// H7: the run's beta batch asks the spacing and says it went; a report asks the spacing before it goes.
    func testTheRunAndTheReportKeepTheSpacing() throws {
        let wake = try source("Foxy/Notify/SomethingNewWake.swift")
        let end = try block(wake, from: "func end(found:", to: "\n        }\n\n")
        XCTAssertTrue(end.contains("spacingWait: OnionSpacing.shared.betaWait()"))
        let at = try XCTUnwrap(end.range(of: "OnionSpacing.shared.betaTried()")), flush = try XCTUnwrap(end.range(of: "flushInBackground"))
        XCTAssertLessThan(at.lowerBound, flush.lowerBound, "noted before the batch goes")
        let bridge = try source("Foxy/Bridge/FoxyBridge+Problem.swift")
        let send = try block(bridge, from: "case \"send\":", to: "case \"reply\":")
        let claim = try XCTUnwrap(send.range(of: "OnionSpacing.shared.reportClaim()")), post = try XCTUnwrap(send.range(of: "OnionPost.send("))
        XCTAssertLessThan(claim.lowerBound, post.lowerBound)
        XCTAssertTrue(send.contains("asyncAfter(deadline: .now() + hold)"))
        let page = try source("build/wallet/08q-problem.js")
        XCTAssertTrue(page.contains("{ op: 'send', body: body }, 215000)"), "the page waits for the two minutes and the post")
    }

    /// H9: the deadline parks Tor and shuts the door; the run waits for the putting-away; the hold leaves a run alone.
    func testTheRunAndThePuttingAwayDoNotCross() throws {
        let wake = try source("Foxy/Notify/SomethingNewWake.swift")
        let deadline = try block(wake, from: "SomethingNewRules.deadline - 0.25", to: "finish(false)\n        }")
        XCTAssertTrue(deadline.contains("Route.shutDoor()") && deadline.contains("TorService.backgrounded"), "the deadline parks Tor")
        XCTAssertTrue(wake.contains("afterPutAway { bringUpTor("), "the run starts only after the putting-away")
        let web = try source("Foxy/FoxyWebView.swift")
        let hold = try block(web, from: "        func hold() {", to: "\n        }\n")
        let skip = try XCTUnwrap(hold.range(of: "if SomethingNew.isRunning")), shut = try XCTUnwrap(hold.range(of: "Route.shutDoor()"))
        XCTAssertLessThan(skip.lowerBound, shut.lowerBound, "the hold neither shuts the door nor parks Tor under a run")
        XCTAssertTrue(web.contains("SomethingNew.putAwayWorking = true"))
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
        XCTAssertTrue(app.contains("task.expirationHandler = { DispatchQueue.main.async { complete(false) } }"))
    }
}
