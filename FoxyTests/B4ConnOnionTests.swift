import XCTest
import Network
#if canImport(FoxyOnion)
@testable import FoxyOnion
#else
@testable import Foxy
#endif

/// Build 4, connections that drop: the onion post and the loopback GET (REL-CONN-55, REL-CONN-29) and the onion inbox
/// (REL-CONN-30). Runs in tools/nativetests, where these files are their own module, FoxyOnion (no Tor: nothing is sent
/// through Tor; the loopback GET talks to a server of the test's own on 127.0.0.1), and in FoxyTests.
final class B4ConnOnionTests: XCTestCase {

    private func data(_ text: String) -> Data { Data(text.utf8) }

    /// A server on 127.0.0.1 that answers every connection with `answer` and then keeps it open (no FIN) for `hold`.
    private final class HoldingServer {
        let listener: NWListener
        private var held: [NWConnection] = []
        private let queue = DispatchQueue(label: "b4.holding")
        init(answer: Data, hold: TimeInterval) throws {
            let params = NWParameters.tcp
            params.requiredLocalEndpoint = NWEndpoint.hostPort(host: "127.0.0.1", port: .any)
            listener = try NWListener(using: params)
            listener.newConnectionHandler = { [weak self] conn in
                guard let self else { return }
                self.held.append(conn)
                conn.start(queue: self.queue)
                conn.receive(minimumIncompleteLength: 1, maximumLength: 4096) { _, _, _, _ in
                    conn.send(content: answer, completion: .contentProcessed { _ in })
                    self.queue.asyncAfter(deadline: .now() + hold) { conn.cancel() }
                }
            }
        }
        func start() throws -> UInt16 {
            let ready = DispatchSemaphore(value: 0)
            listener.stateUpdateHandler = { if case .ready = $0 { ready.signal() } }
            listener.start(queue: queue)
            guard ready.wait(timeout: .now() + 5) == .success, let port = listener.port?.rawValue else {
                throw XCTSkip("no loopback listener on this Mac")
            }
            return port
        }
        func stop() { listener.cancel(); queue.sync { held.forEach { $0.cancel() } } }
    }

    // MARK: REL-CONN-55

    /// An answer whole by its Content-Length is the answer at once, though the other side has not closed: it waited for
    /// the close, and Orbot holding the connection open held every poll to its five seconds.
    func testALoopbackAnswerWholeByItsLengthEndsBeforeTheClose() throws {
        let server = try HoldingServer(answer: data("HTTP/1.1 200 OK\r\nContent-Length: 11\r\n\r\n{\"ok\":true}"), hold: 10)
        let port = try server.start()
        defer { server.stop() }
        let came = expectation(description: "answered")
        let started = Date()
        var code: Int?
        var body = ""
        LoopbackHTTP.get(port: port, path: "/status", token: nil, timeout: 5) { c, b in
            code = c
            body = b
            came.fulfill()
        }
        wait(for: [came], timeout: 8)
        XCTAssertEqual(code, 200)
        XCTAssertEqual(body, "{\"ok\":true}")
        XCTAssertLessThan(Date().timeIntervalSince(started), 2, "the GET waited for a close that was not coming")
    }

    /// And one short of its length is still not whole: read on, and at the clock it is no answer.
    func testALoopbackAnswerShortOfItsLengthWaitsAndIsNoAnswer() throws {
        let server = try HoldingServer(answer: data("HTTP/1.1 200 OK\r\nContent-Length: 50\r\n\r\n{\"ok\":true}"), hold: 10)
        let port = try server.start()
        defer { server.stop() }
        let came = expectation(description: "answered")
        var code: Int? = -1
        LoopbackHTTP.get(port: port, path: "/status", token: nil, timeout: 1) { c, _ in code = c; came.fulfill() }
        wait(for: [came], timeout: 4)
        XCTAssertNil(code)
    }

    /// The onion post's reader: whole by Content-Length is done whatever the connection does next; short of it, read on
    /// while it is open, and broken where it broke off or closed.
    func testTheOnionPostReadsAnAnswerWholeByItsLengthWithoutTheClose() {
        let whole = data("HTTP/1.1 200 OK\r\nContent-Length: 11\r\n\r\n{\"ok\":true}")
        XCTAssertEqual(OnionPost.readStep(whole, closed: false, failed: false), .done(status: 200, body: "{\"ok\":true}"))
        XCTAssertEqual(OnionPost.readStep(whole, closed: false, failed: true), .done(status: 200, body: "{\"ok\":true}"))
        let short = data("HTTP/1.1 200 OK\r\nContent-Length: 30\r\n\r\n{\"ok\":true}")
        XCTAssertEqual(OnionPost.readStep(short, closed: false, failed: false), .more)
        XCTAssertEqual(OnionPost.readStep(short, closed: true, failed: false), .broken)
        XCTAssertEqual(OnionPost.readStep(short, closed: false, failed: true), .broken)
        // no length declared: only a clean close says it is whole
        let bare = data("HTTP/1.1 200 OK\r\n\r\n{\"ok\":true}")
        XCTAssertEqual(OnionPost.readStep(bare, closed: false, failed: false), .more)
        XCTAssertEqual(OnionPost.readStep(bare, closed: true, failed: false), .done(status: 200, body: "{\"ok\":true}"))
        XCTAssertEqual(OnionPost.readStep(bare, closed: false, failed: true), .broken)
        XCTAssertEqual(OnionPost.readStep(Data(count: OnionPost.largestAnswer + 1), closed: false, failed: false), .broken)
    }

