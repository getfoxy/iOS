import Foundation

/// The till (point of sale): where a cashier's phone sends the money it takes.
///
/// A keeper's CASHIER CODE names a Nostr key made for that code alone. The
/// cashier's phone locks every payment it takes to the keeper and gift-wraps it
/// to that key at once (`nostrSend`, the same road a NUT-18 payment takes), and
/// the relays hold it until this phone listens. So the key has to outlive the
/// screen that showed it, which no other key of Foxy's does: it is kept in the
/// Keychain, never in page storage, for the code's three days and the week
/// after it ends that a late payment may still arrive in, and thrown away
/// with the code.
///
/// `tillKeyMake {id}` makes the key and answers its nprofile; `tillKeyDrop {id}`
/// throws it away. `tillInboxOpen {ids, since}` listens on up to forty of them, in
/// one inbox that names every key in one REQ per relay, each payment reaching the
/// page as `FoxyWallet._tillArrived(id, body)` for the code whose key opened it,
/// and answers how many are listening. `tillInboxClose` ends them,
/// as Foxy leaving the foreground does (`closeInboxForBackground`); the page
/// opens them again on its wake.
extension FoxyBridge {

    /// The till's inboxes and the page's `tillInboxOpen` waiting on them.
    ///
    /// A NostrInbox that is closed while it is opening never calls back, so a
    /// reopen, a drop or a trip to the background would otherwise leave the
    /// page's call unanswered for good. Whatever ends an inbox here also counts
    /// it as answered. Main queue only.
    final class TillInboxes {
        /// The most codes a phone keeps, live or ended within the week a payment by one may
        /// still arrive in, and so the most listened on: a keeper may have several cashiers
        /// at once, each by a code of its own (the page's TILL_PASSES_MAX, 08d-till.js). All
        /// in one inbox (`handleTillInboxOpen`): one socket per relay, one REQ naming every
        /// key, padded to `NostrInbox.askKeys` (48), so forty codes cost what one did. Eight
        /// inboxes of their own were four sockets each, and eight codes made a keeper with
        /// three cashiers wait days for a ninth (review of 9a4478a1, M3).
        static let most = 40

        /// The most codes one REQ names, and how many pages of a relay's limit (500 wraps) each REQ is read back
        /// through to `since`. One REQ of every code shared one limit: a busy shop's catch-up, or one stranger posting
        /// 500 wraps to one code's key (it is in that code's QR), pushed every other code's payments out of the
        /// answer (review 2 of b19/till, R2). Five REQs of eight at most, each read back eight pages (4,000 wraps), as
        /// the Ecash ID's inbox is: a flood hides only its own REQ's codes, and only past 4,000.
        static let perAsk = 8
        static let pages = 8
        /// The most wraps one relay sends the till's inbox in one open, every REQ together (`NostrInbox.eventBudget`):
        /// eight pages of five REQs were 20,000 a wake, and a code holder's flood was read again on every one (review 2,
        /// round 2, C1). With `remembered`, a page of wraps already read ends its REQ's paging back.
        static let budget = 6000

        /// The wraps the till's inbox has seen on its pages, across its opens, while Foxy runs (`NostrInbox.Remembered`).
        let remembered = NostrInbox.Remembered(cap: 20000)

        /// The code each key of the open inbox is for, by the key's x-only public half in
        /// hex; a code dropped (`drop`) is taken off, and a payment to its key goes nowhere.
        private(set) var codes: [String: String] = [:]

        /// The code a payment to `key` is for, or nil.
        func code(for key: String) -> String? { codes[key.lowercased()] }

        private(set) var open: [String: NostrInbox] = [:]
        private var pending = Set<String>()
        private var opened = 0
        private var answer: ((Int) -> Void)?

        var isEmpty: Bool { open.isEmpty }

