import Foundation

/// Handing a Cashu payment to a wallet that asked for it over Nostr (NUT-18).
///
/// The payment is wrapped for the receiver (NostrEvent) and published to the
/// relays their request names, each over Tor on its own circuit. What a relay
/// sees is an encrypted message addressed to the receiver's key, signed by a
/// key made for this payment and thrown away after. It never learns who sent
/// it, what it holds, or where this phone is.
///
/// What Foxy sends is always wrapped this way. What it listens for is a
/// request's own key, a till's cashier code's, the Ecash ID's delivery key
/// once MY ECASH ID has been shown (ECASH-ID.md), and its recovery key after a
/// restore; it has no other Nostr identity and reads nothing else.
enum NostrDelivery {

    /// Relays Foxy will fall back to when a request names none. The ones
    /// cashu.me and Minibits publish to and listen on by default, so a payment
    /// still reaches them: cashu.me's relay.damus.io and relay.primal.net,
    /// and Minibits' relay.primal.net, relay.damus.io and relay.minibits.cash.
    ///
    /// Not nos.lol, though cashu.me names it. Through Tor its host could not be
    /// reached at all (Tor's exits could not connect to it, every circuit
    /// tried), so an inbox listening there heard nothing and a payment sent
    /// there waited out the whole patience. A wallet that names nos.lol still
    /// reaches Foxy on the other relays it names beside it.
    static let fallbackRelays = ["wss://relay.damus.io", "wss://relay.primal.net",
                                 "wss://relay.minibits.cash"]
    /// At most this many relays for one payment, and this long on each.
    static let mostRelays = 5
    static let patience: TimeInterval = 25
    /// How many relays must take a payment before it is answered as sent: two, as an Ecash ID's listen reads two relays
    /// (FoxyBridge+CashuID.swift `relaysWanted`), or every relay where fewer were asked (REL-CONN-28).
    static let quorum = 2
    /// With fewer than `quorum` taken, how long after the first relay took it the rest are waited for.
    static let graceAfterFirst: TimeInterval = 3

    /// Where a payment's publishing stands: taken, refused by every relay, or not settled yet (nil).
    enum Verdict: Equatable { case taken, refused }

    /// `accepted` relays have taken it and `answered` of `total` have answered (taken, refused or out of time);
    /// `graceOver`: `graceAfterFirst` has passed since the first took it.
    ///
    /// Answered at the first relay that took it, it was: a sender who put Foxy away a second after "sent" took Tor off
    /// the network under the other relays' publishes, and a payment on one relay of three was missed by a receiver whose
    /// listen reads two (neon audit REL-CONN-28). Waiting for every relay held each send to the slowest's patience: one
    /// dead relay made it 25 s (Android). So: `quorum` relays, or one and then every answer or `graceAfterFirst`.
    static func verdict(accepted: Int, answered: Int, total: Int, graceOver: Bool) -> Verdict? {
        if accepted >= min(quorum, max(1, total)) { return .taken }
        if accepted >= 1, answered >= total || graceOver { return .taken }
        if answered >= total { return .refused }
        return nil
    }

    /// How one relay is published to: `publish`, or a test's stand-in.
    static var publishOne: (_ message: String, _ id: String, _ relay: URL, _ done: @escaping (String?) -> Void) -> Void = { m, i, r, d in
        publish(m, id: i, to: r, done: d)
    }

    struct Result {
        var accepted: [String] = []
        var refused: [String: String] = [:]
    }

    /// Wrap `payload` for the `nprofile` in a payment request and publish it.
    /// `done` on the main queue once `quorum` relays take it, or one has and the rest have answered or
    /// `graceAfterFirst` has passed (`verdict`), or once every relay has refused or timed out.
    static func send(payload: String, to nprofile: String,
                     done: @escaping (Swift.Result<Result, Error>) -> Void) {
        guard let (pubkey, listed) = Bech32.nprofile(nprofile) else {
            done(.failure(NostrCrypto.Failure.badPeer))
            return
        }
        send(payload: payload, receiver: pubkey, relays: listed, done: done)
    }

    /// The same, to a key and a list of relays (Foxy's own three when it is empty).
    static func send(payload: String, receiver pubkey: [UInt8], relays listed: [String],
                     done: @escaping (Swift.Result<Result, Error>) -> Void) {
        let urls = relays(listed)
        guard pubkey.count == 32, !urls.isEmpty else {
            done(.failure(NostrCrypto.Failure.badPeer))
            return
        }
        let wrap: NostrEvent.Event
        do {
            wrap = try NostrEvent.giftWrapped(payload: payload, receiver: pubkey)
        } catch {
            done(.failure(error))
            return
        }
        let json = NostrEvent.json(wrap)
        let message = "[\"EVENT\",\(json)]"

        var result = Result()
        var left = urls.count
        var answered = false
        var grace: DispatchWorkItem?
        /* Every relay's publish is counted as out (`Route.hold`) until it answers or runs out of patience, after the
         * payment is answered too: Foxy put away waits a few seconds for it (FoxyWebView, `Route.leaving`), as for any
         * request out, rather than cutting the relays still being asked (REL-CONN-28). */
        let release = Route.hold()
        let settle: (Bool) -> Void = { graceOver in
            // on the main queue; taken or refused, the result says which (`accepted` empty: refused)
            guard !answered, verdict(accepted: result.accepted.count, answered: urls.count - left,
                                     total: urls.count, graceOver: graceOver) != nil else { return }
            answered = true
            grace?.cancel()
            grace = nil
            done(.success(result))
        }
        let finish: (String, String?) -> Void = { relay, refusal in
            // on the main queue
            if let refusal { result.refused[relay] = refusal } else { result.accepted.append(relay) }
            left -= 1
            if left == 0 {
                release()
                #if DEBUG
                print("[foxy] nostr: in all, \(result.accepted.count) relay(s) took the payment, \(result.refused.count) did not")
                #endif
            }
            if refusal == nil, result.accepted.count == 1, !answered, left > 0 {
                let work = DispatchWorkItem { settle(true) }
                grace = work
                DispatchQueue.main.asyncAfter(deadline: .now() + graceAfterFirst, execute: work)
            }
            settle(false)
        }
        #if DEBUG
        print("[foxy] nostr: wrap \(wrap.id) to \(urls.count) relay(s)")
        #endif
        for relay in urls {
            publishOne(message, wrap.id, relay) { refusal in finish(relay.absoluteString, refusal) }
        }
    }

