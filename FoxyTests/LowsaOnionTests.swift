import XCTest
#if canImport(FoxyOnion)
@testable import FoxyOnion
#else
@testable import Foxy
#endif

/// How an answer over Tor or from Orbot's port is read, and how long a request to the onion inbox may take over its
/// body, against the red team's lows of 2026-11-22 (TAP-M8, TAP-M9, TAP-L5). Runs in tools/nativetests, where these
/// files are their own module, FoxyOnion (no Tor: nothing is sent), and in FoxyTests.
final class LowsaOnionTests: XCTestCase {

    private func data(_ text: String) -> Data { Data(text.utf8) }

    /// An answer is whole by its Content-Length: shorter is a connection cut half way, not what the other side said;
    /// longer is read to the length declared.
    func testAnAnswerShortOfItsContentLengthIsNotAnAnswer() {
        let whole = HTTPAnswer.parse(data("HTTP/1.1 200 OK\r\nContent-Length: 11\r\n\r\n{\"ok\":true}"))
        XCTAssertEqual(whole?.status, 200)
        XCTAssertEqual(whole?.body, "{\"ok\":true}")
        XCTAssertNil(HTTPAnswer.parse(data("HTTP/1.1 200 OK\r\nContent-Length: 40\r\n\r\n{\"ok\":tr")), "a body cut short was read")
        XCTAssertEqual(HTTPAnswer.parse(data("HTTP/1.1 200 OK\r\ncontent-length:2\r\n\r\nokEXTRA"))?.body, "ok")
        XCTAssertNil(HTTPAnswer.parse(data("HTTP/1.1 200 OK\r\nContent-Length: -1\r\n\r\nx")))
        XCTAssertNil(HTTPAnswer.parse(data("HTTP/1.1 200 OK\r\nContent-Length: +2\r\n\r\nok")))
        // with none declared, what came is the body; unless the caller needs it whole by its length
        XCTAssertEqual(HTTPAnswer.parse(data("HTTP/1.1 404 Not Found\r\n\r\nno"))?.body, "no")
        XCTAssertNil(HTTPAnswer.parse(data("HTTP/1.1 404 Not Found\r\n\r\nno"), lengthNeeded: true))
        XCTAssertNotNil(HTTPAnswer.parse(data("HTTP/1.1 404 Not Found\r\nContent-Length: 2\r\n\r\nno"), lengthNeeded: true))
    }

    /// The status line is "HTTP/1.x NNN": nothing looser.
    func testTheStatusLineIsHTTP1AndThreeFigures() {
        XCTAssertEqual(HTTPAnswer.parse(data("HTTP/1.0 403 Forbidden\r\n\r\n"))?.status, 403)
        for bad in ["HTTP/1.1x 200 OK\r\n\r\n", "HTTP/1.1 2000 OK\r\n\r\n", "HTTP/1.1 +20 OK\r\n\r\n", "HTTP/2 200\r\n\r\n",
                    "FOO 200 OK\r\n\r\n", "HTTP/1.1 200 OK\r\nContent-Length: 0\r\n", "HTTP/1.1  200 OK\r\n\r\n"] {
            XCTAssertNil(HTTPAnswer.parse(data(bad)), bad)
        }
    }

    /// Orbot's port: an answer counts only when it is whole. It was any second word of whatever came, read on an
    /// error or a timeout too, so "x 200" from anything holding the port was a 200.
    func testALoopbackAnswerCountsOnlyWhenItIsWhole() {
        let ok = data("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}")
        XCTAssertEqual(LoopbackHTTP.answer(ok, closed: true)?.status, 200)
        XCTAssertEqual(LoopbackHTTP.answer(ok, closed: false)?.status, 200, "whole by its length, closed or not")
        XCTAssertNil(LoopbackHTTP.answer(data("HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\n{}"), closed: true))
        XCTAssertNil(LoopbackHTTP.answer(data("x 200 y"), closed: true), "no head, no answer")
        XCTAssertNil(LoopbackHTTP.answer(data("HTTP/1.1 200 OK\r\n\r\n{}"), closed: false), "no length, and not closed cleanly")
        XCTAssertEqual(LoopbackHTTP.answer(data("HTTP/1.1 403 Forbidden\r\n\r\n"), closed: true)?.status, 403)
        XCTAssertNil(LoopbackHTTP.answer(Data(), closed: false))
    }

    /// No post goes to port 0.
    func testPortZeroIsNoPort() throws {
        let id = String(repeating: "a", count: 55) + "d"
        XCTAssertNil(OnionPost.portOf(try XCTUnwrap(URL(string: "http://\(id).onion:0/pay"))))
        XCTAssertEqual(OnionPost.portOf(try XCTUnwrap(URL(string: "http://\(id).onion/pay"))), 80)
        XCTAssertEqual(OnionPost.portOf(try XCTUnwrap(URL(string: "http://\(id).onion:8080/pay"))), 8080)
        var said: Result<(status: Int, body: String), OnionPost.Failure>?
        OnionPost.send(try XCTUnwrap(URL(string: "http://\(id).onion:0/pay")), body: Data(), circuit: "c") { said = $0 }
        if case .failure(let f)? = said { XCTAssertEqual(f, .notOnion) } else { XCTFail("port 0 was posted to") }
    }

    /// Once a request's head is in, its body has ten seconds, and one more for every 16 KB it declares.
    func testABodyHasItsOwnPatience() {
        let base = OnionInbox.bodyPatience
        XCTAssertEqual(base, 10)
        func head(_ length: String) -> Data { data("POST /p HTTP/1.1\r\nHost: x\r\nContent-Length: \(length)\r\n\r\n") }
        XCTAssertEqual(HTTPRequestHead.bodyPatience(head("100"), base: base, largestBody: 262_144), base + 100.0 / 16_384, accuracy: 0.001)
        XCTAssertEqual(HTTPRequestHead.bodyPatience(head("262144"), base: base, largestBody: 262_144), base + 16, accuracy: 0.001)
        XCTAssertEqual(HTTPRequestHead.bodyPatience(head("99999999"), base: base, largestBody: 262_144), base + 16, accuracy: 0.001,
                       "no more than the largest body allows")
        XCTAssertEqual(HTTPRequestHead.bodyPatience(head("x"), base: base, largestBody: 262_144), base)
        XCTAssertEqual(HTTPRequestHead.bodyPatience(data("POST /p HTTP/1.1\r\n"), base: base, largestBody: 262_144), base)
        // and the inbox holds a headed connection to it, not only to `readPatience`
        let source = (try? String(contentsOf: repoRoot().appendingPathComponent("Foxy/Network/OnionInbox.swift"), encoding: .utf8)) ?? ""
        XCTAssertTrue(source.contains("HTTPRequestHead.bodyPatience(buffer, base: Self.bodyPatience"), "the inbox no longer times a body")
    }
}
