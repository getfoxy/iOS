import Foundation
import CryptoKit

/// The Ecash ID's inbox (docs/ECASH-ID.md).
///
/// An Ecash ID names a Nostr key for this wallet's deliveries: the delivery key Q,
/// derived from the seed at its own path (CashuID.swift) and used for nothing
/// else on Nostr. A payer gift-wraps each payment not to Q but to one of the
/// sixteen keys Q moves to on the UTC day it posts (`CashuID.dropTweak`), and a
/// second copy to one of the next day's (NIP-17 over NIP-59, the road `nostrSend`
/// takes); the relays hold them until this phone listens.
///
/// The ID outlives every screen: that is the point of an ID somebody keeps in
/// their contacts. What the relays are asked changes every day: one day's keys,
/// padded to `NostrInbox.askKeys` with filler worked out from the seed and the day,
/// at two relays picked at random, one after the other, so a relay sees no key one
/// day that it saw another (THREAT-MODEL.md says what is left).
///
/// Several IDs (docs/ECASH-ID.md, "Several IDs"): `cashuIdInboxOpen {ids, any}` names, for every ID of this phone's
/// that the listen asks, its index and the oldest day it asks (`ids`, [[index, day], …], the IDs that can wait first),
/// and listens on all of them at once, on one socket at one relay, in the REQs `CashuID.listenAsks` packs: at most
/// `NostrInbox.mostOpenAsks` open at a time, each one that ends closed for the next while any wait. Each delivery
/// reaches the page with the index whose key it opened with (`_cashuIdArrived(body, index)`), and each ID whose REQs
/// have all ended is handed back as heard on that day (`_cashuIdHeard(day, "0,3,7")`). With no `ids`, `days` is ID 0's,
/// as below.
///
/// `cashuIdInboxOpen {days, any}` listens on the keys of the UTC days named
/// (`cashuIdDays`: today and the days since the phone last finished a listen),
/// always in `cashuIdAskCount` REQs of `NostrInbox.askKeys` keys covering the
/// window three days each, the days not asked filled with keys made for the REQ,
/// so neither a REQ's size nor their count says how long the phone was away.
/// A random few seconds later, in REQs of their own at every relay, it listens
/// on each ANY WALLET request's key in `any` (8 hex each), and once every relay
/// has ended all their REQs or failed hands the ids back (`_cashuIdAnyHeard`). Q itself is never
/// asked for: it is all a relay needs to work out every day's keys. Each delivery
/// reaches the page as `FoxyWallet._cashuIdArrived(body)`; it answers "1" once
/// the relay listening has answered every REQ of the day keys to its end (EOSE),
/// or "0" when none would or the listen was ended first; a second open closes
/// the first. `cashuIdInboxClose` ends it, as Foxy
/// leaving the foreground does (`closeInboxForBackground`); the page opens it
/// again on its wake. The private half is read on the seed queue and handed to
/// the inbox; nothing of it reaches the page.
///
/// `cashuIdCopiesOpen {since}` is the same on the recovery key
/// (m/129373'/20'/3'/0'/0'): the copies this phone sends itself of its own
/// payments to contacts, read back only after its words were restored, each
/// reaching the page as `FoxyWallet._cashuIdCopy(body)`. It is closed with the
/// other (`cashuIdInboxClose`, and Foxy leaving the foreground).
extension FoxyBridge {

    /// The furthest back the page may ask the relays to reach, and what is asked
    /// when it names no start: a payment waits thirty days for its receiver
    /// before its payer may take it back (08e-cashu-id.js), and NIP-59 backdates a
    /// wrap up to two days, so a payment its payer sent once and never again is
    /// still in reach on its last day. The relays are asked page by page back to
    /// it (NostrInbox `pages`), so a busy ID's oldest payments are not cut off by
    /// one answer's limit.
    static let cashuIdWindow = 32 * 86_400
    static let cashuIdWindowDefault = 32 * 86_400
    /// How many pages of 500 one relay is asked for, back to `since`.
    static let cashuIdPages = 8

