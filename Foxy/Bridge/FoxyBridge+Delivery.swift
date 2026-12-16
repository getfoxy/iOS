import Foundation

/// Cashu payment requests (NUT-18) paid straight to whoever asked, instead of a
/// token shown and scanned back.
///
/// Receiving: `inboxOpen` makes an onion address for the request on screen
/// (OnionInbox); a payment posted there reaches the page as
/// `FoxyWallet._requestPaid(body, answerId)`, and the page redeems it and says
/// how that went with `inboxAnswer`. `inboxClose` ends the address.
///
/// Paying: `onionPost` sends a payment to another phone's onion address
/// (OnionPost). Everything here is Tor only.
extension FoxyBridge {

    /// An address opened ahead of being wanted, and handed to nobody.
    ///
    /// Tor takes about half a minute to publish a new address before anyone
    /// else can find it. Made at the moment it is needed, the payer scans a
    /// code naming an address that is not listed yet and their wallet retries
    /// until it is — which is most of the wait on a Cashu payment between two
    /// phones.
    ///
    /// So one is kept warm. When the page asks for an address, the warm one is
    /// handed over — published minutes ago, found first time — and another is
    /// started at once for the next payment.
    ///
    /// It costs no privacy that keeping ONE address alive would. Every address
    /// is a fresh key that Tor never gives Foxy (ADD_ONION NEW:ED25519-V3,
    /// DiscardPK), each payer still gets one of their own, and the spare's
    /// address has been given to nobody, so nobody can probe whether it is up.
    func warmSpare() {
        guard spareInbox == nil else { return }
#if canImport(Tor)
        guard TorService.isRunning else { return }
#else
        return
#endif
        let made = OnionInbox(note: "the spare") { [weak self] payment, answer in
            self?.paymentArrived(payment, answer)
        }
        spareInbox = made
        made.open { [weak self] url in
            guard let self else { made.close(); return }
            guard url != nil, self.spareInbox === made else {
                if self.spareInbox === made { self.spareInbox = nil }
                made.close()
                return
            }
        }
    }

    /// Both addresses the request on screen is paid to, as
    /// `{"onion": "...", "nostr": "nprofile1..."}`.
    ///
    /// The onion is the one Foxy itself uses and the only one that leaves
    /// nothing behind. The Nostr key is for everybody else: a browser cannot
    /// resolve `.onion`, and a request naming only an unreachable address is
    /// how cashu.me came to swap 100 sats at the mint and then find it had
    /// nowhere to send them (tools/live/production.md). Either may
    /// be missing; the page leaves out what it did not get.
    private func answerInboxOpen(id: String, onion: String?, of onionInbox: OnionInbox? = nil) {
        openNostrInbox { [weak self] nprofile in
            guard let self else { return }
            /* the onion is still the one the request is paid to: one closed or replaced while Nostr was opened (a second
             * open, Foxy put away) is answered as closed, never handed to the page (red team 2026-11-23) */
            if let onionInbox, self.inbox !== onionInbox || !onionInbox.isOpen {
                self.resolve(id: id, text: nil, error: "No onion address: Tor is not ready.")
                return
            }
            var parts = [String]()
            if let onion, !onion.isEmpty { parts.append("\"onion\":" + Self.literalStatic(onion)) }
            if let nprofile { parts.append("\"nostr\":" + Self.literalStatic(nprofile)) }
            guard !parts.isEmpty else {
                self.resolve(id: id, text: nil, error: "No address: Tor is not ready.")
                return
            }
            self.resolve(id: id, text: "{" + parts.joined(separator: ",") + "}", error: nil)
        }
    }

