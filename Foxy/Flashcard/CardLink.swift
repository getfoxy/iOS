import Foundation
#if targetEnvironment(simulator)
import Network
#else
import CoreNFC
import UIKit
#endif

/* One tap of a card: the phone's NFC session, and the card found in it.
 *
 * The page asks for a session (`cardBegin`), talks to the card through it one
 * command at a time (`cardSend`), may change the one line of text on the
 * phone's sheet (`cardSay`), and closes it (`cardEnd`). FoxyBridge+Flashcard
 * holds one of these for as long as that lasts and reads every command before
 * it is carried (CardGate).
 *
 * What is carried is not kept and not logged. One of the commands is the
 * card's PIN. (A test build times each command, and keeps its instruction,
 * first parameter, status word and time, never its data: CardTimes.swift.)
 *
 * `CardReader` is the link the bridge builds: NFC on a phone, and in the
 * simulator, which has no NFC, a stand-in that reaches a card running on the
 * Mac (the last part of this file). The page cannot tell which it has. */

/// Why a session ended without a card, in words the page reads
/// (`cardSession` in build/wallet/21a-flashcard.js tells them apart).
enum CardLinkError: Error, Equatable {
    /// This phone cannot read a card at all, or this build may not.
    case unavailable
    /// The sheet was dismissed.
    case cancelled
    /// Nobody held a card up in time.
    case timedOut
    /// The card left, or the session ended under it.
    case lost
    /// iOS ended the sheet for a reason that is not the person's own dismissal.
    case interrupted
    /// A wait for a card that a later look for the card took the place of: the session goes on (REL-CONN-42).
    case superseded

    var words: String {
        switch self {
        case .unavailable: return "NFC is not available on this phone"
        case .cancelled: return "the session was cancelled"
        case .timedOut: return "the session timed out"
        case .lost: return "the tag was lost"
        case .interrupted: return "the session was interrupted"
        // its own words: the page keeps its sheet up for the look that took this one's place (review of b4/radio L3)
        case .superseded: return "a newer look for the card took this one's place"
        }
    }
}

#if targetEnvironment(simulator)
typealias CardReader = SimCardLink
#else
typealias CardReader = NFCCardLink

final class NFCCardLink: NSObject, NFCTagReaderSessionDelegate {
    static var available: Bool { NFCTagReaderSession.readingAvailable }

    private var session: NFCTagReaderSession?
    private var card: NFCISO7816Tag?
    private var found: ((CardLinkError?) -> Void)?
    /* The reader's own queue: what the card says arrives here, not on the main queue under the page's drawing, and a batch
     * goes on from here to its next command with no trip to the main queue between (PERF-CARD-08). Everything this link keeps
     * is still read and written on the main queue: the delegate's calls go there first. */
    private static let queue = DispatchQueue(label: "foxy.card.nfc", qos: .userInitiated)
    /// Which look a connect and a batch belong to (FOXY-HIGH-22).
    private let look = CardLook()
    /// The answers still owed to the page for commands out to the card: said lost when the session ends under them.
    private var pending: [CardOnce<(Data?, CardLinkError?)>] = []
    /// Told once, when the session has gone for any reason.
    var onGone: (() -> Void)?
    /// Told as the session goes on, so Foxy's own screen behind the sheet can
    /// show what the sheet shows: (stage, text), where the stage is one of
    /// CardGate.stages.
    var onProgress: ((String, String) -> Void)?
    /// How long the sheet took and the card was held (SheetClock): one line a sheet, in a test build only.
    private static let clocked = FieldLog.channel != "App Store"
    private var clock = SheetClock()
    /* The link kept from `end` until iOS says the sheet has gone. The session's delegate is weak and the bridge lets go of the link
     * once it has ended it, so the link was gone before `didInvalidateWithError` came: no "[card] sheet: ended" and no sheet line
     * for any sheet the page closed itself (an iPhone 17, 2026-11-21). Let go in the delegate, or after `keptFor` seconds with the
     * line written "gone not seen". Nothing the page is told, nor when, depends on it: the bridge's closures ask for the link in hand. */
    private var kept: NFCCardLink?
    private var ends = 0
    private static let keptFor: Double = 6
    /// The sheet's line, written once whichever way the sheet ended (SheetClock `take`).
    private func writeClock(why: String? = nil, seen: Bool = true) {
        guard Self.clocked, let line = clock.take(why: why, seen: seen) else { return }
        print(line)
    }
    deinit {
        // (a sheet on the clock whose end nobody wrote: said, not lost)
        if Self.clocked, let line = clock.take(why: "link let go", seen: false) { print(line) }
    }

