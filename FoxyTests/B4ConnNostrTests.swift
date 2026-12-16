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

    /// Every test starts with no relay skipped: `NostrInbox.RelayHealth.shared` lives for the run, and a test's
    /// deliberate refusals would otherwise skip a relay for the tests after it.
    override func setUp() {
        super.setUp()
        NostrInbox.RelayHealth.shared.clear()
    }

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

    // MARK: REL-CONN-03

    /// A relay's socket whose reads the test answers, and whose sends it records.
    final class Wire: NostrRelaySocket {
        var sent: [String] = []
        var reader: ((Swift.Result<String, Error>) -> Void)?
        var ended = false
        func sendText(_ text: String, _ done: @escaping (Error?) -> Void) { sent.append(text); done(nil) }
        func receiveText(_ done: @escaping (Swift.Result<String, Error>) -> Void) { reader = done }
        func end() { ended = true }
        /// The relay says `line` (on the main queue, where the inbox reads).
        func say(_ line: String) { let r = reader; reader = nil; r?(.success(line)) }
        func die() { let r = reader; reader = nil; r?(.failure(URLError(.networkConnectionLost))) }
        var subscription: String? {
            guard let first = sent.first, let data = first.data(using: .utf8),
                  let parts = (try? JSONSerialization.jsonObject(with: data)) as? [Any] else { return nil }
            return parts[1] as? String
        }
    }

    private func drain(_ seconds: TimeInterval = 0.05) { RunLoop.current.run(until: Date().addingTimeInterval(seconds)) }

    /// A request's inbox that reconnects: a relay whose socket dies, or that closes the REQ, is asked again on a circuit of
    /// its own, with the same REQ; closed, nothing is asked again.
    func testAListeningInboxAsksARelayAgainAfterItGoes() throws {
        let inbox = try XCTUnwrap(NostrInbox(onPayment: { _ in }))
        inbox.reconnects = true
        inbox.reconnectBase = 0.05
        inbox.reconnectMost = 0.1
        var wires: [String: [Wire]] = [:]
        var circuits: [String] = []
        inbox.connect = { url, circuit in
            let w = Wire()
            wires[url.absoluteString, default: []].append(w)
            circuits.append(circuit)
            return w
        }
        var ok: Bool?
        inbox.open { ok = $0 }
        XCTAssertTrue(waitFor(2) { ok == true })
        let relay = try XCTUnwrap(wires.keys.sorted().first)
        let first = try XCTUnwrap(wires[relay]?.first)
        let req = first.sent.first
        first.die()
        XCTAssertTrue(waitFor(6) { (wires[relay]?.count ?? 0) == 2 }, "a relay whose socket died was not asked again")
        let second = try XCTUnwrap(wires[relay]?.last)
        XCTAssertEqual(second.sent.first, req, "asked again for something else")
        XCTAssertEqual(Set(circuits).count, circuits.count, "a circuit used twice")
        XCTAssertEqual(inbox.reconnected, 1)
        // a CLOSED for its REQ: let go, and asked again (once the new socket is read, as the inbox reads it)
        XCTAssertTrue(waitFor(2) { second.reader != nil })
        second.say("[\"CLOSED\",\"\(second.subscription ?? "")\",\"rate-limited: slow down\"]")
        XCTAssertTrue(waitFor(6) { (wires[relay]?.count ?? 0) == 3 }, "a relay that closed the REQ was not asked again")
        XCTAssertTrue(second.ended)
        inbox.close()
        let count = wires[relay]?.count
        wires[relay]?.last?.die()
        drain(0.4)
        XCTAssertEqual(wires[relay]?.count, count, "asked again after the inbox closed")
    }

    /// B4-H04: an inbox whose every relay went is in its wait, not closed: it says so (`waitsForARelay`, what the bridge reuses
    /// rather than closing it), its nprofile is the same and its key unwiped, and the route coming back asks each relay again.
    func testAnInboxWhoseRelaysAllWentStillWaitsWithItsKey() throws {
        let inbox = try XCTUnwrap(NostrInbox(onPayment: { _ in }))
        defer { inbox.close() }
        inbox.reconnects = true
        inbox.reconnectBase = 30
        inbox.reconnectMost = 60
        var wires: [Wire] = []
        inbox.connect = { _, _ in let w = Wire(); wires.append(w); return w }
        XCTAssertFalse(inbox.waitsForARelay, "not before its open answered")
        var ok: Bool?
        inbox.open { ok = $0 }
        XCTAssertTrue(waitFor(2) { ok == true })
        let handed = try XCTUnwrap(inbox.nprofile)
        let first = wires.count
        XCTAssertTrue(waitFor(2) { wires.allSatisfy { $0.reader != nil } })
        wires.forEach { $0.die() }
        drain()
        XCTAssertFalse(inbox.isOpen, "no relay listens")
        XCTAssertTrue(inbox.waitsForARelay, "but it waits to ask again, its code out")
        XCTAssertEqual(inbox.nprofile, handed, "the same key")
        inbox.routeCameBack()
        XCTAssertTrue(waitFor(2) { wires.count == first * 2 }, "each relay asked again at once")
        inbox.close()
        XCTAssertFalse(inbox.waitsForARelay)
    }

    /// A relay whose first REQ never goes (a WebSocket the relay refuses, as relay.damus.io did every listen, 2026-11-28).
    final class Refusing: NostrRelaySocket {
        func sendText(_ text: String, _ done: @escaping (Error?) -> Void) { done(URLError(.badServerResponse)) }
        func receiveText(_ done: @escaping (Swift.Result<String, Error>) -> Void) {}
        func end() {}
    }

    /// Build 29: two listens in a row where one relay refuses and the others take their REQ, and every inbox skips that relay
    /// for the run (`RelayHealth`, shared by all of them): it is not opened again, not even to be asked again after its wait,
    /// while it stays in the nprofile. A listen where every relay fails counts against none of them.
    func testARelayThatRefusesTwoListensIsSkippedByEveryInbox() throws {
        let health = NostrInbox.RelayHealth()
        let bad = try XCTUnwrap(NostrInbox.relays.first)
        var opened: [String] = []
        func inbox(_ refuseAll: Bool = false) throws -> NostrInbox {
            let i = try XCTUnwrap(NostrInbox(onPayment: { _ in }))
            i.health = health
            i.reconnects = true
            i.reconnectBase = 0.05
            i.reconnectMost = 0.1
            i.connect = { url, _ in
                opened.append(url.absoluteString)
                return (refuseAll || url.absoluteString == bad) ? Refusing() : Wire()
            }
            return i
        }
        // every relay failing at once (Tor, the network): nobody's fault
        let dark = try inbox(true)
        dark.open { _ in }
        drain(0.2)
        dark.close()
        XCTAssertTrue(health.skipped.isEmpty, "a listen where every relay failed counted against a relay")
        // two listens with the one relay refusing and the others taking their REQ
        for n in 1...2 {
            let one = try inbox()
            var ok: Bool?
            one.open { ok = $0 }
            XCTAssertTrue(waitFor(2) { ok == true }, "listen \(n) did not open on the good relays")
            drain(0.3)
            one.close()
        }
        XCTAssertEqual(health.skipped, [try XCTUnwrap(URL(string: bad)?.host)], "the relay that refused twice is not skipped")
        // the next inbox, and the one after, do not open it at all, and do not ask it again
        opened = []
        let third = try inbox()
        var ok: Bool?
        third.open { ok = $0 }
        XCTAssertTrue(waitFor(2) { ok == true })
        drain(0.4)
        XCTAssertFalse(opened.contains(bad), "a skipped relay was opened again")
        XCTAssertEqual(Set(opened).count, NostrInbox.relays.prefix(NostrInbox.mostRelays).count - 1, "the other relays are asked as before")
        XCTAssertTrue(try XCTUnwrap(third.nprofile).count > 0)
        third.close()
        // every relay skipped would leave none: then all are asked
        XCTAssertEqual(health.usable([try XCTUnwrap(URL(string: bad))]).count, 1)
    }

    /// Red team of b5/build29-log (M1): a reconnect's failure is not a listen's, so a blip on one relay's circuit, or every
    /// relay failing together after a good listen (a network move), skips nothing.
    final class RefusingBadURL: NostrRelaySocket {
        func sendText(_ text: String, _ done: @escaping (Error?) -> Void) { done(URLError(.badURL)) }
        func receiveText(_ done: @escaping (Swift.Result<String, Error>) -> Void) {}
        func end() {}
    }

    func testABlipOnOneRelaysCircuitDoesNotSkipIt() throws {
        let health = NostrInbox.RelayHealth()
        let victim = try XCTUnwrap(NostrInbox.relays.first)
        var blip = false
        var victimOpens = 0
        var wires: [String: Wire] = [:]
        let i = try XCTUnwrap(NostrInbox(onPayment: { _ in }))
        i.health = health
        i.reconnects = true
        i.reconnectBase = 0.05
        i.reconnectMost = 0.1
        i.connect = { url, _ in
            if url.absoluteString == victim { victimOpens += 1 }
            if blip && url.absoluteString == victim { return RefusingBadURL() }
            let w = Wire(); wires[url.absoluteString] = w; return w
        }
        var ok: Bool?
        i.open { ok = $0 }
        drain(0.3)
        XCTAssertEqual(ok, true)
        XCTAssertTrue(health.skipped.isEmpty)
        // a blip on the victim's circuit only: its socket drops and its next two reconnects cannot open a stream
        blip = true
        (wires[victim] as Wire?)?.die()
        drain(4.5)
        blip = false
        drain(0.5)
        XCTAssertGreaterThan(victimOpens, 1, "the victim was not asked again")
        XCTAssertTrue(health.skipped.isEmpty, "a relay was skipped for the whole run after a one-second blip on its own circuit")
        i.close()
    }

    func testEveryRelayFailingTogetherAfterAGoodListenCountsAgainstNone() throws {
        let health = NostrInbox.RelayHealth()
        var dark = false
        var wires: [Wire] = []
        let i = try XCTUnwrap(NostrInbox(onPayment: { _ in }))
        i.health = health
        i.reconnects = true
        i.reconnectBase = 0.05
        i.reconnectMost = 0.1
        i.connect = { _, _ in if dark { return RefusingBadURL() }; let w = Wire(); wires.append(w); return w }
        var ok: Bool?
        i.open { ok = $0 }
        drain(0.3)
        XCTAssertEqual(ok, true)
        // Tor drops every circuit at once (a network move): all sockets die, every reconnect fails
        dark = true
        wires.forEach { $0.die() }
        drain(4.5)
        XCTAssertTrue(health.skipped.isEmpty, "an outage where every relay failed together counted against them")
        i.close()
    }

    /// A skip lasts half an hour, and only a move to another network clears it (Build 30, the keeper): Tor's route opening
    /// again, which it does on every return, keeps it.
    func testASkipExpiresAndOnlyANetworkMoveClearsIt() throws {
        let health = NostrInbox.RelayHealth()
        var at = Date()
        health.now = { at }
        let url = try XCTUnwrap(URL(string: "wss://relay.example"))
        health.failed(url)
        XCTAssertTrue(health.failed(url))
        XCTAssertTrue(health.skips(url))
        at = at.addingTimeInterval(NostrInbox.RelayHealth.skipFor + 1)
        XCTAssertFalse(health.skips(url), "still skipped after its half hour")
        health.failed(url)
        XCTAssertFalse(health.skips(url), "one failure after the skip ran out skipped it again")
        health.failed(url)
        XCTAssertTrue(health.skips(url))
        health.clear()
        XCTAssertFalse(health.skips(url))
        XCTAssertTrue(health.skipped.isEmpty)
        // the shared one is kept as the route opens (a return), and cleared by a move to another network
        let shared = NostrInbox.RelayHealth.shared
        shared.failed(url); shared.failed(url)
        XCTAssertTrue(shared.skips(url))
        NotificationCenter.default.post(name: NostrInbox.routeOpened, object: nil)
        XCTAssertTrue(shared.skips(url), "the route opening on a return cleared the shared record")
        NotificationCenter.default.post(name: NostrInbox.networkMoved, object: nil)
        XCTAssertFalse(shared.skips(url), "a move to another network did not clear the shared record")
    }

    // MARK: Build 30, a return's Ecash ID listen

    /// relay.damus.io is never listened on by the Ecash ID's day inbox, but stays in every nprofile and in what a payment
    /// goes to; and every other inbox (a request's, the till's, the card box, ANY WALLET) still listens there, as another
    /// wallet may post to it alone (review of b30/return-speed, H1).
    func testOnlyTheEcashIDDayInboxSkipsDamus() throws {
        XCTAssertTrue(NostrInbox.relays.contains("wss://relay.damus.io"), "a payer is no longer told to post there")
        XCTAssertTrue(NostrDelivery.fallbackRelays.contains("wss://relay.damus.io"), "a payment no longer goes there")
        XCTAssertFalse(NostrInbox.listenRelays.contains("wss://relay.damus.io"))
        XCTAssertEqual(NostrInbox.listenRelays.count, NostrInbox.relays.count - 1)
        // a request's inbox: every relay, damus too
        do {
            var opened: [String] = []
            let i = try XCTUnwrap(NostrInbox(onPayment: { _ in }))
            i.health = NostrInbox.RelayHealth()
            i.connect = { url, _ in opened.append(url.host ?? ""); return Wire() }
            i.open { _ in }
            drain(0.05)
            XCTAssertTrue(opened.contains("relay.damus.io"), "a request's inbox no longer listens on relay.damus.io")
            let profile = try XCTUnwrap(i.nprofile)
            // (a request names one relay since Build 30, 8fc89c62 `hintRelay`: one of the inbox's own, while it listens on them all)
            XCTAssertTrue(NostrInbox.relays.prefix(NostrInbox.mostRelays).contains(i.hintRelay), "the request names a relay the inbox is not on")
            XCTAssertEqual(profile, try XCTUnwrap(Bech32.nprofile(pubkey: i.pubkey, relays: [i.hintRelay])))
            i.close()
        }
        // an inbox of several keys at every relay (the till's, ANY WALLET): damus too
        do {
            var opened: [String] = []
            let wanted = [NostrInbox.Wanted(secrets: [try NostrCrypto.newKey()], since: 1_700_000_000)]
            let i = try XCTUnwrap(NostrInbox(asks: wanted, label: "test every", pages: 1, everyRelay: true, onPayment: { _ in }))
            i.health = NostrInbox.RelayHealth()
            i.connect = { url, _ in opened.append(url.host ?? ""); return Wire() }
            i.open { _ in }
            drain(0.05)
            XCTAssertTrue(opened.contains("relay.damus.io"), "an every-relay inbox no longer listens on relay.damus.io")
            i.close()
        }
        // one relay at a time (the card box) by default: damus among them
        XCTAssertEqual(try XCTUnwrap(NostrInbox(asks: [NostrInbox.Wanted(secrets: [try NostrCrypto.newKey()], since: 1)],
                                                label: "test box", pages: 1, onPayment: { _ in })).listenOn, NostrInbox.relays)
        // the Ecash ID's day inbox, one relay at a time, picks among the listened ones only
        for _ in 0..<12 {
            var opened: [String] = []
            let wanted = [NostrInbox.Wanted(secrets: [try NostrCrypto.newKey()], since: 1_700_000_000)]
            let i = try XCTUnwrap(NostrInbox(asks: wanted, label: "test ids", pages: 1, onPayment: { _ in }))
            i.health = NostrInbox.RelayHealth()
            i.relaysWanted = 2
            i.listenOn = NostrInbox.listenRelays
            i.connect = { url, _ in opened.append(url.host ?? ""); return Refusing() }
            i.open { _ in }
            drain(0.05)
            XCTAssertFalse(opened.isEmpty)
            XCTAssertFalse(opened.contains("relay.damus.io"), "the Ecash ID's inbox asked relay.damus.io")
            i.close()
        }
        // and only that inbox is told so in the app
        let bridge = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/FoxyBridge+CashuID.swift"), encoding: .utf8)
        XCTAssertEqual(bridge.components(separatedBy: "listenOn = NostrInbox.listenRelays").count - 1, 1)
        let day = try XCTUnwrap(bridge.range(of: "label: \"ecash id inbox\", pages: Self.cashuIdPages,\n                                     stablePads: true"))
        let set = try XCTUnwrap(bridge.range(of: "inbox.listenOn = NostrInbox.listenRelays"))
        XCTAssertLessThan(day.upperBound, set.lowerBound)
        XCTAssertLessThan(bridge.distance(from: day.upperBound, to: set.lowerBound), 900, "not set on the day inbox")
        for file in ["Foxy/Bridge/FoxyBridge+Till.swift", "Foxy/Bridge/FoxyBridge+CardMail.swift", "Foxy/Bridge/FoxyBridge+Delivery.swift"] {
            let src = try String(contentsOf: repoRoot().appendingPathComponent(file), encoding: .utf8)
            XCTAssertFalse(src.contains("listenRelays") || src.contains("notListened"), "\(file) skips relays")
        }
    }

    /// M1 (review of b30/return-speed): only relays the Ecash ID's inbox listens on make a payment's quorum. Taken by
    /// relay.damus.io and relay.primal.net, with relay.minibits.cash not answering, it waits the grace after primal: one
    /// readable copy is not two.
    func testAPaymentsQuorumCountsOnlyListenedRelays() throws {
        typealias D = NostrDelivery
        XCTAssertNil(D.verdict(accepted: 2, answered: 2, total: 3, graceOver: false, counted: 1, countable: 2),
                     "damus and one other made the quorum")
        XCTAssertEqual(D.verdict(accepted: 2, answered: 2, total: 3, graceOver: false, counted: 2, countable: 2), .taken)
        XCTAssertEqual(D.verdict(accepted: 2, answered: 2, total: 3, graceOver: true, counted: 1, countable: 2), .taken)
        XCTAssertEqual(D.verdict(accepted: 2, answered: 2, total: 2, graceOver: false, counted: 1, countable: 1), .taken,
                       "the one listened relay asked is the whole quorum")
        XCTAssertEqual(D.verdict(accepted: 1, answered: 1, total: 1, graceOver: false, counted: 0, countable: 0), .taken,
                       "where no relay asked is listened on, each counts")
        let (damus, primal, minibits) = ("wss://relay.damus.io", "wss://relay.primal.net", "wss://relay.minibits.cash")
        standIn([damus: (0.05, nil), primal: (0.1, nil), minibits: nil])
        let came = expectation(description: "answered")
        let began = Date()
        var accepted = -1
        var took: TimeInterval = 0
        // (a payment to an Ecash ID: only such a payment is held to the listened relays, review 2 of b30/return-speed, M1)
        NostrDelivery.send(payload: "{}", receiver: try receiver(), relays: [damus, primal, minibits], toEcashID: true) { r in
            if case .success(let a) = r { accepted = a.accepted.count }
            took = Date().timeIntervalSince(began)
            came.fulfill()
        }
        wait(for: [came], timeout: 8)
        XCTAssertEqual(accepted, 2)
        XCTAssertEqual(took, 0.1 + NostrDelivery.graceAfterFirst, accuracy: 1, "answered sent with one copy Foxy reads")
        // primal and minibits: at the second, as before
        standIn([damus: nil, primal: (0.05, nil), minibits: (0.1, nil)])
        let again = expectation(description: "answered again")
        let began2 = Date()
        var took2: TimeInterval = 9
        NostrDelivery.send(payload: "{}", receiver: try receiver(), relays: [damus, primal, minibits], toEcashID: true) { _ in
            took2 = Date().timeIntervalSince(began2)
            again.fulfill()
        }
        wait(for: [again], timeout: 5)
        XCTAssertLessThan(took2, 1.5)
    }

    /// M2 (review of b30/return-speed): a skip never leaves a listen fewer relays than it must hear (`relaysWanted`).
    func testASkipNeverLeavesAListenFewerRelaysThanItWants() throws {
        let health = NostrInbox.RelayHealth()
        let two = NostrInbox.listenRelays.compactMap(URL.init(string:))
        XCTAssertEqual(two.count, 2)
        health.failed(two[0]); health.failed(two[0])
        XCTAssertTrue(health.skips(two[0]))
        // (the skipped one made up after the other: review 2 of b30/return-speed, M3)
        XCTAssertEqual(health.usable(two, wanted: 2), [two[1], two[0]], "a listen that must hear two was left one")
        XCTAssertEqual(health.usable(two), [two[1]], "a listen that must hear one still skips")
        let three = NostrInbox.relays.compactMap(URL.init(string:))
        let other = NostrInbox.RelayHealth()
        other.failed(three[0]); other.failed(three[0])
        XCTAssertEqual(other.usable(three, wanted: 2), [three[1], three[2]])
        other.failed(three[1]); other.failed(three[1])
        // (the one not skipped first, then the skipped one made up: review 2 of b30/return-speed, M3)
        XCTAssertEqual(other.usable(three, wanted: 2), [three[2], three[0]], "made up from the skipped, in their order")
        XCTAssertEqual(other.usable(three), [three[2]])
        // the Ecash ID's day inbox, its one of two skipped, asks both
        var opened: [String] = []
        let wanted = [NostrInbox.Wanted(secrets: [try NostrCrypto.newKey()], since: 1_700_000_000)]
        let i = try XCTUnwrap(NostrInbox(asks: wanted, label: "test ids", pages: 1, onPayment: { _ in }))
        i.health = health
        i.relaysWanted = 2
        i.listenOn = NostrInbox.listenRelays
        i.connect = { url, _ in opened.append(url.host ?? ""); return Refusing() }
        i.open { _ in }
        XCTAssertTrue(waitFor(2) { Set(opened).count == 2 }, "the skipped relay of two was not asked")
        i.close()
    }

    /// M2: Foxy's own switch of Tor's network off and on clears the shared record, as it cut every socket a listen had.
    func testFoxysOwnTorRestartClearsTheRelaysRecord() throws {
        let url = try XCTUnwrap(URL(string: NostrInbox.relays[1]))
        let shared = NostrInbox.RelayHealth.shared
        defer { shared.clear() }
        shared.failed(url); shared.failed(url)
        XCTAssertTrue(shared.skips(url))
        NotificationCenter.default.post(name: NostrInbox.torRestarted, object: nil)
        XCTAssertFalse(shared.skips(url), "Foxy's Tor restart did not clear the record")
        // and the nudge posts it, as it switches the network off and once it is back on
        let tor = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Tor/TorService.swift"), encoding: .utf8)
        let head = try XCTUnwrap(tor.range(of: "    private static func nudge() {"))
        let rest = tor[head.upperBound...]
        let end = try XCTUnwrap(rest.range(of: "\n    }\n"))
        XCTAssertEqual(rest[..<end.lowerBound].components(separatedBy: "postTorRestarted()").count - 1, 2)
    }

    // MARK: Review 2 of b30/return-speed

    /// M1: a payment to any wallet but an Ecash ID (cashu.me, Minibits, a till, ANY WALLET, a request's inbox) keeps the
    /// verdict and timing it had before Build 30: relay.damus.io counts. Taken by damus at once and by another relay only at
    /// 6 s, it is answered at the grace after damus, not at 6 s; taken by damus and primal, at primal's answer.
    func testAPaymentToAnyOtherWalletKeepsTheOldVerdictAndTiming() throws {
        let (damus, primal, minibits) = ("wss://relay.damus.io", "wss://relay.primal.net", "wss://relay.minibits.cash")
        let slow = "wss://relay.slow-wallet.example"
        standIn([damus: (0.05, nil), slow: (6, nil)])
        let came = expectation(description: "answered")
        let began = Date()
        var took: TimeInterval = 99
        var accepted: [String] = []
        NostrDelivery.send(payload: "{}", receiver: try receiver(), relays: [damus, slow]) { r in
            if case .success(let a) = r { accepted = a.accepted }
            took = Date().timeIntervalSince(began)
            came.fulfill()
        }
        wait(for: [came], timeout: 9)
        XCTAssertEqual(accepted, [damus])
        XCTAssertEqual(took, 0.05 + NostrDelivery.graceAfterFirst, accuracy: 0.8, "a send to another wallet waited for a relay not damus")
        // (the slow relay's own answer within this test, not in another's)
        drain(max(0, 6.3 - Date().timeIntervalSince(began)))
        standIn([damus: (0.05, nil), primal: (0.1, nil), minibits: nil])
        let again = expectation(description: "answered again")
        let began2 = Date()
        var took2: TimeInterval = 99
        NostrDelivery.send(payload: "{}", receiver: try receiver(), relays: [damus, primal, minibits]) { _ in
            took2 = Date().timeIntervalSince(began2)
            again.fulfill()
        }
        wait(for: [again], timeout: 6)
        XCTAssertLessThan(took2, 1.5, "damus and primal no longer made the quorum of a send to another wallet")
    }

    /// M2: for a payment to an Ecash ID, taken by no relay its inbox listens on (relay.damus.io alone) is refused, so the
    /// payer keeps it and tries again; the verdict of every other payment is unchanged.
    func testAnEcashIDPaymentOnlyDamusTookIsRefused() {
        typealias D = NostrDelivery
        XCTAssertEqual(D.verdict(accepted: 1, answered: 3, total: 3, graceOver: false, counted: 0, countable: 2), .refused,
                       "taken by damus alone, an Ecash ID payment was answered sent")
        XCTAssertNil(D.verdict(accepted: 1, answered: 1, total: 3, graceOver: true, counted: 0, countable: 2),
                     "damus alone started the grace")
        XCTAssertEqual(D.verdict(accepted: 2, answered: 3, total: 3, graceOver: false, counted: 1, countable: 2), .taken)
        XCTAssertEqual(D.verdict(accepted: 1, answered: 3, total: 3, graceOver: false), .taken, "another wallet's verdict moved")
        XCTAssertEqual(D.verdict(accepted: 0, answered: 3, total: 3, graceOver: false), .refused)
    }

    /// M2, through the send and the bridge: damus takes it, primal and minibits refuse. To an Ecash ID the answer is refused
    /// (the bridge says no relay took it); to anyone else it is taken, as before. The page's flag reaches the send.
    func testAnEcashIDSendOnlyDamusTookAnswersRefused() throws {
        let (damus, primal, minibits) = ("wss://relay.damus.io", "wss://relay.primal.net", "wss://relay.minibits.cash")
        for toEcashID in [true, false] {
            standIn([damus: (0.05, nil), primal: (0.1, "blocked"), minibits: (0.15, "blocked")])
            let came = expectation(description: "answered")
            var answer: NostrDelivery.Result?
            NostrDelivery.send(payload: "{}", receiver: try receiver(), relays: [damus, primal, minibits], toEcashID: toEcashID) { r in
                if case .success(let a) = r { answer = a }
                came.fulfill()
            }
            wait(for: [came], timeout: 5)
            XCTAssertEqual(answer?.accepted, [damus])
            XCTAssertEqual(answer?.verdict, toEcashID ? .refused : .taken, toEcashID ? "to an Ecash ID" : "to another wallet")
        }
        let bridge = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/FoxyBridge+Delivery.swift"), encoding: .utf8)
        let start = try XCTUnwrap(bridge.range(of: "func handleNostrSend("))
        let end = try XCTUnwrap(bridge.range(of: "func handleOnionPost(", range: start.upperBound..<bridge.endIndex))
        let body = String(bridge[start.lowerBound..<end.lowerBound])
        XCTAssertTrue(body.contains("let toEcashID = (body[\"ecashId\"] as? Bool) == true") && body.contains("toEcashID: toEcashID"), "the page's flag does not reach the send")
        XCTAssertTrue(body.contains("guard answer.verdict == .taken, !answer.accepted.isEmpty else {"), "the bridge answers by `accepted` alone")
    }

    /// M3: a one-relay-at-a-time listen (the Ecash ID's day inbox) whose two relays include a skipped one asks the good one
    /// first, every time; the skipped one only after.
    func testASkippedRelayIsNeverAskedFirstWhileAGoodOneIsThere() throws {
        let two = NostrInbox.listenRelays.compactMap(URL.init(string:))
        XCTAssertEqual(two.count, 2)
        var firstSkipped = 0
        for _ in 0..<40 {
            let health = NostrInbox.RelayHealth()
            health.failed(two[0]); health.failed(two[0])
            XCTAssertTrue(health.skips(two[0]))
            var opened: [String] = []
            let wanted = [NostrInbox.Wanted(secrets: [try NostrCrypto.newKey()], since: 1_700_000_000)]
            let i = try XCTUnwrap(NostrInbox(asks: wanted, label: "test ids", pages: 1, onPayment: { _ in }))
            i.health = health
            i.relaysWanted = 2
            i.listenOn = NostrInbox.listenRelays
            i.connect = { url, _ in opened.append(url.host ?? ""); return Refusing() }
            i.open { _ in }
            XCTAssertTrue(waitFor(2) { opened.count == 2 })
            if opened.first == two[0].host { firstSkipped += 1 }
            i.close()
        }
        XCTAssertEqual(firstSkipped, 0, "the skipped relay was asked first in \(firstSkipped) of 40 listens")
    }

    /// LOW: a relay's host is matched as every relay's is (`NostrDelivery.relayName`): a trailing dot or capitals do not
    /// make relay.damus.io a listened relay.
    func testAListenedRelayIsMatchedByItsHostAsRead() throws {
        for text in ["wss://relay.damus.io", "wss://relay.damus.io.", "wss://RELAY.Damus.IO.", "wss://relay.damus.io./"] {
            XCTAssertFalse(NostrInbox.listened(try XCTUnwrap(URL(string: text))), "\(text) counted as a listened relay")
        }
        XCTAssertTrue(NostrInbox.listened(try XCTUnwrap(URL(string: "wss://relay.primal.net."))))
    }

    /// LOW: after Foxy's own switch of Tor's network off and on, a socket that the switch cut and that says so late counts
    /// against no relay for a moment (`quietAfterRestart`); after that, failures count again.
    func testASocketCutByFoxysTorRestartDoesNotCountLate() throws {
        let url = try XCTUnwrap(URL(string: NostrInbox.relays[1]))
        let shared = NostrInbox.RelayHealth.shared
        var at = Date()
        let saved = shared.now
        shared.now = { at }
        defer { shared.now = saved; shared.clear() }
        NotificationCenter.default.post(name: NostrInbox.torRestarted, object: nil)
        at = at.addingTimeInterval(2)
        shared.failed(url); shared.failed(url)
        XCTAssertFalse(shared.skips(url), "a failure just after Foxy's Tor restart counted against the relay")
        at = at.addingTimeInterval(60)
        shared.failed(url); shared.failed(url)
        XCTAssertTrue(shared.skips(url), "failures long after the restart no longer count")
    }

    /// Today's REQs go first and stay open (`stayOpen`): one that ends frees no slot and is not closed, while an older
    /// one that ends is closed for the next, as before. At most half of `mostOpen` are kept.
    func testTodaysREQsStayOpenWhileTheOlderOnesTurn() throws {
        let wanted = (0..<24).map { _ in NostrInbox.Wanted(secrets: [try! NostrCrypto.newKey()], since: 1_700_000_000) }
        let i = try XCTUnwrap(NostrInbox(asks: wanted, label: "test ids", pages: 1, mostOpen: NostrInbox.mostOpenAsks, onPayment: { _ in }))
        defer { i.close() }
        i.health = NostrInbox.RelayHealth()
        i.stayOpen = 3
        var wires: [Wire] = []
        i.connect = { _, _ in let w = Wire(); wires.append(w); return w }
        i.open { _ in }
        drain(0.05)
        let w = try XCTUnwrap(wires.first)
        XCTAssertEqual(w.sent.count, NostrInbox.mostOpenAsks)
        for k in 0..<3 { i.took("[\"EOSE\",\"\(i.asks[k].subscription)\"]", relay: 0) }
        drain(0.05)
        XCTAssertEqual(w.sent.count, NostrInbox.mostOpenAsks, "one of today's REQs was closed, or freed a slot")
        XCTAssertFalse(w.sent.contains { $0.hasPrefix("[\"CLOSE\"") })
        i.took("[\"EOSE\",\"\(i.asks[5].subscription)\"]", relay: 0)
        drain(0.05)
        XCTAssertEqual(w.sent.suffix(2).first, "[\"CLOSE\",\"\(i.asks[5].subscription)\"]", "an older REQ that ended was not closed for the next")
        XCTAssertEqual(w.sent.count, NostrInbox.mostOpenAsks + 2)
        // never more than half of the slots
        i.stayOpen = 40
        XCTAssertEqual(i.keptOpen, NostrInbox.mostOpenAsks / 2)
    }

    /// A wrap whose payment the page has handled already (`skipWraps`, from the page's memory) is neither opened nor
    /// handed on; any other is, with its id (`onPaymentWrap`).
    func testAWrapThePageHandledIsNotReadAgain() throws {
        let q = try NostrCrypto.newKey()
        let key = try NostrCrypto.publicKey(of: q)
        let wanted = [NostrInbox.Wanted(secrets: [q], since: 1_700_000_000, whose: [4])]
        let i = try XCTUnwrap(NostrInbox(asks: wanted, label: "test ids", pages: 1, onPayment: { _ in }))
        defer { i.close() }
        var got: [(String, Int, String)] = []
        i.onPaymentWrap = { body, index, wrap in got.append((body, index, wrap)) }
        let old = try NostrEvent.giftWrapped(payload: "{\"old\":1}", receiver: key)
        let new = try NostrEvent.giftWrapped(payload: "{\"new\":1}", receiver: key)
        i.skipWraps = [old.id]
        for wrap in [old, new] { i.took("[\"EVENT\",\"\(i.asks[0].subscription)\"," + NostrEvent.json(wrap) + "]") }
        XCTAssertEqual(got.map { $0.0 }, ["{\"new\":1}"], "a wrap the page handled was handed on again")
        XCTAssertEqual(got.first?.1, 4)
        XCTAssertEqual(got.first?.2, new.id)
    }

    /// An inbox that does not reconnect (a one-off look) lets a relay that goes stay gone.
    func testAOneOffLookDoesNotAskAgain() throws {
        let inbox = try XCTUnwrap(NostrInbox(onPayment: { _ in }))
        inbox.reconnectBase = 0.05
        var made: [Wire] = []
        inbox.connect = { _, _ in let w = Wire(); made.append(w); return w }
        inbox.open { _ in }
        XCTAssertTrue(waitFor(2) { !made.isEmpty && made.allSatisfy { $0.reader != nil } })
        let n = made.count
        made[0].die()
        drain(0.4)
        XCTAssertEqual(made.count, n)
        inbox.close()
    }

    /// A look at every relay that reports its end (the ANY WALLET keys', the copies'): a relay that never ends its REQ is
    /// let go at its deadline, and the end comes from the others; one that CLOSEs it is let go at once.
    func testAnEveryRelayLookEndsThoughOneRelayNeverDoes() throws {
        let wanted = [NostrInbox.Wanted(secrets: [try NostrCrypto.newKey()], since: 1_700_000_000)]
        let inbox = try XCTUnwrap(NostrInbox(asks: wanted, label: "test look", pages: 1, everyRelay: true, onPayment: { _ in }))
        // (the three relays of the list: the moves between relays are under test, not which ones are listened on, Build 30)
        inbox.listenOn = NostrInbox.relays
        inbox.relayDeadline = 0.2
        inbox.relayOverall = 1
        var ended = false
        inbox.onEnded = { ended = true }
        var made: [Wire] = []
        inbox.connect = { _, _ in let w = Wire(); made.append(w); return w }
        inbox.open { _ in }
        XCTAssertTrue(waitFor(2) { made.count >= 3 && made.allSatisfy { $0.reader != nil } })
        made[0].say("[\"EOSE\",\"\(made[0].subscription ?? "")\"]")
        made[1].say("[\"CLOSED\",\"\(made[1].subscription ?? "")\",\"error: shutting down\"]")
        // made[2] says nothing
        XCTAssertTrue(waitFor(2) { ended }, "the look never ended: one relay held it")
        XCTAssertTrue(made[1].ended && made[2].ended)
        // M2: but not whole: two relays were let go before their end, and what they hold was not read
        XCTAssertTrue(inbox.endedShort, "a look with relays let go read as whole")
        inbox.close()
    }

    /// M2: a look every relay ended is whole; and a relay paging slowly is given its overall clock again at each page.
    func testALookEveryRelayEndedIsWholeAndAPageMovesTheOverallClock() throws {
        let wanted = [NostrInbox.Wanted(secrets: [try NostrCrypto.newKey()], since: 1_700_000_000)]
        let inbox = try XCTUnwrap(NostrInbox(asks: wanted, label: "test look", pages: 1, everyRelay: true, onPayment: { _ in }))
        // (the three relays of the list: the moves between relays are under test, not which ones are listened on, Build 30)
        inbox.listenOn = NostrInbox.relays
        inbox.relayDeadline = 0.3
        inbox.relayOverall = 0.4
        var ended = false
        inbox.onEnded = { ended = true }
        var made: [Wire] = []
        inbox.connect = { _, _ in let w = Wire(); made.append(w); return w }
        inbox.open { _ in }
        XCTAssertTrue(waitFor(2) { made.count >= 3 && made.allSatisfy { $0.reader != nil } })
        for w in made { w.say("[\"EOSE\",\"\(w.subscription ?? "")\"]") }
        XCTAssertTrue(waitFor(2) { ended })
        XCTAssertFalse(inbox.endedShort)
        inbox.close()
        let source = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Nostr/NostrInbox.swift"), encoding: .utf8)
        XCTAssertTrue(source.contains("if manyDeadline[relay] != nil { armManyDeadline(relay, page: true) }"))
        let bridge = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/FoxyBridge+CashuID.swift"), encoding: .utf8)
        XCTAssertTrue(bridge.contains("guard lasting?.endedShort != true else {"), "ANY WALLET marks its requests asked with a relay unread")
        XCTAssertTrue(bridge.contains("Self.cashuIdCopiesCut(inbox.cutAsks.count, short: inbox.endedShort, asks: inbox.asks.count)"))
    }

    func testTheReconnectWaitIsAtRandomAndCapped() {
        for tries in 0..<5 {
            for _ in 0..<20 {
                let w = NostrInbox.reconnectWait(tries: tries, base: 2, most: 60)
                XCTAssertGreaterThanOrEqual(w, 1)
                XCTAssertLessThanOrEqual(w, min(60, 2 * pow(2, Double(min(tries, 6)))) + 0.001)
            }
        }
        let many = (0..<50).map { _ in NostrInbox.reconnectWait(tries: 4, base: 2, most: 60) }
        XCTAssertGreaterThan(Set(many.map { Int($0) }).count, 5, "not at random")
        // L3: a relay that always fails waits five to ten minutes once it has failed five times in a row
        for _ in 0..<20 { XCTAssertTrue((300...600).contains(NostrInbox.reconnectWait(tries: 5, base: 2, most: 60))) }
    }

    /// R2-L1: a relay waiting its long back-off is asked at once when the route opens, its tries from the first; one that
    /// fails again then waits from the first wait, not ten minutes.
    func testTheRouteOpeningAsksAWaitingRelayAtOnce() throws {
        let inbox = try XCTUnwrap(NostrInbox(onPayment: { _ in }))
        // (the three relays of the list: the moves between relays are under test, not which ones are listened on, Build 30)
        inbox.listenOn = NostrInbox.relays
        inbox.reconnects = true
        var made: [String: [Wire]] = [:]
        var up = true
        inbox.connect = { url, _ in
            guard up else { return nil }
            let w = Wire(); made[url.absoluteString, default: []].append(w); return w
        }
        inbox.open { _ in }
        XCTAssertTrue(waitFor(2) { made.values.allSatisfy { $0.first?.reader != nil } && made.count == 3 })
        let relay = try XCTUnwrap(made.keys.sorted().first)
        // the route goes: every dial fails, and the relay's tries climb into the long wait
        up = false
        inbox.reconnectBase = 0.001
        inbox.reconnectMost = 0.002
        made[relay]?.first?.die()
        XCTAssertTrue(waitFor(15) { inbox.reconnected >= 5 }, "the tries did not climb")
        let before = inbox.reconnected
        drain(1.5)
        XCTAssertEqual(inbox.reconnected, before, "not in the long wait")
        // the route opens: asked at once
        up = true
        NotificationCenter.default.post(name: NostrInbox.routeOpened, object: nil)
        drain(0.2)
        XCTAssertEqual(made[relay]?.count, 2, "the relay was not asked again when the route opened")
        inbox.close()
        NotificationCenter.default.post(name: NostrInbox.routeOpened, object: nil)
        drain(0.1)
        XCTAssertEqual(made[relay]?.count, 2, "asked again after the inbox closed")
    }
}
