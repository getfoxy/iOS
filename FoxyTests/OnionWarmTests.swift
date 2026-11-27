import XCTest
#if canImport(FoxyOnion)
@testable import FoxyOnion
import Darwin

/// The way to a receiver's onion opened the moment PAY is pressed (`OnionPost.open`), and handed to the payment
/// (`OnionPost.send(warm:)`): measured on two phones, Tor took 6 to 10 s to reach the receiver's phone, and that wait
/// began only once the token was made. Here a stand-in for Tor's SOCKS port on 127.0.0.1 (tools/nativetests only: the
/// app's own tests have Tor, and `testSocksPort` is not there) answers CONNECT after a delay of its choosing, and then
/// either reads one request and answers it or lets the connection go, as a receiver's inbox does with one that sends
/// nothing in its five seconds (OnionInbox.headPatience).
final class OnionWarmTests: XCTestCase {

    /// A stand-in for Tor's SOCKS port: what it was asked, and when.
    private final class FakeTor {
        private var fd: Int32 = -1
        private(set) var port: UInt16 = 0
        private let lock = NSLock()
        private var _logins: [String] = []
        private var _requests: [Data] = []
        private var _connects = 0
        /// How long CONNECT takes to be answered: Tor finding their address, the introduction and the rendezvous.
        var connectDelay: TimeInterval = 0.8
        /// The CONNECT reply code: 0 connected, 0xF0 not found.
        var code: UInt8 = 0
        /// Their side letting a connection that sent nothing go after this long (nil: never).
        var idleClose: TimeInterval?
        var logins: [String] { lock.lock(); defer { lock.unlock() }; return _logins }
        var requests: [Data] { lock.lock(); defer { lock.unlock() }; return _requests }
        var connects: Int { lock.lock(); defer { lock.unlock() }; return _connects }

