import XCTest
#if canImport(FoxyNotify)
@testable import FoxyNotify
@testable import FoxyNostr
#else
@testable import Foxy
#endif

/// The outside audit #2 of the app (Build 34-r2, Local/reports/build34/VERIFY-APP-R2-wake.md), group wake: OPEN-H5 and H10
/// (what SOMETHING NEW keeps goes with a seed change; a new ID drops the next day's REQs), OPEN-H9 (b, c, d: Foxy to the front
/// mid-run, Orbot on a cold wake, an early end waits for the park), M11 (NewPeek counts only a real wrap to its REQ's keys),
/// M12 (the push token and ledger out of backups). Rules run; files that need the app are read as source. Runs in
/// tools/nativetests and in FoxyTests. Nothing here touches the Keychain: the files are in a temporary folder.
final class AuditR2WakeTests: XCTestCase {
    typealias R = SomethingNewRules

    private func source(_ path: String) throws -> String {
        try String(contentsOf: repoRoot().appendingPathComponent(path), encoding: .utf8)
    }

    private func block(_ s: String, from start: String, to end: String) throws -> String {
        let a = try XCTUnwrap(s.range(of: start), "no \(start)")
        let b = try XCTUnwrap(s.range(of: end, range: a.upperBound..<s.endIndex), "no end after \(start)")
        return String(s[a.lowerBound..<b.upperBound])
    }

    private let req = R.Req(since: 1, keys: Array(repeating: String(repeating: "ab", count: 32), count: 48))

    private func kept(seed: String?) -> R.Kept {
        var k = R.Kept(salt: String(repeating: "5a", count: 32))
        k.told = [String(repeating: "1", count: 64)]
        k.wraps = [String(repeating: "e", count: 64)]
        k.look = R.Look(day: 100, today: [req], tomorrow: [req], plan: "p", next: "n")
        k.held = ["{}"]
        k.heldTries = ["x": 1]
        k.seed = seed
        return k
    }

    /// OPEN-H5: what was kept under another seed goes, its salt kept; under the same seed, or with the seed not known, it stays.
    func testWhatIsKeptGoesWithTheSeed() {
        let old = kept(seed: "aaaa")
        XCTAssertEqual(R.underSeed(old, tag: "aaaa"), old, "the same seed: kept")
        XCTAssertEqual(R.underSeed(old, tag: nil), old, "the seed not known now: kept as it is")
        let moved = R.underSeed(old, tag: "bbbb")
        XCTAssertEqual(moved.salt, old.salt, "the salt stays")
        XCTAssertNil(moved.look)
        XCTAssertTrue(moved.told.isEmpty && moved.wraps.isEmpty && moved.held == nil && moved.heldTries == nil)
        XCTAssertEqual(moved.seed, "bbbb")
        XCTAssertTrue(R.lookReqs(moved.look, day: 100).isEmpty, "the old seed's REQs are never sent")
        /* (review R2) a file from before this knew its seed (an earlier Build 34 on the phone): it takes the seed known now
         * and drops only its look; the wraps read and the told hashes stay, so the first wake after the update raises no false
         * "something new" */
        let upgraded = R.underSeed(kept(seed: nil), tag: "bbbb")
        XCTAssertNil(upgraded.look)
        XCTAssertEqual(upgraded.seed, "bbbb")
        XCTAssertEqual(upgraded.wraps, kept(seed: nil).wraps)
        XCTAssertEqual(upgraded.told, kept(seed: nil).told)
        XCTAssertEqual(upgraded.held, kept(seed: nil).held)
        XCTAssertEqual(upgraded.salt, kept(seed: nil).salt)
        // nothing kept: unchanged, so nothing is written (a file removed with the switch is not made again)
        XCTAssertEqual(R.underSeed(R.Kept(salt: "s"), tag: "bbbb"), R.Kept(salt: "s"))
    }

    /// H10: a new ID shown drops the next day's REQs, made for the IDs before it; today's stay.
    func testANewIDDropsTheNextDaysREQs() {
        let k = R.lookNextDropped(kept(seed: "aaaa"))
        XCTAssertEqual(k.look?.today, [req])
        XCTAssertEqual(k.look?.tomorrow, [])
        XCTAssertNil(k.look?.next ?? nil)
        XCTAssertTrue(R.lookReqs(k.look, day: 101).isEmpty)
        XCTAssertEqual(R.lookNextDropped(R.Kept(salt: "s")), R.Kept(salt: "s"), "nothing kept: nothing changes")
    }

