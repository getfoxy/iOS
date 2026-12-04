import CommonCrypto
import CryptoKit
import Foundation

/// A Cashu Card 3.3's daily mailbox: the notes payers post about money sent to the card's printed code (card33-qr SPEC.md 4, 6.2).
///
/// `qrBoxAsk {box, since, untils, limit, most}` asks ONE box (a 32-byte x, the day's `box_day`, worked out by the page from the card's
/// printed key V) on ONE Tor circuit of its own (a fresh SOCKS user name), at every relay of `QrBox.relays` at once, each its own
/// stream on that one circuit, and closes it: no request ever names two boxes, so no relay learns from a request that two days belong
/// to one card, and asking the relays together adds no link between boxes. Each relay is sent `["REQ", sub, {"kinds":[1059],
/// "#p":[box], "since", "until"?, "limit"}]` with that relay's `until` (its cursor, from the page), and read to its EOSE, a CLOSED,
/// `QrBox.patience` or its share of `most` (`most` divided among the relays: one flooded relay cannot crowd the others out), whichever
/// comes first. The box is answered once every relay has ended or timed out: a box takes about as long as its slowest relay. The events come back raw:
/// nothing is opened here (the page opens a note's outer wrap with the box's secret, which never comes here, and checks its work
/// itself). Answers {"relays":[{"ok", "events", "full"}]} in the order of `QrBox.relays`: `full` where the relay sent `limit`
/// events (it may have more before them).
///
/// Nothing is kept; the circuit and every socket are let go when the answer goes. One ask at a time is not enforced: the page
/// waits between its asks itself (jitter), and a till's ask of 17 boxes runs them side by side, each on its own circuit.
///
/// The events are merged by the page, which drops repeats by id.
enum QrBox {
    /// The relays the payer's page posts to, in this order (the keeper's list of 2026-12-03: each posted to and read back over Tor).
    /// relay.damus.io is not among them (SPEC.md 4.1), nor nos.lol (Tor's exits cannot reach its host), nor relay.nostr.wirednet.jp
    /// (it refused an event with a nonce tag, which every note's NIP-13 work was; since 2026-12-03 the work is the `work` tag, SPEC.md 4.1,
    /// and no relay here checks it: the reader counts it, `qrWorkBits`).
    static let relays = ["wss://relay.minibits.cash", "wss://nostr.bitcoiner.social", "wss://relay.primal.net", "wss://purplerelay.com"]
    /// Each relay's own limit; the relays run together, so a box takes at most this (and the page waits `QR` 30 s for it).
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

    /// One box asked at every relay at once on `circuit`, sockets from `connect` (Route.startSocket, or a test's stand-ins). `done` gets
    /// the results in the order of `relays`, once, when every relay has ended or `patience` has passed for it. Each relay may bring
    /// `most / relays.count` bytes.
    /// A box also ends `grace` seconds after its second relay has ended (EOSE): a silent relay does not hold a holder at a till for
    /// `patience`. The relays cut so are logged by name, and answered not ok, so the page keeps their cursor and a later look asks them.
    static let grace: TimeInterval = 3
    /// The relays a box's grace cut, by name, with when: each is given its full `patience` at a box of a later look (one begun more than
    /// `spareAfter` after the cut, so the boxes of one look, asked together, are not all held for it) before it can be cut again, so a
    /// relay always slower than the first two is still read (review LOW). Main queue only.
    static var cutLast = [String: Date]()
    static var spareAfter: TimeInterval = 60
    /// The relays given their full patience that did not answer in it: not spared again until they answer (a dead relay is cut after
    /// `grace`, never waited on at every other box). Main queue only.
    static var deadLast = Set<String>()

