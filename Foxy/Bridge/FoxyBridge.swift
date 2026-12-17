import UIKit
import CoreHaptics
import AudioToolbox
import WebKit
import LocalAuthentication
import UniformTypeIdentifiers
import UserNotifications
import LinkPresentation

/// Camera QR scanning for the web layer.
///
/// The prototype asks for a scan with:
///
///     const text = await FoxyWallet.scan('Scan your LNbits address');
///
/// which posts to the `foxy` message handler, gets a full-screen scanner, and
/// resolves with whatever was read. Wire it up once, where the web view is made:
///
///     let bridge = FoxyBridge()
///     bridge.webView = webView
///     bridge.presenter = self                       // any UIViewController
///     webView.configuration.userContentController.add(bridge, name: "foxy")
///
/// Info.plist needs NSCameraUsageDescription or the app is killed on first use.
/// Something plain: "Foxy uses the camera to scan payment codes."
final class FoxyBridge: NSObject, WKScriptMessageHandler {

    weak var webView: WKWebView?
    weak var presenter: UIViewController?

    /// Live camera sitting on top of the web view, inside the send screen's pane.
    private var live: LiveScanner?
    /// The full-screen scanner while it is up, and the export sheet's request and file while it is: what going to the
    /// background closes (`closeForBackground`). Main queue only.
    private var scannerOpen: QRScannerViewController?
    private var exportOpen: (id: String, file: URL)?
    /// Counted up at each trip to the background (`closeForBackground`): a sheet asked for before it and presented after it
    /// is not presented (red team 2026-11-23 F8). Main queue only.
    private var backgroundGen = 0

    /// NAME CARD's field, the phone's own laid over the page's (NameFieldHost.swift), where the page's box was when it was laid,
    /// and the watch on the page's scrolling that keeps it there. Main queue only.
    private var nameHost: NameFieldHost?
    private var nameScrollAt = CGPoint.zero
    private var nameBox = CGRect.null
    private var nameScroll: NSKeyValueObservation?
    /// Raised by every stop and close: a check of the page that answers after one lays nothing (review 2026-11-23).
    private var nameTurn = NameFieldRules.Turn()
    /// A NAME CARD field refused because Foxy was not in front: the page is asked to lay it again once Foxy is (`_nameAgain`),
    /// measuring afresh, so nothing is laid at a place the page has left (REVIEW-b4-paste F3).
    private lazy var nameAgain = FrontAgain(name: UIApplication.didBecomeActiveNotification) { [weak self] in
        self?.evaluate("window.FoxyWallet && window.FoxyWallet._nameAgain && window.FoxyWallet._nameAgain()")
    }

    /// The onion address the Cashu request on screen is paid to, and the
    /// payments waiting on the page's answer (FoxyBridge+Delivery.swift).
    var inbox: OnionInbox?
    /// An address opened ahead of time and given to nobody yet. See warmSpare().
    var spareInbox: OnionInbox?
    /// The ways to a receiver's onion opened the moment PAY was pressed, by the page's name for each, waiting for their
    /// payment (`onionOpen`, FoxyBridge+Delivery.swift). Main queue only.
    var warmOnions: [String: OnionPost.Warm] = [:]
    /// Addresses the screen has finished with that are still answering, because
    /// a payment may be crossing to one of them. See handleInboxClose(hold:).
    var retiringInboxes: [OnionInbox] = []
    var inboxAnswers: [String: OnionInbox.Answer] = [:]
    /// Which of those answers are for a payment that came over the tap link
    /// and not to an onion address. They outlive a trip to the background
    /// (`closeInboxForBackground`).
    var tapAnswerKeys: Set<String> = []
    /// The Nostr key the same request is also paid to, for the wallets that
    /// cannot reach an onion (NostrInbox). Made and thrown away with it.
    var nostrInbox: NostrInbox?
    /// The inbox `nostrInbox` is opening, and every caller waiting for its answer: a second inboxOpen while one is opening waits
    /// for it, and is never handed an nprofile no relay listens on (FOXY-HIGH-21, REL-CONN-26).
    var nostrInboxOpening: (inbox: NostrInbox, waiters: NostrOpenWaiters)?
    /// Nostr keys the screen has finished with that still listen, for the same hold as the onion's (`retiringInboxes`): a payer
    /// on another wallet may be sending to one (REL-CONN-27). At most `NostrRetiring.most`, the oldest closed first.
    var retiringNostrInboxes: [NostrInbox] = []
    /// Combined Nostr inbox listening on saved 24-hour request keys (RequestKeys, FoxyBridge+Delivery.swift).
    var requestSavedInbox: NostrInbox?
    /// Pending bridge answer for `reqInboxOpen` so a close while opening never leaves the call hanging.
    var requestSavedAnswer: ((Int) -> Void)?
    /// Public keys currently listened on by `requestSavedInbox` (lowercase 64-hex).
    var requestSavedKeys: Set<String> = []
    /// Wraps seen on `requestSavedInbox` across opens while Foxy runs.
    let requestSavedRemembered = NostrInbox.Remembered(cap: 5000)
    /// The till's inboxes, by cashier code id: one Nostr key per code, kept in
    /// the Keychain for the code's three days (FoxyBridge+Till.swift).
    var tillInboxes = TillInboxes()
    /// The Ecash ID's inbox: NIP-17 on the delivery key the seed derives, while
    /// Foxy is in front (FoxyBridge+CashuID.swift).
    var cashuIdInbox: NostrInbox?
    /// The open being made, so a close while the seed is read ends it; and its answer.
    var cashuIdTicket: UUID?
    var cashuIdAnswer: ((Int) -> Void)?
    /// (Build 34) The next day's REQs made for the listen of `ticket`, for SOMETHING NEW's look (FoxyBridge+CashuID.swift).
    var cashuIdLookNext: (ticket: UUID, reqs: [SomethingNewRules.Req], plan: String)?
    /// The ANY WALLET requests' keys, asked in REQs of their own at every relay, a random few seconds after the day keys.
    var cashuIdLasting: NostrInbox?
    /// The recovery key's inbox, read only after a restore, its open being made, and its answer.
    var cashuIdCopies: NostrInbox?
    var cashuIdCopiesTicket: UUID?
    var cashuIdCopiesAnswer: ((Int) -> Void)?
    /// A card's boxes, looked in once after a tap read its inbox, and the page's call waiting on it (FoxyBridge+CardMail.swift).
    var cardMailInbox: NostrInbox?
    var cardMailAnswer: ((String) -> Void)?
    /// Which of a card's boxes the open look is in ("hand" or "zero"), and the relays each kind of look was made at lately
    /// (FoxyBridge+CardMail.swift `cardMailAvoid`).
    var cardMailBox: String?
    var cardMailHosts: [String: CardMailHosts] = [:]
    /// Tap to pay over Bluetooth (FoxyBridge+Tap.swift): the invoice on screen,
    /// advertised; or the search for one, and the page's request waiting on it.
    /// `TapRx`/`TapTx`: the Bluetooth link on a phone, its stand-in in the
    /// simulator, which has no Bluetooth (TapLink.swift).
    var tapReceiver: TapRx?
    /// Which change leg (`tapChange`) is the newest: an older leg's late door is not put back over a newer one's (RT-TAP-H3).
    var tapChangeLeg = 0
    var tapPayer: TapTx?
    /// Whether a shake presses TAP right now: on only while the receive invoice
    /// screen is up with something to offer (TAP-TO-PAY.md).
    var shakeArmed = false
    /// The phone is top-down. Kept so a receiver armed later starts out knowing.
    var tapTurned = false
    var tapPayId: String?
    /// The first install's Bluetooth question while it is on screen (handleBluetoothAsk).
    var bluetoothAsk: BluetoothAsk?
    /// A card held to the phone (FoxyBridge+Flashcard.swift): the one session
    /// open, and whether this app's applet has answered that it was chosen in
    /// it. `CardReader`: NFC on a phone, its stand-in in the simulator.
    var cardLink: CardReader?
    var cardSelected = false
    /// Which card the link is talking to: one more at each session begun, each look
    /// for the card again (`cardAgain`) and each session ended. An answer or a batch
    /// from before it is not this card's.
    var cardTap = 0
    /// A test build's time for each command of the session open (CardTimes, FoxyBridge+Flashcard.swift): begun again at each session.
    var cardTimes = CardTimes()
    /* How the payer's page answers for change it was handed: held from the moment
     * M7 arrives until the page says whether it kept it. One at a time, because a
     * link carries one change message. */
    var tapChangeKeep: ((Bool) -> Void)?
    /// The native store's gate and writer (FoxyBridge+Store.swift). nil until
    /// the launch makes one, and then every action passes its gate.
    var storeLink: StoreLink?
    /// The session was stopped with its page still up, and `storeLink` taken away: until the next page is loaded a
    /// gated action is refused (StoreGate.runsWithoutStore), never run with no gate.
    var storeShut = false


    /// Bring Tor up as the app starts, and tell the page about every change.
    ///
    /// Nothing waits on it: the page asks for the state when it needs it and
    /// is told whenever it changes, and every native network call is refused
    /// until Tor is up or the person chooses to continue without it.
    ///
    /// Tor over Tor does not work, so with Orbot running Foxy's Tor goes past it
    /// through Orbot's bypass port, once the person allows that in Orbot; until
    /// then the Orbot screen asks them to.
    func startTor() {
        /* The system knows whether this phone is on a network, and the page has to
         * hear it: without this Foxy spends thirty seconds pretending to connect
         * through an interface that is not there before anything says so. */
        Route.onNetworkChange = { [weak self] in self?.pushPrivacy() }
        HostApprovals.onAskingChange = { [weak self] up in
            self?.evaluate("window.FoxyWallet && window.FoxyWallet._hostPrompt && window.FoxyWallet._hostPrompt(\(up ? "true" : "false"))")
        }
        _ = Route.network
#if canImport(Tor)
        TorService.onChange = { [weak self] in
            // (Build 34) a registration or removal owed to SOMETHING NEW's relay goes once Tor is up (SomethingNew.settle)
            SomethingNew.settle()
            /* (Build 34) Not while SOMETHING NEW looks in the background (SomethingNewWake.swift): the page is not told the
             * route is open, so it starts nothing of its own (review M4); it is told the route once the run ends. */
            guard !SomethingNew.quietPage else { return }
            self?.pushPrivacy()
            /* Tor up: start publishing an address before anyone asks for one.
             * Half a minute of publishing done in advance is half a minute a
             * payer does not spend retrying (warmSpare). */
            self?.warmSpare()
        }
        // a move between networks waits for a swap or a restore out before Tor's connections start again (REL-CONN-08)
        TorService.moneyOut = { [weak self] in self?.moneyOutOverTor ?? false }
        // Tor's new circuits (NEWNYM): the page lets its spare go too (`_newCircuits`, M3)
        TorService.newCircuits = { [weak self] in
            self?.evaluate("window.FoxyWallet && window.FoxyWallet._newCircuits && window.FoxyWallet._newCircuits()")
        }
        OrbotLink.onChange = { [weak self] state in
            TorService.orbotChanged(state)
            self?.pushPrivacy()
        }
        // Tor waits for Orbot's first answer — a refused connection or a reply,
        // well under a second — so its first connection already goes the right
        // way: past Orbot when Orbot runs, instead of into Orbot's tunnel.
        OrbotLink.start { TorService.start() }
        #if DEBUG
        ResumeDiagnostics.install()
        KeychainSelfTest.runIfAsked()
        #endif
#else
        pushPrivacy()
#endif
    }

    /// The app came forward after `away` seconds in the background; `leftKnown`
    /// false when that time is not known (a run launched in the background, in
    /// front for the first time: `TorReturn.leftKnown`).
    func torResumed(away: Int, leftKnown: Bool) {
#if canImport(Tor)
        TorService.resumed(away: TimeInterval(away), leftKnown: leftKnown)
        // (outside audit #2 OPEN-H9 b) a SOMETHING NEW run under way no longer holds the route back from the page
        SomethingNew.cameToFrontDuringRun(self)
        /* Back to a Tor that never went down: nothing changes, so nothing
         * says "up" and the address kept warm for the next request, closed as
         * Foxy left, was never started again (warmSpare runs on a change).
         * It does nothing unless Tor is up and there is no spare. */
        warmSpare()
#endif
    }

    /// The app is going to the background; `done` once Tor is off the network.
    func torBackgrounded(_ done: @escaping () -> Void) {
#if canImport(Tor)
        TorService.backgrounded(done)
#else
        done()
#endif
    }

    /// The screen started or stopped being recorded, mirrored or captured.
    func pushCapture(_ captured: Bool) {
        evaluate("window.FoxyWallet && window.FoxyWallet._captured && window.FoxyWallet._captured("
                 + (captured ? "true" : "false") + ")")
    }

    /// A screenshot was just taken. iOS cannot stop one; the page can say what it holds.
    func pushScreenshot() {
        evaluate("window.FoxyWallet && window.FoxyWallet._screenshot && window.FoxyWallet._screenshot()")
    }

    /// Is the screen being captured right now.
    static func screenCaptured(_ from: UIViewController?) -> Bool {
        (from?.traitCollection ?? UITraitCollection.current).sceneCaptureState == .active
    }

    /// (Build 34) SOMETHING NEW's run has ended: the page told the route as it is now (SomethingNewWake.swift), parked in
    /// the background, or up where Foxy came to the front during the run.
    func routeToPageAfterRun() { pushPrivacy() }

    private func pushPrivacy() {
        // (Build 34) not during SOMETHING NEW's background look, whatever reports the change (a network move as well as Tor)
        guard !SomethingNew.quietPage else { return }
        evaluate("window.FoxyWallet && window.FoxyWallet._privacy && window.FoxyWallet._privacy("
                 + Route.snapshot() + ")")
    }

    /// Whether the page up now has been given the route by `tellPageTheRoute`,
    /// and which page that is: `pageGone` starts the next one.
    private var routeTold = false
    private var routePage = 0

    /// The route as it is now, to a page that may have started after it last
    /// changed. A push goes only on a change, and a page that starts after Tor
    /// is up hears none. Every page says "covered" once it has something on
    /// screen, and then again for every screen it draws, so this goes on those
    /// until the page has taken it (its wallet was there to apply it), and
    /// then never again for that page. A page that has taken it is told every
    /// later change by `pushPrivacy`, as before.
    func tellPageTheRoute() {
        // (Build 34) not during SOMETHING NEW's background look (review M4): the run's end tells it (`routeToPageAfterRun`)
        guard !routeTold, !SomethingNew.quietPage else { return }
        let page = routePage
        let js = "!!(window.FoxyWallet && window.FoxyWallet._privacy && (window.FoxyWallet._privacy("
            + Route.snapshot() + "), true))"
        DispatchQueue.main.async {
            guard !self.routeTold, page == self.routePage else { return }
            self.webView?.evaluateJavaScript(js) { taken, _ in
                if (taken as? Bool) == true, page == self.routePage { self.routeTold = true }
            }
        }
    }

    // MARK: Questions iOS draws

    /// How long a seed write waits for a yes to replacing the seed. Time enough
    /// to read the alert and decide; no answer by then is a no.
    static let seedAnswerWait: TimeInterval = 120

