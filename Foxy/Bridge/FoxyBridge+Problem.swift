import Foundation
import UIKit
import Security
import os

/// REPORT A PROBLEM (Build 33, docs/PROBLEM-REPORTS.md). `problemReport` with `op`:
///   - `info`: `{build, ios, phone}` for the report's app line (the build number, iOS's major version, the model, as beta
///     reports say them), nothing else;
///   - `send`: `{body}`, the exact text the person saw on WHAT'S SENT, checked again here (ProblemReports.check) and posted
///     over Tor to the beta collector's onion, path /p, on a circuit of its own. Answers the collector's status;
///   - `reply`: `{key}`, one case's reply secret and its proof of work (08r-problem-reply.js), posted alone to the same
///     onion, path /q, on a circuit of its own, never logged. Answers the collector's 4,096 bytes (the reply or none), or
///     an error. (Build 34) With `watch` (16 hex), a screen's watch of one case: every lookup of that visit on one circuit
///     bound to that case (`ReplyWatches`), and not sent once money moves or a card sheet is up;
///   - `replyEnd`: `{watch}`, that screen went: its lookup in flight stopped, nothing more on its name, its circuits closed;
/// Only when the person presses SEND (and for `reply`, a case they sent), on a beta build, and on an App Store build while
/// `ProblemReports.allowOnAppStore`. Tor only: with no Tor, nothing goes, and the page says so.
extension FoxyBridge {

    /// (Build 34) What `facts` answers: the screen (size in points, scale, Display Zoom, text size), the device (free memory and
    /// battery, Low Power Mode, heat), the network's kind and generation, Low Data Mode, and the beta steps still held.
    static func helpFacts() -> String {
        let screen = UIScreen.main
        let size = screen.bounds.size
        var facts: [String: Any] = [
            "build": DiagnosticsSchema.buildField(Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? ""),
            "ios": DiagnosticsSchema.iosField(String(UIDevice.current.systemVersion.split(separator: ".").first ?? "")),
            "phone": Diagnostics.modelIdentifier(),
            "screenW": Int(size.width.rounded()), "screenH": Int(size.height.rounded()),
            "scale": Double(screen.scale), "zoomed": screen.nativeScale > screen.scale + 0.01,
            "textSize": UIApplication.shared.preferredContentSizeCategory.rawValue
                .replacingOccurrences(of: "UICTContentSizeCategory", with: ""),
            "lowPower": ProcessInfo.processInfo.isLowPowerModeEnabled,
            "heat": Diagnostics.heatWord(ProcessInfo.processInfo.thermalState),
            "net": Route.network, "lowData": Route.lowData,
            "beta": Diagnostics.shared.recent(200),
        ]
        if Route.network == "cellular" { facts["gen"] = Diagnostics.generation() }
        facts["memMB"] = Int(os_proc_available_memory() / 1_048_576)
        // (free storage is not read: Apple lists disk space among the required-reason APIs, and none of its reasons covers
        // sending it to the team; tools/smoke.py holds the privacy manifest to that)
        // (review L6) battery monitoring on only for this one reading, then back as it was
        let wasMonitoring = UIDevice.current.isBatteryMonitoringEnabled
        UIDevice.current.isBatteryMonitoringEnabled = true
        let level = UIDevice.current.batteryLevel
        if !wasMonitoring { UIDevice.current.isBatteryMonitoringEnabled = false }
        if level >= 0 { facts["battery"] = Int((level * 100).rounded()) }
        let data = (try? JSONSerialization.data(withJSONObject: facts, options: [.sortedKeys])) ?? Data("{}".utf8)
        return String(decoding: data, as: UTF8.self)
    }

    /// (Build 34 audit M4) An answer's failure as the page reads it (08s-help.js HELP_MAYBE_SENT): a time out before the
    /// answer went says it could not be reached, so the person may send it again; only one that may have arrived (no answer
    /// after it went, `answerLost`, or the connection broke after it) reads as maybe sent.
    static func answerFailureText(_ failure: OnionPost.Failure) -> String {
        if case .timedOut = failure { return HelpTeam.answerNotReached }
        return failure.serviceText
    }

