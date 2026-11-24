import Foundation

/// A job's connection to a host, kept a few seconds after its request so the
/// job's next request rides it (Route.start, `pool`).
///
/// Every request used to have a session of its own, so every request also had
/// a connection of its own: a stream opened through the circuit to the host,
/// and a TLS handshake over it, two round trips over Tor (about 0.8 s) before
/// the question was asked. A job asks its mint several things in a row on one
/// circuit: a fee quote and then its melt, a spent check and then the swap, an
/// invoice and then its questions and its claim. Each now finds the connection
/// the one before it opened, while it is fresh.
///
/// What it keeps it keeps for one circuit and one host, never for another
/// (`Key`): a circuit is one job's (the page's label, MintCircuit), and a host
/// on that circuit is a host the job asked. Nothing crosses from one job to
/// another: not a connection, not a TLS session to resume (every session is
/// `.ephemeral` and its own, TorService.socksSession). What the host sees on a
/// kept connection is what it saw on that circuit's exit already.
///
/// For `idle` seconds after the job's last answer, three: a server closes an
/// idle connection on its own clock (Nutshell's server, uvicorn, after five
/// seconds), and a request sent on one closed under it is lost; a payment, a
/// POST, is never sent again by the system. Three seconds, and the time a
/// request takes to cross Tor, keep inside five. Let go before that when Tor's
/// listener has moved (`port`), when a request on it fails, when there are
/// more than `most` (the one idle longest goes first), and all at once when
/// Foxy is put away, when Tor is asked for new circuits, and when Tor's network
/// goes off (`drain`). Put away and new circuits, each session finishes what it
/// has out first (a melt still out is what Tor is held on the network for);
/// only the network going off cancels (Route.letJobsGo, dropAllForNetworkOff).
///
/// No Tor and no URLSession here, so tools/nativetests can build it on a Mac
/// (FoxyJobPool) and JobPoolTests can hold the rules. Thread-safe: Route calls
/// it from URLSession's queues and the main queue.
final class JobPool<Session: AnyObject> {
    struct Key: Hashable {
        /// The job's circuit label.
        let circuit: String
        /// The scheme, host and port asked, lower case.
        let host: String
    }

    private struct Entry {
        let session: Session
        /// Tor's SOCKS port when it was made.
        let port: UInt16
        /// Requests out on it now.
        var out: Int
        /// When its last request ended (or it was made, before any has).
        var lastEnd: TimeInterval
    }

    /// How long a job's connection waits for its next request.
    let idle: TimeInterval
    /// How many are kept at once.
    let most: Int
    private var entries: [Key: Entry] = [:]
    private let lock = NSLock()

    init(idle: TimeInterval = 3, most: Int = 6) {
        self.idle = idle
        self.most = most
    }

    /// The job's kept session for a request on `key`, now out on it: one on
    /// the listener Tor has now (`port`) that has a request out, or whose last
    /// ended `idle` ago at most. Nil when there is none; `drop` is a stale one
    /// that was there, to be let go.
    func take(_ key: Key, port: UInt16, now: TimeInterval) -> (session: Session?, drop: [Session]) {
        lock.lock(); defer { lock.unlock() }
        guard var e = entries[key] else { return (nil, []) }
        guard e.port == port, e.out > 0 || now - e.lastEnd <= idle else {
            entries[key] = nil
            return (nil, [e.session])
        }
        e.out += 1
        entries[key] = e
        return (e.session, [])
    }

    /// A session made for a request on `key`, now out on it, kept for the job.
    /// Returns what is let go to make room (or a session already kept for this
    /// key, which a request racing this one made: it finishes what it has out).
    func put(_ key: Key, _ session: Session, port: UInt16, now: TimeInterval) -> [Session] {
        lock.lock(); defer { lock.unlock() }
        var drop: [Session] = []
        if let had = entries[key], had.session !== session { drop.append(had.session) }
        entries[key] = Entry(session: session, port: port, out: 1, lastEnd: now)
        while entries.count > most {
            let idleOnes = entries.filter { $0.value.out == 0 && $0.key != key }
            guard let oldest = idleOnes.min(by: { $0.value.lastEnd < $1.value.lastEnd }) else { break }
            entries[oldest.key] = nil
            drop.append(oldest.value.session)
        }
        return drop
    }

    /// A request on `key`, on `session`, is over. `ok`: a host answered it.
    /// Otherwise the session is not kept: it is returned, to be let go once
    /// whatever else it has out is over. Nothing is returned for a session no
    /// longer kept (let go already).
    func end(_ key: Key, _ session: Session, ok: Bool, now: TimeInterval) -> [Session] {
        lock.lock(); defer { lock.unlock() }
        guard var e = entries[key], e.session === session else { return [] }
        if !ok {
            entries[key] = nil
            return [session]
        }
        e.out = max(0, e.out - 1)
        e.lastEnd = now
        entries[key] = e
        return []
    }

    /// A request that was out on `session` before it was handed to a job (the spare's own question, Route.startWarm) has
    /// failed: the session is not kept, so the job's next request is not sent on a circuit that just failed. Returned,
    /// to be let go once whatever else it has out is over; empty where the pool does not hold it.
    func failed(_ session: Session) -> [Session] {
        lock.lock(); defer { lock.unlock() }
        let held = entries.filter { $0.value.session === session }
        for k in held.keys { entries[k] = nil }
        return held.map { $0.value.session }
    }

    /// Those with nothing out whose last request ended more than `idle` ago:
    /// out of the pool, to be let go.
    func expire(now: TimeInterval) -> [Session] {
        lock.lock(); defer { lock.unlock() }
        let stale = entries.filter { $0.value.out == 0 && now - $0.value.lastEnd > idle }
        for k in stale.keys { entries[k] = nil }
        return stale.map { $0.value.session }
    }

    /// Every one, out of the pool: Foxy is being put away, or Tor's network is
    /// going off.
    func drain() -> [Session] {
        lock.lock(); defer { lock.unlock() }
        let all = entries.map { $0.value.session }
        entries = [:]
        return all
    }

    /// How many are kept now (for the tests).
    var count: Int {
        lock.lock(); defer { lock.unlock() }
        return entries.count
    }
}