    /// The two seed alerts, word for word: seedAdopt asks the first before typed
    /// words replace a saved seed, and then Face ID or the passcode (review
    /// M8), and seedWipe the second before the seed is deleted and a
    /// new one made.
    static let replaceSeedTitle = "Replace this wallet's seed?"
    static let replaceSeedMessage = "Only replace it with words you wrote down yourself. Whoever gave you these words can take everything this wallet receives."
    static let deleteSeedTitle = "Delete this wallet's seed?"
    static let deleteSeedMessage = "The twelve words are removed from this iPhone, with everything else Foxy holds. Only a written copy of them can bring the money back."
    /// And seedMigrate's, before words an older Foxy kept in its page are saved
    /// as the seed, where no seed is saved yet; then Face ID or the passcode.
    static let migrateSeedTitle = "Save this wallet's seed?"
    static let migrateSeedMessage = "An older Foxy on this iPhone kept this wallet's words in the app. Save them only if you made this wallet yourself. Whoever gave you a wallet's words can take everything it receives."

    /// A seed write or delete is under way. Main queue.
    private var seedChanging = false
    /// A card command is waiting for the keeper's yes (handleCardOwnerApprove). Main queue.
    var cardOwnerAsking = false
    /// The keeper's yeses given before a card session, each bound to the session
    /// it is for once that begins (NativeSeedBridge.swift). Main queue.
    var cardApprovals: [(approval: CardOwner.Approval, session: Int?)] = []
    /// Which card session this is, whether it is open, and what its card said.
    var cardSession = 0
    var cardSessionOpen = false
    var cardSeen = CardOwner.Seen()
    /// This phone's owner key for each card it was asked for (cardOwnerKey), newest last, in memory only: a claim is noted and pegged
    /// only where it gave the card that key (CardOwner.claimIsOurs, B3-H7).
    var cardOwnerKeys: [[UInt8]: [UInt8]] = [:]
    var cardOwnerKeysOrder: [[UInt8]] = []
    /// The wrong PINs (VERIFY_PIN answered 63CX) in this card session: no more than CardGate.mostWrongPins are sent (FOXY-HIGH-18).
    var cardWrongPins = 0
    /// The VERIFY_PINs sent in this card session whose answers have not come: counted against CardGate.mostWrongPins (R2).
    var cardPinsPending = 0

    /// A yes or no to deleting or replacing the seed, from an alert iOS draws,
    /// in the one queue every native question waits in (NativePrompts). No,
    /// when there is nothing to present it on. Main queue; `done` runs there.
    @discardableResult
    func confirmSeedChange(title: String, message: String, action: String, armAfter: TimeInterval = 0,
                                   _ done: @escaping (Bool) -> Void) -> PromptQueue.Ticket {
        dispatchPrecondition(condition: .onQueue(.main))
        return NativePrompts.ask(NativePrompt(title: title, message: message, no: "Cancel",
                                              yes: action, yesStyle: .destructive, armAfter: armAfter),
                                 on: presenter, done)
    }

    /// The same question, for seedAdopt's thread, which waits inside
    /// SeedVault.write for the answer. It used to wait with no limit, so each
    /// write left behind while its alert was hidden or never presented held a
    /// thread for good. Now it waits `seedAnswerWait`; after that the answer is
    /// no, and the alert is taken down so a late tap cannot count (audit
    /// I3). Never on the main queue, which draws the alert.
    func confirmSeedChangeAndWait(title: String, message: String, action: String) -> Bool {
        dispatchPrecondition(condition: .notOnQueue(.main))
        let answered = DispatchSemaphore(value: 0)
        let answer = Locked<Bool?>(nil)
        var ticket: PromptQueue.Ticket?
        DispatchQueue.main.async {
            ticket = self.confirmSeedChange(title: title, message: message, action: action) { yes in
                answer.value = yes
                answered.signal()
            }
        }
        if answered.wait(timeout: .now() + Self.seedAnswerWait) == .timedOut {
            DispatchQueue.main.sync { ticket?.cancel() }
            print("[foxy] seed change: no answer in \(Int(Self.seedAnswerWait))s, taken as no")
        } else {
            // Which button, in the log. A test run once showed
            // seedAdopt {"adopted":true} where Cancel was meant, and nothing in the
            // log could say whether Replace had been tapped or Cancel had done the
            // wrong thing; only asking the tester could. The answer carries no secret.
            print("[foxy] seed change: \"\(title)\" answered \(answer.value == true ? action : "Cancel")")
        }
        return answer.value ?? false
    }

    /// One seed change at a time. A second create, migrate, adopt or wipe, while one still
    /// waits for the keychain or for the person, is refused rather than stacked
    /// behind it (audit I3). Main queue.
    func beginSeedChange(id: String) -> Bool {
        dispatchPrecondition(condition: .onQueue(.main))
        guard !seedChanging else {
            print("[foxy] seed change refused: another is still waiting")
            resolve(id: id, text: nil, error: "Another change to the seed is still waiting. Nothing was changed.")
            return false
        }
        seedChanging = true
        return true
    }

    /// The change is over, from any queue: the next may begin, and the page hears.
    func endSeedChange(id: String, text: String?, error: String?) {
        DispatchQueue.main.async {
            self.seedChanging = false
            /* a seed replaced or wiped: the owner keys noted for the old one's cards are not this phone's any more, so a claim
             * carrying one is not taken as ours (red team 2026-11-24; B3-H7) */
            if error == nil {
                self.forgetCardOwnerKeys()
                self.closeRequestSavedInbox()
                /* (outside audit #3, Android M2 parity) and the keeper's card yeses and what the card said, given under the
                 * old words: a yes for one wallet is not the next one's */
                self.cardApprovals.removeAll()
                self.cardSeen = CardOwner.Seen()
            }
            self.resolve(id: id, text: text, error: error)
        }
    }

    /// The owner keys noted for cards (`cardOwnerKeys`), let go: at a seed change and when the page is gone.
    func forgetCardOwnerKeys() {
        cardOwnerKeys = [:]
        cardOwnerKeysOrder = []
    }

    /// The only way Tor is turned off: a tap on an alert iOS draws.
    ///
    /// The page used to ask for two taps on its own button. A script in the
    /// page — injected, or a bug — could have simulated both and switched
    /// every request to the open connection without the person knowing. It
    /// cannot tap a UIAlertController.
    private var confirming = false

    private func confirmUnprotected(_ done: @escaping (Bool) -> Void) {
        guard presenter != nil, !confirming else { done(false); return }
        confirming = true
        let orbotKey = SeedStore.load(key: OrbotLink.tokenKey) != nil
        NativePrompts.ask(NativePrompt(
            title: "Continue without Tor?",
            message: Self.unprotectedMessage(orbot: OrbotLink.state, keyStored: orbotKey),
            no: "Stay protected", yes: "Continue without Tor", yesStyle: .destructive),
                          on: presenter) { yes in
            self.confirming = false
            done(yes)
        }
    }

    /// What "Continue without Tor?" says. Orbot is named only when Foxy holds
    /// the key Orbot issued and Orbot answered it with a bypass port. Anything
    /// on the phone can answer 403 on Orbot's port while any VPN is up, and that
    /// used to make the alert say this traffic goes through Orbot's Tor
    /// (audit I5). Otherwise it says what happens without Tor.
    ///
    /// Not when Orbot says it carries onions only: the rest of its traffic does not go through Tor, and the alert said it did
    /// (red team 2026-11-22 NET-H4).
    static func unprotectedMessage(orbot: OrbotLink.State, keyStored: Bool) -> String {
        if case .bypass(_, let onionOnly) = orbot, !onionOnly, keyStored {
            return "Orbot is on, so this goes through Orbot's Tor for now. If Orbot stops, the mint and anyone you pay will see this phone's IP address. Foxy keeps trying its own Tor and switches to it as soon as it connects."
        }
        return "The mint, and anyone you pay, will see this phone's IP address. Foxy keeps trying Tor and switches to it as soon as it connects."
    }

    /// success on a payment, error on a rejection or an amount over balance,
    /// warning for the softer alerts, and a light tap for everything else.
    /// Kept alive while it plays; a released engine plays nothing.
    private static var hapticEngine: CHHapticEngine?

    private static func buzz(for seconds: Double) {
        guard CHHapticEngine.capabilitiesForHardware().supportsHaptics else {
            AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
            return
        }
        do {
            let engine = try hapticEngine ?? CHHapticEngine()
            hapticEngine = engine
            try engine.start()
            let event = CHHapticEvent(eventType: .hapticContinuous, parameters: [
                CHHapticEventParameter(parameterID: .hapticIntensity, value: 1.0),
                CHHapticEventParameter(parameterID: .hapticSharpness, value: 0.5),
            ], relativeTime: 0, duration: seconds)
            let pattern = try CHHapticPattern(events: [event], parameters: [])
            let player = try engine.makePlayer(with: pattern)
            try player.start(atTime: CHHapticTimeImmediate)
        } catch {
            AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
        }
    }