    /// (Build 34 review of reply-fast) The screens' watches (ProblemReports.swift `ReplyWatches`), and each watch's lookup in
    /// flight (its page id and its post), stopped when its screen goes (`replyEnd`). Main queue.
    static let replyWatches = ReplyWatches()
    /// (Outside audit #2, Medium #5a) Keyed by the page's request id, each with its watch: two lookups of one watch in flight
    /// at once (the page's 90 s wait ended before the phone's) are both stopped when the screen goes, and the first one's
    /// answer clears only its own entry.
    static var replyInFlight: [String: (watch: String, handle: OnionPost.Handle)] = [:]

    /// The screen of a watch went (`watch`), or the page itself (nil: every watch): its lookups in flight stopped (told the page
    /// as ended where it is still there), nothing more posted on its name, and its circuits closed, so a payment that starts
    /// now shares Tor with nothing of it. (Outside audit #2, NEW-H3) The page gone (`pageGone`) ends them all: a lookup no
    /// longer ran out its 90 s into nothing, and its circuit no longer stayed open after a reload.
    func endReplyWatch(_ watch: String?, tellPage: Bool) {
        for (pending, entry) in Self.replyInFlight where watch == nil || entry.watch == watch {
            Self.replyInFlight[pending] = nil
            entry.handle.stop()
            if tellPage { resolve(id: pending, text: nil, error: ProblemReports.replyWatchEnded) }
        }
        let logins = watch.map { w in Self.replyWatches.end(w).map { [$0] } ?? [] } ?? Self.replyWatches.endAll()
        #if canImport(Tor)
        for login in logins { TorService.closeCircuits(login: login) }
        #else
        _ = logins
        #endif
    }

    /// A lookup's answer, as the page reads it: the collector's reply (checked: HelpTeam.readAnswer), or why not.
    fileprivate func replyAnswered(id: String, key: String, caseCode: String,
                                   result: Result<(status: Int, body: String), OnionPost.Failure>) {
        switch result {
        case .success(let answer):
            if let raw = ProblemReports.replyAnswer(status: answer.status, body: answer.body),
               let text = HelpTeam.readAnswer(raw, key: key, caseCode: caseCode) {
                resolve(id: id, text: text, error: nil)
            } else {
                resolve(id: id, text: nil, error: "Our server did not answer.")
            }
        case .failure(let failure): resolve(id: id, text: nil, error: failure.serviceText)
        }
    }

    /// `send`, once the report was checked (`why`, nil where it may go), on the main queue.
    private func sendReport(id: String, report: Data, why: String?) {
        if let why {
            resolve(id: id, text: nil, error: "This report could not be sent (\(why)).")
            return
        }
        guard let url = ProblemReports.destinationURL() else {
            resolve(id: id, text: nil, error: "Reports cannot be sent from this build.")
            return
        }
        var bytes = [UInt8](repeating: 0, count: 8)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        let circuit = "problem-" + Diagnostics.hex(bytes)
        /* (Build 34 audit review R1) only while Foxy is in front: never from the background, Tor parked or the door shut
         * (a page timer that fires there is told nothing went) */
        guard UIApplication.shared.applicationState == .active else {
            resolve(id: id, text: nil, error: ProblemReports.reportAway)
            return
        }
        /* (Build 34 audit H7) never within two minutes of a beta batch, either side (OnionSpacing): a batch that LEFT
         * under two minutes ago (on a beta build with reports on, and only then) makes the page wait, saying so, and
         * send again (08q-problem.js); the phone holds nothing. Noted as it goes, so any batch waits for it. */
        let claimedAt = Date()
        let wait = OnionSpacing.shared.reportClaim(claimedAt)
        guard wait <= 0 else {
            resolve(id: id, text: nil, error: ProblemReports.reportNotYet(wait))
            return
        }
        OnionPost.send(url, body: report, circuit: circuit, timeout: 60, answerTimeout: 30, what: "problem report") { [weak self] result in
            switch result {
            case .success(let answer): self?.resolve(id: id, text: String(answer.status), error: nil)
            case .failure(let failure):
                // (outside audit #3) Tor did not take it: nothing went, and no batch waits for it
                if failure.nothingReached { OnionSpacing.shared.giveBack(claimedAt) }
                self?.resolve(id: id, text: nil, error: failure.serviceText)
            }
        }
    }

