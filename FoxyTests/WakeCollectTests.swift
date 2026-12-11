import XCTest
#if canImport(FoxyNotify)
@testable import FoxyNotify
@testable import FoxyNostr
#else
@testable import Foxy
#endif

/// SOMETHING NEW's wake, Build 34 wake-collect (Foxy/Notify, Foxy/Nostr/NostrInbox.swift `takeKept`): the wraps the look is
/// sent are kept sealed as they came, with no secret beside them, and opened first by the Ecash ID's inbox at the open, once,
/// before any relay; the run's beta step says what it collected and kept. Runs in tools/nativetests and in FoxyTests.
final class WakeCollectTests: XCTestCase {
    typealias R = SomethingNewRules

    private func hex(_ n: Int, _ c: Character) -> String { String(repeating: String(c), count: n) }
    private func wrapObject(id: String, kind: Int = 1059, extra: [String: Any] = [:]) -> [String: Any] {
        var o: [String: Any] = ["id": id, "pubkey": hex(64, "b"), "sig": hex(128, "c"), "created_at": 1_800_000_000,
                                "kind": kind, "content": "sealed", "tags": [["p", hex(64, "d")]]]
        for (k, v) in extra { o[k] = v }
        return o
    }

    func testAWrapIsKeptAsItCameAndNothingElse() throws {
        let kept = try XCTUnwrap(R.heldEvent(object: wrapObject(id: hex(64, "a"), extra: ["relay_note": "x", "secret": hex(64, "e")])))
        XCTAssertEqual(kept.id, hex(64, "a"))
        let back = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(kept.json.utf8)) as? [String: Any])
        XCTAssertEqual(Set(back.keys), ["id", "pubkey", "sig", "created_at", "kind", "content", "tags"], "the seven fields of an event, nothing more")
        XCTAssertNil(R.heldEvent(object: wrapObject(id: hex(64, "a"), kind: 1)), "only a gift wrap")
        XCTAssertNil(R.heldEvent(object: wrapObject(id: "short")))
        XCTAssertNil(R.heldEvent(object: wrapObject(id: hex(64, "a"), extra: ["content": String(repeating: "z", count: R.heldOneMost)])),
                     "one too large is not kept")
        let line = "[\"EVENT\",\"sub\"," + kept.json + "]"
        XCTAssertEqual(R.heldEvent(line: line)?.id, kept.id)
        XCTAssertNil(R.heldEvent(line: "[\"EOSE\",\"sub\"]"))
    }

    func testHeldWrapsAreCappedNeverTwiceAndNeverOnesTheInboxRead() throws {
        var k = R.Kept(salt: hex(64, "0"))
        k.wraps = [hex(64, "1")]
        let e = (1...40).map { i -> (id: String, json: String) in
            R.heldEvent(object: wrapObject(id: String(format: "%064x", i)))!
        }
        let read = R.heldEvent(object: wrapObject(id: hex(64, "1")))!
        k = R.hold(k, [read] + e + [e[39]])
        XCTAssertEqual(k.held?.count, R.heldMost, "at most \(R.heldMost)")
        XCTAssertFalse(k.held!.contains(read.json), "never one the inbox has read")
        XCTAssertEqual(k.held?.last, e[39].json, "the newest kept, once")
        XCTAssertEqual(Set(k.held!).count, k.held!.count)
        var t = k
        let taken = R.takeHeld(&t)
        XCTAssertEqual(taken.count, R.heldMost)
        XCTAssertNil(t.held, "taken, the file keeps none")
        // bytes: past the cap the oldest go
        let big = (1...10).map { i in R.heldEvent(object: wrapObject(id: String(format: "%064x", 100 + i),
                                                                     extra: ["content": String(repeating: "q", count: 40_000)]))! }
        let b = R.hold(R.Kept(salt: hex(64, "0")), big)
        XCTAssertLessThanOrEqual(b.held!.reduce(0) { $0 + $1.utf8.count }, R.heldBytesMost)
        XCTAssertEqual(b.held?.last, big.last?.json)
    }

    func testAKeptFileFromBeforeStillReads() throws {
        let old = #"{"salt":"\#(hex(64, "0"))","told":[],"wraps":[]}"#
        let k = try JSONDecoder().decode(R.Kept.self, from: Data(old.utf8))
        XCTAssertNil(k.held)
    }

    /// The wrap is kept sealed: the kept file names neither the key it is for (the secret) nor what it carries.
    func testNoSecretInTheKeptFile() throws {
        let secret = try NostrCrypto.newKey()
        let payload = #"{"proofs":"the payment itself"}"#
        let wrap = try NostrEvent.giftWrapped(payload: payload, receiver: try NostrCrypto.publicKey(of: secret))
        let kept = try XCTUnwrap(R.heldEvent(line: "[\"EVENT\",\"s\"," + NostrEvent.json(wrap) + "]"))
        let k = R.hold(R.Kept(salt: R.KeptFile.newSalt()), [kept])
        let file = String(data: try JSONEncoder().encode(k), encoding: .utf8) ?? ""
        XCTAssertTrue(file.contains(wrap.id))
        XCTAssertFalse(file.contains(NostrEvent.hex(secret)), "the day key's secret is never there")
        XCTAssertFalse(file.contains("the payment itself"), "nor what the wrap carries: it is not opened")
    }

    /// At the open the inbox opens the kept wraps first, with no relay: a payment it holds the key of is handed on once,
    /// one to another key is passed over.
    func testTheInboxOpensKeptWrapsFirstAndOnce() throws {
        let mine = try NostrCrypto.newKey()
        var got = [String]()
        let inbox = try XCTUnwrap(NostrInbox(asks: [NostrInbox.Wanted(secrets: [mine], since: 1_700_000_000)],
                                             label: "test inbox", onPayment: { got.append($0) }))
        defer { inbox.close() }
        let paid = try NostrEvent.giftWrapped(payload: #"{"n":1}"#, receiver: try NostrCrypto.publicKey(of: mine))
        let stranger = try NostrEvent.giftWrapped(payload: #"{"n":2}"#, receiver: try NostrCrypto.publicKey(of: try NostrCrypto.newKey()))
        let held = [paid, stranger, paid].map { R.heldEvent(line: "[\"EVENT\",\"s\"," + NostrEvent.json($0) + "]")!.json }
        let began = Date()
        let opened = expectation(description: "opened")
        var taken = Set<String>()
        XCTAssertEqual(inbox.takeKept(held) { taken = $0; opened.fulfill() }, 3)
        wait(for: [opened], timeout: 5)
        XCTAssertEqual(taken, [paid.id], "only the wrap it opened is taken; the stranger's stays for another open (review L2)")
        let ms = Int(Date().timeIntervalSince(began) * 1000)
        print("MEASURE  three kept wraps opened by the inbox in \(ms) ms, before any relay")
        XCTAssertEqual(got, [#"{"n":1}"#], "the payment handed on once, the stranger's passed over")
        // the relay's copy of the same wrap later is not handed on again
        inbox.took("[\"EVENT\",\"\(inbox.asks[0].subscription)\"," + NostrEvent.json(paid) + "]")
        XCTAssertEqual(got.count, 1)
    }

    /// Review L2: the file lets go only of what the inbox took, and of any wrap the inbox has read since; a closed inbox takes none.
    func testOnlyWhatTheInboxTookLeavesTheFile() throws {
        let a = R.heldEvent(object: wrapObject(id: String(format: "%064x", 1)))!
        let b = R.heldEvent(object: wrapObject(id: String(format: "%064x", 2)))!
        let c = R.heldEvent(object: wrapObject(id: String(format: "%064x", 3)))!
        var k = R.hold(R.Kept(salt: hex(64, "0")), [a, b, c])
        XCTAssertEqual(R.heldNow(k).count, 3, "read, not taken")
        k.wraps.append(c.id)
        k = R.dropHeld(k, ids: [a.id])
        XCTAssertEqual(k.held, [b.json])
        let inbox = try XCTUnwrap(NostrInbox(asks: [NostrInbox.Wanted(secrets: [try NostrCrypto.newKey()], since: 1_700_000_000)],
                                             label: "test inbox", onPayment: { _ in }))
        inbox.close()
        var taken: Set<String>? = nil
        XCTAssertEqual(inbox.takeKept([b.json]) { taken = $0 }, 0)
        XCTAssertEqual(taken, [], "a closed inbox takes nothing, so nothing leaves the file")
        XCTAssertTrue(inbox.isClosed)
    }

    /// Review L-c: a kept wrap handed to the inbox at `heldTriesMost` opens and never taken goes; one taken goes at once; the
    /// count is not kept for wraps that are gone.
    func testAWrapTheInboxNeverOpensGoesAfterAFewOpens() {
        let a = R.heldEvent(object: wrapObject(id: String(format: "%064x", 7)))!
        let b = R.heldEvent(object: wrapObject(id: String(format: "%064x", 8)))!
        var k = R.hold(R.Kept(salt: hex(64, "0")), [a, b])
        for open in 1..<R.heldTriesMost {
            k = R.dropHeld(k, ids: [], tried: [a.id, b.id])
            XCTAssertEqual(k.held?.count, 2, "still kept after \(open) open(s)")
        }
        k = R.dropHeld(k, ids: [], tried: [a.id])
        XCTAssertEqual(k.held, [b.json], "a: handed \(R.heldTriesMost) times, never taken, gone")
        XCTAssertEqual(k.heldTries, [b.id: R.heldTriesMost - 1])
        k = R.dropHeld(k, ids: [b.id], tried: [b.id])
        XCTAssertNil(k.held)
        XCTAssertNil(k.heldTries)
    }

    func testTheRunsBetaStepSaysWhatItCollectedAndKept() {
        var s = R.betaStep(ms: 9000, found: true, cut: false, checks: 3, plan: .look, collected: 1, wraps: 2, quotes: 1)
        XCTAssertEqual(s.code, "new.collected.prepared")
        XCTAssertEqual(s.counts, ["checks": 3, "collected": 1, "wraps": 2, "quotes": 1])
        s = R.betaStep(ms: 9000, found: true, cut: false, checks: 3, plan: .look, wraps: 2)
        XCTAssertEqual(s.code, "new.prefetch.wraps")
        s = R.betaStep(ms: 9000, found: true, cut: false, checks: 3, plan: .look, quotes: 1)
        XCTAssertEqual(s.code, "new.prefetch.quotes")
        s = R.betaStep(ms: 9000, found: false, cut: false, checks: 3, plan: .look)
        XCTAssertEqual(s.code, "new.none")
        XCTAssertEqual(s.counts, ["checks": 3])
    }
}