    private func fireHaptic(_ kind: String) {
        DispatchQueue.main.async {
            switch kind {
            case "success", "error", "warning":
                let gen = UINotificationFeedbackGenerator()
                gen.prepare()
                gen.notificationOccurred(kind == "success" ? .success
                                       : kind == "error" ? .error : .warning)
            case "pulse":
                // a short knock, repeated by the page for as long as it wants one
                Self.buzz(for: 0.1)
            case "long":
                /* One strong buzz of half a second, for the moment two phones
                 * make contact: the person is holding one against the other and
                 * can see neither screen, so the phone in their hand is what
                 * tells them it landed.
                 *
                 * Core Haptics, because it is the only thing on iOS that can be
                 * asked for a duration — the feedback generators give taps, not
                 * lengths. Falls back to the system vibration, which is about
                 * the same length, where Core Haptics is unavailable. */
                Self.buzz(for: 0.5)
            case "heavy":
                let gen = UIImpactFeedbackGenerator(style: .heavy)
                gen.prepare()
                gen.impactOccurred()
            case "triple":
                /* Three hard knocks, 0.15 s apart, for a card payment whose change is coming: the card has
                 * signed and may be lifted, and a second tap is on its way. The person is holding a card to
                 * the top of the phone and can see no screen, so the phone says it in a way nothing else in
                 * the app does: nothing else buzzes three times. The generator is kept alive until the last
                 * knock, and made ready first so that the first is not late. */
                let gen = UIImpactFeedbackGenerator(style: .heavy)
                gen.prepare()
                for knock in 0..<3 {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.15 * Double(knock)) { gen.impactOccurred() }
                }
            default:
                let gen = UIImpactFeedbackGenerator(style: .light)
                gen.prepare()
                gen.impactOccurred()
            }
        }
    }

    // MARK: The page's messages

    /// An action's handler: the id to answer with, and the whole message.
    typealias Handler = (FoxyBridge) -> (_ id: String, _ body: [String: Any]) -> Void

    /// Every action the page may ask for, and the one function that answers it.
    /// An action not listed here is refused. THREAT-MODEL.md §1 lists the same
    /// names, and FoxyTests fails when the two differ.
    static let handlers: [String: Handler] = [
        "scan": FoxyBridge.handleScan,
        "log": FoxyBridge.handleLog,
        "fieldLog": FoxyBridge.handleFieldLog,
        "fieldLogClear": FoxyBridge.handleFieldLogClear,
        // beta reports: a step for the queue, and the switch, the notice and what is waiting (Diagnostics.swift)
        "betaStep": FoxyBridge.handleDiagStep,
        "betaReports": FoxyBridge.handleDiagnostics,
        // REPORT A PROBLEM: the phone's line for the report, and the report itself over Tor (FoxyBridge+Problem.swift)
        "problemReport": FoxyBridge.handleProblemReport,
        "covered": FoxyBridge.handleCovered,
        "price": FoxyBridge.handlePrice,
        "candles": FoxyBridge.handleCandles,
        "clipboard": FoxyBridge.handleClipboard,
        "copy": FoxyBridge.handleCopy,
        "biometric": FoxyBridge.handleBiometric,
        // The seed and its counters, in every build (NativeSeedBridge.swift). The
        // words never cross the bridge: the page's seedRead, seedWrite and
        // seedDelete are gone, and asking for one is an unknown action.
        "seedStatus": FoxyBridge.handleSeedStatus,
        "seedCreate": FoxyBridge.handleSeedCreate,
        "seedMigrate": FoxyBridge.handleSeedMigrate,
        "countersImport": FoxyBridge.handleCountersImport,
        "counterReserve": FoxyBridge.handleCounterReserve,
        "counterReserveAt": FoxyBridge.handleCounterReserveAt,
        "counterAdvance": FoxyBridge.handleCounterAdvance,
        "counterSnapshot": FoxyBridge.handleCounterSnapshot,
        "restoreSecrets": FoxyBridge.handleRestoreSecrets,
        // The keys a payment request locks ecash to, derived from the seed at
        // NUT-13's P2PK path (Foxy/Keychain/P2PK.swift)
        "p2pkReserve": FoxyBridge.handleP2PKReserve,
        "p2pkPubkeys": FoxyBridge.handleP2PKPubkeys,
        "p2pkKey": FoxyBridge.handleP2PKKey,
        // The Ecash ID: its public keys, signatures by a payment's one-time key, the payer's proved name, and the
        // base of this phone's own throwaway keys for what it pays (Foxy/Keychain/CashuID.swift)
        "cashuIdPublic": FoxyBridge.handleCashuIdPublic,
        "cashuIdSign": FoxyBridge.handleCashuIdSign,
        "cashuIdTag": FoxyBridge.handleCashuIdTag,
        "cashuIdEphemeral": FoxyBridge.handleCashuIdEphemeral,
        // and the ID key's own signature, only for a delivery paid to it unblinded that the receiver chose to take
        "cashuIdSignUnblinded": FoxyBridge.handleCashuIdSignUnblinded,
        "seedShow": FoxyBridge.handleSeedShow,
        "seedEnter": FoxyBridge.handleSeedEnter,
        "seedAdopt": FoxyBridge.handleSeedAdopt,
        "seedCandidateForget": FoxyBridge.handleSeedCandidateForget,
        "seedWipe": FoxyBridge.handleSeedWipe,
        "seedProtection": FoxyBridge.handleSeedProtection,
        "seedProtect": FoxyBridge.handleSeedProtect,
        "orbotAccess": FoxyBridge.handleOrbotAccess,
        "orbotRefresh": FoxyBridge.handleOrbotRefresh,
        "privacy": FoxyBridge.handlePrivacy,
        "captured": FoxyBridge.handleCaptured,
        "torRetry": FoxyBridge.handleTorRetry,
        // askings on fresh circuits unanswered since a return: Tor may be asked for new circuits, once
        "torRebuild": FoxyBridge.handleTorRebuild,
        "unprotected": FoxyBridge.handleUnprotected,
        "mintRequest": FoxyBridge.handleMintRequest,
        // questions (GETs) still out on one circuit, stopped: a card clock's sources beaten or past their time (`handleMintStop`)
        "mintStop": FoxyBridge.handleMintStop,
        // a mint quote's state pushed over NUT-17 on the quote's own circuit, instant pay, behind MintPush.enabled (FoxyBridge+MintPush.swift)
        "mintQuoteSubscribe": FoxyBridge.handleMintQuoteSubscribe,
        "mintQuoteUnsubscribe": FoxyBridge.handleMintQuoteUnsubscribe,
        "hostsKnown": FoxyBridge.handleHostsKnown,
        "isDebug": FoxyBridge.handleIsDebug,
        "previewStart": FoxyBridge.startPreview,
        "previewStop": FoxyBridge.handlePreviewStop,
        // NAME CARD's field, the phone's own over the page's, with its keyboard up and no tap (NameFieldHost.swift)
        "nameFieldStart": FoxyBridge.startNameField,
        "nameFieldStop": FoxyBridge.handleNameFieldStop,
        "notify": FoxyBridge.notify,
        // the reminder after fifteen days away, made on the phone (Reminder.swift)
        "reminder": FoxyBridge.handleReminder,
        // (Build 34) SOMETHING NEW: the switch and the first home screen's one ask (Foxy/Notify/SomethingNew.swift)
        "somethingNew": FoxyBridge.handleSomethingNew,
        "share": FoxyBridge.handleShare,
        // a text kept outside Foxy as a file the person puts where they choose, never the pasteboard (TextExport.swift)
        "exportText": FoxyBridge.handleExportText,
        "openSettings": FoxyBridge.handleOpenSettings,
        "openCompany": FoxyBridge.handleOpenCompany,
        // Payment requests paid straight to the requester (FoxyBridge+Delivery.swift)
        "inboxOpen": FoxyBridge.handleInboxOpen,
        "inboxClose": FoxyBridge.handleInboxClose,
        "inboxAnswer": FoxyBridge.handleInboxAnswer,
        "reqKeyKeep": FoxyBridge.handleReqKeyKeep,
        "reqKeyDrop": FoxyBridge.handleReqKeyDrop,
        "reqInboxOpen": FoxyBridge.handleReqInboxOpen,
        "reqInboxClose": FoxyBridge.handleReqInboxClose,
        "onionPost": FoxyBridge.handleOnionPost,
        // the way to that onion opened at PAY, beside the mint's work, and let go with nothing sent (FoxyBridge+Delivery.swift)
        "onionOpen": FoxyBridge.handleOnionOpen,
        "onionDrop": FoxyBridge.handleOnionDrop,
        "httpsPost": FoxyBridge.handleHttpsPost,
        "nostrSend": FoxyBridge.handleNostrSend,
        // The till: the keys a cashier's phone delivers to, and listening on them (FoxyBridge+Till.swift)
        "tillKeyMake": FoxyBridge.handleTillKeyMake,
        "tillKeyDrop": FoxyBridge.handleTillKeyDrop,
        "tillInboxOpen": FoxyBridge.handleTillInboxOpen,
        "tillInboxClose": FoxyBridge.handleTillInboxClose,
        // The Ecash ID's inbox, on the delivery key the seed derives (FoxyBridge+CashuID.swift)
        "cashuIdInboxOpen": FoxyBridge.handleCashuIdInboxOpen,
        "cashuIdInboxClose": FoxyBridge.handleCashuIdInboxClose,
        // and on the recovery key, for this phone's own copies after a restore
        "cashuIdCopiesOpen": FoxyBridge.handleCashuIdCopiesOpen,
        // A Cashu Card's boxes: money sent to it for pickup, and pickup proofs (FoxyBridge+CardMail.swift)
        "cardMailLook": FoxyBridge.handleCardMailLook,
        // A Cashu Card 3.3's daily mailbox for its printed code, one box on one circuit, and its viewing key (FoxyBridge+QrBox.swift)
        "qrBoxAsk": FoxyBridge.handleQrBoxAsk,
        // a note about money this phone sent to a card's printed code, stamped and posted to the four relays (FoxyBridge+QrBox.swift)
        "qrNotePost": FoxyBridge.handleQrNotePost,
        "cardViewKey": FoxyBridge.handleCardViewKey,
        // Tap to pay: an invoice handed between two phones over Bluetooth (FoxyBridge+Tap.swift)
        "tapReceiveStart": FoxyBridge.handleTapReceiveStart,
        "tapReceiveStop": FoxyBridge.handleTapReceiveStop,
        "tapPayStart": FoxyBridge.handleTapPayStart,
        "tapChange": FoxyBridge.handleTapChange,
        "tapChangeKept": FoxyBridge.handleTapChangeKept,
        "tapAsking": FoxyBridge.handleTapAsking,
        "tapChangeDue": FoxyBridge.handleTapChangeDue,
        "tapQuote": FoxyBridge.handleTapQuote,
        "tapTerms": FoxyBridge.handleTapTerms,
        "tapPayStop": FoxyBridge.handleTapPayStop,
        "bluetoothAsk": FoxyBridge.handleBluetoothAsk,
        "tapSend": FoxyBridge.handleTapSend,
        // A card that holds ecash, held to the phone (FoxyBridge+Flashcard.swift)
        "cardBegin": FoxyBridge.handleCardBegin,
        "cardSend": FoxyBridge.handleCardSend,
        "cardSendMany": FoxyBridge.handleCardSendMany,
        "cardSay": FoxyBridge.handleCardSay,
        "cardAgain": FoxyBridge.handleCardAgain,
        "cardEnd": FoxyBridge.handleCardEnd,
        "cardTimes": FoxyBridge.handleCardTimes,
        // the page can take a card's tap now: one waiting is told at once (CardTapDelivery, PERF-CARD-13)
        "cardTapReady": FoxyBridge.handleCardTapReady,
        // sixteen random bytes for the card's proof of its key (AUTH) in this tap, made here and not by the page (B3-H7)
        "cardAuthNonce": FoxyBridge.handleCardAuthNonce,
        // whether a withdrawal's read should prove the card's key after all: read only (CardOwner.needsProof, review R2)
        "cardOwnerNeedsProof": FoxyBridge.handleCardOwnerNeedsProof,
        // A card's owner key stays in native code: the page gets its public half and signatures for a
        // fixed list of labels (NativeSeedBridge.swift)
        "cardOwnerKey": FoxyBridge.handleCardOwnerKey,
        "cardOwnerSign": FoxyBridge.handleCardOwnerSign,
        "cardOwnerApprove": FoxyBridge.handleCardOwnerApprove,
        // a card's c from the words: s sealed to the card's PIN key, or which n a c is (CardOwnerC.swift)
        "cardOwnerC": FoxyBridge.handleCardOwnerC,
        // a card's secret c, which works out its keys of each date (keys per load), kept in the keychain (CardSecrets.swift)
        "cardSecretKeep": FoxyBridge.handleCardSecretKeep,
        "cardSecretRead": FoxyBridge.handleCardSecretRead,
        // A shake of the phone presses TAP (TAP-TO-PAY.md)
        "shakeStart": FoxyBridge.handleShakeStart,
        "shakeStop": FoxyBridge.handleShakeStop,
        "awake": FoxyBridge.handleAwake,
        // The native store: one batch of the page's writes (FoxyBridge+Store.swift)
        "storePut": FoxyBridge.handleStorePut,
    ]

    /// What a message asks for, decided before anything runs.
    enum Dispatch {
        /// Not a message this bridge reads: no answer at all.
        case ignored
        case haptic(String)
        /// An action with no handler: answered with an error.
        case unknown(action: String, id: String)
        case run(Handler, id: String, body: [String: Any])
    }

    static func dispatch(_ message: Any) -> Dispatch {
        guard let body = message as? [String: Any] else { return .ignored }
        // Haptics arrive as { haptic: kind } with no action or id, so they are
        // handled before the guard below. The web side already decides when to
        // buzz and rate-limits repeats; this just makes it physical.
        if let kind = body["haptic"] as? String { return .haptic(kind) }
        guard let action = body["action"] as? String,
              let id = body["id"] as? String else { return .ignored }
        guard let handler = handlers[action] else { return .unknown(action: action, id: id) }
        return .run(handler, id: id, body: body)
    }

    /// The page Foxy staged, in its own main frame, and nothing else: the
    /// origin foxy-app://wallet that WebSchemeHandler serves it at (WebStore),
    /// scheme and host both. The page's policy refuses frames and navigation is
    /// locked to the staged files, so this should never refuse anything; if it
    /// does, a frame or another page asked for the seed, the camera or the
    /// network, and gets none. A file:// page, which the page was before, is
    /// refused like any other.
    static func answers(isMainFrame: Bool, originProtocol: String, originHost: String) -> Bool {
        isMainFrame && originProtocol == WebStore.scheme && originHost == WebStore.host
    }

    func userContentController(_ controller: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        let origin = message.frameInfo.securityOrigin
        guard Self.answers(isMainFrame: message.frameInfo.isMainFrame,
                           originProtocol: origin.protocol, originHost: origin.host) else {
            print("[foxy] bridge message refused:", origin.protocol, origin.host,
                  message.frameInfo.isMainFrame ? "main frame" : "subframe")
            return
        }
        switch Self.dispatch(message.body) {
        case .ignored:
            return
        case .haptic(let kind):
            fireHaptic(kind)
        case .unknown(let action, let id):
            resolve(id: id, text: nil, error: "Unknown action: \(action)")
        case .run(let handler, let id, let body):
            // through the store's gate: held until the writes made before it are durable
            runGated(action: body["action"] as? String ?? "", id: id, body: body) { handler(self)(id, body) }
        }
    }

    // MARK: One function per action

    // No "open": nothing used it, and it handed https links to Safari,
    // which reaches them outside Tor.

    /// The page says it has something of its own over the whole screen — the
    /// launch intro, or the CONNECTING screen — so the native splash can go
    /// without leaving a gap where the bare home shell shows through. Nothing
    /// is read from the message: it is a nudge, and the splash comes down on
    /// its own timers anyway (webView didFinish, and the 8s failsafe).
    static let pageCovered = Notification.Name("FoxyPageCovered")

    /* Screens somebody is looking at, not touching.
     *
     * An invoice on screen is held up for another phone to read, and the
     * connecting screen is watched while nothing is tapped — so iOS dims and
     * then locks in the middle of both. Asked for by the page, which is the
     * only side that knows which screen is up, and given back the moment that
     * screen goes: nothing here is allowed to outlive it.
     *
     * Also released whenever Foxy leaves the foreground, since iOS keeps the
     * flag per app and a stale one would be handed back a dimmed-screen bug
     * nobody could explain. */
    private func handleAwake(id: String, body: [String: Any]) {
        let on = (body["on"] as? Bool) ?? false
        DispatchQueue.main.async {
            guard UIApplication.shared.isIdleTimerDisabled != on else {
                self.resolve(id: id, text: "ok", error: nil)
                return
            }
            UIApplication.shared.isIdleTimerDisabled = on
            print("[foxy] screen kept awake:", on ? "yes" : "no")
            self.resolve(id: id, text: "ok", error: nil)
        }
    }

    /// Let the screen sleep again. Called as Foxy goes to the background: the
    /// flag belongs to the app, not the screen, so one left set would outlive
    /// the page that asked for it.
    static func letScreenSleep() {
        guard UIApplication.shared.isIdleTimerDisabled else { return }
        UIApplication.shared.isIdleTimerDisabled = false
        print("[foxy] screen kept awake: no (Foxy went away)")
    }


    private func handleCovered(id: String, body: [String: Any]) {
        NotificationCenter.default.post(name: Self.pageCovered, object: nil)
        // and the route, once a page, for a page that started after it last changed
        tellPageTheRoute()
        resolve(id: id, text: "ok", error: nil)
    }

    /// The full-screen scanner.
    private func handleScan(id: String, body: [String: Any]) {
        presentScanner(id: id, prompt: Self.scannerPrompt(body["prompt"]))
    }

    /// Fixed wording only: the page does not write what a native screen says (I8).
    static func scannerPrompt(_ asked: Any?) -> String {
        let text = asked as? String ?? ""
        return scannerPrompts.contains(text) ? text : ""
    }

    /// JavaScript logs, forwarded so they show up in Xcode's console
    /// alongside the native ones — Safari's inspector is not always to hand.
    private func handleLog(id: String, body: [String: Any]) {
        print("[foxy-js]", body["text"] as? String ?? "")
        resolve(id: id, text: "ok", error: nil)
    }

    /// What Foxy has been doing, for the ERRORS and LOGS screens: the native
    /// lines and the page's own, in one list, redacted on the way in
    /// (FieldLog). `bad` for the short list.
    private func handleFieldLog(id: String, body: [String: Any]) {
        resolve(id: id, text: FieldLog.json(onlyBad: (body["bad"] as? Bool) ?? false), error: nil)
    }

    private func handleFieldLogClear(id: String, body: [String: Any]) {
        FieldLog.clear()
        print("[foxy] the log was cleared from the LOGS screen")
        resolve(id: id, text: "ok", error: nil)
    }

    /// One step for the beta reports' queue. Every field is checked against the
    /// fixed lists there and the whole step dropped on any mismatch; off a beta
    /// build, before the notice, or with the switch off, nothing is kept.
    ///
    /// (Build 32) Answered at once and kept on the reports' own queue (`Diagnostics.flushQueue`): keeping one writes the
    /// queue's file, which on the main thread sat in the way of the payment the step measured. The page never reads the
    /// answer.
    private func handleDiagStep(id: String, body: [String: Any]) {
        resolve(id: id, text: "queued", error: nil)
        Diagnostics.flushQueue.async { Diagnostics.shared.record(body) }
    }

    /// The BETA REPORTS switch, the notice, DELETE, and what is waiting, word for
    /// word. `op` is one of five words; anything else only reads. (The keeper, 2026-12-12) TESTER CODE and PAIR CODE are gone:
    /// the old code asks only read.
    private func handleDiagnostics(id: String, body: [String: Any]) {
        let beta = Diagnostics.shared
        switch body["op"] as? String {
        case "seen": beta.markSeen()
        case "on": beta.setOn(true)
        case "off": beta.setOn(false)
        case "clear": beta.clear()
        default: break
        }
        resolve(id: id, text: beta.pageState(), error: nil)
    }

    /// The price, fetched natively. Two reasons: a file-loaded page cannot
    /// call these APIs cross-origin, and Coinbase refuses Tor exits — so
    /// the price silently stopped updating once everything went over Tor.
    ///
    /// mempool.space's onion leads. What was slow was never Tor:
    /// it was clearnet services turning Tor exits away — Coinbase outright,
    /// Cloudflare with a challenge, the rest by rate-limiting an exit address
    /// thousands of people share. Each refusal cost a four-second timeout, six
    /// times over, and a device log showed eight seconds of them
    /// after a circuit that had taken two. An onion has no exit in its path,
    /// so there is nothing to refuse it, and mempool answers it from its own
    /// cache. The address is the one mempool.space publishes in its
    /// Onion-Location header.
    /// mempool.space's own onion, as its Onion-Location header gives it.
    /// Public, and the same for everybody: it names nothing about this phone.
    static let mempoolOnion = "mempoolhqx4isw62xs7abwphsq7ldayuidyx2v2oethdhhj6mlo2r6ad.onion"

    /// One circuit label for the price, made when the app starts. Within a
    /// session the asks ride the circuit already built, so only the first
    /// pays for the rendezvous; a new one each launch keeps the price from
    /// being a thread between sessions, and it is never a mint's circuit.
    private static let priceCircuit = MintCircuit.label(nil)

    private func handlePrice(id: String, body: [String: Any]) {
        // Tor, or the open connection if the person chose it, or refused.
        guard Route.available else {
            self.resolve(id: id, text: "", error: Route.refusal)
            return
        }
        // Six sources, tried in order, each with a short timeout. Over Tor
        // any single one can hang — mempool.space timed out at 10s and the
        // whole price fetch went with it, so each clearnet attempt gets 4s and
        // there are five more to fall through to.
        //
        // mempool's onion leads, and Kraken follows it: of the clearnet six
        // Kraken is the one that has answered every time over Tor. Coinbase
        // stays last because it turns Tor exits away.
        //
        // mempool.space over clearnet is gone, rather than kept behind its own
        // onion. A payment typed in dollars needs two sources within 2% of
        // each other before any sats move, and PriceWalk compares figures, not
        // who sent them: one operator answering twice would have satisfied
        // that check alone. The six left are six different operators.
        let sources: [(String, (Any) -> Double?)] = [
            ("http://\(Self.mempoolOnion)/api/v1/prices", { j in
                ((j as? [String: Any])?["USD"] as? NSNumber)?.doubleValue
            }),
            ("https://api.kraken.com/0/public/Ticker?pair=XBTUSD", { j in
                guard let r = (j as? [String: Any])?["result"] as? [String: Any],
                      let pair = r.values.first as? [String: Any],
                      let c = pair["c"] as? [Any],
                      let last = c.first as? String else { return nil }
                return Double(last)
            }),
            ("https://www.bitstamp.net/api/v2/ticker/btcusd/", { j in
                guard let last = (j as? [String: Any])?["last"] as? String else { return nil }
                return Double(last)
            }),
            ("https://blockchain.info/ticker", { j in
                guard let usd = (j as? [String: Any])?["USD"] as? [String: Any] else { return nil }
                return (usd["last"] as? NSNumber)?.doubleValue
            }),
            ("https://api.gemini.com/v1/pubticker/btcusd", { j in
                guard let last = (j as? [String: Any])?["last"] as? String else { return nil }
                return Double(last)
            }),
            ("https://api.coinbase.com/v2/prices/BTC-USD/spot", { j in
                guard let d = (j as? [String: Any])?["data"] as? [String: Any],
                      let a = d["amount"] as? String else { return nil }
                return Double(a)
            })
        ]

        // Six sources at 4s each is 24s of worst case, and the page gives up
        // at 14s — so the chain gets its own deadline rather than working
        // through a list nobody is listening to any more. Failures are
        // usually instant refusals, so this only bites when everything hangs.
        //
        /* Through a bridge that walk could not work. With IsolateDestAddr
         * every source is a new destination and needs its own circuit, and
         * through obfs4 a first circuit took 3 to 24 seconds in simulator
         * trials. Each source timed out at 4 seconds before
         * its circuit existed, the walk gave up at 12 with the mint check
         * beside it, and the confirming check, finding nothing had got
         * through, tore down the circuits that were about to carry both.
         * So on a bridge two sources are asked at once, each given 20
         * seconds, the next starting as either fails, and the whole
         * request 30. The page waits a little longer than each limit
         * (12-reading-and-price.js).
         *
         * Direct used to keep one at a time — a direct circuit is there in
         * about a second, and a source that hangs is better dropped fast.
         * Two at a time now, because source 1 is an onion: reaching one means
         * fetching its descriptor and meeting it at a rendezvous point, which
         * on the first ask of a session is seconds of work, and four would
         * drop it before it began. So the onion gets a longer deadline of its
         * own (onion:) and Kraken starts beside it rather than behind it: a
         * cold onion can never make the price later than it was, and when the
         * exits are being refused the onion is the one that answers. */
#if canImport(Tor)
        let bridged = TorService.isRunning && TorService.transport != .direct
#else
        let bridged = false
#endif
        /* (Build 34) One source by name, for the one price at every mint (build/wallet/98b-one-price.js): Flash's, the price
         * Forge uses, and the two it is checked against, mempool's onion and Kraken, each asked on its own so the page can weigh
         * them. The same route and timeouts as the walk below. Circuits: mempool's onion and Kraken ride the price's own label
         * as in the walk; Flash goes with no label, so it rides a circuit of its own destination (IsolateDestAddr); none the mint's.
         * Nothing else is named. */
        if let one = body["source"] as? String {
            priceOne(id: id, source: one, bridged: bridged, sources: sources)
            return
        }
        // agree: for a payment typed in dollars, whose sats this price decides.
        // Two sources must be within 2% of each other; one alone could be wrong.
        let agree = (body["agree"] as? Bool) ?? false
        PriceWalk(sources: sources, together: 2, perSource: bridged ? 20 : 4,
                  onion: bridged ? 25 : 10, circuit: Self.priceCircuit,
                  agree: agree) { price, error in
            self.resolve(id: id, text: price.map { String($0) } ?? "", error: price == nil ? error : nil)
        }.start(limit: agree ? (bridged ? 45 : 25) : (bridged ? 30 : 12))
    }

    /// (Build 34) One price source: "flash" (Flash's public GraphQL, POST, its answer read by PriceRules.flash and handed to the
    /// page as "<dollars a bitcoin> <Flash's time in seconds>"), or "mempool" or "kraken" (the walk's first two, one at a time,
    /// its figure as the walk gives it). Anything else is refused. No redirect is followed: Flash's answer comes from the host
    /// asked, and a POST is never turned into a GET.
    private func priceOne(id: String, source: String, bridged: Bool, sources: [(String, (Any) -> Double?)]) {
        switch source {
        case "mempool", "kraken":
            let one = sources[source == "mempool" ? 0 : 1]
            PriceWalk(sources: [one], together: 1, perSource: bridged ? 20 : 8,
                      onion: bridged ? 25 : 10, circuit: Self.priceCircuit) { price, error in
                self.resolve(id: id, text: price.map { String($0) } ?? "", error: price == nil ? error : nil)
            }.start(limit: bridged ? 26 : 11)
        case "flash":
            var req = URLRequest(url: URL(string: PriceRules.flashURL)!)
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = Data(PriceRules.flashQuery.utf8)
            req.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData
            req.timeoutInterval = bridged ? 25 : 10
            let began = Date()
            let task = Route.start(req, redirects: false) { data, response, error in
                let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                if let error {
                    print("[foxy] price source failed: flash", error.localizedDescription)
                    self.resolve(id: id, text: "", error: "Flash's price did not answer.")
                    return
                }
                guard status == 200, let data,
                      let json = try? JSONSerialization.jsonObject(with: data),
                      let got = PriceRules.flash(json) else {
                    print("[foxy] price source failed: flash answered \(status), not a usable price")
                    self.resolve(id: id, text: "", error: "Flash's price was not usable.")
                    return
                }
                print("[foxy] price", got.usd, "from flash", String(format: "in %.1fs", Date().timeIntervalSince(began)))
                self.resolve(id: id, text: "\(got.usd) \(Int64(got.at))", error: nil)
            }
            if task == nil { resolve(id: id, text: "", error: Route.refusal) }
        default:
            resolve(id: id, text: "", error: "No such price source.")
        }
    }

    /// Chart history, fetched natively for the same two reasons as the price:
    /// a file-loaded page cannot call these cross-origin, and this way the
    /// request sits behind the same gate everything else does. Kraken, so the
    /// chart and the price agree and one less company sees the traffic.
    private func handleCandles(id: String, body: [String: Any]) {
        // Tor, or the open connection if the person chose it, or refused.
        guard Route.available else {
            self.resolve(id: id, text: "", error: Route.refusal)
            return
        }
        // within what the chart offers: a number from the page must not
        // overflow the arithmetic below
        let want = min(max((body["g"] as? NSNumber)?.intValue ?? 3600, 60), 86400)
        let span = min(max((body["span"] as? NSNumber)?.intValue ?? 86400, 3600), 1461 * 86400)
        // Kraken takes minutes, from a fixed set, and returns at most 720
        // candles — so a long range steps up to a coarser interval rather
        // than coming back truncated.
        let allowed = [1, 5, 15, 30, 60, 240, 1440, 10080, 21600]
        var interval = allowed.first { $0 >= max(1, want / 60) } ?? 21600
        while span / (interval * 60) > 720, let next = allowed.first(where: { $0 > interval }) {
            interval = next
        }
        let since = Int(Date().timeIntervalSince1970) - span
        let url = URL(string: "https://api.kraken.com/0/public/OHLC?pair=XBTUSD"
                      + "&interval=\(interval)&since=\(since)")!
        var creq = URLRequest(url: url)
        creq.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        creq.timeoutInterval = 12
        let candleTask = Route.start(creq) { data, _, error in
            if let error {
                self.resolve(id: id, text: "", error: error.localizedDescription)
                return
            }
            guard let data,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let result = json["result"] as? [String: Any] else {
                self.resolve(id: id, text: "", error: "unreadable candles")
                return
            }
            // the pair key varies (XXBTZUSD), so take the first array value
            let series = result.values.compactMap { $0 as? [[Any]] }.first ?? []
            // finite numbers only: one "NaN" here made JSONSerialization raise, and the app ended (FSU-H2)
            let rows: [[Double]] = series.compactMap { row in
                guard row.count > 4 else { return nil }
                return PriceRules.candle(time: (row[0] as? NSNumber)?.doubleValue, close: Double(String(describing: row[4])))
            }
            guard let out = try? JSONSerialization.data(withJSONObject: rows),
                  let text = String(data: out, encoding: .utf8) else {
                self.resolve(id: id, text: "", error: "could not encode candles")
                return
            }
            print("[foxy] candles:", rows.count, "at", interval, "min")
            self.resolve(id: id, text: text, error: nil)
        }
        if candleTask == nil { resolve(id: id, text: "", error: Route.refusal) }
    }

    private func handleClipboard(id: String, body: [String: Any]) {
        // in front, nothing of Foxy's over the page, one at a time, quiet after an empty read (ClipboardAsk, review F6); and
        // not yet in front after a focus given back (Face ID's sheet): held for it, three seconds at most (ClipboardAsk.onAsk)
        let others = ClipboardAsk.refusal(active: true, nativeScreenUp: presenter?.presentedViewController != nil,
                                          reading: clipboardReading, quietUntil: clipboardQuietUntil, now: Date())
        let state = UIApplication.shared.applicationState
        switch ClipboardAsk.onAsk(active: state == .active, others: others, waiting: clipboardWaiting != nil,
                                  background: state == .background, awaySinceFront: clipboardAway, faceAsking: face.holdsAsks) {
        case .read:
            readClipboard(id: id)
        case .wait:
            holdClipboard(id: id)
        case .empty(let why):
            print("[foxy] clipboard: not read, \(why)")
            resolve(id: id, text: "", error: nil)
        }
    }

    /// The one ask held for Foxy to be in front (ClipboardAsk.onAsk), and its turn: the time-out of an earlier hold ends
    /// nothing of a later one. Main queue only.
    private var clipboardWaiting: (id: String, at: Date, turn: Int)?
    private var clipboardWaitTurn = 0
    private lazy var clipboardFront = FrontAgain(name: UIApplication.didBecomeActiveNotification) { [weak self] in
        self?.clipboardInFront()
    }
    /// Whether Foxy has been in the background since it was last in front (the page's lock goes up on that return), and
    /// the watch that clears it as Foxy comes to the front. True until Foxy is first in front in a run (`init`): a run
    /// launched in the background (the Bluetooth accessory) holds nothing for its first time in front. Main queue only.
    private var clipboardAway = true
    private lazy var clipboardBack = FrontAgain(name: UIApplication.didBecomeActiveNotification) { [weak self] in
        self?.clipboardAway = false
    }

    override init() {
        super.init()
        if UIApplication.shared.applicationState == .active { clipboardAway = false } else { clipboardBack.hold() }
    }
    /// What the phone knows of Foxy's lock: its Face ID prompts (`handleBiometric`, FaceLockSeen). Main queue only.
    private var face = FaceLockSeen()

    private func holdClipboard(id: String) {
        clipboardWaitTurn += 1
        let turn = clipboardWaitTurn
        clipboardWaiting = (id, Date(), turn)
        print("[foxy] clipboard: waiting for Foxy to be in front")
        clipboardFront.hold()
        DispatchQueue.main.asyncAfter(deadline: .now() + ClipboardAsk.frontWait) { [weak self] in
            guard let self, self.clipboardWaiting?.turn == turn else { return }
            self.endClipboardWait("Foxy did not come to the front in time")
        }
    }

    /// Foxy is in front with an ask held: the whole guard again, then the read (`hasStrings` first), or the empty answer.
    private func clipboardInFront() {
        guard let held = clipboardWaiting else { return }
        let now = Date()
        let others = ClipboardAsk.refusal(active: true, nativeScreenUp: presenter?.presentedViewController != nil,
                                          reading: clipboardReading, quietUntil: clipboardQuietUntil, now: now)
        let step = ClipboardAsk.onFront(active: UIApplication.shared.applicationState == .active, others: others,
                                        heldAt: held.at, now: now, awaySinceFront: clipboardAway,
                                        faceAsking: face.asking > 0,
                                        faceRefusedSince: face.refusedSince(held.at))
        guard step == .read else {
            if case .empty(let why) = step { endClipboardWait(why) }
            return
        }
        clipboardWaiting = nil
        clipboardFront.drop()
        print("[foxy] clipboard: Foxy is in front, the read goes ahead")
        readClipboard(id: held.id)
    }

    /// The held ask answered as an empty clipboard (out of time, Foxy away, the page gone, the lock still up).
    private func endClipboardWait(_ why: String) {
        guard let held = clipboardWaiting else { return }
        clipboardWaiting = nil
        clipboardFront.drop()
        print("[foxy] clipboard: the wait ended without a read, \(why)")
        resolve(id: held.id, text: "", error: nil)
    }

    /// Copy, with an expiry for things that are money.
    ///
    /// An ecash token is a bearer instrument: whoever holds the text can
    /// spend it. On the general pasteboard it has no expiry and iOS pushes
    /// it to every iCloud-paired Mac and iPad. Only native code can say
    /// otherwise, so the page asks here for anything sensitive.
    private func handleCopy(id: String, body: [String: Any]) {
        let text = body["text"] as? String ?? ""
        let sensitive = (body["sensitive"] as? Bool) ?? false
        if text.isEmpty {
            resolve(id: id, text: "", error: "nothing to copy")
            return
        }
        DispatchQueue.main.async {
            if sensitive {
                UIPasteboard.general.setItems(
                    [[UTType.utf8PlainText.identifier: text]],
                    options: [
                        .localOnly: true,
                        .expirationDate: Date().addingTimeInterval(120),
                    ])
                print("[foxy] copied \(text.count) chars, device-only, expires in 120s")
            } else {
                UIPasteboard.general.string = text
            }
            // words copied here are refused on the restore screen (SeedPasteboard)
            SeedPasteboard.foxyWrote()
            self.resolve(id: id, text: "ok", error: nil)
        }
    }

    /// Face ID or Touch ID, for the screen lock.
    ///
    /// Three answers, not two: "unavailable" means the device has no
    /// enrolled biometrics, which is different from the user refusing.
    /// Offering a Face ID button on a device that has none would be a
    /// control that cannot work.
    ///
    /// `passcode: true` lets the phone's own passcode stand in for a face.
    /// The lock screen asks for that, and nothing else does.
    ///
    /// Why the difference. Biometrics alone is right for a question — "use
    /// Face ID?" — and for a second check in front of one action, where a
    /// refusal costs nothing: Foxy's own PIN is still there behind it. It is
    /// wrong for the lock over the whole wallet, because when Face ID is the
    /// ONLY thing set there is nothing behind it: a face that will not scan —
    /// a mask, sunglasses, a bandaged hand on Touch ID — would mean the money
    /// cannot be reached at all. With the passcode allowed, the lock is as
    /// strong as the phone's own, and somebody who can unlock the phone could
    /// open Foxy regardless, so it gives nothing away.
    private func handleBiometric(id: String, body: [String: Any]) {
        let passcode = (body["passcode"] as? Bool) ?? false
        let policy: LAPolicy = passcode ? .deviceOwnerAuthentication
                                        : .deviceOwnerAuthenticationWithBiometrics
        let ctx = LAContext()
        // no "Enter Password" on the biometrics-only path; Foxy has its own PIN
        if !passcode { ctx.localizedFallbackTitle = "" }
        var authError: NSError?
        guard ctx.canEvaluatePolicy(policy, error: &authError) else {
            resolve(id: id, text: "unavailable", error: nil)
            return
        }
        // seed reads made while this is up wait for its answer (SeedVault.awaitLockAnswer)
        let asking = SeedVault.lockPromptBegan()
        // and a clipboard read is not made while it is up, nor after a no (ClipboardAsk.onFront): the lock is still up
        face.began()
        ctx.evaluatePolicy(policy,
                           localizedReason: FoxyLang.t(Self.biometricReason(body["reason"]))) { ok, _ in
            // the seed read after an unlock uses this approval instead of asking again
            if ok { SeedVault.noteUnlock(ctx) }
            SeedVault.lockPromptAnswered(asking)
            // before the page hears the answer (resolve is queued on main after this)
            DispatchQueue.main.async {
                self.face.answered(ok, at: Date())
            }
            self.resolve(id: id, text: ok ? "yes" : "no", error: nil)
        }
    }

    /// The page picks one of these, never its own words: a prompt whose
    /// text a script wrote could ask for Face ID for anything. Every step the
    /// page puts its lock in front of says which (the till's, adding a mint,
    /// a PIN, the Ecash IDs; POS-M7, AUTH-L3), the trailing full stop left off;
    /// anything else is asked as "Unlock Foxy".
    static let biometricReasons = ["Unlock Foxy", "Leave POS mode",
                                   "To open the till", "To close the till", "To show the cashier codes",
                                   "To work a till at a new mint", "To add a mint", "To add this mint", "To use this mint",
                                   "To keep it at a new mint", "To set a PIN", "To change your PIN", "To see your Ecash IDs",
                                   // (Build 34) SEND ALL, before it sends
                                   "Send everything"]

    static func biometricReason(_ asked: Any?) -> String {
        let text = asked as? String ?? ""
        return biometricReasons.contains(text) ? text : "Unlock Foxy"
    }

    /// ALLOW FOXY IN ORBOT: Orbot's own approval screen, for a key with bypass.
    private func handleOrbotAccess(id: String, body: [String: Any]) {
        OrbotLink.requestAccess { opened in
            self.resolve(id: id, text: opened ? "opened" : "no", error: nil)
        }
    }

    /// Poll Orbot now, instead of waiting out the fifteen-second timer.
    ///
    /// TRY AGAIN on the quiet-Orbot screen calls this. Retrying Tor there is
    /// useless on its own — Tor is not what is wrong — and the state the page
    /// is deciding on can be a quarter-minute old, which is long enough for
    /// somebody who has just fixed Orbot to tap the button and be told nothing
    /// changed.
    private func handleOrbotRefresh(id: String, body: [String: Any]) {
        OrbotLink.refresh {
            self.resolve(id: id, text: OrbotLink.name, error: nil)
        }
    }

    /// Where traffic goes. Also pushed on every change; this answers a page
    /// that asks before it has heard a push.
    private func handlePrivacy(id: String, body: [String: Any]) {
        resolve(id: id, text: Route.snapshot(), error: nil)
    }

    /// Whether the screen is being recorded or mirrored, for a page that
    /// starts while it already is. Changes are pushed after that.
    private func handleCaptured(id: String, body: [String: Any]) {
        resolve(id: id, text: FoxyBridge.screenCaptured(presenter) ? "yes" : "no", error: nil)
    }

    /// RETRY on the failure screen, and the warning row.
    /// RETRY, and RESTART TOR on the connecting screen: the full reset
    /// (`TorService.restart`), not a nudge on whatever link is there.
    private func handleTorRetry(id: String, body: [String: Any]) {
#if canImport(Tor)
        TorService.restart("the person asked")
#endif
        resolve(id: id, text: Route.snapshot(), error: nil)
    }

    /// The page has asked again on another circuit `silent` times in a row,
    /// each left unanswered, since Foxy came back from the background: Tor may
    /// be asked for new circuits (`TorService.silentAskings`, at most once per
    /// return and never within a minute of the last), and after those, once
    /// more askings go unanswered with no host answering anything, Tor's
    /// network switched off and on (at most once per return, never within five
    /// minutes of the last, never with a swap or restore out). Answers
    /// "rebuilding" or "restarting" when it did, else why not.
    private func handleTorRebuild(id: String, body: [String: Any]) {
        let silent = (body["silent"] as? Int) ?? 0
#if canImport(Tor)
        resolve(id: id, text: TorService.silentAskings(max(0, min(silent, 1000)), moneyOut: moneyOutOverTor), error: nil)
#else
        resolve(id: id, text: "no control link", error: nil)
#endif
    }

    /// CONTINUE UNPROTECTED, for this session. Turning it on needs a tap
    /// on an alert iOS draws: the page can ask, but no script can answer.
    /// Turning it off needs nothing. Ignored while Tor is up.
    private func handleUnprotected(id: String, body: [String: Any]) {
        let on = (body["on"] as? Bool) ?? false
        if !on {
            Route.unprotected = false
            pushPrivacy()
            resolve(id: id, text: Route.snapshot(), error: nil)
            return
        }
#if canImport(Tor)
        if TorService.isRunning {
            resolve(id: id, text: Route.snapshot(), error: nil)
            return
        }
#endif
        confirmUnprotected { confirmed in
#if canImport(Tor)
            Route.unprotected = confirmed && !TorService.isRunning
#else
            Route.unprotected = confirmed
#endif
            print("[foxy] unprotected:", Route.unprotected, confirmed ? "(confirmed in the iOS alert)" : "(declined)")
            self.pushPrivacy()
            self.resolve(id: id, text: Route.snapshot(), error: nil)
        }
    }

    /// A mint request through the SOCKS proxy.
    ///
    /// With Tor down the connection to 127.0.0.1 is refused and this fails,
    /// including for a request already in flight when the daemon dies —
    /// which is the half the page's gate cannot do.
    private func handleMintRequest(id: String, body: [String: Any]) {
        guard let raw = body["url"] as? String, let url = URL(string: raw) else {
            resolve(id: id, text: nil, error: "That is not a mint address Foxy will use.")
            return
        }
        // https, or http to an .onion, and a host Foxy will ask for. The
        // same rules are applied again to every redirect, by the session.
        /* An .onion refused only because Tor was not up that moment, while it
         * is on its way back (a control link being reconnected), is checked
         * once more when Tor is up, or after a few seconds. */
        TorReturn.onionWhenTorIsBack(problem: { Route.urlProblem(url) }, needsTor: Route.onionNeedsTor,
                                     torComing: { Self.torOnItsWay }, wait: { then in
            print("[foxy] mint request to", LogRedaction.host(url.host), "waits for Tor, on its way back, before it is asked")
            Self.whenTorUp(then)
        }) { problem in
            if let problem {
                self.resolve(id: id, text: nil, error: problem)
                return
            }
            // GET or POST, before anything is asked of the person
            guard let method = Self.mintMethod(body) else {
                self.resolve(id: id, text: nil, error: "That is not a request Foxy will send.")
                return
            }
            // Tor, or the open connection if the person chose it, or refused.
            guard Route.available else {
                self.resolve(id: id, text: nil, error: Route.refusal)
                return
            }
            // A host Foxy has not used is asked about first, in an alert iOS
            // draws (HostApprovals). A script cannot answer it.
            let host = url.host ?? ""
            guard HostApprovals.isApproved(host) else {
                HostApprovals.ask(host, on: self.presenter) { allowed in
                    if allowed {
                        self.sendMintRequest(id: id, body: body, url: url, method: method)
                    } else {
                        self.resolve(id: id, text: nil, error: "You did not allow Foxy to contact \(HostApprovals.normal(host)).")
                    }
                }
                return
            }
            self.sendMintRequest(id: id, body: body, url: url, method: method)
        }
    }

    /// Tor on its way up, for an .onion that waits for it (`TorReturn.onionWhenTorIsBack`).
    private static var torOnItsWay: Bool {
#if canImport(Tor)
        return TorService.onItsWay
#else
        return false
#endif
    }

    private static func whenTorUp(_ then: @escaping () -> Void) {
#if canImport(Tor)
        TorService.whenUp(within: TorReturn.onionWaitsForTor, then)
#else
        then()
#endif
    }

    /// The methods a mint, a lightning-address server or an LNURL callback is
    /// asked with: cashu-ts sends GET and POST, and nothing else in the wallet
    /// sends any. Anything else the page names is refused, not sent (audit
    /// I9). No method at all is a GET, as before.
    static func mintMethod(_ body: [String: Any]) -> String? {
        let method = (body["method"] as? String ?? "GET").uppercased()
        return ["GET", "POST"].contains(method) ? method : nil
    }

    /// The mints and payment addresses a wallet already used, once: the first
    /// time this version runs (HostApprovals.carryOver). Later calls change nothing.
    private func handleHostsKnown(id: String, body: [String: Any]) {
        HostApprovals.carryOver((body["hosts"] as? [String]) ?? [])
        resolve(id: id, text: "ok", error: nil)
    }

    /// Is this a debug build? The page asks before mirroring its console
    /// to the native log, which would otherwise walk around the release
    /// guard that silences it.
    private func handleIsDebug(id: String, body: [String: Any]) {
        #if DEBUG
        resolve(id: id, text: "yes", error: nil)
        #else
        resolve(id: id, text: "no", error: nil)
        #endif
    }

    private func handlePreviewStop(id: String, body: [String: Any]) {
        live?.stop()
        resolve(id: id, text: "", error: nil)
    }

    private func handleShare(id: String, body: [String: Any]) {
        presentShare(id: id, text: body["text"] as? String ?? "")
    }

    private func handleExportText(id: String, body: [String: Any]) {
        presentTextExport(id: id, text: body["text"] as? String ?? "", label: body["label"] as? String ?? "")
    }

    /// Foxy's own page in Settings, and nothing else: the one URL iOS gives an
    /// app for this. For a permission refused once — Bluetooth, the camera —
    /// which iOS never asks about again, so the button on the page is the only
    /// way back.
    private func handleOpenSettings(id: String, body: [String: Any]) {
        guard let url = URL(string: UIApplication.openSettingsURLString) else {
            resolve(id: id, text: nil, error: "No settings page to open.")
            return
        }
        DispatchQueue.main.async {
            UIApplication.shared.open(url, options: [:]) { ok in
                self.resolve(id: id, text: ok ? "ok" : nil, error: ok ? nil : "Settings would not open.")
            }
        }
    }

    /* Five web addresses and no others: the GET DOLLARS screen's four, and `foxycard`, Foxy's own page that the card's learn-more screen opens (SEND > BANK ACCOUNT's
     * OPEN STRIKE, OPEN RIVER and OPEN CASH APP are three of them). The page
     * says which by name; the address itself is here, so nothing the page
     * holds can become a URL this app opens. It opens in the phone's browser,
     * outside Foxy and outside its Tor connection. */
    static let companySites: [String: String] = [
        "cashapp": "https://cash.app",
        "strike": "https://strike.me",
        "river": "https://river.com",
        "flash": "https://getflash.io",
        "foxycard": "https://getfoxy.io/cashucard",
    ]

    private func handleOpenCompany(id: String, body: [String: Any]) {
        guard let which = body["which"] as? String, let site = Self.companySites[which],
              let url = URL(string: site) else {
            resolve(id: id, text: nil, error: "Not one of the listed sites.")
            return
        }
        DispatchQueue.main.async {
            UIApplication.shared.open(url, options: [:]) { ok in
                self.resolve(id: id, text: ok ? "ok" : nil, error: ok ? nil : "The browser would not open.")
            }
        }
    }

    private func presentScanner(id: String, prompt: String) {
        // nothing of NAME CARD's field of the phone's own under a native screen (review 2026-11-23)
        closeNameField(tellPage: true)
        // (outside audit #3, Android M8 parity) never asked from the background: it would come up over FOXY IS LOCKED
        guard UIApplication.shared.applicationState != .background else {
            resolve(id: id, text: nil, error: "Foxy is not in front.")
            return
        }
        guard let presenter else {
            resolve(id: id, text: nil, error: "Nothing to present the scanner from.")
            return
        }
        let scanner = QRScannerViewController(prompt: FoxyLang.t(prompt)) { [weak self] result in
            self?.scannerOpen = nil
            switch result {
            case .success(let text):  self?.resolve(id: id, text: text, error: nil)
            case .failure(let error): self?.resolve(id: id, text: nil, error: error.localizedDescription)
            }
        }
        scanner.modalPresentationStyle = .fullScreen
        scannerOpen = scanner
        presenter.present(scanner, animated: true)
    }

    /// Foxy going to the background (LOCK-H2). What Foxy presents over the page is a native view above it, and so above
    /// FOXY IS LOCKED once the cover comes off on the way back: a share sheet holding a bearer token, the export sheet
    /// holding every unclaimed token, the full-screen scanner, an alert asking a yes. They all go now: the alerts answered
    /// no, the scan cancelled, the export's file deleted and its answer "cancelled", the share sheet closed, and the live
    /// camera pane stopped (the page puts it back once the lock is down, `syncPreview`). Main queue only.
    func closeForBackground() {
        backgroundGen += 1
        // a clipboard ask held for Foxy to be in front is answered empty, and none is held until Foxy has been in front again
        endClipboardWait("Foxy went to the background")
        clipboardAway = true
        // and a Face ID "no" before it says nothing more: the lock is asked afresh on the way back (FaceLockSeen, L2)
        face.wentToBackground()
        clipboardBack.hold()
        live?.stop()
        // and NAME CARD's field of the phone's own, with its keyboard: laid again by the page once Foxy is back and any lock is down
        closeNameField(tellPage: true)
        /* (outside audit #3, iOS LOW) and every screen's watch of a case: its lookup in flight stopped and told the page, its
         * circuits closed, as the page itself ends it when put away (10-pin.js `rpWatchStop`), in case the page is held first */
        endReplyWatch(nil, tellPage: true)
        NativePrompts.shared.cancelAll()
        scannerOpen?.cancelForBackground()
        scannerOpen = nil
        if let open = exportOpen {
            exportOpen = nil
            TextExport.remove(open.file)
            resolve(id: open.id, text: "cancelled", error: nil)
        }
        if let presenter, let shown = presenter.presentedViewController,
           shown is UIActivityViewController || shown is UIAlertController {
            presenter.dismiss(animated: false)
        }
    }

    /// Show the camera inside a rectangle the page measured for us.
    ///
    /// The preview sits above the web view rather than behind it. Punching a
    /// transparent hole through the page would mean every ancestor of the pane
    /// going transparent too, which is fragile; covering the pane is not.
    /// The scanner's wording, from this list or the default.
    private static let scannerPrompts: Set<String> = ["Scan an ecash token", "Scan the mint address", "Scan what they sent", "Scan an Ecash ID"]

    /// The page is gone (its process ended, or it is loading again): no camera
    /// preview of its stays over whatever comes next (I7).
    func pageGone() {
        // the next page has not been given the route yet (`tellPageTheRoute`)
        routePage += 1
        routeTold = false
        live?.stop()
        closeNameField(tellPage: false)
        // and no seed kept for its secrets, and no typed words (SeedVault drops them)
        SeedVault.forgetNativeSeed()
        // and no seed screen of Foxy's left for a page that is not there
        SeedScreens.closeAll()
        // and no owner key noted for a card (red team 2026-11-24)
        forgetCardOwnerKeys()
        nameAgain.drop()
        // and no clipboard ask held for a page that is gone
        endClipboardWait("the page went")
        // and nothing advertised or searched for on behalf of a page that is gone
        stopTap()
        // and no Ecash ID inbox, and no card's box being looked in, for a page that is gone, as Foxy leaving the
        // foreground closes them (closeInboxForBackground): the next page opens its own (`cashuIdListen`,
        // `cardMailLook`), and a gone page's look and a reloaded page's no longer both hold a relay (review
        // 2026-11-20 (c), Android 493f87b). A call still waiting is answered "0" to an id the next page never made.
        closeCashuIdInbox()
        closeCardMail()
        // and no Receive QR's Nostr inbox and no till's, which went on listening for a page that was gone until the next
        // open or the background (red team 2026-11-22 NOSTR-L1): the next page opens its own (`inboxOpen`, `tillListen`)
        nostrInbox?.close()
        nostrInbox = nil
        retiringNostrInboxes.forEach { $0.close() }
        retiringNostrInboxes.removeAll()
        closeRequestSavedInbox()
        closeTillInboxes()
        // (outside audit #2, NEW-H3) and no reply lookup of a screen's watch, nor its circuit, for a page that is gone
        endReplyWatch(nil, tellPage: false)
        // and no mint's quote socket for a page that is gone (instant pay): the next page's watches open their own
        MintPushes.shared.endAllSilently()
        // and nothing held for it at the store's gate is ever run: it is unsent to the records that named it
        storeLink?.pageGone()
        /* and no card session left open for a page that is gone: its sheet is closed, no answer from its card reaches the next page
         * (`cardTap`), what its card said goes, and the keeper's yeses given for it are not the next page's (red team 2026-11-22 M5) */
        if let link = cardLink {
            cardLink = nil
            link.end(error: nil, text: nil)
        }
        cardSelected = false
        cardTap += 1
        cardSessionEnded()
        cardApprovals.removeAll()
    }

    private func startPreview(id: String, body: [String: Any]) {
        /* A refusal reaches the page. It used to be resolved to a promise
         * nobody awaited: the page believed the camera was up, drew nothing,
         * and never asked again while the screen stayed (SCAN FOR CHANGE,
         * and no camera). */
        func refuse(_ why: String) {
            print("[scan] the camera pane was refused: \(why)")
            resolve(id: id, text: "", error: why)
            evaluate("window.FoxyWallet && window.FoxyWallet._previewRefused(\(Self.literalStatic(why)))")
        }
        // (outside audit #3, Android M8 parity) never asked from the background: it would come up over FOXY IS LOCKED
        guard UIApplication.shared.applicationState != .background else {
            refuse("Foxy is not in front.")
            return
        }
        guard let presenter, let webView else {
            refuse("Nothing to show the camera in.")
            return
        }
        let rect = CGRect(
            x: body["x"] as? Double ?? 0,
            y: body["y"] as? Double ?? 0,
            width: body["w"] as? Double ?? 0,
            height: body["h"] as? Double ?? 0
        )
        guard [rect.origin.x, rect.origin.y, rect.width, rect.height].allSatisfy(\.isFinite),
              rect.width > 40, rect.height > 40 else {
            refuse("That pane is too small for a camera (\(Int(rect.width))x\(Int(rect.height))).")
            return
        }
        // on screen, inside the page: a preview parked out of sight ran the camera
        // with only the system indicator to show it (audit I7)
        guard webView.bounds.insetBy(dx: -1, dy: -1).contains(rect) else {
            refuse("The camera pane must be on screen (at \(Int(rect.origin.x)),\(Int(rect.origin.y)) "
                   + "\(Int(rect.width))x\(Int(rect.height)) in \(Int(webView.bounds.width))x\(Int(webView.bounds.height))).")
            return
        }

        if live == nil {
            live = LiveScanner(onCode: { [weak self] text in
                // hand it to the page the same way a full-screen scan would
                self?.evaluate("window.FoxyWallet && window.FoxyWallet._liveScan(\(Self.literalStatic(text)))")
            })
            live?.attach(to: presenter.view, above: webView)
        }
        live?.show(in: rect)
        resolve(id: id, text: "ok", error: nil)
    }

    func evaluate(_ js: String) {
        DispatchQueue.main.async { self.webView?.evaluateJavaScript(js) }
    }

    static func literalStatic(_ value: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [value]),
              let arr = String(data: data, encoding: .utf8)
        else { return "null" }
        return String(arr.dropFirst().dropLast())
    }

    /// NAME CARD's field: the phone's own, laid over the page's and drawn as it is, its keyboard up at once (NameFieldRules.swift
    /// says why). Laid again, keeping what is typed and the keyboard, wherever the page measures its field anew.
    ///
    /// Only over the page's own name field: the rectangles are held to a field's box inside the web view, and what is drawn at the
    /// middle of the field is asked of the page in a world its scripts cannot change. Not while Foxy is in
    /// the background, where it would be found above FOXY IS LOCKED on the way back. A field already up that is refused goes.
    private func startNameField(id: String, body: [String: Any]) {
        guard let presenter, let webView else {
            resolve(id: id, text: nil, error: "Nothing to lay the field over.")
            return
        }
        func num(_ k: String) -> CGFloat { CGFloat((body[k] as? NSNumber)?.doubleValue ?? .nan) }
        let field = CGRect(x: num("x"), y: num("y"), width: num("w"), height: num("h"))
        let box = CGRect(x: num("bx"), y: num("by"), width: num("bw"), height: num("bh"))
        // never above a card's name, whatever the page asks (NameFieldRules.longest)
        let max = NameFieldRules.limit(body["max"])
        /* Each ask its own turn (external audit 2026-11-23): two asks in flight shared one, so the older ask's refusal, coming
         * back after the newer one was laid, closed the live field, and the page, told "ok" for it, kept its own field hidden:
         * NAME CARD with no field. Now an ask's refusal closes the field only while that ask is still the latest. */
        nameTurn.next()
        let turn = nameTurn
        func refuse(_ why: String, untilInFront: Bool = false) {
            print("[foxy] name field refused: \(why)" + (untilInFront ? "; asked for again once Foxy is in front" : ""))
            if nameTurn == turn {
                closeNameField(tellPage: false)
                if untilInFront { nameAgain.hold() }
            }
            resolve(id: id, text: nil, error: why)
        }
        let sane = NameFieldRules.sane(field: field, box: box, bounds: webView.bounds)
        guard sane else { refuse("That is not where a name field goes."); return }
        // only with Foxy in front: not in the background (FOXY IS LOCKED on the way back), nor under Control Center or a sheet of iOS's
        guard UIApplication.shared.applicationState == .active else { refuse("Foxy is not in front.", untilInFront: true); return }
        /* Never under a native screen: a seed screen is a page sheet, and a field laid under it still takes the keyboard from the
         * words' own field, and hands what is typed to the page (review 2026-11-23). */
        guard !NameFieldGuard.nativeScreenUp(presenter) else { refuse("A screen of the phone's is up."); return }
        // a stop, a close or a newer ask while the page is asked: its answer lays nothing
        webView.evaluateJavaScript(NameFieldRules.script(field: field, box: box), in: nil, in: .defaultClient) { [weak self] result in
            guard let self else { return }
            guard self.nameTurn == turn else {
                print("[foxy] name field: the page's answer came after a stop; nothing laid")
                self.resolve(id: id, text: nil, error: "Stopped.")
                return
            }
            guard case .success(let answer) = result, let look = NameFieldRules.look(answer, field: field, box: box) else {
                refuse("No name field of the page's is there.")
                return
            }
            guard UIApplication.shared.applicationState == .active else { refuse("Foxy is not in front.", untilInFront: true); return }
            guard !NameFieldGuard.nativeScreenUp(presenter) else { refuse("A screen of the phone's is up."); return }
            self.layNameField(field: field, box: box, max: max, look: look, on: presenter, over: webView)
            self.resolve(id: id, text: "ok", error: nil)
        }
    }

    private func layNameField(field: CGRect, box: CGRect, max: Int, look: NameFieldRules.Look,
                              on presenter: UIViewController, over webView: WKWebView) {
        let fresh: Bool
        let host: NameFieldHost
        if let kept = nameHost, kept.superview != nil {
            host = kept
            fresh = false
        } else {
            nameHost?.close()
            host = NameFieldHost(max: max, mayFocus: { [weak presenter] in
                presenter != nil && !NameFieldGuard.nativeScreenUp(presenter)
            }, onText: { [weak self] text in
                self?.evaluate("window.FoxyWallet && window.FoxyWallet._nameTyped(\(Self.literalStatic(text)))")
            }, onDone: { [weak self] in
                self?.evaluate("window.FoxyWallet && window.FoxyWallet._nameDone()")
            })
            presenter.view.insertSubview(host, aboveSubview: webView)
            nameHost = host
            fresh = true
            // any native screen on its way up takes it down first (SeedScreens.present, NativePrompts.alert)
            NameFieldGuard.close = { [weak self] in self?.closeNameField(tellPage: true) }
        }
        host.lay(box: box, fieldRect: field, look: look, fresh: fresh)
        nameBox = box
        nameScrollAt = webView.scrollView.contentOffset
        // the page keeps itself still under a keyboard, but where iOS moves it the field moves with it
        nameScroll = webView.scrollView.observe(\.contentOffset, options: [.new]) { [weak self] scroll, _ in
            DispatchQueue.main.async {
                guard let self, let host = self.nameHost, !self.nameBox.isNull else { return }
                let now = scroll.contentOffset
                host.frame = NameFieldRules.followed(self.nameBox, scrolledBy: CGPoint(x: now.x - self.nameScrollAt.x, y: now.y - self.nameScrollAt.y))
            }
        }
        if fresh {
            print("[foxy] name field laid at \(box)")
            host.focus()
        }
    }

    private func handleNameFieldStop(id: String, body: [String: Any]) {
        nameAgain.drop()
        closeNameField(tellPage: false)
        resolve(id: id, text: "", error: nil)
    }

    /// The phone's name field down, its keyboard with it. `tellPage`: the page did not ask, so it is told (`_nameGone`), and lays it
    /// again when it may.
    func closeNameField(tellPage: Bool) {
        nameTurn.next()
        NameFieldGuard.close = nil
        nameScroll?.invalidate()
        nameScroll = nil
        nameBox = .null
        guard let host = nameHost else { return }
        nameHost = nil
        host.close()
        if tellPage { evaluate("window.FoxyWallet && window.FoxyWallet._nameGone()") }
    }

    /// A local notification for a payment.
    ///
    /// This only fires while the app is running or freshly backgrounded — the
    /// websocket that spots the payment dies when iOS suspends the app. Real
    /// notifications with the app closed need a server holding an LNbits
    /// webhook and talking to Apple's push service; that cannot be done from
    /// inside the app.
    /// So a page that can run script cannot post a wall of banners.
    private static var lastNotifyAt = Date.distantPast

    /// The category every payment notification carries. It sets what iOS shows
    /// when previews are hidden, so a locked phone says only "Foxy".
    private static let paymentCategory = "foxy.payment"
    private static var categoryRegistered = false

    private func notify(id: String, body: [String: Any]) {
        // Any script in the page can reach this. A fake "you received 0.05
        // BTC" is a social-engineering tool, so the page does not supply text
        // at all: it names a kind, and the words are ours. Anything else,
        // including a bare `text`, is refused. The title is ours too, and there
        // is at most one every 3s.
        let text: String
        switch body["kind"] as? String {
        case "sent": text = "Payment sent"
        case "received": text = "Payment received"
        default:
            print("[foxy] notification refused — unknown kind")
            resolve(id: id, text: "", error: "unknown notification kind")
            return
        }

        let now = Date()
        guard now.timeIntervalSince(Self.lastNotifyAt) > 3 else {
            print("[foxy] notification dropped — too soon after the last")
            resolve(id: id, text: "throttled", error: nil)
            return
        }
        Self.lastNotifyAt = now

        let title = "Foxy"
        let category = Self.paymentCategory
        let center = UNUserNotificationCenter.current()
        center.delegate = Self.presenterDelegate
        if !Self.categoryRegistered {
            Self.categoryRegistered = true
            center.setNotificationCategories([UNNotificationCategory(
                identifier: category, actions: [], intentIdentifiers: [],
                hiddenPreviewsBodyPlaceholder: "Foxy", options: [])])
        }
        center.requestAuthorization(options: [.alert, .sound]) { granted, _ in
            guard granted else { return }
            let content = UNMutableNotificationContent()
            content.title = title
            content.body = text
            content.sound = .default
            content.categoryIdentifier = category
            // An ordinary banner and sound; it does not break through Focus.
            // It hides nothing: no amount reaches the lock screen or history
            // because the text above is fixed and never carries one.
            content.interruptionLevel = .active
            content.userInfo = ["foxy": true]
            let request = UNNotificationRequest(
                identifier: UUID().uuidString, content: content, trigger: nil)
            center.add(request)
        }
        resolve(id: id, text: "ok", error: nil)
    }

    /// The reminder after fifteen days away (Reminder.swift). `{ days: 15 }` turns it on, asking iOS's permission if the page
    /// says `ask` and it was never asked; `{ cancel: true }` turns it off. The words are Foxy's and the page gives none.
    /// Answers "ok", "needs" (the question is still to be asked) or "refused".
    private func handleReminder(id: String, body: [String: Any]) {
        let ask: Bool
        switch Reminder.parse(body) {
        case .cancel:
            Reminder.turnOff()
            resolve(id: id, text: "ok", error: nil)
            return
        case .refused:
            print("[foxy] reminder refused — not the fixed days")
            resolve(id: id, text: "", error: "unknown reminder")
            return
        case .on(let asking):
            ask = asking
        }
        Reminder.turnOn(ask: ask) { answer in
            DispatchQueue.main.async { self.resolve(id: id, text: answer, error: nil) }
        }
    }

    /// SOMETHING NEW (SomethingNew.swift): `{ op: "first" | "on" | "off" | "status" | "lookDrop" | "marks" }`; any other op is refused.
    private func handleSomethingNew(id: String, body: [String: Any]) {
        let op = body["op"] as? String ?? ""
        guard ["first", "on", "off", "status", "lookDrop", "marks"].contains(op) else { resolve(id: id, text: "", error: "unknown op"); return }
        SomethingNew.handle(op: op, body: body) { answer in
            DispatchQueue.main.async { self.resolve(id: id, text: answer, error: nil) }
        }
    }

    /// Keeps banners visible while the app is in the foreground.
    private static let presenterDelegate = ForegroundNotifications()

    /// The system share sheet, with whatever text the page handed over.
    private func presentShare(id: String, text: String) {
        closeNameField(tellPage: true)
        guard let presenter, !text.isEmpty else {
            resolve(id: id, text: "", error: "Nothing to share.")
            return
        }
        // Presenting while something else is already up gives a black screen
        // rather than a sheet, and the web view underneath stays covered.
        if presenter.presentedViewController != nil {
            resolve(id: id, text: "", error: "Something else is already open.")
            return
        }

        let gen = backgroundGen
        DispatchQueue.main.async {
            /* not over FOXY IS LOCKED: a trip to the background between the tap and this turn closed what was up, and the
             * sheet asked for before it is not presented after it (red team 2026-11-23 F8) */
            guard UIApplication.shared.applicationState == .active, gen == self.backgroundGen else {
                print("[foxy] share sheet not presented: Foxy went to the background first")
                self.resolve(id: id, text: "cancelled", error: nil)
                return
            }
            // never the bare string: the sheet would look for a link in it to preview (ShareText)
            let sheet = UIActivityViewController(activityItems: [ShareText(text)], applicationActivities: nil)
            // iPad needs an anchor or this traps
            sheet.popoverPresentationController?.sourceView = presenter.view
            sheet.popoverPresentationController?.sourceRect = CGRect(
                x: presenter.view.bounds.midX, y: presenter.view.bounds.maxY - 80, width: 1, height: 1)
            sheet.completionWithItemsHandler = { activity, completed, _, error in
                if let error { print("[foxy] share sheet:", error) }
                // the sheet's Copy is Foxy writing the pasteboard too
                if completed, activity == .copyToPasteboard { SeedPasteboard.foxyWrote() }
            }
            print("[foxy] presenting share sheet,", text.count, "characters")
            presenter.present(sheet, animated: true)
            self.resolve(id: id, text: "ok", error: nil)
        }
    }

    /// A text the page hands over, as a file in the share sheet (TextExport.swift): the
    /// unclaimed tokens a full store lists, which can be the only copy of money. Never the
    /// pasteboard, whose contents reach the person's other devices and never expire, so
    /// Copy is left out of the sheet; the file is deleted when the sheet closes. Logged by
    /// its length alone.
    private func presentTextExport(id: String, text: String, label: String) {
        closeNameField(tellPage: true)
        guard let presenter else {
            resolve(id: id, text: "", error: "Nothing to show the sheet on.")
            return
        }
        if TextExport.check(text) != nil {
            resolve(id: id, text: "", error: "Nothing to save.")
            return
        }
        if presenter.presentedViewController != nil {
            resolve(id: id, text: "", error: "Something else is already open.")
            return
        }
        let gen = backgroundGen
        DispatchQueue.main.async {
            let folder = FileManager.default.temporaryDirectory
            TextExport.removeLeftovers(in: folder)
            /* not over FOXY IS LOCKED: asked before a trip to the background, never presented after it, and no file of the
             * tokens left behind (red team 2026-11-23 F8) */
            guard UIApplication.shared.applicationState == .active, gen == self.backgroundGen else {
                print("[foxy] export sheet not presented: Foxy went to the background first")
                self.resolve(id: id, text: "cancelled", error: nil)
                return
            }
            let file: URL
            do { file = try TextExport.write(text, label: label, in: folder, at: Date()) } catch {
                self.resolve(id: id, text: "", error: "The file could not be written.")
                return
            }
            // the file through an item of Foxy's own, as text is (ShareFile): a header with a title and no URL, nothing to fetch
            let sheet = UIActivityViewController(activityItems: [ShareFile(file)], applicationActivities: nil)
            sheet.excludedActivityTypes = TextExport.excludedActivities.map { UIActivity.ActivityType(rawValue: $0) }
            sheet.popoverPresentationController?.sourceView = presenter.view
            sheet.popoverPresentationController?.sourceRect = CGRect(
                x: presenter.view.bounds.midX, y: presenter.view.bounds.maxY - 80, width: 1, height: 1)
            sheet.completionWithItemsHandler = { _, completed, _, error in
                if let error { print("[foxy] export sheet:", error) }
                TextExport.remove(file)
                // answered once: going to the background answers it "cancelled" itself (`closeForBackground`)
                guard self.exportOpen?.id == id else { return }
                self.exportOpen = nil
                self.resolve(id: id, text: completed ? "saved" : "cancelled", error: nil)
            }
            print("[foxy] offering a text file to save,", text.count, "characters")
            self.exportOpen = (id: id, file: file)
            presenter.present(sheet, animated: true)
        }
    }

    /// Read the pasteboard, but only when there is text to read.
    ///
    /// Every PASTE in the page comes here (`FoxyWallet.clipboard`), and iOS's own "Allow Paste" prompt is the person's yes,
    /// each time (the keeper, 2026-11-24). Foxy's near-invisible system paste control over the page's button was removed: no
    /// check the page's scripts could fool keeps it honest.
    ///
    /// `hasStrings` is free — it does not prompt. The read itself does, on
    /// iOS 16 and later, and that alert is the system's: an app cannot opt out
    /// of it. Checking first at least means no prompt on an empty clipboard.
    ///
    /// Guarded (ClipboardAsk, review F6): only with Foxy in front and no native screen over the page, one read at a time, and
    /// quiet for two seconds after an empty one, so a script cannot put Allow Paste up again and again.
    ///
    /// Off the main queue (review F5): on iOS 16 and later the read returns only once the person has answered Allow Paste,
    /// and on the main queue it held up every other answer the bridge owes the page (a payment's mint replies, Tor, a tap)
    /// for as long as the alert was up. So, on main: the checks, `hasStrings`, and the flag that tells the app switcher the
    /// prompt is Foxy's own (`pastePromptExpected`, for as long as the read is out, however long the person takes); on a
    /// private serial queue: the read and the seed filter (UIPasteboard is not one of UIKit's main-actor classes, and
    /// `SeedPasteboard.forPage` reads only the wordlist, a `static let`); back on main: the flag down, the quiet time, the answer.
    /// A phone run checks it (DEVICE-TESTS §21f step 8): the prompt still comes up and the Main Thread Checker stays quiet.
    private func readClipboard(id: String) {
        guard UIPasteboard.general.hasStrings else {
            print("[foxy] clipboard: nothing to read")
            resolve(id: id, text: "", error: nil)
            return
        }
        clipboardReading = true
        // iOS's "Allow Paste" takes focus from Foxy: that is not leaving it (WebHostController.resigningActive)
        Self.clipboardPromptUp = true
        Self.clipboardQueue.async { [weak self] in
            // never a seed phrase: answered as a clipboard with nothing usable on it
            let text = SeedPasteboard.forPage(UIPasteboard.general.string ?? "", from: "clipboard")
            DispatchQueue.main.async {
                Self.clipboardPromptUp = false
                Self.pastePromptUntil = Date().addingTimeInterval(2)
                guard let self else { return }
                self.clipboardReading = false
                print("[foxy] clipboard: a read was made")
                if text.isEmpty { self.clipboardQuietUntil = Date().addingTimeInterval(ClipboardAsk.quiet) }
                self.resolve(id: id, text: text, error: nil)
            }
        }
    }

    /// Where the clipboard is read, one read at a time, off the main queue.
    private static let clipboardQueue = DispatchQueue(label: "foxy.clipboard-read")

    /// A clipboard read under way, and until when an ask is answered "" without asking (ClipboardAsk). Main queue only.
    private var clipboardReading = false
    private var clipboardQuietUntil = Date.distantPast

    /// Until when a loss of focus is iOS's paste prompt, which Foxy asked for, and whether a read (and so the prompt) is out
    /// now. Main thread only.
    static var pastePromptUntil = Date.distantPast
    static var clipboardPromptUp = false
    static var pastePromptExpected: Bool { clipboardPromptUp || Date() < pastePromptUntil }

    /// What the person is told when a mint request fails.
    ///
    /// "bad URL" is never the truth here. The URL was built from a mint address
    /// this app validated, and NSURLErrorBadURL (-1000) came back against it
    /// while Tor said it was up (seen more than once). On this stack that is what a session answers
    /// when the SOCKS proxy it was configured with has been torn down under it
    /// — the port moves every time Tor restarts. The request is worth making
    /// again, and "bad URL" sent the person to edit a mint address that was
    /// fine. Every other code keeps its own words: they name real things.
    static func mintFailureWords(_ e: NSError) -> String {
        if e.domain == NSURLErrorDomain && e.code == NSURLErrorBadURL {
            return "Foxy's private connection was rebuilt mid-request. Try again."
        }
        return e.localizedDescription
    }

    /// Hand the result back to the promise waiting in JavaScript.
    /// The request itself, once the URL, the route and the host are settled.
    private func sendMintRequest(id: String, body: [String: Any], url: URL, method: String) {
        /* Plain http to an onion: URLSession will not send it (App Transport
         * Security refuses plain http, and plain http is what an onion speaks),
         * so it goes through Tor's SOCKS port the way the price feed's onion
         * does (OnionPost.get). GET only, which is all a block explorer is
         * asked (build/wallet/08b-block-headers.js); a POST to an onion goes
         * the way it did. The answer is handed on in the same shape as a
         * mint's: the status, a line break, the body. */
        if method == "GET", url.scheme == "http", let name = url.host, OnionAddress.isHost(name) {
            let circuit = MintCircuit.label(body["circuit"])
            #if DEBUG
            DebugLog.write("onion GET \(url.path) on circuit \(circuit.prefix(6))")
            #endif
            let began = Date()
            // the diary's line, in every build; the onion's name is redacted by FieldLog
            func diary(_ outcome: String) {
                print(NetDiary.line(method: "GET", host: NetDiary.host(of: url), path: url.path,
                                    circuit: circuit, ms: Int(Date().timeIntervalSince(began) * 1000),
                                    outcome: outcome))
            }
            let stop = OnionPost.get(url, circuit: circuit, timeout: 25) { result in
                DispatchQueue.main.async {
                    Self.letGoStoppable(id)
                    switch result {
                    case .success(let answer):
                        diary("\(answer.status)")
                        self.resolve(id: id, text: "\(answer.status)\n" + answer.body, error: nil)
                    case .failure(let why):
                        // one line, the diary's: it says which request and how long, as the old one did not
                        diary("failed: \(why.diaryText)")
                        self.resolve(id: id, text: nil, error: "\(name) could not be asked over Tor: \(why.serviceText)")
                    }
                }
            }
            // (on the main queue, as the answer is: it is kept before the answer can let it go). Stopped, nobody is told by the
            // exchange (`drop`), so the page's question is answered here, and the diary says it was stopped
            Self.keepStoppable(id, circuit: circuit) { [weak self] in
                stop()
                DispatchQueue.main.async {
                    diary("stopped")
                    self?.resolve(id: id, text: nil, error: "\(name) was not waited for: it was stopped.")
                }
            }
            return
        }
        var mreq = URLRequest(url: url)
        mreq.httpMethod = method                       // GET or POST (mintMethod)
        mreq.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        // the body's type, and nothing that could put a name back on the request
        if let headers = body["headers"] as? [String: String] {
            for (k, v) in headers where ["content-type", "accept"].contains(k.lowercased()) {
                mreq.setValue(v, forHTTPHeaderField: k)
            }
        }
        if let payload = body["body"] as? String, !payload.isEmpty {
            mreq.httpBody = payload.data(using: .utf8)
            if mreq.value(forHTTPHeaderField: "Content-Type") == nil {
                mreq.setValue("application/json", forHTTPHeaderField: "Content-Type")
            }
        }
        if Self.movesMoney(method: method, path: url.path) {
            /* Counted here, at once, on this queue, before the request leaves: the main-queue set is written a hop later,
             * and a move between networks decided in that hop saw no money out (review L2). */
            outOverTor.exchange { $0.union([id]) }
            DispatchQueue.main.async { self.moneyInFlight.insert(id) }
        }
        /* A test mint's mark (NetDiary.applyMark): only when the page made one
         * for this host and the phone was launched listing it too. Every other
         * request goes exactly as it did, with no such header. */
        let mark = NetDiary.applyMark(body["requestId"], to: &mreq)
        // one job's requests share a circuit; anything unlabelled gets one of its own
        let circuit = MintCircuit.label(body["circuit"])
        #if DEBUG
        DebugLog.write("mint \(method) \(url.path) on circuit \(circuit.prefix(6))")
        #endif
        /* The page's spare circuit being opened (`warmSpare`): its connection is
         * kept for the job that takes the circuit (Route.start `warm`), and a
         * return's diary says when it was asked and when the mint answered. */
        /* (Build 31: or the twin beside it, `warm: "twin"`, kept in a slot of its own, Route.warmSlot) */
        let slot = Route.warmSlot(body["warm"])
        let warm = slot != nil && body["circuit"] as? String == circuit
        /* A job's own label, the page's (`onCircuit`): its connection to this host is kept a few seconds for its next
         * request (Route.start `pool`). A label made here, for a request that came with none, is nobody's job. */
        let job = body["circuit"] as? String == circuit
        var sent = Sent(url: url, method: method, circuit: circuit, began: Date(), mark: mark, warm: warm, job: job,
                        slot: slot ?? Route.spareSlot)
        sent.clock = (body["clock"] as? Bool) == true
        sent.notMint = (body["notMint"] as? Bool) == true
        #if canImport(Tor)
        if warm { TorService.spareAsked(circuit) }
        #endif
        sendMintRequest(id: id, mreq, sent: sent, triesLeft: 1)
    }

    /* What the connection diary says about one request, kept from when it
     * first left: the time is the whole of it, a second try included, since
     * that is what the person waited. */
    private struct Sent {
        let url: URL
        let method: String
        var circuit: String
        let began: Date
        let mark: String?
        /// The page's spare circuit being opened.
        var warm = false
        /// The circuit is a job's, the page's own label (Route.start `pool`).
        var job = false
        /// Which warm slot (Route.spareSlot, Route.twinSlot), where `warm`.
        var slot = Route.spareSlot
        /// The page asks for the mint's clock (`clock`): the answer's `Date` header goes back after the status, as unix seconds.
        var clock = false
        /// (Build 32) The page says this is no mint's question (`notMint`: a block explorer, an address's server, the help
        /// chat): left out of the beta reports' mint steps, where it was `mint.other` and its long waits a mint's timeouts.
        var notMint = false

        /// The diary's line for this request, in every build (NetDiary).
        func diary(_ outcome: String) {
            let ms = Int(Date().timeIntervalSince(began) * 1000)
            print(NetDiary.line(method: method, host: NetDiary.host(of: url), path: url.path,
                                circuit: circuit, ms: ms, outcome: outcome, mark: mark))
            /* and for the beta reports: what it asked, a shipped mint by name or
             * "other", and the outcome as a fixed code. Never the host or the path. */
            if !warm, !notMint {
                let said = DiagnosticsSchema.fromDiary(outcome)
                Diagnostics.note(DiagnosticsSchema.mintStep(path: url.path), ms: ms, outcome: said.outcome,
                                 code: said.code, mint: DiagnosticsSchema.mintName(host: url.host))
            }
            #if canImport(Tor)
            if warm {
                let circuit = circuit, outcome = outcome
                DispatchQueue.main.async { TorService.spareAnswered(circuit, ms: ms, outcome: outcome) }
            }
            #endif
        }
    }

    /* Questions out, by the page's request id: their circuit and how to stop them. Only GETs are kept (no swap, melt, mint
     * or restore, which are POSTs and are never stopped from the page), and each is let go the moment it is answered. */
    private static let stoppable = Locked<[String: (circuit: String, stop: () -> Void)]>([:])
    static func keepStoppable(_ id: String, circuit: String, _ stop: @escaping () -> Void) {
        stoppable.exchange { var all = $0; all[id] = (circuit, stop); return all }
    }
    static func letGoStoppable(_ id: String) {
        stoppable.exchange { var all = $0; all[id] = nil; return all }
    }
    /// The questions still out on `circuit`, taken off the list: what `mintStop` stops.
    static func takeStoppable(circuit: String) -> [() -> Void] {
        var taken: [() -> Void] = []
        stoppable.exchange { all in
            var left = all
            for (id, one) in all where one.circuit == circuit { taken.append(one.stop); left[id] = nil }
            return left
        }
        return taken
    }

    /// Stop what is still out on one circuit (the page's label, as `mintRequest` was given it): a card clock's source beaten
    /// by another or past its time (build/wallet/08b-block-headers.js `headerStop`). Questions only: nothing that moves money
    /// is ever on the list. Each stopped one is answered as cancelled, which the page has stopped waiting for. Answers how
    /// many were stopped.
    private func handleMintStop(id: String, body: [String: Any]) {
        guard let raw = body["circuit"] as? String, MintCircuit.label(raw) == raw else {
            resolve(id: id, text: nil, error: "That is not a circuit.")
            return
        }
        let stops = Self.takeStoppable(circuit: raw)
        stops.forEach { $0() }
        resolve(id: id, text: "\(stops.count)", error: nil)
    }

    /// The circuit a request that never left is asked again on: a job's own label (the page's) or the spare's, as it
    /// was, since the job's other requests ride it; a label made here for a request that came with none, a fresh one, so
    /// the second try does not ride the circuit Tor just could not open a stream on (neon audit REL-CONN-54).
    static func retryCircuit(_ circuit: String, job: Bool, warm: Bool) -> String {
        job || warm ? circuit : MintCircuit.label(nil)
    }

    /* Asked again, once, when the request never left.
     *
     * NSURLErrorBadURL against a URL this app built is the proxy refusing the
     * connection before a byte of the request has gone: Tor could not open a
     * stream on the circuit it was given. It happens with Tor up and nothing
     * restarting — a phone lost a payment to it three
     * seconds into the swap, with the other phone waiting on its four digits
     * — and the second try goes through. The page was
     * being told to try again; it is tried again here instead, where it costs
     * a second rather than the payment.
     *
     * Only this code and only once. A timeout or a lost connection may have
     * reached the mint, and those are the page's to reason about. */
    private func sendMintRequest(id: String, _ mreq: URLRequest, sent: Sent, triesLeft: Int) {
        let url = sent.url
        // a question may be stopped by its circuit (`mintStop`); kept before it leaves, so its answer always finds it to let go
        let taskBox = Locked<URLSessionDataTask?>(nil)
        if sent.method == "GET" { Self.keepStoppable(id, circuit: sent.circuit) { taskBox.value?.cancel() } }
        let mintTask = Route.start(mreq, circuit: sent.circuit, warm: sent.warm, warmSlot: sent.slot, pool: sent.job) { data, response, error in
            Self.letGoStoppable(id)
            // the session stopped reading at Route.largestAnswer (RedirectGuard)
            if error is AnswerTooLarge {
                sent.diary("failed: too large")
                self.resolve(id: id, text: nil, error: "The answer from \(url.host ?? "that address") was too large.")
                return
            }
            if let error {
                let e = error as NSError
                if e.domain == NSURLErrorDomain, e.code == NSURLErrorBadURL, triesLeft > 0 {
                    print("[foxy] mint request to", LogRedaction.host(url.host),
                          "never left (the proxy refused the stream); asking again")
                    var again = sent
                    again.circuit = Self.retryCircuit(sent.circuit, job: sent.job, warm: sent.warm)
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
                        self.sendMintRequest(id: id, mreq, sent: again, triesLeft: triesLeft - 1)
                    }
                    return
                }
                #if DEBUG && canImport(Tor)
                ResumeDiagnostics.log("mint request to \(url.host ?? "?") failed: \(e.domain) \(e.code) \(e.localizedDescription) — tor \(TorService.state)")
                #endif
                /* One line, the diary's, in every build: which request, how
                 * long it was out, and the error's code, for the same reason
                 * the price sources carry it — "bad URL" alone names nothing.
                 * It used to be a line of its own beside this one. */
                sent.diary(NetDiary.failure(e) + " · tor \(TorService.state)")
                self.resolve(id: id, text: nil, error: Self.mintFailureWords(e))
                return
            }
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            // cannot happen now the session stops at the limit; kept as a second line
            if (data?.count ?? 0) > Route.largestAnswer {
                sent.diary("failed: too large")
                self.resolve(id: id, text: nil, error: "The answer from \(url.host ?? "that address") was too large.")
                return
            }
            sent.diary("\(code)")
            let text = String(data: data ?? Data(), encoding: .utf8) ?? ""
            /* The mint's clock where the page asked for it: "<status> <unix seconds>" on the first line, from the answer's own
             * `Date` header (the printed-QR payer's dates go by the mint's time, never the phone's alone: card33-qr SPEC.md 2.2, 3.1). */
            let date = sent.clock ? Self.httpDate((response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Date")) : nil
            // the status matters: a mint reports a refusal as JSON with a
            // 4xx, and that body is the message the app reads
            self.resolve(id: id, text: "\(code)" + (date.map { " \($0)" } ?? "") + "\n" + text, error: nil)
        }
        taskBox.value = mintTask
        if mintTask == nil {
            Self.letGoStoppable(id)
            /* Nothing left: there was no route, or Foxy was being put away.
             * Which one is said here, so the CONNECTION view needs no second
             * line for it (Route.start's own, which it does not show). */
            sent.diary(Route.shut() ? "not sent (Foxy put away)" : "not sent (no route)")
            resolve(id: id, text: nil, error: Route.refusal)
        }
    }

    /// An HTTP `Date` header (RFC 9110 IMF-fixdate, "Sun, 06 Nov 1994 08:49:37 GMT") as unix seconds, or nil.
    /// One formatter for every mint answer's `Date` (a DateFormatter is costly to make, and one was made for each answer); its use
    /// held under a lock, as answers come back on several queues.
    static let httpDateFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "GMT")
        f.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        return f
    }()
    private static let httpDateLock = NSLock()
    static func httpDate(_ value: String?) -> Int? {
        guard let value, !value.isEmpty, value.utf8.count <= 64 else { return nil }
        httpDateLock.lock()
        let parsed = httpDateFormatter.date(from: value)
        httpDateLock.unlock()
        guard let d = parsed else { return nil }
        let s = Int(d.timeIntervalSince1970)
        return s > 0 ? s : nil
    }

    func resolve(id: String, text: String?, error: String?) {
        let js = "window.FoxyWallet && window.FoxyWallet._scanResult(\(literal(id)), \(literal(text)), \(literal(error)))"
        DispatchQueue.main.async {
            self.moneyInFlight.remove(id)
            self.outOverTor.exchange { $0.subtracting([id]) }
            self.webView?.evaluateJavaScript(js)
        }
    }

    /* Requests that move money and have not been answered: a swap, a melt, a
     * mint of new pieces, a restore. Counted so that backgrounding can wait
     * for them (FoxyWebView.appEnteredBackground). Tor leaves the network the
     * moment Foxy is put away, and a swap in flight at that instant was cut:
     * the mint may or may not have acted, the piece that went in had to be
     * held out of the balance until it could be asked, and twice
     * a phone showed thousands of sats fewer than it owned.
     * Main thread only. */
    var moneyInFlight: Set<String> = []

    /// What Tor must not be restarted under (TorService.moneyOut: a move between networks, the second stage of
    /// torRebuild): the requests that move money, counted the moment they leave whatever the queue, and the payment
    /// deliveries out (onion, Nostr, https). Read from the main queue, written from any, so behind a lock (review L2).
    let outOverTor = Locked<Set<String>>([])
    var moneyOutOverTor: Bool { !moneyInFlight.isEmpty || !outOverTor.value.isEmpty }
    static func movesMoney(method: String, path: String) -> Bool {
        guard method == "POST" else { return false }
        if path.contains("/quote") || path.hasSuffix("/checkstate") { return false }
        return path.hasSuffix("/v1/swap") || path.hasSuffix("/v1/restore")
            || path.contains("/v1/melt/") || path.contains("/v1/mint/")
    }

    /// JSON-encode so a scanned string with quotes or newlines can't break out.
    private func literal(_ value: String?) -> String {
        guard let value,
              let data = try? JSONSerialization.data(withJSONObject: [value]),
              let arr = String(data: data, encoding: .utf8)
        else { return "null" }
        return String(arr.dropFirst().dropLast())      // ["x"] -> "x"
    }
}

