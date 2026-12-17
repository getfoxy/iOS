import Foundation

/// SOMETHING NEW's look at the Ecash ID's inbox, with no seed (CashuIDPeek): the inbox's own REQs of the day, resent as the
/// inbox sent them (the same keys in the same order, the same `since` and limit), at one of the relays the inbox listens on,
/// picked at random, on a circuit of its own, at most `NostrInbox.mostOpenAsks` open at once as the inbox holds them (each
/// ended REQ closed for the next). Every wrap it is sent that the inbox never read is something new: a payment to the ID,
/// or one given back to it. Nothing is opened, so nothing is taken: the inbox takes it when Foxy is opened. Main queue.
final class NewPeek {
    /// How a socket is opened (over Tor), or a test's stand-in.
    var connect: (URL, String) -> NostrRelaySocket? = { url, circuit in
        Route.startSocket(url, circuit: circuit).map { URLSessionRelaySocket(task: $0.task, session: $0.session) }
    }
    private var socket: NostrRelaySocket?
    private var open = Set<String>()
    /// (outside audit #2 M11) Each open REQ's keys (hex): a wrap counts only when it is p-tagged to one of them.
    private var keysOf: [String: Set<String>] = [:]
    private var waiting: [CashuIDPeek.Ask] = []
    /// The REQs this look closed itself, and when it last sent a CLOSE: a relay's CLOSED for one of them, or a NOTICE just
    /// after, is the relay answering the CLOSE, not refusing (as NostrInbox reads them).
    private var closedByUs = Set<String>()
    private var closedAt = Date.distantPast
    private var found: [String] = []
    /// (Build 34, wake-collect) The new wraps whole, sealed as they came (SomethingNewRules `heldEvent`), for the inbox to open
    /// first at the next open: never opened here.
    private(set) var held: [(id: String, json: String)] = []
    private var done: (([String], Bool) -> Void)?
    private var timer: DispatchWorkItem?

    /// Asks `asks` at `relay`, and answers the new wrap ids (not in `read`, and whose outer wrap pubkey is not in
    /// `marks`) and whether every REQ was answered to its end, within `within` seconds. With nothing to ask, at once.
    func run(_ asks: [CashuIDPeek.Ask], relay: URL, read: Set<String>, marks: Set<String> = [], within: TimeInterval,
             done: @escaping (_ fresh: [String], _ ended: Bool) -> Void) {
        guard !asks.isEmpty, let socket = connect(relay, "new-peek-" + UUID().uuidString.lowercased()) else {
            done([], asks.isEmpty)
            return
        }
        self.socket = socket
        self.done = done
        let t = DispatchWorkItem { [weak self] in self?.finish(false) }
        timer = t
        DispatchQueue.main.asyncAfter(deadline: .now() + max(1, within), execute: t)
        waiting = asks
        for _ in 0..<min(asks.count, NostrInbox.mostOpenAsks) { sendNext(socket) }
        listen(socket, known: read, marks: marks)
    }

    /// The next REQ waiting, as the inbox sends it (`NostrInbox.ask`, limit 500, no `until` on a first page).
    private func sendNext(_ socket: NostrRelaySocket) {
        guard !waiting.isEmpty else { return }
        let ask = waiting.removeFirst()
        let sub = NostrEvent.hex((0..<8).map { _ in UInt8.random(in: 0...255) })
        open.insert(sub)
        keysOf[sub] = Set(ask.keys.map { NostrEvent.hex($0) })
        let line = NostrInbox.ask(subscription: sub, pubkeys: ask.keys, since: ask.since, until: nil, limit: 500)
        socket.sendText(line) { [weak self] error in
            if error != nil { DispatchQueue.main.async { self?.finish(false) } }
        }
    }

