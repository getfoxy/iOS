import Foundation
import Network

/// A GET to 127.0.0.1 over raw TCP: no proxy, no App Transport Security, and
/// no way to leave the phone. For Orbot's local API.
enum LoopbackHTTP {
    private static let queue = DispatchQueue(label: "foxy.loopback.http")

    static func get(port: UInt16, path: String, token: String?, timeout: TimeInterval = 5,
                    _ done: @escaping (_ code: Int?, _ body: String) -> Void) {
        guard let p = NWEndpoint.Port(rawValue: port) else { done(nil, ""); return }
        let conn = NWConnection(host: NWEndpoint.Host("127.0.0.1"), port: p, using: .tcp)
        var buffer = Data()
        var finished = false

        /// `closed`: the other side ended the answer cleanly.
        func finish(closed: Bool) {
            if finished { return }
            finished = true
            conn.cancel()
            let answer = Self.answer(buffer, closed: closed)
            DispatchQueue.main.async { done(answer?.status, answer?.body ?? "") }
        }

        func receive() {
            conn.receive(minimumIncompleteLength: 1, maximumLength: 65536) { data, _, complete, error in
                if let data { buffer.append(data) }
                // Orbot's answer is a few hundred bytes. Anything else listening on
                // this port could send without end and run Foxy out of memory.
                if buffer.count > 65536 { buffer.removeAll(); finish(closed: false); return }
                if complete || error != nil { finish(closed: complete && error == nil) } else { receive() }
            }
        }

        conn.stateUpdateHandler = { state in
            switch state {
            case .ready:
                var req = "GET \(path) HTTP/1.1\r\nHost: localhost:\(port)\r\nConnection: close\r\n"
                if let token { req += "X-Token: \(token)\r\n" }
                req += "\r\n"
                conn.send(content: req.data(using: .utf8), completion: .contentProcessed { _ in })
                receive()
            case .failed, .waiting: finish(closed: false)      // refused: nothing is listening
            default: break
            }
        }
        conn.start(queue: queue)
        queue.asyncAfter(deadline: .now() + timeout) { finish(closed: false) }
    }

    /// What an answer read so far says: its status and body where it is whole, nil otherwise (no code, as for nothing
    /// listening). Whole is a head ended by a blank line, a status line "HTTP/1.x NNN", and a body as long as its
    /// Content-Length; with none declared, only an answer the other side closed cleanly. It was any second word of
    /// whatever came, read on an error or a timeout too (red team TAP-L5).
    static func answer(_ buffer: Data, closed: Bool) -> (status: Int, body: String)? {
        HTTPAnswer.parse(buffer, lengthNeeded: !closed)
    }
}