/// One `price` request: the sources in order, `together` at a time, each
/// started on the route as it is at that moment, and the first usable answer
/// wins. Main queue only.
private final class PriceWalk {
    typealias Source = (String, (Any) -> Double?)

    private let sources: [Source]
    private let together: Int
    private let perSource: TimeInterval
    /// What a source named by an onion gets instead of `perSource`: the first
    /// ask of a session pays for a descriptor and a rendezvous.
    private let onion: TimeInterval
    /// The circuit label an onion source rides (FoxyBridge.priceCircuit).
    private let circuit: String
    private let finish: (Double?, String) -> Void
    /// Two sources within 2% of each other, rather than the first to answer.
    private let agree: Bool
    private var answers: [Double] = []
    private let began = Date()
    private var next = 0
    /// How to stop each source still running: a URLSession task's cancel, or
    /// an onion exchange's. Not the tasks themselves — a price source is not
    /// always a URLSession one any more.
    private var running: [Int: () -> Void] = [:]
    private var over = false
    private var clock: DispatchWorkItem?

    init(sources: [Source], together: Int, perSource: TimeInterval,
         onion: TimeInterval = 10, circuit: String = "", agree: Bool = false,
         finish: @escaping (Double?, String) -> Void) {
        self.sources = sources
        self.together = max(1, together)
        self.perSource = perSource
        self.onion = onion
        self.circuit = circuit
        self.agree = agree
        self.finish = finish
    }