    /// Open the sheet with `text` on it. `found(nil)` when a card is there to
    /// talk to; `found(why)` when the session ended first.
    func begin(text: String, found: @escaping (CardLinkError?) -> Void) {
        look.next()
        self.found = found
        opening = text
        refusals = 0
        // (a sheet before this one on the same link whose end was never seen is written first)
        writeClock(why: "a new sheet opened", seen: false)
        if Self.clocked { clock.open() }
        openWhenFree()
    }

    /* The sheet opened once the last one has gone (`SheetOpening`): at once when nothing is going down, with no trip through
     * the main queue. Said with how long it waited, so a phone's log shows whether the change sheet is still refused. */
    private static var opening = SheetOpening()
    private static var waitingForGone: [() -> Void] = []
    private static func now() -> Double { Double(DispatchTime.now().uptimeNanoseconds) / 1e9 }
    private static let putAway = "Foxy was put away"
    private func openWhenFree() {
        let asked = Self.now()
        var heard: Double?
        var away: NSObjectProtocol?
        let once = CardOnce<String> { [weak self] how in
            if let away { NotificationCenter.default.removeObserver(away) }
            guard let self, self.found != nil, self.session == nil else { return }
            print("[card] sheet: waited \(Int(((Self.now() - asked) * 1000).rounded())) ms for the last sheet to go (\(how))")
            guard how != Self.putAway else {
                // Foxy put away while it waited: ended as an open sheet is (`wentAway`), never opened for a page no longer asking
                self.end(error: nil, text: nil, reason: .interrupted)
                let gone = self.onGone
                self.onGone = nil
                gone?()
                return
            }
            self.open()
        }
        let wait = Self.opening.wait(at: asked)
        if wait != .now {
            away = NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
                once.settle(Self.putAway)
            }
        }
        switch wait {
        case .now: open()
        case .after(let s):
            DispatchQueue.main.asyncAfter(deadline: .now() + s) { once.settle("its end was heard before") }
        case .untilGone(let left):
            Self.waitingForGone.append {
                heard = Self.now()
                DispatchQueue.main.asyncAfter(deadline: .now() + SheetOpening.settle) {
                    once.settle("its end came \(Int(((heard ?? asked) - asked) * 1000)) ms in")
                }
            }
            // the cap only for an end never heard: one heard opens the full settle after it, whatever the cap (`SheetOpening.opensAt`)
            DispatchQueue.main.asyncAfter(deadline: .now() + left) { if heard == nil { once.settle("its end never came: the cap") } }
        }
    }

    /* A sheet iOS refuses as it opens is opened again, a moment later, up to
     * three times. iOS ends a new session at once ("Session invalidated
     * unexpectedly", "System resource unavailable") while the last one is
     * still going down, and that refusal was shown to the person as a card to
     * press. Only before the sheet has become active: a sheet that was up and
     * then ended is the person's doing, or iOS's minute. */
    private var opening = ""
    private var refusals = 0
    private var active = false
    private func open() {
        guard NFCTagReaderSession.readingAvailable,
              let session = NFCTagReaderSession(pollingOption: [.iso14443], delegate: self, queue: Self.queue) else {
            let tell = found
            found = nil
            tell?(.unavailable)
            return
        }
        self.session = session
        active = false
        session.alertMessage = FoxyLang.t(opening)
        Self.openLink = self
        /* Foxy put away with the sheet still waiting for a card: the wait ends here. iOS has let go of the sheet by
         * then, at times with no word to the delegate, and a page left waiting on it ran to its own timeout with
         * CANCEL under a sheet that was no longer there. */
        NotificationCenter.default.addObserver(self, selector: #selector(wentAway), name: UIApplication.didEnterBackgroundNotification, object: nil)
        // said, so a sheet that sees no card leaves a trace: one did, for twenty seconds, with nothing in the diary
        print("[card] sheet: open")
        session.begin()
    }

    /// The card left part way through: the sheet stays up with `text` on it and
    /// looks for the card again; `found(nil)` when it is back, `found(why)` when
    /// the session ends first. A new sheet opened a moment after the last was
    /// refused by iOS while the last still showed "card disconnected" ("Session
    /// invalidated unexpectedly"), and the person was shown a card to press
    /// where they should have seen a sheet to tap.
    func again(text: String, found: @escaping (CardLinkError?) -> Void) {
        guard let session else { found(.cancelled); return }
        card = nil
        // a connect or a batch of the last look is not this one's (FOXY-HIGH-22)
        look.next()
        // a command still out to the last card is answered lost now, not after its 10 s wait (B4-H02)
        settlePending()
        // a wait this one takes the place of is answered, not left for ever (REL-CONN-42)
        if let older = self.found { self.found = nil; older(.superseded) }
        self.found = found
        Self.show(text, on: session)
        print("[card] sheet: looking for the card again")
        if Self.clocked { clock.lookedAgain() }
        session.restartPolling()
    }

    /// A test build's measure of each command (CardTimes): told on the main queue, before `done`, with the command, the answer (nil
    /// where the card left) and the seconds the tag took, timed on the queue iOS answers on. nil in a shipped build: nothing is timed.
    var timed: ((Data, Data?, Double) -> Void)?

    /// One command, and the card's answer with its two status bytes on the end.
    func send(_ apdu: Data, done: @escaping (Data?, CardLinkError?) -> Void) {
        guard let card, session != nil else {
            done(nil, .lost)
            return
        }
        transmit(apdu, to: card, timing: timed != nil) { answer in
            // the answer back on the main queue, where the bridge reads it
            DispatchQueue.main.async { done(answer, answer == nil ? .lost : nil) }
        }
    }

    /* One command to `card`, its answer told once on the reader's queue: the card's, or nil where the card left, the reader
     * did not answer in `CardLinkRules.commandWait`, or the session ended under it (REL-CONN-42). The measure and the lost
     * line go to the main queue. */
    /// `timing`: whether this build times commands, read on the main queue by the caller (`timed` is the main queue's).
    private func transmit(_ apdu: Data, to card: NFCISO7816Tag, timing: Bool, done: @escaping (Data?) -> Void) {
        guard let command = NFCISO7816APDU(data: apdu) else { done(nil); return }
        let began = timing ? DispatchTime.now().uptimeNanoseconds : 0
        let once = CardOnce<(Data?, CardLinkError?)> { [weak self] answer, _ in
            let took = began == 0 ? 0 : Double(DispatchTime.now().uptimeNanoseconds &- began) / 1e9
            DispatchQueue.main.async {
                guard let self else { return }
                self.pending.removeAll { $0.settled }
                if let answer {
                    if Self.clocked { self.clock.answered() }
                    self.timed?(apdu, answer, took)
                } else {
                    self.timed?(apdu, nil, took)
                    self.onProgress?("lost", CardLinkError.lost.words)
                }
            }
            Self.queue.async { done(answer) }
        }
        DispatchQueue.main.async { [weak self] in
            // owed until answered: a session that ends first says it lost (`settlePending`)
            if !once.settled { self?.pending.append(once) }
        }
        Self.queue.asyncAfter(deadline: .now() + CardLinkRules.commandWait) {
            if once.settle((nil, .lost)) { print("[card] sheet: the card did not answer in \(Int(CardLinkRules.commandWait)) s; taken as gone") }
        }
        card.sendCommand(apdu: command) { data, sw1, sw2, error in
            guard error == nil else { once.settle((nil, .lost)); return }
            var answer = data
            answer.append(sw1)
            answer.append(sw2)
            once.settle((answer, nil))
        }
    }

    /// Several commands, back to back on the reader's queue with no trip to the main queue between them (PERF-CARD-08):
    /// each asked of `CardGate.allows` just before it goes, and none once the card is looked for again (`look`). `done` on
    /// the main queue, once, with the answers in order and whether the card left part way (`CardLinkRules.runBatch`).
    func sendBatch(_ apdus: [Data], selected: Bool, done: @escaping ([Data], Bool) -> Void) {
        guard let card, session != nil else { done([], true); return }
        let look = self.look
        let token = look.now
        let timing = timed != nil
        let turn = self.turn
        turn.begin()
        Self.queue.async { [weak self] in
            CardLinkRules.runBatch(apdus, allows: { CardGate.allows($0, selected: selected) }, still: { look.still(token) },
                                   transmit: { apdu, answered in
                guard let self else { answered(nil); return }
                self.transmit(apdu, to: card, timing: timing, done: answered)
            }, done: { answers, lost in DispatchQueue.main.async { done(answers, lost); turn.end() } })
        }
    }

    /// One batch at a time, and no command beside it (`CardBatchTurn`, review of b4/radio M2).
    private let turn = CardBatchTurn()
    func whenIdle(_ run: @escaping () -> Void) { turn.whenIdle(run) }

    /// Every answer still owed for a command out to the card, said lost: the session has ended under it (REL-CONN-42).
    private func settlePending() {
        let owed = pending
        pending = []
        owed.forEach { $0.settle((nil, .lost)) }
    }

    func say(_ text: String) {
        guard !text.isEmpty else { return }
        if let session { Self.show(text, on: session) }
        onProgress?("say", text)
    }

    /// The sheet's line, changed only when it is different: the same words
    /// set again make the sheet flicker.
    private static func show(_ text: String, on session: NFCTagReaderSession) {
        let localized = FoxyLang.t(text)
        if session.alertMessage != localized { session.alertMessage = localized }
    }

    /// Close the sheet: with a tick and `text`, or with `error` said in red.
    func end(error: String?, text: String?) { end(error: error, text: text, reason: .cancelled) }

    /// `reason`: what a page still waiting for a card is told. Foxy being put away is `.interrupted`, not the person's own cancel.
    func end(error: String?, text: String?, reason: CardLinkError) {
        /* Ended by Foxy: from here no sheet of this link is up as far as the app-switcher cover is concerned
         * (`sessionOpen`). Waiting for iOS's word that it has gone (or `keptFor`) left the cover off for up to six
         * seconds after the tap (red team 2026-11-22 M5). */
        if Self.openLink === self { Self.openLink = nil }
        guard let session else {
            // closed between a refusal and the sheet opened again: it is not opened again, and the wait ends
            if let tell = found { found = nil; tell(reason) }
            if Self.clocked { clock.closing(reason == .interrupted ? "put away" : "ok") }
            writeClock()
            return
        }
        self.session = nil
        card = nil
        look.next()
        settlePending()
        /* A sheet still waiting for a card is told it is over here, not by the
         * delegate: a session iOS has already let go of (the sheet gone while
         * the app was away, with no word to the delegate) answers nothing to
         * `invalidate`, and the page's wait would run to its own timeout, with
         * CANCEL pressed and nothing happening. Told here, the delegate finds
         * nothing left to tell. */
        if let tell = found { found = nil; tell(reason) }
        if Self.clocked { clock.closing(error.map { $0.isEmpty ? "ok" : (reason == .interrupted ? "put away" : "error") } ?? "ok") }
        // kept until iOS says the sheet has gone, or for `keptFor` seconds if it never does
        kept = self
        ends += 1
        let end = ends
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.keptFor) { [weak self] in
            guard let self, self.kept != nil, self.ends == end else { return }
            print("[card] sheet: iOS said nothing of its end in \(Int(Self.keptFor)) s")
            self.writeClock(seen: false)
            self.kept = nil
            /* and the sheet is no longer taken to be up: with iOS silent, the app-switcher cover was skipped for this link until
             * the next sheet opened (red team 2026-11-22 NFC-M4) */
            if Self.openLink === self { Self.openLink = nil }
        }
        // a sheet asked for from here waits for this one's end (`openWhenFree`)
        // (not when Foxy is put away: iOS often never says that sheet has gone, and the next would wait the whole cap)
        Self.opening.closed(ObjectIdentifier(session), at: Self.now(), interrupted: reason == .interrupted)
        if let error, !error.isEmpty {
            onProgress?("end", error)
            session.invalidate(errorMessage: error)
        } else {
            if let text, !text.isEmpty { Self.show(text, on: session) }
            onProgress?("end", text ?? "")
            session.invalidate()
        }
    }

    /* Foxy put away with a sheet up, a card held to it or not. iOS ends the session then, often with no word to the delegate:
     * this only ended a sheet still waiting for a card, so one with a card held stayed taken for up, the app-switcher cover
     * stayed off for it, and a command out to the card was never answered (REL-CONN-42). Ended here whatever it was doing,
     * every answer owed said lost, and the bridge told the session has gone. */
    @objc private func wentAway() {
        NotificationCenter.default.removeObserver(self, name: UIApplication.didEnterBackgroundNotification, object: nil)
        guard session != nil else { return }
        print("[card] sheet: Foxy was put away with the sheet up\(card == nil ? " waiting for a card" : " and a card held"); it ends")
        end(error: "Foxy was put away", text: nil, reason: .interrupted)
        let gone = onGone
        onGone = nil
        gone?()
    }

    func tagReaderSessionDidBecomeActive(_ session: NFCTagReaderSession) {
        DispatchQueue.main.async { self.becameActive() }
    }

    private func becameActive() {
        active = true
        print("[card] sheet: scanning")
        if Self.clocked { clock.becameShown() }
    }

    /// While the system's card sheet is up: the app resigns active for it, and
    /// the app-switcher cover must not go up behind it (FoxyWebView). The link
    /// whose sheet is up: a link kept for its old sheet's end (`kept`) does not
    /// say the next link's sheet has gone.
    static var sessionOpen: Bool { openLink != nil }
    private static weak var openLink: NFCCardLink?

    func tagReaderSession(_ session: NFCTagReaderSession, didInvalidateWithError error: Error) {
        // on the main queue, where all of the link's state is; the link is held until then (`kept`)
        DispatchQueue.main.async { self.invalidated(session, error) }
    }

    private func invalidated(_ session: NFCTagReaderSession, _ error: Error) {
        print("[card] sheet: ended — \(error.localizedDescription)")
        // the sheet waiting for this one to go may go (`openWhenFree`)
        if Self.opening.gone(ObjectIdentifier(session), at: Self.now()) {
            let waiting = Self.waitingForGone
            Self.waitingForGone = []
            waiting.forEach { $0() }
        }
        if Self.openLink === self { Self.openLink = nil }
        // let go of last, below: the link must live to the end of this
        let keep = kept
        kept = nil
        defer { withExtendedLifetime(keep) {} }
        NotificationCenter.default.removeObserver(self, name: UIApplication.didEnterBackgroundNotification, object: nil)
        // refused as it opened, with a card still being waited for: opened again shortly (`open`)
        let code = (error as? NFCReaderError)?.code
        if !active, found != nil, self.session === session, refusals < 3,
           code == .readerSessionInvalidationErrorSessionTerminatedUnexpectedly || code == .readerSessionInvalidationErrorSystemIsBusy {
            refusals += 1
            self.session = nil
            print("[card] sheet: iOS refused it as it opened; asking again (\(refusals) of 3)")
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in
                guard let self, self.found != nil, self.session == nil else { return }
                self.open()
            }
            return
        }
        let ended = self.session == nil        // the page closed it: it knows
        writeClock(why: ended ? nil : error.localizedDescription)
        self.session = nil
        card = nil
        look.next()
        settlePending()
        let why: CardLinkError
        switch (error as? NFCReaderError)?.code {
        case .readerSessionInvalidationErrorUserCanceled: why = .cancelled
        case .readerSessionInvalidationErrorSessionTimeout: why = .timedOut
        // no NFC, or a build signed without the entitlement that allows it
        case .readerErrorUnsupportedFeature, .readerErrorSecurityViolation: why = .unavailable
        default: why = .interrupted
        }
        // before `found` and `onGone`, which let the bridge forget this link
        if !ended { onProgress?("lost", why.words) }
        if let tell = found {
            found = nil
            tell(why)
        }
        let gone = onGone
        onGone = nil
        gone?()
    }

    func tagReaderSession(_ session: NFCTagReaderSession, didDetect tags: [NFCTag]) {
        DispatchQueue.main.async { self.detected(session, tags) }
    }

    private func detected(_ session: NFCTagReaderSession, _ tags: [NFCTag]) {
        guard self.session === session else { return }
        print("[card] sheet: \(tags.count) tag(s) in the field")
        /* One card, and one that speaks commands. Two cards in the field
         * answer over each other; anything else is not ours. Either way the
         * sheet stays up and goes on looking. */
        guard tags.count == 1, case let .iso7816(tag) = tags[0] else {
            session.alertMessage = FoxyLang.t("Hold one card to the top of the phone")
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
                guard let self, self.session === session, self.card == nil else { return }
                session.restartPolling()
            }
            return
        }
        /* For this look only, one connect at a time, and never over a card already held: a second card in the field became the
         * card under what the bridge knew of the first, its PIN included (FOXY-HIGH-22). */
        guard let token = look.mayConnect(holding: card != nil) else {
            print("[card] sheet: a tag while a card is held or another is connecting; left")
            return
        }
        session.connect(to: tags[0]) { [weak self] error in
            DispatchQueue.main.async {
                guard let self, self.session === session else { return }
                guard self.look.connected(token, holding: self.card != nil) else {
                    print("[card] sheet: a connect for an earlier look finished; not this look's card")
                    return
                }
                if error != nil {
                    session.restartPolling()
                    return
                }
                self.card = tag
                if Self.clocked { self.clock.cardFelt() }
                Self.show(CardGate.scanning, on: session)
                self.onProgress?("connected", CardGate.scanning)
                if let tell = self.found {
                    self.found = nil
                    tell(nil)
                }
            }
        }
    }
}
#endif

