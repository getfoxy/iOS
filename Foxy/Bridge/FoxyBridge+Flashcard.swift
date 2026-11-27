import Foundation

/* A card that holds ecash, held to the phone (Foxy/Flashcard).
 *
 * Four actions for the session, and one session at a time. The page opens a
 * session, talks to the card through it, may change the line of text on the
 * phone's sheet, and closes it. What it may say to the card is CardGate's to
 * decide, command by command: this app's applet, chosen by name, and then that
 * applet's own instructions. Nothing a card says or is told is kept or logged
 * here. One of the commands carries the card's PIN. (A test build keeps, for the
 * session open, each command's instruction, first parameter, status word and
 * time, and nothing of its data or the answer's: `cardTimes`, CardTimes.swift.)
 *
 * The session ends by itself when the page closes it, when the person
 * dismisses the sheet, after a minute with no card, and when Foxy leaves the
 * foreground (the system ends an NFC session then).
 *
 * A card takes its clock from Bitcoin block headers, which the page fetches over
 * Tor (mintRequest) and sends through cardSend like any other command (CardGate
 * lets 0x36 and 0x37 through).
 * The card's owner key is the seed actions' (NativeSeedBridge.swift), and never
 * comes here. */
extension FoxyBridge {
    /// cardSecretKeep {key, refundKey, c}: a card's secret c (keys per load), kept in the keychain beside any kept for that card
    /// before (CardSecrets). Answers {"kept": true}. No seed is read and nothing is derived: c opens nothing, it only works out
    /// the card's keys of each date, which a take-back after a date needs with the refund key's own.
    func handleCardSecretKeep(id: String, body: [String: Any]) {
        CardSecrets.queue.async { [weak self] in
            let reply = CardSecrets.keepReply(body)
            self?.resolve(id: id, text: reply.text, error: reply.error)
        }
    }

    /// cardSecretRead {key}: the secrets kept for that card, {"secrets": [{"c", "refundKey"}]}, the newest last; [] for none.
    func handleCardSecretRead(id: String, body: [String: Any]) {
        CardSecrets.queue.async { [weak self] in
            let reply = CardSecrets.readReply(body)
            self?.resolve(id: id, text: reply.text, error: reply.error)
        }
    }

    /// {text}: open the phone's card sheet with this line on it. Answers "ok"
    /// when a card is there to talk to, and otherwise why not: no NFC, the
    /// sheet dismissed, or nobody held a card up.
    func handleCardBegin(id: String, body: [String: Any]) {
        let text = CardGate.line(body["text"] as? String)
        DispatchQueue.main.async {
            // one at a time: a session the page left open is closed before the next opens
            if let old = self.cardLink {
                self.cardLink = nil
                self.cardSelected = false
                old.end(error: nil, text: nil)
            }
            guard CardReader.available else {
                self.resolve(id: id, text: nil, error: CardLinkError.unavailable.words)
                return
            }
            let link = CardReader()
            self.cardLink = link
            self.cardSelected = false
            self.cardTap += 1
            /* A test build times each command for the tap's log line (CardTimes: the instruction, P1, the status word and the tag's time,
             * never the data). A shipped build sets no measure on the link, and nothing is timed or kept. */
            self.cardTimes = CardTimes()
            if Self.cardTimed {
                link.timed = { [weak self, weak link] apdu, answer, took in
                    guard let self, let link, self.cardLink === link else { return }
                    self.cardTimes.note(apdu: apdu, answer: answer, seconds: took)
                }
            }
            // the keeper's yeses given since the last session are for this one (handleCardOwnerApprove)
            self.cardSessionBegan()
            link.onGone = { [weak self, weak link] in
                guard let self, let link, self.cardLink === link else { return }
                self.cardLink = nil
                self.cardSelected = false
                self.cardSessionEnded()
            }
            // what the sheet shows, shown on this screen too: only while this is the session in hand
            link.onProgress = { [weak self, weak link] stage, text in
                guard let self, let link, self.cardLink === link,
                      let js = CardGate.progressScript(stage: stage, text: text) else { return }
                self.evaluate(js)
            }
            link.begin(text: FoxyLang.t(text.isEmpty ? "Hold the card to the top of the phone" : text)) { [weak self, weak link] why in
                guard let self else { return }
                if let why {
                    /* No sheet, or none that met a card: the session begun for it ends here too, as `onGone` ends it, so nothing
                     * is signed as if a card were held and the session is not left marked open (red team 2026-11-22 M5, NFC-M1).
                     * Not a wait a later look took the place of: that look's session goes on (REL-CONN-42). */
                    if why == .superseded { self.resolve(id: id, text: nil, error: why.words); return }
                    if let link, self.cardLink === link { self.cardLink = nil; self.cardSelected = false; self.cardSessionEnded() }
                    self.resolve(id: id, text: nil, error: why.words)
                    return
                }
                self.resolve(id: id, text: "ok", error: nil)
            }
        }
    }