    private var nothing: String {
        agree && !answers.isEmpty ? "the price sources did not agree" : "no price source answered"
    }

    func start(limit: TimeInterval) {
        dispatchPrecondition(condition: .onQueue(.main))
        // held until it fires or end() cancels it, which is what keeps this walk alive
        let clock = DispatchWorkItem { [self] in end(nil, nothing) }
        self.clock = clock
        DispatchQueue.main.asyncAfter(deadline: .now() + limit, execute: clock)
        fill()
    }

    private func fill() {
        while !over, running.count < together, next < sources.count {
            let i = next
            next += 1
            guard let url = URL(string: sources[i].0) else { continue }
            if url.scheme == "http" {
                running[i] = ask(onion: url, i)
                continue
            }
            var req = URLRequest(url: url)
            req.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData
            req.timeoutInterval = perSource
            // Tor's port as it is now, not as it was when the first source was tried
            /* (outside audit 2, low) No redirect is followed, as Flash's ask follows none: a price comes from the host asked,
             * and an answer that is a redirect is no price (`PriceRules.usable` never sees one). */
            guard let task = Route.start(req, redirects: false, { data, _, error in
                DispatchQueue.main.async { self.answered(i, data, error) }
            }) else {
                end(nil, Route.refusal)
                return
            }
            running[i] = { task.cancel() }
        }
        if !over, running.isEmpty { end(nil, nothing) }
    }

