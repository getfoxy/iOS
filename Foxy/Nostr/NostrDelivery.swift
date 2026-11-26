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
        return URLSessionRelaySocket(task: socket.task, session: socket.session)
    }

    struct Result {
        var accepted: [String] = []
        var refused: [String: String] = [:]
    }

    /// Wrap `payload` for the `nprofile` in a payment request and publish it.
    /// `done` on the main queue at the first relay that takes it, or once every
    /// relay has refused or timed out.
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
        let finish: (String, String?) -> Void = { relay, refusal in
            // on the main queue
            if let refusal { result.refused[relay] = refusal } else { result.accepted.append(relay) }
            left -= 1
            /* Answered at the FIRST relay that takes it, not the last to
             * answer: one relay slow or dead over Tor (nos.lol was, and is no longer listed) held every
             * payment's "sent" for the whole 25 s of patience while the
             * receiver had the money in two. The other relays go on being
             * asked for the log, and for the payment's reach. Only when every
             * relay has refused is the answer a refusal. */
            if !answered, refusal == nil || left == 0 {
                answered = true
                done(.success(result))
                return
            }
            #if DEBUG
            if left == 0 {
                print("[foxy] nostr: in all, \(result.accepted.count) relay(s) took the payment, \(result.refused.count) did not")
            }
            #endif
        }
        #if DEBUG
        print("[foxy] nostr: wrap \(wrap.id) to \(urls.count) relay(s)")
        #endif
        for relay in urls {
            publish(message, id: wrap.id, to: relay) { refusal in finish(relay.absoluteString, refusal) }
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
    /// only. An onion relay is taken as it was before 2026-11-26 (keeper, "Yes allow them"): wss, as every relay, and only
    /// over Tor, which is the one way to it: Route.startSocket refuses an .onion while Tor is not running, and checks the
    /// host again as it opens the socket, over Tor.
    static func relayProblem(_ url: URL) -> String? {
        let refuse = "That is not a relay Foxy will use."
        guard url.user == nil, url.password == nil else { return refuse }
        let host = relayName(url)
        guard !host.isEmpty, host != "localhost", host.contains("."), host.count <= 253,
              host.allSatisfy({ ("a"..."z").contains($0) || ("0"..."9").contains($0) || $0 == "." || $0 == "-" }) else {
            return refuse
        }
        if host.hasSuffix(".onion") {
            /* The host as written (not percent-decoded), a trailing dot aside: no empty label before the address, and the
             * same name the checks above read, as Android reads it from the text. */
            var written = (url.host(percentEncoded: true) ?? "").lowercased()
            if written.hasSuffix(".") { written.removeLast() }
            return isOnionV3(written) && written == host ? nil : refuse
        }
        // an IPv4 literal in any form the resolver takes (127.1, 0x7f.1, 10.0.0.1)
        var literal = in_addr()
        if inet_aton(host, &literal) != 0 { return refuse }
        for suffix in [".local", ".localhost", ".localdomain", ".internal", ".lan", ".home", ".home.arpa", ".corp"]
            where host.hasSuffix(suffix) {
            return refuse
        }
        return nil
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
    private static func publish(_ message: String, id: String, to relay: URL,
                                done: @escaping (String?) -> Void) {
        // a circuit of its own for each relay, made fresh: no two relays, and no two payments, share one
        guard let socket = connect(relay, MintCircuit.label(nil)) else {
            DispatchQueue.main.async { done(Route.refusal) }
            return
        }
        let answered = Locked(false)
        func finish(_ refusal: String?) {
            /* One step, not two. The timeout below runs on a global queue and
             * the socket's completions run on URLSession's — a read then a
             * write let both through, and this relay finished twice. `left`
             * in send() then skipped 0, so the page's promise was never
             * answered; or it reached 0 early and was answered twice. */
            if answered.exchange({ _ in true }) { return }
            socket.end()
            DispatchQueue.main.async { done(refusal) }
        }
        DispatchQueue.global().asyncAfter(deadline: .now() + patience) { finish("no answer in time") }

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
    static func reading(_ text: String, id: String) -> String? {
        guard let data = text.data(using: .utf8),
              let parts = (try? JSONSerialization.jsonObject(with: data)) as? [Any],
              parts.count >= 3, (parts[0] as? String) == "OK", (parts[1] as? String) == id else { return nil }
        let took = (parts[2] as? Bool) ?? ((parts[2] as? NSNumber)?.boolValue ?? false)
        let said = parts.count > 3 ? (parts[3] as? String ?? "") : ""
        if took || said.hasPrefix("duplicate:") { return "" }
        return said.isEmpty ? "the relay refused it" : String(said.prefix(120))
    }
}
