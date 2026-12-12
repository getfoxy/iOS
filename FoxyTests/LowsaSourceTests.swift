import XCTest
@testable import Foxy

/// The red team's lows of 2026-11-22 in files that need the whole app (the bridge, OrbotLink, TorService), read as
/// source here, and the one hand-off between queues that carries a secret to its wipe (M9.3), run. In
/// tools/nativetests and FoxyTests alike.
final class LowsaSourceTests: XCTestCase {

    private func source(_ path: String) throws -> String {
        try String(contentsOf: repoRoot().appendingPathComponent(path), encoding: .utf8)
    }

    private func base(_ bytes: [UInt8]) -> UnsafeRawPointer? {
        bytes.withUnsafeBytes { $0.baseAddress }
    }

    /// A wipe of an array another holder shares zeroes a copy: the original lives on (what M9.3 found). A value taken
    /// out of a `HandOff` is the only holder, so its wipe zeroes the bytes where they are.
    func testAHandedOffSecretIsWipedWhereItIs() throws {
        var shared: [UInt8] = (1...32).map { UInt8($0) }
        let kept = shared
        let at = base(shared)
        NUT13.wipe(&shared)
        XCTAssertNotEqual(base(shared), at, "the wipe of a shared array zeroed the bytes in place")
        XCTAssertFalse(NUT13.isZero(kept), "the other holder's bytes are untouched: the hazard the hand-off avoids")

        var made: [UInt8]? = (1...32).map { UInt8($0) }
        let hand = HandOff(Result<[UInt8], Error>.success(made!))
        let original = base(made!)
        made = nil
        var secret: [UInt8] = []
        switch hand.take() {
        case .success(let bytes)?: secret = bytes
        default: XCTFail("nothing handed over")
        }
        XCTAssertEqual(base(secret), original, "taken, the bytes moved")
        NUT13.wipe(&secret)
        XCTAssertEqual(base(secret), original, "the wipe zeroed a copy: another holder kept the bytes")
        XCTAssertTrue(NUT13.isZero(secret))
        XCTAssertNil(hand.take(), "handed over twice")
    }

    /// The Ecash ID's inbox: secrets carried in a HandOff, stable fillers worked out from a secret of the day, two
    /// relays, and "1" (every ID heard) only for a listen nothing cut (red team EID-P3, EID-S3, M9.1/EID-S4, M9.3).
    func testTheEcashIDsListenIsHeardOnlyWhole() throws {
        let text = try source("Foxy/Bridge/FoxyBridge+CashuID.swift")
        XCTAssertTrue(text.contains("stablePads: true, padSalt: wanted.salt"), "the ID's fillers are fresh each listen")
        XCTAssertTrue(text.contains("inbox.relaysWanted = Self.cashuIdRelaysWanted"))
        XCTAssertTrue(text.contains("static let cashuIdRelaysWanted = 2"))
        XCTAssertTrue(text.contains("cutShort: inbox.cutShort"), "a cut listen answers 1")
        XCTAssertTrue(text.contains("let hand = HandOff(Result { () -> (days: [NostrInbox.Wanted]"), "the day's secrets ride in a captured Result")
        XCTAssertFalse(text.contains("HandOff(read)"), "a Result held beside the HandOff keeps the read the wipe misses")
        XCTAssertFalse(text.contains("let read = Result"), "a Result held beside the HandOff keeps the read the wipe misses")
        XCTAssertTrue(text.contains("HandOff(Result { try SeedActions.cashuIdRecoverySecret(.live) })"))
        XCTAssertFalse(text.contains("switch read {"), "a secret is read out of a Result still held")
    }

    /// A till code dropped is let go of in the one inbox, whose name in `open` is never a code's (red team DEP-T8.2).
    func testADroppedTillCodeIsLetGoOfInTheOpenInbox() throws {
        let text = try source("Foxy/Bridge/FoxyBridge+Till.swift")
        XCTAssertTrue(text.contains("inbox.forget(key)"))
        XCTAssertFalse(text.contains("open.removeValue(forKey: id)"), "the code's id looked up where only \"codes\" is")
        XCTAssertFalse(text.contains("made[\"codes\"]"))
    }

