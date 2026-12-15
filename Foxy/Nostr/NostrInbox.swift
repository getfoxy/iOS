import Foundation
import CryptoKit

/// The second address a Cashu payment request is paid to: a Nostr key, for the
/// wallets that cannot reach the first one.
///
/// Foxy's requests have always named an onion (OnionInbox), which is the best
/// of the two — the payment goes phone to phone over Tor and nothing is left
/// anywhere afterwards. But a browser cannot resolve `.onion`, so a wallet like
/// cashu.me cannot use it, and it was found doing something worse
/// than refusing: it swapped the ecash at the mint first and only then
/// discovered it could not deliver, so the payer's balance fell by 100 sats
/// that never arrived. A request that names only an address the payer cannot
/// reach is a way to lose somebody else's money.
///
/// So a request now names a Nostr transport as well, and this listens on it.
/// NIP-17 over NIP-59: the payer wraps the payment for this key and publishes
/// it to the relays the request names; relays see an encrypted message
/// addressed to a key, from nobody.
///
/// **The key is made for one request and thrown away with it.** It is never
/// derived from the twelve words. A key that outlived the screen would be a
/// name for the person holding the phone, and every request they ever showed
/// would be linkable to the same one. That is the whole cost of this transport,
/// and paying it once per request is what keeps it small.
///
/// What is left behind, and is not nothing: the relays hold a ciphertext
/// addressed to that key for as long as they choose to. The onion leaves
/// nothing at all, which is why it stays the transport Foxy itself prefers
/// (`deliveryFor`, build/wallet/07-request-delivery.js).
///
/// One at a time, made and ended on the main queue. The till's inboxes are
/// the exception, up to eight beside it (FoxyBridge+Till.swift), and the Foxy
/// ID's (FoxyBridge+CashuID.swift), whose key is derived from the words on
/// purpose: it is a name the person gives out, and lasts as long as it. The ID's
/// inbox asks the relays for none of that key's own wraps, but for the keys
/// the day moves it to (CashuID.swift `dropTweak`), in REQs of `askKeys` keys
/// each, padded with keys made for the one REQ, at one relay picked at random
/// (`init(asks:…)`).
final class NostrInbox {

    /// The relays this inbox's `nprofile` names, and which a payer posts to. The
    /// ones cashu.me and Minibits publish to by default, so a payment from
    /// either reaches here; the same list NostrDelivery falls back to.
    static var relays: [String] { NostrDelivery.fallbackRelays }
    /// Relays the Ecash ID's day inbox never listens on, by host, though they stay in `relays`, in every nprofile and in
    /// what a payment is sent to (Build 30, the keeper): relay.damus.io took no REQ of two phones' 79 Ecash ID listens
    /// (2026-11-28), and the day inbox, which asks one relay at a time, spent its first seconds on it. Only that inbox
    /// (FoxyBridge+CashuID.swift, `listenOn = listenRelays`): every other inbox (the till's, a request's, the card box, ANY
    /// WALLET) listens on every relay of its nprofile, damus too, as another wallet may post to only one of them (review of
    /// b30/return-speed, H1). A payment is not counted as sent on these alone (NostrDelivery `verdict`, M1).
    static let notListened: Set<String> = ["relay.damus.io"]
    /// Whether the Ecash ID's day inbox listens on `url` (not one of `notListened`), its host read as every relay's is
    /// (`NostrDelivery.relayName`: any case, a trailing dot; review 2 of b30/return-speed, LOW).
    static func listened(_ url: URL) -> Bool { !notListened.contains(NostrDelivery.relayName(url)) }
    /// The relays the Ecash ID's day inbox listens on: `relays` less `notListened`.
    static var listenRelays: [String] {
        relays.filter { URL(string: $0).map(listened) ?? true }
    }
    /// The relays this inbox listens on: every one of `relays`, or the Ecash ID's day inbox's `listenRelays`, or a test's
    /// own list. Set before `open`.
    var listenOn: [String] = NostrInbox.relays
    /// At most this many sockets for one request.
    static let mostRelays = 4
    /// A payment larger than this is dropped unread — the same cap the onion
    /// inbox uses, for the same reason.
    static let largestPayment = 256 * 1024

    /// The payment JSON a payer sent, on the main queue. Called once per
    /// distinct wrap; the page decides whether it answers a request it knows.
    let onPayment: (_ body: String) -> Void
    /// An inbox on several IDs' keys (the Ecash ID's, `init(asks:…)` with `Wanted.whose`): the payment and the index of the ID whose key
    /// its wrap opened with, in place of `onPayment`.
    var onPaymentFrom: ((_ body: String, _ index: Int) -> Void)?
    /// For a `oneRelay` inbox: each REQ, by its place in `asks`, once the relay listening has ended it (EOSE, and no page
    /// left to ask).
    var onAskEnded: ((_ ask: Int) -> Void)?

    /// Where an inbox of several keys says which one a payment came to: the
    /// payment JSON and the x-only public key it opened with, in lowercase hex,
    /// in place of `onPayment` (the till's one inbox for all its codes,
    /// FoxyBridge+Till.swift). Nil for every other inbox.
    var onPaymentTo: ((_ body: String, _ key: String) -> Void)?

    /// The secret of every key asked for, by its x-only public half in hex; a
    /// wrap is opened with the one its `p` tag names.
    private var secrets: [String: [UInt8]] = [:]
    /// Whose each key is, by the same x-only hex, where `Wanted.whose` said (an Ecash ID's index).
    private var whose: [String: Int] = [:]
    /// Internal, not private, so that a test can wrap a payment for this inbox:
    /// the one key a request's or a till's inbox listens on, the first real key of an ID's.
    let pubkey: [UInt8]
    /// The primary key's secret as 64 lowercase hex while this inbox is open, or nil once closed.
    /// Native only: used by FoxyBridge+Delivery to keep a shown request's key in the Keychain for 24 hours.
    func primarySecretHex() -> String? {
        let pub = NostrEvent.hex(pubkey).lowercased()
        guard let bytes = secrets[pub], bytes.count == 32 else { return nil }
        return NostrEvent.hex(bytes)
    }
    private var sockets: [NostrRelaySocket] = []
    /// How a socket to one relay is opened, on the circuit named: over Tor (`Route.startSocket`), or a test's stand-in.
    var connect: (URL, String) -> NostrRelaySocket? = { url, circuit in
        Route.startSocket(url, circuit: circuit).map { URLSessionRelaySocket(task: $0.task, session: $0.session) }
    }
    /* ---- a relay that never listens, skipped for the run (Build 29) ----
     *
     * relay.damus.io refused every listen of two phones' sessions, 55 and 24 times, and never once took a REQ (2026-11-28).
     * Each inbox kept its own count of tries, so every new receive screen, every return and every Ecash ID listen began
     * again at one or two seconds and asked it again. Now every inbox shares one record (`shared`): a relay whose first REQ
     * would not go at the opening of two listens in a row, while another relay of the same listen did take its REQ (so it
     * is that relay, not Tor or the network), is skipped by every inbox for half an hour (`skipFor`), and the log says so
     * once. Only a listen's opening counts, never a reconnect after its socket went (red team of b5/build29-log, M1: a blip
     * on one relay's circuit skipped it), and the record is cleared when the phone moves to another network
     * (`networkMoved`) and when Foxy itself switches Tor's network off and on (`torRestarted`: TorService `nudge`, which
     * cuts every socket mid-listen and could count against a good relay; review of b30/return-speed, M2), after which no
     * failure counts for `quietAfterRestart`, as a cut socket may say so late (review 2, LOW). It was cleared
     * whenever Tor's route opened, which Tor does on every return, so each return asked the skipped relay again from its
     * first second (Build 30, the keeper). It stays in the list and in every nprofile: payers still publish there. An inbox
     * whose every relay is skipped asks them all, as before, and one is never left with fewer than its `relaysWanted`
     * (`usable`). Main queue only. */
    final class RelayHealth {
        static let shared: RelayHealth = {
            let h = RelayHealth()
            NotificationCenter.default.addObserver(forName: NostrInbox.networkMoved, object: nil, queue: .main) { _ in h.clear() }
            NotificationCenter.default.addObserver(forName: NostrInbox.torRestarted, object: nil, queue: .main) { _ in h.restarted() }
            return h
        }()
        /// Failed listens in a row, another relay taking its REQ each time, before a relay is skipped.
        static let failsToSkip = 2
        /// How long a skip lasts.
        static let skipFor: TimeInterval = 30 * 60
        private var fails: [String: Int] = [:]
        private var skippedUntil: [String: Date] = [:]
        /// The clock (a test's own).
        var now: () -> Date = { Date() }
        init() {}
        /// The relays skipped now.
        var skipped: Set<String> {
            let at = now()
            return Set(skippedUntil.filter { $0.value > at }.keys)
        }
        /// The phone moved to another network (`networkMoved`), or Foxy switched Tor's network off and on (`torRestarted`):
        /// every relay is asked again, every count from none. Not at a return, nor when Tor's route opens again on its own.
        func clear() { fails = [:]; skippedUntil = [:]; quietUntil = .distantPast }
        /// After Foxy's own switch of Tor's network off and on, how long a listen's failure counts against no relay: a
        /// socket the switch cut can say so a moment after the network is back on (review 2 of b30/return-speed, LOW).
        static let quietAfterRestart: TimeInterval = 15
        private var quietUntil: Date = .distantPast
        /// Foxy switched Tor's network off and on (`torRestarted`): `clear`, and no failure counts for `quietAfterRestart`.
        func restarted() {
            clear()
            quietUntil = now().addingTimeInterval(Self.quietAfterRestart)
        }
        static func key(_ url: URL) -> String { url.host == nil ? url.absoluteString.lowercased() : NostrDelivery.relayName(url) }
        func skips(_ url: URL) -> Bool { (skippedUntil[Self.key(url)] ?? .distantPast) > now() }
        /// The relay at `url` took a listen's first REQ: its count starts again.
        func answered(_ url: URL) { fails[Self.key(url)] = 0 }
        /// The relay at `url` would not take a listen's first REQ while another relay did. True when this is the failure
        /// that skips it.
        @discardableResult
        func failed(_ url: URL) -> Bool {
            let key = Self.key(url)
            guard !skips(url), now() >= quietUntil else { return false }
            let n = fails[key, default: 0] + 1
            fails[key] = n
            guard n >= Self.failsToSkip else { return false }
            fails[key] = 0
            skippedUntil[key] = now().addingTimeInterval(Self.skipFor)
            print("[foxy] relays: \(LogRedaction.host(key)) would not take a listen \(n) times in a row while others did; "
                + "no inbox asks it for \(Int(Self.skipFor / 60)) minutes, or until the phone moves to another network or Foxy "
                + "starts Tor's connections again (it stays in the list)")
            return true
        }
        /// The relays to ask: `urls` less the ones skipped, or all of them where that would leave none. Never fewer than
        /// `wanted` (the inbox's `relaysWanted`) where `urls` has that many: skipped ones are asked again, in their order,
        /// to make it up. A listen that must hear two relays, with one of its two skipped, could only answer nothing for
        /// half an hour (review of b30/return-speed, M2). The ones not skipped come first, each part in `urls`' order: a
        /// skipped relay made up is asked last (review 2, M3).
        func usable(_ urls: [URL], wanted: Int = 1) -> [URL] {
            var keep = urls.map { !skips($0) }
            guard keep.contains(true) else { return urls }
            var short = min(max(1, wanted), urls.count) - keep.filter { $0 }.count
            for i in urls.indices where short > 0 && !keep[i] { keep[i] = true; short -= 1 }
            let kept = urls.indices.filter { keep[$0] }.map { urls[$0] }
            return kept.filter { !skips($0) } + kept.filter { skips($0) }
        }
        /// A one-relay-at-a-time listen's order: the relays not skipped in a random order, then the skipped ones. Shuffled
        /// together, a skipped relay was asked first on half of all returns, at the seconds a refusing relay costs, while a
        /// good one waited (review 2 of b30/return-speed, M3).
        func ordered(_ urls: [URL]) -> [URL] {
            urls.filter { !skips($0) }.shuffled() + urls.filter { skips($0) }
        }
    }
    /// The record this inbox reads and writes: the run's, or a test's own.
    var health = RelayHealth.shared
    /// Relays whose first REQ would not go in this listen before any relay of it took one: counted against them only once
    /// another does (`firstWent`), since all failing together is Tor or the network, not them.
    private var failedFirst: [URL] = []
    private var anyWent = false
    private func firstFailed(_ relay: URL) {
        if anyWent { health.failed(relay) } else { failedFirst.append(relay) }
    }
    private func firstWent(_ relay: URL) {
        health.answered(relay)
        anyWent = true
        let waiting = failedFirst
        failedFirst = []
        for other in waiting where RelayHealth.key(other) != RelayHealth.key(relay) { health.failed(other) }
    }

