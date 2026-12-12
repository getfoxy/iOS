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
        /// (outside audit #3) Nothing of the post reached the onion: no address, no Tor, Tor refused it or could not reach
        /// the address, or the link broke before the body went. A timed-out or broken post may have arrived.
        var nothingReached: Bool {
            switch self {
            case .notOnion, .noTor, .unreachable, .refusedBySocks, .lostBeforeSending: return true
            case .timedOut, .broken, .answerLost: return false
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
    ///
    /// `warm`: the way to the same address opened ahead of the payment (`open`, the moment PAY was pressed). The payment
    /// goes on it where it is still good; where it is not (it failed, their phone let it go, it waited too long) the
    /// payment goes on a new stream with the same circuit name, which finds the rendezvous with their phone already made.
    /// Either way everything below is as it was: the timeouts, the failures and what they mean.
    /// `what`: what the body is, for the log's line on a failure ("nothing of the … went"): a payment, or a beta report's batch.
    /// (Build 34) Returns the post's `Handle` where one was made (nil: refused at once, or sent on a way opened ahead).
    @discardableResult
    static func send(_ url: URL, body: Data, circuit: String, timeout: TimeInterval = 120, answerTimeout: TimeInterval? = nil,
                     warm: Warm? = nil, what: String = "payment",
                     done: @escaping (Result<(status: Int, body: String), Failure>) -> Void) -> Handle? {
        guard url.scheme == "http", let name = url.host, OnionAddress.isHost(name),
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil else {
            warm?.drop("the payment's address is not an onion")
            done(.failure(.notOnion)); return nil
        }
        let host = name.lowercased()
        guard let target = requestTarget(url) else { warm?.drop("no path"); done(.failure(.notOnion)); return nil }
        let head = "POST \(target) HTTP/1.1\r\nHost: \(host)\r\n"
            + "Content-Type: application/json\r\nContent-Length: \(body.count)\r\nConnection: close\r\n\r\n"
        guard let port = portOf(url) else { warm?.drop("no port"); done(.failure(.notOnion)); return nil }
        let request = Data(head.utf8) + body
        var label = circuit
        if let warm {
            if warm.host == host, warm.port == port {
                let age = Int((Date().timeIntervalSince(warm.openedAt) * 1000).rounded())
                if warm.take(request, timeout: timeout, answerTimeout: answerTimeout, done: done) {
                    print("[foxy] onion post: the payment goes on the way opened ahead \(age) ms ago")
                    return nil
                }
                // not good any more: a new stream on its circuit, where Tor has the rendezvous with their phone already
                print("[foxy] onion post: the way opened ahead \(age) ms ago is no longer good; a new stream on its circuit")
                label = warm.circuit
            } else {
                // opened to another address than the payment's: let go with nothing sent, and the payment goes as ever
                warm.drop("it was opened to another address")
            }
        }
        return connect(host: host, port: port, request: request,
                       circuit: label, timeout: timeout, answerTimeout: answerTimeout, what: what, done: done).map(Handle.init)
    }

    /// (Build 34) A post that can be stopped: `stop()` closes its connection to Tor's port, sends nothing more, and its
    /// `done` is never told (the caller answers for it). A reply's lookup whose screen went (FoxyBridge+Problem `replyEnd`).
    final class Handle {
        fileprivate let exchange: Exchange
        fileprivate init(_ exchange: Exchange) { self.exchange = exchange }
        func stop() { let e = exchange; e.queue.async { e.drop() } }
    }

    /// How long a way opened ahead may have been connected and still carry the payment: while it is still connecting
    /// (the payment goes the moment Tor says connected, as a payment's own stream does), or for this long after. Older,
    /// it is let go and the payment takes a new stream under the same circuit name (the rendezvous is made: about one
    /// round trip more).
    ///
    /// Why half a second: their inbox lets a connection that sends no whole request go five seconds after their Tor
    /// handed it over (OnionInbox.headPatience), which is before this phone hears connected, and the payment's bytes
    /// still have to cross the rendezvous after it is sent. So a payment sent `warmFresh` after connected lands about
    /// `warmFresh` plus one rendezvous round trip into their five seconds. A cut there comes after the payment went: the
    /// payer reads it as "answer lost", with no retry and no Nostr. At two seconds a round trip over three (mobile Tor
    /// does that) was enough; at half a second it takes one over four and a half, beyond what a payment's own stream,
    /// sent at once, already lives with (review F1, 2026-11-26).
    static let warmFresh: TimeInterval = 0.5
    /// How long a way opened ahead is kept for a payment that has not come to it: then it is let go, nothing sent.
    static let warmLife: TimeInterval = 90

    /// The way to an onion opened ahead of its payment (`open`): Tor's SOCKS CONNECT done, or under way, and nothing
    /// sent. Handed to `send` once (`take`), or let go with nothing sent (`drop`).
    final class Warm {
        let host: String
        let port: UInt16
        /// The circuit name it was opened under: a payment that cannot use it goes on a new stream under the same name.
        let circuit: String
        /// When it was opened: the oldest is the one let go where too many are open (FoxyBridge `handleOnionOpen`).
        let openedAt = Date()
        fileprivate let exchange: Exchange
        fileprivate init(host: String, port: UInt16, circuit: String, exchange: Exchange) {
            self.host = host
            self.port = port
            self.circuit = circuit
            self.exchange = exchange
        }
        /// The payment, on this connection where it is still good: true where it went to it (connected, or sent the
        /// moment it connects), false where it is no good and was let go, nothing sent.
        func take(_ request: Data, timeout: TimeInterval, answerTimeout: TimeInterval?,
                  done: @escaping (Result<(status: Int, body: String), Failure>) -> Void) -> Bool {
            exchange.queue.sync { exchange.attach(request, timeout: timeout, answerTimeout: answerTimeout, done: done) }
        }
        /// Let go with nothing sent: the payment failed or was stopped before it was made.
        func drop(_ why: String) {
            exchange.queue.async { self.exchange.endIdle(.broken, why) }
        }
        /// Whether it has ended (failed, let go, or handed on): a test reads it.
        var ended: Bool { exchange.queue.sync { exchange.idleEnded } }
    }

    /// Open the way to `url` ahead of its payment: Tor's SOCKS CONNECT to the onion, and nothing else. `opened` on the
    /// main queue once Tor has answered (nil: connected) or the attempt ended. Only an onion host, only through Tor, as
    /// `send`. Nil where nothing was opened (`opened` has been told why).
    static func open(_ url: URL, circuit: String, timeout: TimeInterval = 35, life: TimeInterval = warmLife,
                     opened: @escaping (Failure?) -> Void) -> Warm? {
        guard url.scheme == "http", let name = url.host, OnionAddress.isHost(name),
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
              requestTarget(url) != nil, let port = portOf(url) else {
            opened(.notOnion); return nil
        }
        let host = name.lowercased()
        guard let exchange = connect(host: host, port: port, request: nil, circuit: circuit, timeout: timeout,
                                     life: life, done: nil, opened: opened) else { return nil }
        return Warm(host: host, port: port, circuit: circuit, exchange: exchange)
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
        let exchange = connect(host: host, port: port, request: Data(head.utf8),
                               circuit: circuit, timeout: timeout, done: done)
        return { exchange?.queue.async { exchange?.drop() } }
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

    /// When the oldest exchange still waiting for Tor to reach an onion began, nil for none: Tor's own onion lines are
    /// said against it (TorService.onionEvent).
    static var reachingSince: Date? {
        reachLock.lock(); defer { reachLock.unlock() }
        return reaching.values.min()
    }
    private static let reachLock = NSLock()
    private static var reaching: [ObjectIdentifier: Date] = [:]
    fileprivate static func reachingBegan(_ key: ObjectIdentifier) { reachLock.lock(); reaching[key] = Date(); reachLock.unlock() }
    fileprivate static func reachingEnded(_ key: ObjectIdentifier) { reachLock.lock(); reaching[key] = nil; reachLock.unlock() }

    #if !canImport(Tor)
    /// A build without Tor (tools/nativetests): the port a test's stand-in for Tor's SOCKS listens on, 0 for none, when
    /// nothing is sent. Not in the app, which has Tor.
    static var testSocksPort: UInt16 = 0
    #endif

    /// One exchange: SOCKS5 to Tor's port, then `request`, then one answer. With no request (`open`) it stops once
    /// connected and waits for one (`Exchange.attach`), at most `life`; `opened` hears how the connect went.
    private static func connect(host: String, port: UInt16, request: Data?, circuit: String,
                                timeout: TimeInterval, answerTimeout: TimeInterval? = nil, life: TimeInterval = warmLife,
                                what: String = "payment",
                                done: ((Result<(status: Int, body: String), Failure>) -> Void)?,
                                opened: ((Failure?) -> Void)? = nil) -> Exchange? {
        let refuse = { (f: Failure) in
            if let done { done(.failure(f)) } else { opened?(f) }
        }
        #if canImport(Tor)
        guard TorService.isRunning, TorService.socksPort > 0,
              let socks = NWEndpoint.Port(rawValue: TorService.socksPort) else {
            refuse(.noTor); return nil
        }
        #else
        // (a build without Tor, as tools/nativetests is: nothing is sent, unless a test stands in for Tor's port)
        guard testSocksPort > 0, let socks = NWEndpoint.Port(rawValue: testSocksPort) else { refuse(.noTor); return nil }
        #endif
        let conn = NWConnection(host: "127.0.0.1", port: socks, using: .tcp)
        let queue = DispatchQueue(label: "foxy.onion.http")
        let exchange = Exchange(conn: conn, queue: queue, request: request, answerTimeout: answerTimeout, life: life,
                                tag: String(circuit.prefix(6)), done: done, opened: opened)
        exchange.what = what

        conn.stateUpdateHandler = { state in
            switch state {
            case .ready:
                exchange.ready = true
                exchange.note(request == nil ? "Tor's port is open (the way opened ahead of the payment)" : "Tor's port is open")
                exchange.socks(host: host, port: port, circuit: circuit) {
                    exchange.connectedNow()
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
        return exchange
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

    /// Tor's SOCKS5 reply code in a few words, for the log (with `ExtendedErrors`, TorService.launch).
    static func replyWords(_ code: UInt8) -> String {
        switch code {
        case 0x00: return "connected"
        case 0x01: return "general failure"
        case 0x04: return "host unreachable"
        case 0x06: return "TTL expired (Tor's timeout)"
        case 0xF0: return "descriptor not found"
        case 0xF1: return "descriptor not readable"
        case 0xF2: return "introduction failed"
        case 0xF3: return "rendezvous failed"
        case 0xF4: return "needs a key"
        case 0xF5: return "wrong key"
        case 0xF6: return "not an address"
        case 0xF7: return "introduction timed out"
        default: return "code \(code)"
        }
    }

    /// One connection's steps, on its queue.
    fileprivate final class Exchange {
        let conn: NWConnection
        let queue: DispatchQueue
        private var done: ((Result<(status: Int, body: String), Failure>) -> Void)?
        /// The attempt's clock, cancelled once it ends: reaching their phone and sending, then the answer's. For a way
        /// opened ahead and connected, how long it waits for its payment (`life`).
        var clock: DispatchWorkItem?
        /// The answer's clock once the request went; nil: `clock` bounds the whole exchange.
        private(set) var answerTimeout: TimeInterval?
        /// The connection to Tor's port is up.
        var ready = false
        /// Every byte of the request went.
        private var sent = false
        /// The request started going: from here a read is the answer's, not a watch on an idle connection.
        private var sending = false
        /// What goes once connected: nil for a way opened ahead, until its payment is handed to it (`attach`).
        private var request: Data?
        /// The way opened ahead: told once how Tor answered its CONNECT.
        private var opened: ((Failure?) -> Void)?
        private let life: TimeInterval
        /// When Tor said connected.
        private var connectedAt: Date?
        /// A way opened ahead that ended before a payment was handed to it, and why; or was handed on.
        private var ended: Failure?
        private var taken = false
        /// A read is waiting on an idle connection, to hear it close (`watchIdle`).
        private var watching = false
        private let began = Date()
        /// The first six of the circuit's name, which ties the lines of one exchange together, and nothing else.
        let tag: String
        /// What is sent, for the log's words: a payment, or a beta report's batch (`send`'s `what`).
        var what = "payment"

        init(conn: NWConnection, queue: DispatchQueue, request: Data?, answerTimeout: TimeInterval?, life: TimeInterval,
             tag: String, done: ((Result<(status: Int, body: String), Failure>) -> Void)?, opened: ((Failure?) -> Void)?) {
            self.conn = conn
            self.queue = queue
            self.request = request
            self.answerTimeout = answerTimeout
            self.life = life
            self.tag = tag
            self.done = done
            self.opened = opened
            OnionPost.reachingBegan(ObjectIdentifier(self))
        }

        /// Ended without a payment, or handed one: a way opened ahead that cannot be handed another.
        var idleEnded: Bool { ended != nil || taken }

        private var ms: Int { Int((Date().timeIntervalSince(began) * 1000).rounded()) }

        /// One line of this exchange's diary, with the milliseconds since it began: where an onion delivery's seconds go.
        func note(_ what: String) {
            #if DEBUG
            print("[foxy] onion http \(tag): +\(ms) ms \(what)")
            #endif
        }

        func finish(_ result: Result<(status: Int, body: String), Failure>) {
            guard let done else {
                // a way opened ahead, with no payment handed to it yet: it ends here, nothing sent
                if case .failure(let f) = result { endIdle(f, "it ended before its payment came: \(f)") }
                return
            }
            self.done = nil
            OnionPost.reachingEnded(ObjectIdentifier(self))
            var result = result
            if case .failure(let f) = result { result = .failure(OnionPost.failure(f, sent: sent, paying: answerTimeout != nil)) }
            switch result {
            case .success(let a): note("answered \(a.status)")
            case .failure(let f): note("failed: \(f)" + (sent ? " (the \(what) had gone)" : " (nothing of the \(what) went)"))
            }
            clock?.cancel()
            clock = nil
            conn.cancel()
            let told = opened
            opened = nil
            if case .failure(let f) = result, let told { DispatchQueue.main.async { told(f) } }
            DispatchQueue.main.async { done(result) }
        }

        /// Stop, with nobody to tell: the caller has what it wanted elsewhere.
        func drop() {
            guard done != nil else { return }
            done = nil
            OnionPost.reachingEnded(ObjectIdentifier(self))
            clock?.cancel()
            clock = nil
            conn.cancel()
        }

        /// A way opened ahead, let go with nothing sent: `why` for the log. Nothing once its payment was handed to it.
        func endIdle(_ failure: Failure, _ why: String) {
            guard done == nil, request == nil, ended == nil, !taken else { return }
            ended = failure
            OnionPost.reachingEnded(ObjectIdentifier(self))
            clock?.cancel()
            clock = nil
            conn.cancel()
            note("the way opened ahead is let go, nothing sent: \(why)")
            if let told = opened {
                opened = nil
                DispatchQueue.main.async { told(failure) }
            }
        }

        /// Tor said connected: the request goes, or for a way opened ahead, it waits for one.
        func connectedNow() {
            OnionPost.reachingEnded(ObjectIdentifier(self))
            connectedAt = Date()
            note("connected to their phone")
            if let told = opened {
                opened = nil
                DispatchQueue.main.async { told(nil) }
            }
            if let request {
                http(request)
                return
            }
            // waiting for its payment: no longer than `life`, and listening for their side letting it go
            clock?.cancel()
            let wait = DispatchWorkItem { [weak self] in
                guard let self else { return }
                self.endIdle(.timedOut, "no payment came to it in \(Int(self.life)) s")
            }
            clock = wait
            queue.asyncAfter(deadline: .now() + life, execute: wait)
            watchIdle()
        }

        /// A read on the idle connection. Their side says nothing before a request comes, so anything that ends this read
        /// first is the connection going (their inbox letting go of a connection that sent no request in its five seconds,
        /// OnionInbox.headPatience): it is let go, nothing sent, and a payment handed to it after takes a new stream. Once a
        /// payment is going on it, what this read brings is the answer's first part.
        private func watchIdle() {
            watching = true
            conn.receive(minimumIncompleteLength: 1, maximumLength: 65536) { data, _, complete, error in
                self.watching = false
                if !self.sending {
                    self.note("their side ended the connection opened ahead (" + (data.map { "\($0.count) bytes" } ?? "no bytes")
                              + (complete ? ", closed" : "") + (error.map { ", \($0)" } ?? "") + ")")
                    if self.done == nil { self.endIdle(.broken, "their side let it go") } else { self.finish(.failure(.broken)) }
                    return
                }
                var buffer = Data()
                if let data { buffer.append(data) }
                self.step(buffer, closed: complete, error: error)
            }
        }

        /// The payment, handed to a way opened ahead: sent now where it is connected and still good, or the moment it
        /// connects. False where it is no good any more (it failed, their side let it go, or it has waited longer than
        /// their inbox waits for a request), when it is let go, nothing sent, and the payment takes a new stream.
        func attach(_ request: Data, timeout: TimeInterval, answerTimeout: TimeInterval?,
                    done: @escaping (Result<(status: Int, body: String), Failure>) -> Void) -> Bool {
            guard !taken, self.request == nil else { return false }
            if let ended {
                note("the payment came; the way opened ahead had ended (\(ended)), so a new stream on its circuit")
                return false
            }
            if let at = connectedAt, Date().timeIntervalSince(at) > OnionPost.warmFresh {
                let age = Int((Date().timeIntervalSince(at) * 1000).rounded())
                endIdle(.broken, "connected \(age) ms ago, longer than their phone waits for a request; a new stream on its circuit")
                return false
            }
            taken = true
            self.request = request
            self.done = done
            self.answerTimeout = answerTimeout
            // reaching their phone and sending it: the payment's own budget, from now, as for a payment with no way ahead
            clock?.cancel()
            let reach = DispatchWorkItem { [weak self] in self?.finish(.failure(.timedOut)) }
            clock = reach
            queue.asyncAfter(deadline: .now() + timeout, execute: reach)
            if let at = connectedAt {
                note("the payment is handed the way opened ahead, connected \(Int((Date().timeIntervalSince(at) * 1000).rounded())) ms ago")
                http(request)
            } else {
                note("the payment is handed the way opened ahead, still connecting")
            }
            return true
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
                    if self.done != nil || (self.ended == nil && !self.taken) {
                        self.note("\(step) read \(data?.count ?? -1) of \(count)"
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
                    self.note("\(step) write failed, \(error)")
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
                        self.note("Tor answered the greeting with \(r)")
                        self.finish(.failure(.refusedBySocks))
                        return
                    }
                    self.write([1, UInt8(login.count)] + login + [UInt8(login.count)] + login, "login") {
                        self.read(2, "login") { r in
                            guard r.count == 2, r[1] == 0 else { self.finish(.failure(.refusedBySocks)); return }
                            self.write([5, 1, 0, 3, UInt8(name.count)] + name + [UInt8(port >> 8), UInt8(port & 0xFF)], "connect") {
                                self.note("CONNECT sent: Tor finds their address, introduces itself and meets their phone")
                                self.read(4, "connect") { r in
                                    guard r[0] == 5 else { self.finish(.failure(.refusedBySocks)); return }
                                    self.note("Tor answered CONNECT: 0x" + String(format: "%02X", r[1]) + " " + OnionPost.replyWords(r[1]))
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
            sending = true
            #if DEBUG
            print("[foxy] onion http: connected, sending \(request.count) bytes")
            #endif
            conn.send(content: request, completion: .contentProcessed { error in
                if let error {
                    self.note("the request would not send, \(error)")
                    self.finish(.failure(.broken))
                    return
                }
                self.sent = true
                self.note("sent \(request.count) bytes; waiting for their answer")
                // the payment went: from here the answer's own clock, not the one for reaching their phone
                if let answer = self.answerTimeout {
                    self.clock?.cancel()
                    let work = DispatchWorkItem { [weak self] in self?.finish(.failure(.timedOut)) }
                    self.clock = work
                    self.queue.asyncAfter(deadline: .now() + answer, execute: work)
                }
                // a read already waiting on the connection opened ahead (`watchIdle`) brings the answer's first part
                if !self.watching { self.collect(Data()) }
            })
        }

        private func collect(_ buffer: Data) {
            conn.receive(minimumIncompleteLength: 1, maximumLength: 65536) { data, _, complete, error in
                var buffer = buffer
                if let data { buffer.append(data) }
                self.step(buffer, closed: complete, error: error)
            }
        }

        private func step(_ buffer: Data, closed: Bool, error: NWError?) {
            switch OnionPost.readStep(buffer, closed: closed, failed: error != nil) {
            case .more:
                collect(buffer)
            case .done(let status, let body):
                finish(.success((status, body)))
            case .broken:
                #if DEBUG
                print("[foxy] onion http: the answer broke off after \(buffer.count) bytes" + (error.map { ", \($0)" } ?? ", closed"))
                #endif
                finish(.failure(.broken))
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