    /// The Nostr key this request is also paid to, or nil when no relay would
    /// listen. A fresh key every time: see NostrInbox.
    private func openNostrInbox(_ done: @escaping (String?) -> Void) {
        // open: a relay listens on it (NostrInbox.isOpen)
        if let open = nostrInbox, open.isOpen, let nprofile = open.nprofile { done(nprofile); return }
        /* every relay in its wait to be asked again: the same key, asked again now, never closed here. Closing it wiped the key an
         * earlier code still names, and a payment sent to it in those seconds was stranded at the relays (B4-H04) */
        if let waiting = nostrInbox, waiting.waitsForARelay, let nprofile = waiting.nprofile {
            waiting.routeCameBack()
            done(nprofile)
            return
        }
        /* still opening: this call waits for that open's answer, rather than being handed a key no relay listens on yet, or closing
         * it and leaving the first call's request naming a key that is gone (FOXY-HIGH-21, REL-CONN-26) */
        if let opening = nostrInboxOpening, opening.inbox === nostrInbox {
            opening.waiters.add(done)
            return
        }
        nostrInbox?.close()
        /* the slot is let go, never its callers: each open keeps its own (`NostrOpenWaiters`), and answers them when it lands, so an open
         * replaced after a close never leaves its first caller unanswered (review of b32/ios-native, R5) */
        nostrInboxOpening = nil
        guard let made = NostrInbox(onPayment: { [weak self] payment in
            self?.nostrPaymentArrived(payment)
        }) else { done(nil); return }
        // it listens for as long as its code is out: a relay that goes is asked again (REL-CONN-03)
        made.reconnects = true
        nostrInbox = made
        let callers = NostrOpenWaiters(done)
        nostrInboxOpening = (made, callers)
        made.open { [weak self] ok in
            // every caller that waited on this open, its own list, answered once
            let waiters = callers.take()
            guard let self else { made.close(); waiters.forEach { $0(nil) }; return }
            if let opening = self.nostrInboxOpening, opening.inbox === made { self.nostrInboxOpening = nil }
            // closed or replaced while it opened: a retiring one goes on listening for its hold (REL-CONN-27), any other is let go
            guard self.nostrInbox === made else {
                if !self.retiringNostrInboxes.contains(where: { $0 === made }) { made.close() }
                waiters.forEach { $0(nil) }
                return
            }
            guard ok, made.isOpen, let nprofile = made.nprofile else {
                self.nostrInbox = nil
                made.close()
                print("[foxy] nostr inbox: no relay would listen; the request goes without it")
                waiters.forEach { $0(nil) }
                return
            }
            print("[foxy] nostr inbox open, a key made for this request only")
            waiters.forEach { $0(nprofile) }
        }
    }

    /// A payment that came over Nostr. Nobody to answer — the payer published
    /// and walked away — so the answer key is empty and `_requestPaid`'s
    /// `inboxAnswer` call fails harmlessly. The claim watch is what tells the
    /// payer, the same as for a token that was shown rather than delivered.
    private func nostrPaymentArrived(_ payment: String) {
        print("[foxy] nostr inbox: a payment arrived (\(payment.utf8.count) bytes)")
        evaluate("window.FoxyWallet && window.FoxyWallet._requestPaid && window.FoxyWallet._requestPaid("
                 + Self.literalStatic(payment) + ", \"\")")
    }

    /// {url} of the address the request on screen is paid to: the one already
    /// open, the warm spare, or a new one. An error when Tor is not up (Orbot,
    /// or not yet).
    func handleInboxOpen(id: String, body: [String: Any]) {
        RequestKeys.purgeExpired()
        if let open = inbox, open.isOpen, let url = open.url {
            answerInboxOpen(id: id, onion: url.absoluteString, of: open)
            return
        }
        /* The warm one, if it got as far as an address. Handed over and
         * replaced in the same breath, so the next payment has one too. */
        if let ready = spareInbox, ready.isOpen, let url = ready.url {
            inbox?.close()
            /* It stops being the spare the moment it is handed over, and its
             * name has to stop saying so: without this, backgrounding closed
             * two inboxes and the log called both of them "the spare". */
            ready.note = "for the request on screen"
            inbox = ready
            spareInbox = nil
            // "already published" was said of any spare Tor had given an address; Tor's own word is said now (OnionInbox.publishedAt)
            print("[foxy] onion inbox handed the spare, \(ready.publishedWords)")
            answerInboxOpen(id: id, onion: url.absoluteString, of: ready)
            warmSpare()
            return
        }
        inbox?.close()
        let made = OnionInbox { [weak self] payment, answer in
            self?.paymentArrived(payment, answer)
        }
        inbox = made
        made.open { [weak self] url in
            // the address goes with us; warmSpare next door has always done this
            guard let self else { made.close(); return }
            guard let url, self.inbox === made else {
                if self.inbox === made { self.inbox = nil }
                made.close()
                self.resolve(id: id, text: nil, error: "No onion address: Tor is not ready.")
                return
            }
            #if DEBUG
            print("[foxy] onion inbox at \(made.localURL?.absoluteString ?? "?")")
            #endif
            self.answerInboxOpen(id: id, onion: url.absoluteString, of: made)
        }
    }