        /// Open every inbox in `made`; `done` once each has opened or failed.
        /// The ones that failed are closed, so `open` holds only listening ones.
        func start(_ made: [String: NostrInbox], codes byKey: [String: String] = [:], done: @escaping (Int) -> Void) {
            dispatchPrecondition(condition: .onQueue(.main))
            open = made
            codes = byKey
            pending = Set(made.keys)
            opened = 0
            answer = done
            guard !made.isEmpty else { finish(); return }
            for (id, inbox) in made {
                inbox.open { [weak self, weak inbox] ok in
                    guard let self, let inbox, self.open[id] === inbox, self.pending.remove(id) != nil else { return }
                    if ok {
                        self.opened += 1
                    } else {
                        inbox.close()
                        self.open[id] = nil
                    }
                    self.finishIfDone()
                }
            }
        }

        /// The one inbox every code shares, by its name in `open` (`handleTillInboxOpen`).
        static let combined = "codes"

        /// One code ended (its key is being thrown away). Off the one inbox's codes, so what still comes to its key is
        /// not handed on, and its secret let go by the inbox now rather than at the next open: `open` is keyed by
        /// `combined`, never by a code, and this looked the code up there and found nothing (red team DEP-T8.2). With no
        /// code left, the inbox closes. Its REQs still name the key until the next open, which names it no more.
        func drop(_ id: String) {
            dispatchPrecondition(condition: .onQueue(.main))
            let keys = codes.filter { $0.value == id }.map(\.key)
            codes = codes.filter { $0.value != id }
            if let inbox = open[Self.combined] { for key in keys { inbox.forget(key) } }
            guard codes.isEmpty, let inbox = open.removeValue(forKey: Self.combined) else { return }
            inbox.close()
            if pending.remove(Self.combined) != nil { finishIfDone() }
        }

        /// All of them ended. A call still waiting is told how many are open,
        /// which is none.
        func close() {
            dispatchPrecondition(condition: .onQueue(.main))
            open.values.forEach { $0.close() }
            open.removeAll()
            codes.removeAll()
            pending.removeAll()
            opened = 0
            finish()
        }

        private func finishIfDone() { if pending.isEmpty { finish() } }

        private func finish() {
            let waiting = answer
            answer = nil
            waiting?(opened)
        }
    }

    /// The furthest back the page may ask the relays to reach: a code's three
    /// days, the week after it ends that the page still listens for it, and
    /// NIP-59's two of backdating on its first payment, which may be stamped
    /// two days before it was sent (NostrInbox.open). The page asks from the
    /// oldest listened code's start less those two (`tillSinceFor`,
    /// 08d-till.js), so a keeper back days after a code was made still reads
    /// its first sales. A fixed five days from each open missed them.
    static let tillWindow = 12 * 86_400

    /// What is asked for when the page names no start, or one outside
    /// `tillWindow`: a code's three days and the two of backdating.
    static let tillWindowDefault = 5 * 86_400