    /// {apdu}: one command for the card, as hex. Answers the card's reply as
    /// hex, its two status bytes last. Refused, with nothing sent, when it is
    /// not a command this app sends to its own applet.
    func handleCardSend(id: String, body: [String: Any]) {
        guard let hex = body["apdu"] as? String, let apdu = CardGate.bytes(hex: hex) else {
            resolve(id: id, text: nil, error: "That is not a command for a card.")
            return
        }
        DispatchQueue.main.async {
            guard let held = self.cardLink else {
                self.resolve(id: id, text: nil, error: CardLinkError.lost.words)
                return
            }
            // the tap it was asked in: a command that waited is not sent to a card looked for since (B4-H02)
            let queuedTap = self.cardTap
            // nothing goes to the card beside a batch out on it: this waits for the batch's answer (review of b4/radio M2)
            held.whenIdle {
                guard let link = self.cardLink, link === held, self.cardTap == queuedTap else {
                    self.resolve(id: id, text: nil, error: CardLinkError.lost.words)
                    return
                }
                guard CardGate.allows(apdu, selected: self.cardSelected) else {
                    self.resolve(id: id, text: nil, error: "That is not a command Foxy sends to a card.")
                    return
                }
                // a claim gives the card this phone's own owner key for it, checked before it is sent (FOXY-HIGH-18)
                guard CardOwner.claimSendable([UInt8](apdu), key: self.cardSeen.key, ours: self.cardOwnerKeys) else {
                    print("[foxy] card: a claim for an owner key that is not this phone's for the card held: not sent")
                    self.resolve(id: id, text: nil, error: "That is not a command Foxy sends to a card.")
                    return
                }
                // and no more wrong PINs in one session than a person types (CardGate.mostWrongPins, FOXY-HIGH-18)
                guard CardGate.pinCheckAllowed(apdu, wrong: self.cardWrongPins, pending: self.cardPinsPending) else {
                    print("[foxy] card: \(self.cardWrongPins) wrong PINs and \(self.cardPinsPending) waiting in this session: no more PIN checks sent")
                    self.resolve(id: id, text: nil, error: "Too many wrong PINs. Try again later.")
                    return
                }
                let pinCheck = CardGate.checksPin(apdu)
                let session = self.cardSession
                // out until its answer comes: counted against the cap meanwhile (R2)
                if pinCheck { self.cardPinsPending += 1 }
                let choosing = CardGate.read(apdu) == .select
                // not chosen while the choosing is out: its answer decides (AND-H11, REL-CONN-42)
                if choosing { self.cardSelected = false }
                let tap = self.cardTap
                link.send(apdu) { [weak self, weak link] answer, why in
                    guard let self else { return }
                    /* answered: no longer out. A check with no answer (the card looked for again, the field lost) stays counted for the
                     * session, as on Android: the card may have taken and counted that try, and `cardAgain` would otherwise let a page
                     * burn tries past the cap (review of b32/ios-native, R3); the next session starts at none */
                    if pinCheck, answer != nil, self.cardSession == session { self.cardPinsPending = max(0, self.cardPinsPending - 1) }
                    // an answer from before the card was looked for again is not this card's
                    let current = link.map { self.cardLink === $0 } == true && self.cardTap == tap
                    guard let answer else {
                        /* a SELECT whose answer was lost: the card may have been chosen again and dropped its owner's grant, so this phone
                         * keeps nothing of the grant or its limits either, and takes the card as not chosen (red team 2026-11-23) */
                        if choosing, current {
                            self.cardSelected = false
                            self.cardSeen = CardOwner.seenAfterSelect(self.cardSeen, chosen: false)
                        }
                        // any command's answer lost: the card may have gone, and is chosen again before anything else (AND-H11)
                        if current { self.cardSelected = false }
                        self.resolve(id: id, text: nil, error: (why ?? .lost).words)
                        return
                    }
                    // chosen, or chosen again and refused, or a card whose software this phone does not read: what the card last said
                    if choosing, current {
                        self.cardSelected = CardGate.chosen(answer)
                        // chosen again: the card has dropped its owner's grant, and so does what this phone keeps of it (NFC-H1)
                        self.cardSeen = CardOwner.seenAfterSelect(self.cardSeen, chosen: self.cardSelected)
                    }
                    // a wrong PIN counted for the session it was sent in, card looked for again or not
                    if pinCheck, self.cardSession == session, CardGate.wrongPin(answer) { self.cardWrongPins += 1 }
                    // what the card said of its limits and its record, for what the owner key will sign unasked
                    if current { self.cardSaw(apdu, answer) }
                    self.resolve(id: id, text: CardGate.hex(answer), error: nil)
                }
            }
        }
    }