    /// Foxy leaving the foreground ends the address, as `inboxClose` does, but
    /// with no page call to answer. The page forgets its side when it comes
    /// back (`inboxWake`, build/app/12-receive.js) and opens a fresh one, so a
    /// request left on screen across a background cannot go on naming an
    /// address that is gone (nothing closed it and nothing reopened it).
    func closeInboxForBackground() {
        // and the ways to other phones opened ahead of a payment: nothing sent on them, nothing of them kept
        dropWarmOnions()
        // the spare as well: no address of this phone's outlives the foreground
        spareInbox?.close()
        spareInbox = nil
        nostrInbox?.close()
        nostrInbox = nil
        // and the Nostr sockets still listening for a payment on the wire: no socket survives backgrounding (REL-CONN-27);
        // keys for shown Cashu codes stay in the Keychain for up to 24 hours (`RequestKeys`) and are listened on again on return
        retiringNostrInboxes.forEach { $0.close() }
        retiringNostrInboxes.removeAll()
        closeRequestSavedInbox()
        // the till's too; the page opens them again on its wake (`tillListen`)
        closeTillInboxes()
        // and the Ecash ID's; the page opens it again on its wake (`cashuIdListen`)
        closeCashuIdInbox()
        // and a card's box being looked in; the page looks again at the card's next read (`cardMailLook`)
        closeCardMail()
        // and any that were still answering for a payment on the wire: nothing
        // of this phone's survives backgrounding, and Tor is about to be told
        // to stop anyway (TorService.backgrounded)
        retiringInboxes.forEach { $0.close() }
        retiringInboxes.removeAll()
        guard inbox != nil else { return }
        inbox?.close()
        inbox = nil
        /* The onion's answers go with its address. A tap's does not.
         *
         * Both wait in the one table, and emptying it here threw away the
         * answer to a payment that had just arrived over the tap link: the
         * page took the money a few seconds later, said so, and was told no
         * payment was waiting on that answer. The link was still up, and
         * twenty-five seconds on it carried this phone's own give-up to the
         * payer, "their wallet did not answer in time", for money this phone
         * had in its balance. The payer deletes its only copy of a payment on
         * this answer, so it has to be the page's. */
        inboxAnswers = inboxAnswers.filter { tapAnswerKeys.contains($0.key) }
        print("[foxy] onion inbox closing: Foxy is leaving the foreground")
    }

    /// The screen is done with the address. `hold` seconds keep it answering.
    ///
    /// A payment can be on the wire towards it. Closing at once is `DEL_ONION`,
    /// and that is worse than an address nobody knows: the descriptor is still
    /// cached at the directories, so the payer's Tor fetches it, tries
    /// introduction points with nothing behind them, refetches, and holds the
    /// SOCKS stream to its own 120-second ceiling before saying "unreachable".
    /// Measured on two phones: a tap whose link dropped
    /// because the receiver changed screen fell back to the onion and took
    /// 120893 ms, then 130714 ms — against an address destroyed 1.6 s after the
    /// screen changed, which was before the payer had even finished minting the
    /// token. There was no ordering in which it could have worked.
    ///
    /// This is what `TapLink.stop(whenIdle:)` already does for the radio, done
    /// for the address: a payment that may be on the wire outlives the screen
    /// that was showing it. A retiring inbox goes on answering — `paymentArrived`
    /// is bound to the bridge rather than to the `inbox` property, and the
    /// page's `openRequests` entry lives an hour — and the screen gets a fresh
    /// address immediately from `warmSpare`, so nothing waits on the hold.
    ///
    /// It costs no privacy. The address was already handed to a payer; keeping
    /// it up a little longer tells nobody anything they could not already probe,
    /// and it is discarded for good at the end of the hold.
    func handleInboxClose(id: String, body: [String: Any]) {
        let hold = min(max((body["hold"] as? NSNumber)?.doubleValue ?? 0, 0), 180)
        if let going = inbox, hold > 0 {
            retiringInboxes.append(going)
            print("[foxy] onion inbox kept answering for \(Int(hold))s: a payment may be on its way")
            DispatchQueue.main.asyncAfter(deadline: .now() + hold) { [weak self] in
                guard let self else { going.close(); return }
                if let at = self.retiringInboxes.firstIndex(where: { $0 === going }) {
                    self.retiringInboxes.remove(at: at)
                }
                going.close()
            }
        } else {
            inbox?.close()
        }
        inbox = nil
        /* The key dies with the request it was made for (NostrInbox), after the same hold as the onion's: a payer on another wallet
         * may have sent to it a moment ago, and a relay keeps the wrap, but a key closed at once is one nothing here opens it with
         * again (REL-CONN-27). At most `NostrRetiring.most` listen on, the oldest closed first; all go when Foxy is put away. */
        if let going = nostrInbox, hold > 0 {
            retiringNostrInboxes = NostrRetiring.adding(going, to: retiringNostrInboxes) { $0.close() }
            print("[foxy] nostr inbox kept listening for \(Int(hold))s: a payment may be on its way")
            DispatchQueue.main.asyncAfter(deadline: .now() + hold) { [weak self] in
                guard let self else { going.close(); return }
                self.retiringNostrInboxes.removeAll { $0 === going }
                going.close()
            }
        } else {
            nostrInbox?.close()
        }
        nostrInbox = nil
        resolve(id: id, text: "ok", error: nil)
        // the next receive should not wait for Tor to publish either
        warmSpare()
    }

