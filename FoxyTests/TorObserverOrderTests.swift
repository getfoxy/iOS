import XCTest
import Darwin
import Tor
@testable import Foxy

/// Build 30, SPD-01b: Tor's control link puts a command's reply observer in place before it writes the command
/// (Vendor/TorPod/foxy-observer-race.patch). Before, the observer was inserted in dispatch_io_write's done block, so a
/// fast reply could reach the read handler first, be taken by no one, and leave the caller waiting (4-8 s at about
/// 1 Tor start in 12). The race itself is too rare to catch on demand, so this pins the order: while the control queue
/// is held, a command must not leave, because its observer cannot have been put in place yet. On the old code the
/// command left at once. Runs against a stand-in control port on 127.0.0.1; no Tor is started.
final class TorObserverOrderTests: XCTestCase {

    /// A control port that answers every command at once and notes when each arrived.
    private final class FakeControlPort {
        let port: in_port_t
        private let listener: Int32
        private var conn: Int32 = -1
        private let lock = NSLock()
        private var arrived: [String] = []

        init() throws {
            let fd = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP)
            guard fd >= 0 else { throw NSError(domain: "fake", code: 1) }
            var yes: Int32 = 1
            setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))
            var addr = sockaddr_in()
            addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
            addr.sin_family = sa_family_t(AF_INET)
            addr.sin_port = 0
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
            Thread.detachNewThread { [weak self] in self?.serve() }
        }

        func commands() -> [String] { lock.lock(); defer { lock.unlock() }; return arrived }

        private func serve() {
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
                    lock.lock(); arrived.append(line); lock.unlock()
                    let reply = line.hasPrefix("GETINFO ") ? "250-version=0.0.0\r\n250 OK\r\n" : "250 OK\r\n"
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

    func testACommandLeavesOnlyOnceItsObserverIsInPlace() throws {
        let server = try FakeControlPort()
        defer { server.close() }
        let ctrl = TorController(socketHost: "127.0.0.1", port: server.port)
        XCTAssertTrue(ctrl.isConnected, "the stand-in control port took no connection")

        // Hold the control queue: the first command's observer waits there until released.
        let held = DispatchSemaphore(value: 0)
        let release = DispatchSemaphore(value: 0)
        ctrl.sendCommand("SIGNAL", arguments: ["HOLD"], data: nil) { _, _, stop in
            stop.pointee = true
            held.signal()
            _ = release.wait(timeout: .now() + 10)
            return true
        }
        XCTAssertEqual(held.wait(timeout: .now() + 5), .success, "the first command's reply never reached its observer")

        let answered = expectation(description: "GETINFO answered")
        var values: [String] = []
        ctrl.getInfoForKeys(["version"]) { v in values = v; answered.fulfill() }

        // The queue is held, so GETINFO's observer cannot be in place: the command must still be here.
        Thread.sleep(forTimeInterval: 0.5)
        let whileHeld = server.commands()
        release.signal()
        XCTAssertFalse(whileHeld.contains { $0.hasPrefix("GETINFO") },
                       "GETINFO was written before its reply observer could be put in place: a fast reply can be dropped")

        wait(for: [answered], timeout: 5)
        XCTAssertEqual(values, ["0.0.0"], "the reply did not reach the command that asked for it")
        XCTAssertEqual(server.commands().filter { $0.hasPrefix("GETINFO") }.count, 1)
        ctrl.disconnect()
    }

    /// Commands still leave in the order they were sent, and each reply reaches its own command.
    func testManyQuickCommandsEachGetTheirReply() throws {
        let server = try FakeControlPort()
        defer { server.close() }
        let ctrl = TorController(socketHost: "127.0.0.1", port: server.port)
        XCTAssertTrue(ctrl.isConnected)
        let n = 200
        let all = expectation(description: "every GETINFO answered")
        all.expectedFulfillmentCount = n
        for _ in 0..<n {
            ctrl.getInfoForKeys(["version"]) { v in
                XCTAssertEqual(v, ["0.0.0"])
                all.fulfill()
            }
        }
        wait(for: [all], timeout: 20)
        ctrl.disconnect()
    }
    // MARK: Outside review of Build 31, M4: a control link let go is freed with its socket

    private func openFds() -> Int { (0..<4096).reduce(0) { $0 + (fcntl(Int32($1), F_GETFD) != -1 ? 1 : 0) } }

    /// The channel's cleanup closed `self->sock`, so it held the controller, which holds the channel: a controller let go
    /// (TorService.closeLink: QUIT, then dropped) was never freed, nor its socket. Now the cleanup closes the fd by value.
    func testAControllerLetGoIsFreedWithItsSocket() throws {
        let server = try FakeControlPort()
        defer { server.close() }
        weak var gone: TorController?
        autoreleasepool {
            let ctrl = TorController(socketHost: "127.0.0.1", port: server.port)
            XCTAssertTrue(ctrl.isConnected, "the stand-in control port took no connection")
            let answered = expectation(description: "GETINFO answered")
            ctrl.getInfoForKeys(["version"]) { _ in answered.fulfill() }
            wait(for: [answered], timeout: 5)
            gone = ctrl
        }
        let end = Date().addingTimeInterval(3)
        while gone != nil && Date() < end { Thread.sleep(forTimeInterval: 0.05) }
        XCTAssertNil(gone, "a controller let go is still alive: its channel's cleanup holds it")
    }

    /// A control port taking any number of links: "250 OK" to every command, and to QUIT "250 closing connection" and
    /// its end closed, as Tor does.
    private final class ClosingControlPort {
        let port: in_port_t
        private let listener: Int32

        init() throws {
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
            guard bound == 0, listen(fd, 64) == 0 else { throw NSError(domain: "fake", code: 2) }
            var got = sockaddr_in()
            var len = socklen_t(MemoryLayout<sockaddr_in>.size)
            _ = withUnsafeMutablePointer(to: &got) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(fd, $0, &len) }
            }
            listener = fd
            port = in_port_t(bigEndian: got.sin_port)
            Thread.detachNewThread {
                while true {
                    let c = accept(fd, nil, nil)
                    if c < 0 { return }
                    Thread.detachNewThread { ClosingControlPort.serve(c) }
                }
            }
        }

        private static func serve(_ c: Int32) {
            var on: Int32 = 1
            setsockopt(c, SOL_SOCKET, SO_NOSIGPIPE, &on, socklen_t(MemoryLayout<Int32>.size))
            var pending = Data()
            var buf = [UInt8](repeating: 0, count: 4096)
            while true {
                let n = read(c, &buf, buf.count)
                if n <= 0 { Darwin.close(c); return }
                pending.append(contentsOf: buf[0..<n])
                while let r = pending.range(of: Data("\r\n".utf8)) {
                    let line = String(decoding: pending[pending.startIndex..<r.lowerBound], as: UTF8.self)
                    pending.removeSubrange(pending.startIndex..<r.upperBound)
                    if line.hasPrefix("QUIT") {
                        _ = "250 closing connection\r\n".withCString { write(c, $0, strlen($0)) }
                        Darwin.close(c)
                        return
                    }
                    _ = "250 OK\r\n".withCString { write(c, $0, strlen($0)) }
                }
            }
        }

        func close() { Darwin.close(listener) }
    }

    private final class WeakLink { weak var ctrl: TorController?; init(_ c: TorController) { ctrl = c } }

    /// Outside review of Build 32, H10: the real path. Every link goes through the set-up's `watchCircuits`, whose
    /// SETEVENTS observer stays on the link for good; networkOff's `then` held the link, so after `closeLink` (QUIT, Tor
    /// closes its end) each link and its socket lived on: 20 of 20 alive, 20 fds more. Here `then` holds the link as the
    /// old networkOff did, so this pins the wrapper's side: a link Tor has closed lets go of its observers and its fd.
    func testAControllerLetGoIsFreedWithItsSocket_afterWatchingCircuits() throws {
        let server = try ClosingControlPort()
        defer { server.close() }
        let spin: (TimeInterval) -> Void = { RunLoop.main.run(until: Date().addingTimeInterval($0)) }
        spin(0.2)
        let before = openFds()
        var links: [WeakLink] = []
        for _ in 0..<10 {
            autoreleasepool {
                let ctrl = TorController(socketHost: "127.0.0.1", port: server.port)
                XCTAssertTrue(ctrl.isConnected, "the stand-in control port took no connection")
                var watched = false
                TorService.watchCircuits(ctrl) { _ = ctrl; watched = true }
                let end = Date().addingTimeInterval(5)
                while !watched && Date() < end { spin(0.02) }
                XCTAssertTrue(watched, "SETEVENTS was not answered")
                TorService.closeLink(ctrl)
                links.append(WeakLink(ctrl))
            }
            spin(0.1)
        }
        spin(6)   // past closeLink's 5 s deadline: every QUIT answered and every end closed
        XCTAssertEqual(links.filter { $0.ctrl != nil }.count, 0, "links Tor closed are still alive: their observers hold them")
        XCTAssertLessThanOrEqual(openFds() - before, 0, "links Tor closed left their sockets open")
    }

    /// A refused connect left its socket open (and Foxy's `connect()` after a failed init made two).
    func testARefusedLinkLeavesNoSocketOpen() throws {
        // a port nobody listens on: bound, read and closed
        let fd = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP)
        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_addr.s_addr = inet_addr("127.0.0.1")
        _ = withUnsafePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } }
        var len = socklen_t(MemoryLayout<sockaddr_in>.size)
        _ = withUnsafeMutablePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(fd, $0, &len) } }
        Darwin.close(fd)
        let port = in_port_t(bigEndian: addr.sin_port)
        let before = openFds()
        for _ in 0..<10 {
            autoreleasepool {
                let ctrl = TorController(socketHost: "127.0.0.1", port: port)
                if !ctrl.isConnected { try? ctrl.connect() }
            }
        }
        XCTAssertLessThan(openFds() - before, 5, "refused control links left their sockets open")
    }
}
