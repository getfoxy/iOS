import Foundation

/// A card held to the phone, on its way to the page: one message, kept until the page
/// can take it, and told once.
///
/// iOS hands the app the card's address (CardAddress) and nothing else, and the app
/// passes on that a card was tapped. The page decides what to do with it, by what is
/// on its screen (build/app/26f-flashcard.js, `cardTapRule`); this only gets the
/// message there, and it must not do it too early or twice:
///
///  - Kept. The address often arrives before the page can take it: a launch from the
///    banner brings it before the page has even loaded. It waits, and is told when
///    the page is up.
///  - Not under a cover. While the launch image or the app-switcher cover is over the
///    page, nobody is looking at it.
///  - Not before the return is told. When Foxy comes back from the background the page
///    raises its lock on hearing so (`_resumed`), and a card heard of before that
///    would find no lock to wait behind. After a trip to the background nothing is
///    told until the return has been (`cameBack`).
///  - Asked again. A page that has loaded has not booted, and it has no way to say it
///    is ready: its answer is the only sign, so the question is asked every
///    `retryAfter` until the answer is yes. It is given up `lapse` after the address
///    arrived, so a phone that is opened by hand much later is never sent to a card.
///  - Once. Addresses that arrive while one waits are the same tap, and a yes ends
///    it. iOS can hand SwiftUI one address in more than one way.
///
/// The page is told a fixed message (CardAddress.pageCall), or, for a Cashu Card 2.3 whose
/// tag rotates, one of three fixed messages naming its route (CardTag: set-up, one of this
/// phone's cards by its key, or someone else's card). Nothing else of the address is here,
/// and nothing of it, nor the route, is logged. Main thread only.
///
/// An arrival. A person without Foxy who taps a card is sent to get it; once it is
/// installed they tap the card again, and that address opens a Foxy that has no wallet
/// yet. The first run (the words, what to hold) goes on as ever, and the card's screen
/// is what follows it. So on a first run (`firstRun`: no seed when Foxy started, said by
/// the launch) the address is not a tap but an arrival, `Arrival`, a named kind and a
/// code: kept here for as long as Foxy runs (in memory only), and asked of the page
/// (`askArrival`, `Arrival.pageCall`) every `arrivalEvery` while the page answers "keep",
/// so a page loaded again during the set-up has it too. The page opens it when home is
/// first reached and answers "shown"; "over" is a page whose first run was over before
/// the arrival came, and the arrival is then what it would have been on any other run
/// (`arrivalFallbacks`: a card's is a tap). Either answer ends the first run here. Off a
/// first run nothing of this is used and a card's address is a tap, as it always was.
/// The card's kind is this file's; a build can read other addresses as kinds of its
/// own (`arrivalReaders`, `arrive`).
struct Arrival: Equatable {
    /// What arrived, in lower-case letters: "card", or a kind a build adds.
    let kind: String
    /// What came with it, letters and digits only; "" for none.
    let code: String

    init?(kind: String, code: String = "") {
        let lower = Set("abcdefghijklmnopqrstuvwxyz")
        let plain = Set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")
        guard (1...16).contains(kind.count), kind.allSatisfy({ lower.contains($0) }),
              code.count <= 32, code.allSatisfy({ plain.contains($0) }) else { return nil }
        self.kind = kind
        self.code = code
    }

    static let card = Arrival(kind: "card")!

    /// What the page is asked: the kind and the code, both checked above to need no quoting.
    /// The answer is the page's "keep", "shown" or "over"; nothing, until the page has put
    /// `_arrived` on its wallet.
    var pageCall: String {
        "window.FoxyWallet && window.FoxyWallet._arrived && window.FoxyWallet._arrived('\(kind)', '\(code)')"
    }
}

final class CardTapDelivery {
    static let shared = CardTapDelivery()

    /// How long after the address arrived a tap is still told.
    static let lapse: TimeInterval = 60
    /// How long between one question to the page and the next.
    static let retryAfter: TimeInterval = 0.3
    /// How often an arrival the page keeps is asked about again, and how long one is kept at most.
    static let arrivalEvery: TimeInterval = 0.5
    static let arrivalLapse: TimeInterval = 30 * 60