    /// M12: the token and the ledger in a file out of backups, an earlier build's copies moved into it once.
    func testThePushTokenAndLedgerAreOutOfBackups() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("foxy-push-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = R.PushFile(url: folder.appendingPathComponent("push.json"))
        XCTAssertEqual(file.load(), R.Push())
        let tok = String(repeating: "ab", count: 32)
        let ledger = R.Ledger(told: tok, toldSandbox: true, owedOff: [String(repeating: "cd", count: 32)])
        var p = R.pushMoved(try XCTUnwrap(file.load()), oldToken: tok, oldLedger: try JSONEncoder().encode(ledger))
        XCTAssertEqual(p.token, tok)
        XCTAssertEqual(p.ledger, ledger)
        XCTAssertTrue(file.save(p))
        XCTAssertEqual(file.load(), p)
        XCTAssertEqual(try file.url.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        // never over what the file already holds
        p = R.pushMoved(p, oldToken: String(repeating: "ef", count: 32), oldLedger: try JSONEncoder().encode(R.Ledger()))
        XCTAssertEqual(p.token, tok)
        XCTAssertEqual(p.ledger, ledger)
        XCTAssertNil(R.pushMoved(R.Push(), oldToken: "not hex", oldLedger: nil).token)
        // (review R3) a removal owed in the old copy is never dropped: merged into the file's, once each
        let owedA = String(repeating: "aa", count: 32), owedB = String(repeating: "bb", count: 32)
        var had = R.Push(); had.ledger = R.Ledger(told: tok, toldSandbox: false, owedOff: [owedA])
        let merged = R.pushMoved(had, oldToken: nil, oldLedger: try JSONEncoder().encode(R.Ledger(told: "", toldSandbox: false, owedOff: [owedB, owedA])))
        XCTAssertEqual(merged.ledger.owedOff, [owedA, owedB])
        XCTAssertEqual(merged.ledger.told, tok, "what the file says was told stays")
    }

    /// M12, the app's side: nothing of the token or ledger is written to UserDefaults any more; only old copies are removed.
    func testTheTokenAndLedgerAreNeverWrittenToUserDefaults() throws {
        let s = try source("Foxy/Notify/SomethingNew.swift")
        XCTAssertFalse(s.contains("store.set(hex, forKey: tokenKey)"), "the token is never set in UserDefaults")
        XCTAssertFalse(s.contains("store.set(SomethingNewRules"), "nor the ledger")
        let with = try block(s, from: "static func withPush<T>", to: "\n    }\n")
        let saved = try XCTUnwrap(with.range(of: "if pushFile.save(p), hadOld")), gone = try XCTUnwrap(with.range(of: "store.removeObject(forKey: tokenKey)"))
        XCTAssertLessThan(saved.lowerBound, gone.lowerBound, "the old copies go only once the file holds them")
    }

    /// M11: a wrap counts only when it is kind 1059, p-tagged to one of the REQ's keys, and its id and signature are its own.
    func testNewPeekCountsOnlyARealWrapToItsKeys() throws {
        let receiverKey = try NostrCrypto.newKey()
        let receiver = try NostrCrypto.publicKey(of: receiverKey)
        let wrap = try NostrEvent.giftWrapped(payload: "{}", receiver: receiver)
        let obj = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(NostrEvent.json(wrap).utf8)) as? [String: Any])
        let keys: Set<String> = [NostrEvent.hex(receiver)]
        XCTAssertNotNil(NostrEvent.wrapFor(object: obj, keys: keys))
        XCTAssertNil(NostrEvent.wrapFor(object: obj, keys: [String(repeating: "ab", count: 32)]), "not to a key the REQ asked")
        var badID = obj; badID["id"] = String(repeating: "0", count: 64)
        XCTAssertNil(NostrEvent.wrapFor(object: badID, keys: keys), "an id not its own")
        var badSig = obj; badSig["sig"] = String(repeating: "0", count: 128)
        XCTAssertNil(NostrEvent.wrapFor(object: badSig, keys: keys), "a signature not its own")
        var notWrap = obj; notWrap["kind"] = 1
        XCTAssertNil(NostrEvent.wrapFor(object: notWrap, keys: keys))
        let peek = try source("Foxy/Notify/NewPeek.swift")
        XCTAssertTrue(peek.contains("Self.wrapAsked(line, id: id, keys: self.keysOf[sub] ?? [])"))
        XCTAssertTrue(peek.contains("keysOf[sub] = Set(ask.keys.map { NostrEvent.hex($0) })"))
    }

    /// OPEN-H5 and H10, the app's side: the seed change and the plan hash.
    func testTheSeedChangeReachesWhatIsKept() throws {
        let web = try source("Foxy/FoxyWebView.swift")
        XCTAssertTrue(web.contains("StoreSeedTag.sink = { StoreSeedLink.sink?($0); SomethingNew.seedIs($0) }"))
        let s = try source("Foxy/Notify/SomethingNew.swift")
        XCTAssertTrue(try block(s, from: "static func lookAsks(day:", to: "\n    }\n").contains("SomethingNewRules.underSeed(k, tag: tag)"))
        XCTAssertTrue(try block(s, from: "static func keepLook(", to: "\n    }\n").contains("SomethingNewRules.underSeed(k, tag: tag)"))
        XCTAssertTrue(s.contains("case \"lookDrop\": withKept { $0 = SomethingNewRules.lookNextDropped($0) }"))
        let cid = try source("Foxy/Bridge/FoxyBridge+CashuID.swift")
        XCTAssertTrue(cid.contains("static func cashuIdPlanHash(_ plan: [CashuID.ListenAsk], seed: String? = StoreSeedTag.current())"))
        XCTAssertTrue(cid.contains("let text = \"seed:\\(seed ?? \"\")\\n\" + plan.filter"))
    }

    /// OPEN-H9 (b): Foxy to the front during a run tells the page the route at once; (c) a cold wake starts Tor after Orbot's
    /// first answer; (d) an early end tells iOS once Tor is parked, or by the deadline.
    func testTheRunAndTheFront() throws {
        let wake = try source("Foxy/Notify/SomethingNewWake.swift")
        let front = try block(wake, from: "static func cameToFrontDuringRun(", to: "\n    }\n")
        let quiet = try XCTUnwrap(front.range(of: "quietPage = false")), end = try XCTUnwrap(front.range(of: "_newLookEnd()")),
            push = try XCTUnwrap(front.range(of: "bridge.routeToPageAfterRun()"))
        XCTAssertLessThan(quiet.lowerBound, end.lowerBound)
        XCTAssertLessThan(end.lowerBound, push.lowerBound, "the look's quiet ends before the route is pushed")
        let bridge = try source("Foxy/Bridge/FoxyBridge.swift")
        XCTAssertTrue(try block(bridge, from: "func torResumed(", to: "\n    }\n").contains("SomethingNew.cameToFrontDuringRun(self)"))
        let up = try block(wake, from: "static func bringUpTor(", to: "\n    }\n")
        XCTAssertTrue(up.contains("OrbotLink.start {"), "a cold wake waits for Orbot's answer, as the page does")
        let ending = try block(wake, from: "func endNow(", to: "\n        }\n")
        // (the merge with r2-money) the park's end is `end()`, which finishes the run and then completes iOS's task
        XCTAssertTrue(ending.contains("parkGate.park({ done in TorService.backgrounded { DispatchQueue.main.async { done() } } }, then: end)"))
        XCTAssertTrue(ending.contains("SomethingNewRules.parkWait(elapsed: elapsed())) { end() }"))
        XCTAssertTrue(ending.contains("SomethingNewRules.parkWait(elapsed: elapsed())"))
        XCTAssertFalse(ending.contains("TorService.backgrounded {}"))
        XCTAssertEqual(R.parkWait(elapsed: R.deadline - 0.25), 0.25, accuracy: 0.001)
        let page = try source("build/wallet/21n-something-new.js")
        XCTAssertTrue(page.contains("_newLookEnd: function () { newLookingUntil = 0; return true; },"))
    }
}