    /// The relays to try: the request's own first, then Foxy's fallbacks when it
    /// named none. Only wss, and at most `mostRelays`.
    static func relays(_ listed: [String]) -> [URL] {
        let names = listed.isEmpty ? fallbackRelays : listed
        var out = [URL]()
        for name in names {
            guard out.count < mostRelays, let url = URL(string: name.trimmingCharacters(in: .whitespaces)),
                  url.scheme == "wss", url.host != nil,
                  !out.contains(where: { $0.absoluteString == url.absoluteString }) else { continue }
            out.append(url)
        }
        return out
    }

    /// One relay: send the event, wait for its OK. `done` with nil when the
    /// relay took it, or why it did not.
    static func publish(_ message: String, id: String, to relay: URL,
                                done: @escaping (String?) -> Void) {
        guard let socket = Route.startSocket(relay, circuit: MintCircuit.label(nil)) else {
            DispatchQueue.main.async { done(Route.refusal) }
            return
        }
        let answered = Locked(false)
        let clock = Locked<DispatchWorkItem?>(nil)
        func finish(_ refusal: String?) {
            /* One step, not two. The timeout below runs on a global queue and
             * the socket's completions run on URLSession's — a read then a
             * write let both through, and this relay finished twice. `left`
             * in send() then skipped 0, so the page's promise was never
             * answered; or it reached 0 early and was answered twice. */
            if answered.exchange({ _ in true }) { return }
            // (the clock goes with the answer: it held this socket's closures for the whole patience, REL-CONN-28)
            clock.exchange { _ in nil }?.cancel()
            socket.task.cancel(with: .goingAway, reason: nil)
            socket.session.invalidateAndCancel()
            DispatchQueue.main.async { done(refusal) }
        }
        let work = DispatchWorkItem { finish("no answer in time") }
        clock.exchange { _ in work }
        DispatchQueue.global().asyncAfter(deadline: .now() + patience, execute: work)

        func listen() {
            socket.task.receive { result in
                switch result {
                case .failure(let error):
                    finish(NostrInbox.whyNot(error))
                case .success(let answer):
                    let text: String
                    switch answer {
                    case .string(let s): text = s
                    case .data(let d): text = String(decoding: d, as: UTF8.self)
                    @unknown default: text = ""
                    }
                    switch reading(text, id: id) {
                    case .some(let refusal): finish(refusal.isEmpty ? nil : refusal)
                    case .none: listen()               // something else the relay said
                    }
                }
            }
        }
        socket.task.send(.string(message)) { error in
            // a relay Tor could not reach fails here, as soon as Tor gives up on it (NostrInbox.whyNot)
            if let error { finish(NostrInbox.whyNot(error)); return }
            listen()
        }
    }

    /// A relay's answer about this event: nil when it is about something else,
    /// "" when the event was taken, and the reason when it was not.
    ///
    /// NIP-01: `["OK", <id>, <true|false>, <message>]`. A "duplicate:" refusal
    /// means the relay already has it, which is as good as taking it.
    ///
    /// A NOTICE whose words say no (rate limits, a block, a proof of work asked, too large, an error) is that relay's
    /// refusal too: relays send one in place of an OK, and the payment waited out the whole patience on it (REL-CONN-28).
    static func reading(_ text: String, id: String) -> String? {
        guard let data = text.data(using: .utf8),
              let parts = (try? JSONSerialization.jsonObject(with: data)) as? [Any] else { return nil }
        if parts.count >= 2, (parts[0] as? String) == "NOTICE", let said = parts[1] as? String, noticeRefuses(said) {
            return "the relay said: " + String(said.prefix(120))
        }
        guard parts.count >= 3, (parts[0] as? String) == "OK", (parts[1] as? String) == id else { return nil }
        let took = (parts[2] as? Bool) ?? ((parts[2] as? NSNumber)?.boolValue ?? false)
        let said = parts.count > 3 ? (parts[3] as? String ?? "") : ""
        if took || said.hasPrefix("duplicate:") { return "" }
        return said.isEmpty ? "the relay refused it" : String(said.prefix(120))
    }

    /// Whether a NOTICE's words are a refusal: the prefixes NIP-01 gives a refusal its reason by, and the words relays
    /// use beside them. Anything else a relay says in a NOTICE (a welcome, a note) is not.
    static func noticeRefuses(_ said: String) -> Bool {
        let text = said.lowercased()
        return ["rate-limit", "rate limit", "ratelimit", "blocked", "error", "invalid", "pow:", "proof of work",
                "restricted", "too large", "too big", "auth-required"].contains { text.contains($0) }
    }
}