    private var seen = Set<String>()
    /// Wraps whose payment the page has handled already, by id (the Ecash ID's, FoxyBridge+CashuID.swift: handed over at
    /// each open from the page's memory, 08e-cashu-id.js `cidWraps`): neither opened nor handed on again. Set before `open`.
    /// A relay could name a new wrap with one of these ids (an id is checked only as a wrap opens), and then that wrap is not
    /// read: only a relay's own forgery, since the genuine wrap of that id was handled already.
    var skipWraps = Set<String>()
    /// Where an inbox of several IDs' keys says the wrap's id too (the Ecash ID's): the payment, the index of the ID whose
    /// key it opened with, and the wrap's id, in place of `onPaymentFrom`.
    var onPaymentWrap: ((_ body: String, _ index: Int, _ wrap: String) -> Void)?
    /// (Build 34) Every wrap addressed to one of this inbox's real keys, by its id, as it is read: opened or not, handled
    /// before or not (the Ecash ID's: SOMETHING NEW's look takes only wraps this never saw as new, SomethingNew.swift).
    var onWrapRead: ((_ wrap: String) -> Void)?
    /// `seen` in the order it was filled, so a full one lets its oldest go rather than all at once: under a flood of
    /// wraps it was emptied, and every relay's copy of a payment was handed on again (review 2, round 2, C1).
    private var seenOrder: [String] = []

    /// The ids of wraps seen on pages before, kept by whoever makes the inbox across its opens (the till's,
    /// FoxyBridge+Till.swift). Read only to decide whether a page is worth the next: a full page of nothing but wraps
    /// seen before ends that REQ's paging back (`pageEnded`), so a flood already read costs a wake one page, not
    /// eight. Every wrap that opens is still handed on each open, as before.
    final class Remembered {
        private var order: [String] = []
        private var set = Set<String>()
        let cap: Int
        init(cap: Int) { self.cap = cap }
        func has(_ id: String) -> Bool { set.contains(id) }
        func add(_ id: String) {
            guard set.insert(id).inserted else { return }
            order.append(id)
            if order.count > cap { set.remove(order.removeFirst()) }
        }
    }
    var remembered: Remembered?

    /* How far back a relay had read a REQ when it was let go mid-page (round 3 review of rt2-ios-native, MEDIUM): a stranger
     * flooding an Ecash ID's or a card box's key with large real wraps newer than a payment made every relay's first page
     * outlast the overall clock, so each was cut, page 2 was never asked, and every listen began again at the newest wrap:
     * the payment under the flood was never fetched. The oldest second a relay had read is kept here, by the relay and the
     * REQ (its real keys, `since` and `until`, hashed), and the next time that relay is asked that REQ it is asked `until`
     * that second, so each listen moves back past the flood. Kept per relay, never handed to another: a relay can only skip
     * its own wraps by it (which it could by sending EOSE), never make an honest relay skip theirs. Let go once the relay
     * ends the REQ. In memory only, for the run of the app (`shared`); a test makes its own. */
    final class Progress {
        static let shared = Progress()
        private var until: [String: Int] = [:]
        private var order: [String] = []
        let cap: Int
        init(cap: Int = 1_024) { self.cap = cap }
        func get(_ key: String) -> Int? { until[key] }
        /// How many resume points are kept (a test reads it).
        var count: Int { until.count }
        func note(_ key: String, _ second: Int) {
            if let had = until[key] { until[key] = min(had, second); return }
            until[key] = second
            order.append(key)
            if order.count > cap { until[order.removeFirst()] = nil }
        }
        func clear(_ key: String) {
            guard until.removeValue(forKey: key) != nil else { return }
            order.removeAll { $0 == key }
        }
    }
    var progress = Progress.shared
    /// Each REQ's own name in `progress` (nil for one with no real key), set as it is built.
    private var progressKeys: [Int: String] = [:]
    /// Each relay's address, by its place, for `progress`.
    private var relayAddresses: [Int: String] = [:]

    private static func progressKey(realKeys: [String], since: Int, until: Int?) -> String? {
        guard !realKeys.isEmpty else { return nil }
        let text = "foxy-inbox-progress-v1|" + realKeys.sorted().joined(separator: ",") + "|\(since)|\(until ?? -1)"
        return NostrEvent.hex([UInt8](SHA256.hash(data: Data(text.utf8))))
    }

    /// The `until` REQ `index` goes with to the relay at `place`: its own, or the second that relay had read it back to
    /// when it was let go mid-page (`progress`), whichever is older.
    private func untilFor(_ index: Int, place: Int) -> Int? {
        let own = asks[index].until
        guard oneRelay, let address = relayAddresses[place], let key = progressKeys[index],
              let kept = progress.get(address + "|" + key) else { return own }
        if kept < (own ?? Int.max) { resumedBy[place, default: []].insert(index) }
        return min(own ?? Int.max, kept)
    }
    /// The most EVENTs one relay may send this inbox in one open, every REQ's pages together; past it, no page more is
    /// asked. Nil: no limit (every inbox but the till's).
    var eventBudget: Int?
    private(set) var eventsBy: [Int: Int] = [:]
    private var closed = false
    /// Whether `close` has run (SomethingNew's kept wraps are counted as tried only by an inbox still open).
    var isClosed: Bool { closed }
    /// Internal, not private, so that a test can hand `took` a relay's message: the first REQ's.
    var subscription: String { asks[0].subscription }

    /// The most keys one REQ names, and how many every REQ of an ID's inbox
    /// names: the real ones, and fresh keys nobody holds after them, in a
    /// shuffled order. Three days of an Ecash ID's keys fill one; the relays
    /// take a hundred and more in a filter, and a REQ the same size whatever
    /// it carries tells a relay nothing by its size.
    static let askKeys = 48

    /// One REQ: its subscription, the keys it names in the order sent, how far back it reaches, and where
    /// given, the newest second it asks for (`until`: a look that reads past a flood of newer wraps).
    struct Ask {
        let subscription: String
        /// Empty for a REQ not built yet (`mostOpen`): its keys are worked out when it is about to go (`built`).
        var pubkeys: [[UInt8]]
        let since: Int
        var until: Int? = nil
    }
    /// What `init(asks:…)` is handed for one REQ: the real keys' secrets, its `since`, and its `until` where given.
    struct Wanted {
        var secrets: [[UInt8]]
        let since: Int
        var until: Int? = nil
        /// Whose each secret is, in the same order (an Ecash ID's index); empty for keys that are nobody's in particular.
        var whose: [Int] = []
    }
    /// The most REQs a `oneRelay` inbox holds open on its socket at once (`init(asks:…)`'s `mostOpen`): the rest wait,
    /// and each REQ that has ended is closed (CLOSE) for the next while any wait. Relays commonly take about twenty
    /// subscriptions on one connection; sixteen leaves room.
    static let mostOpenAsks = 16
    /// How many REQs this inbox holds open at once at one relay: every one, or `mostOpenAsks` for the Ecash ID's.
    let mostOpen: Int
    /// How many of `asks` have gone to the relay at each place, in order.
    private var sentAsks: [Int: Int] = [:]
    /// The REQs this inbox closed itself at each relay place (`sendNextAsk`), and when it last sent a CLOSE there: a relay's
    /// CLOSED for one of them, or a NOTICE just after one, is that relay answering the CLOSE, not refusing (review of
    /// 2026-11-20: every phone with two IDs or more sends CLOSE, and the answer dropped the relay).
    private var closedByUs: [Int: Set<String>] = [:]
    private var closeSentAt: [Int: Date] = [:]
    /// How long after its own CLOSE a NOTICE from that relay is taken for the CLOSE's answer.
    static let closeAnswerSeconds: TimeInterval = 10
    /// The REQs this inbox sends to each relay it opens, in order. Internal for a test.
    private(set) var asks: [Ask]
    /// Whether this inbox listens at one relay of the list, picked at random,
    /// and moves to another only when that one fails or refuses (the Foxy
    /// ID's), or at every relay at once (a request's and a till's).
    let oneRelay: Bool
    /// The relays in the order this listen tries them, and how many have been tried.
    private var order: [URL] = []
    private var tried = 0
    /// For a `oneRelay` inbox: how many relays must answer every REQ to its end
    /// before `open` answers true (a card box's look that lets go of a Drop Off ID
    /// held after a restore asks two: one relay may have lost what the other kept).
    /// Each is asked in turn, as the next is when one fails. Set before `open`.
    var relaysWanted = 1
    /// How many relays have answered every REQ to its end so far.
    private(set) var relaysEnded = 0
    /// For a `oneRelay` inbox: relays (by host, `RelayHealth.key`) tried only after every other one, so a card's box-0 look is not
    /// made at the relay its hand-off look was just made at, where another relay is there (review of b30 mailbox-fix L-c). Set
    /// before `open`.
    var avoid: Set<String> = []
    /// The relays (by host) this listen has opened so far, for a look after it to keep apart from (`avoid`).
    var hostsTried: Set<String> { Set(order.prefix(tried).map { RelayHealth.key($0) }) }
    /// `urls` in a random order, the ones `avoiding` names last.
    static func ordered(_ urls: [URL], avoiding: Set<String>) -> [URL] {
        let mixed = urls.shuffled()
        return mixed.filter { !avoiding.contains(RelayHealth.key($0)) } + mixed.filter { avoiding.contains(RelayHealth.key($0)) }
    }
    /// The REQs a relay cut short (a full page with no page left to ask for and
    /// more before it, `pageEnded`), by the relay's place and the REQ's.
    private var cutBy: [Int: [Int: Int]] = [:]
    /// The REQs a relay's lines were dropped from (the per-second cap), by the relay's place: their own set, never merged with
    /// `cutBy`'s seconds, so they stay cut whatever a later cut says. Asked again from their `since`.
    private var droppedBy: [Int: Set<Int>] = [:]
    /// For each REQ, by its place in `asks`: how many relays have ended it with nothing cut (`onAskEnded` once `relaysWanted`).
    private var endedWhole: [Int: Int] = [:]
    /// The relays that answered every REQ to its end, by place: only their cuts count.
    private var endedPlaces = Set<Int>()
    /// The REQs cut short by a relay that is counted (one that answered every REQ to
    /// its end; a relay let go, or one that failed, cuts nothing), in order.
    var cutAsks: [Int] { cutOldest.keys.sorted() }
    /// The same, each with the oldest second its last full page reached (the newest of them across counted relays):
    /// a look asks again `until` just before it to read past what filled the pages.
    var cutOldest: [Int: Int] {
        var all: [Int: Int] = [:]
        for place in endedPlaces { for (ask, oldest) in cutBy[place] ?? [:] { all[ask] = max(all[ask] ?? Int.min, oldest) } }
        // a drop wins over any later cut: the REQ is asked again from its start
        for place in endedPlaces { for ask in droppedBy[place] ?? [] { all[ask] = asks[ask].since } }
        // and so does a REQ asked from a resume point: a wrap sent since may sit above that point (Android reviewer on 76c4c26f)
        for place in endedPlaces { for ask in resumedBy[place] ?? [] { all[ask] = asks[ask].since } }
        return all
    }
    /// Whether what came back was cut short at any counted relay.
    var cutShort: Bool { !cutAsks.isEmpty }
    /// The relays of an every-relay inbox let go before they ended every REQ (a deadline, a CLOSED, a socket that failed or
    /// never opened): nothing they hold was read, so a look that ended without them is not whole (review of b4/connections, M2).
    private(set) var letGo = Set<Int>()
    /// Whether an every-relay look ended without every relay it opened: some relay was let go before its end.
    var endedShort: Bool { !letGo.isEmpty }
    /// The REQs each relay has answered to their end (EOSE, and no page left to ask), by the relay's place.
    private var finished: [Int: Set<Int>] = [:]
    /// Called once: for an inbox at every relay, when each relay it opened has
    /// answered every REQ to its end or failed, and at least one ended them; for
    /// a `oneRelay` inbox, when the relay listening has ended them.
    var onEnded: (() -> Void)?
    /// How many relays an every-relay inbox opened, and the places that have ended every REQ or been let go.
    private var opened = 0
    private var settled = Set<Int>()
    private var endedAll = false
    /// How long a `oneRelay` inbox waits for the relay it asked to end its next
    /// REQ, from the REQs going out and again from each EOSE, before it lets
    /// that relay go and asks the next (a relay that hangs). A test shortens it.
    var relayDeadline: TimeInterval = 30
    private var deadline: DispatchWorkItem?
    /// How long a `oneRelay` inbox gives the relay it asked, from its socket opening (the first REQ gone: the Tor connect
    /// and the handshake are not counted) and again from each page it ends (EOSE), to end its next one, whatever streams in
    /// meanwhile (Android review of round 2, LOW 1, RT-AND5's parity): anyone can make a real wrap, so a relay streaming
    /// them with no end would otherwise hold the read open for ever. An honest relay paging back through a large catch-up
    /// ends a page well inside it, and each page gives it the clock again. A test shortens it.
    var relayOverall: TimeInterval = 120
    private var overall: DispatchWorkItem?
    /// And the clock grows by a second for every this many bytes of real wraps read since it started (60 s per 2 MB): a
    /// relay steadily sending real wraps, however large, is not cut for being slow; junk grows nothing (round 3 review).
    var overallBytesPerSecond: Double = 2_000_000.0 / 60
    /// The most the clock grows: wraps whose id is their own cost a relay nothing to make, so bytes alone could hold the read
    /// for ever (round 4 review). Ten minutes past `relayOverall` for one page, whatever is read.
    var overallMostExtra: TimeInterval = 600
    /// The most one relay has in one listen, however it keeps the clocks above moving (a page of wraps it makes for nothing,
    /// ends sent now and then): from its socket opening, never started again (Android reviewer on 76c4c26f). A test shortens it.
    var relayMost: TimeInterval = 600
    private var most: DispatchWorkItem?
    /// The wrap ids each relay has sent in this listen, to tell a page of new wraps from one of wraps sent before; at most
    /// `idsHeldMost` (past it every wrap counts as new, and `relayMost` still bounds the relay).
    private var idsBy: [Int: Set<String>] = [:]
    static let idsHeldMost = 20_000
    /// The REQs each relay was asked from a resume point (`progress`): never heard whole there, and cut from their `since`.
    private var resumedBy: [Int: Set<Int>] = [:]
    private var overallStarted = Date()
    private var overallBytes = 0
    /// What the log calls this inbox. The request's keeps the words it always
    /// had; a till's says which, so four of them closing are not one line four times.
    let label: String
    /// The oldest wrap asked for, fixed when the inbox was made; nil for the
    /// request's own, which works its window out as it opens (`open`).
    private let since: Int?
    /// How many stored wraps a relay is asked for, and how many ids are held
    /// as opened before the set is emptied.
    private let limit: Int
    private let seenCap: Int
    /// How many pages one relay is asked for, back to `since` (1: one answer and no more).
    let pages: Int
    /// Per relay, by its place in `open`'s list: what the page being read has held,
    /// the oldest `created_at` in it, the `until` it was asked with, and how many
    /// pages have been asked. A test reads it; `took` writes it.
    struct Paging: Equatable {
        var count = 0
        var oldest = Int.max
        /// The newest `created_at` in the page being read: where it is the oldest too, the whole page sat in one second.
        var newest = Int.min
        var until: Int? = nil
        var asked = 1
        /// Wraps on this page that no earlier open had seen (`remembered`).
        var fresh = 0
        /// The oldest `created_at` among this page's real wraps (`movesTheDeadline`): how far back it was read (`progress`).
        var realOldest = Int.max
        /// Wraps on this page this relay had not sent before in this listen (`idsBy`): a page with none is no progress.
        var newHere = 0
    }
    /// Which page: the relay's place and the REQ's.
    struct PageKey: Hashable {
        let relay: Int
        let ask: Int
    }
    private(set) var paging: [PageKey: Paging] = [:]
    /// Where the next page's ask goes: the socket at that place, or a test's hand.
    var sendAsk: ((_ relay: Int, _ ask: String) -> Void)?