    /// Asks the page, and calls back with whether it took the message. The web view's
    /// controller sets it (FoxyWebView.swift).
    var tell: ((@escaping (Bool) -> Void) -> Void)?
    // the clock, the timer and the log, replaceable so FoxyTests can run them by hand
    var now: () -> Date = { Date() }
    var wait: (TimeInterval, @escaping () -> Void) -> Void = { seconds, run in
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: run)
    }
    var say: (String) -> Void = { print("[foxy] card tap: " + $0) }

    /// When the tap that has not been told yet arrived, or nil.
    private(set) var since: Date?
    private var asking = false
    /// Which page a question went to: a page gone takes its unanswered questions with it (`pageGone`), and an answer from it
    /// that comes later moves nothing (REL-CONN-13).
    private var generation = 0
    private var loaded = false
    private var covered = true
    private var returning = false

    /// Whether Foxy started with no wallet: set by the launch, ended by the page's answer
    /// to an arrival.
    var firstRun = false
    /// Asks the page about an arrival, and calls back with its answer (nil for none). The
    /// web view's controller sets it (FoxyWebView.swift).
    var askArrival: ((Arrival, @escaping (String?) -> Void) -> Void)?
    /// Addresses other than the card's, read as arrivals by a build that has them; read
    /// only on a first run.
    var arrivalReaders: [(URL) -> Arrival?] = []
    /// What an arrival is on a run whose first run was over, by kind. The card's is a tap.
    var arrivalFallbacks: [String: (Arrival) -> Void] = [:]
    /// The arrival the page has not shown yet, and when it came.
    private(set) var arrival: Arrival?
    private var arrivalSince: Date?
    private var askingArrival = false

    /// What the page says of the cards MY CARDS lists as this phone's now, for a rotating tag's check (CardTag).
    enum OwnedKeys: Equatable {
        /// The page cannot say yet (not loaded, not booted, the lock not decided): asked again.
        case notYet
        /// The page could not read its list: the address is the plain one, today's tap.
        case unknown
        /// The cards' keys, newest seen first.
        case keys([String])
    }

    /// What the page is asked for the cards' keys (`ownedKeys`).
    static let keysCall = "window.FoxyWallet && window.FoxyWallet._cardTagKeys && window.FoxyWallet._cardTagKeys()"

    /// The page's answer to `keysCall`: JSON text, a list of the cards' keys; anything that is not text is not yet, and text
    /// that is not a list of text (or is longer than any list of cards could be) is unknown.
    static func keys(fromPage answer: Any?) -> OwnedKeys {
        guard let text = answer as? String else { return .notYet }
        guard text.utf8.count <= 65_536, let data = text.data(using: .utf8),
              let list = (try? JSONSerialization.jsonObject(with: data)) as? [Any] else { return .unknown }
        let keys = list.compactMap { $0 as? String }
        return keys.count == list.count ? .keys(keys) : .unknown
    }

    /// Asks the page which cards MY CARDS lists as this phone's now (`keysCall`). Asked only for a tagged address, off a first
    /// run, and only once the page can be asked, so a launch from the banner is checked against this phone's cards and not
    /// against none. The web view's controller sets it; with none, a tagged address is the plain one.
    var ownedKeys: ((@escaping (OwnedKeys) -> Void) -> Void)?
    /// Those cards, each with its c, for the check: the controller reads them from the keychain by name (CardSecrets.forTag),
    /// never the seed's item; none by default.
    var ownedCards: ([String]) -> CardTag.Mine = { _ in CardTag.Mine(owned: [], unsure: false) }
    /// Where `ownedCards` runs: off the main queue, up to one keychain read a card, and only its answer back on the main
    /// queue (PERF-CARD-11). Replaceable so FoxyTests can run it by hand.
    var offMain: (@escaping () -> CardTag.Mine, @escaping (CardTag.Mine) -> Void) -> Void = { read, back in
        DispatchQueue.global(qos: .userInitiated).async {
            let mine = read()
            DispatchQueue.main.async { back(mine) }
        }
    }
    /// The card's address not yet read for its route, in memory only, until the page is first asked.
    private var unread: URL?
    /// Where the address waiting to be told sends the person (CardTag.Route): a hint for the
    /// first screen, and nothing more. Back to plain once told or given up.
    private(set) var route: CardTag.Route = .plain
    /// What the page is told for the address waiting: CardAddress.pageCall for a plain one.
    var pageCall: String { CardTag.pageCall(route) }

    /// An address arrived, by whichever way iOS delivered it. Anything but the card's own is
    /// dropped without a word, except on a first run, where a build's own readers may know it.
    /// The card's own is read for its route (CardTag) off a first run; on a first run it is the
    /// arrival it always was, whatever its fragment, and its address is kept unread: a page whose
    /// first run was over ("over") is told it as the tap it then is, its route read then.
    func received(_ url: URL?) {
        if CardAddress.isCard(url) {
            unread = url
            route = .plain
            if !arrive(.card) { cardTapped() }
            return
        }
        guard firstRun, let url else { return }
        for read in arrivalReaders {
            if let found = read(url) { arrive(found); return }
        }
    }

    /// An arrival, kept for the end of the first run: true when it was, false when this is
    /// not a first run and the caller does what it always did.
    @discardableResult
    func arrive(_ found: Arrival) -> Bool {
        guard firstRun else { return false }
        if arrival == nil { say("an arrival was kept for the end of the first run") }
        arrival = found
        arrivalSince = now()
        attemptArrival()
        return true
    }

    /// A card was tapped. Addresses while one waits are the same tap, and a later one
    /// renews how long it waits.
    func cardTapped() {
        if since == nil { say("a card's address arrived") }
        since = now()
        attempt()
    }

    /// The page has finished loading. It has not necessarily booted: the question is
    /// asked, and asked again, until it answers yes.
    func pageLoaded() {
        loaded = true
        attempt()
        attemptArrival()
    }

    /// The page says it can take a tap now (`cardTapReady`): asked at once, and a question out that answers no is asked again
    /// at once rather than after `retryAfter`, which stays only for a page that never says (PERF-CARD-13). Nothing gets past
    /// the cover or a return not yet told (`ready`).
    func pageReady() {
        readyMeanwhile = asking
        attempt()
        attemptArrival()
    }
    /// The page said it was ready while a question to it was out (`pageReady`).
    private var readyMeanwhile = false

    /// The page is gone (its process ended) and is being loaded again.
    /// A question still out to it never answers: asked again of the next page, not waited on for good (REL-CONN-13).
    func pageGone() {
        loaded = false
        asking = false
        askingArrival = false
        generation += 1
    }

    /// The launch image or the app-switcher cover went up or came down.
    func coverChanged(up: Bool) {
        covered = up
        if !up { attempt(); attemptArrival() }
    }

    /// Foxy went to the background: nothing is told until it is back and the page has
    /// been told so.
    func wentToBackground() {
        returning = true
    }

    /// Foxy is back and the page has been told it is (`_resumed`).
    func cameBack() {
        returning = false
        attempt()
        attemptArrival()
    }

    /// Whether the page may be asked now.
    var ready: Bool { loaded && !covered && !returning }

    private func attemptArrival() {
        guard let found = arrival, let began = arrivalSince else { return }
        if now().timeIntervalSince(began) >= Self.arrivalLapse {
            arrival = nil
            arrivalSince = nil
            if since == nil { unread = nil }
            say("an arrival given up, the first run did not reach home within half an hour")
            return
        }
        guard ready, !askingArrival, let askArrival else { return }
        askingArrival = true
        let asked = generation
        askArrival(found) { [weak self] answer in
            guard let self, self.generation == asked else { return }
            self.askingArrival = false
            // another arrived while the page was asked: that one is asked about now
            guard self.arrival == found else { self.attemptArrival(); return }
            switch answer {
            case "shown":
                self.arrival = nil
                self.arrivalSince = nil
                self.firstRun = false
                // the page opened the card's screen itself: its address is not told as a tap after it
                if found == .card, self.since == nil { self.unread = nil }
                self.say("the page showed the arrival")
            case "over":
                self.arrival = nil
                self.arrivalSince = nil
                self.firstRun = false
                self.say("the first run was over before the arrival came")
                if found == .card { self.cardTapped() } else { self.arrivalFallbacks[found.kind]?(found) }
            default:
                self.wait(Self.arrivalEvery) { [weak self] in self?.attemptArrival() }
            }
        }
    }

    private func attempt() {
        guard let began = since else { return }
        if now().timeIntervalSince(began) >= Self.lapse {
            since = nil
            unread = nil
            route = .plain
            say("given up, the page did not take it within a minute")
            return
        }
        guard ready, !asking, let tell else { return }
        if let url = unread {
            if case .tagged = CardTag.shape(of: url), let ownedKeys {
                // which cards are this phone's now is the page's to say: asked, then this is tried again
                asking = true
                let asked = generation
                ownedKeys { [weak self] answer in
                    guard let self, self.generation == asked else { return }
                    self.asking = false
                    guard self.since != nil else { return }
                    // another address came while the page was asked: that one is read instead
                    guard self.unread == url else { self.attempt(); return }
                    switch answer {
                    case .notYet:
                        self.wait(Self.retryAfter) { [weak self] in self?.attempt() }
                        return
                    case .unknown:
                        self.unread = nil
                        self.route = .plain
                    case .keys(let keys):
                        // the cards' secrets read off the main queue, the route back on it (PERF-CARD-11)
                        let read = self.ownedCards
                        self.asking = true
                        self.offMain({ read(keys) }) { [weak self] mine in
                            /* The page gone while the cards were read (`pageGone`, REL-CONN-13): the address is still unread, so
                             * the next page is asked of it afresh, and this answer, of a question that page never had, moves nothing.
                             * Left as it was, `pageGone` had cleared `asking`, so a new page was told the address with no route
                             * while this read was out, and this answer then cleared that telling's `asking` and told it twice. */
                            guard let self, self.generation == asked else { return }
                            self.asking = false
                            guard self.since != nil else { return }
                            // another address came while the cards were read: that one is read instead
                            guard self.unread == url else { self.attempt(); return }
                            self.unread = nil
                            self.route = CardTag.route(url, mine: { mine })
                            self.attempt()
                        }
                        return
                    }
                    self.attempt()
                }
                return
            }
            unread = nil
            // plain, new, or a tagged address with nobody to ask which cards are this phone's: never somebody else's
            route = CardTag.route(url, mine: { CardTag.Mine(owned: [], unsure: true) })
        }
        asking = true
        let asked = generation
        tell { [weak self] taken in
            guard let self, self.generation == asked else { return }
            self.asking = false
            guard self.since != nil else { return }
            if taken {
                self.since = nil
                // an address that came while this one was told is the same tap: nothing of it is kept
                self.unread = nil
                self.route = .plain
                self.say("told the page")
                return
            }
            // the page said it was ready while this was out: asked again now, not on the clock
            if self.readyMeanwhile { self.readyMeanwhile = false; self.attempt(); return }
            self.wait(Self.retryAfter) { [weak self] in self?.attempt() }
        }
    }
}
