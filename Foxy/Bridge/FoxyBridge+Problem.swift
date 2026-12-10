import Foundation
import UIKit
import Security

/// REPORT A PROBLEM (Build 33, docs/PROBLEM-REPORTS.md). `problemReport` with `op`:
///   - `info`: `{build, ios, phone}` for the report's app line (the build number, iOS's major version, the model, as beta
///     reports say them), nothing else;
///   - `send`: `{body}`, the exact text the person saw on WHAT'S SENT, checked again here (ProblemReports.check) and posted
///     over Tor to the beta collector's onion, path /p, on a circuit of its own. Answers the collector's status;
///   - `reply`: `{key}`, one case's reply secret and its proof of work (08r-problem-reply.js), posted alone to the same
///     onion, path /q, on a circuit of its own, never logged. Answers the collector's 4,096 bytes (the reply or none), or
///     an error.
/// Only when the person presses SEND (and for `reply`, a case they sent), on a beta build, and on an App Store build while
/// `ProblemReports.allowOnAppStore`. Tor only: with no Tor, nothing goes, and the page says so.
extension FoxyBridge {

    func handleProblemReport(id: String, body: [String: Any]) {
        switch body["op"] as? String {
        case "info":
            let out: [String: String] = [
                "build": BetaSchema.buildField(Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? ""),
                "ios": BetaSchema.iosField(String(UIDevice.current.systemVersion.split(separator: ".").first ?? "")),
                "phone": BetaReports.modelIdentifier(),
            ]
            let data = (try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])) ?? Data("{}".utf8)
            resolve(id: id, text: String(decoding: data, as: UTF8.self), error: nil)
        case "send":
            guard ProblemReports.maySend(isBeta: BetaReports.isBetaBuild) else {
                resolve(id: id, text: nil, error: "Reports cannot be sent from this build.")
                return
            }
            let report = Data((body["body"] as? String ?? "").utf8)
            if let why = ProblemReports.check(report) {
                resolve(id: id, text: nil, error: "This report could not be sent (\(why)).")
                return
            }
            guard let url = ProblemReports.destinationURL() else {
                resolve(id: id, text: nil, error: "Reports cannot be sent from this build.")
                return
            }
            var bytes = [UInt8](repeating: 0, count: 8)
            _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
            let circuit = "problem-" + BetaReports.hex(bytes)
            OnionPost.send(url, body: report, circuit: circuit, timeout: 60, answerTimeout: 30, what: "problem report") { [weak self] result in
                switch result {
                case .success(let answer): self?.resolve(id: id, text: String(answer.status), error: nil)
                case .failure(let failure): self?.resolve(id: id, text: nil, error: failure.serviceText)
                }
            }
        case "reply":
            // the case's secret, to its own lookup and nowhere else; never logged. Only where a report may be sent (L3), and
            // never within two minutes of a beta batch (M1, `OnionSpacing`)
            let isBeta = BetaReports.isBetaBuild
            guard ProblemReports.maySend(isBeta: isBeta) else {
                resolve(id: id, text: nil, error: "Reports cannot be sent from this build.")
                return
            }
            let key = body["key"] as? String ?? ""
            guard ProblemReports.isKey(key) else {
                resolve(id: id, text: nil, error: "That is not a case's key.")
                return
            }
            guard let url = ProblemReports.replyURL() else {
                resolve(id: id, text: nil, error: "Reports cannot be sent from this build.")
                return
            }
            guard OnionSpacing.shared.replyClaim() else {
                resolve(id: id, text: nil, error: ProblemReports.replyNotNow)
                return
            }
            // the lookup's proof of work (M2), off the main thread: a fraction of a second
            DispatchQueue.global(qos: .utility).async { [weak self] in
                guard let lookup = ProblemReports.replyLookup(key, isBeta: isBeta) else {
                    self?.resolve(id: id, text: nil, error: "That is not a case's key.")
                    return
                }
                var bytes = [UInt8](repeating: 0, count: 8)
                _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
                let circuit = "reply-" + BetaReports.hex(bytes)
                OnionPost.send(url, body: lookup, circuit: circuit, timeout: 60, answerTimeout: 30, what: "reply lookup") { [weak self] result in
                    switch result {
                    case .success(let answer):
                        if let text = ProblemReports.replyAnswer(status: answer.status, body: answer.body) {
                            self?.resolve(id: id, text: text, error: nil)
                        } else {
                            self?.resolve(id: id, text: nil, error: "Our server did not answer.")
                        }
                    case .failure(let failure): self?.resolve(id: id, text: nil, error: failure.serviceText)
                    }
                }
            }
        default:
            resolve(id: id, text: nil, error: "Unknown problemReport step.")
        }
    }
}
