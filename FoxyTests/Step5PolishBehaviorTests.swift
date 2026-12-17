import XCTest
@testable import Foxy
#if canImport(FoxyNetDiary)
@testable import FoxyNetDiary
#endif
#if canImport(FoxyNotify)
@testable import FoxyNotify
#endif
#if canImport(FoxyParsers)
@testable import FoxyParsers
#endif

/// Build 35 Step 5 polish native behaviour tests:
/// 1. `CounterStore.bringBackLocked`: an unreadable quote index is not brought back to `n` and logs why.
/// 2. `handleReqKeyKeep` (`RequestKeys.keep(reqId:pub:candidates:)`): mismatched pubkey is refused and not saved;
///    matching open or retiring inbox key is saved.
/// 3. `SomethingNewWake` (`SomethingNewRules.ParkGate`): `end()` during a park waits for it and parks once;
///    two `putAway()` calls in a row park once.
/// 4. `FieldLog`: two saves at once leave a whole file (`fileLock`).
final class Step5PolishBehaviorTests: XCTestCase {

    // MARK: - Helpers

    private final class StubKeychain {
        var items: [String: Data] = [:]
        var accessibility: [String: CFString] = [:]

        func calls() -> SeedStore.Calls {
            func account(_ q: CFDictionary) -> String { ((q as NSDictionary)[kSecAttrAccount as String] as? String) ?? "" }
            return SeedStore.Calls(
                update: { q, attrs in
                    let k = account(q)
                    guard self.items[k] != nil else { return errSecItemNotFound }
                    let d = attrs as NSDictionary
                    if let data = d[kSecValueData as String] as? Data { self.items[k] = data }
                    if let acc = d[kSecAttrAccessible as String] { self.accessibility[k] = (acc as! CFString) }
                    return errSecSuccess
                },
                add: { q in
                    let d = q as NSDictionary
                    let k = account(q)
                    guard self.items[k] == nil else { return errSecDuplicateItem }
                    guard let data = d[kSecValueData as String] as? Data else { return errSecParam }
                    self.items[k] = data
                    if let acc = d[kSecAttrAccessible as String] { self.accessibility[k] = (acc as! CFString) }
                    return errSecSuccess
                },
                delete: { q in
                    let k = account(q)
                    return self.items.removeValue(forKey: k) == nil ? errSecItemNotFound : errSecSuccess
                },
                copy: { q, out in
                    let d = q as NSDictionary
                    let k = account(q)
                    guard let data = self.items[k] else { return errSecItemNotFound }
                    if (d[kSecReturnData as String] as? Bool) == true {
                        out?.pointee = data as CFData
                        return errSecSuccess
                    }
                    return errSecParam
                }
            )
        }
    }

    private func captureStdout(_ body: () throws -> Void) throws -> String {
        fflush(stdout)
        var fds: [Int32] = [0, 0]
        XCTAssertEqual(pipe(&fds), 0)
        let saved = dup(STDOUT_FILENO)
        XCTAssertNotEqual(saved, -1)
        dup2(fds[1], STDOUT_FILENO)
        close(fds[1])
        defer {
            fflush(stdout)
            dup2(saved, STDOUT_FILENO)
            close(saved)
        }
        try body()
        fflush(stdout)
        dup2(saved, STDOUT_FILENO)
        var data = Data()
        var buf = [UInt8](repeating: 0, count: 4096)
        while true {
            let n = read(fds[0], &buf, buf.count)
            if n <= 0 { break }
            data.append(buf, count: n)
        }
        close(fds[0])
        return String(data: data, encoding: .utf8) ?? ""
    }

    // MARK: - 1. CounterStore.bringBackLocked unreadable quote index

