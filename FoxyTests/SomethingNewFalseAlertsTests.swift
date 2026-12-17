import XCTest
#if canImport(FoxyNotify)
@testable import FoxyNotify
@testable import FoxyNostr
@testable import FoxyDeliveryRules
#else
@testable import Foxy
#endif

/// Build 35 false SOMETHING NEW alerts (fixes A–D) and privacy fact-check items (iOS Settings off -> /u,
/// lost /r answer -> /u owed). Runs in tools/nativetests and FoxyTests without a simulator.
final class SomethingNewFalseAlertsTests: XCTestCase {
    typealias R = SomethingNewRules

    private func source(_ path: String) throws -> String {
        try String(contentsOf: repoRoot().appendingPathComponent(path), encoding: .utf8)
    }

    // MARK: Fix A — copy-mark key vectors (must match JS in tests/something-new.js byte-for-byte)

    func testCopyKeyFixedVectorsMatchJavaScript() throws {
        let s = NostrEvent.bytes("0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20")
        let vectors: [(day: UInt32, kind: UInt8, sec: String, pub: String)] = [
            (20435, 0,
             "4f3bc174d38f70bc4b3af295ff60f13b53adbf9db574c7260b80d79c722c90d8",
             "e86fc59dc05b2e14374510ab9e10dd6fecf1d6a4c2728d47ae2b3c4902c1e96c"),
            (20435, 1,
             "9e730d23eaf35fdc807d87e98409580e38c6994afc55003753e771722e436e86",
             "a4856cc6db377185adbdaba97eabebc2bb6c6f02923db6c218c23277689a42df"),
            (20436, 1,
             "0295275e54463c2552bc1b82261ed2fe3264abf32fe4141dab97adf1739ac9c0",
             "3b8964af1894b5298a81ad996aecb73b2a430f1e8eb519d77ce0a64d56a0263f"),
        ]
        for v in vectors {
            let sec = try NostrCrypto.copySecret(mark: s, day: v.day, kind: v.kind)
            let pub = try NostrCrypto.copyPublicKey(mark: s, day: v.day, kind: v.kind)
            XCTAssertEqual(NostrEvent.hex(sec), v.sec, "secret mismatch for day \(v.day) kind \(v.kind)")
            XCTAssertEqual(NostrEvent.hex(pub), v.pub, "pubkey mismatch for day \(v.day) kind \(v.kind)")
        }
    }