// MARK: - the simulator's stand-in

/* The iOS Simulator has no NFC, so every card screen could only ever be seen
 * with a card in one hand and a phone in the other. In the simulator the same
 * commands go over a socket on the Mac's own loopback to a card that runs
 * there: the applet itself, in a JavaCard simulator (`tools/cardsim` in
 * https://github.com/getfoxy/card), listening on one of four ports. So the
 * real page, the real bridge, CardGate and a real mint can be driven against
 * the applet's own code before there is a card to hold.
 *
 * It stands in for the radio and nothing else. What it cannot show is the
 * radio: how long a card takes to sign, a card pulled away by a hand, the
 * phone's own sheet. Those stay tests for a phone.
 *
 * The talk is lines of text: "tap" (answered "ok" when a card is on the
 * reader, "none" when not), "apdu <hex>" (answered with hex, or "gone"), and
 * "end". */
#if targetEnvironment(simulator)
final class SimCardLink {
    static let available = true
    /// The phone's link keeps this true while the system's card sheet is up
    /// (FoxyWebView reads it); the simulator has no sheet, so it stays false.
    static var sessionOpen = false
    static let ports: [UInt16] = Array(47431...47434)
    /// As long as the phone's own sheet waits for a card.
    static let wait: TimeInterval = 60