    static func run(_ ask: Ask, relays: [String], circuit: String, patience: TimeInterval, grace: TimeInterval = QrBox.grace,
                    connect: @escaping (URL, String) -> NostrRelaySocket?, queue: DispatchQueue = .main,
                    done: @escaping ([(ok: Bool, events: [String], full: Bool)]) -> Void) {
        var results = [(ok: Bool, events: [String], full: Bool)?](repeating: nil, count: relays.count)
        var answered = false
        var ended = 0
        var cutters = [() -> Void](repeating: {}, count: relays.count)
        let began = Date()
        let share = max(1, ask.most / max(1, relays.count))
        func check() {
            guard !answered, results.allSatisfy({ $0 != nil }) else { return }
            answered = true
            done(results.map { $0 ?? (false, [], false) })
        }
        queue.async {
            if relays.isEmpty { check(); return }
            for (index, address) in relays.enumerated() {
                guard let url = URL(string: address), let socket = connect(url, circuit) else { results[index] = (false, [], false); continue }
                let sub = MintCircuit.label(nil)
                var events: [String] = []
                var bytes = 0
                var finished = false
                // (a relay stopped at its share of the bytes has more: answered `full`, so the page keeps its cursor and asks on, review H2)
                var more = false
                var timedOut = false
                let finish: (Bool) -> Void = { ok in
                    queue.async {
                        guard !finished else { return }
                        finished = true
                        socket.end()
                        if ok { cutLast[address] = nil; deadLast.remove(address) } else if timedOut && cutLast[address] != nil { cutLast[address] = nil; deadLast.insert(address) }
                        results[index] = (ok, events, more || events.count >= ask.limit)
                        if ok {
                            ended += 1
                            // the second relay to end: the rest have `grace` more, then are cut and logged
                            if ended == 2, results.contains(where: { $0 == nil }) {
                                queue.asyncAfter(deadline: .now() + grace) {
                                    guard !answered else { return }
                                    // (a relay this cut last time keeps its full patience now)
                                    let waiting = relays.indices.filter { results[$0] == nil }
                                    let spared = waiting.filter { k in
                                        guard let at = cutLast[relays[k]], !deadLast.contains(relays[k]) else { return false }
                                        return began.timeIntervalSince(at) > spareAfter
                                    }
                                    let cut = waiting.filter { !spared.contains($0) }.map { URL(string: relays[$0])?.host ?? "?" }
                                    for k in waiting where !spared.contains(k) && cutLast[relays[k]] == nil { cutLast[relays[k]] = Date() }
                                    if !cut.isEmpty {
                                        print("[foxy] qr box: " + cut.joined(separator: ", ") + " cut " + String(format: "%.1f", Date().timeIntervalSince(began))
                                              + " s in, \(Int(grace)) s after two relays ended; a later look asks them again")
                                    }
                                    for k in waiting where !spared.contains(k) { cutters[k]() }
                                }
                            }
                        }
                        check()
                    }
                }
                cutters[index] = { finish(false) }
                queue.asyncAfter(deadline: .now() + patience) { timedOut = true; finish(false) }
                func listen() {
                    socket.receiveText { result in
                        queue.async {
                            guard !finished else { return }
                            switch result {
                            case .failure: finish(false)
                            case .success(let text):
                                switch heard(text, subscription: sub) {
                                case .event(let json):
                                    if bytes + json.utf8.count > share { more = true; finish(true); return }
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
                socket.sendText(req(subscription: sub, ask: ask, until: ask.untils[index])) { error in
                    if error != nil { finish(false) } else { listen() }
                }
            }
            check()
        }
    }

    /// The answer the page reads.
    static func answer(_ results: [(ok: Bool, events: [String], full: Bool)]) -> String {
        let parts = results.map { r in "{\"ok\":\(r.ok),\"full\":\(r.full),\"events\":[" + r.events.joined(separator: ",") + "]}" }
        return "{\"relays\":[" + parts.joined(separator: ",") + "]}"
    }
}


/// A note about money this phone sent to a card's printed code (card33-qr SPEC.md 3.5, 4.1): the page's own inner layer (sealed in
/// the page, 08o-qr-pay.js), wrapped here to the day's box from a throwaway key (NIP-44 v2), stamped with its work and signed, and
/// posted to every relay of `QrBox.relays` over Tor, each on a circuit of its own (`NostrDelivery.publishOne`). No random wait.
///
/// `qrNotePost {box, inner}`: the box a 32-byte x (lowercase hex), the inner layer the compact {"v":1,"E","n","c"} and nothing else,
/// at most `mostInner` bytes. Answers {"took": n, "relays": 4}: how many relays said OK.
enum QrNote {
    /// The work every note shows (4.1): 20 leading zero bits of SHA-256(c ‖ u64(n)) (`workHash`), no longer of its id.
    static let bits = 20
    static let mostInner = 48 * 1024

    /// The page's ask, or nil.
    static func check(_ body: [String: Any]) -> (box: [UInt8], inner: String)? {
        guard let box = body["box"] as? String, box.utf8.count == 64,
              box.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }),
              let inner = body["inner"] as? String, inner.utf8.count <= mostInner,
              let data = inner.data(using: .utf8),
              let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], o.count == 4,
              (o["v"] as? NSNumber)?.intValue == 1,
              let E = o["E"] as? String, E.utf8.count == 66, E.hasPrefix("02") || E.hasPrefix("03"),
              E.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }),
              let n = o["n"] as? String, n.utf8.count == 24, n.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }),
              let c = o["c"] as? String, c.utf8.count >= 22,
              c.utf8.allSatisfy({ (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || $0 == 45 || $0 == 95 })
        else { return nil }
        return (NostrEvent.bytes(box), inner)
    }

    /// Leading zero bits of a 32-byte id.
    static func zeroBits(_ id: [UInt8]) -> Int {
        var n = 0
        for byte in id {
            if byte == 0 { n += 8; continue }
            n += byte.leadingZeroBitCount
            break
        }
        return n
    }

    /// The work's commitment (4.1 of 2026-12-03), once a note: c = SHA-256("CashuCard/qr-work" ‖ x(pubkey) ‖ box_day ‖ u64(created_at)
    /// ‖ SHA-256(content)), u64 big-endian, the content as its UTF-8 text. Bound to the throwaway key, the box, the second and the content.
    static func workCommit(pubkey: [UInt8], box: [UInt8], createdAt: Int, content: String) -> [UInt8] {
        var h = SHA256()
        h.update(data: Data("CashuCard/qr-work".utf8))
        h.update(data: Data(pubkey))
        h.update(data: Data(box))
        h.update(data: Data(u64(UInt64(createdAt))))
        h.update(data: Data(SHA256.hash(data: Data(content.utf8))))
        return [UInt8](h.finalize())
    }

    /// The work of try n: SHA-256(c ‖ u64(n)), 40 bytes, one block whatever the note's size.
    static func workHash(_ c: [UInt8], _ n: UInt64) -> [UInt8] {
        [UInt8](SHA256.hash(data: Data(c + u64(n))))
    }

    /// The work loop with no allocation per try (it allocated three times a try, 0.8 to 5.4 s for 20 bits in a Debug build): one fixed
    /// 40-byte buffer, c then u64(n) big-endian written in place, CommonCrypto's SHA-256 into one fixed 32-byte buffer, the zero bits
    /// counted where they lie. The n it finds is the first n from 0 that `workHash` would accept: the same n, only sooner.
    static func grind(_ c: [UInt8], bits: Int) -> UInt64 {
        precondition(c.count == 32)
        var buf = [UInt8](repeating: 0, count: 40)
        var out = [UInt8](repeating: 0, count: Int(CC_SHA256_DIGEST_LENGTH))
        var n: UInt64 = 0
        buf.withUnsafeMutableBufferPointer { b in
            out.withUnsafeMutableBufferPointer { o in
                for i in 0..<32 { b[i] = c[i] }
                let bp = b.baseAddress!, op = o.baseAddress!
                while true {
                    var v = n
                    for i in stride(from: 39, through: 32, by: -1) { bp[i] = UInt8(truncatingIfNeeded: v); v >>= 8 }
                    _ = CC_SHA256(bp, 40, op)
                    var z = 0
                    for i in 0..<32 {
                        let byte = op[i]
                        if byte == 0 { z += 8; if z >= bits { break }; continue }
                        z += byte.leadingZeroBitCount
                        break
                    }
                    if z >= bits { return }
                    n &+= 1
                }
            }
        }
        return n
    }

    static func u64(_ v: UInt64) -> [UInt8] { (0..<8).map { UInt8(truncatingIfNeeded: v >> (56 - 8 * UInt64($0))) } }

    /// The stamp: the one place a note's work is done (SPEC.md 4.1 of 2026-12-03; NIP-13 on the id before). n is ground from 0 until
    /// SHA-256(c ‖ u64(n)) shows `bits` leading zero bits; the tags are exactly [["p", box], ["work", n as 16 lowercase hex]], so one
    /// stamp makes one event id; then the throwaway key signs it.
    static func stamp(box: [UInt8], inner: String, now: Int = Int(Date().timeIntervalSince1970), bits: Int = QrNote.bits) throws -> NostrEvent.Event {
        let key = try NostrCrypto.newKey()
        let pubBytes = try NostrCrypto.publicKey(of: key)
        let pub = NostrEvent.hex(pubBytes)
        let content = try NostrCrypto.encrypt(Array(inner.utf8), conversationKey: NostrCrypto.conversationKey(secret: key, peer: box))
        let boxHex = NostrEvent.hex(box)
        let c = workCommit(pubkey: pubBytes, box: box, createdAt: now, content: content)
        let n = grind(c, bits: bits)
        let event = NostrEvent.withID(NostrEvent.Event(id: "", pubkey: pub, createdAt: now, kind: 1059,
                                                       tags: [["p", boxHex], ["work", NostrEvent.hex(u64(n))]], content: content, sig: ""))
        return try NostrEvent.signed(event, with: key)
    }

    /// What the page is told as soon as this many relays have said OK (SPEC.md 3.2 step 4; `NostrDelivery.quorum`).
    static let enough = 2

    /// The stamped note posted to every relay. `done` once, on the main queue: as soon as `enough` relays have taken it, or once every
    /// relay has answered or run out of patience, with how many took it. The rest are still posted to after the answer (review of
    /// qr/app-pay, finding 6: one dead relay held SENDING… for its 25 s).
    static func post(_ event: NostrEvent.Event, relays: [String] = QrBox.relays, done: @escaping (Int) -> Void) {
        let message = "[\"EVENT\",\(NostrEvent.json(event))]"
        let urls = relays.compactMap { URL(string: $0) }
        guard !urls.isEmpty else { DispatchQueue.main.async { done(0) }; return }
        let lock = NSLock()
        var took = 0
        var left = urls.count
        var said = false
        let release = Route.hold()
        for url in urls {
            NostrDelivery.publishOne(message, event.id, url) { refusal in
                lock.lock()
                if refusal == nil { took += 1 } else { print("[foxy] qr note: " + (url.host ?? "?") + " did not take it") }
                left -= 1
                let tell = !said && (took >= min(enough, urls.count) || left == 0)
                if tell { said = true }
                let now = took, over = left == 0
                lock.unlock()
                if tell { DispatchQueue.main.async { done(now) } }
                if over { release() }
            }
        }
    }
}