    func testGiftWrapUsesCustomWrapKeyAndFreshSealKey() throws {
        let receiverSecret = try NostrCrypto.newKey()
        let receiverPub = try NostrCrypto.publicKey(of: receiverSecret)
        let s = NostrEvent.bytes("0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20")
        let wrapKey = try NostrCrypto.copySecret(mark: s, day: 20436, kind: 1)
        let expectedPub = NostrEvent.hex(try NostrCrypto.copyPublicKey(mark: s, day: 20436, kind: 1))

        let wrap = try NostrEvent.giftWrapped(payload: #"{"v":2,"type":"foxy-cashu-id","token":"cashuB123"}"#,
                                              receiver: receiverPub, wrapKey: wrapKey)
        XCTAssertEqual(wrap.pubkey, expectedPub, "outer wrap carries the derived copy key")
        XCTAssertTrue(NostrEvent.verified(wrap))
        let rumor = try XCTUnwrap(NostrEvent.unwrap(wrap, to: receiverSecret))
        XCTAssertEqual(rumor.content, #"{"v":2,"type":"foxy-cashu-id","token":"cashuB123"}"#)
        XCTAssertNotEqual(rumor.pubkey, wrap.pubkey, "inner seal keeps its own random key")
    }

    func testDeliveryRulesAllowsMkInCashuIdAndCopy() {
        let mk = String(repeating: "a1", count: 32)
        let e = "02" + String(repeating: "b2", count: 32)
        let okDelivery = #"{"v":2,"type":"foxy-cashu-id","token":"cashuBabc","E":"\#(e)","mk":"\#(mk)"}"#
        XCTAssertNil(DeliveryRules.nostrProblem(okDelivery))
        let badMk = #"{"v":2,"type":"foxy-cashu-id","token":"cashuBabc","E":"\#(e)","mk":"not-hex"}"#
        XCTAssertNotNil(DeliveryRules.nostrProblem(badMk))
        let okCopy = #"{"v":1,"type":"foxy-cashu-id-copy","token":"cashuBabc","E":"\#(e)","mk":"\#(mk)"}"#
        XCTAssertNil(DeliveryRules.nostrProblem(okCopy))
    }

    func testMarksExpireCapAndDropOnSeedChange() {
        let today = 20435
        var k = R.Kept(salt: String(repeating: "5a", count: 32))
        k.seed = "seed-a"
        let pOld = String(repeating: "11", count: 32)
        let pToday = String(repeating: "22", count: 32)
        let pFuture = String(repeating: "33", count: 32)
        let pTooFar = String(repeating: "44", count: 32)
        k = R.addMarks(k, [
            R.Mark(p: pOld, d: today - 1),
            R.Mark(p: pToday, d: today),
            R.Mark(p: pFuture, d: today + 10),
            R.Mark(p: pTooFar, d: today + 100),
            R.Mark(p: "bad", d: today),
        ], today: today)
        XCTAssertEqual(R.activeMarks(k, today: today), [pToday, pFuture])
        // day moves on: pToday expires, pFuture stays
        k = R.pruneMarks(k, today: today + 1)
        XCTAssertEqual(R.activeMarks(k, today: today + 1), [pFuture])
        // seed change drops all marks
        let moved = R.underSeed(k, tag: "seed-b")
        XCTAssertNil(moved.marks)
        XCTAssertTrue(R.activeMarks(moved, today: today + 1).isEmpty)

        // cap: adding more than marksMost keeps the newest and drops the oldest (an alert too many, never one too few)
        var full = R.Kept(salt: String(repeating: "5a", count: 32))
        let incoming = (0..<(R.marksMost + 25)).map { i in
            R.Mark(p: String(format: "%064x", i + 1), d: today + 1)
        }
        full = R.addMarks(full, incoming, today: today)
        XCTAssertEqual(full.marks?.count, R.marksMost)
        let active = R.activeMarks(full, today: today)
        XCTAssertFalse(active.contains(String(format: "%064x", 1)), "oldest dropped at cap")
        XCTAssertTrue(active.contains(String(format: "%064x", R.marksMost + 25)), "newest kept at cap")
    }

    // MARK: Fix C — unread filter in tell, inFront check, clearDelivered on open, flushWraps on background

    func testUnreadDropsWrapsReadSinceLookStarted() {
        let w1 = String(repeating: "a", count: 64)
        let w2 = String(repeating: "b", count: 64)
        let remaining = R.unread(["w:" + w1, "w:" + w2, "q:inv1"], wraps: [w1])
        XCTAssertEqual(remaining, ["w:" + w2, "q:inv1"])
        XCTAssertEqual(R.unread(["w:" + w1], wraps: [w1]), [])
    }

    func testFixCWiredInSomethingNewAndLifecycle() throws {
        let sn = try source("Foxy/Notify/SomethingNew.swift")
        XCTAssertTrue(sn.contains("SomethingNewRules.unread(found, wraps: k.wraps)"))
        XCTAssertTrue(sn.contains("!inFront()"))
        XCTAssertTrue(sn.contains("removeDeliveredNotifications(withIdentifiers: identifiers)"))
        let web = try source("Foxy/FoxyWebView.swift")
        XCTAssertTrue(web.contains("SomethingNew.clearDelivered()"))
        XCTAssertTrue(web.contains("SomethingNew.flushWraps()"))
        let peek = try source("Foxy/Notify/NewPeek.swift")
        XCTAssertTrue(peek.contains("!marks.contains(pub)"))
    }

    // MARK: Privacy Item 1 — notifications turned off in iOS Settings reaches /u

    func testPermissionRevokedRuleAndLaunchWiring() throws {
        XCTAssertTrue(R.permissionRevoked(statusRaw: 1), ".denied means turned off in iOS Settings")
        XCTAssertFalse(R.permissionRevoked(statusRaw: 0), ".notDetermined")
        XCTAssertFalse(R.permissionRevoked(statusRaw: 2), ".authorized")
        XCTAssertFalse(R.permissionRevoked(statusRaw: 3), ".provisional")
        XCTAssertFalse(R.permissionRevoked(statusRaw: 4), ".ephemeral")
        let app = try source("Foxy/FoxyApp.swift")
        XCTAssertTrue(app.contains("SomethingNew.syncPermission"))
        let web = try source("Foxy/FoxyWebView.swift")
        XCTAssertTrue(web.contains("SomethingNew.syncPermission()"))
        let sn = try source("Foxy/Notify/SomethingNew.swift")
        XCTAssertTrue(sn.contains("SomethingNewRules.permissionRevoked(statusRaw: status.rawValue)"))
    }

    // MARK: Privacy Item 2 — lost answer on /r registration still owes /u

    func testLostRegistrationAnswerStillOwesRemoval() throws {
        let tok = String(repeating: "ab", count: 32)
        let tok2 = String(repeating: "cd", count: 32)
        var l = R.Ledger()
        // registration leaves the phone; before 204 arrives, it is noted as tried
        l = R.before(.register(tok), ledger: l)
        XCTAssertEqual(l.tried, [tok])
        XCTAssertEqual(l.told, "")
        // while still on with the same token, it retries /r (not /u)
        XCTAssertEqual(R.calls(on: true, token: tok, sandbox: false, ledger: l), [.register(tok)])
        // if token changes before /r answered, the old tried token is unregistered first
        XCTAssertEqual(R.calls(on: true, token: tok2, sandbox: false, ledger: l), [.unregister(tok), .register(tok2)])
        // if switched off after the /r answer was lost, /u is owed for tok!
        let off = R.turnedOff(l)
        XCTAssertEqual(off.owedOff, [tok])
        XCTAssertNil(off.tried)
        XCTAssertEqual(R.calls(on: false, token: nil, sandbox: false, ledger: off), [.unregister(tok)])
        // once /r IS answered 204, tried is cleared
        let acked = R.after(.register(tok), sandbox: false, ledger: l)
        XCTAssertEqual(acked.told, tok)
        XCTAssertNil(acked.tried)
        // wired in SomethingNew.settle before send
        let sn = try source("Foxy/Notify/SomethingNew.swift")
        XCTAssertTrue(sn.contains("SomethingNewRules.before(call, ledger: $0.ledger)"))
    }
}