    /// nil when a key could not be made, which means secp256k1 is unavailable
    /// and nothing here could work anyway.
    init?(onPayment: @escaping (_ body: String) -> Void) {
        guard let s = try? NostrCrypto.newKey(), let p = try? NostrCrypto.publicKey(of: s) else { return nil }
        self.secrets = [NostrEvent.hex(p): s]
        self.pubkey = p
        self.onPayment = onPayment
        // a name for this subscription, unrelated to the key; `since` is worked out as it opens
        self.asks = [Ask(subscription: Self.newSubscription(), pubkeys: [p], since: 0)]
        self.oneRelay = false
        self.label = "nostr inbox"
        self.since = nil
        self.limit = 64
        self.seenCap = 128
        self.pages = 1
        self.mostOpen = Int.max
    }

    /// An inbox on a key that was made earlier and kept: a cashier code's,
    /// which lives as long as the code (three days, and a week after) so that a cashier's phone
    /// can deliver to it while this phone is off. Still never from the words,
    /// still one key per code, and thrown away with the code (`tillKeyDrop`);
    /// what it costs is that the relays can tell every payment taken on one
    /// code went to the same key.
    ///
    /// `since` is the caller's, because the window has to reach back to when
    /// the code was made and not to when this phone last woke: a payment
    /// published while it was off is waiting at the relays, backdated by
    /// NIP-59 up to two days before that. A whole shift can be waiting, so
    /// the relays are asked for more stored wraps than a request's inbox
    /// asks for, and more ids are held as opened, or one relay's copies would
    /// arrive again after the set was emptied.
    ///
    /// nil for a secret that is not a secp256k1 key.
    /// `pages`: how many answers of `limit` wraps one relay is asked for, each
    /// reaching back from the oldest wrap the last one held (`until`), until one
    /// holds fewer than `limit` or `since` is reached (the Ecash ID's, whose window
    /// is thirty-two days: FoxyBridge+CashuID.swift).
    init?(secret: [UInt8], since: Int, label: String, pages: Int = 1, onPayment: @escaping (_ body: String) -> Void) {
        guard secret.count == 32, let p = try? NostrCrypto.publicKey(of: secret) else { return nil }
        self.secrets = [NostrEvent.hex(p): secret]
        self.pubkey = p
        self.onPayment = onPayment
        self.asks = [Ask(subscription: Self.newSubscription(), pubkeys: [p], since: since)]
        self.oneRelay = false
        self.label = label
        self.since = since
        self.limit = 500
        self.seenCap = 4096
        self.pages = max(1, pages)
        self.mostOpen = Int.max
    }

    /// The Ecash ID's inbox: one REQ for each of `wanted`, every one naming
    /// exactly `askKeys` keys, its real ones and then fresh keys made for this
    /// REQ alone (real points, so nothing tells them apart), shuffled; a REQ
    /// with no real key is all filler. At one relay picked at random, the next
    /// tried only when it fails, drops the socket or refuses a REQ; `open`
    /// answers true only once that relay has answered every REQ to its end.
    /// Each REQ is read back page by page to its own `since`, as
    /// `init(secret:…)`'s. nil for a list with more keys in one REQ than
    /// `askKeys`, no real key at all, or a secret that is not a key. The
    /// secrets are copied; the caller wipes its own.
    /// `stablePads`: the filler keys are worked out from the REQ's own real keys
    /// (`stablePad`), not made fresh, so a relay asked again for the same set
    /// sees the same REQ and learns nothing by comparing two (the till's, whose
    /// set of codes is asked for on every wake). Their order is the same too.
    /// `mostOpen`: at most this many REQs open at once (`mostOpenAsks` for the Ecash ID's many), the rest sent in turn
    /// as each ends, in the order given. Each secret's ID (`Wanted.whose`) is handed to `onPaymentFrom`.
    /// `padSalt`: secret bytes the stable fillers are worked out from as well (the Ecash ID's: from its seed and the
    /// day), so a REQ with no real key is the same REQ again the same day and still one nobody else can work out. Without
    /// one such a REQ's fillers are fresh: from nothing secret they would be the same for everyone. Copied.
    init?(asks wanted: [Wanted], label: String, pages: Int = 1, everyRelay: Bool = false, stablePads: Bool = false,
          padSalt: [UInt8]? = nil, mostOpen: Int = Int.max,
          onPayment: @escaping (_ body: String) -> Void) {
        guard !wanted.isEmpty, wanted.contains(where: { !$0.secrets.isEmpty }),
              wanted.allSatisfy({ $0.secrets.count <= Self.askKeys }),
              wanted.allSatisfy({ $0.secrets.allSatisfy { $0.count == 32 } }) else { return nil }
        /* Only the REQs that go at once are built now (`mostOpen` of them); the rest when each is about to go (`built`). A
         * public key is a multiplication on the curve, and the week after a restore one listen is 2,816 REQs of 48 keys:
         * built here at once, on the main queue, that froze Foxy for ten seconds on a Mac (review of 2026-11-20). */
        let now = min(wanted.count, max(1, mostOpen))
        var made: [Ask] = []
        var held: [String: [UInt8]] = [:]
        var byKey: [String: Int] = [:]
        var later: [Int: Wanted] = [:]
        var keysByAsk: [Int: String] = [:]
        // (a copy of its own, not a second name for the caller's bytes: each side's wipe reaches its own, red team M9.3)
        var salt = padSalt.map { $0.withUnsafeBufferPointer { Array($0) } } ?? []
        for (at, one) in wanted.enumerated() {
            if at < now {
                guard let b = Self.build(one, stablePads: stablePads, salt: salt, at: at) else {
                    for k in Array(held.keys) { NUT13.wipe(&held[k]!) }
                    NUT13.wipe(&salt)
                    return nil
                }
                for (k, v) in b.held { held[k] = v }
                for (k, v) in b.byKey { byKey[k] = v }
                if let k = Self.progressKey(realKeys: Array(b.held.keys), since: one.since, until: one.until) { keysByAsk[at] = k }
                made.append(Ask(subscription: Self.newSubscription(), pubkeys: b.keys, since: one.since, until: one.until))
            } else {
                later[at] = one
                made.append(Ask(subscription: Self.newSubscription(), pubkeys: [], since: one.since, until: one.until))
            }
        }
        // the first real key of all: the one a request's nprofile names, and a test's
        guard let firstSecret = wanted.first(where: { !$0.secrets.isEmpty })?.secrets.first,
              let first = try? NostrCrypto.publicKey(of: firstSecret) else {
            for k in Array(held.keys) { NUT13.wipe(&held[k]!) }
            NUT13.wipe(&salt)
            return nil
        }
        self.padSalt = salt
        self.secrets = held
        self.whose = byKey
        self.unbuilt = later
        self.progressKeys = keysByAsk
        self.stablePads = stablePads
        self.pubkey = first
        self.onPayment = onPayment
        self.asks = made
        self.oneRelay = !everyRelay
        self.label = label
        self.since = made.map(\.since).min()
        self.limit = 500
        self.seenCap = 4096
        self.pages = max(1, pages)
        self.mostOpen = max(1, mostOpen)
    }

    /// The REQs not built yet, by their place in `asks`, with their secrets (copied; wiped once built, or at `close`).
    private var unbuilt: [Int: Wanted] = [:]
    /// REQs that went as filler alone because their keys could not be made: their ends hear nobody.
    private var unasked = Set<Int>()
    /// Whether every REQ went with its own keys: false once one went as filler alone (`unasked`), so a listen that ended is
    /// not taken for every ID in it heard (FoxyBridge+CashuID.swift answers the page 0, and the page asks those days again).
    var everyAskAsked: Bool { unasked.isEmpty }
    private var stablePads = false
    /// `init(asks:…)`'s `padSalt`, held for the REQs built later; wiped at `close`.
    private var padSalt: [UInt8] = []

