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
    /// (FoxyBridge+CashuID.swift `relaysWanted`), or every relay where fewer were asked (REL-CONN-28). For a payment to an
    /// Ecash ID (`send`'s `toEcashID`), only relays its day inbox listens on count (`NostrInbox.listened`): one taken by
    /// relay.damus.io and one other left a single copy Foxy reads (review of b30/return-speed, M1). Every other payment
    /// (cashu.me, Minibits, a till, ANY WALLET, a request's inbox: wallets that do read relay.damus.io) counts every relay,
    /// as before Build 30 (review 2 of b30/return-speed, M1).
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
    /// `counted` of `countable` (a payment to an Ecash ID only): the relays among those that its day inbox listens on. They
    /// alone settle it: the quorum, the one before the grace, and taken at all. Taken by none of them, it is refused though
    /// another relay took it (relay.damus.io alone: the receiver never reads it), and the payer keeps the money and tries
    /// again (review 2 of b30/return-speed, M2). nil, or none of the relays asked listened on: every relay counts, as before.
    static func verdict(accepted: Int, answered: Int, total: Int, graceOver: Bool,
                        counted: Int? = nil, countable: Int? = nil) -> Verdict? {
        if let countable, countable > 0 {
            let counted = counted ?? 0
            if counted >= min(quorum, countable) { return .taken }
            if counted >= 1, answered >= total || graceOver { return .taken }
            if answered >= total { return .refused }
            return nil
        }
        if accepted >= min(quorum, max(1, total)) { return .taken }
        if accepted >= 1, answered >= total || graceOver { return .taken }
        if answered >= total { return .refused }
        return nil
    }

    /// How one relay is published to: `publish`, or a test's stand-in.
    static var publishOne: (_ message: String, _ id: String, _ relay: URL, _ done: @escaping (String?) -> Void) -> Void = { m, i, r, d in
        publish(m, id: i, to: r, done: d)
    }

    /// At most this many of a payment's relays may be ones Foxy does not ship (`fallbackRelays`), an onion among them. A
    /// request is another wallet's, and each relay it names is sent to with nothing asked (keeper, 2026-11-26), so a request
    /// cannot make one payment open more than this many sockets to hosts of its choosing. They are counted by host: one host
    /// in three spellings takes one place, once.
    static let mostStrangers = 3
    /// The longest relay address a request may name, in UTF-8 bytes.
    static let longestRelay = 256

    /// How a socket to one relay is opened, on the circuit named: over Tor (`Route.startSocket`, nil while Tor is not
    /// running, so never the open connection), or a test's stand-in.
    static var connect: (URL, String) -> NostrRelaySocket? = { url, circuit in
        guard let socket = Route.startSocket(url, circuit: circuit) else { return nil }
        /* No keepalive ping on a publish: its first would come past `patience`, after the socket has ended, so none is
         * ever sent (neither parent of the build 3 join pinged a publish; review of the join, finding 1). */
        return URLSessionRelaySocket(task: socket.task, session: socket.session, pingEvery: 60...60)
    }

    struct Result {
        var accepted: [String] = []
        var refused: [String: String] = [:]
        /// How it was answered (`verdict`): `.refused` with no relay in `accepted`, or, for a payment to an Ecash ID, with
        /// none of its listened relays among them (M2).
        var verdict: Verdict = .refused
    }

    /// Wrap `payload` for the `nprofile` in a payment request and publish it.
    /// `done` on the main queue once `quorum` relays take it, or one has and the rest have answered or
    /// `graceAfterFirst` has passed (`verdict`), or once every relay has refused or timed out.
    static func send(payload: String, to nprofile: String, toEcashID: Bool = false,
                     done: @escaping (Swift.Result<Result, Error>) -> Void) {
        guard let (pubkey, listed) = Bech32.nprofile(nprofile) else {
            done(.failure(NostrCrypto.Failure.badPeer))
            return
        }
        send(payload: payload, receiver: pubkey, relays: listed, toEcashID: toEcashID, done: done)
    }

    /// The same, to a key and a list of relays (Foxy's own three when it is empty). `toEcashID`: a payment to one of an
    /// Ecash ID's day keys (the page says so, FoxyBridge+Delivery.swift `handleNostrSend`), which only the relays its day
    /// inbox listens on settle (`verdict`); false for every other, which keeps the old verdict and timing.
    static func send(payload: String, receiver pubkey: [UInt8], relays listed: [String], toEcashID: Bool = false,
                     wrapKey: [UInt8]? = nil,
                     done: @escaping (Swift.Result<Result, Error>) -> Void) {
        let urls = relays(listed)
        guard pubkey.count == 32, !urls.isEmpty else {
            done(.failure(NostrCrypto.Failure.badPeer))
            return
        }
        let wrap: NostrEvent.Event
        do {
            wrap = try NostrEvent.giftWrapped(payload: payload, receiver: pubkey, wrapKey: wrapKey)
        } catch {
            done(.failure(error))
            return
        }
        let json = NostrEvent.json(wrap)
        let message = "[\"EVENT\",\(json)]"

        var result = Result()
        var left = urls.count
        // to an Ecash ID: the relays its day inbox listens on, which alone settle it (`verdict`); all where none is.
        // To anyone else: nil, every relay counts, as before Build 30 (review 2, M1).
        let countable: Int? = toEcashID ? urls.filter(NostrInbox.listened).count : nil
        let counts: (String) -> Bool = { relay in
            (countable ?? 0) == 0 || (URL(string: relay).map(NostrInbox.listened) ?? true)
        }
        var counted = 0
        var answered = false
        var grace: DispatchWorkItem?
        /* Every relay's publish is counted as out (`Route.hold`) until it answers or runs out of patience, after the
         * payment is answered too: Foxy put away waits a few seconds for it (FoxyWebView, `Route.leaving`), as for any
         * request out, rather than cutting the relays still being asked (REL-CONN-28). */
        let release = Route.hold()
        let settle: (Bool) -> Void = { graceOver in
            // on the main queue; taken or refused, the result says which (`accepted` empty: refused)
            guard !answered, let said = verdict(accepted: result.accepted.count, answered: urls.count - left, total: urls.count,
                                                graceOver: graceOver, counted: counted, countable: countable) else { return }
            answered = true
            grace?.cancel()
            grace = nil
            var answer = result
            answer.verdict = said
            done(.success(answer))
        }
        let finish: (String, String?) -> Void = { relay, refusal in
            // on the main queue
            if let refusal { result.refused[relay] = refusal } else { result.accepted.append(relay); if counts(relay) { counted += 1 } }
            left -= 1
            if left == 0 {
                release()
                #if DEBUG
                print("[foxy] nostr: in all, \(result.accepted.count) relay(s) took the payment, \(result.refused.count) did not")
                #endif
            }
            // the grace from the first counted relay that took it: one not counted alone holds it to every answer
            if refusal == nil, counts(relay), counted == 1, !answered, left > 0 {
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
    /// named none. Only wss, a public name or a v3 onion (`relayProblem`), written in
    /// printable ASCII and no longer than `longestRelay`, at most `mostRelays`, and of
    /// those at most `mostStrangers` hosts that Foxy does not ship, one address each.
    static func relays(_ listed: [String]) -> [URL] {
        let names = listed.isEmpty ? fallbackRelays : listed
        let shipped = Set(fallbackRelays.compactMap { URL(string: $0)?.host?.lowercased() })
        var out = [URL]()
        var strangers = Set<String>()
        for name in names {
            let text = name.trimmingCharacters(in: CharacterSet(charactersIn: " \t"))
            /* Printable ASCII only, before Foundation reads it (as Android): URL(string:) turns an internationalised name
             * into its punycode and would take it, where Android refuses it (review of relay-open, LOW-5). The punycode
             * itself, written as such, is taken on both. */
            guard out.count < mostRelays, text.utf8.count <= longestRelay,
                  text.unicodeScalars.allSatisfy({ (0x21...0x7e).contains($0.value) }), let url = URL(string: text),
                  url.scheme == "wss", url.host != nil, relayProblem(url) == nil,
                  !out.contains(where: { $0.absoluteString == url.absoluteString }) else { continue }
            let host = relayName(url)
            if !shipped.contains(host) {
                // by host, not by the text (LOW-3): `evil.example`, `evil.example/` and `EVIL.example` are one place, and one socket
                guard !strangers.contains(host), strangers.count < mostStrangers else { continue }
                strangers.insert(host)
            }
            out.append(url)
        }
        return out
    }

    /// A relay's host as it is matched: lower case, without brackets or a trailing dot.
    static func relayName(_ url: URL) -> String {
        (url.host ?? "").lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]."))
    }

    /// Why a relay a request names is not one Foxy will open a socket to, or nil. A request is another wallet's and is
    /// sent to with nothing asked, so it must not steer the phone into its own network: the names Route refuses for a mint
    /// (`Route.hostProblem`: an IP literal in any form, localhost, a one-label or local-network name), an address with a
    /// user or password in it, and an .onion that is not a v3 address (`isOnionV3`). Letters, digits, dots and hyphens
    /// only, and the host as written must be the host Foundation read (`writtenAuthority`), as Android reads it from the
    /// text: no bracket, percent sign or empty label, and a port, if any, of digits from 1 to 65535 (review of relay-open,
    /// round 2, LOW-2: both platforms answer alike). An onion relay is taken as it was before 2026-11-26 (keeper, "Yes
    /// allow them"): wss, as every relay, and only over Tor, which is the one way to it: Route.startSocket refuses an
    /// .onion while Tor is not running, and checks the host again as it opens the socket, over Tor.
    static func relayProblem(_ url: URL) -> String? {
        let refuse = "That is not a relay Foxy will use."
        guard url.user == nil, url.password == nil, let authority = writtenAuthority(url.absoluteString),
              !authority.host.contains(where: { $0 == "[" || $0 == "]" || $0 == "%" }) else { return refuse }
        let host = relayName(url)
        guard !host.isEmpty, host != "localhost", host.contains("."), host.count <= 253, !host.contains(".."),
              host.allSatisfy({ ("a"..."z").contains($0) || ("0"..."9").contains($0) || $0 == "." || $0 == "-" }) else {
            return refuse
        }
        if let port = authority.port, !port.isEmpty {
            guard port.allSatisfy({ ("0"..."9").contains($0) }), let number = Int(port), (1...65535).contains(number) else {
                return refuse
            }
        }
        let written = authority.host.lowercased()
        if host.hasSuffix(".onion") {
            /* An onion exactly as written: no trailing dot either (round 2, LOW-1). Tor reads `….onion.` as an ordinary
             * name, so an exit would look the requester's onion up in DNS, and the payment would not arrive. */
            return isOnionV3(written) && written == host ? nil : refuse
        }
        // any other name as written, one trailing dot (the root) aside
        guard (written.hasSuffix(".") ? String(written.dropLast()) : written) == host else { return refuse }
        // an IPv4 literal in any form the resolver takes (127.1, 0x7f.1, 10.0.0.1)
        var literal = in_addr()
        if inet_aton(host, &literal) != 0 { return refuse }
        for suffix in [".local", ".localhost", ".localdomain", ".internal", ".lan", ".home", ".home.arpa", ".corp"]
            where host.hasSuffix(suffix) {
            return refuse
        }
        return nil
    }

    /// The host and port of a wss address as written: the text between `wss://` and the first `/`, `?` or `#`, split at its
    /// last `:` (no bracketed address is a relay, so there is no other colon to mind). nil when the text is not a wss
    /// address or its authority holds a user (`@`) or a `\` (NostrDelivery.kt `relayProblem` reads the same).
    static func writtenAuthority(_ text: String) -> (host: String, port: String?)? {
        guard text.hasPrefix("wss://") else { return nil }
        let authority = text.dropFirst("wss://".count).prefix { $0 != "/" && $0 != "?" && $0 != "#" }
        guard !authority.contains("@"), !authority.contains("\\") else { return nil }
        guard let colon = authority.lastIndex(of: ":") else { return (String(authority), nil) }
        return (String(authority[..<colon]), String(authority[authority.index(after: colon)...]))
    }

    /// Whether `host` (lower case, no trailing dot) is a v3 onion address: 56 base32 characters (a to z, 2 to 7), then
    /// `.onion`, with nothing before them but a subdomain, whose labels are none of them empty, as Route took one before
    /// 2026-11-26 (Tor reaches the address and ignores the subdomain). Tor checks the address's own checksum and version.
    static func isOnionV3(_ host: String) -> Bool {
        let labels = host.split(separator: ".", omittingEmptySubsequences: false)
        guard labels.count >= 2, labels[labels.count - 1] == "onion" else { return false }
        let address = labels[labels.count - 2]
        guard address.count == 56, address.allSatisfy({ ("a"..."z").contains($0) || ("2"..."7").contains($0) }) else {
            return false
        }
        return labels.dropLast(2).allSatisfy { !$0.isEmpty && $0.count <= 63 }
    }

    /// One relay: send the event, wait for its OK. `done` with nil when the
    /// relay took it, or why it did not.
    static func publish(_ message: String, id: String, to relay: URL,
                                done: @escaping (String?) -> Void) {
        // a circuit of its own for each relay, made fresh: no two relays, and no two payments, share one
        guard let socket = connect(relay, MintCircuit.label(nil)) else {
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
            socket.end()
            DispatchQueue.main.async { done(refusal) }
        }
        let work = DispatchWorkItem { finish("no answer in time") }
        clock.exchange { _ in work }
        DispatchQueue.global().asyncAfter(deadline: .now() + patience, execute: work)

        func listen() {
            socket.receiveText { result in
                switch result {
                case .failure(let error):
                    finish(NostrInbox.whyNot(error))
                case .success(let text):
                    switch reading(text, id: id) {
                    case .some(let refusal): finish(refusal.isEmpty ? nil : refusal)
                    case .none: listen()               // something else the relay said
                    }
                }
            }
        }
        socket.sendText(message) { error in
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
