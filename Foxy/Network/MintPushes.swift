import Foundation

/// The quote sockets open (PERF-APP-06), by mint and quote: at most `MintPush.mostOpen`, each for `MintPush.longest` at
/// most, each read on `queue` (main in the app).
///
/// A socket is a relay socket's kind (`NostrRelaySocket`): over Tor alone (`Route.startSocket`), on the session
/// REL-CONN-01 made for websockets (`TorService.webSocketSession`: a 45 s idle limit, no life limit but the system's), kept
/// alive by `RelayKeepalive`'s pings, and let go when a pong does not come.
///
/// What a socket says reaches the page (`said`) only as a state of the one quote it was opened for, each state once, and
/// as `CLOSED` when it ends for any reason but the page's own unsubscribe or a fresh socket for the same mint and quote:
/// its error, the mint's close, the keepalive's, the frame cap's, the mint refusing the subscribe, the fifteen minutes', or
/// Foxy being put away (`endAll`). A socket that stays quiet is kept (a mint may not say the state until it changes): it
/// costs a ping every half minute and nothing else, as the poll keeps its own pace beside it. The page's poll keeps its own pace
/// beside the socket throughout, so an end costs nothing (review of b4/pay, M3). A mint that sends more than
/// `MintPush.mostFramesASecond` frames in a second is let go too: each frame it says would be a call into the page. So is
/// one that has sent more than `MintPush.mostFrames` frames or `MintPush.mostBytes` bytes in all.
///
/// Nothing is left running: each socket's clock (the fifteen minutes) is cancelled with it, and its keepalive ends with
/// the socket (`clocks` counts what is still armed, for a test).
final class MintPushes {
    static let shared = MintPushes()

    /// How a socket is opened for a mint's address, on the circuit named: over Tor, or a test's stand-in.
    typealias Opener = (_ url: URL, _ circuit: String) -> NostrRelaySocket?

    private final class Open {
        let socket: NostrRelaySocket
        let said: (String) -> Void
        var kind: MintPush.Kind = .mint
        var frames: [TimeInterval] = []
        // every frame and byte it has sent in its life (`MintPush.mostFrames`, `MintPush.mostBytes`)
        var framesInAll = 0
        var bytesInAll = 0
        var told: String?
        var clocks: [DispatchWorkItem] = []
        init(socket: NostrRelaySocket, said: @escaping (String) -> Void) {
            self.socket = socket
            self.said = said
        }
    }

    private let opener: Opener
    private let allowed: () -> Bool
    private let queue: DispatchQueue
    private let longest: TimeInterval
    private let now: () -> TimeInterval
    private var open: [String: Open] = [:]