    /// One REQ's keys from its secrets: the real ones' public halves, in order, then filler to `askKeys` (`stablePad`, or
    /// fresh), shuffled or sorted; with the secrets by key and whose each is. nil for a secret that is not a key.
    /// `salt` and `at` (the REQ's place) go into stable fillers' material, `salt` first: a REQ with no real key gets
    /// stable fillers only with a salt to make them from (red team EID-P3), and fresh ones without.
    private static func build(_ one: Wanted, stablePads: Bool, salt: [UInt8] = [], at: Int = 0)
        -> (keys: [[UInt8]], held: [String: [UInt8]], byKey: [String: Int])? {
        var keys: [[UInt8]] = []
        var held: [String: [UInt8]] = [:]
        var byKey: [String: Int] = [:]
        let fail = { () -> (keys: [[UInt8]], held: [String: [UInt8]], byKey: [String: Int])? in
            for k in Array(held.keys) { NUT13.wipe(&held[k]!) }
            return nil
        }
        for (at, secret) in one.secrets.enumerated() {
            guard secret.count == 32, let p = try? NostrCrypto.publicKey(of: secret) else { return fail() }
            held[NostrEvent.hex(p)] = secret
            if one.whose.indices.contains(at) { byKey[NostrEvent.hex(p)] = one.whose[at] }
            keys.append(p)
        }
        /* The REQ's own secrets, in their keys' order (the keys made above: a sort that worked each out again cost a
         * multiplication on the curve per comparison), after the salt where there is one: what its stable fillers are
         * worked out from (`stablePad`). A REQ with no real key adds its place, or every such REQ would be the same. */
        let stable = stablePads && !(one.secrets.isEmpty && salt.isEmpty)
        var material = [UInt8]()
        if stable {
            material.append(contentsOf: salt)
            /* With a salt, the REQ's own day after it, never the day it is asked on: a REQ for an earlier day asked again
             * the next day kept its real keys and took other fillers, and the two laid side by side showed a relay which
             * keys were real (review of lows-a, EID-P3). */
            if !salt.isEmpty {
                let day = one.since >= 0 ? one.since / 86_400 : 0
                withUnsafeBytes(of: UInt32(truncatingIfNeeded: day).bigEndian) { material.append(contentsOf: $0) }
            }
            for i in keys.indices.sorted(by: { NostrEvent.hex(keys[$0]) < NostrEvent.hex(keys[$1]) }) {
                material.append(contentsOf: one.secrets[i])
            }
            if one.secrets.isEmpty { withUnsafeBytes(of: UInt32(at).bigEndian) { material.append(contentsOf: $0) } }
        }
        defer { NUT13.wipe(&material) }
        var n = 0
        while keys.count < Self.askKeys {
            /* The filler's public key, its secret wiped where it was made: a stable one's key is the one worked out in
             * `stablePadKey`'s own check, not worked out a second time here (PERF-APP-05: it cost a multiplication on the
             * curve per filler, forty-seven a REQ). A fresh one is made straight into `pad` (a copy held beside it kept
             * the bytes the wipe below missed, red team M9.3). */
            var made: [UInt8]? = nil
            if stable {
                made = Self.stablePadKey(material, n)
            } else if var pad = try? NostrCrypto.newKey() {
                made = try? NostrCrypto.publicKey(of: pad)
                NUT13.wipe(&pad)
            }
            n += 1
            guard let p = made else {
                if stable, n < Self.askKeys * 4 { continue }
                return fail()
            }
            keys.append(p)
        }
        if stable { keys.sort { NostrEvent.hex($0) < NostrEvent.hex($1) } } else { keys.shuffle() }
        return (keys, held, byKey)
    }

    /// REQ `index`, built now if it was left for later: its keys worked out, its secrets held from here on. One whose
    /// secret is not a key (it never is: they are the seed's) goes as filler alone, and the log says so.
    private func built(_ index: Int) -> Ask {
        guard var one = unbuilt.removeValue(forKey: index) else { return asks[index] }
        defer { for i in one.secrets.indices { NUT13.wipe(&one.secrets[i]) } }
        let b = Self.build(one, stablePads: stablePads, salt: padSalt, at: index)
            ?? Self.build(Wanted(secrets: [], since: one.since, until: one.until), stablePads: false)
        if let b {
            if b.held.isEmpty && !one.secrets.isEmpty {
                // its keys were not asked: its end is no end for the IDs it was to carry (`onAskEnded` is not called)
                unasked.insert(index)
                print("[foxy] \(label): a REQ's keys could not be made; sent as filler, its IDs not heard")
            }
            for (k, v) in b.held { secrets[k] = v }
            for (k, v) in b.byKey { whose[k] = v }
            progressKeys[index] = Self.progressKey(realKeys: Array(b.held.keys), since: one.since, until: one.until)
            asks[index].pubkeys = b.keys
        }
        return asks[index]
    }

    /// (Build 34) The REQs at `places` of an inbox made with `init(asks: wanted, stablePads: true, padSalt: salt)`, as that
    /// inbox will send them: each one's `since` and its keys in the order sent, worked out by the same `build` the inbox
    /// runs. SOMETHING NEW's look keeps the next day's this way, made while the seed is in hand (CashuIDPeek.swift, review
    /// M1). nil if one cannot be made; the secrets made here are wiped, the caller wipes its own.
    static func stableREQs(_ wanted: [Wanted], salt: [UInt8], places: [Int]) -> [(since: Int, keys: [[UInt8]])]? {
        var out: [(since: Int, keys: [[UInt8]])] = []
        for at in places {
            guard wanted.indices.contains(at), wanted[at].secrets.count <= askKeys,
                  var b = build(wanted[at], stablePads: true, salt: salt, at: at) else { return nil }
            for k in Array(b.held.keys) { NUT13.wipe(&b.held[k]!) }
            out.append((wanted[at].since, b.keys))
        }
        return out
    }

    /// A filler key for a REQ whose real keys' secrets are `material` (concatenated, in their keys' order): the `n`th,
    /// as a secret, worked out from them (SHA-256 of a fixed label, the secrets and `n`), so the same set always has
    /// the same fillers, and nobody without those secrets can work them out. They were worked out from the public
    /// keys, and a relay holding one REQ could try each choice of keys as the real ones and find the choice whose
    /// filler is in the REQ (review 2 of b19/till, round 2, S1). Nobody holds these: no wrap is addressed to them but
    /// by chance. Nil for the rare hash that is not a key.
    static func stablePad(_ material: [UInt8], _ n: Int) -> [UInt8]? {
        var data = Data("foxy-inbox-pad-v2".utf8)
        data.append(contentsOf: material)
        withUnsafeBytes(of: UInt32(n).bigEndian) { data.append(contentsOf: $0) }
        var secret = [UInt8](SHA256.hash(data: data))
        data.resetBytes(in: 0..<data.count)
        if (try? NostrCrypto.publicKey(of: secret)) != nil { return secret }
        NUT13.wipe(&secret)
        return nil
    }

    /// The `n`th stable filler's x-only public key (`stablePad`'s secret, the same key), its secret wiped before this
    /// returns: the key its check worked out is the one kept, so a filler costs one multiplication on the curve, not two
    /// (PERF-APP-05), and its secret never leaves here (FOXY-LOW-37). Nil for the rare hash that is not a key.
    static func stablePadKey(_ material: [UInt8], _ n: Int) -> [UInt8]? {
        var data = Data("foxy-inbox-pad-v2".utf8)
        data.append(contentsOf: material)
        withUnsafeBytes(of: UInt32(n).bigEndian) { data.append(contentsOf: $0) }
        var secret = [UInt8](SHA256.hash(data: data))
        data.resetBytes(in: 0..<data.count)
        defer { NUT13.wipe(&secret) }
        return try? NostrCrypto.publicKey(of: secret)
    }

    /// A subscription's name: 16 hex characters, fresh for each REQ and unrelated to any key.
    private static func newSubscription() -> String {
        // never one fixed name for every subscription: the system's own generator where the key's fails (NOSTR-L2)
        NostrEvent.hex((try? NostrCrypto.newKey())?.prefix(8).map { $0 } ?? (0..<8).map { _ in UInt8.random(in: 0...255) })
    }

    /// The one relay a request names (Build 30, to make its code short enough for one still QR): the first of this inbox's
    /// relays that `RelayHealth` does not skip, else the first. The inbox itself still listens on all of `relays`, so a payer
    /// holding an older request that names three still reaches it.
    var hintRelay: String {
        let urls = Self.relays.prefix(Self.mostRelays).compactMap { URL(string: $0) }
        let listening = Set(live.compactMap { relayURLs[$0]?.absoluteString })
        let pick = urls.first { listening.contains($0.absoluteString) } ?? health.usable(Array(urls)).first
        return pick?.absoluteString ?? Self.relays.first ?? ""
    }

    /// What the payment request names: this inbox's key and one relay (`hintRelay`).
    var nprofile: String? {
        guard !closed else { return nil }
        return Bech32.nprofile(pubkey: pubkey, relays: hintRelay.isEmpty ? [] : [hintRelay])
    }

    /// Whether a relay is listening: one whose first REQ went (`live`). A socket still in its circuit and handshake is not: an
    /// inbox open "once a socket was made" had its nprofile handed out before any relay listened, and if every relay then failed,
    /// a payer's gift wrap went to a key nobody held any more (neon audit 2026-11-25, FOXY-HIGH-21, REL-CONN-26).
    var isOpen: Bool { !closed && !live.isEmpty }

    /// Its open answered true (a relay listened, so its nprofile was handed out), it asks again after a relay goes, and it is
    /// not closed: every relay in its wait to be asked again is no reason to wipe its key (B4-H04). Its wraps wait at the relays.
    var waitsForARelay: Bool { !closed && reconnects && !oneRelay && answeredOpen }
    private var answeredOpen = false

    /// The relays, by place, whose first REQ went and that are not let go since.
    private var live: Set<Int> = []

    /// Open a socket to each relay and ask it for gift wraps addressed to this
    /// key; or, for the Ecash ID's (`oneRelay`), to one relay picked at random,
    /// with every REQ. `done` with true once a relay is listening, false once
    /// none would.
    func open(_ done: @escaping (Bool) -> Void) {
        dispatchPrecondition(condition: .onQueue(.main))
        guard !closed else { done(false); return }
        // a listen of its own: what an earlier one of this inbox saw counts for nothing here (`firstFailed`)
        anyWent = false
        failedFirst = []
        // (less any relay skipped for now: `RelayHealth`)
        // (the relays this inbox listens on: `listenOn`; the Ecash ID's day inbox never one of `notListened`)
        let urls = health.usable(NostrDelivery.relays(Array(listenOn.prefix(Self.mostRelays))), wanted: oneRelay ? relaysWanted : 1)
        guard !urls.isEmpty else { done(false); return }

        /* Only gift wraps, and only ones addressed to this key.
         *
         * `since` has to cover the whole of NIP-59's backdating, not the
         * moment this inbox opened. A wrap's `created_at` is deliberately
         * random up to two days in the past (NostrEvent.backdated, and every
         * other wallet does the same) precisely so that it says nothing about
         * when the message was really sent. Asked for the last minute, a relay
         * quite correctly returned nothing, and a real 50 sat payment from
         * cashu.me was never delivered (found in the first end-to-end run).
         *
         * It stays bounded rather than being dropped altogether, because the
         * key in this filter is minutes old and has never been published
         * anywhere else: within this window there is nothing for a relay to
         * replay at us but the payment we are waiting for. A till's key was
         * shown as a QR code and is days old, so its window does hold
         * payments already taken, every time it opens: the page keeps the
         * proofs it has seen and takes each once (`_tillArrived`). */
        let backdating = 172_800                            // NIP-59's two days
        if self.since == nil, asks.count == 1 {
            let since = Int(Date().timeIntervalSince1970) - backdating - 3600
            asks[0] = Ask(subscription: asks[0].subscription, pubkeys: asks[0].pubkeys, since: since)
        }
        if sendAsk == nil {
            sendAsk = { [weak self] at, text in
                guard let self, !self.closed, let open = self.relaySockets[at] else { return }
                open.sendText(text) { [weak self] e in if e != nil { self?.sendFailed(open, relay: at) } }
            }
        }

        if reconnects, !oneRelay, routeObserver == nil {
            routeObserver = NotificationCenter.default.addObserver(forName: Self.routeOpened, object: nil, queue: .main) { [weak self] _ in
                self?.routeCameBack()
            }
        }
        if oneRelay {
            // (a skipped relay that `usable` made up is asked after every good one, as `RelayHealth.ordered`; the good ones in a
            // random order with the ones `avoid` names last, so a card's box-0 look keeps apart from its hand-off look's relay)
            order = Self.ordered(urls.filter { !health.skips($0) }, avoiding: avoid) + urls.filter { health.skips($0) }
            tried = 0
            answer = done
            tryNextRelay()
            return
        }

        var left = urls.count
        manyAnswer = done
        let report: (Bool) -> Void = { [weak self] ok in
            guard let self, !self.closed, let waiting = self.manyAnswer else { return }
            if ok { self.manyAnswer = nil; self.answeredOpen = true; waiting(true); return }
            left -= 1
            if left == 0 { self.manyAnswer = nil; waiting(false) }
        }
        opened = urls.count
        for (place, relay) in urls.enumerated() {
            start(relay, place: place, report: report)
        }
    }

    /// `open`'s answer while a `oneRelay` inbox has not yet had a relay listen.
    private var answer: ((Bool) -> Void)?
    /// `open`'s answer while no relay of every one asked has listened yet (not `oneRelay`).
    private var manyAnswer: ((Bool) -> Void)?