    /// {reqId, pub}: keep the open request Nostr inbox key matching `pub` (from the code's `nprofile`)
    /// in the Keychain for 24 hours because a Cashu code naming it was actually shown on screen (`RequestKeys`).
    /// Never returns the secret to the page.
    func handleReqKeyKeep(id: String, body: [String: Any]) {
        guard let reqId = RequestKeys.validID(body["reqId"]) else {
            resolve(id: id, text: nil, error: "That is not a request id.")
            return
        }
        let wantPub = RequestKeys.validHex32(body["pub"])
        if body["pub"] != nil && wantPub == nil {
            resolve(id: id, text: nil, error: "That is not a request pubkey.")
            return
        }
        let candidates = ([nostrInbox].compactMap { $0 }) + retiringNostrInboxes.reversed()
        let chosen: NostrInbox?
        if let wantPub {
            chosen = candidates.first { NostrEvent.hex($0.pubkey).lowercased() == wantPub }
            guard chosen != nil else {
                resolve(id: id, text: nil, error: "The request key does not match the open inbox.")
                return
            }
        } else {
            chosen = candidates.first
        }
        guard let current = chosen, let secretHex = current.primarySecretHex() else {
            resolve(id: id, text: "ok", error: nil)
            return
        }
        let pubHex = NostrEvent.hex(current.pubkey).lowercased()
        guard RequestKeys.keep(id: reqId, pub: pubHex, secret: secretHex) else {
            resolve(id: id, text: nil, error: "The request key could not be kept.")
            return
        }
        resolve(id: id, text: "ok", error: nil)
    }

    /// {reqId}: the request was paid or closed; drop its saved Nostr inbox key from the Keychain
    /// and forget it from `requestSavedInbox` if no other open request shares that key.
    func handleReqKeyDrop(id: String, body: [String: Any]) {
        guard let reqId = RequestKeys.validID(body["reqId"]) else {
            resolve(id: id, text: nil, error: "That is not a request id.")
            return
        }
        _ = RequestKeys.drop(id: reqId)
        let stillLivePubs = Set(RequestKeys.live().map { $0.pub })
        let stale = requestSavedKeys.subtracting(stillLivePubs)
        if !stale.isEmpty {
            requestSavedKeys.subtract(stale)
            if let inbox = requestSavedInbox {
                for pub in stale { inbox.forget(pub) }
            }
            if requestSavedKeys.isEmpty {
                closeRequestSavedInbox()
            }
        }
        resolve(id: id, text: "ok", error: nil)
    }

    /// {ids: [...], since}: listen on saved 24-hour request Nostr inbox keys (`RequestKeys`) in one
    /// combined inbox on return/reopen, so payments left on relays while Foxy was closed arrive
    /// via `_requestPaid`. Expired keys (> 24 hours) are purged automatically.
    func handleReqInboxOpen(id: String, body: [String: Any]) {
        guard let listed = body["ids"] as? [Any] else {
            resolve(id: id, text: nil, error: "No requests were named.")
            return
        }
        var wantedIds = Set<String>()
        for value in listed {
            guard let reqId = RequestKeys.validID(value) else { continue }
            wantedIds.insert(reqId)
            if wantedIds.count == RequestKeys.maxKeys { break }
        }
        let now = Date().timeIntervalSince1970
        let entries = RequestKeys.live(now: now).filter { wantedIds.contains($0.id) }
        if entries.isEmpty {
            closeRequestSavedInbox()
            resolve(id: id, text: "0", error: nil)
            return
        }
        var seenPubs = Set<String>()
        var secrets = [[UInt8]]()
        var pubList = [String]()
        for entry in entries {
            guard seenPubs.insert(entry.pub).inserted else { continue }
            let bytes = NostrEvent.bytes(entry.secret)
            guard bytes.count == 32 else { continue }
            secrets.append(bytes)
            pubList.append(entry.pub)
        }
        guard !secrets.isEmpty else {
            closeRequestSavedInbox()
            resolve(id: id, text: "0", error: nil)
            return
        }
        let activePubs = Set(pubList)
        // Reuse the live inbox when it is already open on the exact same set of keys
        if let existing = requestSavedInbox, existing.isOpen, requestSavedKeys == activePubs {
            for i in secrets.indices { NUT13.wipe(&secrets[i]) }
            resolve(id: id, text: String(activePubs.count), error: nil)
            return
        }
        closeRequestSavedInbox()
        let since = RequestKeys.listenSince(body["since"], now: Int(now))
        let order = secrets.indices.sorted { pubList[$0] < pubList[$1] }
        let perAsk = 8
        var wanted = [NostrInbox.Wanted]()
        var at = 0
        while at < order.count {
            let group = order[at..<min(at + perAsk, order.count)].map { secrets[$0] }
            wanted.append(NostrInbox.Wanted(secrets: group, since: since))
            at += perAsk
        }
        let keyCount = secrets.count
        guard let made = NostrInbox(asks: wanted, label: "request inbox", pages: 4,
                                    everyRelay: true, stablePads: true, onPayment: { [weak self] payment in
            self?.nostrPaymentArrived(payment)
        }) else {
            for i in secrets.indices { NUT13.wipe(&secrets[i]) }
            resolve(id: id, text: "0", error: nil)
            return
        }
        for i in secrets.indices { NUT13.wipe(&secrets[i]) }
        made.remembered = requestSavedRemembered
        made.eventBudget = 2000
        made.reconnects = true
        requestSavedInbox = made
        requestSavedKeys = activePubs
        requestSavedAnswer = { [weak self] n in
            self?.resolve(id: id, text: String(n), error: nil)
        }
        made.open { [weak self, weak made] ok in
            guard let self, let made else { return }
            guard self.requestSavedInbox === made else {
                made.close()
                return
            }
            let answer = self.requestSavedAnswer
            self.requestSavedAnswer = nil
            if ok {
                print("[foxy] request inbox: listening for \(keyCount) saved key(s)")
                answer?(keyCount)
            } else {
                self.closeRequestSavedInbox()
                answer?(0)
            }
        }
    }

