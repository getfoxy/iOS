import Foundation
import UIKit
import Security

/// REPORT A PROBLEM (Build 33, docs/PROBLEM-REPORTS.md). `problemReport` with `op`:
///   - `info`: `{build, ios, phone}` for the report's app line (the build number, iOS's major version, the model, as beta
///     reports say them), nothing else;
///   - `send`: `{body}`, the exact text the person saw on WHAT'S SENT, checked again here (ProblemReports.check) and posted
///     over Tor to the beta collector's onion, path /p, on a circuit of its own. Answers the collector's status.
/// Only when the person presses SEND, on a beta build, and on an App Store build while `ProblemReports.allowOnAppStore`. Tor only: with no Tor, nothing goes, and the page says so.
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
        default:
            resolve(id: id, text: nil, error: "Unknown problemReport step.")
        }
    }
}
