import XCTest
#if canImport(FoxyNotify)
@testable import FoxyNotify
#else
@testable import Foxy
#endif

/// SOMETHING NEW's rules (Foxy/Notify/SomethingNewRules.swift): what goes to the relay and nothing more, what is owed to it,
/// what a background run may do, and that a finding is told once. Runs in FoxyTests and in tools/nativetests.
final class SomethingNewRulesTests: XCTestCase {
    typealias R = SomethingNewRules
    let tok = String(repeating: "ab", count: 32)
    let tok2 = String(repeating: "cd", count: 32)
    let onion = "http://" + String(repeating: "a", count: 56) + ".onion"

    func testNoRelayAddressMeansNothingLeaves() {
        // shipped empty until the relay is deployed: no URL, so nothing is ever sent
        XCTAssertEqual(R.relayAddress, "")
        XCTAssertNil(R.relayURL("/r"))
        XCTAssertEqual(R.relayURL("/r", address: onion)?.absoluteString, onion + "/r")
        XCTAssertEqual(R.relayURL("/u", address: onion)?.absoluteString, onion + "/u")
        XCTAssertNil(R.relayURL("/x", address: onion))
        XCTAssertNil(R.relayURL("/r", address: "https://getfoxy.io"), "only an onion")
        XCTAssertNil(R.relayURL("/r", address: "http://short.onion"))
    }

    func testTheTwoBodiesHoldOnlyTheToken() throws {
        let r = try XCTUnwrap(R.registerBody(token: tok, sandbox: false))
        let obj = try XCTUnwrap(JSONSerialization.jsonObject(with: r) as? [String: Any])
        XCTAssertEqual(Set(obj.keys), ["v", "t", "e"])
        XCTAssertEqual(obj["t"] as? String, tok)
        XCTAssertEqual(obj["e"] as? String, "p")
        XCTAssertEqual(String(decoding: try XCTUnwrap(R.registerBody(token: tok, sandbox: true)), as: UTF8.self), "{\"v\":1,\"t\":\"\(tok)\",\"e\":\"s\"}")
        XCTAssertEqual(String(decoding: try XCTUnwrap(R.unregisterBody(token: tok)), as: UTF8.self), "{\"v\":1,\"t\":\"\(tok)\"}")
        XCTAssertNil(R.registerBody(token: "AB" + tok.dropFirst(2), sandbox: false), "uppercase refused")
        XCTAssertNil(R.registerBody(token: "abc", sandbox: false))
        XCTAssertNil(R.unregisterBody(token: tok + "\"}"), "nothing but hex goes in")
        XCTAssertEqual(R.tokenHex(Data(repeating: 0xab, count: 32)), tok)
        XCTAssertNil(R.tokenHex(Data(repeating: 1, count: 8)))
    }

    func testWhatIsOwedToTheRelay() {
        var l = R.Ledger()
        // on, no token yet: nothing
        XCTAssertEqual(R.calls(on: true, token: nil, sandbox: false, ledger: l), [])
        // on with a token: registered
        XCTAssertEqual(R.calls(on: true, token: tok, sandbox: false, ledger: l), [.register(tok)])
        l = R.after(.register(tok), sandbox: false, ledger: l)
        XCTAssertEqual(R.calls(on: true, token: tok, sandbox: false, ledger: l), [], "told once")
        // the token changed: the old one removed, the new one registered
        XCTAssertEqual(R.calls(on: true, token: tok2, sandbox: false, ledger: l), [.unregister(tok), .register(tok2)])
        // turned off: removed, and owed until the relay answers
        l = R.turnedOff(l)
        XCTAssertEqual(l.told, "")
        XCTAssertEqual(R.calls(on: false, token: tok, sandbox: false, ledger: l), [.unregister(tok)])
        l = R.after(.unregister(tok), sandbox: false, ledger: l)
        XCTAssertEqual(R.calls(on: false, token: tok, sandbox: false, ledger: l), [], "off and told: nothing more")
        // off never registers
        XCTAssertEqual(R.calls(on: false, token: tok2, sandbox: false, ledger: R.Ledger()), [])
        // owed removals are capped
        var many = R.Ledger()
        for i in 0..<9 { many.told = String(repeating: String(format: "%02x", i), count: 32); many = R.turnedOff(many) }
        XCTAssertLessThanOrEqual(many.owedOff.count, 4)
    }

    func testWhatARunMayDo() {
        XCTAssertEqual(R.plan(storeOpen: false, seedQuiet: true, page: true), .peek, "the store locked: notify only")
        XCTAssertEqual(R.plan(storeOpen: true, seedQuiet: true, page: false), .peek, "no page: the ID's inbox only")
        XCTAssertEqual(R.plan(storeOpen: true, seedQuiet: false, page: true), .look, "no seed without a prompt: look, never collect")
        XCTAssertEqual(R.plan(storeOpen: true, seedQuiet: true, page: true), .collect)
        XCTAssertFalse(R.mayStart(left: 5, needs: R.stepNeeds))
        XCTAssertTrue(R.mayStart(left: 9, needs: R.stepNeeds))
        XCTAssertLessThan(R.budget, 30, "inside the 30 seconds iOS gives a silent push")
    }

    func testAFindingIsToldOnce() {
        var told: [String] = []
        let a = R.fresh(["q:1", "w:2", "q:1", ""], told: told)
        XCTAssertEqual(a, ["q:1", "w:2"])
        told = R.remember(a, told: told)
        XCTAssertEqual(R.fresh(["q:1", "w:2"], told: told), [], "nothing new since the last notification")
        XCTAssertEqual(R.fresh(["w:2", "c:FX:3"], told: told), ["c:FX:3"])
        let big = (0..<600).map { "k\($0)" }
        XCTAssertEqual(R.remember(big, told: []).count, R.toldMost)
    }

    func testTheSlots() {
        let d = { (s: TimeInterval) in R.nextSlot(after: Date(timeIntervalSince1970: s)).timeIntervalSince1970 }
        XCTAssertEqual(d(0), 21_600)
        XCTAssertEqual(d(21_599.9), 21_600)
        XCTAssertEqual(d(21_600), 43_200, "at a slot: the next one")
        XCTAssertEqual(d(86_399), 86_400)
    }

    func testTheBetaStepIsCountsOnly() {
        let s = R.betaStep(ms: 12_345, found: true, cut: false, checks: 3, plan: .look)
        XCTAssertEqual(s.step, "notify.check")
        XCTAssertEqual(s.outcome, "ok")
        XCTAssertEqual(s.code, "new.found")
        XCTAssertEqual(s.counts, ["checks": 3])
        XCTAssertEqual(R.betaStep(ms: 1, found: false, cut: true, checks: 0, plan: .peek).code, "new.peek.none")
        XCTAssertEqual(R.betaStep(ms: 1, found: false, cut: true, checks: 0, plan: .peek).outcome, "cut")
        XCTAssertEqual(R.betaStep(ms: 1, found: true, cut: false, checks: 1, plan: .collect).code, "new.collected")
    }
}
