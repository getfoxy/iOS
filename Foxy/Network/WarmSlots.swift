import Foundation

/// The page's warm circuits' kept connections, one per slot (Route.spareSlot, Route.twinSlot; Build 31).
///
/// The spare's connection to the mint used to be kept in one place; the twin beside it (a card payment's swap raced on both) needs its own,
/// so that opening one never lets the other go. Each slot holds one: a newer one for the same slot replaces only that slot's (`put`), and
/// the first request on a kept one's circuit to its host takes it (`take`), from whichever slot. A kept one that is stale (Tor's listener
/// moved, or older than its allowance) is let go at the next `take`. No Tor and no URLSession here, so FoxyTests can hold the rules with
/// stand-in sessions, as JobPool's are. Thread-safe.
final class WarmSlots<Session: AnyObject> {
    private struct Entry {
        let circuit: String
        let host: String
        let port: UInt16
        let session: Session
        let at: TimeInterval
    }
    private var entries: [String: Entry] = [:]
    private let lock = NSLock()

    /// Keep `session` in `slot`; answers the one it replaced there, to be let go.
    func put(slot: String, circuit: String, host: String, port: UInt16, session: Session, at: TimeInterval) -> Session? {
        lock.lock(); defer { lock.unlock() }
        let before = entries[slot]?.session
        entries[slot] = Entry(circuit: circuit, host: host.lowercased(), port: port, session: session, at: at)
        return before
    }

    /// `session`'s own request failed: out of `slot` if it is still the one there. Answers whether it was.
    func dropIfSame(slot: String, session: Session) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard let e = entries[slot], e.session === session else { return false }
        entries[slot] = nil
        return true
    }

    /// The kept session for the first request on `circuit` to `host`, from any slot, now out of it; and the stale ones, out too.
    func take(circuit: String, host: String?, port: UInt16, now: TimeInterval,
              usable: (_ age: TimeInterval, _ sameListener: Bool) -> Bool) -> (session: Session?, stale: [Session]) {
        lock.lock(); defer { lock.unlock() }
        var taken: Session?
        var stale: [Session] = []
        let want = (host ?? "").lowercased()
        for (slot, e) in entries {
            if !usable(now - e.at, e.port == port) {
                stale.append(e.session)
                entries[slot] = nil
                continue
            }
            if taken == nil, e.circuit == circuit, e.host == want {
                taken = e.session
                entries[slot] = nil
            }
        }
        return (taken, stale)
    }

    /// Every kept one, out.
    func drain() -> [Session] {
        lock.lock(); defer { lock.unlock() }
        let all = entries.values.map { $0.session }
        entries = [:]
        return all
    }

    /// How many are kept (for the tests).
    var count: Int { lock.lock(); defer { lock.unlock() }; return entries.count }
}