    /// A source named by an onion. Plain http, which URLSession will not send
    /// (App Transport Security), so this goes through Tor's SOCKS port the way
    /// a payment to another phone does.
    ///
    /// The answer is handed on through the main queue even where it is already
    /// there: with no Tor, OnionPost answers before it returns, and `answered`
    /// would run inside the loop that is still filling — before the line below
    /// that records how to stop this one.
    private func ask(onion url: URL, _ i: Int) -> () -> Void {
        return OnionPost.get(url, circuit: circuit, timeout: onion) { result in
            DispatchQueue.main.async {
                switch result {
                case .success(let answer) where answer.status == 200:
                    self.answered(i, Data(answer.body.utf8), nil)
                case .success(let answer):
                    print("[foxy] price source failed:", url.host ?? "onion", "answered \(answer.status)")
                    self.answered(i, nil, nil)
                case .failure(let why):
                    print("[foxy] price source failed:", url.host ?? "onion", why.serviceText)
                    self.answered(i, nil, nil)
                }
            }
        }
    }

    private func answered(_ i: Int, _ data: Data?, _ error: Error?) {
        running[i] = nil
        guard !over else { return }
        if let error {
            /* The code as well as the words. "bad URL" against
             * https://blockchain.info/ticker says nothing about what went
             * wrong, and two others in the same second said "The request timed
             * out" — a URL that is plainly fine cannot be badly formed, so the
             * words are standing in for something else. The domain and code
             * name it. */
            let e = error as NSError
            print("[foxy] price source failed:", sources[i].0,
                  "\(e.localizedDescription) [\(e.domain) \(e.code)]")
        }
        if let data,
           let json = try? JSONSerialization.jsonObject(with: data),
           let price = sources[i].1(json), PriceRules.usable(price) {
            print("[foxy] price", price, "from", sources[i].0,
                  String(format: "in %.1fs", Date().timeIntervalSince(began)))
            guard agree else { end(price, ""); return }
            if let other = answers.first(where: { abs($0 - price) / min($0, price) <= 0.02 }) {
                print("[foxy] price: two sources agree")
                end((other + price) / 2, "")
                return
            }
            answers.append(price)
        }
        fill()
    }