    /// Stop listening on saved request keys. Keys remain in Keychain until paid, expired (24 h), or erased.
    func handleReqInboxClose(id: String, body: [String: Any]) {
        closeRequestSavedInbox()
        resolve(id: id, text: "ok", error: nil)
    }

    func closeRequestSavedInbox() {
        let waiting = requestSavedAnswer
        requestSavedAnswer = nil
        if let inbox = requestSavedInbox {
            requestSavedInbox = nil
            requestSavedKeys.removeAll()
            inbox.close()
        } else {
            requestSavedKeys.removeAll()
        }
        waiting?(0)
    }

    /// The page's word on a payment it was handed: {answer, status, text}.
    /// Only the statuses a payer is told are let through, and a short text.
    func handleInboxAnswer(id: String, body: [String: Any]) {
        guard let key = body["answer"] as? String, let answer = inboxAnswers.removeValue(forKey: key) else {
            resolve(id: id, text: nil, error: "No payment is waiting on that answer.")
            return
        }
        let asked = (body["status"] as? NSNumber)?.intValue ?? 422
        let status = [200, 409, 422].contains(asked) ? asked : 422
        let text = String((body["text"] as? String ?? "").prefix(300))
        let json = (try? JSONSerialization.data(withJSONObject: status == 200 ? ["ok": true] : ["error": text]))
            .flatMap { String(data: $0, encoding: .utf8) } ?? ""
        answer(status, json)
        resolve(id: id, text: "ok", error: nil)
    }

    private func paymentArrived(_ payment: String, _ answer: @escaping OnionInbox.Answer) {
        let key = MintCircuit.label(nil)
        inboxAnswers[key] = answer
        // unanswered, the inbox answers 504 on its own; the key goes too
        DispatchQueue.main.asyncAfter(deadline: .now() + 110) { [weak self] in
            self?.inboxAnswers[key] = nil
        }
        print("[foxy] onion inbox: a payment arrived (\(payment.utf8.count) bytes)")
        evaluate("window.FoxyWallet && window.FoxyWallet._requestPaid && window.FoxyWallet._requestPaid("
                 + Self.literalStatic(payment) + ", " + Self.literalStatic(key) + ")")
    }