    /// Orbot's key is kept only on an answer that passed the checks: a VPN up, and Orbot's JSON (red team P2-M6).
    func testOrbotsKeyIsKeptOnlyAfterTheChecks() throws {
        let text = try source("Foxy/Network/OrbotLink.swift")
        let save = try XCTUnwrap(text.range(of: "SeedStore.save(trying, key: tokenKey)"))
        let vpn = try XCTUnwrap(text.range(of: "!vpnActive()"))
        XCTAssertLessThan(vpn.lowerBound, save.lowerBound, "the key is stored before the VPN is checked")
        XCTAssertTrue(text.contains("KeyAnswer.after(code: code, isOrbot: doubt == nil && next != .absent)"))
    }

    /// An onion address Tor makes after its ten seconds is ended, not left up detached (red team TAP-M11).
    func testALateOnionAddressIsEnded() throws {
        let text = try source("Foxy/Tor/TorService.swift")
        let add = try XCTUnwrap(text.components(separatedBy: "static func addOnion(").dropFirst().first)
        let late = try XCTUnwrap(add.components(separatedBy: "late: {").dropFirst().first)
        XCTAssertTrue(late.prefix(700).contains("removeOnion(id)"), "a late ServiceID is left up")
        XCTAssertTrue(text.contains("if once.claimByTimeout() { done([], []) }"))
        XCTAssertTrue(text.contains("if let late, once.timedOut {"))
    }

    /// B3 audit: after its deadline a command with a `late` handler keeps listening past a reply that is not its own,
    /// bounded by a second timeout, so a late ADD_ONION answer is still seen.
    func testALateAnswerIsWaitedForPastAnotherCommandsReply() throws {
        let text = try source("Foxy/Tor/TorService.swift")
        let control = try XCTUnwrap(text.components(separatedBy: "private static func control(").dropFirst().first)
        let body = String(control.prefix(3600))   // (outside audit #3 IOS-M1: the closes' gate comes first now)
        // (bounded: twice the deadline, or a command's own `lateFor`, ADD_ONION's minute since REL-CONN-31)
        XCTAssertTrue(body.contains("let lateUntil = Date().addingTimeInterval(lateFor ?? 2 * timeout)"), "the wait after the deadline is bounded")
        let wait = try XCTUnwrap(body.range(of: "if !once.lateClaimed, Date() < lateUntil { return false }"))
        let stop = try XCTUnwrap(body.range(of: "if !watching { stop.pointee = true }\n                return false"))
        XCTAssertLessThan(wait.lowerBound, stop.lowerBound, "the observer is kept before the one that unregisters")
    }

    /// B3 audit: a spare whose own request failed after its job took it is told to the pool.
    func testAFailedSpareIsToldToThePool() throws {
        let text = try source("Foxy/Network/Route.swift")
        let warm = try XCTUnwrap(text.components(separatedBy: "private static func startWarm(").dropFirst().first)
        XCTAssertTrue(warm.prefix(2200).contains("jobs.failed(warmSession)"), "the job keeps the failed spare's session")
    }

    /// B3-H2 after the merge: every change to the job pool that lets sessions go runs on the main queue, where every take
    /// and `dataTask` runs, so a session is never invalidated between another request's take and its task (the crash).
    func testThePoolLetsSessionsGoOnlyOnMain() throws {
        let text = try source("Foxy/Network/Route.swift")
        XCTAssertTrue(text.contains("onMain { jobs.failed(warmSession)"), "the failed spare's pool change hops to main")
        XCTAssertTrue(text.contains("onMain { jobs.drain().forEach { $0.invalidateAndCancel() } }"), "network off drains on main")
        XCTAssertTrue(text.contains("onMain { jobs.drain().forEach { $0.finishTasksAndInvalidate() } }"), "NEWNYM and put-away drain on main")
        XCTAssertTrue(text.contains("if Thread.isMainThread { work() } else { DispatchQueue.main.async(execute: work) }"), "onMain runs on main")
        let unwrapped = text.components(separatedBy: "\n").filter {
            ($0.contains("jobs.failed(") || $0.contains("jobs.drain()")) && !$0.contains("onMain {")
        }
        XCTAssertEqual(unwrapped, [], "no pool drain or failure outside onMain")
    }

    /// The onion post fails on an error or a short body rather than reading what came (red team TAP-M9).
    func testAnOnionPostReadsNoBrokenAnswer() throws {
        let text = try source("Foxy/Network/OnionPost.swift")
        let collect = try XCTUnwrap(text.components(separatedBy: "private func collect(").dropFirst().first)
        XCTAssertFalse(collect.prefix(2000).contains("if complete || error != nil {"), "an answer is read on an error")
        XCTAssertTrue(collect.prefix(2000).contains("HTTPAnswer.parse(buffer, lengthNeeded: true)"))
    }
}