    /// The page's `since`, in unix seconds, when it is a number inside the
    /// last `tillWindow`; otherwise `tillWindowDefault` back from now. A start
    /// in the future or weeks ago is not something the page makes, and is
    /// not let ask the relays for every wrap they hold for a key.
    static func tillSince(_ value: Any?, now: Int) -> Int {
        let fallback = now - tillWindowDefault
        // `value is Bool` is true of every NSNumber 0 or 1 from the page, so a boolean is told apart by its CF type, as `cashuIdSince` does
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return fallback }
        let seconds = number.doubleValue
        guard seconds.isFinite, seconds >= Double(now - tillWindow), seconds <= Double(now) else { return fallback }
        return Int(seconds)
    }

    /// A cashier code's id, as the page makes it: 16 lowercase hex. Checked
    /// before it goes anywhere near the Keychain, so that nothing the page
    /// sends can name another item there, the seed's among them.
    static func tillID(_ value: Any?) -> String? {
        guard let text = value as? String, text.utf8.count == 16,
              text.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else { return nil }
        return text
    }

    static let tillKeyPrefix = "till.nostr."
    static func tillKeyName(_ id: String) -> String { tillKeyPrefix + id }

    /// A secret as it is kept: 64 lowercase hex, 32 bytes.
    private static func tillSecret(_ hex: String) -> [UInt8]? {
        guard hex.utf8.count == 64,
              hex.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else { return nil }
        let bytes = NostrEvent.bytes(hex)
        return bytes.count == 32 ? bytes : nil
    }

    /// {id} → the nprofile the cashier's phone delivers to.
    ///
    /// A key already kept for this id is answered again rather than replaced:
    /// a page that asks twice (a retry after an answer it never saw) may have
    /// shown the first nprofile already, and a replaced key would leave every
    /// payment sent to it unreadable. A Keychain that does not answer is not
    /// taken for "no key" for the same reason.
    func handleTillKeyMake(id: String, body: [String: Any]) {
        guard let pass = Self.tillID(body["id"]) else {
            resolve(id: id, text: nil, error: "That is not a cashier code.")
            return
        }
        let name = Self.tillKeyName(pass)
        var secret: [UInt8]
        switch SeedStore.read(key: name) {
        case .found(let hex) where Self.tillSecret(hex) != nil:
            secret = Self.tillSecret(hex) ?? []
        case .failed:
            resolve(id: id, text: nil, error: "The Keychain did not answer. Try again.")
            return
        default:
            guard let made = try? NostrCrypto.newKey() else {
                resolve(id: id, text: nil, error: "A key for the cashier code could not be made.")
                return
            }
            secret = made
            guard SeedStore.save(NostrEvent.hex(made), key: name) else {
                resolve(id: id, text: nil, error: "The cashier code's key could not be kept.")
                return
            }
        }
        let pubkey = try? NostrCrypto.publicKey(of: secret)
        for i in secret.indices { secret[i] = 0 }
        guard let pubkey,
              let nprofile = Bech32.nprofile(pubkey: pubkey, relays: Array(NostrInbox.relays.prefix(NostrInbox.mostRelays))) else {
            resolve(id: id, text: nil, error: "A key for the cashier code could not be made.")
            return
        }
        resolve(id: id, text: nprofile, error: nil)
    }

    /// {id}: the code is over, and its key with it. Whatever the relays still
    /// hold for it is unreadable from here on, which is the point.
    func handleTillKeyDrop(id: String, body: [String: Any]) {
        guard let pass = Self.tillID(body["id"]) else {
            resolve(id: id, text: nil, error: "That is not a cashier code.")
            return
        }
        tillInboxes.drop(pass)
        guard SeedStore.delete(key: Self.tillKeyName(pass)) else {
            resolve(id: id, text: nil, error: "The cashier code's key could not be thrown away.")
            return
        }
        resolve(id: id, text: "ok", error: nil)
    }

    /// {ids: [...], since} → how many codes are listened on, as a number.
    /// `since` is the oldest wrap asked for (`tillSince`).
    ///
    /// One inbox for every code (`NostrInbox(asks:everyRelay:)`): one socket per
    /// relay, and on it a REQ for each eight codes, each padded with keys nobody
    /// holds to the same size whatever the count, the same fillers every time,
    /// and each read back page by page to `since` (`TillInboxes.pages`), so forty
    /// codes cost the sockets one did and one code's flood hides no other REQ's.
    /// A payment is handed to the page under the code whose key opened it
    /// (`onPaymentTo`). The set before is closed first, so a page that calls
    /// this on every connect and every wake never has two sockets per relay on
    /// one key: the XS's own Tor was once saturated by pollers nothing stopped.
    /// An id with no key kept is skipped (its code was dropped, or made on
    /// another install), as is anything past `TillInboxes.most`.
    func handleTillInboxOpen(id: String, body: [String: Any]) {
        guard let listed = body["ids"] as? [Any] else {
            resolve(id: id, text: nil, error: "No cashier codes were named.")
            return
        }
        closeTillInboxes()
        var ids = [String]()
        for value in listed {
            guard let pass = Self.tillID(value), !ids.contains(pass) else { continue }
            ids.append(pass)
            if ids.count == TillInboxes.most { break }
        }
        let since = Self.tillSince(body["since"], now: Int(Date().timeIntervalSince1970))
        var secrets = [[UInt8]]()
        var byKey = [String: String]()
        for pass in ids {
            guard case .found(let hex) = SeedStore.read(key: Self.tillKeyName(pass)),
                  let secret = Self.tillSecret(hex),
                  let pubkey = try? NostrCrypto.publicKey(of: secret) else { continue }
            secrets.append(secret)
            byKey[NostrEvent.hex(pubkey).lowercased()] = pass
        }
        var made = [String: NostrInbox]()
        /* In REQs of `perAsk` codes, by their keys' order, so the same codes are asked for in the same REQs every time,
         * with the same filler keys (`stablePads`): a relay asked again on every wake sees the same REQs. */
        let order = secrets.indices.sorted {
            let a = (try? NostrCrypto.publicKey(of: secrets[$0])).map { NostrEvent.hex($0) } ?? ""
            let b = (try? NostrCrypto.publicKey(of: secrets[$1])).map { NostrEvent.hex($0) } ?? ""
            return a < b
        }
        var wanted = [NostrInbox.Wanted]()
        var at = 0
        while at < order.count {
            let group = order[at..<min(at + TillInboxes.perAsk, order.count)].map { secrets[$0] }
            wanted.append(NostrInbox.Wanted(secrets: group, since: since))
            at += TillInboxes.perAsk
        }
        if !wanted.isEmpty, let inbox = NostrInbox(asks: wanted, label: "till inbox", pages: TillInboxes.pages,
                                                   everyRelay: true, stablePads: true, onPayment: { _ in }) {
            inbox.remembered = tillInboxes.remembered
            inbox.eventBudget = TillInboxes.budget
            // it listens for as long as the till is open: a relay that goes is asked again (REL-CONN-03)
            inbox.reconnects = true
            inbox.onPaymentTo = { [weak self] payment, key in
                guard let self else { return }
                guard let pass = self.tillInboxes.code(for: key) else {
                    print("[foxy] till: a payment arrived for a code no longer kept; not handed on")
                    return
                }
                self.tillPaymentArrived(pass, payment)
            }
            made[TillInboxes.combined] = inbox
        }
        // the copies read here, wiped: the inbox keeps its own
        for i in secrets.indices { NUT13.wipe(&secrets[i]) }
        let keyed = byKey.count
        tillInboxes.start(made, codes: byKey) { [weak self] count in
            let on = count > 0 ? keyed : 0
            print("[foxy] till: listening for \(on) of \(ids.count) code(s), in one inbox")
            self?.resolve(id: id, text: String(on), error: nil)
        }
    }

    /// Stop listening on every code. The keys stay; the codes are still live.
    func handleTillInboxClose(id: String, body: [String: Any]) {
        closeTillInboxes()
        resolve(id: id, text: "ok", error: nil)
    }

    func closeTillInboxes() {
        if !tillInboxes.isEmpty { print("[foxy] till: closing the inboxes") }
        tillInboxes.close()
    }

    /// One payment from a cashier's phone. Nobody to answer, as with any
    /// payment over Nostr; the page decides whether it is one it takes.
    private func tillPaymentArrived(_ pass: String, _ payment: String) {
        print("[foxy] till: a payment arrived (\(payment.utf8.count) bytes)")
        evaluate("window.FoxyWallet && window.FoxyWallet._tillArrived && window.FoxyWallet._tillArrived("
                 + Self.literalStatic(pass) + ", " + Self.literalStatic(payment) + ")")
    }
}
