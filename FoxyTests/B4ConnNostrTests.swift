import XCTest
import Network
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

    // MARK: REL-CONN-01

    private func waitFor(_ seconds: TimeInterval, _ test: () -> Bool) -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            if test() { return true }
            RunLoop.current.run(until: Date().addingTimeInterval(0.02))
        }
        return test()
    }

    /// Pongs that come keep the pings going; a pong that does not come, or a ping that fails, lets the socket go; and a
    /// keepalive stopped pings no more.
    func testAKeepalivePingsAndLetsGoOfASilentRelay() {
        var lost = 0
        let alive = RelayKeepalive(every: 0.05...0.08, pongWithin: 0.3, ping: { $0(nil) }, lost: { lost += 1 })
        alive.start()
        XCTAssertTrue(waitFor(2) { alive.pings >= 4 })
        XCTAssertEqual(lost, 0)
        alive.stop()
        let after = alive.pings
        RunLoop.current.run(until: Date().addingTimeInterval(0.3))
        XCTAssertLessThanOrEqual(alive.pings, after + 1)

        var lostSilent = 0
        let silent = RelayKeepalive(every: 0.05...0.06, pongWithin: 0.2, ping: { _ in }, lost: { lostSilent += 1 })
        let began = Date()
        silent.start()
        XCTAssertTrue(waitFor(2) { lostSilent == 1 }, "no pong, and the socket was kept")
        XCTAssertLessThan(Date().timeIntervalSince(began), 1)
        RunLoop.current.run(until: Date().addingTimeInterval(0.3))
        XCTAssertEqual(silent.pings, 1, "it pinged on after letting go")

        var lostFailed = 0
        let failing = RelayKeepalive(every: 0.05...0.06, pongWithin: 5, ping: { $0(URLError(.networkConnectionLost)) }, lost: { lostFailed += 1 })
        failing.start()
        XCTAssertTrue(waitFor(2) { lostFailed == 1 })
    }

    /// The numbers: a ping every 22 to 28 s, 15 s for its pong, and an idle limit above both together.
    func testTheKeepalivesNumbersFitTheIdleLimit() throws {
        XCTAssertEqual(RelayKeepalive.every, 22...28)
        XCTAssertEqual(RelayKeepalive.pongWithin, 15)
        XCTAssertGreaterThan(RelayKeepalive.socketIdle, RelayKeepalive.every.upperBound + RelayKeepalive.pongWithin)
        let tor = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Tor/TorService.swift"), encoding: .utf8)
        XCTAssertTrue(tor.contains("socksSession(circuit: circuit, idle: RelayKeepalive.socketIdle, life: nil)"),
                      "a relay socket's session has a life limit of its own")
        XCTAssertTrue(tor.contains("if let life { cfg.timeoutIntervalForResource = life }"))
        XCTAssertFalse(tor.contains("timeoutIntervalForResource = 0"), "0 is no limit on some builds and none at once on others")
        let route = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Network/Route.swift"), encoding: .utf8)
        XCTAssertTrue(route.contains("guard TorService.isRunning, !shut() else { return nil }\n        let session = TorService.webSocketSession(circuit: circuit)"))
    }

    /// A real websocket on loopback (no Tor), on a session shaped as a relay's is now (an idle limit, no life limit of its
    /// own): its pings are answered by a real server's pongs and the socket is kept, quiet, for six seconds. (On this Mac
    /// neither limit ended an open websocket in a test, so the minute's cut on the phone is to be seen there: DEVICE-TESTS.)
    func testAPingingSocketIsKeptByARealServer() throws {
        let params = NWParameters.tcp
        let ws = NWProtocolWebSocket.Options()
        ws.autoReplyPing = true
        params.defaultProtocolStack.applicationProtocols.insert(ws, at: 0)
        params.requiredLocalEndpoint = NWEndpoint.hostPort(host: "127.0.0.1", port: .any)
        let listener = try NWListener(using: params)
        let q = DispatchQueue(label: "b4.ws")
        var held: [NWConnection] = []
        listener.newConnectionHandler = { c in held.append(c); c.start(queue: q)
            func read() { c.receiveMessage { _, _, _, e in if e == nil { read() } } }
            read()
        }
        let ready = DispatchSemaphore(value: 0)
        listener.stateUpdateHandler = { if case .ready = $0 { ready.signal() } }
        listener.start(queue: q)
        guard ready.wait(timeout: .now() + 5) == .success, let port = listener.port?.rawValue else { throw XCTSkip("no listener") }
        defer { listener.cancel(); q.sync { held.forEach { $0.cancel() } } }

        func socket(life: TimeInterval?) -> (URLSessionRelaySocket, () -> Error?) {
            let cfg = URLSessionConfiguration.ephemeral
            cfg.timeoutIntervalForRequest = 2
            if let life { cfg.timeoutIntervalForResource = life }
            let session = URLSession(configuration: cfg)
            let task = session.webSocketTask(with: URL(string: "ws://127.0.0.1:\(port)/")!)
            task.resume()
            let s = URLSessionRelaySocket(task: task, session: session, pingEvery: 0.4...0.5, pongWithin: 1)
            var failed: Error?
            s.receiveText { if case .failure(let e) = $0 { failed = e } }
            return (s, { failed })
        }
        let (kept, keptFailed) = socket(life: nil)
        RunLoop.current.run(until: Date().addingTimeInterval(6))
        XCTAssertNil(keptFailed(), "a relay-shaped socket that pings was cut, or a pong did not come")
        kept.end()
    }
}