    /// {target, body, ecashId}: a payment handed to the relays a request's nprofile
    /// names, over Tor (NostrDelivery). Answers how many took it. `ecashId` true: a payment to one of an Ecash ID's day keys
    /// (08e-cashu-id.js), settled only by the relays its day inbox listens on (NostrDelivery `verdict`); absent or anything
    /// but true, every relay counts, as for every other wallet (review 2 of b30/return-speed, M1).
    func handleNostrSend(id: String, body: [String: Any]) {
        guard let target = body["target"] as? String, !target.isEmpty else {
            resolve(id: id, text: nil, error: "That request names no Nostr address.")
            return
        }
        let payload = body["body"] as? String ?? ""
        /* No alert for the body (every first payment between two Foxys would have one): one of the messages the page sends, each
         * held to its shape, no larger than the page ever sends (DeliveryRules, NET-H2; outside audit 2026-11-23, B3-H11). */
        if let problem = DeliveryRules.nostrProblem(payload) {
            resolve(id: id, text: nil, error: problem)
            return
        }
        // and what goes is the text that was checked, byte for byte (red team 2026-11-24 RT-X1a; a batch is signed over its text)
        guard let sent = DeliveryRules.nostrBody(payload) else {
            resolve(id: id, text: nil, error: "That is not a message Foxy will send over Nostr.")
            return
        }
        guard let (receiver, listed) = Bech32.nprofile(target) else {
            resolve(id: id, text: nil, error: "That request names no Nostr address.")
            return
        }
        let toEcashID = (body["ecashId"] as? Bool) == true
        var wrapKey: [UInt8]? = nil
        if toEcashID, let wk = body["wrapKey"] as? String, !wk.isEmpty {
            let raw = NostrEvent.bytes(wk.lowercased())
            guard wk.count == 64, raw.count == 32 else {
                resolve(id: id, text: nil, error: "The payment could not be sent over Nostr.")
                return
            }
            wrapKey = raw
        }
        /* The relays: every one the request names, nothing asked (keeper, 2026-11-26), as NostrDelivery.relays keeps them: wss
         * public names and v3 onions only, at most three hosts Foxy does not ship, each over Tor on its own circuit. None
         * named: Foxy's own. */
        let go: ([String]) -> Void = { [weak self] relays in
            // named, but none Foxy will open a socket to (ws://, an IP, a LAN name, a malformed .onion): nothing is sent
            guard relays.isEmpty || !NostrDelivery.relays(relays).isEmpty else {
                self?.resolve(id: id, text: nil, error: "That request names no relay Foxy can reach.")
                return
            }
            /* A delivery out from here: a move between networks waits for it (review L2). Here and not at the top, so an
             * alert about a new relay left open holds no move and no nudge (review round 2 N1). */
            self?.outOverTor.exchange { $0.union([id]) }
            NostrDelivery.send(payload: sent, receiver: receiver, relays: relays,
                               toEcashID: toEcashID, wrapKey: wrapKey) { result in
                switch result {
                case .success(let answer):
                    print("[foxy] nostr: \(answer.accepted.count) relay(s) took the payment, "
                          + "\(answer.refused.count) did not")
                    // refused: no relay took it, or, to an Ecash ID, none its inbox reads (M2): the payer keeps it and tries again
                    guard answer.verdict == .taken, !answer.accepted.isEmpty else {
                        let why = answer.refused.values.first ?? "no relay took it"
                        self?.resolve(id: id, text: nil, error: "No relay took the payment: " + why)
                        return
                    }
                    self?.resolve(id: id, text: String(answer.accepted.count), error: nil)
                case .failure(let error):
                    print("[foxy] nostr: the payment could not be wrapped: \(error)")
                    self?.resolve(id: id, text: nil, error: "The payment could not be sent over Nostr.")
                }
            }
        }
        go(listed)
    }

    /// {url, body, circuit}: "status\nbody" from the other phone, or an error
    /// the page shows as it is.
    func handleOnionPost(id: String, body: [String: Any]) {
        outOverTor.exchange { $0.union([id]) }   // a delivery out: a move between networks waits for it (review L2)
        guard let text = body["url"] as? String, let url = URL(string: text) else {
            resolve(id: id, text: nil, error: OnionPost.Failure.notOnion.text)
            return
        }
        let payment = Data((body["body"] as? String ?? "").utf8)
        /* No alert (every first payment between two Foxys would have one): one payment, as the receiver reads one, and nothing
         * else, no larger than its inbox takes (DeliveryRules, red team 2026-11-22 NET-H2). */
        if let problem = DeliveryRules.onionPaymentProblem(payment) {
            resolve(id: id, text: nil, error: problem)
            return
        }
        // and only what a payment holds goes: made again from it, anything else the page put in it left out (red team 2026-11-23 F9)
        guard let sent = DeliveryRules.onionPaymentBody(payment) else {
            resolve(id: id, text: nil, error: "That is not a payment Foxy will send.")
            return
        }
        /* How long this one attempt may take, from the page's own budget.
         *
         * Left to itself `OnionPost.send` waits 120 seconds, which is also
         * Tor's `SocksTimeout`, and the page's retry budget was only ever
         * consulted *between* attempts — so a single attempt ran past it and
         * the two failures measured were 120893 ms and 130714 ms, one
         * ceiling and two. A live rendezvous between two Foxys takes about
         * three seconds; nothing that has not answered in a few tens of seconds
         * is going to.
         *
         * That budget is for reaching their phone and handing the payment over. Once it went, the answer has its own
         * clock, as long as their inbox gives itself to take it (OnionPost.answerPatience): one budget for both had a
         * payer, out of time while the receiver's mint took 32 s, send the same proofs to public relays as well
         * (neon audit REL-CONN-29). */
        let seconds = (body["timeout"] as? NSNumber)?.doubleValue ?? 0
        let ceiling = seconds > 0 ? min(max(seconds / 1000, 3), 120) : 120
        // the way to their phone opened at PAY (`onionOpen`), handed over once: where it is no longer good, a new stream on its circuit
        let warm = (body["warm"] as? String).flatMap { warmOnions.removeValue(forKey: $0) }
        OnionPost.send(url, body: sent, circuit: MintCircuit.label(body["circuit"]),
                       timeout: ceiling, answerTimeout: OnionPost.answerPatience, warm: warm) { [weak self] result in
            switch result {
            case .success(let answer):
                self?.resolve(id: id, text: "\(answer.status)\n" + answer.body, error: nil)
            case .failure(let failure):
                print("[foxy] onion post failed: \(failure)")
                self?.resolve(id: id, text: nil, error: failure.text)
            }
        }
    }