    // MARK: REL-CONN-29

    /// Where an exchange was decides what its failure is: before the payment went, a break is an address not reached
    /// (tried again); after, for a payment, a break or a timeout is an answer lost (may have reached them).
    func testAFailureIsToldByWhetherThePaymentWent() {
        XCTAssertEqual(OnionPost.failure(.broken, sent: false, paying: true), .lostBeforeSending)
        XCTAssertEqual(OnionPost.failure(.timedOut, sent: false, paying: true), .timedOut, "nothing went: another road may be tried")
        XCTAssertEqual(OnionPost.failure(.broken, sent: true, paying: true), .answerLost)
        XCTAssertEqual(OnionPost.failure(.timedOut, sent: true, paying: true), .answerLost)
        XCTAssertEqual(OnionPost.failure(.broken, sent: true, paying: false), .broken, "a block explorer's GET is not a payment")
        XCTAssertEqual(OnionPost.failure(.timedOut, sent: true, paying: false), .timedOut)
        XCTAssertEqual(OnionPost.failure(.unreachable(0xF0), sent: false, paying: true), .unreachable(0xF0))
        // L1: a connection to Tor that failed after the payment went may have reached them
        XCTAssertEqual(OnionPost.failure(.noTor, sent: true, paying: true), .answerLost)
        XCTAssertEqual(OnionPost.failure(.noTor, sent: false, paying: true), .noTor)
        let inbox = (try? String(contentsOf: repoRoot().appendingPathComponent("Foxy/Network/OnionInbox.swift"), encoding: .utf8)) ?? ""
        XCTAssertTrue(inbox.contains("if !reported {\n                        report(nil)\n                        self.close()"), "L2: an open inbox closed on .waiting")
        XCTAssertTrue(inbox.contains("self.answering.remove(key)"), "L4")
    }

    /// Tor's codes for an address that will never be reached are told from the ones for one not found yet, and the page
    /// reads the two by their words: "could not be reached" is asked again, "cannot be reached" is not.
    func testAnAddressThatWillNeverBeReachedIsToldApart() {
        for code: UInt8 in [0xF1, 0xF4, 0xF5, 0xF6, 0x02, 0x05] {
            XCTAssertTrue(OnionPost.permanent(code), String(code, radix: 16))
            XCTAssertFalse(OnionPost.Failure.unreachable(code).text.contains("could not be reached"))
            XCTAssertTrue(OnionPost.Failure.unreachable(code).text.contains("cannot be reached"))
        }
        for code: UInt8 in [0xF0, 0xF2, 0xF3, 0xF7, 0x01, 0x04, 0x06] {
            XCTAssertFalse(OnionPost.permanent(code), String(code, radix: 16))
            XCTAssertTrue(OnionPost.Failure.unreachable(code).text.contains("could not be reached"))
        }
        XCTAssertTrue(OnionPost.Failure.lostBeforeSending.text.contains("could not be reached"), "a break before sending is asked again")
    }

    /// The answer's clock is longer than the receiver's own, and the page knows the phone's words for an answer lost.
    func testTheAnswerHasLongerThanTheReceiverTakes() throws {
        XCTAssertGreaterThan(OnionPost.answerPatience, OnionInbox.answerPatience)
        let page = try String(contentsOf: repoRoot().appendingPathComponent("build/wallet/07-request-delivery.js"), encoding: .utf8)
        XCTAssertTrue(page.contains("var ONION_MAYBE = /has the payment and did not say whether it took it/;"))
        XCTAssertTrue(OnionPost.answerLostText.contains("has the payment and did not say whether it took it"))
        XCTAssertTrue(page.contains("var ONION_ANSWER_MS = \(Int(OnionPost.answerPatience * 1000));"))
        let bridge = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/FoxyBridge+Delivery.swift"), encoding: .utf8)
        XCTAssertTrue(bridge.contains("timeout: ceiling, answerTimeout: OnionPost.answerPatience"), "the payer's post has no answer clock")
    }

    // MARK: REL-CONN-30

