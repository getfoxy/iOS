import Foundation
import Network

/// A payment posted to another phone's onion address (OnionInbox), through Tor.
///
/// Not URLSession: App Transport Security refuses plain http, and to an onion
/// address plain http is what there is (Tor encrypts and authenticates that
/// connection end to end, by the address itself). So this speaks SOCKS5 to
/// Tor's port directly — a greeting, a login that names the circuit, a CONNECT
/// to the onion name — and then one HTTP/1.1 POST, and reads one answer.
///
/// Only an onion host is accepted, and only through Tor: never the open
/// connection, where an onion name would be looked up by the phone's DNS.
enum OnionPost {
    /// An answer longer than this is cut off: the inbox says a few words.
    static let largestAnswer = 64 * 1024

    enum Failure: Error, Equatable {
        case notOnion
        case noTor
        /// Tor could not reach the address: not published yet, or gone. Its SOCKS5 reply code says which kind
        /// (`permanent`).
        case unreachable(UInt8)
        case refusedBySocks
        case timedOut
        case broken
        /// The connection to Tor broke before the payment went: nothing of it reached their phone, and it is tried again
        /// as an address not yet found is (REL-CONN-29).
        case lostBeforeSending
        /// The payment went, and no whole answer came in `answerPatience`: their phone may have it and be taking it. Not
        /// a road to try another way: the token's claim watch says whether it was taken (REL-CONN-29).
        case answerLost
        var text: String {
            switch self {
            case .notOnion: return "That is not an onion address."
            case .noTor: return Route.refusal
            case .unreachable(let code):
                return OnionPost.permanent(code) ? "Their phone's address cannot be reached over Tor."
                    : "Their phone could not be reached over Tor."
            case .refusedBySocks: return "Tor refused the connection."
            case .timedOut: return "Their phone did not answer in time."
            case .broken: return "The connection to their phone broke."
            case .lostBeforeSending: return "Their phone could not be reached over Tor (the connection broke before the payment went)."
            case .answerLost: return OnionPost.answerLostText
            }
        }
        /// The same for an onion that is a service, not a phone (a block explorer's).
        var serviceText: String {
            switch self {
            case .notOnion: return "That is not an onion address."
            case .noTor: return Route.refusal
            case .unreachable: return "It could not be reached over Tor."
            case .refusedBySocks: return "Tor refused the connection."
            case .timedOut, .answerLost: return "It did not answer in time."
            case .broken: return "The connection broke."
            case .lostBeforeSending: return "It could not be reached over Tor."
            }
        }
        /// The same in the connection diary's few words (NetDiary.failure).
        var diaryText: String {
            switch self {
            case .notOnion: return "not an onion"
            case .noTor: return "no route"
            case .unreachable: return "unreachable"
            case .refusedBySocks: return "no stream"
            case .timedOut: return "timeout"
            case .broken, .lostBeforeSending: return "connection lost"
            case .answerLost: return "answer lost"
            }
        }
    }

    /// What the page is told when a payment went and no answer came (`Failure.answerLost`): the page reads these words as
    /// "may have reached them" (build/wallet/07-request-delivery.js `ONION_MAYBE`), never as a road to try another way.
    static let answerLostText = "Their phone has the payment and did not say whether it took it."

    /// How long a payment that went has for its answer: the receiver's inbox gives itself 100 s to take it
    /// (OnionInbox.answerPatience) and five more for the answer to come back. It was the same 30 s that reaching their
    /// phone had, so a receiver whose mint took 32 s had the payment while the payer, out of time, sent the same proofs
    /// to three public relays as well (neon audit REL-CONN-29).
    static let answerPatience: TimeInterval = 105

    /// Whether a SOCKS5 reply code says the address will not be reached however often it is asked: Tor's own for a
    /// descriptor that does not read (0xF1), an address that needs a key Foxy has none of (0xF4, 0xF5) or is no address
    /// (0xF6), and SOCKS's not allowed, refused and not supported. The rest (a descriptor not found yet, 0xF0, and an
    /// introduction or rendezvous that failed or timed out, 0xF2, 0xF3, 0xF7, and the network's own) pass, and are asked
    /// again (REL-CONN-29).
    static func permanent(_ code: UInt8) -> Bool {
        [0xF1, 0xF4, 0xF5, 0xF6, 0x02, 0x05, 0x07, 0x08].contains(code)
    }