    /// {url, warm}: the way to the receiver's onion opened the moment PAY is pressed, beside the mint's work, so that the
    /// payment finds Tor's rendezvous with their phone made, where it waited for it after the token was made (6 to 10 s on
    /// two phones, 2026-11-26). Only the CONNECT: nothing of the payment goes, and the receiver's phone sees a connection
    /// that sends nothing until it does. Handed to the payment by its name (`onionPost`'s `warm`), or let go with nothing
    /// sent (`onionDrop`, a payment that failed or was stopped first), and let go by itself after `OnionPost.warmLife`.
    /// Answers "connected" or why not, for the log; the payment goes either way, as it always did. Tor only, an onion only.
    func handleOnionOpen(id: String, body: [String: Any]) {
        guard let text = body["url"] as? String, text.count <= 512, let url = URL(string: text) else {
            resolve(id: id, text: nil, error: OnionPost.Failure.notOnion.text)
            return
        }
        guard let name = body["warm"] as? String, (8...64).contains(name.count),
              name.allSatisfy({ ("0"..."9").contains($0) || ("a"..."f").contains($0) }) else {
            resolve(id: id, text: nil, error: "That way has no name.")
            return
        }
        // one at a time per name, and only a few at all: a page that asked for more lets the oldest go first
        warmOnions.removeValue(forKey: name)?.drop("opened again under its name")
        if warmOnions.count >= 2, let oldest = warmOnions.min(by: { $0.value.openedAt < $1.value.openedAt })?.key { warmOnions.removeValue(forKey: oldest)?.drop("too many opened ahead") }
        let began = Date()
        let made = OnionPost.open(url, circuit: MintCircuit.label(nil), timeout: 35) { [weak self] failure in
            let ms = Int((Date().timeIntervalSince(began) * 1000).rounded())
            if let failure {
                print("[foxy] onion open ahead: not connected after \(ms) ms (\(failure.diaryText))")
                self?.resolve(id: id, text: nil, error: failure.text)
            } else {
                print("[foxy] onion open ahead: connected to their phone in \(ms) ms, waiting for the payment")
                self?.resolve(id: id, text: "connected", error: nil)
            }
        }
        guard let made else { return }
        warmOnions[name] = made
        // let go by itself, nothing sent, if no payment comes for it (its own clock ends the connection; this the entry)
        DispatchQueue.main.asyncAfter(deadline: .now() + OnionPost.warmLife + 5) { [weak self] in
            if let w = self?.warmOnions[name], w === made { self?.warmOnions.removeValue(forKey: name)?.drop("no payment came for it") }
        }
    }

    /// {warm}: a way opened ahead let go with nothing sent: the payment failed, or was stopped, before it was made.
    func handleOnionDrop(id: String, body: [String: Any]) {
        if let name = body["warm"] as? String, let w = warmOnions.removeValue(forKey: name) { w.drop("the payment did not come to it") }
        resolve(id: id, text: "ok", error: nil)
    }

    /// Foxy leaving the foreground lets every way opened ahead go, nothing sent, as it ends the addresses.
    func dropWarmOnions() {
        warmOnions.values.forEach { $0.drop("Foxy is leaving the foreground") }
        warmOnions.removeAll()
    }

