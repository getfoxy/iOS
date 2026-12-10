import Foundation

/// SOMETHING NEW's rules, with nothing of the app in them (Foundation only): the relay's two requests, what is owed to
/// it, which background run may do what in the time it has, and which findings are new since the last notification.
/// SomethingNew.swift does the work; these are the decisions it asks, so the tests can ask them too
/// (SomethingNewRulesTests, `swift test --package-path tools/nativetests`).
///
/// The design (the keeper, 2026-12-10, docs/NOTIFICATIONS.md): off by default. At 00, 06, 12 and 18 UTC the relay sends
/// the same empty silent push to every phone that turned it on. The phone wakes, asks its own mints and inboxes over
/// Tor, and shows "You have something new in Foxy" only if something came. The relay and Apple learn only that a phone
/// turned it on.
enum SomethingNewRules {

    /// The relay's onion, `http://<56 characters>.onion`, with no path. Empty until the relay is deployed (FoxyOps
    /// relay/RUNBOOK.md, "The onion address"): with it empty nothing is ever sent off the phone, the switch still works,
    /// and the phone still checks when iOS gives it background time on its own (`BGAppRefreshTask`).
    static let relayAddress = ""

    /// The relay's URL for `path` ("/r" or "/u"), or nil while there is no relay address or it is not an onion.
    static func relayURL(_ path: String, address: String = relayAddress) -> URL? {
        guard path == "/r" || path == "/u" else { return nil }
        guard let base = URL(string: address), base.scheme == "http", let host = base.host?.lowercased(),
              host.hasSuffix(".onion"), host.count == 62, base.path.isEmpty || base.path == "/",
              base.query == nil, base.user == nil else { return nil }
        return URL(string: "http://\(host)\(path)")
    }

    /// A push token as the relay takes it: lowercase hex, 64 to 200 characters, even. Nil for anything else.
    static func tokenHex(_ token: Data) -> String? {
        guard token.count >= 32, token.count <= 100 else { return nil }
        return token.map { String(format: "%02x", $0) }.joined()
    }

    static func validHex(_ s: String) -> Bool {
        s.count >= 64 && s.count <= 200 && s.count % 2 == 0 && s.allSatisfy { ("0"..."9").contains($0) || ("a"..."f").contains($0) }
    }

    /// POST /r: `{"v":1,"t":"<hex>","e":"p"|"s"}` (e: Apple's production push service, or the sandbox a Debug build uses).
    /// Exactly these three keys, and nothing about the phone, its wallet or its person.
    static func registerBody(token: String, sandbox: Bool) -> Data? {
        guard validHex(token) else { return nil }
        return Data("{\"v\":1,\"t\":\"\(token)\",\"e\":\"\(sandbox ? "s" : "p")\"}".utf8)
    }

    /// POST /u: `{"v":1,"t":"<hex>"}`.
    static func unregisterBody(token: String) -> Data? {
        guard validHex(token) else { return nil }
        return Data("{\"v\":1,\"t\":\"\(token)\"}".utf8)
    }

    // MARK: What is owed to the relay

    /// What the phone holds about the relay: the token it last told the relay (`told`, empty if none), and tokens whose
    /// removal it still owes (`owedOff`: turned off, or the token changed, while the relay could not be reached).
    struct Ledger: Equatable, Codable {
        var told: String = ""
        var toldSandbox = false
        var owedOff: [String] = []
    }

    /// One request to make, in order: removals owed first, then the registration.
    enum Call: Equatable {
        case register(String)
        case unregister(String)
    }

    /// What must be sent so the relay holds exactly what the person chose. `on`: the switch; `token`: iOS's current
    /// token (nil until iOS gives one). Off: every token the relay may hold is removed. On: an old token is removed and
    /// the current one registered unless it is the one already told (a re-registration when the token changes).
    static func calls(on: Bool, token: String?, sandbox: Bool, ledger: Ledger) -> [Call] {
        var out: [Call] = []
        var gone = ledger.owedOff
        if !ledger.told.isEmpty, !on || (token != nil && token != ledger.told) || (token == ledger.told && sandbox != ledger.toldSandbox) {
            if !gone.contains(ledger.told), token != ledger.told { gone.append(ledger.told) }
        }
        for t in gone where t != (on ? token : nil) { out.append(.unregister(t)) }
        if on, let token, validHex(token), token != ledger.told || sandbox != ledger.toldSandbox { out.append(.register(token)) }
        return out
    }