        init() throws {
            fd = socket(AF_INET, SOCK_STREAM, 0)
            guard fd >= 0 else { throw XCTSkip("no socket") }
            var addr = sockaddr_in()
            addr.sin_family = sa_family_t(AF_INET)
            addr.sin_addr.s_addr = inet_addr("127.0.0.1")
            addr.sin_port = 0
            let bound = withUnsafePointer(to: &addr) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
            }
            guard bound == 0, Darwin.listen(fd, 8) == 0 else { throw XCTSkip("no loopback listener") }
            var got = sockaddr_in()
            var len = socklen_t(MemoryLayout<sockaddr_in>.size)
            _ = withUnsafeMutablePointer(to: &got) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(fd, $0, &len) }
            }
            port = UInt16(bigEndian: got.sin_port)
            let listener = fd
            Thread.detachNewThread { [weak self] in
                while true {
                    let c = accept(listener, nil, nil)
                    if c < 0 { return }
                    Thread.detachNewThread { self?.serve(c) }
                }
            }
        }

        func stop() { if fd >= 0 { close(fd); fd = -1 } }

        private func readN(_ c: Int32, _ n: Int) -> [UInt8]? {
            var out = [UInt8](repeating: 0, count: n)
            var got = 0
            while got < n {
                let r = out.withUnsafeMutableBytes { recv(c, $0.baseAddress! + got, n - got, 0) }
                if r <= 0 { return nil }
                got += r
            }
            return out
        }

        private func serve(_ c: Int32) {
            defer { close(c) }
            guard readN(c, 3) == [5, 1, 2] else { return }
            _ = Darwin.send(c, [UInt8]([5, 2]), 2, 0)
            guard let h = readN(c, 2), let user = readN(c, Int(h[1])), let pl = readN(c, 1), readN(c, Int(pl[0])) != nil else { return }
            lock.lock(); _logins.append(String(decoding: user, as: UTF8.self)); lock.unlock()
            _ = Darwin.send(c, [UInt8]([1, 0]), 2, 0)
            guard let head = readN(c, 5), let rest = readN(c, Int(head[4]) + 2) else { return }
            _ = rest
            lock.lock(); _connects += 1; lock.unlock()
            Thread.sleep(forTimeInterval: connectDelay)
            let reply: [UInt8] = [5, code, 0, 1, 0, 0, 0, 0, 0, 0]
            _ = Darwin.send(c, reply, reply.count, 0)
            guard code == 0 else { return }
            // their side: a request, or nothing and the connection let go
            var buffer = Data()
            if let idle = idleClose {
                var tv = timeval(tv_sec: Int(idle), tv_usec: Int32((idle - Double(Int(idle))) * 1_000_000))
                setsockopt(c, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
            }
            var chunk = [UInt8](repeating: 0, count: 4096)
            while true {
                let r = chunk.withUnsafeMutableBytes { recv(c, $0.baseAddress!, 4096, 0) }
                if r <= 0 { return }   // nothing came in time, or the payer went: let go
                buffer.append(contentsOf: chunk[0..<r])
                if let end = buffer.range(of: Data("\r\n\r\n".utf8)) {
                    let headText = String(decoding: buffer[..<end.lowerBound], as: UTF8.self)
                    let length = headText.components(separatedBy: "\r\n").compactMap { line -> Int? in
                        let p = line.split(separator: ":", maxSplits: 1)
                        return p.count == 2 && p[0].lowercased() == "content-length" ? Int(p[1].trimmingCharacters(in: .whitespaces)) : nil
                    }.first ?? 0
                    if buffer.count - end.upperBound >= length { break }
                }
            }
            lock.lock(); _requests.append(buffer); lock.unlock()
            let answer = Array("HTTP/1.1 200 OK\r\nContent-Length: 11\r\n\r\n{\"ok\":true}".utf8)
            _ = Darwin.send(c, answer, answer.count, 0)
        }
    }

    private let url = URL(string: "http://" + String(repeating: "a", count: 55) + "d.onion/" + String(repeating: "ab", count: 8))!
    private let body = Data("{\"id\":\"x\",\"mint\":\"https://m.test\",\"unit\":\"sat\",\"proofs\":[]}".utf8)

    private func fake() throws -> FakeTor {
        let t = try FakeTor()
        OnionPost.testSocksPort = t.port
        addTeardownBlock { t.stop(); OnionPost.testSocksPort = 0 }
        return t
    }

    /// Sent with or without a way opened ahead: the answer, and how long from `send` to it.
    private func post(warm: OnionPost.Warm?, circuit: String = "c0ffee00c0ffee00") -> (Result<(status: Int, body: String), OnionPost.Failure>?, TimeInterval) {
        let came = expectation(description: "answered")
        var got: Result<(status: Int, body: String), OnionPost.Failure>?
        let started = Date()
        OnionPost.send(url, body: body, circuit: circuit, timeout: 10, answerTimeout: 10, warm: warm) { r in
            got = r
            came.fulfill()
        }
        wait(for: [came], timeout: 15)
        return (got, Date().timeIntervalSince(started))
    }

    private func status(_ r: Result<(status: Int, body: String), OnionPost.Failure>?) -> Int? {
        if case .success(let a)? = r { return a.status }
        return nil
    }

    /// Opened at PAY and connected while the token is made: the payment goes on that connection the moment it is
    /// handed over, with no CONNECT of its own to wait for.
    func testThePaymentGoesOnTheWayOpenedAheadWithoutWaitingForTor() throws {
        let tor = try fake()
        tor.connectDelay = 1.5
        let up = expectation(description: "connected")
        let warm = OnionPost.open(url, circuit: "feedfacefeedface", timeout: 10) { f in XCTAssertNil(f); up.fulfill() }
        XCTAssertNotNil(warm)
        wait(for: [up], timeout: 5)
        let (r, took) = post(warm: warm)
        XCTAssertEqual(status(r), 200)
        XCTAssertLessThan(took, 1.0, "the payment waited for a CONNECT the way opened ahead had already made")
        XCTAssertEqual(tor.connects, 1, "one CONNECT, the one made ahead")
        XCTAssertEqual(tor.requests.count, 1)
        XCTAssertEqual(tor.logins, ["feedfacefeedface"])
    }

    /// Handed over while Tor is still reaching their phone: it goes the moment Tor says connected, once.
    func testAPaymentHandedOverWhileStillConnectingGoesOnceItConnects() throws {
        let tor = try fake()
        tor.connectDelay = 1.2
        let warm = OnionPost.open(url, circuit: "feedfacefeedface", timeout: 10) { _ in }
        let (r, took) = post(warm: warm)
        XCTAssertEqual(status(r), 200)
        XCTAssertLessThan(took, 2.5)
        XCTAssertEqual(tor.connects, 1)
        XCTAssertEqual(tor.requests.count, 1)
    }

    /// The payment failed or was stopped before it was made: the way opened ahead is let go with nothing sent.
    func testAWayLetGoSendsNothing() throws {
        let tor = try fake()
        tor.connectDelay = 0.2
        let up = expectation(description: "connected")
        let warm = OnionPost.open(url, circuit: "feedfacefeedface", timeout: 10) { _ in up.fulfill() }
        wait(for: [up], timeout: 5)
        warm?.drop("the payment was stopped")
        Thread.sleep(forTimeInterval: 0.5)
        XCTAssertEqual(tor.requests.count, 0, "something was sent on a way that was let go")
        XCTAssertEqual(warm?.ended, true)
        // and once let go it carries nothing: a payment after takes a new stream on its circuit
        let (r, _) = post(warm: warm)
        XCTAssertEqual(status(r), 200)
        XCTAssertEqual(tor.connects, 2)
        XCTAssertEqual(tor.logins, ["feedfacefeedface", "feedfacefeedface"], "the new stream is on the same circuit's name")
    }

    /// Their inbox lets a connection that sends nothing go (five seconds on a phone, half a second here): the payment
    /// takes a new stream on the same circuit, before anything of it went, and is answered; never "answer lost".
    func testAWayTheirSideLetGoIsNotUsedAndThePaymentStillGoes() throws {
        let tor = try fake()
        tor.connectDelay = 0.2
        tor.idleClose = 0.5
        let up = expectation(description: "connected")
        let warm = OnionPost.open(url, circuit: "feedfacefeedface", timeout: 10) { _ in up.fulfill() }
        wait(for: [up], timeout: 5)
        Thread.sleep(forTimeInterval: 1.2)
        XCTAssertEqual(warm?.ended, true, "their side's close was not heard")
        tor.idleClose = nil
        let (r, _) = post(warm: warm)
        XCTAssertEqual(status(r), 200)
        XCTAssertEqual(tor.requests.count, 1)
        XCTAssertEqual(tor.logins, ["feedfacefeedface", "feedfacefeedface"])
    }

    /// Connected longer ago than their inbox waits for a request: not used, a new stream on its circuit instead.
    func testAWayConnectedTooLongAgoIsNotUsed() throws {
        let tor = try fake()
        tor.connectDelay = 0.1
        let up = expectation(description: "connected")
        let warm = OnionPost.open(url, circuit: "feedfacefeedface", timeout: 10) { _ in up.fulfill() }
        wait(for: [up], timeout: 5)
        Thread.sleep(forTimeInterval: OnionPost.warmFresh + 0.3)
        let (r, _) = post(warm: warm)
        XCTAssertEqual(status(r), 200)
        XCTAssertEqual(tor.connects, 2)
        XCTAssertEqual(tor.requests.count, 1)
        XCTAssertEqual(tor.logins, ["feedfacefeedface", "feedfacefeedface"], "the new stream is under the same circuit name")
        XCTAssertEqual(warm?.ended, true, "the old connection is let go, nothing sent on it")
    }

    /// Used only while still connecting or within half a second of connected (review F1): their inbox's five seconds
    /// began before this phone heard connected, so a payment sent later on that connection could be cut after it went
    /// ("answer lost", no Nostr). One second after connected, which the first limit of two seconds took, is a new stream
    /// under the same circuit name; at once after connected, the way opened ahead.
    func testAWayIsUsedOnlyWithinHalfASecondOfConnecting() throws {
        XCTAssertLessThanOrEqual(OnionPost.warmFresh, 0.5)
        let tor = try fake()
        tor.connectDelay = 0.1
        let up = expectation(description: "connected")
        let warm = OnionPost.open(url, circuit: "feedfacefeedface", timeout: 10) { _ in up.fulfill() }
        wait(for: [up], timeout: 5)
        Thread.sleep(forTimeInterval: 1.0)
        let (r, _) = post(warm: warm)
        XCTAssertEqual(status(r), 200)
        XCTAssertEqual(tor.connects, 2, "a way connected a second ago carried the payment")
        XCTAssertEqual(tor.requests.count, 1)
        XCTAssertEqual(tor.logins, ["feedfacefeedface", "feedfacefeedface"], "the new stream is under the same circuit name")
        // fresh: posted the moment connected is heard, it goes on the way opened ahead, no second CONNECT
        let tor2 = try fake()
        tor2.connectDelay = 0.1
        let up2 = expectation(description: "connected again")
        let fresh = OnionPost.open(url, circuit: "0123456789abcdef", timeout: 10) { _ in up2.fulfill() }
        wait(for: [up2], timeout: 5)
        let (r2, _) = post(warm: fresh)
        XCTAssertEqual(status(r2), 200)
        XCTAssertEqual(tor2.connects, 1, "a fresh way was not used")
        XCTAssertEqual(tor2.requests.count, 1)
    }

    /// Tor could not find their address on the way ahead: the payment is asked as it always was, on a new stream, and
    /// its failure means what it always meant.
    func testAWayThatFailedLeavesThePaymentAsItWas() throws {
        let tor = try fake()
        tor.connectDelay = 0.1
        tor.code = 0xF0
        let told = expectation(description: "told")
        var said: OnionPost.Failure?
        let warm = OnionPost.open(url, circuit: "feedfacefeedface", timeout: 10) { f in said = f; told.fulfill() }
        wait(for: [told], timeout: 5)
        XCTAssertEqual(said, .unreachable(0xF0))
        let (r, _) = post(warm: warm)
        if case .failure(let f)? = r { XCTAssertEqual(f, .unreachable(0xF0)) } else { XCTFail("not the same failure") }
        XCTAssertEqual(tor.connects, 2)
        XCTAssertEqual(tor.requests.count, 0)
    }

    /// A way opened to another address is never used for this payment, and is let go.
    func testAWayToAnotherAddressIsNotUsed() throws {
        let tor = try fake()
        tor.connectDelay = 0.1
        let other = URL(string: "http://" + String(repeating: "b", count: 55) + "d.onion/x")!
        let up = expectation(description: "connected")
        let warm = OnionPost.open(other, circuit: "feedfacefeedface", timeout: 10) { _ in up.fulfill() }
        wait(for: [up], timeout: 5)
        let (r, _) = post(warm: warm, circuit: "0123456789abcdef")
        XCTAssertEqual(status(r), 200)
        XCTAssertEqual(tor.logins, ["feedfacefeedface", "0123456789abcdef"])
        XCTAssertEqual(warm?.ended, true)
    }

    /// Only an onion, only through Tor, as a payment's own post.
    func testOnlyAnOnionIsOpened() {
        var said: OnionPost.Failure?
        XCTAssertNil(OnionPost.open(URL(string: "http://example.com/x")!, circuit: "feedfacefeedface") { said = $0 })
        XCTAssertEqual(said, .notOnion)
        OnionPost.testSocksPort = 0
        XCTAssertNil(OnionPost.open(url, circuit: "feedfacefeedface") { said = $0 })
        XCTAssertEqual(said, .noTor)
    }
}
#endif