    /// The next relay of this listen's random order, on a circuit of its own;
    /// when every one has been tried, a listen still waiting is told none would.
    private func tryNextRelay() {
        guard !closed else { return }
        guard tried < order.count else {
            print("[foxy] \(label): no relay left to ask")
            let waiting = answer
            answer = nil
            // (a look that wanted more relays than would answer: true where one did, and `relaysEnded` says how many)
            waiting?(relaysEnded > 0)
            return
        }
        let place = tried
        tried += 1
        finished[place] = nil
        deadline?.cancel()
        overall?.cancel()
        most?.cancel()
        // the answer waits for every REQ's end (`took`); a relay whose first REQ did not go is passed over. The
        // deadline starts once that first REQ has gone (`start`): the circuit and the handshake are not counted
        start(order[place], place: place) { [weak self] ok in
            guard let self, !self.closed, !ok else { return }
            self.tryNextRelay()
        }
    }

    /// From now, `relayDeadline` for the relay at `place` to end its next REQ or
    /// send the next real wrap (kind 1059, its id its own: `movesTheDeadline`); past it, while the listen still waits for
    /// its answer, the relay is let go.
    private func armDeadline(_ place: Int) {
        deadline?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self, !self.closed, self.answer != nil, self.relaySockets[place] != nil else { return }
            print("[foxy] \(self.label): the relay did not end every REQ in time")
            self.relayLost(place)
        }
        deadline = work
        DispatchQueue.main.asyncAfter(deadline: .now() + relayDeadline, execute: work)
    }

    /// From now, `relayOverall` for the relay at `place` to end its next page; past it, while the listen still waits for its
    /// answer, the relay is let go, however many wraps it is sending.
    private func armMost(_ place: Int) {
        most?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self, !self.closed, self.answer != nil, self.relaySockets[place] != nil else { return }
            print("[foxy] \(self.label): the relay had its most for one listen")
            self.relayLost(place)
        }
        most = work
        DispatchQueue.main.asyncAfter(deadline: .now() + relayMost, execute: work)
    }

    private func armOverall(_ place: Int) {
        overallStarted = Date()
        overallBytes = 0
        scheduleOverall(place, after: relayOverall)
    }

    private func scheduleOverall(_ place: Int, after: TimeInterval) {
        overall?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self, !self.closed, self.answer != nil, self.relaySockets[place] != nil else { return }
            let allowed = self.relayOverall + min(self.overallMostExtra, Double(self.overallBytes) / self.overallBytesPerSecond)
            let spent = Date().timeIntervalSince(self.overallStarted)
            if spent + 0.001 < allowed { self.scheduleOverall(place, after: allowed - spent); return }
            print("[foxy] \(self.label): the relay did not end a page in time")
            self.relayLost(place)
        }
        overall = work
        DispatchQueue.main.asyncAfter(deadline: .now() + after, execute: work)
    }

    /// Whether a wrap starts the relay's deadline again: kind 1059 and its id its own, as only a real wrap is (one that opens
    /// for nobody here counts: the relay cannot know whose a wrap is). A junk EVENT line, or one naming another kind or an
    /// id not its own, is not the relay answering.
    static func movesTheDeadline(_ wrap: NostrEvent.Event) -> Bool {
        wrap.kind == 1059 && NostrEvent.withID(wrap).id == wrap.id
    }

    /// One relay: its socket, and every REQ on it. `report` once, with whether the first REQ went.
    /// `opening`: the listen's own first try at this relay, the only one `RelayHealth` counts; a reconnect (`redial`) is not.
    private func start(_ relay: URL, place: Int, opening: Bool = true, report: @escaping (Bool) -> Void) {
        guard let socket = connect(relay, MintCircuit.label(nil)) else {
            if !oneRelay { settled.insert(place); if !endedPlaces.contains(place) { letGo.insert(place) } }
            relayURLs[place] = relay
            DispatchQueue.main.async { [weak self] in self?.endedCheck(); report(false) }
            return
        }
        sockets.append(socket)
        relaySockets[place] = socket
        live.remove(place)
        relayURLs[place] = relay
        relayAddresses[place] = relay.absoluteString
        for index in asks.indices { paging[PageKey(relay: place, ask: index)] = Paging() }
        let first = min(asks.count, mostOpen)
        let texts = (0..<first).map { index -> String in
            let one = built(index)
            let until = untilFor(index, place: place)
            paging[PageKey(relay: place, ask: index)]?.until = until
            return Self.ask(subscription: one.subscription, pubkeys: one.pubkeys, since: one.since, until: until, limit: limit)
        }
        sentAsks[place] = first
        socket.sendText(texts[0]) { [weak self] error in
            DispatchQueue.main.async {
                guard let self, !self.closed else { return }
                if let error {
                    /* Given up for this listen, at once and once: the socket and
                     * its session are let go, nothing is asked of it again, and
                     * the other relays go on. A socket whose connection never
                     * opened fails its first send; when Tor could not reach the
                     * relay (nos.lol, whose host Tor's exits could not connect
                     * to), that failure reads "bad URL" (`whyNot`). */
                    print("[foxy] \(self.label): \(LogRedaction.host(relay.host)) \(Self.whyNot(error)); left for this listen")
                    if opening { self.firstFailed(relay) }
                    self.drop(socket, relay: place)
                    report(false)
                    return
                }
                if opening { self.firstWent(relay) } else { self.health.answered(relay) }
                // a REQ after the first that would not go is a relay gone mid-burst: let go as one (REL-CONN-01)
                for text in texts.dropFirst() { socket.sendText(text) { [weak self] e in if e != nil { self?.sendFailed(socket, relay: place) } } }
                if self.relaySockets[place] === socket { self.live.insert(place) }
                if self.oneRelay, self.answer != nil, self.relaySockets[place] === socket {
                    self.armDeadline(place)
                    self.armOverall(place)
                    self.armMost(place)
                }
                if self.relaySockets[place] === socket { self.armManyDeadline(place); self.upSince[place] = Date() }
                self.listen(on: socket, relay: place)
                report(true)
            }
        }
    }

    /// The REQ for gift wraps addressed to `pubkey`, from `since`, and up to
    /// `until` for a page after the first.
    static func ask(subscription: String, pubkey: [UInt8], since: Int, until: Int?, limit: Int) -> String {
        ask(subscription: subscription, pubkeys: [pubkey], since: since, until: until, limit: limit)
    }

    /// The same for several keys, in the order given.
    static func ask(subscription: String, pubkeys: [[UInt8]], since: Int, until: Int?, limit: Int) -> String {
        let upTo = until.map { ",\"until\":\($0)" } ?? ""
        let keys = pubkeys.map { "\"\(NostrEvent.hex($0))\"" }.joined(separator: ",")
        let filter = "{\"kinds\":[1059],\"#p\":[\(keys)],\"since\":\(since)\(upTo),\"limit\":\(limit)}"
        return "[\"REQ\",\"\(subscription)\",\(filter)]"
    }

    private var relaySockets: [Int: NostrRelaySocket] = [:]

    /* ---- reconnecting, and every relay's deadline (neon audit REL-CONN-03) ----
     *
     * An inbox at every relay (a request's, a till's) let a relay go for good when its socket ended or it sent CLOSED,
     * and once all had, it listened on nothing while its code stayed on screen. One that `reconnects` asks that relay
     * again: a while on, at random up to 2 s doubled with each try (a minute at most, the tries counted to six), on a
     * circuit of its own, the same REQs; the count starts again once that relay ends a REQ. A look at every relay that
     * reports its end (`onEnded`, the ANY WALLET keys', the copies') let one relay that never ended hold the end for ever:
     * each relay now has `relayDeadline` from its REQs going, and again from each end or real wrap, and `relayOverall`
     * in all, to end every REQ, or it is let go (settled, its cuts not counted). */
    /// Whether a relay let go is asked again (an inbox that listens for as long as it is open). Set before `open`.
    var reconnects = false
    /// The longest wait before asking a relay again, and the first's base.
    var reconnectMost: TimeInterval = 60
    var reconnectBase: TimeInterval = 2
    private var reconnectTries: [Int: Int] = [:]
    private var reconnectWork: [Int: DispatchWorkItem] = [:]
    private var relayURLs: [Int: URL] = [:]
    /// How many times a relay was asked again (a test reads it).
    private(set) var reconnected = 0
    private var manyDeadline: [Int: DispatchWorkItem] = [:]
    private var manyOverall: [Int: DispatchWorkItem] = [:]
    /// Whether this every-relay inbox gives each relay a deadline: one that reports its end and does not reconnect.
    private var everyRelayDeadlines: Bool { !oneRelay && !reconnects && onEnded != nil }

    /// The wait before asking a relay again after `tries` tries: at random up to `reconnectBase` doubled each try, at
    /// least a second, at most `reconnectMost` (full jitter: relays let go together are not asked again together).
    ///
    /// Past `longAfter` tries in a row, a relay that always fails waits five to ten minutes (`longWait`) between asks: a till
    /// open all day redialled a dead relay a thousand times (review of b4/connections, L3).
    static func reconnectWait(tries: Int, base: TimeInterval, most: TimeInterval) -> TimeInterval {
        if tries >= longAfter { return Double.random(in: longWait) }
        let cap = min(most, base * pow(2, Double(min(max(tries, 0), 6))))
        return max(1, Double.random(in: 0...max(0.001, cap)))
    }
    static let longAfter = 5
    static let longWait: ClosedRange<TimeInterval> = 300...600
    /// How long a relay's socket must have stayed up for its tries to start again when it goes (review of b4/connections,
    /// M3: an EOSE and then a CLOSED, over and over, kept them at the first wait).
    static let healthyFor: TimeInterval = 60
    private var upSince: [Int: Date] = [:]

    private func reconnectLater(_ place: Int) {
        guard reconnects, !oneRelay, !closed, let url = relayURLs[place], reconnectWork[place] == nil else { return }
        // a relay skipped for the run is not asked again, while another of this inbox's is not skipped (`RelayHealth`)
        if health.skips(url), relayURLs.values.contains(where: { !health.skips($0) }) { return }
        if let since = upSince.removeValue(forKey: place), Date().timeIntervalSince(since) >= Self.healthyFor {
            reconnectTries[place] = 0
        }
        let tries = reconnectTries[place, default: 0]
        reconnectTries[place] = tries + 1
        let wait = Self.reconnectWait(tries: tries, base: reconnectBase, most: reconnectMost)
        print("[foxy] \(label): a relay is asked again in \(Int(wait.rounded()))s")
        let work = DispatchWorkItem { [weak self] in self?.redial(place, url) }
        reconnectWork[place] = work
        DispatchQueue.main.asyncAfter(deadline: .now() + wait, execute: work)
    }

    private func redial(_ place: Int, _ url: URL) {
        guard !closed else { return }
        reconnectWork[place] = nil
        guard relaySockets[place] == nil else { return }
        reconnected += 1
        settled.remove(place)
        start(url, place: place, opening: false) { [weak self] ok in
            guard let self, !ok, !self.closed else { return }
            // (a socket that would not open was let go already, and asked again from there; one with no Tor at all here)
            if self.relaySockets[place] == nil { self.reconnectLater(place) }
        }
    }

    /// Posted on the main queue when the route opens (Tor up, or the network back with Tor up: TorService).
    static let routeOpened = Notification.Name("foxy.route.opened")
    /// Posted on the main queue when the phone moves to another network (Wi-Fi to cellular, another Wi-Fi, a VPN on or
    /// off: TorService `networkChanged`), and only then: `RelayHealth` starts again from none.
    static let networkMoved = Notification.Name("foxy.network.moved")
    /// Posted on the main queue when Foxy switches Tor's network off and on (TorService `nudge`), as it starts and once the
    /// network is back on: `RelayHealth` starts again from none, as the switch cut every socket a listen had.
    static let torRestarted = Notification.Name("foxy.tor.restarted")
    private var routeObserver: NSObjectProtocol?

    /// The route opened: every relay waiting to be asked again is asked now, its tries from the first (review of
    /// b4/connections, R2-L1: after a long outage a receive screen sat deaf in the five-to-ten-minute wait). One that still
    /// fails backs off again from there.
    func routeCameBack() {
        guard reconnects, !oneRelay, !closed else { return }
        for (place, work) in reconnectWork {
            work.cancel()
            reconnectTries[place] = 0
            guard let url = relayURLs[place] else { reconnectWork[place] = nil; continue }
            redial(place, url)
        }
    }

    /// `page`: a page has ended there, so its overall clock starts again too, as `armOverall` does for one relay.
    private func armManyDeadline(_ place: Int, page: Bool = false) {
        guard everyRelayDeadlines else { return }
        if page { manyOverall.removeValue(forKey: place)?.cancel() }
        manyDeadline[place]?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self, !self.closed, let socket = self.relaySockets[place] else { return }
            print("[foxy] \(self.label): a relay did not end its REQs in time; let go")
            self.drop(socket, relay: place)
        }
        manyDeadline[place] = work
        DispatchQueue.main.asyncAfter(deadline: .now() + relayDeadline, execute: work)
        if manyOverall[place] == nil {
            let all = DispatchWorkItem { [weak self] in
                guard let self, !self.closed, let socket = self.relaySockets[place] else { return }
                print("[foxy] \(self.label): a relay had its most to end its REQs; let go")
                self.drop(socket, relay: place)
            }
            manyOverall[place] = all
            DispatchQueue.main.asyncAfter(deadline: .now() + relayOverall, execute: all)
        }
    }

    private func endManyDeadline(_ place: Int) {
        manyDeadline.removeValue(forKey: place)?.cancel()
        manyOverall.removeValue(forKey: place)?.cancel()
    }

    /// How many relays this inbox still has a socket to. A test reads it.
    var relaysListening: Int { sockets.count }

    /// A line to a relay that would not go (the socket closed under it): that relay is let go, as a socket that ended is
    /// (`listen`). It was swallowed, and the REQs after the first could go missing with the relay counted as asked.
    private func sendFailed(_ socket: NostrRelaySocket, relay: Int) {
        DispatchQueue.main.async { [weak self] in
            guard let self, !self.closed, self.relaySockets[relay] === socket else { return }
            print("[foxy] \(self.label): a line to a relay would not go; that relay is let go")
            if self.oneRelay { self.relayLost(relay) } else { self.drop(socket, relay: relay) }
        }
    }

    /// Let go of one relay's socket for the rest of this listen.
    private func drop(_ socket: NostrRelaySocket, relay: Int) {
        socket.end()
        sockets.removeAll { $0 === socket }
        let was = relaySockets[relay] === socket
        if was { relaySockets[relay] = nil; live.remove(relay) }
        for key in paging.keys where key.relay == relay { paging[key] = nil }
        idsBy[relay] = nil
        endManyDeadline(relay)
        if !oneRelay {
            if !endedPlaces.contains(relay) { letGo.insert(relay) }
            settled.insert(relay)
            endedCheck()
        }
        // a listening inbox asks that relay again (REL-CONN-03)
        if was, !closed { reconnectLater(relay) }
    }

    /// An every-relay inbox's `onEnded`, once every relay it opened has ended or failed and one has ended.
    private func endedCheck() {
        guard !oneRelay, endedAll, opened > 0, settled.count >= opened, let ended = onEnded else { return }
        onEnded = nil
        ended()
    }

    /// A relay of a `oneRelay` inbox that was listening and is no longer
    /// (its socket ended, or it refused a REQ): let go, and the next one tried.
    private func relayLost(_ relay: Int) {
        guard oneRelay, !closed, let socket = relaySockets[relay] else { return }
        print("[foxy] \(label): the relay stopped answering; trying another")
        noteProgress(relay)
        drop(socket, relay: relay)
        tryNextRelay()
    }

    /// The second each REQ not yet ended at `relay` was read back to, kept for the next time that relay is asked it
    /// (`progress`): the oldest real wrap of the page being read, or where that page began. Never for a REQ this relay
    /// dropped a line of or cut short (`droppedBy`, `cutBy`): what it read is not whole, so one it had is let go too and the
    /// REQ is asked again from its own start (round 4 review).
    private func noteProgress(_ relay: Int) {
        guard let address = relayAddresses[relay] else { return }
        for index in asks.indices where index < (sentAsks[relay] ?? 0) && finished[relay]?.contains(index) != true {
            guard let key = progressKeys[index] else { continue }
            if droppedBy[relay]?.contains(index) == true || cutBy[relay]?[index] != nil {
                progress.clear(address + "|" + key)
                continue
            }
            guard let p = paging[PageKey(relay: relay, ask: index)] else { continue }
            let reached = min(p.realOldest, p.until ?? Int.max)
            guard reached != Int.max else { continue }
            progress.note(address + "|" + key, reached)
        }
    }

    /// Why a relay's socket failed, in words. URLSession reports a SOCKS
    /// proxy's refusal to connect, which is what Tor answers when no exit
    /// could reach the relay, as NSURLErrorBadURL: the address is fine, the
    /// relay could not be reached through Tor (NostrInboxTests proves the
    /// mapping against a proxy that refuses).
    static func whyNot(_ error: Error) -> String {
        let e = error as NSError
        if e.domain == NSURLErrorDomain, e.code == NSURLErrorBadURL {
            return "could not be reached through Tor (the proxy refused the connection)"
        }
        if e.domain == NSURLErrorDomain, e.code == NSURLErrorTimedOut {
            return "did not answer through Tor in time"
        }
        return "failed: \(e.localizedDescription)"
    }

    /// The relay at `relay` said EOSE to the REQ at `ask`: when the page it
    /// just sent was full and reached back no further than that REQ's `since`,
    /// the next page is asked for, up to before its oldest wrap (the same second
    /// once more, if a whole page sat in it), at most `pages` in all. Returns
    /// the ask sent, for a test.
    @discardableResult
    func pageEnded(relay: Int, ask index: Int = 0) -> String? {
        let key = PageKey(relay: relay, ask: index)
        guard relay >= 0, asks.indices.contains(index), var p = paging[key] else { return nil }
        defer { paging[key] = p }
        let full = p.count >= limit
        let oldest = p.oldest
        let since = asks[index].since
        let fresh = p.fresh
        p.count = 0
        let newest = p.newest
        p.oldest = Int.max
        p.fresh = 0
        p.newest = Int.min
        p.realOldest = Int.max
        p.newHere = 0
        guard full else { return nil }
        /* A full page that is not read to its end is a cut answer, and the look says so (`cutBy`): with no page left to
         * ask, and also where the relay's ceiling was filled by wraps too large to read (`took` counts them, but they say
         * no second), by a page whose wraps all sat in one second (stepped past below: what else sat in it is not read), or
         * by one that reached `since` itself. Each was taken for the whole answer, and the Ecash ID's listen marked every ID
         * of that REQ heard (red team M9.1, EID-S4). Where several cut one REQ, the newest second counts: a look asked
         * again `until` it reads past all of them. */
        let cut: (Int) -> Void = { at in self.cutBy[relay, default: [:]][index] = max(self.cutBy[relay]?[index] ?? Int.min, at) }
        guard oldest != Int.max, oldest > since else { cut(oldest == Int.max ? since : oldest); return nil }
        let sameSecond = newest == oldest || (p.until.map { oldest >= $0 } ?? false)
        if sameSecond { cut(oldest) }
        guard p.asked < pages else { cut(oldest); return nil }
        // a page that opened nothing new since an earlier open is the end of what there is to read back (`remembered`)
        if remembered != nil, fresh == 0 {
            print("[foxy] \(label): a page brought nothing new; not asking further back")
            return nil
        }
        // and no more than the budget from one relay in one open (`eventBudget`)
        if let budget = eventBudget, (eventsBy[relay] ?? 0) >= budget {
            print("[foxy] \(label): \(budget) wraps from one relay this open; not asking further back")
            return nil
        }
        // a page whose wraps all sat in one second is asked past it, or the same page comes back for ever
        /* (a page whose wraps all sat in one second, the first page's too, is asked past that second: asked again `until` it, the same
         * page would come back, as a relay can be asked no finer than a second) */
        let until = sameSecond ? oldest - 1 : oldest
        guard until > since else { return nil }
        p.until = until
        p.asked += 1
        let next = Self.ask(subscription: asks[index].subscription, pubkeys: asks[index].pubkeys, since: since, until: until, limit: limit)
        sendAsk?(relay, next)
        return next
    }

    /// Whether a NOTICE from `relay` is its answer to a CLOSE this inbox sent there: it names one of the REQs this inbox
    /// closed, or it came within `closeAnswerSeconds` of the last CLOSE. Relays word these as they like ("subscription
    /// closed", "CLOSE: no such subscription"), so the words are not read beyond a subscription's name.
    private func noticeAnswersClose(_ parts: [Any], relay: Int) -> Bool {
        guard let at = closeSentAt[relay] else { return false }
        let text = parts.count >= 2 ? String(describing: parts[1]) : ""
        if let mine = closedByUs[relay], mine.contains(where: { text.contains($0) }) { return true }
        return Date().timeIntervalSince(at) < Self.closeAnswerSeconds
    }

    /// The first this many REQs of `asks` stay open once they end, whatever waits (the Ecash ID's today's keys, sent first:
    /// CashuID.listenAsks, Build 30): they listen on for a payment made while Foxy is in front. At most half of `mostOpen`,
    /// so the REQs that wait still go, the rest of the slots in turn. Set before `open`.
    var stayOpen = 0
    /// `stayOpen`, held to half of `mostOpen` (none where only one REQ may be open).
    var keptOpen: Int { mostOpen >= 2 ? min(max(0, stayOpen), mostOpen / 2) : 0 }

    /// While REQs wait their turn at `relay` (`mostOpen`), the one that just ended is closed and the next goes. One
    /// that ends when nothing waits stays open: the last ones sent are the ones that listen on; and so does one of the
    /// first `keptOpen`, which frees no slot.
    private func sendNextAsk(after index: Int, relay: Int) {
        let sent = sentAsks[relay] ?? asks.count
        guard sent < asks.count, relaySockets[relay] != nil else { return }
        if index < keptOpen { return }
        sentAsks[relay] = sent + 1
        let next = built(sent)
        closedByUs[relay, default: []].insert(asks[index].subscription)
        closeSentAt[relay] = Date()
        sendAsk?(relay, "[\"CLOSE\",\"\(asks[index].subscription)\"]")
        let until = untilFor(sent, place: relay)
        paging[PageKey(relay: relay, ask: sent)]?.until = until
        sendAsk?(relay, Self.ask(subscription: next.subscription, pubkeys: next.pubkeys, since: next.since, until: until, limit: limit))
    }

    /// Read from one relay until it stops or this inbox closes.
    private func listen(on socket: NostrRelaySocket, relay: Int) {
        socket.receiveText { [weak self] result in
            guard let self else { return }
            guard case .success(let text) = result else {
                // a dead socket is done, and let go: never opened again in this listen; the ID's moves to another relay
                DispatchQueue.main.async {
                    guard !self.closed else { return }
                    if self.oneRelay, self.relaySockets[relay] === socket {
                        self.relayLost(relay)
                    } else {
                        self.drop(socket, relay: relay)
                    }
                }
                return
            }
            /* The next line is asked for only once this one is handled (red team 2026-11-24 RT-X2c): with the main queue busy,
             * at most one line per socket waits for it, not every line the relay can stream in meanwhile. A wrap is opened
             * off main, and the next line asked for once it is handed on (`took`'s `then`). */
            DispatchQueue.main.async {
                self.took(text, relay: relay) { self.listen(on: socket, relay: relay) }
            }
        }
    }

    /// At most this many EVENT lines are handled in one second from one relay (B3 audit): a hostile relay streaming wraps
    /// cannot keep the main queue busy opening them, nor use up an honest relay's allowance. A page of 500 fits. A line
    /// over the allowance is dropped, with one log line a second, and its REQ at that relay is marked dropped
    /// (`droppedBy`, asked again from its `since`), so it is never counted as ended whole, its IDs are never heard, and it is asked again.
    var mostEventsPerSecond = 3_000
    /// The clock the cap reads, in seconds: a test's own where it needs one.
    var secondsNow: () -> TimeInterval = { Date().timeIntervalSince1970 }
    private var eventSecond: [Int: Int] = [:]
    private var eventsThisSecond: [Int: Int] = [:]
    private var droppedThisSecond: [Int: Int] = [:]

    /// Whether a line is an EVENT line: its first element, whatever whitespace comes before it.
    static func isEventLine(_ text: String) -> Bool {
        var it = text.utf8.makeIterator()
        var seenOpen = false
        var quoted: [UInt8] = []
        while let c = it.next() {
            if c == 0x20 || c == 0x09 || c == 0x0A || c == 0x0D { continue }
            if !seenOpen { guard c == 0x5B else { return false }; seenOpen = true; continue }
            quoted.append(c)
            if quoted.count == 7 { return quoted == Array("\"EVENT\"".utf8) }
        }
        return false
    }

    /// Whether this EVENT line from `relay` is within the second's allowance; counts it. A line over it is dropped and
    /// its REQ marked cut.
    private func withinEventAllowance(_ text: String, relay: Int) -> Bool {
        let second = Int(secondsNow())
        if eventSecond[relay] != second {
            if let n = droppedThisSecond[relay], n > 0 { print("[foxy] \(label): \(n) events over the per-second cap were dropped") }
            eventSecond[relay] = second
            eventsThisSecond[relay] = 0
            droppedThisSecond[relay] = 0
        }
        eventsThisSecond[relay, default: 0] += 1
        guard eventsThisSecond[relay, default: 0] > mostEventsPerSecond else { return true }
        droppedThisSecond[relay, default: 0] += 1
        if relay >= 0 {
            // the REQ the line answered, or every REQ of this relay where that cannot be told: not read whole
            let named = Self.eventSubscription(text).flatMap { sub in asks.firstIndex(where: { $0.subscription == sub }) }
            droppedBy[relay, default: []].formUnion(named.map { [$0] } ?? Array(asks.indices))
        }
        return false
    }

    /// A line from `relay` dropped that cannot be told to one REQ: every REQ at that relay is marked dropped (`droppedBy`),
    /// never heard there and asked again from its `since`, as a line over the cap whose REQ cannot be told is.
    private func droppedAll(_ relay: Int, why: String) {
        guard relay >= 0 else { return }
        if droppedBy[relay]?.count != asks.count { print("[foxy] \(label): \(why) was dropped; every REQ at that relay is asked again") }
        droppedBy[relay, default: []].formUnion(asks.indices)
    }

    /// One line from a relay. `["EVENT", <sub>, <event>]` is the only kind that
    /// carries anything; an EOSE for one of this inbox's subscriptions may ask
    /// for the next page (`pageEnded`); a CLOSED for one moves the Ecash ID's
    /// inbox to another relay; everything else (NOTICE, AUTH) is ignored.
    /// `relay`: the relay's place in `open`'s list, -1 where no page is followed.
    ///
    /// `then`, where given (a relay's own socket, `listen`): called once the line is handled, and a wrap to open is opened
    /// off the main queue (`opening`, PERF-APP-05: two signature checks, two shared secrets and two decryptions a wrap, on
    /// the main queue a hundred milliseconds and more for a page of them), then handed on, back on main. Without it (the
    /// tests' own calls) a wrap is opened here and handed on before this returns, as before.
    func took(_ text: String, relay: Int = -1, then: (() -> Void)? = nil) {
        dispatchPrecondition(condition: .onQueue(.main))
        var handedOff = false
        defer { if !handedOff { then?() } }
        guard !closed else { return }
        let counted = Self.isEventLine(text)
        if counted, !withinEventAllowance(text, relay: relay) { return }
        if text.utf8.count > Self.largestPayment, !counted {
            /* Too large to read and not a literal ["EVENT": it may be an EVENT spelled with an escape, which the cap did not count
             * and whose page cannot be told (red team 2026-11-24 RT-X2b). Every REQ at this relay is cut: asked again. */
            droppedAll(relay, why: "a line too large to read that is not a plain EVENT")
            return
        }
        if text.utf8.count > Self.largestPayment {
            /* Too large to read, but the relay's limit counted it: so does its page. One such wrap and the limit less one of
             * small ones read as a page not full, and the answer as whole (red team EID-S4). */
            if relay >= 0, pages > 1, let sub = Self.eventSubscription(text),
               let index = asks.firstIndex(where: { $0.subscription == sub }) {
                let key = PageKey(relay: relay, ask: index)
                var p = paging[key] ?? Paging()
                p.count += 1
                paging[key] = p
                eventsBy[relay, default: 0] += 1
            }
            return
        }
        guard let data = text.data(using: .utf8),
              let parts = (try? JSONSerialization.jsonObject(with: data)) as? [Any] else { return }
        /* An EVENT the cap did not count: its name spelled with an escape ("\u0045VENT"), which no honest relay writes. It would
         * be opened past the per-second cap (red team 2026-11-24 RT-X2a): dropped, and every REQ at this relay cut. */
        if (parts.first as? String) == "EVENT", !counted {
            droppedAll(relay, why: "an EVENT spelled with an escape")
            return
        }
        // a NOTICE while the Ecash ID's listen waits for its REQs' ends is a refusal (a relay over its limits says so)
        if (parts.first as? String) == "NOTICE", relay >= 0, noticeAnswersClose(parts, relay: relay) { return }
        if (parts.first as? String) == "NOTICE", oneRelay, relay >= 0, answer != nil, relaySockets[relay] != nil {
            print("[foxy] \(label): the relay sent a notice before ending every REQ; trying another")
            relayLost(relay)
            return
        }
        guard parts.count >= 2, let sub = parts[1] as? String,
              let index = asks.firstIndex(where: { $0.subscription == sub }) else { return }
        if (parts[0] as? String) == "EOSE" {
            // an end for a REQ this relay was not sent yet is no end
            if relay >= 0, index >= (sentAsks[relay] ?? asks.count) { return }
            // nor is a second end for a REQ this relay has ended: it moves no clock (Android reviewer on 76c4c26f)
            if relay >= 0, finished[relay]?.contains(index) == true { return }
            let heldNew = (paging[PageKey(relay: relay, ask: index)]?.newHere ?? 0) > 0
            let more = pages > 1 ? pageEnded(relay: relay, ask: index) : nil
            guard relay >= 0, relaySockets[relay] != nil else { return }
            // a relay that ends a REQ is answering: its clock starts again (its tries start again only once it has stayed a
            // while, `reconnectLater`: an end and then a CLOSED, over and over, is not a relay answering)
            if manyDeadline[relay] != nil { armManyDeadline(relay, page: true) }
            // the clocks start again for a page of wraps this relay had not sent before, or the REQ's own end; a page of wraps
            // it already sent, with another page asked, is no progress
            if oneRelay, answer != nil, heldNew || more == nil { armDeadline(relay); armOverall(relay) }
            guard more == nil else { return }
            guard finished[relay, default: []].insert(index).inserted else { return }
            if oneRelay, let address = relayAddresses[relay], let key = progressKeys[index] { progress.clear(address + "|" + key) }
            /* A REQ is heard once `relaysWanted` relays have each ended it whole: never where this relay cut it short (its
             * day is asked again), and not at the first relay where more are wanted (red team M9.1, EID-S3, EID-S4). */
            if oneRelay, !unasked.contains(index), cutBy[relay]?[index] == nil, droppedBy[relay]?.contains(index) != true,
               resumedBy[relay]?.contains(index) != true {
                endedWhole[index, default: 0] += 1
                if endedWhole[index] == relaysWanted { onAskEnded?(index) }
            }
            sendNextAsk(after: index, relay: relay)
            guard finished[relay]?.count == asks.count else { return }
            if oneRelay {
                relaysEnded += 1
                endedPlaces.insert(relay)
                // (more relays wanted, and one left to ask: this one is let go and the next asked the same)
                if answer != nil, relaysEnded < relaysWanted, tried < order.count, let socket = relaySockets[relay] {
                    deadline?.cancel()
                    deadline = nil
                    overall?.cancel()
                    overall = nil
                    most?.cancel()
                    most = nil
                    drop(socket, relay: relay)
                    tryNextRelay()
                    return
                }
                if let ended = onEnded { onEnded = nil; ended() }
            } else {
                endedAll = true
                endedPlaces.insert(relay)
                letGo.remove(relay)
                settled.insert(relay)
                endManyDeadline(relay)
                endedCheck()
            }
            if oneRelay, let waiting = answer {
                deadline?.cancel()
                deadline = nil
                overall?.cancel()
                overall = nil
                most?.cancel()
                most = nil
                answer = nil
                waiting(true)
            }
            return
        }
        if (parts[0] as? String) == "CLOSED" {
            // the answer to this inbox's own CLOSE, or a CLOSED for a REQ this relay was not sent: nothing refused
            if relay >= 0, closedByUs[relay]?.contains(sub) == true || index >= (sentAsks[relay] ?? asks.count) { return }
            /* A relay that closed one of this inbox's REQs is listening for nothing on it: let go (and asked again, where this
             * inbox reconnects). An every-relay inbox kept the socket with no REQ on it, and never heard its end (REL-CONN-03). */
            if relay >= 0, oneRelay { relayLost(relay) }
            else if relay >= 0, let socket = relaySockets[relay] {
                print("[foxy] \(label): a relay closed a REQ; let go")
                drop(socket, relay: relay)
            }
            return
        }
        // (read from the line's own parse: written out and read again, each EVENT was read twice, PERF-APP-05)
        guard parts.count >= 3, (parts[0] as? String) == "EVENT",
              let object = parts[2] as? [String: Any],
              let wrap = NostrEvent.parse(object: object) else { return }
        // a real wrap streaming in is the relay answering: the deadline starts again (any EVENT line did, so junk held the
        // read open: Android review of round 2, LOW 1); the overall clock does not (`relayOverall`)
        let real = Self.movesTheDeadline(wrap)
        if oneRelay, relay >= 0, answer != nil, relaySockets[relay] != nil, real {
            armDeadline(relay)
            overallBytes += text.utf8.count
        }
        if !oneRelay, relay >= 0, real, manyDeadline[relay] != nil { armManyDeadline(relay) }
        // counted for the page whether or not it opens: the relay's limit counts every wrap it sends (and a one-relay inbox's
        // page of one keeps how far back it was read too, for `progress`)
        if relay >= 0, pages > 1 || oneRelay {
            let key = PageKey(relay: relay, ask: index)
            var p = paging[key] ?? Paging()
            p.count += 1
            p.oldest = min(p.oldest, wrap.createdAt)
            p.newest = max(p.newest, wrap.createdAt)
            if real { p.realOldest = min(p.realOldest, wrap.createdAt) }
            if (idsBy[relay]?.count ?? 0) >= Self.idsHeldMost || idsBy[relay, default: []].insert(wrap.id).inserted { p.newHere += 1 }
            paging[key] = p
            /* An honest page ends at its limit; one past it is a relay holding the read with wraps it makes for nothing
             * (round 4 review): let go, as a relay that hangs is. */
            if oneRelay, p.count > limit, answer != nil, relaySockets[relay] != nil {
                print("[foxy] \(label): the relay sent more than a page without ending it; trying another")
                relayLost(relay)
                return
            }
        }
        if relay >= 0 { eventsBy[relay, default: 0] += 1 }
        /* Not seen on any page of an earlier open, whether it opens or not: this page was worth reading, and the next
         * may be too (`pageEnded`). Only paging reads it; what opens is handed on each open as before. */
        if let r = remembered, !wrap.id.isEmpty, !r.has(wrap.id) {
            r.add(wrap.id)
            if relay >= 0, pages > 1 {
                let pk = PageKey(relay: relay, ask: index)
                var p = paging[pk] ?? Paging()
                p.fresh += 1
                paging[pk] = p
            }
        }

        /* (Build 34 audit M11) Only a wrap that is the event its id names: a relay could send a made-up event under a genuine
         * wrap's id, p-tagged to one of these keys, and the genuine one would then never be told as new. (Outside audit #3,
         * iOS LOW) Its signature checked too (`verified`: the id, then BIP-340): the id covers every field but the signature,
         * so a relay could send the genuine fields under a signature that is not, which `unwrap` refuses, and the wrap was
         * told read though it never opened. */
        if let onWrapRead, !wrap.id.isEmpty,
           let p = wrap.tags.first(where: { $0.count >= 2 && $0[0] == "p" })?[1].lowercased(), secrets[p] != nil,
           NostrEvent.verified(wrap) {
            onWrapRead(wrap.id)
        }

        // every relay sends the same wrap, and the payer sent it to all of them:
        // one that has opened is not opened again. An id is remembered only
        // once its wrap has opened and checked out, so that a relay sending a
        // wrap that only claims the id (the id is not checked until `unwrap`)
        // cannot make the genuine one from every other relay drop as a copy.
        guard !wrap.id.isEmpty, !seen.contains(wrap.id) else { return }
        // and one the page has handled already, on an earlier open (`skipWraps`): counted for its page above, not read again
        guard !skipWraps.contains(wrap.id) else { return }

        // the key the wrap names; an inbox of one key tries that key whatever it names
        let named = wrap.tags.first { $0.count >= 2 && $0[0] == "p" }?[1].lowercased()
        let key = named.flatMap({ secrets[$0] != nil ? $0 : nil }) ?? (secrets.count == 1 ? secrets.keys.first : nil)
        guard let key, let secret = secrets[key] else { return }
        if let then {
            /* Opened on `opening`, with a copy of the key's secret wiped there once used; then, on main, handed on only if
             * the inbox is still open, the key not let go meanwhile (`forget`), and no relay's copy of the same wrap opened
             * first. The relay's next line is read only after this one is handed on (`then`), so one wrap at a time is
             * waiting per socket, as before (red team RT-X2c). */
            handedOff = true
            var copy = secret
            Self.opening.async { [weak self] in
                let rumor = NostrEvent.unwrap(wrap, to: copy)
                NUT13.wipe(&copy)
                DispatchQueue.main.async {
                    defer { then() }
                    guard let self, !self.closed, self.secrets[key] != nil, !self.seen.contains(wrap.id) else { return }
                    self.opened(rumor, wrap: wrap, key: key, named: named)
                }
            }
            return
        }
        opened(NostrEvent.unwrap(wrap, to: secret), wrap: wrap, key: key, named: named)
    }

    /// (Build 34, wake-collect) Wraps SOMETHING NEW's look was sent in the background and kept sealed (SomethingNew
    /// `takeHeld`), opened now, before any relay is asked: each goes through `took` as a line of this inbox's first REQ, with
    /// no relay and no page, so it is opened, checked and handed on exactly as a relay's would be, once (`seen`); one to a
    /// key this inbox does not hold is passed over, and a relay sends it again later as always. Opened off the main queue
    /// (`opening`, as a relay's are), one after another; `done` on main once every one is handed on or passed over.
    /// How many were given to it.
    /// `done(taken)`: the ids of the wraps this inbox opened or holds the key of (handed on now, or before); only those may
    /// be let go of by the caller (review L2). None where the inbox is closed.
    @discardableResult
    func takeKept(_ events: [String], done: ((_ taken: Set<String>) -> Void)? = nil) -> Int {
        dispatchPrecondition(condition: .onQueue(.main))
        guard !closed, let sub = asks.first?.subscription else { done?([]); return 0 }
        let list = Array(events.prefix(64)).filter { $0.utf8.count <= Self.largestPayment }
        var taken = Set<String>()
        func next(_ i: Int) {
            guard i < list.count, !closed else { done?(taken); return }
            let line = "[\"EVENT\",\"\(sub)\",\(list[i])]"
            let wrap = (try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [Any]).flatMap { $0.count >= 3 ? $0[2] as? [String: Any] : nil }
                .flatMap { NostrEvent.parse(object: $0) }
            took(line, then: {
                if let wrap, self.seen.contains(wrap.id) || self.skipWraps.contains(wrap.id) { taken.insert(wrap.id) }
                next(i + 1)
            })
        }
        next(0)
        return list.count
    }

    /// Where a relay's wraps are opened (`took`'s `then`): one queue for every inbox, one wrap after another.
    static let opening = DispatchQueue(label: "foxy.nostr.opening", qos: .userInitiated)

    /// A wrap opened (`rumor`, nil where it did not open or check out): remembered, and its payment handed on. On main.
    private func opened(_ rumor: NostrEvent.Event?, wrap: NostrEvent.Event, key: String, named: String?) {
        dispatchPrecondition(condition: .onQueue(.main))
        guard let rumor else {
            #if DEBUG
            print("[foxy] \(label): a wrap did not open, or did not check out")
            #endif
            return
        }
        seen.insert(wrap.id)
        seenOrder.append(wrap.id)
        if seenOrder.count > seenCap { seen.remove(seenOrder.removeFirst()) }
        print("[foxy] \(label): a payment arrived")
        if let to = onPaymentTo {
            to(rumor.content, key)
        } else if let withWrap = onPaymentWrap, let index = named.flatMap({ whose[$0] }) {
            withWrap(rumor.content, index, wrap.id)
        } else if let from = onPaymentFrom, let index = named.flatMap({ whose[$0] }) {
            from(rumor.content, index)
        } else {
            onPayment(rumor.content)
        }
    }

    /// Lets go of the secret of one key, by its x-only public half in hex (a till code thrown away,
    /// FoxyBridge+Till.swift `TillInboxes.drop`): nothing addressed to it opens here from now on. The REQs on the air
    /// still name the key until the inbox is opened again. Whether this inbox held it.
    @discardableResult
    func forget(_ key: String) -> Bool {
        dispatchPrecondition(condition: .onQueue(.main))
        let hex = key.lowercased()
        // (taken out of the table first: the bytes in hand are then the only copy, and the wipe reaches them)
        guard var secret = secrets.removeValue(forKey: hex) else { return false }
        NUT13.wipe(&secret)
        whose[hex] = nil
        return true
    }

    /// Whether this inbox holds the secret of a key, by its x-only public half in hex. A test reads it.
    func holds(_ key: String) -> Bool { secrets[key.lowercased()] != nil }

    /// The subscription an `["EVENT", <sub>, …]` names, read from its first bytes alone: for a line too large to parse.
    static func eventSubscription(_ text: String) -> String? {
        let head = String(decoding: Array(text.utf8.prefix(200)), as: UTF8.self)
        guard let re = try? NSRegularExpression(pattern: "^\\s*\\[\\s*\"EVENT\"\\s*,\\s*\"([0-9A-Za-z_-]{1,64})\""),
              let m = re.firstMatch(in: head, range: NSRange(head.startIndex..., in: head)),
              let r = Range(m.range(at: 1), in: head) else { return nil }
        return String(head[r])
    }

    /// End the keys and the sockets. The relays keep whatever they were given;
    /// nothing here can take that back, which is the part of this transport the
    /// onion does not have.
    func close() {
        guard !closed else { return }
        closed = true
        for socket in sockets { socket.end() }
        sockets.removeAll()
        relaySockets.removeAll()
        live.removeAll()
        sendAsk = nil
        /* an open still waiting is answered no, once, and on the next turn, when its caller has let go of this inbox: a
         * second open while the first one's relays were still being asked left the first call unanswered (red team
         * 2026-11-23) */
        let waiting = answer ?? manyAnswer
        answer = nil
        manyAnswer = nil
        if let waiting { DispatchQueue.main.async { waiting(false) } }
        onEnded = nil
        onAskEnded = nil
        onPaymentFrom = nil
        whose.removeAll()
        deadline?.cancel()
        deadline = nil
        overall?.cancel()
        overall = nil
        most?.cancel()
        most = nil
        reconnectWork.values.forEach { $0.cancel() }
        reconnectWork.removeAll()
        if let o = routeObserver { NotificationCenter.default.removeObserver(o); routeObserver = nil }
        manyDeadline.values.forEach { $0.cancel() }
        manyDeadline.removeAll()
        manyOverall.values.forEach { $0.cancel() }
        manyOverall.removeAll()
        seen.removeAll()
        seenOrder.removeAll()
        for key in Array(secrets.keys) { NUT13.wipe(&secrets[key]!) }
        for at in Array(unbuilt.keys) { for i in unbuilt[at]!.secrets.indices { NUT13.wipe(&unbuilt[at]!.secrets[i]) } }
        unbuilt.removeAll()
        secrets.removeAll()
        NUT13.wipe(&padSalt)
        print("[foxy] \(label) closed")
    }

    /* And the keys it was handed, wiped as `close` wipes them, however it ends: an inbox let go without a close kept them in
     * freed memory (red team FSV-L1). */
    deinit {
        if let o = routeObserver { NotificationCenter.default.removeObserver(o) }
        if !closed { sockets.forEach { $0.end() } }
        for key in Array(secrets.keys) { NUT13.wipe(&secrets[key]!) }
        for at in Array(unbuilt.keys) { for i in unbuilt[at]!.secrets.indices { NUT13.wipe(&unbuilt[at]!.secrets[i]) } }
    }
}

