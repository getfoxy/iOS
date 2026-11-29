import XCTest
#if canImport(FoxyNostr)
@testable import FoxyNostr
#else
@testable import Foxy
#endif

/// The neon audit's Nostr items of 2026-11-25 with no bridge in them: an inbox is open only once a relay listens
/// (FOXY-HIGH-21, REL-CONN-26), and the Receive screen's keys kept listening after it are bounded (REL-CONN-27). In
/// tools/nativetests (module FoxyNostr) and FoxyTests.
final class NeonNostrTests: XCTestCase {

    /// Every test starts with no relay skipped: `NostrInbox.RelayHealth.shared` lives for the run, and a test's
    /// deliberate refusals would otherwise skip a relay for the tests after it.
    override func setUp() {
        super.setUp()
        NostrInbox.RelayHealth.shared.clear()
    }

    /// A relay's socket whose sends go only when the test says (a circuit and a handshake through Tor, held).
    final class Held: NostrRelaySocket {
        var sends: [(Error?) -> Void] = []
        var ended = false
        func sendText(_ text: String, _ done: @escaping (Error?) -> Void) { sends.append(done) }
        func receiveText(_ done: @escaping (Swift.Result<String, Error>) -> Void) {}
        func end() { ended = true }
    }

    private func drain() {
        let drained = expectation(description: "drained")
        DispatchQueue.main.async { DispatchQueue.main.async { drained.fulfill() } }
        wait(for: [drained], timeout: 2)
    }

    func testAnInboxIsNotOpenUntilARelayListens() throws {
        let inbox = try XCTUnwrap(NostrInbox(secret: try NostrCrypto.newKey(), since: 1000, label: "test inbox", onPayment: { _ in }))
        defer { inbox.close() }
        var made: [Held] = []
        inbox.connect = { _, _ in let s = Held(); made.append(s); return s }
        var answer: Bool?
        inbox.open { answer = $0 }
        drain()
        XCTAssertFalse(made.isEmpty)
        XCTAssertNil(answer)
        XCTAssertGreaterThan(inbox.relaysListening, 0, "sockets made, handshakes under way")
        XCTAssertFalse(inbox.isOpen, "no relay listens yet: its nprofile is not for handing out (the neon probe)")
        // one relay's first REQ goes: open
        made[0].sends[0](nil)
        drain()
        XCTAssertEqual(answer, true)
        XCTAssertTrue(inbox.isOpen)
        // every other one fails, and that one stays: still open
        for s in made.dropFirst() { s.sends[0](URLError(.badURL)) }
        drain()
        XCTAssertTrue(inbox.isOpen)
        inbox.close()
        XCTAssertFalse(inbox.isOpen)
    }

    func testAnInboxWhoseOnlyListeningRelayIsLetGoIsNotOpen() throws {
        let inbox = try XCTUnwrap(NostrInbox(secret: try NostrCrypto.newKey(), since: 1000, label: "test inbox", onPayment: { _ in }))
        defer { inbox.close() }
        var made: [Held] = []
        inbox.connect = { _, _ in let s = Held(); made.append(s); return s }
        var answer: Bool?
        inbox.open { answer = $0 }
        drain()
        // every relay fails before any listens
        for s in made { s.sends[0](URLError(.timedOut)) }
        drain()
        XCTAssertEqual(answer, false)
        XCTAssertFalse(inbox.isOpen)
    }

    func testRetiringKeysAreAtMostThreeTheOldestClosedFirst() {
        final class Box { let n: Int; init(_ n: Int) { self.n = n } }
        var closed: [Int] = []
        var list: [Box] = []
        for n in 1...5 { list = NostrRetiring.adding(Box(n), to: list) { closed.append($0.n) } }
        XCTAssertEqual(NostrRetiring.most, 3)
        XCTAssertEqual(list.map(\.n), [3, 4, 5])
        XCTAssertEqual(closed, [1, 2])
        // the same one again is not counted twice
        let last = list[2]
        list = NostrRetiring.adding(last, to: list) { closed.append($0.n) }
        XCTAssertEqual(list.map(\.n), [3, 4, 5])
        XCTAssertEqual(closed, [1, 2])
    }

    /// Review of b32/ios-native, R5: an open's callers are its own. The slot replaced by a later open (after a close) no longer takes
    /// them with it: the first open answers its own first caller when it lands, once.
    func testAnOpensCallersAreItsOwnAndAnsweredOnce() {
        var heard: [String] = []
        let first = NostrOpenWaiters { heard.append("A:\($0 ?? "nil")") }
        first.add { heard.append("A2:\($0 ?? "nil")") }
        // a later open, after a close, has a list of its own
        let second = NostrOpenWaiters { heard.append("B:\($0 ?? "nil")") }
        second.take().forEach { $0("nprofile1b") }
        first.take().forEach { $0(nil) }
        XCTAssertEqual(heard, ["B:nprofile1b", "A:nil", "A2:nil"], "the first open's callers are answered by it, replaced or not")
        XCTAssertTrue(first.take().isEmpty, "and only once")
    }
}