    /// POST `body` to `url`. `done` on the main queue with the HTTP status and body. `timeout` bounds reaching their
    /// phone and sending the payment; `answerTimeout`, where given, the answer once it went (`answerPatience` for a
    /// payment: a timeout or a break after that is `answerLost`). Without one, `timeout` bounds the whole exchange.
    static func send(_ url: URL, body: Data, circuit: String, timeout: TimeInterval = 120, answerTimeout: TimeInterval? = nil,
                     done: @escaping (Result<(status: Int, body: String), Failure>) -> Void) {
        guard url.scheme == "http", let name = url.host, OnionAddress.isHost(name),
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil else {
            done(.failure(.notOnion)); return
        }
        let host = name.lowercased()
        guard let target = requestTarget(url) else { done(.failure(.notOnion)); return }
        let head = "POST \(target) HTTP/1.1\r\nHost: \(host)\r\n"
            + "Content-Type: application/json\r\nContent-Length: \(body.count)\r\nConnection: close\r\n\r\n"
        guard let port = portOf(url) else { done(.failure(.notOnion)); return }
        _ = connect(host: host, port: port, request: Data(head.utf8) + body,
                    circuit: circuit, timeout: timeout, answerTimeout: answerTimeout, done: done)
    }

    /// GET `url`, for a reader rather than a payer: the price feed's onion.
    ///
    /// The same reason this file exists at all applies — App Transport Security
    /// refuses plain http, and plain http is what an onion speaks — so a price
    /// source named by an onion cannot go through URLSession the way the
    /// clearnet ones do. The returned closure stops the fetch, for a walk that
    /// has its answer from somewhere else already.
    @discardableResult
    static func get(_ url: URL, circuit: String, timeout: TimeInterval = 20,
                    done: @escaping (Result<(status: Int, body: String), Failure>) -> Void) -> () -> Void {
        /* Each way in states its own refusal rather than sharing one: this is
         * the guard that keeps a name the phone's own DNS resolver would look
         * up out of a hand-written SOCKS client, and it should be readable in
         * full at every door (tools/smoke.py, 37). */
        guard url.scheme == "http", let name = url.host, OnionAddress.isHost(name),
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil else {
            done(.failure(.notOnion)); return {}
        }
        let host = name.lowercased()
        guard let target = requestTarget(url) else { done(.failure(.notOnion)); return {} }
        let head = "GET \(target) HTTP/1.1\r\nHost: \(host)\r\n"
            + "Accept: application/json\r\nConnection: close\r\n\r\n"
        guard let port = portOf(url) else { done(.failure(.notOnion)); return {} }
        return connect(host: host, port: port, request: Data(head.utf8),
                       circuit: circuit, timeout: timeout, done: done)
    }

    /// The path as it goes on the request line: percent-encoded as the URL
    /// holds it, never decoded. `URL.path` decodes, so a path written with
    /// `%0d%0a` would put a real line break into the request and let a URL
    /// the page was handed add header lines or a second request (to the same
    /// host, which it named anyway). A target holds printable ASCII with no
    /// spaces, or the request is not made.
    static func requestTarget(_ url: URL) -> String? {
        let raw = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedPath ?? ""
        let path = raw.isEmpty ? "/" : raw
        guard path.utf8.allSatisfy({ $0 > 0x20 && $0 < 0x7f }) else { return nil }
        return path
    }
    /// nil rather than a trap: the URL is built from page-supplied text
    /// (handleOnionPost), the host checks constrain the name and not the port,
    /// and `UInt16(_:)` crashes on anything that will not fit. Nor port 0, which
    /// no service listens on (red team TAP-M9).
    static func portOf(_ url: URL) -> UInt16? {
        guard let port = UInt16(exactly: url.port ?? 80), port > 0 else { return nil }
        return port
    }

