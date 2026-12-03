import Foundation

/// A Cashu Card 3.3's daily mailbox: the notes payers post about money sent to the card's printed code (card33-qr SPEC.md 4, 6.2).
///
/// `qrBoxAsk {box, since, untils, limit, most}` asks ONE box (a 32-byte x, the day's `box_day`, worked out by the page from the card's
/// printed key V) on ONE Tor circuit of its own (a fresh SOCKS user name), at every relay of `QrBox.relays` in turn on that circuit,
/// and closes it: no request ever names two boxes, so no relay learns from a request that two days belong to one card. Each relay is
/// sent `["REQ", sub, {"kinds":[1059], "#p":[box], "since", "until"?, "limit"}]` with that relay's `until` (its cursor, from the
/// page), and read to its EOSE, a CLOSED, `QrBox.patience` or `most` bytes, whichever comes first. The events come back raw:
/// nothing is opened here (the page opens a note's outer wrap with the box's secret, which never comes here, and checks its work
/// itself). Answers {"relays":[{"ok", "events", "full"}]} in the order of `QrBox.relays`: `full` where the relay sent `limit`
/// events (it may have more before them).
///
/// Nothing is kept; the circuit and every socket are let go when the answer goes. One ask at a time is not enforced: the page
/// waits between its asks itself (jitter), and a till's ask of 17 boxes runs them side by side, each on its own circuit.
enum QrBox {
    /// The relays the payer's page posts to, in this order (the keeper's list of 2026-12-03: each posted to and read back over Tor).
    /// relay.damus.io is not among them (SPEC.md 4.1), nor nos.lol (Tor's exits cannot reach its host), nor relay.nostr.wirednet.jp
    /// (it refuses an event with a nonce tag, which every note's work is).
    static let relays = ["wss://relay.minibits.cash", "wss://nostr.bitcoiner.social", "wss://relay.primal.net", "wss://purplerelay.com"]
    static let patience: TimeInterval = 20
    static let limitMost = 500
    static let mostBytes = 2 * 1024 * 1024
    static let window = 32 * 86_400

    struct Ask: Equatable {
        let box: String
        let since: Int
        let untils: [Int?]
        let limit: Int
        let most: Int
    }

    private static func number(_ value: Any?) -> Int? {
        guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite,
              n.doubleValue == n.doubleValue.rounded() else { return nil }
        return n.intValue
    }

    /// The page's ask, or nil: a box that is not 32 lowercase hex bytes, a `since` outside the last 32 days (and a day's margin
    /// ahead), an `until` not after `since` or more than a day ahead, a limit outside 1 to 500, or `most` outside 1 byte to 2 MiB.
    static func check(_ body: [String: Any], now: Int) -> Ask? {
        guard let box = body["box"] as? String, box.utf8.count == 64,
              box.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else { return nil }
        guard let since = number(body["since"]), since >= now - window - 86_400, since <= now + 86_400 else { return nil }
        guard let limit = number(body["limit"]), limit >= 1, limit <= limitMost else { return nil }
        guard let most = number(body["most"]), most >= 1, most <= mostBytes else { return nil }
        var untils: [Int?] = []
        if let list = body["untils"] as? [Any] {
            guard list.count <= relays.count else { return nil }
            for item in list {
                if item is NSNull { untils.append(nil); continue }
                guard let u = number(item), u > since, u <= now + 86_400 else { return nil }
                untils.append(u)
            }
        }
        while untils.count < relays.count { untils.append(nil) }
        return Ask(box: box, since: since, untils: untils, limit: limit, most: most)
    }

    /// The REQ for one box at one relay.
    static func req(subscription: String, ask: Ask, until: Int?) -> String {
        let upTo = until.map { ",\"until\":\($0)" } ?? ""
        return "[\"REQ\",\"\(subscription)\",{\"kinds\":[1059],\"#p\":[\"\(ask.box)\"],\"since\":\(ask.since)\(upTo),\"limit\":\(ask.limit)}]"
    }

    /// One relay's message read: an EVENT of `subscription` (its event, as JSON text), its EOSE or CLOSED (the end), or nothing of it.
    enum Heard: Equatable { case event(String), end, other }
    static func heard(_ text: String, subscription: String) -> Heard {
        guard let data = text.data(using: .utf8), let list = try? JSONSerialization.jsonObject(with: data) as? [Any],
              let kind = list.first as? String, list.count >= 2, (list[1] as? String) == subscription else { return .other }
        switch kind {
        case "EVENT":
            guard list.count >= 3, let ev = list[2] as? [String: Any], (ev["kind"] as? NSNumber)?.intValue == 1059,
                  let out = try? JSONSerialization.data(withJSONObject: ev), let json = String(data: out, encoding: .utf8) else { return .other }
            return .event(json)
        case "EOSE", "CLOSED": return .end
        default: return .other
        }
    }

    /// The answer the page reads.
    static func answer(_ results: [(ok: Bool, events: [String], full: Bool)]) -> String {
        let parts = results.map { r in "{\"ok\":\(r.ok),\"full\":\(r.full),\"events\":[" + r.events.joined(separator: ",") + "]}" }
        return "{\"relays\":[" + parts.joined(separator: ",") + "]}"
    }
}

extension FoxyBridge {
    func handleQrBoxAsk(id: String, body: [String: Any]) {
        guard let ask = QrBox.check(body, now: Int(Date().timeIntervalSince1970)) else {
            resolve(id: id, text: nil, error: "That is not a card's mailbox.")
            return
        }
        // one circuit for this box at every relay, and for nothing else
        let circuit = MintCircuit.label(nil)
        var results: [(ok: Bool, events: [String], full: Bool)] = []
        var bytes = 0
        func next(_ index: Int) {
            guard index < QrBox.relays.count, let url = URL(string: QrBox.relays[index]) else {
                resolve(id: id, text: QrBox.answer(results), error: nil)
                return
            }
            guard let opened = Route.startSocket(url, circuit: circuit) else {
                results.append((false, [], false))
                next(index + 1)
                return
            }
            let socket = URLSessionRelaySocket(task: opened.task, session: opened.session)
            let sub = MintCircuit.label(nil)
            var events: [String] = []
            var finished = false
            let finish: (Bool) -> Void = { ok in
                DispatchQueue.main.async {
                    guard !finished else { return }
                    finished = true
                    socket.end()
                    results.append((ok, events, events.count >= ask.limit))
                    next(index + 1)
                }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + QrBox.patience) { finish(false) }
            func listen() {
                socket.receiveText { result in
                    DispatchQueue.main.async {
                        guard !finished else { return }
                        switch result {
                        case .failure: finish(false)
                        case .success(let text):
                            switch QrBox.heard(text, subscription: sub) {
                            case .event(let json):
                                if bytes + json.utf8.count > ask.most { finish(true); return }
                                bytes += json.utf8.count
                                events.append(json)
                                if events.count >= ask.limit { finish(true); return }
                                listen()
                            case .end: finish(true)
                            case .other: listen()
                            }
                        }
                    }
                }
            }
            socket.sendText(QrBox.req(subscription: sub, ask: ask, until: ask.untils[index])) { error in
                if error != nil { finish(false) } else { listen() }
            }
        }
        DispatchQueue.main.async { next(0) }
    }

    /// cardViewKey {op, key, V?, v?}: a card's viewing key kept, read or wiped in the keychain (CardViewKeys).
    func handleCardViewKey(id: String, body: [String: Any]) {
        CardViewKeys.queue.async { [weak self] in
            let reply = CardViewKeys.reply(body)
            self?.resolve(id: id, text: reply.text, error: reply.error)
        }
    }
}
