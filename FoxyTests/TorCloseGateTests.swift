import XCTest
import Darwin
import Tor
@testable import Foxy

/// Outside audit #3, IOS-M1: a CLOSECIRCUIT is sent uncounted, and Tor.framework offers each reply to the newest command
/// first. A SETCONF sent while it was out took its "250 OK" and said Tor had taken the setting before Tor answered it, and
/// a SETCONF Tor refused was reported taken. Now a command that takes a plain "250 OK" waits for the closes out. Runs against
/// a stand-in control port on 127.0.0.1 that answers in order, as Tor does, the CLOSECIRCUIT a moment late; no Tor is started.
final class TorCloseGateTests: XCTestCase {

    /// Answers in order: CLOSECIRCUIT "250 OK" after `closeLag`; SETCONF of `refused` "552 Unrecognized option"; else "250 OK".
    private final class InOrderControlPort {
        let port: in_port_t
        private let listener: Int32
        private let lock = NSLock()
        private var arrived: [(String, Date)] = []
        private var conn: Int32 = -1

        init(closeLag: TimeInterval, refused: String) throws {
            let fd = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP)
            guard fd >= 0 else { throw NSError(domain: "fake", code: 1) }
            var yes: Int32 = 1
            setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))
            var addr = sockaddr_in()
            addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
            addr.sin_family = sa_family_t(AF_INET)
            addr.sin_addr.s_addr = inet_addr("127.0.0.1")
            let bound = withUnsafePointer(to: &addr) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
            }
            guard bound == 0, listen(fd, 1) == 0 else { throw NSError(domain: "fake", code: 2) }
            var got = sockaddr_in()
            var len = socklen_t(MemoryLayout<sockaddr_in>.size)
            _ = withUnsafeMutablePointer(to: &got) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(fd, $0, &len) }
            }
            listener = fd
            port = in_port_t(bigEndian: got.sin_port)
            Thread.detachNewThread { [weak self] in self?.serve(closeLag: closeLag, refused: refused) }
        }

        func commands() -> [String] { lock.lock(); defer { lock.unlock() }; return arrived.map(\.0) }

        private func serve(closeLag: TimeInterval, refused: String) {
            let c = accept(listener, nil, nil)
            guard c >= 0 else { return }
            var on: Int32 = 1
            setsockopt(c, SOL_SOCKET, SO_NOSIGPIPE, &on, socklen_t(MemoryLayout<Int32>.size))
            lock.lock(); conn = c; lock.unlock()
            var pending = Data()
            var buf = [UInt8](repeating: 0, count: 4096)
            while true {
                let n = read(c, &buf, buf.count)
                if n <= 0 { return }
                pending.append(contentsOf: buf[0..<n])
                while let r = pending.range(of: Data("\r\n".utf8)) {
                    let line = String(decoding: pending[pending.startIndex..<r.lowerBound], as: UTF8.self)
                    pending.removeSubrange(pending.startIndex..<r.upperBound)
                    lock.lock(); arrived.append((line, Date())); lock.unlock()
                    let reply: String
                    if line.hasPrefix("CLOSECIRCUIT") {
                        Thread.sleep(forTimeInterval: closeLag)       // Tor's answers come in order: what follows waits
                        reply = "250 OK\r\n"
                    } else if line == "SETCONF \(refused)" {
                        reply = "552 Unrecognized option\r\n"
                    } else {
                        reply = "250 OK\r\n"
                    }
                    _ = reply.withCString { write(c, $0, strlen($0)) }
                }
            }
        }

        func close() {
            lock.lock(); let c = conn; lock.unlock()
            if c >= 0 { Darwin.close(c) }
            Darwin.close(listener)
        }
    }

    func testASetConfSentBesideACloseTakesItsOwnAnswer() throws {
        let server = try InOrderControlPort(closeLag: 0.4, refused: "NoSuchOption=1")
        defer { server.close() }
        let ctrl = TorController(socketHost: "127.0.0.1", port: server.port)
        XCTAssertTrue(ctrl.isConnected, "the stand-in control port took no connection")
        let began = Date()
        TorService.sendCloseCircuits(ctrl, ["7"])
        let answered = expectation(description: "SETCONF answered")
        var got: (ok: Bool, message: String, after: TimeInterval)?
        TorService.setConf(ctrl, ["NoSuchOption=1"], timeout: 5) { ok, message in
            got = (ok, message, Date().timeIntervalSince(began))
            answered.fulfill()
        }
        wait(for: [answered], timeout: 8)
        XCTAssertEqual(got?.ok, false, "Tor refused the setting; it took the CLOSECIRCUIT's \"250 OK\" instead")
        XCTAssertEqual(got?.message, "Unrecognized option")
        XCTAssertGreaterThanOrEqual(got?.after ?? 0, 0.4, "answered before Tor answered it")
        XCTAssertEqual(server.commands().map { $0.components(separatedBy: " ").first ?? "" }, ["CLOSECIRCUIT", "SETCONF"])
        XCTAssertEqual(TorService.controlWaiting(), 0, "nothing left waiting")
        ctrl.disconnect()
    }

    /// With no close out, a SETCONF goes at once, as before: nothing waits on the way to a payment.
    func testWithNoCloseOutASetConfGoesAtOnce() throws {
        let server = try InOrderControlPort(closeLag: 0.4, refused: "NoSuchOption=1")
        defer { server.close() }
        let ctrl = TorController(socketHost: "127.0.0.1", port: server.port)
        XCTAssertTrue(ctrl.isConnected)
        let began = Date()
        let answered = expectation(description: "SETCONF answered")
        var got: (ok: Bool, after: TimeInterval)?
        TorService.setConf(ctrl, ["DisableNetwork=0"], timeout: 5) { ok, _ in
            got = (ok, Date().timeIntervalSince(began))
            answered.fulfill()
        }
        wait(for: [answered], timeout: 5)
        XCTAssertEqual(got?.ok, true)
        XCTAssertLessThan(got?.after ?? 9, 0.3)
        ctrl.disconnect()
    }
}
