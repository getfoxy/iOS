import Foundation

/// SOMETHING NEW's look at the Ecash ID's inbox, with no seed (CashuIDPeek): today's full REQs, as the inbox sends them,
/// at one of the relays the inbox listens on, picked at random, on a circuit of its own. Every wrap it is sent that the
/// inbox never read is something new: a payment to the ID, or one given back to it. Nothing is opened, so nothing is
/// taken: the inbox takes it when Foxy is opened. Main queue.
final class NewPeek {
    /// How a socket is opened (over Tor), or a test's stand-in.
    var connect: (URL, String) -> NostrRelaySocket? = { url, circuit in
        Route.startSocket(url, circuit: circuit).map { URLSessionRelaySocket(task: $0.task, session: $0.session) }
    }
    private var socket: NostrRelaySocket?
    private var open = Set<String>()
    private var found: [String] = []
    private var done: (([String], Bool) -> Void)?
    private var timer: DispatchWorkItem?

    /// Asks `asks` at `relay`, and answers the new wrap ids (not in `read`) and whether every REQ was answered to its
    /// end, within `within` seconds. With nothing to ask, at once.
    func run(_ asks: [CashuIDPeek.Ask], relay: URL, read: Set<String>, within: TimeInterval,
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
        for ask in asks {
            let sub = NostrEvent.hex((0..<8).map { _ in UInt8.random(in: 0...255) })
            open.insert(sub)
            let line = NostrInbox.ask(subscription: sub, pubkeys: ask.keys, since: ask.since, until: nil, limit: 500)
            socket.sendText(line) { [weak self] error in
                if error != nil { DispatchQueue.main.async { self?.finish(false) } }
            }
        }
        listen(socket, known: read)
    }

    private func listen(_ socket: NostrRelaySocket, known: Set<String>) {
        socket.receiveText { [weak self] result in
            DispatchQueue.main.async {
                guard let self, self.socket === socket else { return }
                switch result {
                case .failure: self.finish(false)
                case .success(let line):
                    switch Self.line(line) {
                    case .event(let sub, let id) where self.open.contains(sub):
                        if !known.contains(id), !self.found.contains(id), self.found.count < 64 { self.found.append(id) }
                    case .end(let sub):
                        self.open.remove(sub)
                        if self.open.isEmpty { self.finish(true); return }
                    case .refused:
                        self.finish(false); return
                    default: break
                    }
                    self.listen(socket, known: known)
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

    enum Line: Equatable { case event(String, String), end(String), refused, other }

    /// One relay line: an EVENT's subscription and its wrap's id (kind 1059 only), an EOSE, or a CLOSED or NOTICE.
    static func line(_ text: String) -> Line {
        guard text.utf8.count <= 300_000, let data = text.data(using: .utf8),
              let parts = try? JSONSerialization.jsonObject(with: data) as? [Any], let kind = parts.first as? String else { return .other }
        switch kind {
        case "EVENT":
            guard parts.count >= 3, let sub = parts[1] as? String, let ev = parts[2] as? [String: Any],
                  (ev["kind"] as? Int) == 1059, let id = (ev["id"] as? String)?.lowercased(), id.count == 64 else { return .other }
            return .event(sub, id)
        case "EOSE":
            guard parts.count >= 2, let sub = parts[1] as? String else { return .other }
            return .end(sub)
        case "CLOSED", "NOTICE": return .refused
        default: return .other
        }
    }
}