    /// One exchange: SOCKS5 to Tor's port, then `request`, then one answer.
    /// The returned closure drops it without an answer.
    private static func connect(host: String, port: UInt16, request: Data, circuit: String,
                                timeout: TimeInterval, answerTimeout: TimeInterval? = nil,
                                done: @escaping (Result<(status: Int, body: String), Failure>) -> Void) -> () -> Void {
        #if canImport(Tor)
        guard TorService.isRunning, TorService.socksPort > 0,
              let socks = NWEndpoint.Port(rawValue: TorService.socksPort) else {
            done(.failure(.noTor)); return {}
        }
        #else
        // (a build without Tor, as tools/nativetests is: nothing is sent)
        guard let socks = NWEndpoint.Port(rawValue: 0), false else { done(.failure(.noTor)); return {} }
        #endif
        let conn = NWConnection(host: "127.0.0.1", port: socks, using: .tcp)
        let queue = DispatchQueue(label: "foxy.onion.http")
        let exchange = Exchange(conn: conn, queue: queue, answerTimeout: answerTimeout, done: done)

        conn.stateUpdateHandler = { state in
            switch state {
            case .ready:
                exchange.ready = true
                exchange.socks(host: host, port: port, circuit: circuit) {
                    exchange.http(request)
                }
            case .failed:
                exchange.finish(.failure(.noTor))
            case .waiting:
                /* Waiting is the system holding the connection for a moment, Tor's port answering a beat late as it
                 * starts again: two seconds' grace before it is no Tor. It was no Tor at once (REL-CONN-29). */
                queue.asyncAfter(deadline: .now() + Self.waitingGrace) {
                    if !exchange.ready { exchange.finish(.failure(.noTor)) }
                }
            default:
                break
            }
        }
        // (a clock that goes with the exchange: an uncancelled one held it, and its connection, to the end of the timeout)
        let clock = DispatchWorkItem { [weak exchange] in exchange?.finish(.failure(.timedOut)) }
        exchange.clock = clock
        conn.start(queue: queue)
        queue.asyncAfter(deadline: .now() + timeout, execute: clock)
        return { queue.async { exchange.drop() } }
    }

    /// How long a connection to Tor's port may wait (`.waiting`) before it is no Tor.
    static let waitingGrace: TimeInterval = 2

    /// What a failure is, told where the exchange was: one before the payment went is a road not reached, and a break
    /// there is `lostBeforeSending`; a timeout or a break after a payment went (`paying`, an answer clock given) is
    /// `answerLost` (REL-CONN-29).
    static func failure(_ failure: Failure, sent: Bool, paying: Bool) -> Failure {
        switch failure {
        case .broken where !sent: return .lostBeforeSending
        // (and a connection to Tor that failed after it went, the order NWConnection reports the two in being its own: L1)
        case .broken where paying, .timedOut where sent && paying, .noTor where sent && paying: return .answerLost
        default: return failure
        }
    }

    /// One connection's steps, on its queue.
    private final class Exchange {
        let conn: NWConnection
        let queue: DispatchQueue
        private var done: ((Result<(status: Int, body: String), Failure>) -> Void)?
        /// The attempt's clock, cancelled once it ends: reaching their phone and sending, then the answer's.
        var clock: DispatchWorkItem?
        /// The answer's clock once the request went; nil: `clock` bounds the whole exchange.
        let answerTimeout: TimeInterval?
        /// The connection to Tor's port is up.
        var ready = false
        /// Every byte of the request went.
        private var sent = false

        init(conn: NWConnection, queue: DispatchQueue, answerTimeout: TimeInterval?,
             done: @escaping (Result<(status: Int, body: String), Failure>) -> Void) {
            self.conn = conn
            self.queue = queue
            self.answerTimeout = answerTimeout
            self.done = done
        }

        func finish(_ result: Result<(status: Int, body: String), Failure>) {
            guard let done else { return }
            self.done = nil
            var result = result
            if case .failure(let f) = result { result = .failure(OnionPost.failure(f, sent: sent, paying: answerTimeout != nil)) }
            clock?.cancel()
            clock = nil
            conn.cancel()
            DispatchQueue.main.async { done(result) }
        }