    private func end(_ price: Double?, _ error: String) {
        guard !over else { return }
        over = true
        clock?.cancel()
        clock = nil
        if price == nil {
            print("[foxy] price: none answered,", error, String(format: "after %.1fs", Date().timeIntervalSince(began)))
        }
        // the others are not needed; the circuits they were building stay in Tor
        let others = running.values
        running = [:]
        others.forEach { $0() }
        finish(price, error)
    }
}

/// A file for the share sheet, as `ShareText` is text: the file's URL for every activity (a
/// file on this phone, which an activity copies or sends as the person chooses), offered as
/// plain text, and the header's metadata supplied here with a title and no URL, so the
/// sheet has nothing to fetch a preview from (`presentTextExport`).
private final class ShareFile: NSObject, UIActivityItemSource {
    private let file: URL

    init(_ file: URL) {
        self.file = file
    }

    func activityViewControllerPlaceholderItem(_ activityViewController: UIActivityViewController) -> Any {
        file
    }

    func activityViewController(_ activityViewController: UIActivityViewController,
                                itemForActivityType activityType: UIActivity.ActivityType?) -> Any? {
        file
    }

    func activityViewController(_ activityViewController: UIActivityViewController,
                                dataTypeIdentifierForActivityType activityType: UIActivity.ActivityType?) -> String {
        UTType.plainText.identifier
    }