    /// {url, body}: a payment posted to the web address a request names (a
    /// page on the web asking for ecash: NUT-18 `post` with an https address).
    /// "status\nbody" from their server, or an error the page shows as it is.
    ///
    /// Through Tor exactly as a mint is reached (Route.start): Tor's SOCKS
    /// session with no failover, the bland headers, no cookies, no cache, and
    /// a circuit of its own (MintCircuit.label(nil)) so the page's server and
    /// the mint never share one. Their server sees a Tor exit and the token.
    /// https only, with no sign-in in the address and no fragment; an onion
    /// address is `onionPost`'s, which has the SOCKS client an onion needs.
    /// The person's choice of the open connection is honoured here as it is
    /// for a mint: it is one policy, not two.
    func handleHttpsPost(id: String, body: [String: Any]) {
        // the host as a resolver reads it: "x.onion." is an onion too, and is never posted through an exit
        guard let text = body["url"] as? String, text.count <= 2048, let url = URL(string: text),
              url.scheme == "https", let host = url.host, !host.isEmpty,
              !host.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: ".")).hasSuffix(".onion"),
              url.user == nil, url.password == nil, url.fragment == nil else {
            resolve(id: id, text: nil, error: "That is not an https address.")
            return
        }
        /* The checks every mint address meets: no LAN name, no IP literal, no
         * localhost. A request is anybody's QR code, and on the open
         * connection this post used to go wherever it named. */
        if Route.urlProblem(url) != nil {
            resolve(id: id, text: nil, error: "That is not an address Foxy will pay to.")
            return
        }
        let payment = Data((body["body"] as? String ?? "").utf8)
        guard !payment.isEmpty, payment.count <= OnionInbox.largestPayment else {
            resolve(id: id, text: nil, error: "That payment is too large to send.")
            return
        }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = payment
        /* The page's own budget, as onionPost has it: the page used to give
         * up at 50 s while this post ran on to Tor's 60, and a site that
         * answered in between had taken a payment the person was told had
         * failed. Bounded by the sessions' own 60 s. */
        let seconds = (body["timeout"] as? NSNumber)?.doubleValue ?? 0
        request.timeoutInterval = seconds > 0 ? min(max(seconds / 1000, 3), 60) : 60
        /* A website Foxy has not contacted is asked about first, in an alert iOS draws (HostApprovals), as a mint is in
         * `handleMintRequest`: a script that ran in the page cannot answer it (red team 2026-11-22 NET-H2). */
        DeliveryRules.askBeforePosting(host: host, shown: HostApprovals.normal(host), isApproved: HostApprovals.isApproved,
                                       ask: { h, done in HostApprovals.ask(h, on: self.presenter, done) },
                                       send: { [weak self] in self?.postPayment(id: id, request: request, url: url, host: host) },
                                       refuse: { [weak self] words in self?.resolve(id: id, text: nil, error: words) })
    }

    /// The post itself, once the website is one Foxy may contact (`handleHttpsPost`).
    private func postPayment(id: String, request: URLRequest, url: URL, host: String) {
        /* A delivery out from here: a move between networks waits for it (review L2). Here and not in `handleHttpsPost`, so an
         * alert about a new website left open holds no move and no nudge (review round 2 N1). */
        outOverTor.exchange { $0.union([id]) }
        let began = Date()
        // the task, for how much of the payment left before a failure (DeliveryRules.postMaybeSent)
        let sending = Locked<URLSessionDataTask?>(nil)
        /* Never redirected (`redirects: false`). A 301, 302 or 303 turns this
         * POST into a GET with no body, and the 200 that GET got used to read
         * as the payment taken, while the handler that had the proofs had
         * only said "go elsewhere". The task completes with the 3xx instead,
         * which the page treats as not taken. The final address is checked as
         * well, so a redirect that got through anyway is never a 200. */
        let task = Route.start(request, circuit: MintCircuit.label(nil), redirects: false) { [weak self] data, response, error in
            let ms = Int(Date().timeIntervalSince(began) * 1000)
            if error is AnswerTooLarge {
                self?.resolve(id: id, text: nil, error: "The answer from \(host) was too large.")
                return
            }
            if let error {
                let ns = error as NSError
                print("[foxy] net: POST \(LogRedaction.host(host)) · \(ms) ms · \(NetDiary.failure(ns))")
                // sent, perhaps, and the answer never came: the token's own claim watch decides
                // only where the payment's bytes left the phone (REL-CONN-35)
                let maybeSent = DeliveryRules.postMaybeSent(domain: ns.domain, code: ns.code, bodyBytesSent: sending.value?.countOfBytesSent ?? 0)
                self?.resolve(id: id, text: nil, error: maybeSent
                    ? "The payment may have reached them; Foxy is checking."
                    : "Their address could not be reached over Tor.")
                return
            }
            let http = response as? HTTPURLResponse
            let code = http?.statusCode ?? 0
            let answer = String(data: data ?? Data(), encoding: .utf8) ?? ""
            // the address as asked and as answered, without the spellings URLSession may tidy
            let place = { (u: URL) -> String in "\((u.host ?? "").lowercased())|\(u.path.isEmpty ? "/" : u.path)|\(u.query ?? "")" }
            if let landed = http?.url, place(landed) != place(url) {
                print("[foxy] net: POST \(LogRedaction.host(host)) · \(ms) ms · \(code), redirected: not taken")
                self?.resolve(id: id, text: "redirected \(code)\n" + answer, error: nil)
                return
            }
            print("[foxy] net: POST \(LogRedaction.host(host)) · \(ms) ms · \(code)")
            self?.resolve(id: id, text: "\(code)\n" + answer, error: nil)
        }
        sending.value = task
        // no route, or Foxy being put away: nothing left
        if task == nil { resolve(id: id, text: nil, error: Route.refusal) }
    }
}