        /// Stop, with nobody to tell: the caller has what it wanted elsewhere.
        func drop() {
            guard done != nil else { return }
            done = nil
            clock?.cancel()
            clock = nil
            conn.cancel()
        }

        /// Exactly `count` bytes, or the exchange fails.
        private func read(_ count: Int, _ step: String, _ next: @escaping ([UInt8]) -> Void) {
            conn.receive(minimumIncompleteLength: count, maximumLength: count) { data, _, done, error in
                guard let data, data.count == count, error == nil else {
                    #if DEBUG
                    /* Silent when this exchange was dropped: the caller has
                     * its answer from somewhere else and cancelled us, so the
                     * read failing is the cancel, not a fault. It printed
                     * either way, and a price walk that Kraken won left
                     * "connect read -1 of 4, closed" in the log looking for
                     * all the world like the onion source had failed. */
                    if self.done != nil {
                        print("[foxy] onion http: \(step) read \(data?.count ?? -1) of \(count)"
                              + (error.map { ", \($0)" } ?? "") + (done ? ", closed" : ""))
                    }
                    #endif
                    self.finish(.failure(.broken))
                    return
                }
                next([UInt8](data))
            }
        }

        private func write(_ bytes: [UInt8], _ step: String, _ next: @escaping () -> Void) {
            conn.send(content: Data(bytes), completion: .contentProcessed { error in
                if let error {
                    #if DEBUG
                    print("[foxy] onion http: \(step) write failed, \(error)")
                    #endif
                    self.finish(.failure(.broken))
                } else {
                    next()
                }
            })
        }

        /// RFC 1928 and 1929. The login is the circuit label: Tor keeps each
        /// label on circuits of its own (IsolateSOCKSAuth).
        func socks(host: String, port: UInt16, circuit: String, _ connected: @escaping () -> Void) {
            let login = Array(circuit.utf8.prefix(255))
            let name = Array(host.utf8)
            guard !login.isEmpty, name.count <= 255 else { finish(.failure(.refusedBySocks)); return }
            write([5, 1, 2], "greeting") {
                self.read(2, "greeting") { r in
                    guard r == [5, 2] else {
                        #if DEBUG
                        print("[foxy] onion http: Tor answered the greeting with \(r)")
                        #endif
                        self.finish(.failure(.refusedBySocks))
                        return
                    }
                    self.write([1, UInt8(login.count)] + login + [UInt8(login.count)] + login, "login") {
                        self.read(2, "login") { r in
                            guard r.count == 2, r[1] == 0 else { self.finish(.failure(.refusedBySocks)); return }
                            self.write([5, 1, 0, 3, UInt8(name.count)] + name + [UInt8(port >> 8), UInt8(port & 0xFF)], "connect") {
                                self.read(4, "connect") { r in
                                    guard r[0] == 5 else { self.finish(.failure(.refusedBySocks)); return }
                                    guard r[1] == 0 else { self.finish(.failure(.unreachable(r[1]))); return }
                                    let rest: Int
                                    switch r[3] {
                                    case 1: rest = 4 + 2
                                    case 4: rest = 16 + 2
                                    case 3:
                                        self.read(1, "address") { n in self.read(Int(n[0]) + 2, "address") { _ in connected() } }
                                        return
                                    default: self.finish(.failure(.refusedBySocks)); return
                                    }
                                    self.read(rest, "address") { _ in connected() }
                                }
                            }
                        }
                    }
                }
            }
        }

        func http(_ request: Data) {
            #if DEBUG
            print("[foxy] onion http: connected, sending \(request.count) bytes")
            #endif
            conn.send(content: request, completion: .contentProcessed { error in
                if let error {
                    #if DEBUG
                    print("[foxy] onion http: the request would not send, \(error)")
                    #endif
                    self.finish(.failure(.broken))
                    return
                }
                self.sent = true
                // the payment went: from here the answer's own clock, not the one for reaching their phone
                if let answer = self.answerTimeout {
                    self.clock?.cancel()
                    let work = DispatchWorkItem { [weak self] in self?.finish(.failure(.timedOut)) }
                    self.clock = work
                    self.queue.asyncAfter(deadline: .now() + answer, execute: work)
                }
                self.collect(Data())
            })
        }