    private func listen(_ socket: NostrRelaySocket, known: Set<String>, marks: Set<String>) {
        socket.receiveText { [weak self] result in
            DispatchQueue.main.async {
                guard let self, self.socket === socket else { return }
                switch result {
                case .failure: self.finish(false)
                case .success(let line):
                    switch Self.line(line) {
                    case .event(let sub, let id, let pub) where self.open.contains(sub):
                        /* (outside audit #2 M11) only a wrap to one of the REQ's keys whose id and signature are its own: a
                         * relay's junk never says "You have something new", nor fills what is kept for the open.
                         * A wrap whose outer pubkey is in `marks` is a later copy of a payment already dealt with: quiet. */
                        if !known.contains(id), !marks.contains(pub), !self.found.contains(id), self.found.count < 64,
                           Self.wrapAsked(line, id: id, keys: self.keysOf[sub] ?? []) {
                            self.found.append(id)
                            if let e = SomethingNewRules.heldEvent(line: line), e.id == id, self.held.count < SomethingNewRules.heldMost {
                                self.held.append(e)
                            }
                        }
                    case .end(let sub) where self.open.contains(sub):
                        self.open.remove(sub)
                        self.keysOf[sub] = nil
                        if !self.waiting.isEmpty {
                            // closed for the next, as the inbox does while REQs wait
                            self.closedByUs.insert(sub)
                            self.closedAt = Date()
                            socket.sendText("[\"CLOSE\",\"\(sub)\"]") { _ in }
                            self.sendNext(socket)
                        }
                        if self.open.isEmpty && self.waiting.isEmpty { self.finish(true); return }
                    case .closed(let sub) where self.closedByUs.contains(sub):
                        break
                    case .notice where Date().timeIntervalSince(self.closedAt) < 3:
                        break
                    case .closed, .notice:
                        self.finish(false); return
                    default: break
                    }
                    self.listen(socket, known: known, marks: marks)
                }
            }
        }
    }

    private func finish(_ ended: Bool) {
        guard let done else { return }
        self.done = nil
        timer?.cancel()
        if let socket {
            for sub in open { socket.sendText("[\"CLOSE\",\"\(sub)\"]") { _ in } }
            socket.end()
        }
        socket = nil
        done(found, ended)
    }

    /// (outside audit #2 M11) Whether the EVENT line `text` holds a wrap with id `id` for one of `keys` (NostrEvent `wrapFor`).
    static func wrapAsked(_ text: String, id: String, keys: Set<String>) -> Bool {
        guard let data = text.data(using: .utf8), let parts = try? JSONSerialization.jsonObject(with: data) as? [Any],
              parts.count >= 3, let ev = parts[2] as? [String: Any],
              let wrap = NostrEvent.wrapFor(object: ev, keys: keys) else { return false }
        return wrap.id.lowercased() == id
    }

    enum Line: Equatable { case event(String, String, String), end(String), closed(String), notice, other }

    /// One relay line: an EVENT's subscription, wrap id and outer pubkey (kind 1059 only), an EOSE, a CLOSED (its subscription) or a NOTICE.
    static func line(_ text: String) -> Line {
        guard text.utf8.count <= 300_000, let data = text.data(using: .utf8),
              let parts = try? JSONSerialization.jsonObject(with: data) as? [Any], let kind = parts.first as? String else { return .other }
        switch kind {
        case "EVENT":
            guard parts.count >= 3, let sub = parts[1] as? String, let ev = parts[2] as? [String: Any],
                  (ev["kind"] as? Int) == 1059, let id = (ev["id"] as? String)?.lowercased(), id.count == 64,
                  let pub = (ev["pubkey"] as? String)?.lowercased(), pub.count == 64 else { return .other }
            return .event(sub, id, pub)
        case "EOSE":
            guard parts.count >= 2, let sub = parts[1] as? String else { return .other }
            return .end(sub)
        case "CLOSED": return .closed(parts.count >= 2 ? (parts[1] as? String ?? "") : "")
        case "NOTICE": return .notice
        default: return .other
        }
    }
}