    /// The page's `since`, in unix seconds, when it is a number inside the last
    /// `cashuIdWindow`; otherwise `cashuIdWindowDefault` back from now.
    static func cashuIdSince(_ value: Any?, now: Int) -> Int {
        let fallback = now - cashuIdWindowDefault
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return fallback }
        let seconds = number.doubleValue
        guard seconds.isFinite, seconds >= Double(now - cashuIdWindow), seconds <= Double(now) else { return fallback }
        return Int(seconds)
    }

    /// The days one open covers: the window's thirty-two and today.
    static let cashuIdWindowDays = 33
    /// Days of keys in one REQ: three days of sixteen fill `NostrInbox.askKeys`.
    static let cashuIdDaysPerAsk = NostrInbox.askKeys / CashuID.dropSlots
    /// The REQs of every listen, whatever it asks: the window, three days each.
    static let cashuIdAskCount = (cashuIdWindowDays + cashuIdDaysPerAsk - 1) / cashuIdDaysPerAsk
    /// The most ANY WALLET requests listened for at once: a year of them, opened often, in REQs of `NostrInbox.askKeys`.
    static let cashuIdMostAny = 20 * NostrInbox.askKeys
    /// How long after the day's keys the ANY WALLET keys are asked for, at the least and at the most, in seconds.
    static let cashuIdLastingDelay: ClosedRange<Double> = 3...30
    /// How many relays must each end every REQ of the day's keys, whole, before an ID is heard for the day
    /// (`NostrInbox.relaysWanted`): a payer's wrap may sit at one relay of three, and one relay that did not hold it
    /// answered the day as heard, never to be asked again (red team EID-S3). Two, one after the other, on one socket at a
    /// time, as a card box's look after a restore asks.
    static let cashuIdRelaysWanted = 2

    /// The secret the filler keys are worked out from with each REQ's own secrets and its own day (`NostrInbox` `padSalt`):
    /// ID 0's delivery secret, hashed. A REQ asked again is the same REQ, fillers and all, on any day it
    /// is asked, so two of them laid side by side tell a relay nothing (red team EID-P3: fresh fillers each listen left
    /// only the real keys in both; and the day it was asked on, not its own, did the same to a REQ for an earlier day asked
    /// the next day). Nobody without the seed can work any of them out.
    static func cashuIdPadSalt(base: [UInt8]) -> [UInt8] {
        var data = Data("foxy-cid-pad-v2".utf8)
        data.append(contentsOf: base)
        defer { data.resetBytes(in: 0..<data.count) }
        return [UInt8](SHA256.hash(data: data))
    }

    /// The REQs' secrets of a listen's plan, in its order, each with whose it is (`keys` the IDs' delivery secrets, `at` an
    /// index's place in them). The caller wipes them.
    static func cashuIdWanted(_ plan: [CashuID.ListenAsk], keys: [[UInt8]], at: [UInt32: Int]) throws -> [NostrInbox.Wanted] {
        try plan.map { ask -> NostrInbox.Wanted in
            var wanted = NostrInbox.Wanted(secrets: [], since: ask.since)
            for pair in ask.pairs {
                guard let k = at[pair.index] else { continue }
                let made = try CashuID.dropSecrets(base: keys[k], days: [UInt32(pair.day)])
                wanted.secrets += made
                wanted.whose += Array(repeating: Int(pair.index), count: made.count)
            }
            return wanted
        }
    }

    /// (Build 34) The next day's listen for SOMETHING NEW's look: the page's `next` ([[index, oldest day], …] for the day after
    /// `today`, `cidIdsNext`), planned as the inbox will plan it then; empty while it is off, or for a `next` that is missing
    /// or names anything it should not.
    static func cashuIdNextPlan(_ value: Any?, today: Int, on: Bool) -> [CashuID.ListenAsk] {
        guard on, let list = value as? [Any], !list.isEmpty else { return [] }
        let pick = cashuIdListenPick(list, days: nil, today: today + 1)
        guard !pick.dropped else { return [] }
        return CashuID.listenAsks(ids: pick.ids, today: today + 1)
    }

    /// (Build 34) The REQs of `plan`'s today's group (group 0) as the inbox will send them, by the inbox's own code
    /// (`NostrInbox.stableREQs`, the Ecash ID inbox's stable fillers and `salt`): empty if one cannot be made.
    static func cashuIdLookREQs(_ plan: [CashuID.ListenAsk], keys: [[UInt8]], at: [UInt32: Int], salt: [UInt8]) -> [SomethingNewRules.Req] {
        guard var wanted = try? cashuIdWanted(plan, keys: keys, at: at) else { return [] }
        defer { for i in wanted.indices { for j in wanted[i].secrets.indices { NUT13.wipe(&wanted[i].secrets[j]) } } }
        let places = plan.indices.filter { plan[$0].group == 0 }
        guard let made = NostrInbox.stableREQs(wanted, salt: salt, places: places) else { return [] }
        return made.map { SomethingNewRules.Req(since: $0.since, keys: $0.keys.map { NUT13.hex($0) }) }
    }

    /// (Build 34 audit H10) The hash of a plan's today's group (group 0, what the look sends): each REQ's since and its
    /// IDs' index and day, in order (SomethingNewRules.planHash); (outside audit #2 OPEN-H5) and the seed's tag, so another
    /// seed with IDs at the same indexes is another plan.
    static func cashuIdPlanHash(_ plan: [CashuID.ListenAsk], seed: String? = StoreSeedTag.current()) -> String {
        let text = "seed:\(seed ?? "")\n" + plan.filter { $0.group == 0 }.map { ask in
            "\(ask.since):" + ask.pairs.map { "\($0.index).\($0.day)" }.joined(separator: ",")
        }.joined(separator: "\n")
        return SomethingNewRules.planHash(text)
    }

    /// (Build 34) Today's group's REQs as this listen's inbox sent them (`asks`, in the plan's order), for SOMETHING NEW's look.
    static func cashuIdSentToday(_ plan: [CashuID.ListenAsk], _ asks: [NostrInbox.Ask]) -> [SomethingNewRules.Req] {
        guard asks.count == plan.count else { return [] }
        let sent = plan.indices.filter { plan[$0].group == 0 }.map { asks[$0] }
        guard sent.allSatisfy({ $0.pubkeys.count == NostrInbox.askKeys }) else { return [] }
        return sent.map { SomethingNewRules.Req(since: $0.since, keys: $0.pubkeys.map { NUT13.hex($0) }) }
    }

    /// Whether a listen that opened is the answer "1", which marks every ID it asked heard for the day: every REQ went
    /// with its own keys, none was cut short at a relay counted, and as many relays as were wanted ended them all.
    static func cashuIdHeardAll(ok: Bool, everyAskAsked: Bool, cutShort: Bool, relaysEnded: Int, relaysWanted: Int) -> Bool {
        ok && everyAskAsked && !cutShort && relaysEnded >= relaysWanted
    }

    /// The page's `days`: whole numbers from 32 days before `today` to `today`,
    /// each once, newest first; today alone when it names none that are.
    static func cashuIdDays(_ value: Any?, today: Int) -> [Int] {
        var out: [Int] = []
        for item in (value as? [Any]) ?? [] {
            guard let number = item as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { continue }
            let double = number.doubleValue
            guard double.isFinite, double == double.rounded() else { continue }
            let day = Int(double)
            guard day >= today - (cashuIdWindowDays - 1), day <= today, !out.contains(day) else { continue }
            out.append(day)
        }
        out.sort(by: >)
        return out.isEmpty ? [today] : out
    }

    /// The ANY WALLET request ids that count as asked: those whose REQ (`NostrInbox.askKeys` of them to a REQ, in order)
    /// no relay cut short or dropped lines from.
    static func cashuIdAnyAsked(_ any: [String], cutAsks: Set<Int>) -> [String] {
        any.enumerated().filter { !cutAsks.contains($0.offset / NostrInbox.askKeys) }.map { $0.element }
    }

    /// The most wrap ids the page may name as handled already (`cashuIdSkip`): the page keeps 512 (08e-cashu-id.js `cidWraps`).
    static let cashuIdMostSkip = 1_024

    /// The page's `skip`: the ids of wraps whose payment it has handled already, kept in its memory (08e-cashu-id.js
    /// `cidWraps`), each 64 hex characters, lowercased, at most `cashuIdMostSkip`; anything else dropped.
    static func cashuIdSkip(_ value: Any?) -> Set<String> {
        var out = Set<String>()
        for item in (value as? [Any]) ?? [] {
            guard let text = item as? String, text.utf8.count == 64 else { continue }
            let lower = text.lowercased()
            guard lower.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else { continue }
            out.insert(lower)
            if out.count == cashuIdMostSkip { break }
        }
        return out
    }

    /// The page's `any`: 4-byte request ids in hex, each once, at most `cashuIdMostAny`.
    static func cashuIdAnyIds(_ value: Any?) -> [[UInt8]] {
        var out: [[UInt8]] = []
        for item in (value as? [Any]) ?? [] {
            guard let text = item as? String, text.utf8.count == 8,
                  let bytes = try? NUT13.bytes(hex: text.lowercased()), bytes.count == 4, !out.contains(bytes) else { continue }
            out.append(bytes)
            if out.count == cashuIdMostAny { break }
        }
        return out
    }

    /// The `cashuIdAskCount` REQs of a listen on `today`: the window's days, three to a REQ, newest first, each from
    /// two days (NIP-59's backdating) before the start of its oldest day; `days` the ones of them asked for (the rest
    /// of each REQ is filler).
    static func cashuIdAsks(days asked: [Int], today: Int) -> [(days: [Int], since: Int)] {
        (0..<cashuIdAskCount).map { at in
            let group = (0..<cashuIdDaysPerAsk).map { today - at * cashuIdDaysPerAsk - $0 }
            return (group.filter { asked.contains($0) }, (group.min() ?? today) * 86_400 - 172_800)
        }
    }

    /// The page's `ids`: [[index, oldest day], …], each index a whole number below 2^31 named once, each day a whole
    /// number; the rest dropped. With none, ID 0 from the oldest of `days` (`cashuIdDays`), as a page before there were
    /// several IDs asked.
    static func cashuIdListenIds(_ value: Any?, days: Any?, today: Int) -> [CashuID.ListenID] {
        cashuIdListenPick(value, days: days, today: today).ids
    }

    /// The same, and whether an ID the page named was left out (`dropped`): a listen that asks fewer IDs than the page
    /// named is never its "1", which marks every one of them heard (neon audit REL-CONN-33). An oldest day one past
    /// today, a page whose clock is a moment ahead of this one's across UTC midnight, is asked from today: it was dropped,
    /// and every ID but 0 with it.
    static func cashuIdListenPick(_ value: Any?, days: Any?, today: Int) -> (ids: [CashuID.ListenID], dropped: Bool) {
        var out: [CashuID.ListenID] = []
        var dropped = false
        if let list = value as? [Any] {
            for item in list {
                guard let pair = item as? [Any], pair.count == 2,
                      let index = exactInteger(pair[0]), index >= 0, index < Int(CashuID.indexLimit),
                      let named = exactInteger(pair[1]), named <= today + 1,
                      !out.contains(where: { $0.index == UInt32(index) }) else { dropped = true; continue }
                let oldest = min(named, today)
                out.append(CashuID.ListenID(index: UInt32(index), oldest: max(today - (cashuIdWindowDays - 1), oldest)))
            }
            if !out.isEmpty { return (out, dropped) }
        }
        return ([CashuID.ListenID(index: 0, oldest: cashuIdDays(days, today: today).min() ?? today)], dropped)
    }

    /// The day a listen is for: the page's (`today`), which it marks its IDs heard on, where it is within a day of this
    /// phone's clock; this phone's otherwise, and then the listen is no "1" (`agreed` false). Each worked its own out, and
    /// a clock stepping back across UTC midnight between the two marked a day heard the phone had not asked (REL-CONN-33).
    static func cashuIdToday(_ value: Any?, now: Int) -> (today: Int, agreed: Bool) {
        let mine = now / 86_400
        guard value != nil else { return (mine, true) }   // a page from before it sent one
        guard let page = exactInteger(value), abs(page - mine) <= 1 else { return (mine, false) }
        return (page, true)
    }

    /// For each REQ of a listen, the IDs it holds keys of; for each ID, how many REQs it is in.
    static func cashuIdWhose(_ plan: [CashuID.ListenAsk]) -> (byAsk: [Set<UInt32>], count: [UInt32: Int]) {
        let byAsk = plan.map { Set($0.pairs.map(\.index)) }
        var count: [UInt32: Int] = [:]
        for whose in byAsk { for o in whose { count[o, default: 0] += 1 } }
        return (byAsk, count)
    }

    /// {ids, any} (or {days, any}) → "1" once the relay listening has answered every REQ of the day keys to its end,
    /// "0" otherwise.
    func handleCashuIdInboxOpen(id: String, body: [String: Any]) {
        closeCashuIdInbox(.delivery)
        let now = Int(Date().timeIntervalSince1970)
        let day = Self.cashuIdToday(body["today"], now: now)
        let today = day.today
        let pick = Self.cashuIdListenPick(body["ids"], days: body["days"], today: today)
        // an ID the page named left out, or a day this phone's clock does not share: never the "1" that marks them all heard
        let short = pick.dropped || !day.agreed
        if short { print("[foxy] ecash id inbox: the listen asks less than the page named; its answer will not mark them heard") }
        let plan = CashuID.listenAsks(ids: pick.ids, today: today)
        // (Build 34 audit H10) a look kept for another plan of today goes now: the look never sends REQs this listen will not
        SomethingNew.planSeen(day: today, plan: Self.cashuIdPlanHash(plan))
        /* (Build 34) The next day's listen as the page will ask it (`next`, `cidIdsNext`), while SOMETHING NEW is on: its REQs
         * of today's group are made below with the seed in hand, for the look with no seed (CashuIDPeek.swift, review M1). */
        let nextPlan = Self.cashuIdNextPlan(body["next"], today: today, on: SomethingNew.enabled)
        let any = Self.cashuIdAnyIds(body["any"])
        let skip = Self.cashuIdSkip(body["skip"])
        // an ANY WALLET request is heard for a year; its payments reach back as far as a payment waits, rounded to the day
        let lastingSince = (today - 32) * 86_400
        let ticket = UUID()
        cashuIdTicket = ticket
        Self.seedQueue.async {
            /* (Build 34) The next day's IDs' delivery secrets, copied out for SOMETHING NEW's look: its REQs are made after the
             * listen has been handed on, never in its way (speed), and these are wiped then. */
            var nextKeys: [[UInt8]] = []
            var nextAt: [UInt32: Int] = [:]
            var nextSalt: [UInt8] = []
            /* Made straight into the HandOff: a `Result` held in a local beside it shared the secrets' buffers with it, and
             * the main queue's wipe, run while that local still held them, wiped a copy and left the read itself (review
             * of lows-a, M9.3). */
            let hand = HandOff(Result { () -> (days: [NostrInbox.Wanted], lasting: [NostrInbox.Wanted], salt: [UInt8]) in
                var indexes: [UInt32] = []
                for ask in plan + nextPlan { for pair in ask.pairs where !indexes.contains(pair.index) { indexes.append(pair.index) } }
                if !indexes.contains(0) { indexes.append(0) }
                var keys = try SeedActions.cashuIdDeliverySecrets(.live, indexes: indexes)
                defer { for i in keys.indices { NUT13.wipe(&keys[i]) } }
                var at: [UInt32: Int] = [:]
                for (i, index) in indexes.enumerated() { at[index] = i }
                let days = try Self.cashuIdWanted(plan, keys: keys, at: at)
                // the ANY WALLET codes are keys moved from ID 0's delivery key, and the day's fillers are worked out from it
                guard let zero = at[0] else { throw CashuID.Failure.badPoint }
                let salt = Self.cashuIdPadSalt(base: keys[zero])
                if !nextPlan.isEmpty {
                    var wanted = Set<UInt32>()
                    for ask in nextPlan { for pair in ask.pairs { wanted.insert(pair.index) } }
                    for index in wanted.sorted() {
                        guard let k = at[index] else { continue }
                        nextAt[index] = nextKeys.count
                        nextKeys.append(keys[k].withUnsafeBufferPointer { Array($0) })
                    }
                    nextSalt = salt.withUnsafeBufferPointer { Array($0) }
                }
                // (read in place: a copy of ID 0's delivery secret would be one more to wipe; `keys` is wiped above)
                let secrets = try CashuID.anySecrets(base: keys[zero], ids: any)
                let lasting = stride(from: 0, to: secrets.count, by: NostrInbox.askKeys).map {
                    NostrInbox.Wanted(secrets: Array(secrets[$0..<min(secrets.count, $0 + NostrInbox.askKeys)]), since: lastingSince)
                }
                return (days, lasting, salt)
            })
            let anyHex = any.map { NUT13.hex($0) }
            DispatchQueue.main.async {
                self.listenCashuIdDays(id: id, read: hand, any: anyHex, plan: plan, today: today, short: short, skip: skip, ticket: ticket)
            }
            // (Build 34) then, the listen on its way, the next day's REQs for SOMETHING NEW's look, kept for this listen's end
            guard !nextKeys.isEmpty else { return }
            let next = Self.cashuIdLookREQs(nextPlan, keys: nextKeys, at: nextAt, salt: nextSalt)
            for i in nextKeys.indices { NUT13.wipe(&nextKeys[i]) }
            NUT13.wipe(&nextSalt)
            let nextHash = Self.cashuIdPlanHash(nextPlan)
            DispatchQueue.main.async { if self.cashuIdTicket == ticket { self.cashuIdLookNext = (ticket, next, nextHash) } }
        }
    }

    /// The day's inbox, made and opened on the main queue unless a close (or
    /// another open) came while the seed was read; then the ANY WALLET one, later, at every relay. `any`: the
    /// requests' ids, handed back to the page (`_cashuIdAnyHeard`) once every relay has ended their REQs or failed.
    private func listenCashuIdDays(id: String, read hand: HandOff<Result<(days: [NostrInbox.Wanted], lasting: [NostrInbox.Wanted],
                                                                     salt: [UInt8]), Error>>,
                                   any: [String], plan: [CashuID.ListenAsk], today: Int, short: Bool = false,
                                   skip: Set<String> = [], ticket: UUID) {
        dispatchPrecondition(condition: .onQueue(.main))
        var wanted: (days: [NostrInbox.Wanted], lasting: [NostrInbox.Wanted], salt: [UInt8])
        // taken, not copied: once the switch is over nothing but `wanted` holds the secrets, and its wipe reaches them
        switch hand.take() {
        case .failure(let error)?: resolve(id: id, text: nil, error: SeedActions.problem(error)); return
        case .success(let made)?: wanted = made
        case nil: resolve(id: id, text: "0", error: nil); return
        }
        defer {
            for i in wanted.days.indices { for j in wanted.days[i].secrets.indices { NUT13.wipe(&wanted.days[i].secrets[j]) } }
            for i in wanted.lasting.indices { for j in wanted.lasting[i].secrets.indices { NUT13.wipe(&wanted.lasting[i].secrets[j]) } }
            NUT13.wipe(&wanted.salt)
        }
        guard cashuIdTicket == ticket else { resolve(id: id, text: "0", error: nil); return }
        // the same fillers all day (`cashuIdPadSalt`), and two relays to end every REQ (`cashuIdRelaysWanted`)
        guard let inbox = NostrInbox(asks: wanted.days, label: "ecash id inbox", pages: Self.cashuIdPages,
                                     stablePads: true, padSalt: wanted.salt, mostOpen: NostrInbox.mostOpenAsks,
                                     onPayment: { [weak self] body in self?.cashuIdArrived(body, index: 0) }) else {
            resolve(id: id, text: nil, error: "The Ecash ID's inbox could not be made.")
            return
        }
        inbox.relaysWanted = Self.cashuIdRelaysWanted
        // never relay.damus.io (`NostrInbox.notListened`): this inbox alone, which asks one relay at a time (Build 30)
        inbox.listenOn = NostrInbox.listenRelays
        inbox.onPaymentFrom = { [weak self] body, index in self?.cashuIdArrived(body, index: index) }
        // with the wrap's id, which the page keeps in memory once it has handled it (`cidWraps`); and those it has, skipped
        inbox.onPaymentWrap = { [weak self] body, index, wrap in self?.cashuIdArrived(body, index: index, wrap: wrap) }
        inbox.skipWraps = skip
        // (Build 34) every wrap to one of the IDs' keys that is read, handled or not: never news to SOMETHING NEW's look again
        inbox.onWrapRead = { SomethingNew.wrapRead($0) }
        // today's keys, sent first (`CashuID.listenAsks`), stay open to hear a payment made while Foxy is in front
        inbox.stayOpen = CashuID.todayFirst(plan)
        /* Each ID whose REQs have all ended at the relay listening is heard for the day, and handed back as such
         * (`_cashuIdHeard`): a listen cut short keeps what it finished. A move to another relay keeps the count: a REQ the
         * last relay ended stays ended (its keys were answered to their end there), and only the ones it had not end at the
         * next. */
        let whose = Self.cashuIdWhose(plan)
        var left = whose.count
        var ended = Set<Int>()
        inbox.onAskEnded = { [weak self] ask in
            guard let self, whose.byAsk.indices.contains(ask), ended.insert(ask).inserted else { return }
            var heard: [UInt32] = []
            for o in whose.byAsk[ask].sorted() {
                left[o, default: 0] -= 1
                if left[o] == 0 { heard.append(o) }
            }
            guard !heard.isEmpty else { return }
            self.evaluate("window.FoxyWallet && window.FoxyWallet._cashuIdHeard && window.FoxyWallet._cashuIdHeard(\(today), "
                          + Self.literalStatic(heard.map { String($0) }.joined(separator: ",")) + ")")
        }
        let lasting = wanted.lasting.isEmpty ? nil
            : NostrInbox(asks: wanted.lasting, label: "ecash id any wallet", pages: Self.cashuIdPages, everyRelay: true,
                         onPayment: { [weak self] body in self?.cashuIdArrived(body, index: 0) })
        lasting?.skipWraps = skip
        lasting?.onEnded = { [weak self, weak lasting] in
            // only now does the page count these requests as asked (a listen put away before this asks them again);
            // never one whose REQ a relay cut short or dropped lines from: the page asks that one again
            // and none at all where a relay was let go before its end: what it holds was not read (review of b4/connections, M2)
            guard lasting?.endedShort != true else {
                print("[foxy] ecash id any wallet: a relay was let go before its end; the requests are asked again")
                return
            }
            let cut = Set(lasting?.cutAsks ?? [])
            let asked = Self.cashuIdAnyAsked(any, cutAsks: cut)
            guard !asked.isEmpty else { return }
            self?.evaluate("window.FoxyWallet && window.FoxyWallet._cashuIdAnyHeard && window.FoxyWallet._cashuIdAnyHeard("
                           + Self.literalStatic(asked.joined(separator: ",")) + ")")
        }
        cashuIdInbox = inbox
        cashuIdAnswer = { [weak self] count in self?.resolve(id: id, text: String(count), error: nil) }
        /* (Build 34, wake-collect) The wraps SOMETHING NEW's look kept sealed in the background are opened first, before any
         * relay is asked: a payment it saw is in the page within a second or two of the open (`takeKept`). Taken from the
         * file whatever comes of them: a relay sends each again as it always did. */
        let kept = SomethingNew.heldNow()
        if !kept.isEmpty {
            let began = Date()
            // only the wraps this inbox took leave the file (review L2): one it could not open waits for the next open
            let tried = Set(kept.compactMap { SomethingNewRules.heldEvent(line: "[\"EVENT\",\"\",\($0)]")?.id })
            inbox.takeKept(kept) { taken in
                // (a closed inbox tried nothing: `taken` is empty, and no wrap is counted as tried)
                SomethingNew.dropHeld(taken, tried: inbox.isClosed ? [] : tried)
                print("[foxy] ecash id inbox: \(kept.count) wrap(s) kept by the background look, \(taken.count) taken in "
                      + "\(Int(Date().timeIntervalSince(began) * 1000)) ms, before any relay")
            }
        }
        print("[foxy] ecash id inbox: \(wanted.days.count) REQ(s) of the day's keys, for \(whose.count.count) ID(s)"
              + (lasting == nil ? "" : ", the ANY WALLET keys later"))
        inbox.open { [weak self, weak inbox] ok in
            guard let self, let inbox, self.cashuIdInbox === inbox else { return }
            if !ok {
                inbox.close()
                self.cashuIdInbox = nil
            }
            print("[foxy] ecash id inbox: " + (ok ? "every REQ answered; listening" : "not listening: no relay answered every REQ"))
            let waiting = self.cashuIdAnswer
            self.cashuIdAnswer = nil
            /* A REQ that went as filler alone (its keys could not be made) heard nobody: answered 0, so the page does not mark
             * every ID of the listen heard and asks their days again; the IDs whose REQs all went are marked as they ended
             * (`_cashuIdHeard`), and the inbox listens on. */
            if ok, !inbox.everyAskAsked { print("[foxy] ecash id inbox: a REQ went without its keys; the page asks again") }
            /* Nor one a relay cut short (a full last page, a page in one second, wraps too large to read), nor fewer relays
             * than wanted: "1" marks every ID of the listen heard, and a cut REQ's IDs were not (red team M9.1, EID-S3, S4). */
            if ok, inbox.cutShort { print("[foxy] ecash id inbox: a relay cut \(inbox.cutAsks.count) REQ(s) short; the page asks those days again") }
            if ok, inbox.relaysEnded < inbox.relaysWanted {
                print("[foxy] ecash id inbox: \(inbox.relaysEnded) of \(inbox.relaysWanted) relays ended every REQ; the page asks again")
            }
            let heardAll = !short && Self.cashuIdHeardAll(ok: ok, everyAskAsked: inbox.everyAskAsked, cutShort: inbox.cutShort,
                                                          relaysEnded: inbox.relaysEnded, relaysWanted: inbox.relaysWanted)
            /* (Build 34) Only a listen read to its end: then every wrap there is to its IDs' keys was read (`onWrapRead`), and
             * SOMETHING NEW's look takes as new only what comes after. */
            if heardAll, SomethingNew.enabled {
                // the next day's, if they were made for this listen (made on the seed's queue as it went: ready long before its end)
                let tomorrow = self.cashuIdLookNext?.ticket == ticket ? self.cashuIdLookNext?.reqs ?? [] : []
                // (audit H10) with the plans they were made for, so a later plan of either day drops them (`planSeen`)
                let nextPlan = self.cashuIdLookNext?.ticket == ticket ? self.cashuIdLookNext?.plan ?? "" : ""
                SomethingNew.keepLook(SomethingNewRules.Look(day: today, today: Self.cashuIdSentToday(plan, inbox.asks), tomorrow: tomorrow,
                                                             plan: Self.cashuIdPlanHash(plan), next: nextPlan))
            }
            waiting?(heardAll ? 1 : 0)
        }
        guard let lasting else { return }
        /* Not in the same REQ, nor on the same circuit, nor at the same moment:
         * an ANY WALLET key is asked on many days, so a REQ holding it beside
         * the day's keys would tie those days together. At every relay, as a
         * request's inbox listens (another wallet may post to only one of the
         * code's relays, and the key is the same at each, so asking all three
         * tells them nothing more); a random few seconds on. What is left is
         * that relays comparing notes and watching the time can guess the two
         * go together (THREAT-MODEL.md). */
        cashuIdLasting = lasting
        let wait = Double.random(in: Self.cashuIdLastingDelay)
        DispatchQueue.main.asyncAfter(deadline: .now() + wait) { [weak self, weak lasting] in
            guard let self, let lasting, self.cashuIdLasting === lasting, self.cashuIdTicket == ticket else { return }
            lasting.open { [weak self, weak lasting] ok in
                guard let self, let lasting, self.cashuIdLasting === lasting else { return }
                if !ok { lasting.close(); self.cashuIdLasting = nil }
                print("[foxy] ecash id any wallet: " + (ok ? "listening" : "not listening: no relay answered"))
            }
        }
    }

    /// {since} → "1" when a relay is listening, "0" when none would: the recovery
    /// key's inbox, for this phone's own copies after a restore.
    func handleCashuIdCopiesOpen(id: String, body: [String: Any]) {
        closeCashuIdInbox(.copies)
        let since = Self.cashuIdSince(body["since"], now: Int(Date().timeIntervalSince1970))
        let ticket = UUID()
        cashuIdCopiesTicket = ticket
        Self.seedQueue.async {
            // (in a HandOff, not captured: the main queue's wipe then reaches the only copy, red team M9.3)
            let secret = HandOff(Result { try SeedActions.cashuIdRecoverySecret(.live) })
            DispatchQueue.main.async { self.listenCashuId(.copies, id: id, secret: secret, since: since, ticket: ticket) }
        }
    }

    /// The copies read's cut count for the page: its REQs cut short, or every REQ where a relay was let go before its end
    /// (what that relay holds was not read: review of b4/connections, M2).
    static func cashuIdCopiesCut(_ cut: Int, short: Bool, asks: Int) -> Int { short ? max(cut, asks, 1) : cut }

    /// Which of the two keys an inbox listens on.
    enum CashuIdInbox {
        /// The delivery key's: payments to this ID, to `_cashuIdArrived`.
        case delivery
        /// The recovery key's: this phone's own copies, to `_cashuIdCopy`.
        case copies
    }

    /// The inbox on a key read on the seed queue, made and opened on the main
    /// queue, unless a close (or another open) came while the seed was read.
    private func listenCashuId(_ which: CashuIdInbox, id: String, secret hand: HandOff<Result<[UInt8], Error>>, since: Int, ticket: UUID) {
        dispatchPrecondition(condition: .onQueue(.main))
        var secret: [UInt8]
        // taken, not copied: once the switch is over nothing but `secret` holds the bytes, and its wipe reaches them
        switch hand.take() {
        case .failure(let error)?: resolve(id: id, text: nil, error: SeedActions.problem(error)); return
        case .success(let bytes)?: secret = bytes
        case nil: resolve(id: id, text: "0", error: nil); return
        }
        defer { NUT13.wipe(&secret) }
        let current = which == .delivery ? cashuIdTicket : cashuIdCopiesTicket
        guard current == ticket else { resolve(id: id, text: "0", error: nil); return }
        let label = which == .delivery ? "ecash id inbox" : "ecash id copies"
        guard let inbox = NostrInbox(secret: secret, since: since, label: label, pages: Self.cashuIdPages, onPayment: { [weak self] body in
            switch which {
            case .delivery: self?.cashuIdArrived(body, index: 0)
            case .copies: self?.cashuIdCopyArrived(body)
            }
        }) else {
            resolve(id: id, text: nil, error: "The Ecash ID's inbox could not be made.")
            return
        }
        let answer: (Int) -> Void = { [weak self] count in self?.resolve(id: id, text: String(count), error: nil) }
        switch which {
        case .delivery: cashuIdInbox = inbox; cashuIdAnswer = answer
        case .copies:
            cashuIdCopies = inbox
            cashuIdCopiesAnswer = answer
            /* Its "1" is a relay listening, before any page is read: the page is told too when every relay has ended the
             * read or failed, and how many REQs were cut short, and reads again where one was (REL-CONN-56). */
            inbox.onEnded = { [weak self, weak inbox] in
                guard let self, let inbox, self.cashuIdCopies === inbox else { return }
                self.evaluate("window.FoxyWallet && window.FoxyWallet._cashuIdCopiesHeard && window.FoxyWallet._cashuIdCopiesHeard(\(Self.cashuIdCopiesCut(inbox.cutAsks.count, short: inbox.endedShort, asks: inbox.asks.count)))")
            }
        }
        inbox.open { [weak self, weak inbox] ok in
            guard let self, let inbox else { return }
            guard (which == .delivery ? self.cashuIdInbox : self.cashuIdCopies) === inbox else { return }
            if !ok {
                inbox.close()
                switch which {
                case .delivery: self.cashuIdInbox = nil
                case .copies: self.cashuIdCopies = nil
                }
            }
            print("[foxy] \(label): " + (ok ? "listening" : "not listening: no relay would"))
            let waiting: ((Int) -> Void)?
            switch which {
            case .delivery: waiting = self.cashuIdAnswer; self.cashuIdAnswer = nil
            case .copies: waiting = self.cashuIdCopiesAnswer; self.cashuIdCopiesAnswer = nil
            }
            waiting?(ok ? 1 : 0)
        }
    }

    /// Stop listening, on both keys. The keys are the seed's; nothing is thrown away.
    func handleCashuIdInboxClose(id: String, body: [String: Any]) {
        closeCashuIdInbox()
        resolve(id: id, text: "ok", error: nil)
    }

    /// Ends every inbox of the ID's (Foxy leaving the foreground, `closeInboxForBackground`).
    func closeCashuIdInbox() {
        closeCashuIdInbox(.delivery)
        closeCashuIdInbox(.copies)
    }

    /// Ends one, and answers an open still waiting on it with "0": a NostrInbox
    /// closed while it opens never calls back.
    func closeCashuIdInbox(_ which: CashuIdInbox) {
        dispatchPrecondition(condition: .onQueue(.main))
        let open: NostrInbox?
        let waiting: ((Int) -> Void)?
        switch which {
        case .delivery:
            cashuIdTicket = nil
            open = cashuIdInbox; cashuIdInbox = nil
            waiting = cashuIdAnswer; cashuIdAnswer = nil
            if let lasting = cashuIdLasting { cashuIdLasting = nil; lasting.close() }
        case .copies:
            cashuIdCopiesTicket = nil
            open = cashuIdCopies; cashuIdCopies = nil
            waiting = cashuIdCopiesAnswer; cashuIdCopiesAnswer = nil
        }
        if let open {
            print("[foxy] ecash id: closing the " + (which == .delivery ? "inbox" : "copies' inbox"))
            open.close()
        }
        waiting?(0)
    }

    /// One delivery. Nobody to answer, as with any payment over Nostr; the page
    /// decides whether it is one it takes (`_cashuIdArrived`).
    /// `index`: the ID whose key the wrap opened with, which the page signs with.
    private func cashuIdArrived(_ payment: String, index: Int, wrap: String = "") {
        print("[foxy] ecash id: a delivery arrived (\(payment.utf8.count) bytes)")
        evaluate("window.FoxyWallet && window.FoxyWallet._cashuIdArrived && window.FoxyWallet._cashuIdArrived("
                 + Self.literalStatic(payment) + ", \(max(0, index)), " + Self.literalStatic(wrap) + ")")
    }

    /// One of this phone's own copies, read back after a restore. The page
    /// believes it only where this seed made it (`cidCopyArrived`).
    private func cashuIdCopyArrived(_ copy: String) {
        print("[foxy] ecash id: a copy of a payment arrived (\(copy.utf8.count) bytes)")
        evaluate("window.FoxyWallet && window.FoxyWallet._cashuIdCopy && window.FoxyWallet._cashuIdCopy("
                 + Self.literalStatic(copy) + ")")
    }
}