/// One relay's socket, as NostrInbox uses it: send a line, read a line, let go.
protocol NostrRelaySocket: AnyObject {
    func sendText(_ text: String, _ done: @escaping (Error?) -> Void)
    func receiveText(_ done: @escaping (Swift.Result<String, Error>) -> Void)
    func end()
}

/// The real one: a websocket over Tor and the session made for it alone, kept alive by a ping (`RelayKeepalive`).
final class URLSessionRelaySocket: NostrRelaySocket {
    let task: URLSessionWebSocketTask
    let session: URLSession
    private var keepalive: RelayKeepalive?
    init(task: URLSessionWebSocketTask, session: URLSession,
         pingEvery: ClosedRange<TimeInterval> = RelayKeepalive.every, pongWithin: TimeInterval = RelayKeepalive.pongWithin) {
        self.task = task
        self.session = session
        let keep = RelayKeepalive(every: pingEvery, pongWithin: pongWithin, ping: { [weak task] answered in
            guard let task else { answered(URLError(.cancelled)); return }
            task.sendPing(pongReceiveHandler: answered)
        }, lost: { [weak task] in
            // the read waiting on it fails, and the inbox lets the relay go as for any dead socket
            task?.cancel(with: .goingAway, reason: nil)
        })
        keepalive = keep
        keep.start()
    }
    func sendText(_ text: String, _ done: @escaping (Error?) -> Void) { task.send(.string(text), completionHandler: done) }
    func receiveText(_ done: @escaping (Swift.Result<String, Error>) -> Void) {
        task.receive { result in
            switch result {
            case .failure(let error): done(.failure(error))
            case .success(.string(let s)): done(.success(s))
            case .success(.data(let d)): done(.success(String(decoding: d, as: UTF8.self)))
            case .success: done(.success(""))
            }
        }
    }
    func end() {
        keepalive?.stop()
        task.cancel(with: .goingAway, reason: nil)
        session.invalidateAndCancel()
    }
}

