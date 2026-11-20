import Foundation

/// A Cashu Card's boxes: money its owner sent it for pickup, and the pickup
/// proofs readers leave, gift-wrapped (NIP-59) to keys worked out one way from
/// the card's weekly inbox name (build/wallet/08j-card-delivery.js). A phone
/// that has just read a card's inbox looks in that week's boxes once; the
/// owner's phone looks in box 0 for pickup proofs.
///
/// The keys' secrets come from the page, worked out from what the card said in
/// a tap (INBOX, to anyone holding it) or, on the owner's phone, from the card's
/// secret: they are not the phone's, are not kept here, and are wiped once the
/// inbox is made. `cardMailLook {asks}` opens one inbox at one relay picked at
/// random, in REQs of `NostrInbox.askKeys` keys padded with keys made for the
/// one REQ (the Ecash ID's way of asking), hands each message to the page as
/// `FoxyWallet._cardMail(body)`, and closes once that relay has answered every
/// REQ to its end, answering 1; 0 where no relay would. `relays` (1 to 3) asks
/// that many relays in turn, each to its end, and answers how many did. Where a
/// counted relay sent a full last page with more before it, the answer has
/// " cut:" and the places of the REQs cut short after the number, each with the
/// oldest second its last page reached ("1 cut:0@1795000000,2@1795003600"): what
/// came back for those REQs was cut short, and only those, and a look may ask again
/// `until` before that second. A REQ may name its own `until`. A second look ends the
/// first. Foxy leaving the foreground ends it too (`closeInboxForBackground`).
extension FoxyBridge {

    /// The most REQs one look sends: three weeks of nine boxes are one.
    static let cardMailMostAsks = 4
    /// How far back a REQ may reach: three weeks and NIP-59's two days of backdating, with a day to spare.
    static let cardMailWindow = 24 * 86_400

    /// The page's REQs, each { secrets: [64 hex], since, until? }, or nil for anything else: no REQ, too many, a REQ with more
    /// keys than one names or none, a secret that is not 64 lowercase hex, a `since` outside the window, or an `until` that
    /// is not after `since`.
    static func cardMailAsks(_ value: Any?, now: Int) -> [NostrInbox.Wanted]? {
        guard let list = value as? [Any], !list.isEmpty, list.count <= cardMailMostAsks else { return nil }
        var out: [NostrInbox.Wanted] = []
        for item in list {
            guard let one = item as? [String: Any], let keys = one["secrets"] as? [Any], !keys.isEmpty,
                  keys.count <= NostrInbox.askKeys,
                  let number = one["since"] as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
            let since = number.doubleValue
            guard since.isFinite, since >= Double(now - cardMailWindow), since <= Double(now) else { return nil }
            var until: Int? = nil
            if let u = one["until"] {
                guard let n = u as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite,
                      n.doubleValue > since, n.doubleValue <= Double(now + 3 * 86_400) else { return nil }
                until = Int(n.doubleValue)
            }
            var secrets: [[UInt8]] = []
            for key in keys {
                guard let hex = key as? String, hex.utf8.count == 64,
                      hex.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else { return nil }
                secrets.append(NostrEvent.bytes(hex))
            }
            out.append(NostrInbox.Wanted(secrets: secrets, since: Int(since), until: until))
        }
        return out
    }

    func handleCardMailLook(id: String, body: [String: Any]) {
        closeCardMail()
        guard var asks = Self.cardMailAsks(body["asks"], now: Int(Date().timeIntervalSince1970)) else {
            resolve(id: id, text: nil, error: "That is not a card's box.")
            return
        }
        defer { for i in asks.indices { for k in asks[i].secrets.indices { NUT13.wipe(&asks[i].secrets[k]) } } }
        guard let inbox = NostrInbox(asks: asks, label: "card box", pages: 2,
                                     onPayment: { [weak self] message in self?.cardMailArrived(message) }) else {
            resolve(id: id, text: nil, error: "The card's box could not be opened.")
            return
        }
        if let wanted = body["relays"] as? NSNumber, CFGetTypeID(wanted) != CFBooleanGetTypeID() {
            inbox.relaysWanted = max(1, min(3, wanted.intValue))
        }
        cardMailInbox = inbox
        cardMailAnswer = { [weak self] found in self?.resolve(id: id, text: found, error: nil) }
        inbox.open { [weak self, weak inbox] ok in
            guard let self, let inbox, self.cardMailInbox === inbox else { return }
            let cut = inbox.cutOldest
            print("[foxy] card box: " + (ok ? "looked in at \(max(1, inbox.relaysEnded)) relay(s)" : "no relay answered") + (cut.isEmpty ? "" : ", \(cut.count) REQ(s) cut short"))
            self.closeCardMail(answer: ok ? max(1, inbox.relaysEnded) : 0, cut: cut)
        }
    }

    /// Ends the look, and answers a call still waiting on it (`answer`: how many relays answered, 0 when it was
    /// ended before one did; `cut`: the REQs a counted relay cut short at their last page).
    func closeCardMail(answer: Int = 0, cut: [Int: Int] = [:]) {
        dispatchPrecondition(condition: .onQueue(.main))
        let open = cardMailInbox
        let waiting = cardMailAnswer
        cardMailInbox = nil
        cardMailAnswer = nil
        open?.close()
        let said = cut.keys.sorted().map { "\($0)@\(cut[$0] ?? 0)" }.joined(separator: ",")
        waiting?(String(answer) + (!cut.isEmpty && answer > 0 ? " cut:" + said : ""))
    }

    private func cardMailArrived(_ message: String) {
        evaluate("window.FoxyWallet && window.FoxyWallet._cardMail && window.FoxyWallet._cardMail(" + Self.literalStatic(message) + ")")
    }
}