extension FoxyBridge {
    func handleQrBoxAsk(id: String, body: [String: Any]) {
        guard let ask = QrBox.check(body, now: Int(Date().timeIntervalSince1970)) else {
            resolve(id: id, text: nil, error: "That is not a card's mailbox.")
            return
        }
        // one circuit for this box at every relay, all at once, and for nothing else
        QrBox.run(ask, relays: QrBox.relays, circuit: MintCircuit.label(nil), patience: QrBox.patience,
                  connect: { url, circuit in Route.startSocket(url, circuit: circuit).map { URLSessionRelaySocket(task: $0.task, session: $0.session) } }) { [weak self] results in
            self?.resolve(id: id, text: QrBox.answer(results), error: nil)
        }
    }

    /// qrNotePost {box, inner}: a note about money sent to a card's printed code, stamped and posted over Tor (QrNote).
    func handleQrNotePost(id: String, body: [String: Any]) {
        guard let ask = QrNote.check(body) else {
            resolve(id: id, text: nil, error: "That is not a note Foxy will post.")
            return
        }
        outOverTor.exchange { $0.union([id]) }
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let event: NostrEvent.Event
            do { event = try QrNote.stamp(box: ask.box, inner: ask.inner) } catch {
                DispatchQueue.main.async { self?.resolve(id: id, text: nil, error: "The note could not be made.") }
                return
            }
            DispatchQueue.main.async {
                QrNote.post(event) { took in
                    self?.resolve(id: id, text: "{\"took\":\(took),\"relays\":\(QrBox.relays.count)}", error: nil)
                }
            }
        }
    }

    /// cardViewKey {op, key, V?, v?}: a card's viewing key kept, read or wiped in the keychain (CardViewKeys).
    func handleCardViewKey(id: String, body: [String: Any]) {
        CardViewKeys.queue.async { [weak self] in
            let reply = CardViewKeys.reply(body)
            self?.resolve(id: id, text: reply.text, error: reply.error)
        }
    }
}