        private func collect(_ buffer: Data) {
            conn.receive(minimumIncompleteLength: 1, maximumLength: 65536) { data, _, complete, error in
                var buffer = buffer
                if let data { buffer.append(data) }
                switch OnionPost.readStep(buffer, closed: complete, failed: error != nil) {
                case .more:
                    self.collect(buffer)
                case .done(let status, let body):
                    self.finish(.success((status, body)))
                case .broken:
                    #if DEBUG
                    print("[foxy] onion http: the answer broke off after \(buffer.count) bytes" + (error.map { ", \($0)" } ?? ", closed"))
                    #endif
                    self.finish(.failure(.broken))
                }
            }
        }
    }

    /// What an answer read so far comes to.
    enum Step: Equatable {
        /// Not whole yet: read on.
        case more
        case done(status: Int, body: String)
        case broken
    }

    /// One read's verdict on the answer so far (`buffer`), `closed` where the other side ended it, `failed` where the
    /// read broke off.
    ///
    /// Whole by its own Content-Length is the answer, at once, whether or not the other side has closed: it waited for
    /// the close, and a phone or Tor slow to send its end held a payment already answered to the attempt's clock
    /// (neon audit REL-CONN-55). An error is a broken answer, unless what came is whole by that length: a connection
    /// cut half way through a body was taken for what the other side said (red team TAP-M9). A clean close reads what
    /// came, to its length where it declares one.
    static func readStep(_ buffer: Data, closed: Bool, failed: Bool) -> Step {
        if buffer.count > largestAnswer { return .broken }
        if let a = HTTPAnswer.parse(buffer, lengthNeeded: true) { return .done(status: a.status, body: a.body) }
        if failed { return .broken }
        if closed { return HTTPAnswer.parse(buffer).map { .done(status: $0.status, body: $0.body) } ?? .broken }
        return .more
    }
}

/// The status line and body of an answer read to its end.
enum HTTPAnswer {
    /// nil for an answer with no whole head, a status line that is not "HTTP/1.x NNN", or a body shorter than the
    /// Content-Length the head declared (a connection that closed half way through it). A body longer than that is
    /// read to the length declared. With no Content-Length the body is what came (red team TAP-M9, TAP-L5).
    /// `lengthNeeded`: nil, too, for an answer that declares no Content-Length (one read where the connection did not
    /// close cleanly: nothing else says it is whole).
    static func parse(_ data: Data, lengthNeeded: Bool = false) -> (status: Int, body: String)? {
        guard let end = data.range(of: Data("\r\n\r\n".utf8)),
              let head = String(data: data[data.startIndex..<end.lowerBound], encoding: .utf8) else { return nil }
        let lines = head.components(separatedBy: "\r\n")
        let first = lines[0].split(separator: " ", omittingEmptySubsequences: false)
        // three figures, and they must be figures: Int(_:) also reads "+200"
        guard first.count >= 2, first[0].count == 8, first[0].hasPrefix("HTTP/1."),
              first[0].last.map({ $0.isASCII && $0.isNumber }) == true,
              first[1].count == 3, first[1].allSatisfy({ $0.isASCII && $0.isNumber }),
              let status = Int(first[1]), (100...599).contains(status) else { return nil }
        var body = data[end.upperBound...]
        var declared = false
        for line in lines.dropFirst() {
            guard let colon = line.firstIndex(of: ":"), line[..<colon].lowercased() == "content-length" else { continue }
            let value = line[line.index(after: colon)...].trimmingCharacters(in: CharacterSet(charactersIn: " \t"))
            guard !value.isEmpty, value.allSatisfy({ $0.isASCII && $0.isNumber }), let length = Int(value) else { return nil }
            guard body.count >= length else { return nil }
            body = body.prefix(length)
            declared = true
            break
        }
        guard declared || !lengthNeeded else { return nil }
        return (status, String(decoding: body, as: UTF8.self))
    }
}
