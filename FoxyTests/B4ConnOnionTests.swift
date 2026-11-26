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
}