    /// The ledger after `call` was answered 204 by the relay.
    static func after(_ call: Call, sandbox: Bool, ledger: Ledger) -> Ledger {
        var l = ledger
        switch call {
        case .register(let t): l.told = t; l.toldSandbox = sandbox; l.owedOff.removeAll { $0 == t }
        case .unregister(let t):
            l.owedOff.removeAll { $0 == t }
            if l.told == t { l.told = "" }
        }
        return l
    }

    /// The ledger once the switch is turned off: whatever was told is owed off until the relay answers.
    static func turnedOff(_ ledger: Ledger) -> Ledger {
        var l = ledger
        if !l.told.isEmpty, !l.owedOff.contains(l.told) { l.owedOff.append(l.told) }
        l.told = ""
        // at most a few: a removal owed for long is a token Apple has long dropped
        if l.owedOff.count > 4 { l.owedOff = Array(l.owedOff.suffix(4)) }
        return l
    }

    /// The next 00, 06, 12 or 18 UTC after `now` (the relay's slots).
    static func nextSlot(after now: Date) -> Date {
        let s = Int(floor(now.timeIntervalSince1970))
        return Date(timeIntervalSince1970: TimeInterval((s / 21_600 + 1) * 21_600))
    }

    // MARK: The background run

    /// iOS gives a silent push about 30 seconds. Everything ends by `budget`, with `margin` to tell iOS it is done.
    static let budget: TimeInterval = 27
    static let margin: TimeInterval = 2
    /// Tor is waited for at most this long; with no Tor by then nothing is asked and the run ends (cut).
    static let torWait: TimeInterval = 15
    /// A collecting step is started only with at least this long left (the keeper: never start a step it cannot finish).
    static let stepNeeds: TimeInterval = 8
    /// The beta batch is tried only with this long left.
    static let betaNeeds: TimeInterval = 6

    /// What the run may do. `storeOpen`: the wallet's store can be read (it cannot while the phone is locked if iOS
    /// started Foxy afresh for the push: its files open only once unlocked). `seedQuiet`: the seed can be had with no
    /// prompt (Face ID cannot be asked with Foxy in the background). `page`: the wallet's page is loaded and answering.
    enum Plan: Equatable {
        /// Only what the phone itself holds outside the store: the Ecash ID's inbox, looked at (NewPeek). Notify only.
        case peek
        /// Look, never collect: the page asks the mints and the collector what is waiting, the ID's inbox is looked at,
        /// and a notification says so.
        case look
        /// Collect with the app's own open-time steps first, then look at what is still waiting, and notify.
        case collect
    }

    static func plan(storeOpen: Bool, seedQuiet: Bool, page: Bool) -> Plan {
        guard storeOpen, page else { return .peek }
        return seedQuiet ? .collect : .look
    }

    /// Whether a step needing `needs` seconds may start with `left` seconds of the run remaining.
    static func mayStart(left: TimeInterval, needs: TimeInterval) -> Bool { left >= needs }

    // MARK: New since the last notification

    /// The findings already told (each a short key: "q:<quote>", "c:<case>", "w:<wrap id>", "o:<quote>:<paid>",
    /// "r:<history row>"), newest last, at most `toldMost`.
    static let toldMost = 512

    /// The findings that were not told before, in the order found, each once.
    static func fresh(_ found: [String], told: [String]) -> [String] {
        var seen = Set(told)
        var out: [String] = []
        for k in found where !k.isEmpty && k.count <= 200 && !seen.contains(k) { seen.insert(k); out.append(k) }
        return out
    }

    /// The told list once `fresh` has been told.
    static func remember(_ fresh: [String], told: [String]) -> [String] {
        let all = told + fresh
        return all.count > toldMost ? Array(all.suffix(toldMost)) : all
    }

    // MARK: The beta step

    /// The one step a run records (BetaReports `notify.check`): counts only. `found` and `cut` as the code, the asks in
    /// `checks`, the whole time in `ms`. Nothing names a mint, a payment or an amount.
    static func betaStep(ms: Int, found: Bool, cut: Bool, checks: Int, plan: Plan)
        -> (step: String, ms: Int, outcome: String, code: String, counts: [String: Int]) {
        let code: String
        switch plan {
        case .peek: code = found ? "new.peek.found" : "new.peek.none"
        case .look: code = found ? "new.found" : "new.none"
        case .collect: code = found ? "new.collected" : "new.none"
        }
        return ("notify.check", max(0, ms), cut ? "cut" : "ok", code, ["checks": max(0, checks)])
    }
}
