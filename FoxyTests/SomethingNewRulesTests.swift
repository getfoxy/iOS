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

    func testNoRelayAddressMeansNothingLeaves() throws {
        // no address, no URL: nothing is ever sent (the rule, with an empty address given to it)
        XCTAssertNil(R.relayURL("/r", address: ""))
        XCTAssertNil(R.relayURL("/u", address: ""))
        // the deployed relay (2026-12-12): its onion, plain http, no port, path, query, user or other host
        XCTAssertEqual(R.relayAddress, "http://gtr2zjl3evsgoahgyp5ascixofzyktkbvl3ybm2uv5qgjix2f6h735id.onion")
        let deployed = try XCTUnwrap(URL(string: R.relayAddress))
        XCTAssertEqual(deployed.scheme, "http")
        XCTAssertEqual(deployed.host, "gtr2zjl3evsgoahgyp5ascixofzyktkbvl3ybm2uv5qgjix2f6h735id.onion")
        XCTAssertNil(deployed.port)
        XCTAssertEqual(deployed.path, "")
        XCTAssertNil(deployed.query)
        XCTAssertNil(deployed.user)
        XCTAssertEqual(R.relayURL("/r")?.absoluteString, R.relayAddress + "/r")
        XCTAssertEqual(R.relayURL("/u")?.absoluteString, R.relayAddress + "/u")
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
        // it only looks, ever (review M4): there is no plan that collects
        XCTAssertEqual(R.plan(storeOpen: false, page: true), .peek, "the store locked: the ID's inbox only")
        XCTAssertEqual(R.plan(storeOpen: true, page: false), .peek, "no page: the ID's inbox only")
        XCTAssertEqual(R.plan(storeOpen: true, page: true), .look)
    }

    func testTheRunEndsBy28SecondsTorParkedIncluded() {
        // review L1: the work ends with room for Tor's park (up to 4 s) and telling iOS, all by 28 s
        XCTAssertLessThanOrEqual(R.deadline, 28)
        XCTAssertGreaterThanOrEqual(R.parkNeeds, 4 + 0.5)
        XCTAssertLessThanOrEqual(R.workEnds + R.parkNeeds, R.deadline)
        XCTAssertLessThan(R.torWait, R.workEnds, "Tor's wait leaves time to look")
        // review L2: each step waits only for what is left of the work's time
        XCTAssertEqual(R.stepWait(elapsed: 0), R.workEnds - R.margin)
        XCTAssertEqual(R.stepWait(elapsed: 15), R.workEnds - 15 - R.margin)
        XCTAssertEqual(R.stepWait(elapsed: 40), 0)
    }

    func testAnEarlyEndWaitsForThePark() {
        // outside audit #2 OPEN-H9 (d): a run ended early tells iOS once Tor is off the network, or by the deadline
        XCTAssertEqual(R.parkWait(elapsed: 27.75), 0.25, accuracy: 0.001)
        XCTAssertEqual(R.parkWait(elapsed: 10), R.deadline - 10)
        XCTAssertEqual(R.parkWait(elapsed: 40), 0)
    }

    func testAFindingIsToldOnceAndKeptOnlyAsASaltedHash() {
        let salt = String(repeating: "5a", count: 32)
        var told: [String] = []
        let a = R.fresh(["q:1", "w:2", "q:1", ""], told: told, salt: salt)
        XCTAssertEqual(a.count, 2)
        XCTAssertFalse(a.contains("q:1") || a.joined().contains("q:1"), "never the key itself (review M3): a quote id can collect a paid invoice")
        XCTAssertEqual(a.first, R.toldHash("q:1", salt: salt))
        XCTAssertNotEqual(R.toldHash("q:1", salt: salt), R.toldHash("q:1", salt: String(repeating: "5b", count: 32)), "salted per install")
        told = R.remember(a, told: told)
        XCTAssertEqual(R.fresh(["q:1", "w:2"], told: told, salt: salt), [], "nothing new since the last notification")
        XCTAssertEqual(R.fresh(["w:2", "c:FX:3"], told: told, salt: salt), [R.toldHash("c:FX:3", salt: salt)])
        let big = (0..<600).map { R.toldHash("k\($0)", salt: salt) }
        XCTAssertEqual(R.remember(big, told: []).count, R.toldMost)
    }

    func testTheKeptFileIsOutOfBackupsAndAnEarlierBuildsListsMove() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("foxy-new-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = R.KeptFile(url: folder.appendingPathComponent("kept.json"))
        var k = try XCTUnwrap(file.load())
        XCTAssertEqual(k.salt.count, 64, "a fresh salt")
        k = R.migrated(k, oldTold: ["q:quotexyz", "r:requestxyz"], oldWraps: [String(repeating: "e", count: 64), "short"])
        XCTAssertEqual(k.told, [R.toldHash("q:quotexyz", salt: k.salt), R.toldHash("r:requestxyz", salt: k.salt)])
        XCTAssertEqual(k.wraps, [String(repeating: "e", count: 64)])
        file.save(k)
        let text = try String(contentsOf: file.url, encoding: .utf8)
        // (review of r2) ids with letters past f: random hex (the salt, the hashes) can never hold them by chance
        XCTAssertFalse(text.contains("quotexyz") || text.contains("requestxyz"), "no quote id in what is kept")
        XCTAssertEqual(file.load(), k)
        let excluded = try file.url.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup
        XCTAssertEqual(excluded, true, "out of iCloud and computer backups")
        // a broken file is started again; an unreadable one is not written over (load answers nil)
        try Data("not json".utf8).write(to: file.url)
        XCTAssertEqual(file.load()?.told, [])
    }

    func testTheLookSendsOnlyTheInboxsREQsOfItsDay() {
        let req = R.Req(since: 1, keys: [String(repeating: "ab", count: 32)])
        let look = R.Look(day: 100, today: [req], tomorrow: [R.Req(since: 2, keys: req.keys)])
        XCTAssertEqual(R.lookReqs(look, day: 100), look.today)
        XCTAssertEqual(R.lookReqs(look, day: 101), look.tomorrow)
        XCTAssertEqual(R.lookReqs(look, day: 102), [], "two days after the last full listen: nothing the inbox would send is known")
        XCTAssertEqual(R.lookReqs(look, day: 99), [])
        XCTAssertEqual(R.lookReqs(nil, day: 100), [])
    }

    func testTheSlots() {
        let d = { (s: TimeInterval) in R.nextSlot(after: Date(timeIntervalSince1970: s)).timeIntervalSince1970 }
        XCTAssertEqual(d(0), 21_600)
        XCTAssertEqual(d(21_599.9), 21_600)
        XCTAssertEqual(d(21_600), 43_200, "at a slot: the next one")
        XCTAssertEqual(d(86_399), 86_400)
    }

    func testTheBetaStepIsCountsOnly() {
        let s = R.diagStep(ms: 12_345, found: true, cut: false, checks: 3, plan: .look)
        XCTAssertEqual(s.step, "notify.check")
        XCTAssertEqual(s.outcome, "ok")
        XCTAssertEqual(s.code, "new.found")
        XCTAssertEqual(s.counts, ["checks": 3])
        XCTAssertEqual(R.diagStep(ms: 1, found: false, cut: true, checks: 0, plan: .peek).code, "new.peek.none")
        XCTAssertEqual(R.diagStep(ms: 1, found: false, cut: true, checks: 0, plan: .peek).outcome, "cut")
    }
}