    /// {} → 32 hex: sixteen random bytes (SecRandomCopyBytes) for the card held to prove its key (AUTH) over, in this tap. Kept in
    /// the tap's `cardSeen` and used by the AUTH answer that follows (`cardSaw`, CardOwner.authProved), once; gone with the tap. Only
    /// for the card held, in an open session, once it gave its key (GET_KEY); refused otherwise. An AUTH over bytes the page chose
    /// still answers the page, and proves nothing to the phone (external audit 2026-11-23, B3-H7).
    func handleCardAuthNonce(id: String, body: [String: Any]) {
        DispatchQueue.main.async {
            guard self.cardLink != nil, self.cardSessionOpen, self.cardSeen.key != nil else {
                self.resolve(id: id, text: nil, error: CardLinkError.lost.words)
                return
            }
            var nonce = [UInt8](repeating: 0, count: 16)
            guard SecRandomCopyBytes(kSecRandomDefault, nonce.count, &nonce) == errSecSuccess else {
                self.resolve(id: id, text: nil, error: "No random bytes for the card.")
                return
            }
            self.cardSeen.authNonce = nonce
            self.resolve(id: id, text: CardGate.hex(Data(nonce)), error: nil)
        }
    }

    /// {key} → {"needs": true|false}: whether a read of this card that asks no proof of its key should ask it after all
    /// (CardOwner.needsProof): read only, from what the phone keeps for the card and what this tap proved; nothing is changed. The page
    /// asks it in a withdrawal's read, which leaves AUTH out to save its second, so that a card set up before its record was kept proves
    /// its key once rather than having its lift refused (review of b32/ios-native, R2).
    func handleCardOwnerNeedsProof(id: String, body: [String: Any]) {
        guard let hex = body["key"] as? String, hex.count == 66, let key = CardOwner.key(from: hex) else {
            resolve(id: id, text: nil, error: "bad request")
            return
        }
        DispatchQueue.main.async {
            let needs = CardOwner.needsProof(card: key, seen: self.cardSeen, pegs: CardPegs.stored())
            self.resolve(id: id, text: needs ? #"{"needs":true}"# : #"{"needs":false}"#, error: nil)
        }
    }

    /// {apdus}: several commands for the card, sent back to back with no trip to the page between them, as hex. Answers
    /// each reply as hex, in order, joined by commas; it stops after the first reply that is not 9000 (that reply is the
    /// last), and ends with `lost` where the card left part way. Refused, with nothing sent, where any one is not a
    /// command this app sends to its own applet once chosen (`CardGate.batch`). A card's load is many commands of one
    /// size: one trip each way for all of them, not two for every one.
    func handleCardSendMany(id: String, body: [String: Any]) {
        let raw = (body["apdus"] as? [Any]) ?? []
        // every entry a string, or none is sent: a list with something else in it is not counted short and sent in part
        let hexes = raw.compactMap { $0 as? String }
        DispatchQueue.main.async {
            guard let held = self.cardLink else {
                self.resolve(id: id, text: nil, error: CardLinkError.lost.words)
                return
            }
            // the tap it was asked in: a command that waited is not sent to a card looked for since (B4-H02)
            let queuedTap = self.cardTap
            // nothing goes to the card beside a batch out on it: this waits for the batch's answer (review of b4/radio M2)
            held.whenIdle {
                guard let link = self.cardLink, link === held, self.cardTap == queuedTap else {
                    self.resolve(id: id, text: nil, error: CardLinkError.lost.words)
                    return
                }
                // each one what `cardSend` would carry (CardGate.allows), and a load (CardGate.batch)
                guard hexes.count == raw.count, let apdus = CardGate.batch(hexes, selected: self.cardSelected), apdus.count == raw.count,
                      apdus.allSatisfy({ CardGate.allows($0, selected: self.cardSelected) }) else {
                    self.resolve(id: id, text: nil, error: "That is not a command Foxy sends to a card.")
                    return
                }
                let tap = self.cardTap
                /* The whole batch on the reader's own queue, back to back, each command asked of CardGate just before it goes and none
                 * once the card is looked for again; one trip back here at the end (PERF-CARD-08). The answers are read here in
                 * order, as each would have been one at a time, before the page hears any of them. */
                link.sendBatch(apdus, selected: self.cardSelected) { [weak self, weak link] answers, lost in
                    guard let self else { return }
                    let current = link.map { self.cardBatchGoesOn($0, tap: tap) } == true
                    if current { zip(apdus, answers).forEach { self.cardSaw($0, $1) } }
                    if answers.isEmpty, lost {
                        self.resolve(id: id, text: nil, error: CardLinkError.lost.words)
                        return
                    }
                    if lost, !current { print("[foxy] card: a batch stopped after \(answers.count) of \(apdus.count): the card is not the one it began with") }
                    self.resolve(id: id, text: CardGate.batchAnswer(answers, lost: lost), error: nil)
                }
            }
        }
    }

    /// {text}: the card left part way through, and the sheet stays up and looks
    /// for it again, with this line on it. Answers "ok" when a card is there to
    /// talk to (chosen afresh: the applet is chosen again before anything else),
    /// and otherwise why not.
    func handleCardAgain(id: String, body: [String: Any]) {
        let text = CardGate.line(body["text"] as? String)
        DispatchQueue.main.async {
            guard let link = self.cardLink else {
                self.resolve(id: id, text: nil, error: CardLinkError.cancelled.words)
                return
            }
            // perhaps another card: what the last one said is not this one's, and nothing from before goes on to it
            self.cardLookedAgain()
            self.cardTimes.lookedAgain()
            link.again(text: FoxyLang.t(text.isEmpty ? "Hold the card here again" : text)) { [weak self, weak link] why in
                guard let self else { return }
                if let why {
                    /* No sheet, or none that met a card: the session begun for it ends here too, as `onGone` ends it, so nothing
                     * is signed as if a card were held and the session is not left marked open (red team 2026-11-22 M5, NFC-M1).
                     * Not a wait a later look took the place of: that look's session goes on (REL-CONN-42). */
                    if why == .superseded { self.resolve(id: id, text: nil, error: why.words); return }
                    if let link, self.cardLink === link { self.cardLink = nil; self.cardSelected = false; self.cardSessionEnded() }
                    self.resolve(id: id, text: nil, error: why.words)
                    return
                }
                self.resolve(id: id, text: "ok", error: nil)
            }
        }
    }

    /// The sheet looks for the card again: the applet is not chosen, what the last card said is forgotten, and a batch or
    /// an answer from before is not this card's (`cardTap`). Main queue.
    func cardLookedAgain() {
        cardSelected = false
        cardSeen = CardOwner.Seen()
        cardTap += 1
    }

    /// Whether a batch begun at `tap` on `link` sends its next command: the same link, the same card, the applet chosen.
    func cardBatchGoesOn(_ link: CardReader, tap: Int) -> Bool {
        cardLink === link && cardTap == tap && cardSelected
    }

    /// Whether this build times a card's commands: a test build (Debug or TestFlight), as the card's log lines are kept across a restart
    /// in a test build only (FieldLog `keepInTesting`); never the App Store's.
    static let cardTimed = FieldLog.channel != "App Store"

    /// {}: the time of each command of the last session, as CardTimes.json gives it, once; begun again empty. Refused ("off") in a
    /// shipped build, which keeps none.
    func handleCardTimes(id: String, body: [String: Any]) {
        DispatchQueue.main.async {
            guard Self.cardTimed else { return self.resolve(id: id, text: nil, error: "off") }
            let text = self.cardTimes.json()
            self.cardTimes = CardTimes()
            self.resolve(id: id, text: text, error: nil)
        }
    }

    /// {}: the page has put `_cardTapped` on its wallet and can take a card's tap now. A tap waiting is told at once, not at
    /// the next of its third-of-a-second asks (CardTapDelivery.pageReady, PERF-CARD-13). Answers "ok"; it moves nothing else.
    func handleCardTapReady(id: String, body: [String: Any]) {
        DispatchQueue.main.async {
            CardTapDelivery.shared.pageReady()
            self.resolve(id: id, text: "ok", error: nil)
        }
    }

    /// {text}: the line on the phone's sheet, changed while a session is open.
    func handleCardSay(id: String, body: [String: Any]) {
        let text = CardGate.line(body["text"] as? String)
        DispatchQueue.main.async {
            self.cardLink?.say(FoxyLang.t(text))
            self.resolve(id: id, text: "ok", error: nil)
        }
    }

    /// {text} or {error}: close the sheet, with a tick and a word, or with the
    /// reason in red. Also how the page takes down a sheet still waiting for
    /// a card.
    func handleCardEnd(id: String, body: [String: Any]) {
        let failed = body["error"] as? String
        let said = CardGate.line(failed ?? (body["text"] as? String))
        /* The sheet ends with the tick only where the page says the tap finished what it was for; every other end is the "!" with a
         * line that says what to do next (`CardGate.endMarks`). */
        let bang = CardGate.endMark(body["outcome"] as? String, failed: failed != nil) == .bang
        let error: String? = bang ? FoxyLang.t(said.isEmpty ? "See the screen." : said) : nil
        let text = bang ? "" : FoxyLang.t(said)
        DispatchQueue.main.async {
            let link = self.cardLink
            // the link tells the page it has ended while it is still the session in hand
            link?.end(error: error, text: text)
            self.cardLink = nil
            self.cardSelected = false
            self.cardTap += 1
            self.cardSessionEnded()
            self.resolve(id: id, text: "ok", error: nil)
        }
    }
}