/// The callers waiting on one inbox open (`openNostrInbox`): owned by that open, so a slot replaced by a later open never takes them
/// with it, and answered once, when that open lands (review of b32/ios-native, R5). Main queue.
final class NostrOpenWaiters {
    private var list: [(String?) -> Void]
    init(_ first: @escaping (String?) -> Void) { list = [first] }
    func add(_ one: @escaping (String?) -> Void) { list.append(one) }
    /// Every caller, once: a second take is empty.
    func take() -> [(String?) -> Void] { defer { list = [] }; return list }
}

/// The Nostr inboxes a Receive screen has finished with that still listen for their hold (FoxyBridge+Delivery.swift,
/// `handleInboxClose`, REL-CONN-27): at most `most`, the oldest closed first, so a page that opens and closes over and over holds
/// no more than a few relays' sockets.
enum NostrRetiring {
    static let most = 3

    /// `list` with `item` last, and the oldest beyond `most` handed to `closing` and left out.
    static func adding<T: AnyObject>(_ item: T, to list: [T], closing: (T) -> Void) -> [T] {
        var out = list.filter { $0 !== item } + [item]
        while out.count > most { closing(out.removeFirst()) }
        return out
    }
}

/// A relay socket's keepalive: a ping every 22 to 28 s (at random, so two sockets' pings do not line up), and the socket
/// let go when its pong has not come in 15 s or the ping fails (neon audit REL-CONN-01). A relay socket sent nothing
/// once its REQs had gone, so a socket on a circuit that died stayed "open" with nothing coming. The pongs are traffic
/// too, so an idle limit (`socketIdle`) is not reached while the relay answers.
final class RelayKeepalive {
    static let every: ClosedRange<TimeInterval> = 22...28
    static let pongWithin: TimeInterval = 15
    /// A relay socket's session's idle limit (TorService.webSocketSession): no frame for this long, pongs included, and the
    /// socket is cut. Longer than a ping and its pong's wait together.
    static let socketIdle: TimeInterval = 45

