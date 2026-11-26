import XCTest
#if canImport(FoxyNostr)
@testable import FoxyNostr
#else
@testable import Foxy
#endif

/// Build 4, connections that drop, in Foxy/Nostr: the delivery's quorum (REL-CONN-28), the relay socket's keepalive
/// (REL-CONN-01), the inboxes' reconnects, CLOSED and deadlines (REL-CONN-03), and the recovery copies' end
/// (REL-CONN-56). Runs in tools/nativetests, where Foxy/Nostr is its own module, FoxyNostr (no socket opens: the relays
/// are stand-ins), and in FoxyTests.
final class B4ConnNostrTests: XCTestCase {

    // MARK: REL-CONN-28

    func testTheVerdictWaitsForTwoRelaysOrOneAndTheRest() {
        typealias D = NostrDelivery
        XCTAssertEqual(D.verdict(accepted: 2, answered: 2, total: 3, graceOver: false), .taken)
        XCTAssertNil(D.verdict(accepted: 1, answered: 1, total: 3, graceOver: false), "one of three, the rest still out")
        XCTAssertEqual(D.verdict(accepted: 1, answered: 1, total: 3, graceOver: true), .taken)
        XCTAssertEqual(D.verdict(accepted: 1, answered: 3, total: 3, graceOver: false), .taken)
        XCTAssertEqual(D.verdict(accepted: 1, answered: 1, total: 1, graceOver: false), .taken, "one relay asked is the whole quorum")
        XCTAssertNil(D.verdict(accepted: 0, answered: 2, total: 3, graceOver: false))
        XCTAssertEqual(D.verdict(accepted: 0, answered: 3, total: 3, graceOver: false), .refused)
    }

    private func receiver() throws -> [UInt8] {
        try NostrCrypto.publicKey(of: try NostrCrypto.newKey())
    }

    /// Relays that answer as told: `after` seconds, then nil (took it) or a refusal; `never` for a relay that does not.
    private func standIn(_ plan: [String: (after: TimeInterval, refusal: String?)?]) {
        NostrDelivery.publishOne = { _, _, relay, done in
            guard let step = plan[relay.absoluteString], let step else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + step.after) { done(step.refusal) }
        }
    }

    override func tearDown() {
        NostrDelivery.publishOne = { m, i, r, d in NostrDelivery.publish(m, id: i, to: r, done: d) }
        super.tearDown()
    }

    private let three = ["wss://a.example", "wss://b.example", "wss://c.example"]

    /// Two relays quick, one dead: answered at the second's OK, not the first's, and not at the dead one's patience.
    func testTwoQuickRelaysAnswerWithoutTheDeadOne() throws {
        let before = Route.out
        standIn(["wss://a.example": (0.1, nil), "wss://b.example": (0.3, nil), "wss://c.example": nil])
        let came = expectation(description: "answered")
        let began = Date()
        var accepted = -1
        var took: TimeInterval = 0
        NostrDelivery.send(payload: "{}", receiver: try receiver(), relays: three) { r in
            if case .success(let a) = r { accepted = a.accepted.count }
            took = Date().timeIntervalSince(began)
            came.fulfill()
        }
        wait(for: [came], timeout: 5)
        XCTAssertEqual(accepted, 2)
        XCTAssertGreaterThan(took, 0.25, "answered at the first OK")
        XCTAssertLessThan(took, 2)
        XCTAssertEqual(Route.out, before + 1, "the dead relay's publish is still counted out, so a put-away waits for it")
    }

    /// One quick, two dead: answered `graceAfterFirst` after the first OK, with one relay.
    func testOneRelayAndTwoDeadAnswersAfterTheGrace() throws {
        standIn(["wss://a.example": (0.1, nil), "wss://b.example": nil, "wss://c.example": nil])
        let came = expectation(description: "answered")
        let began = Date()
        var accepted = -1
        NostrDelivery.send(payload: "{}", receiver: try receiver(), relays: three) { r in
            if case .success(let a) = r { accepted = a.accepted.count }
            came.fulfill()
        }
        wait(for: [came], timeout: 8)
        XCTAssertEqual(accepted, 1)
        XCTAssertEqual(Date().timeIntervalSince(began), 0.1 + NostrDelivery.graceAfterFirst, accuracy: 1)
    }

    /// Every relay refusing is answered at the last refusal, with none taken; and nothing is left counted out.
    func testEveryRelayRefusingIsARefusalAndLeavesNothingOut() throws {
        let before = Route.out
        standIn(["wss://a.example": (0.05, "no"), "wss://b.example": (0.1, "no"), "wss://c.example": (0.15, "no")])
        let came = expectation(description: "answered")
        var accepted = -1
        NostrDelivery.send(payload: "{}", receiver: try receiver(), relays: three) { r in
            if case .success(let a) = r { accepted = a.accepted.count }
            came.fulfill()
        }
        wait(for: [came], timeout: 3)
        XCTAssertEqual(accepted, 0)
        XCTAssertEqual(Route.out, before)
    }

    /// A NOTICE that says no is the relay's refusal; one that says something else is not.
    func testANoticeThatRefusesIsARefusal() {
        XCTAssertEqual(NostrDelivery.reading("[\"NOTICE\",\"rate-limited: slow down\"]", id: "x"), "the relay said: rate-limited: slow down")
        XCTAssertNotNil(NostrDelivery.reading("[\"NOTICE\",\"blocked: not allowed\"]", id: "x"))
        XCTAssertNotNil(NostrDelivery.reading("[\"NOTICE\",\"ERROR: bad msg\"]", id: "x"))
        XCTAssertNil(NostrDelivery.reading("[\"NOTICE\",\"welcome to the relay\"]", id: "x"))
        XCTAssertEqual(NostrDelivery.reading("[\"OK\",\"x\",true,\"\"]", id: "x"), "")
    }
}