    /// Only a POST to the path over HTTP/1 is a payer's head: a GET to the right path held a place no newcomer could take.
    func testOnlyAPostToThePathIsAPayersHead() {
        XCTAssertTrue(HTTPRequestHead.headIsWhole(data("POST /p HTTP/1.1\r\nHost: x\r\n\r\n"), path: "/p"))
        XCTAssertFalse(HTTPRequestHead.headIsWhole(data("GET /p HTTP/1.1\r\nHost: x\r\n\r\n"), path: "/p"))
        XCTAssertFalse(HTTPRequestHead.headIsWhole(data("POST /p FOO/1.1\r\nHost: x\r\n\r\n"), path: "/p"))
        XCTAssertFalse(HTTPRequestHead.headIsWhole(data("POST /q HTTP/1.1\r\nHost: x\r\n\r\n"), path: "/p"))
    }

    /// Build 30 (item 524(a)): the request's secret path is 16 lower-case hex digits (64 bits), so the request's code is short enough
    /// for one still QR; it is fresh for each inbox, and the sender's reader (`[0-9a-f]{16,64}`) takes it.
    func testARequestsPathIsSixteenHexDigitsAndNeverTheSameTwice() {
        var seen = Set<String>()
        for _ in 0..<50 {
            let inbox = OnionInbox(note: "test", onPayment: { _, _ in })
            XCTAssertNotNil(inbox.path.range(of: #"\A/[0-9a-f]{16}\z"#, options: .regularExpression), "path: 16 hex digits")
            seen.insert(inbox.path)
        }
        XCTAssertEqual(seen.count, 50)
    }

    #if DEBUG
    /// An inbox listening on loopback (no Tor here: it makes no address, and its listener stays up for the test).
    private func openInbox(_ onPayment: @escaping (String, @escaping OnionInbox.Answer) -> Void) throws -> (OnionInbox, UInt16, String) {
        let inbox = OnionInbox(note: "test", onPayment: onPayment)
        let opened = expectation(description: "opened")
        inbox.open { _ in opened.fulfill() }
        wait(for: [opened], timeout: 5)
        guard let local = inbox.localURL, let port = local.port.flatMap({ UInt16(exactly: $0) }) else {
            throw XCTSkip("no loopback listener")
        }
        return (inbox, port, local.path)
    }

    /// One request on a connection of its own; `done` with what came back first (the connection is left open).
    private func ask(port: UInt16, _ request: String, _ done: @escaping (String) -> Void) -> NWConnection {
        let conn = NWConnection(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port)!, using: .tcp)
        conn.stateUpdateHandler = { state in
            guard case .ready = state else { return }
            conn.send(content: Data(request.utf8), completion: .contentProcessed { _ in })
            conn.receive(minimumIncompleteLength: 1, maximumLength: 4096) { d, _, _, _ in
                done(String(decoding: d ?? Data(), as: UTF8.self))
            }
        }
        conn.start(queue: .global())
        return conn
    }

    private func waitUntil(_ seconds: TimeInterval, _ test: () -> Bool) -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            if test() { return true }
            RunLoop.current.run(until: Date().addingTimeInterval(0.02))
        }
        return test()
    }

    /// An answered connection leaves its place at once and closes beside the places: a flood of 404s and 405s never holds
    /// the places a payer needs, and a payment after forty of them is taken.
    func testAnAnsweredConnectionLeavesItsPlaceWhileItCloses() throws {
        let (inbox, port, path) = try openInbox { _, answer in answer(200, "{\"ok\":true}") }
        defer { inbox.close() }
        var held: [NWConnection] = []
        let got = expectation(description: "405")
        var said = ""
        held.append(ask(port: port, "GET \(path) HTTP/1.1\r\nHost: x\r\n\r\n") { said = $0; got.fulfill() })
        wait(for: [got], timeout: 5)
        XCTAssertTrue(said.hasPrefix("HTTP/1.1 405"), said)
        XCTAssertTrue(waitUntil(1) { inbox.placesHeld == 0 }, "an answered connection kept its place while it closed")
        XCTAssertEqual(inbox.lingeringNow, 1)

        let flood = (0..<40).map { _ in expectation(description: "404") }
        for one in flood { held.append(ask(port: port, "GET /wrong HTTP/1.1\r\nHost: x\r\n\r\n") { _ in one.fulfill() }) }
        wait(for: flood, timeout: 10)
        XCTAssertLessThanOrEqual(inbox.lingeringNow, OnionInbox.mostLingering)
        let paid = expectation(description: "200")
        var answer = ""
        let body = "{\"id\":\"x\"}"
        held.append(ask(port: port, "POST \(path) HTTP/1.1\r\nHost: x\r\nContent-Length: \(body.utf8.count)\r\n\r\n\(body)") {
            answer = $0
            paid.fulfill()
        })
        wait(for: [paid], timeout: 5)
        XCTAssertTrue(answer.hasPrefix("HTTP/1.1 200"), answer)
        held.forEach { $0.cancel() }
    }
    #endif
}