    private let every: ClosedRange<TimeInterval>
    private let pongWithin: TimeInterval
    private let ping: (@escaping (Error?) -> Void) -> Void
    private let lost: () -> Void
    private let queue = DispatchQueue(label: "foxy.relay.keepalive")
    private var next: DispatchWorkItem?
    private var stopped = false
    /// How many pings went (a test reads it).
    private(set) var pings = 0

    init(every: ClosedRange<TimeInterval>, pongWithin: TimeInterval,
         ping: @escaping (@escaping (Error?) -> Void) -> Void, lost: @escaping () -> Void) {
        self.every = every
        self.pongWithin = pongWithin
        self.ping = ping
        self.lost = lost
    }

    func start() { queue.async { self.schedule() } }

    func stop() {
        queue.async {
            self.stopped = true
            self.next?.cancel()
            self.next = nil
        }
    }

    private func schedule() {
        guard !stopped else { return }
        let work = DispatchWorkItem { [weak self] in self?.beat() }
        next = work
        queue.asyncAfter(deadline: .now() + Double.random(in: every), execute: work)
    }

    private func beat() {
        guard !stopped else { return }
        pings += 1
        var answered = false
        let late = DispatchWorkItem { [weak self] in
            guard let self, !self.stopped, !answered else { return }
            self.fail()
        }
        queue.asyncAfter(deadline: .now() + pongWithin, execute: late)
        ping { [weak self] error in
            self?.queue.async {
                guard let self, !self.stopped, !answered else { return }
                answered = true
                late.cancel()
                if error != nil { self.fail() } else { self.schedule() }
            }
        }
    }

    private func fail() {
        stopped = true
        next?.cancel()
        next = nil
        lost()
    }
}