    init(opener: @escaping Opener = MintPushes.overTor, allowed: @escaping () -> Bool = { MintPush.enabled },
         queue: DispatchQueue = .main, longest: TimeInterval = MintPush.longest,
         now: @escaping () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }) {
        self.opener = opener
        self.allowed = allowed
        self.queue = queue
        self.longest = longest
        self.now = now
    }

    /// The real socket: Tor or nothing, on webSocketSession, with its pings, and no frame over 16 KB.
    static func overTor(_ url: URL, _ circuit: String) -> NostrRelaySocket? {
        guard let socket = Route.startSocket(url, circuit: circuit) else { return nil }
        socket.task.maximumMessageSize = MintPush.largestFrame
        return URLSessionRelaySocket(task: socket.task, session: socket.session)
    }

    /// A socket's key: its mint (scheme, host in lower case, port, path) and the quote. A quote id is the mint's to choose,
    /// so the same id at two mints is two sockets, and one mint's end never closes the other's.
    /// A melt quote's socket is keyed apart (`melt:` before the quote, which no quote id holds): a melt never ends a mint
    /// quote's socket, nor `close(quote:)` a melt's.
    static func key(_ url: URL, _ quote: String, kind: MintPush.Kind = .mint) -> String {
        let host = (url.host ?? "").lowercased()
        let port = url.port.map { ":\($0)" } ?? ""
        return "\(url.scheme?.lowercased() ?? "")://\(host)\(port)\(url.path)\n\(kind == .melt ? "melt:" : "")\(quote)"
    }

    /// How many are open (a test reads it).
    var count: Int { open.count }
    /// How many of the sockets' clocks are still armed (a test reads it): one a socket, none once it has ended.
    var clocks: Int { open.values.reduce(0) { $0 + $1.clocks.filter { !$0.isCancelled }.count } }

    func open(url: URL, quote: String, kind: MintPush.Kind = .mint, circuit: String, said: @escaping (String) -> Void,
              done: @escaping (Bool) -> Void) {
        queue.async {
            let key = Self.key(url, quote, kind: kind)
            self.end(key, tell: false)
            let melts = self.open.values.filter { $0.kind == .melt }.count
            guard self.allowed(), self.open.count < MintPush.mostOpen, MintPush.quoteOK(quote),
                  kind != .melt || melts < MintPush.mostMeltOpen,
                  let socket = self.opener(url, circuit) else { return done(false) }
            let entry = Open(socket: socket, said: said)
            entry.kind = kind
            self.open[key] = entry
            let subId = UUID().uuidString.lowercased()
            guard let request = MintPush.subscribe(quote: quote, subId: subId, kind: kind) else {
                self.end(key, tell: false)
                return done(false)
            }
            socket.sendText(request) { error in
                self.queue.async { if error != nil { self.end(key, only: entry) } }
            }
            self.read(entry, key: key, quote: quote, subId: subId)
            // the fifteen minutes, cancelled when the socket ends
            let clock = DispatchWorkItem { [weak entry] in
                if let entry { self.end(key, only: entry) }
            }
            entry.clocks.append(clock)
            self.queue.asyncAfter(deadline: .now() + (kind == .melt ? min(self.longest, MintPush.longestMelt) : self.longest),
                                  execute: clock)
            done(true)
        }
    }

    private func read(_ entry: Open, key: String, quote: String, subId: String) {
        entry.socket.receiveText { result in
            self.queue.async {
                guard self.open[key] === entry else { return }
                guard case .success(let text) = result else { return self.end(key, only: entry) }
                let t = self.now()
                entry.frames = entry.frames.filter { t - $0 < 1 }
                entry.frames.append(t)
                entry.framesInAll += 1
                entry.bytesInAll += text.utf8.count
                guard entry.frames.count <= MintPush.mostFramesASecond, text.utf8.count <= MintPush.largestFrame,
                      entry.framesInAll <= MintPush.mostFrames, entry.bytesInAll <= MintPush.mostBytes else {
                    return self.end(key, only: entry)
                }
                // the subscribe refused: nothing will come of this socket
                if MintPush.refused(text) { return self.end(key, only: entry) }
                if let state = MintPush.state(in: text, subId: subId, quote: quote, kind: entry.kind) {
                    if entry.told != state {
                        entry.told = state
                        entry.said(state)
                    }
                    // its last word told, the socket goes (a mint quote waits through UNPAID, a melt through PENDING)
                    if state != entry.kind.waiting { return self.end(key, only: entry) }
                }
                self.read(entry, key: key, quote: quote, subId: subId)
            }
        }
    }

    /// The page let the quote go: that mint's socket for it, told nothing.
    func close(url: URL, quote: String, kind: MintPush.Kind = .mint) {
        queue.async { self.end(Self.key(url, quote, kind: kind), tell: false) }
    }

    /// The page let the quote go and named no mint (a page from before the sockets were keyed by mint): every socket for it.
    func close(quote: String) {
        queue.async {
            for key in self.open.keys where key.hasSuffix("\n" + quote) { self.end(key, tell: false) }
        }
    }

    /// Foxy is being put away or locked: every socket goes, each told to its page as `CLOSED` (the page polls on, and may
    /// try a socket again once it is back, by its own rule).
    func endAll() {
        queue.async {
            for key in Array(self.open.keys) { self.end(key, tell: true) }
        }
    }

    /// The page is gone (its process ended, or it is loaded again, `FoxyBridge.pageGone`): every socket goes, told nothing,
    /// as the page that opened them is not there to hear it. Left open, they lived up to fifteen minutes and held the four
    /// places against the new page's invoices.
    func endAllSilently() {
        queue.async {
            for key in Array(self.open.keys) { self.end(key, tell: false) }
        }
    }

    /// The socket at `key` ended of itself, if it is still `entry`: told to the page.
    private func end(_ key: String, only entry: Open) {
        guard open[key] === entry else { return }
        end(key, tell: true)
    }

    private func end(_ key: String, tell: Bool) {
        guard let entry = open.removeValue(forKey: key) else { return }
        for clock in entry.clocks { clock.cancel() }
        entry.socket.end()
        if tell { entry.said("CLOSED") }
    }
}