    func testCounterStoreBringBackSkipsUnreadableQuoteIndexAndLogsWhy() throws {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("foxy-step5-bringback-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let tag = "0123456789abcdef"
        // Current live p2pk file has next=5, quote=3.
        try Data(#"{"next":5,"quote":3}"#.utf8)
            .write(to: dir.appendingPathComponent(CounterStore.p2pkFileName))
        // Seed record names `tag` so `belongTo(tag:)` runs `bringBackLocked(tag)` directly.
        try Data(#"{"seed":"\#(tag)"}"#.utf8)
            .write(to: dir.appendingPathComponent(CounterStore.seedFileName))
        // Set-aside file has a valid `next: 25` but an unreadable `quote: "bad"`.
        let badAside = "foxy-p2pk.replaced.1000.\(tag).json"
        try Data(#"{"next":25,"quote":"bad"}"#.utf8)
            .write(to: dir.appendingPathComponent(badAside))

        let store = CounterStore(directory: dir)
        store.syncs = false
        let log1 = try captureStdout {
            try store.belongTo(tag: tag)
        }

        // `next` is brought back to 25, while `quote` MUST NOT fall back to `n` (25); it stays at 3.
        XCTAssertEqual(try store.p2pkNext(), 25, "valid lock-key next index should be brought back")
        XCTAssertEqual(try store.p2pkQuoteNext(), 3, "unreadable quote index must not be brought back to n (25)")
        XCTAssertTrue(log1.contains("[foxy] quote keys: \(badAside) holds an unreadable quote index; not brought back"),
                      "log must explain why the unreadable quote index was skipped; got: \(log1)")

        // With a second unreadable set-aside (`next: 40, quote: -1`) beside a valid one (`next: 10, quote: 12`),
        // `next` advances to 40, `quote` advances only to 12 (not 40), and the unreadable file is logged.
        let badAside2 = "foxy-p2pk.replaced.2000.\(tag).json"
        let goodAside = "foxy-p2pk.replaced.2001.\(tag).json"
        try Data(#"{"next":40,"quote":-1}"#.utf8).write(to: dir.appendingPathComponent(badAside2))
        try Data(#"{"next":10,"quote":12}"#.utf8).write(to: dir.appendingPathComponent(goodAside))

        let store2 = CounterStore(directory: dir)
        store2.syncs = false
        let log2 = try captureStdout {
            try store2.belongTo(tag: tag)
        }

        XCTAssertEqual(try store2.p2pkNext(), 40)
        XCTAssertEqual(try store2.p2pkQuoteNext(), 12,
                       "valid set-aside quote (12) is used; unreadable set-aside's next (40) must not override it")
        XCTAssertTrue(log2.contains("[foxy] quote keys: \(badAside2) holds an unreadable quote index; not brought back"),
                      "log must name the second unreadable set-aside; got: \(log2)")
    }

    // MARK: - 2. handleReqKeyKeep pubkey verification and selection

    func testHandleReqKeyKeepRefusesMismatchedPubAndSavesMatchingOpenOrRetiringInbox() throws {
        let saved = SeedStore.calls
        let kc = StubKeychain()
        SeedStore.calls = kc.calls()
        defer { SeedStore.calls = saved }

        // Decode a real nprofile to obtain the code's 64-hex public key.
        let nprofile = "nprofile1qqsrhuxx8l9ex335q7he0f09aej04zpazpl0ne2cgukyawd24mayt8gpp4mhxue69uhhytnc9e3k7mgpz4mhxue69uhkg6nzv9ejuumpv34kytnrdaksjlyr9p"
        let decoded = try XCTUnwrap(Bech32.nprofile(nprofile))
        let nprofilePub = decoded.pubkey.map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(nprofilePub, "3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d")

        let openPub = String(repeating: "a", count: 64)
        let openSec = String(repeating: "1", count: 64)
        let retiringPub = String(repeating: "b", count: 64)
        let retiringSec = String(repeating: "2", count: 64)
        let otherSec = String(repeating: "3", count: 64)
        let t0: TimeInterval = 1_760_000_000

        let openAndRetiring = [
            RequestKeys.InboxCandidate(pub: openPub, secret: { openSec }),
            RequestKeys.InboxCandidate(pub: retiringPub, secret: { retiringSec }),
        ]

        // Mismatch: code's nprofile pubkey does not match either open or retiring inbox -> refused & not saved.
        let mismatch = RequestKeys.keep(reqId: "deadbeef01", pub: nprofilePub, candidates: openAndRetiring, now: t0)
        XCTAssertNil(mismatch.text)
        XCTAssertEqual(mismatch.error, "The request key does not match the open inbox.")
        XCTAssertTrue(RequestKeys.live(now: t0).isEmpty, "mismatched key must not be saved")

        // Missing or malformed pub -> refused & not saved.
        let missingPub = RequestKeys.keep(reqId: "deadbeef02", pub: nil, candidates: openAndRetiring, now: t0)
        XCTAssertNil(missingPub.text)
        XCTAssertEqual(missingPub.error, "That is not a request pubkey.")
        let badPub = RequestKeys.keep(reqId: "deadbeef02", pub: "not-a-hex-pubkey", candidates: openAndRetiring, now: t0)
        XCTAssertNil(badPub.text)
        XCTAssertEqual(badPub.error, "That is not a request pubkey.")
        XCTAssertTrue(RequestKeys.live(now: t0).isEmpty, "invalid pub must not be saved")

        // Malformed reqId -> refused & not saved.
        let badId = RequestKeys.keep(reqId: "short", pub: openPub, candidates: openAndRetiring, now: t0)
        XCTAssertNil(badId.text)
        XCTAssertEqual(badId.error, "That is not a request id.")
        XCTAssertTrue(RequestKeys.live(now: t0).isEmpty, "invalid reqId must not be saved")

        // Matching open inbox (with uppercase pub on candidate, matching lowercase decoded nprofilePub) -> saved.
        let matchOpenCandidates = [
            RequestKeys.InboxCandidate(pub: nprofilePub.uppercased(), secret: { otherSec }),
            RequestKeys.InboxCandidate(pub: retiringPub, secret: { retiringSec }),
        ]
        let savedOpen = RequestKeys.keep(reqId: "cafe0001", pub: nprofilePub, candidates: matchOpenCandidates, now: t0)
        XCTAssertEqual(savedOpen.text, "ok")
        XCTAssertNil(savedOpen.error)

        // Matching retiring inbox -> saved with the retiring inbox's pub and secret (not the open inbox's).
        let savedRetiring = RequestKeys.keep(reqId: "cafe0002", pub: retiringPub, candidates: openAndRetiring, now: t0 + 1)
        XCTAssertEqual(savedRetiring.text, "ok")
        XCTAssertNil(savedRetiring.error)

        let live = RequestKeys.live(now: t0 + 2)
        XCTAssertEqual(live.count, 2)
        XCTAssertEqual(live.first(where: { $0.id == "cafe0001" })?.pub, nprofilePub)
        XCTAssertEqual(live.first(where: { $0.id == "cafe0001" })?.secret, otherSec)
        XCTAssertEqual(live.first(where: { $0.id == "cafe0002" })?.pub, retiringPub)
        XCTAssertEqual(live.first(where: { $0.id == "cafe0002" })?.secret, retiringSec)
    }

    // MARK: - 3. SomethingNewWake ParkGate (end during park & consecutive putAway)

    func testSomethingNewWakeEndDuringParkWaitsAndParksOnce() {
        let gate = SomethingNewRules.ParkGate()
        var parkCalls = 0
        var finishPark: (() -> Void)?
        var putAwayDone = false
        var endDone = false

        // Normal end starts parking Tor.
        gate.park({ done in
            parkCalls += 1
            finishPark = done
        }, then: {
            putAwayDone = true
        })

        XCTAssertEqual(parkCalls, 1)
        XCTAssertTrue(gate.parking)
        XCTAssertFalse(putAwayDone)

        // `end()` arrives while the park is still in flight: it waits instead of calling park a second time.
        if gate.parking {
            gate.wait { endDone = true }
        } else {
            gate.park({ done in
                parkCalls += 1
                done()
            }, then: {
                endDone = true
            })
        }

        XCTAssertEqual(parkCalls, 1, "end() during a park must not start a second park")
        XCTAssertFalse(endDone, "end() must wait for the in-flight park to finish")

        // Complete the single park: both the original putAway waiter and end() are released.
        finishPark?()

        XCTAssertEqual(parkCalls, 1)
        XCTAssertFalse(gate.parking)
        XCTAssertTrue(putAwayDone)
        XCTAssertTrue(endDone)
    }

    func testSomethingNewWakeTwoPutAwaysInARowParkOnce() {
        let gate = SomethingNewRules.ParkGate()
        var parkCalls = 0
        var finishPark: (() -> Void)?
        var firstDone = false
        var secondDone = false

        let startPark: (@escaping () -> Void) -> Void = { done in
            parkCalls += 1
            finishPark = done
        }

        // First putAway starts parking.
        gate.park(startPark, then: { firstDone = true })
        // Second putAway in a row joins the in-flight park rather than parking again.
        gate.park(startPark, then: { secondDone = true })

        XCTAssertEqual(parkCalls, 1, "two putAway() calls in a row must park once")
        XCTAssertTrue(gate.parking)
        XCTAssertFalse(firstDone)
        XCTAssertFalse(secondDone)

        finishPark?()

        XCTAssertEqual(parkCalls, 1)
        XCTAssertFalse(gate.parking)
        XCTAssertTrue(firstDone)
        XCTAssertTrue(secondDone)
    }

    // MARK: - 4. FieldLog concurrent saves leave a whole file

    func testFieldLogConcurrentSavesLeaveWholeFile() throws {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("foxy-step5-fieldlog-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let logURL = dir.appendingPathComponent("foxy-lastrun.log")

        let prevOverride = FieldLog.keepURLOverride
        FieldLog.keepURLOverride = logURL
        FieldLog.clear()
        defer {
            FieldLog.clear()
            FieldLog.keepURLOverride = prevOverride
            try? FileManager.default.removeItem(at: dir)
        }

        // Seed the diary with kept lines.
        for i in 0..<40 {
            FieldLog.write("[foxy] tor: circuit step \(i)")
        }
        FieldLog.drain()

        // Fire two concurrent save streams at once while additional lines arrive.
        let group = DispatchGroup()
        let q1 = DispatchQueue(label: "foxy.test.fieldlog.save1", qos: .userInitiated)
        let q2 = DispatchQueue(label: "foxy.test.fieldlog.save2", qos: .userInitiated)
        let start = DispatchSemaphore(value: 0)

        for (idx, q) in [(1, q1), (2, q2)] {
            group.enter()
            q.async {
                start.wait()
                for round in 0..<30 {
                    FieldLog.write("[foxy] tor: worker \(idx) round \(round)")
                    FieldLog.saveForNextRun()
                }
                group.leave()
            }
        }
        start.signal()
        start.signal()
        XCTAssertEqual(group.wait(timeout: .now() + 10), .success, "concurrent saves must complete without deadlock")
        FieldLog.drain()
        FieldLog.saveForNextRun()

        // Verify the saved file is whole, valid UTF-8, and every row has an intact `<ms>\t[foxy] tor: ...` shape.
        let contents = try String(contentsOf: logURL, encoding: .utf8)
        let rows = contents.split(separator: "\n", omittingEmptySubsequences: false)
        XCTAssertGreaterThanOrEqual(rows.count, 40, "saved file should retain the written kept lines")
        for row in rows {
            let parts = row.split(separator: "\t", maxSplits: 1)
            XCTAssertEqual(parts.count, 2, "every row must have timestamp and text; got: \(row)")
            XCTAssertNotNil(Int64(parts[0]), "timestamp must be an intact integer ms; got: \(row)")
            XCTAssertTrue(parts[1].hasPrefix("[foxy] tor: "), "row body must be whole and uncorrupted; got: \(row)")
        }

        // Concurrent saveForNextRun vs clear: final clear leaves no resurrected file.
        let raceGroup = DispatchGroup()
        for _ in 0..<10 {
            FieldLog.write("[foxy] tor: before clear")
            FieldLog.drain()
            raceGroup.enter()
            q1.async { FieldLog.saveForNextRun(); raceGroup.leave() }
            raceGroup.enter()
            q2.async { FieldLog.clear(); raceGroup.leave() }
            XCTAssertEqual(raceGroup.wait(timeout: .now() + 5), .success)
        }
        FieldLog.clear()
        XCTAssertFalse(FileManager.default.fileExists(atPath: logURL.path), "clear() must leave no stale file on disk")
    }
}