    func handleProblemReport(id: String, body: [String: Any]) {
        switch body["op"] as? String {
        case "info":
            let out: [String: String] = [
                "build": DiagnosticsSchema.buildField(Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? ""),
                "ios": DiagnosticsSchema.iosField(String(UIDevice.current.systemVersion.split(separator: ".").first ?? "")),
                "phone": Diagnostics.modelIdentifier(),
            ]
            let data = (try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])) ?? Data("{}".utf8)
            resolve(id: id, text: String(decoding: data, as: UTF8.self), error: nil)
        case "send":
            guard ProblemReports.maySend(isSandbox: Diagnostics.isSandboxBuild) else {
                resolve(id: id, text: nil, error: "Reports cannot be sent from this build.")
                return
            }
            let report = Data((body["body"] as? String ?? "").utf8)
            // (Build 34 audit review R5) the check off the main queue: tens of milliseconds on a large report
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                let why = ProblemReports.check(report)
                DispatchQueue.main.async { self?.sendReport(id: id, report: report, why: why) }
            }
        case "reply":
            // the case's secret, to its own lookup and nowhere else; never logged. Only where a report may be sent (L3), and
            // never within two minutes of a beta batch (M1, `OnionSpacing`)
            let isSandbox = Diagnostics.isSandboxBuild
            guard ProblemReports.maySend(isSandbox: isSandbox) else {
                resolve(id: id, text: nil, error: "Reports cannot be sent from this build.")
                return
            }
            let key = body["key"] as? String ?? ""
            guard ProblemReports.isKey(key) else {
                resolve(id: id, text: nil, error: "That is not a case's key.")
                return
            }
            // (Build 34) the case it is, to hold a signed message of the team's to it (HelpTeam.readAnswer); never sent
            let caseCode = body["case"] as? String ?? ""
            guard let url = ProblemReports.replyURL() else {
                resolve(id: id, text: nil, error: "Reports cannot be sent from this build.")
                return
            }
            /* (Build 34 review of reply-fast, M1/M2) a screen's watch names its visit (`watch`, 16 hex): every lookup of that
             * visit on one circuit, bound to one case (ReplyWatches); the hourly lookup, as before, on a circuit of its own */
            let watch = body["watch"] as? String ?? ""
            var circuit = ""
            if !watch.isEmpty {
                guard let c = Self.replyWatches.circuit(watch, caseCode: caseCode) else {
                    resolve(id: id, text: nil, error: ProblemReports.replyWatchEnded)
                    return
                }
                circuit = c
            } else {
                var bytes = [UInt8](repeating: 0, count: 8)
                _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
                circuit = "reply-" + Diagnostics.hex(bytes)
            }
            // the lookup's proof of work (M2), off the main thread: a fraction of a second
            DispatchQueue.global(qos: .utility).async { [weak self] in
                guard let lookup = ProblemReports.replyLookup(key, isSandbox: isSandbox) else {
                    self?.resolve(id: id, text: nil, error: "That is not a case's key.")
                    return
                }
                DispatchQueue.main.async { [weak self] in
                    guard let self else { return }
                    /* (review LOW-4) a watch's lookup not yet sent when money starts moving, a card sheet comes up or the screen
                     * went: not sent (the page asks at its next step, or not at all) */
                    if !watch.isEmpty, !Self.replyWatches.mayPost(watch, moneyOut: self.moneyOutOverTor, cardUp: CardReader.sessionOpen) {
                        self.resolve(id: id, text: nil, error: ProblemReports.replyWatchEnded)
                        return
                    }
                    // (outside audit #3, iOS LOW) a screen's watch asks only with Foxy in front: put away during the proof of work, not sent
                    if !watch.isEmpty, UIApplication.shared.applicationState != .active {
                        self.resolve(id: id, text: nil, error: ProblemReports.replyWatchEnded)
                        return
                    }
                    /* (outside audit #2, Medium #5b) the spacing is claimed only now, right before the post: a lookup refused
                     * above, or one whose proof of work found no key, notes nothing and holds no beta batch back */
                    let claimedAt = Date()
                    guard OnionSpacing.shared.replyClaim(claimedAt) else {
                        self.resolve(id: id, text: nil, error: ProblemReports.replyNotNow)
                        return
                    }
                    var kept = false, finished = false
                    let handle = OnionPost.send(url, body: lookup, circuit: circuit, timeout: 60, answerTimeout: 30, what: "reply lookup") { [weak self] result in
                        finished = true
                        // (outside audit #3) Tor did not take it: nothing went, and no batch waits for it
                        if case .failure(let failure) = result, failure.nothingReached { OnionSpacing.shared.giveBack(claimedAt) }
                        // (Medium #5a) its own entry only; one already taken by `replyEnd` was told the page as ended
                        if kept, Self.replyInFlight.removeValue(forKey: id) == nil { return }
                        self?.replyAnswered(id: id, key: key, caseCode: caseCode, result: result)
                    }
                    if !watch.isEmpty, let handle, !finished { Self.replyInFlight[id] = (watch, handle); kept = true }
                }
            }
        case "replyEnd":
            /* (Build 34 review of reply-fast, M2) the screen of a watch went: its lookup in flight stopped (told the page as
             * ended, nothing more sent), nothing more posted on its name, and its circuits closed, so a payment that starts
             * now shares Tor with nothing of it */
            let watch = body["watch"] as? String ?? ""
            endReplyWatch(watch, tellPage: true)
            resolve(id: id, text: "ok", error: nil)
        case "answer":
            // (Build 34) the person's APPROVE or DENY of a team's request (08s-help.js `helpAnswerSend`): sealed to the team's
            // inbox keys and posted with the case's secret, to the same onion, path /a (HelpTeam.answerPost)
            let isSandbox = Diagnostics.isSandboxBuild
            guard ProblemReports.maySend(isSandbox: isSandbox) else {
                resolve(id: id, text: nil, error: "Reports cannot be sent from this build.")
                return
            }
            let key = body["key"] as? String ?? ""
            let caseCode = body["case"] as? String ?? ""
            let text = Data((body["body"] as? String ?? "").utf8)
            guard ProblemReports.isKey(key), ProblemReports.isCaseCode(caseCode) else {
                resolve(id: id, text: nil, error: "That is not a case's key.")
                return
            }
            if let why = HelpTeam.answerCheck(text, caseCode: caseCode) {
                resolve(id: id, text: nil, error: "This answer could not be sent (\(why)).")
                return
            }
            guard !HelpTeam.inboxKeys.isEmpty, let url = HelpTeam.answerURL() else {
                resolve(id: id, text: nil, error: "Answers to the team cannot be sent from this build yet.")
                return
            }
            DispatchQueue.global(qos: .utility).async { [weak self] in
                guard let post = HelpTeam.answerPost(key: key, caseCode: caseCode, body: text) else {
                    self?.resolve(id: id, text: nil, error: "Answers to the team cannot be sent from this build yet.")
                    return
                }
                /* (outside audit #3, iOS LOW) back on the main queue once the proof of work is done, as a reply's lookup is: the
                 * spacing claimed only now, right before the post (an answer that could not be sealed notes nothing), and the
                 * post started where every other one is */
                DispatchQueue.main.async { [weak self] in
                    guard let self else { return }
                    // (outside audit #3, Android H3 parity) the person's own tap: put away during the proof of work, not sent
                    guard UIApplication.shared.applicationState == .active else {
                        self.resolve(id: id, text: nil, error: ProblemReports.replyNotNow)
                        return
                    }
                    let claimedAt = Date()
                    guard OnionSpacing.shared.replyClaim(claimedAt) else {
                        self.resolve(id: id, text: nil, error: ProblemReports.replyNotNow)
                        return
                    }
                    var bytes = [UInt8](repeating: 0, count: 8)
                    _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
                    let circuit = "answer-" + Diagnostics.hex(bytes)
                    OnionPost.send(url, body: post, circuit: circuit, timeout: 60, answerTimeout: 30, what: "help answer") { [weak self] result in
                        switch result {
                        case .success(let answer): self?.resolve(id: id, text: String(answer.status), error: nil)
                        case .failure(let failure):
                            // (outside audit #3) Tor did not take it: nothing went, and no batch waits for it
                            if failure.nothingReached { OnionSpacing.shared.giveBack(claimedAt) }
                            self?.resolve(id: id, text: nil, error: Self.answerFailureText(failure))
                        }
                    }
                }
            }
        case "facts":
            // (Build 34) the phone's facts a help request may ask for (08s-help.js `helpField`), each from a fixed list, rounded:
            // no name, no carrier, no network name, no address
            resolve(id: id, text: Self.helpFacts(), error: nil)
        default:
            resolve(id: id, text: nil, error: "Unknown problemReport step.")
        }
    }
}