    private var conn: NWConnection?
    private var buffer = Data()
    private var waiting: [(String?) -> Void] = []
    private var found: ((CardLinkError?) -> Void)?
    private var ended = false
    private var deadline = Date()
    var onGone: (() -> Void)?
    /// As the phone's link has it: (stage, text) for Foxy's own screen.
    var onProgress: ((String, String) -> Void)?

    func begin(text: String, found: @escaping (CardLinkError?) -> Void) {
        self.found = found
        deadline = Date().addingTimeInterval(Self.wait)
        look(at: 0)
    }

    /// As the phone's: look for the card again, the session still open.
    func again(text: String, found: @escaping (CardLinkError?) -> Void) {
        guard !ended else { found(.cancelled); return }
        say(text)
        look += 1
        // as the phone's: a wait this one takes the place of is answered (REL-CONN-42)
        if let older = self.found { self.found = nil; older(.superseded) }
        self.found = found
        deadline = Date().addingTimeInterval(Self.wait)
        if let conn {
            conn.stateUpdateHandler = nil
            conn.cancel()
            self.conn = nil
            waiting = []
            buffer = Data()
        }
        look(at: 0)
    }

    /// Each port in turn, and round again, until a card answers or time is up.
    private func look(at index: Int) {
        guard !ended else { return }
        guard Date() < deadline else {
            onProgress?("lost", CardLinkError.timedOut.words)
            finish(.timedOut)
            return
        }
        guard index < Self.ports.count else {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) { [weak self] in self?.look(at: 0) }
            return
        }
        let conn = NWConnection(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: Self.ports[index])!, using: .tcp)
        var moved = false
        let next = { [weak self] in
            guard let self, !moved else { return }
            moved = true
            conn.stateUpdateHandler = nil
            conn.cancel()
            if self.conn === conn { self.conn = nil; self.waiting = []; self.buffer = Data() }
            self.look(at: index + 1)
        }
        conn.stateUpdateHandler = { [weak self] state in
            guard let self, !self.ended else { return }
            switch state {
            case .ready:
                self.conn = conn
                self.read(conn)
                self.ask("tap") { answer in
                    guard answer == "ok" else { next(); return }
                    moved = true
                    conn.stateUpdateHandler = { [weak self] state in
                        switch state {
                        case .failed, .cancelled: self?.dropped()
                        default: break
                        }
                    }
                    self.onProgress?("connected", CardGate.scanning)
                    if let tell = self.found {
                        self.found = nil
                        tell(nil)
                    }
                }
            // a refused port is `waiting`, not `failed`: nobody is there
            case .failed, .cancelled, .waiting: next()
            default: break
            }
        }
        conn.start(queue: .main)
    }

    private func read(_ conn: NWConnection) {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 1 << 16) { [weak self] data, _, done, error in
            guard let self, self.conn === conn else { return }
            if let data, !data.isEmpty {
                self.buffer.append(data)
                while let at = self.buffer.firstIndex(of: 0x0a) {
                    let line = String(decoding: self.buffer.subdata(in: self.buffer.startIndex..<at), as: UTF8.self)
                    self.buffer.removeSubrange(self.buffer.startIndex...at)
                    if !self.waiting.isEmpty { self.waiting.removeFirst()(line.trimmingCharacters(in: .whitespaces)) }
                    if self.conn !== conn { return }
                }
            }
            if done || error != nil {
                if self.found == nil { self.dropped() }
                return
            }
            self.read(conn)
        }
    }

    private func ask(_ line: String, answer: @escaping (String?) -> Void) {
        guard let conn else { answer(nil); return }
        waiting.append(answer)
        conn.send(content: Data((line + "\n").utf8), completion: .contentProcessed { _ in })
    }

    /// As the phone's link has it (CardTimes): the card on the Mac's time for each command, in a test build.
    var timed: ((Data, Data?, Double) -> Void)?

    func send(_ apdu: Data, done: @escaping (Data?, CardLinkError?) -> Void) {
        guard conn != nil, !ended else { done(nil, .lost); return }
        let began = timed == nil ? 0 : DispatchTime.now().uptimeNanoseconds
        ask("apdu " + CardGate.hex(apdu)) { [weak self] answer in
            let took = began == 0 ? 0 : Double(DispatchTime.now().uptimeNanoseconds &- began) / 1e9
            guard let answer, let bytes = CardGate.bytes(hex: answer), bytes.count >= 2 else {
                self?.timed?(apdu, nil, took)
                // a dropped connection has said so already
                if let self, !self.ended { self.onProgress?("lost", CardLinkError.lost.words) }
                done(nil, .lost)
                return
            }
            self?.timed?(apdu, bytes, took)
            done(bytes, nil)
        }
    }

    /// Which look a batch began in: as the phone's, none goes on once the card is looked for again.
    private var look = 0

    /// As the phone's (`NFCCardLink.sendBatch`): the commands back to back, here over the Mac's socket on the main queue.
    func sendBatch(_ apdus: [Data], selected: Bool, done: @escaping ([Data], Bool) -> Void) {
        let token = look
        let turn = self.turn
        turn.begin()
        CardLinkRules.runBatch(apdus, allows: { CardGate.allows($0, selected: selected) },
                               still: { [weak self] in self.map { !$0.ended && $0.look == token } ?? false },
                               transmit: { [weak self] apdu, answered in
            guard let self else { answered(nil); return }
            self.send(apdu) { answer, _ in answered(answer) }
        }, done: { answers, lost in done(answers, lost); turn.end() })
    }

    /// As the phone's: one batch at a time, and no command beside it.
    private let turn = CardBatchTurn()
    func whenIdle(_ run: @escaping () -> Void) { turn.whenIdle(run) }

    func say(_ text: String) {
        guard !text.isEmpty else { return }
        print("[foxy] card sheet:", text)
        onProgress?("say", text)
    }

    func end(error: String?, text: String?) {
        print("[foxy] card sheet:", error.map { "ended, " + $0 } ?? (text ?? "ended"))
        if !ended { onProgress?("end", (error?.isEmpty == false ? error : text) ?? "") }
        let waitingForCard = found != nil
        if let conn, !ended { conn.send(content: Data("end\n".utf8), completion: .contentProcessed { _ in conn.cancel() }) }
        if waitingForCard { finish(.cancelled) } else { close() }
    }

    private func finish(_ why: CardLinkError) {
        guard !ended else { return }
        let tell = found
        found = nil
        close()
        tell?(why)
    }

    /// The card's side went away under an open session.
    private func dropped() {
        guard !ended else { return }
        onProgress?("lost", CardLinkError.lost.words)
        close()
    }

    private func close() {
        guard !ended else { return }
        ended = true
        conn?.stateUpdateHandler = nil
        conn = nil
        let unanswered = waiting
        waiting = []
        unanswered.forEach { $0(nil) }
        let gone = onGone
        onGone = nil
        gone?()
    }
}
#endif