    func activityViewControllerLinkMetadata(_ activityViewController: UIActivityViewController) -> LPLinkMetadata? {
        let metadata = LPLinkMetadata()
        metadata.title = "Foxy"
        return metadata
    }
}

/// What the share sheet is given: the text, and a header Foxy wrote.
///
/// Handed a bare string, the share sheet looks in it for a link to preview,
/// and LinkPresentation fetches that page's title and icon from the share
/// sheet's own process — straight out of the phone, not through Tor. A token
/// or an invoice shared with a note beside it can carry a link. So the header's
/// metadata is supplied here, a title and no URL, which leaves nothing to
/// fetch; the placeholder is empty, so there is no text to search for one
/// before an activity is picked; and every activity gets plain text, never a
/// URL item. What an app does with the text after the person sends it —
/// Messages previewing a link in the message — happens in that app, not Foxy.
private final class ShareText: NSObject, UIActivityItemSource {
    private let text: String

    init(_ text: String) {
        self.text = text
    }

    func activityViewControllerPlaceholderItem(_ activityViewController: UIActivityViewController) -> Any {
        ""
    }

    func activityViewController(_ activityViewController: UIActivityViewController,
                                itemForActivityType activityType: UIActivity.ActivityType?) -> Any? {
        text
    }

    func activityViewController(_ activityViewController: UIActivityViewController,
                                dataTypeIdentifierForActivityType activityType: UIActivity.ActivityType?) -> String {
        UTType.plainText.identifier
    }

    func activityViewControllerLinkMetadata(_ activityViewController: UIActivityViewController) -> LPLinkMetadata? {
        let metadata = LPLinkMetadata()
        metadata.title = "Foxy"
        return metadata
    }
}
