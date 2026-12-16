import SwiftUI
import WebKit
import Network
import CryptoKit
import CoreBluetooth

/// Hosts the Foxy web app and wires the camera bridge to it.
///
/// The controller is what presents the scanner, so `bridge.presenter` is self —
/// no digging around for a root view controller.
final class WebHostController: UIViewController {

    private var webView: WKWebView!
    private let bridge = FoxyBridge()
    private var splash: UIImageView?

    /* The page is served at foxy-app://wallet (WebStore), from the app's own
     * Web folder only, so its storage is keyed by a name that no move of the
     * app's folder can change. */
    private let pageServer = WebSchemeHandler(root: { WebHostController.webDirectory })
    /// Which launch of the store is current; an answer for an older one is dropped.
    private var storeRun = 0
    private var unlockWait: NSObjectProtocol?
    /// The page's reload after its process died, waiting for the unlock: its own, so the return to the
    /// front reloads the page rather than starting a whole launch again beside the live store.
    private var reloadWait: NSObjectProtocol?
    /// The views of a stop screen, taken down by START EMPTY.
    private var fatalViews: [UIView] = []
    /// The launch is asking a mint about what the previous version left (StoreLaunch, `checking`).
    private var storeCheckingNow = false
    /// Every load of the page waits here for its hash and its network block, and none goes once the block failed
    /// (PageLoadGate, `loadPage`).
    private var pageGate = PageLoadGate()
    /// The native store's launch (StoreLaunch): the file opened beside the look at WebKit's old stores,
    /// decided on, and the page given its store.
    private var storeLaunch: StoreLaunch?
    /// The store's stop screen for `storeLaunch` (StoreStop).
    private var storeStop: StoreStop?

    /// The green at the top of the splash art. Everything that could show a
    /// bare frame — the host view, the web view before it paints — is set to
    /// this rather than black, so there is nothing dark to flash.
    /* The ground the splash art sits on, and the colour of any frame before it
     * paints. It is the art's own background — black since the sleeping fox
     * replaced the green one — so a launch never shows a
     * band of some other colour at an edge. */
    private static let splashGreen = UIColor(red: 0, green: 0, blue: 0, alpha: 1)

    /// Seconds before the splash comes off a page that has said nothing: eight on every launch, twenty on a first install.
    static let splashBackstop: TimeInterval = 8
    static let splashBackstopFirstRun: TimeInterval = 20

    /// What the app itself paints, straight from its stylesheet. The green is
    /// only right until the page has painted; after that it is the colour that
    /// shows in any gap iOS opens — moving the web view for the keyboard, most
    /// of all — and a band of bright green is not what belongs there.
    private static let appBackground = UIColor(red: 5/255, green: 5/255, blue: 5/255, alpha: 1)

    /* A shake presses TAP on the receive screen (TAP-TO-PAY.md). iOS
     * recognises the gesture — the same one as shake to undo — and hands it
     * down the responder chain; the web view does not take it, so it lands
     * here. Shake to undo itself is off, or a text field being edited would
     * put an Undo alert over the page on the same shake. */
    override var canBecomeFirstResponder: Bool { true }

    @objc private func deviceTurned() {
        let o = UIDevice.current.orientation
        // only the two that mean something here; face up, face down and landscape leave it as it was
        guard o == .portrait || o == .portraitUpsideDown else { return }
        bridge.turned(upsideDown: o == .portraitUpsideDown)
    }

    override func motionEnded(_ motion: UIEvent.EventSubtype, with event: UIEvent?) {
        if motion == .motionShake { bridge.shaken() }
        super.motionEnded(motion, with: event)
    }

    /// (Build 34) The host there is, for SOMETHING NEW's background run (SomethingNewWake.swift): none in a Foxy iOS woke
    /// with no screen.
    static weak var current: WebHostController?
    /// The page and its bridge, once the page is made.
    var newPage: (webView: WKWebView, bridge: FoxyBridge)? { webView.map { ($0, bridge) } }

    override func viewDidLoad() {
        WebHostController.current = self
        Launch.mark("viewDidLoad")
        let viewDidLoadBegan = Date()
        defer { Launch.note("viewDidLoad", since: viewDidLoadBegan) }
        UIApplication.shared.applicationSupportsShakeToEdit = false
        /* Which way up the phone is, for the invoice screen to turn itself
         * round: a receiver lays the phone on the table top-down, and the
         * payer across it reads the code the right way up.
         * The app stays locked to portrait for iOS; the page does the turn. */
        UIDevice.current.beginGeneratingDeviceOrientationNotifications()
        NotificationCenter.default.addObserver(self, selector: #selector(deviceTurned),
                                               name: UIDevice.orientationDidChangeNotification, object: nil)
        super.viewDidLoad()

        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        // the confirmation chime and the denial buzz are synthesised with
        // WebAudio; without this iOS refuses to start the context until a tap
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.add(bridge, name: "foxy")
        // the page's own address, answered here and never by the network
        config.setURLSchemeHandler(pageServer, forURLScheme: WebStore.scheme)

        // The proofs live in this store, and they are the money. By default iOS copies it
        // into iCloud and iTunes backups, so the whole wallet leaves the phone
        // every time the phone backs up — readable by Apple on a standard
        // iCloud account, by a forensic tool, or by anyone holding an
        // unencrypted computer backup.
        //
        // Excluding it stops the copy. Protecting it means the file is
        // unreadable while the device is locked, except across a lock that
        // happens with the file already open.
        //
        // The seed itself is in the keychain (SeedStore), this device only, and
        // never in this store on a phone.
        Self.protectWebStore()

        // No connection the page's engine opens reaches the network, whatever
        // kind of load opens it. The content rules and the page policy stop
        // requests; a connection WebKit opens on its own, such as a
        // <link rel="preconnect">, may be neither (audit I1). So every
        // connection this web view's network process makes goes to a SOCKS proxy
        // on 127.0.0.1:9, where nothing listens, with no failover: it fails.
        // Foxy's own requests go through Route, never through the web view.
        var deadEndPort: NWEndpoint.Port = 9
        #if DEBUG
        // -FoxyWebProxyOff YES: only as the control run for -FoxyNetBlockTest.
        // -FoxyWebProxyPort N: point the proxy at a listener, to see what uses it.
        let deadEndOff = UserDefaults.standard.bool(forKey: "FoxyWebProxyOff")
        let debugPort = UserDefaults.standard.integer(forKey: "FoxyWebProxyPort")
        if debugPort > 0, debugPort < 65536, let port = NWEndpoint.Port(rawValue: UInt16(debugPort)) { deadEndPort = port }
        #else
        let deadEndOff = false
        #endif
        var deadEnd = ProxyConfiguration(socksv5Proxy: .hostPort(host: "127.0.0.1", port: deadEndPort))
        deadEnd.allowFailover = false
        if !deadEndOff {
            config.websiteDataStore.proxyConfigurations = [deadEnd]
        }

        // No WebRTC in any frame the script reaches, before any of the page's own script runs (blockWebRTC; the known
        // gap, a frame's first window, is named there). Added before the web view is made, so its first page already
        // has the script.
        Self.blockWebRTC(config)

        // No system Paste and no drop into the page, in any frame (the keeper's decision of 2026-12-03, "A";
        // NoSystemPaste.swift): WebKit's own Paste callout off before the web view is made, and a web view (with its
        // content view) that refuses paste and drops. Every PASTE reads through the bridge, where iOS asks Allow Paste.
        let domPasteOff = NoSystemPaste.switchOffDOMPaste(config.preferences)
        print(domPasteOff ? "[foxy] WebKit's own Paste callout is off for the page"
              : "[foxy] WebKit's own Paste callout could not be switched off; the menus keep it, the content view refuses every paste")

        // the page's user-scalable=no is obeyed (no zoom, below)
        config.ignoresViewportScaleLimits = false
        webView = FoxyPageWebView(frame: .zero, configuration: config)
        webView.scrollView.bounces = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        /* No zoom. A pinch magnified the whole app past the screen's edges and
         * left it there. The page's viewport says
         * user-scalable=no, which WKWebView honours while
         * ignoresViewportScaleLimits is off (set before the web view is made);
         * the scroll view is held at 1 as well, so a pinch has nothing to do
         * either way. */
        webView.scrollView.minimumZoomScale = 1
        webView.scrollView.maximumZoomScale = 1
        webView.scrollView.pinchGestureRecognizer?.isEnabled = false
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.isOpaque = false
        webView.backgroundColor = Self.splashGreen
        webView.navigationDelegate = self
        // only to refuse the camera and microphone to the page (WKUIDelegate below)
        webView.uiDelegate = self
        // a long press shows no link preview, which would load the link outside Tor
        webView.allowsLinkPreview = false

        // lets you attach Safari's inspector to the running app
        #if DEBUG
        webView.isInspectable = true
        #endif

        // And no clipboard read of WebKit's own (navigator.clipboard, execCommand('paste')), and no phrase pasted into the
        // page's fields, in any frame, before any of the page's own script runs: every PASTE reads through `clipboard`,
        // past iOS's Allow Paste and the seed filter (PagePasteGuard.swift).
        config.userContentController.addUserScript(WKUserScript(
            source: PagePasteGuard.script(wordlist: BIP39.english),
            injectionTime: .atDocumentStart,
            forMainFrameOnly: false))

        // No long-press callout or text-selection menu outside text fields.
        // Look Up, Translate and Search Web hand the selected text to system
        // services on the open network.
        config.userContentController.addUserScript(WKUserScript(
            source: """
            (function () {
              var s = document.createElement('style');
              s.textContent = 'html{-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}'
                + 'input,textarea,[contenteditable]{-webkit-user-select:text;user-select:text}';
              (document.head || document.documentElement).appendChild(s);
            }());
            """,
            injectionTime: .atDocumentEnd,
            forMainFrameOnly: true))

        // Twelve hours or twenty-four, as this phone's Settings say. The
        // page's own locale knows the region's habit and not that switch, so
        // history would show 2:45 PM on a phone set to 14:45. Read once, at
        // launch; nothing about the phone but this leaves it.
        let hour = DateFormatter.dateFormat(fromTemplate: "j", options: 0, locale: Locale.current) ?? ""
        config.userContentController.addUserScript(WKUserScript(
            source: "window.__foxyClock24 = " + (hour.contains("a") ? "false" : "true") + ";",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true))

        // What the opening screen has to know before the wallet exists (foxy-tor-gate.js, `showWarning`,
        // `askBluetooth`): whether this is a beta build, which alone may say anything about beta reports; whether
        // their notice was seen; and whether iOS has already had its Bluetooth question answered. That last is
        // CBManager.authorization, a class property: reading it asks nothing and starts no Bluetooth. Three
        // fixed words and two booleans, read once, at launch.
        config.userContentController.addUserScript(WKUserScript(
            // (Build 33, review L1) `notice`, not `state`: it never reads the queue's file here, on the main thread at launch
            source: Self.launchFacts(beta: Diagnostics.shared.notice.enabled, betaSeen: Diagnostics.shared.notice.seen,
                                     bluetooth: CBManager.authorization),
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true))

        // Debug builds mirror the page's console into the native log. The
        // page used to ask over the bridge, which raced its own boot; a flag
        // set before any script runs is answerable synchronously.
        #if DEBUG
        config.userContentController.addUserScript(WKUserScript(
            source: "window.FOXY_DEBUG = true;",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true))
        /* A test mint's request mark (NetDiary.applyMark), for a debug build
         * launched with `-FoxyRequestIdHosts host1,host2`. The phone keeps the
         * list and the page is handed the same one (FoxyWallet.requestIdHosts);
         * a request must be on both to carry the header. A Release build never
         * reads the argument, so it never sends one. */
        let markHosts = NetDiary.setMarkHosts(UserDefaults.standard.string(forKey: "FoxyRequestIdHosts"))
        if !markHosts.isEmpty,
           let data = try? JSONSerialization.data(withJSONObject: markHosts),
           let list = String(data: data, encoding: .utf8) {
            config.userContentController.addUserScript(WKUserScript(
                source: "window.__foxyRequestIdHosts = \(list);",
                injectionTime: .atDocumentStart,
                forMainFrameOnly: true))
            print("[foxy] net: a request mark goes to \(markHosts.joined(separator: ", ")) (launch argument)")
        }
        /* How deep a card's first load is cut, for a phone test of the five seconds a tap: a debug build launched with
         * `-FoxyFirstDepth N` (1, one binary set, is the default; 4, four of each size) hands the page N, which the wallet reads
         * once (08a-flashcard.js, `cardFirstDepthNow`). A Release build never reads the argument. */
        if let depth = CardGate.firstDepth(UserDefaults.standard.integer(forKey: "FoxyFirstDepth")) {
            config.userContentController.addUserScript(WKUserScript(
                source: "window.__foxyFirstDepth = \(depth);",
                injectionTime: .atDocumentStart,
                forMainFrameOnly: true))
            print("[foxy] card: a first load is cut \(depth) deep for this run (launch argument)")
        }
        // the first-launch warning again, on a debug build launched with FOXY_SHOW_WARNING=1
        if ProcessInfo.processInfo.environment["FOXY_SHOW_WARNING"] == "1" {
            config.userContentController.addUserScript(WKUserScript(
                source: "window.FOXY_SHOW_WARNING = true;",
                injectionTime: .atDocumentStart,
                forMainFrameOnly: true))
        }
        #endif

        // In release, the page says nothing.
        //
        // The logs name mint hosts, balances, Tor exit IPs and clipboard
        // prefixes. That is useful at a desk and it is a gift to anything that
        // can read the device console. console.error survives — when something
        // fails you still want to know why.
        #if !DEBUG
        config.userContentController.addUserScript(WKUserScript(
            source: """
            (function () {
              var noop = function () {};
              console.log = noop;
              console.warn = noop;
              console.info = noop;
              console.debug = noop;
            }());
            """,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true))
        #endif

        view.backgroundColor = Self.splashGreen
        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.topAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])

        addSplash()

        bridge.webView = webView
        bridge.presenter = self
        // from launch, what Foxy puts on the pasteboard, the web view's own copies
        // included, so the restore screen can refuse to take it as typed words
        SeedPasteboard.watch()

        // iOS suspends the web view when the app goes away, and visibilitychange
        // is not dependable across that. Tell the page explicitly that it is back.
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(appBecameActive),
            name: UIApplication.didBecomeActiveNotification,
            object: nil
        )
        /* Where the run stands as that is heard from: already active, its first coming to the front came before anyone was
         * listening, and the first one heard is a focus given back (the card sheet, Face ID), no time away; in the background,
         * a launch for the Bluetooth accessory, whose time away is unknown on its first coming to the front. Taken from the
         * time since launch alone, a first focus given back more than ten seconds after a launch in front was reckoned as half
         * a minute away, and Tor was set up again in the middle of a melt. */
        let state = UIApplication.shared.applicationState
        if state == .active { everActive = true }
        launchedInBackground = state == .background

        // How long Foxy was really in the background, for the page's confirming
        // check. Face ID and Control Center take the app's focus without
        // sending it to the background, and do not count.
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(appEnteredBackground),
            name: UIApplication.didEnterBackgroundNotification,
            object: nil
        )

        /* The phone locking: the card lists kept in memory are forgotten, so a keychain that refuses them while locked is
         * heard as before and nothing is signed from memory (SeedStore.cachedLists, CRD-H4; review of b4/radio M3). */
        NotificationCenter.default.addObserver(
            forName: UIApplication.protectedDataWillBecomeUnavailableNotification, object: nil, queue: .main
        ) { _ in SeedStore.forgetLists() }

        // Cover the screen whenever Foxy stops being the active app, before
        // iOS takes the app-switcher snapshot.
        // only a real return from the background, not a prompt or Control Center
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(cameToFront),
            name: UIApplication.willEnterForegroundNotification,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(resigningActive),
            name: UIApplication.willResignActiveNotification,
            object: nil
        )

        // Recording, AirPlay mirroring or a capture app: the page hides the seed
        // while it lasts. A screenshot cannot be stopped, but the page is told.
        registerForTraitChanges([UITraitSceneCaptureState.self]) { (host: WebHostController, _: UITraitCollection) in
            host.captureChanged()
        }
        NotificationCenter.default.addObserver(
            self, selector: #selector(screenshotTaken),
            name: UIApplication.userDidTakeScreenshotNotification, object: nil)
        /* The keyboard, told to the page. The web view fills the screen and is not made smaller for it, so the page
         * lifts what is typed into above it (watchKeyboard, 15-paid-wake-keyboard.js); the page's own measurement,
         * visualViewport, can say nothing in this web view, and iOS's word for the keyboard's frame is the one that
         * always comes. */
        NotificationCenter.default.addObserver(
            self, selector: #selector(keyboardMoving(_:)),
            name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        NotificationCenter.default.addObserver(
            self, selector: #selector(keyboardMoving(_:)),
            name: UIResponder.keyboardWillHideNotification, object: nil)

        #if DEBUG
        // The unit tests (tools/unit-tests.sh) run inside this app and test
        // rules, not the running wallet. Hosting them, Foxy touches no keychain
        // item, starts no Tor and loads no page, so nothing reaches the network
        // and nothing changes the state the tests read.
        if Self.hostingUnitTests {
            print("[foxy] hosting unit tests: no keychain, Tor or page")
            return
        }
        #endif

        /* A card's address, passed on to the page as one fixed message once the page can take it (CardTapDelivery).
         * Set after the unit-test return above, so a test host, which loads no page, is never the one asked. The
         * answer is the page's own `true` and nothing else: no page, or one that has not put the call on its wallet
         * yet, answers nothing, and the question is asked again. */
        CardTapDelivery.shared.tell = { [weak self] done in
            guard let webView = self?.webView else { done(false); return }
            webView.evaluateJavaScript(CardTapDelivery.shared.pageCall) { answer, _ in done((answer as? Bool) == true) }
        }
        /* For a rotating tag's check (CardTag), only when a tagged address arrives: the page says which cards MY CARDS lists
         * as this phone's now, newest seen first, and each one's c is read from the keychain by its own name (CardSecrets.forTag:
         * the service is never listed, the seed's item never touched, nobody asked), and let go when the check is done. */
        CardTapDelivery.shared.ownedKeys = { [weak self] done in
            guard let webView = self?.webView else { done(.notYet); return }
            webView.evaluateJavaScript(CardTapDelivery.keysCall) { answer, _ in done(CardTapDelivery.keys(fromPage: answer)) }
        }
        CardTapDelivery.shared.ownedCards = { keys in
            let found = CardSecrets.forTag(cards: keys, most: CardTag.mostCards)
            return CardTag.Mine(owned: found.owned.map { CardTag.Owned(card: $0.card, c: $0.c) }, unsure: found.unsure)
        }
        /* And on a first run, the address that opened Foxy is kept for the end of the set-up and asked of the page,
         * which answers "keep", "shown" or "over" (CardTapDelivery, `Arrival`). */
        CardTapDelivery.shared.askArrival = { [weak self] arrival, done in
            guard let webView = self?.webView else { done(nil); return }
            webView.evaluateJavaScript(arrival.pageCall) { answer, _ in done(answer as? String) }
        }

        // A fresh install must not inherit the last one's seed.
        _ = Self.forgetSeedIfReinstalled()
        /* A first run is a launch with no seed: a fresh install, or one whose set-up never made its words. Asked
         * quietly (no Face ID), after any seed of an earlier install has gone. Not knowing is not a first run. */
        CardTapDelivery.shared.firstRun = SeedVault.seedIsThere() == false
        /* Tor starts itself, and the page is told every change.
         *
         * Nothing reaches a mint until Tor is up, or until the person chooses
         * to continue without it on the screen that appears when it cannot
         * connect. With Orbot on, Foxy's Tor goes past it through Orbot's
         * bypass port once the person allows it. */
        bridge.startTor()

        load()

        /* The page says when it has the screen covered itself — the launch
         * intro, or CONNECTING TO TOR — and the splash goes then, with nothing
         * of the bare home shell showing in between. */
        NotificationCenter.default.addObserver(forName: FoxyBridge.pageCovered, object: nil,
                                               queue: .main) { [weak self] _ in
            Launch.markOnce("page covered")
            self?.hideSplash()
            self?.removeCover()
        }

        /* A page that never finishes must not leave the splash up forever. A first install gets longer (twenty seconds, not
         * eight): it starts Tor, reads the 26 MB manifest hash, compiles its content rules and makes its store for the first
         * time, and the splash lifted on the page still unpacking (the keeper's handoff, item 5). The page says when it is
         * covered long before either, so this is only the backstop. */
        let splashWait: TimeInterval = CardTapDelivery.shared.firstRun ? Self.splashBackstopFirstRun : Self.splashBackstop
        DispatchQueue.main.asyncAfter(deadline: .now() + splashWait) { [weak self] in
            guard self?.storeCheckingNow != true else { return }
            self?.hideSplash()
        }

        #if DEBUG
        // From here a foxy:// link has a page to reach. Set after the unit-test
        // return above, so a test host — which loads no page — is never it.
        Self.live = self
        flushDeepLink()
        #endif
    }

    /// Covers the web view from the moment the controller exists until the page
    /// has painted, so the launch image hands over to this rather than to black.
    private func addSplash() {
        let image = UIImageView(image: UIImage(named: "FoxySplash"))
        image.contentMode = .scaleAspectFill      // fill the screen, crop the overflow
        image.clipsToBounds = true
        image.backgroundColor = Self.splashGreen
        image.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(image)
        NSLayoutConstraint.activate([
            image.topAnchor.constraint(equalTo: view.topAnchor),
            image.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            image.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            image.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])
        splash = image
    }

    private func hideSplash() {
        // Set every time, not just on the first call: this is the moment the
        // handover is over, whichever path got here.
        webView?.backgroundColor = Self.appBackground
        view.backgroundColor = Self.appBackground
        guard let image = splash else { return }
        splash = nil
        syncCardTapCover()
        UIView.animate(withDuration: 0.35, animations: {
            image.alpha = 0
        }, completion: { _ in
            image.removeFromSuperview()
        })
    }

    /// Whether the launch image or the app-switcher cover is over the page. A card's
    /// address is not passed to the page while one is (CardTapDelivery).
    private func syncCardTapCover() {
        CardTapDelivery.shared.coverChanged(up: splash != nil || cover != nil)
    }

    /// The web view may load nothing from the network. WebKit enforces it.
    ///
    /// Every request Foxy makes goes through the native side, which sends it
    /// over Tor or refuses it. The page itself never needs the network, but
    /// until this it could reach it: its Content-Security-Policy allowed
    /// connect-src https: and wss:, so a fetch or a WebSocket from the page —
    /// written by mistake, or injected — would have gone straight out from
    /// this phone's address. A policy lives inside the page and can be undone
    /// by the page; a content rule list is installed on the web view from here
    /// and applies whatever the JavaScript does.
    private static let noNetworkRules = """
    [
      {"trigger": {"url-filter": "^https?:"}, "action": {"type": "block"}},
      {"trigger": {"url-filter": "^wss?:"}, "action": {"type": "block"}},
      {"trigger": {"url-filter": "^ftp:"}, "action": {"type": "block"}}
    ]
    """

    private func load() {
        // before the page's first load writes any storage (SeedMigrationWindow)
        SeedMigrationWindow.noteLaunch()
        Launch.mark("load")
        guard let root = Self.webDirectory else {
            showMissingBundle()
            return
        }
        /* The page's hash, the content rules and then the store, with nothing of it on the main thread (PERF-APP-01):
         * the hash reads every byte of the page (15 MB), and was taken on the main thread after a copy of all of it.
         * It runs beside the rule list's compiling, and the page is not opened until both are done. */
        let ready = DispatchGroup()
        var hash = ""
        ready.enter()
        DispatchQueue.global(qos: .userInitiated).async {
            let began = Date()
            hash = Self.manifestHash(of: root)
            Launch.note("page hash", since: began)
            ready.leave()
        }
        var rules: WKContentRuleList?
        var rulesError: Error?
        var rulesOff = false
        #if DEBUG
        rulesOff = UserDefaults.standard.bool(forKey: "FoxyNetBlockOff")
        #endif
        if !rulesOff {
            // The page is not loaded until the block is in place. If it cannot be
            // built, Foxy does not start rather than starting without it.
            /* The list compiled at an earlier launch is looked up first, by a name that carries the rules' own hash, so a list
             * compiled from other rules is never the one used; compiled only where none is kept (PERF-APP-16: tens of
             * milliseconds of every launch, before the page could start). No store at all is a block that could not be built. */
            ready.enter()
            let settled: (WKContentRuleList?, Error?) -> Void = { list, error in
                DispatchQueue.main.async {
                    rules = list
                    rulesError = error
                    ready.leave()
                }
            }
            let name = Self.noNetworkRulesName
            if let store = WKContentRuleListStore.default() {
                store.lookUpContentRuleList(forIdentifier: name) { kept, _ in
                    if let kept { settled(kept, nil); return }
                    store.compileContentRuleList(forIdentifier: name, encodedContentRuleList: Self.noNetworkRules) { list, error in
                        settled(list, error)
                    }
                }
            } else {
                settled(nil, nil)
            }
        }
        /* The store is opened meanwhile (it reads and checks the whole file, off the main thread too): a store ready
         * first waits for both (`loadPage`, PageLoadGate), and a page whose rules could not be built is never loaded. */
        openStore()
        ready.notify(queue: .main) { [weak self] in
            guard let self else { return }
            Self.pageHash = hash
            // In groups of sixteen, which is not an evasion of the log's redaction
            // but the reason it does not apply: DebugLog hides runs of 64 hex
            // characters because that shape is a key or a seed in this app's logs.
            // This one is neither — tools/page-hash.py prints it, and the drawer
            // shows its first twelve characters — and a redacted line would leave
            // the log unable to say which page ran. page-hash.py prints the same
            // grouping, so the two can be compared as they stand.
            print("[foxy] page hash", Self.grouped(Self.pageHash))
            // Tell the page its own hash, before any of its script runs.
            //
            // The drawer shows the first twelve characters (21-render-values.js),
            // so the person can compare the page on the phone with
            // `python3 tools/page-hash.py` at the commit they reviewed. A document-
            // start script rather than an evaluateJavaScript after loading, so the
            // value is there for the page's first render and cannot be raced.
            // Only hex from manifestHash goes in, never a path or a name.
            self.webView.configuration.userContentController.addUserScript(WKUserScript(
                source: "window.__foxyPageHash = '\(Self.pageHash.filter { $0.isHexDigit })';",
                injectionTime: .atDocumentStart,
                forMainFrameOnly: true))
            if rulesOff {
                #if DEBUG
                DebugLog.both("[netblock]", "rule list DISABLED for a control run")
                #endif
                self.pageIsReady()
                return
            }
            guard let list = rules else {
                print("[foxy] could not build the web view's network block:", rulesError.map { "\($0)" } ?? "?")
                // no page ever, and the store's launch let go: its CHECKING or stop screen never covers this one (review L3)
                self.pageGate.refuse()
                self.storeRun += 1
                self.storeLaunch?.abandon()
                self.storeLaunch = nil
                self.storeStop = nil
                self.storeCheckingNow = false
                self.fatalViews.forEach { $0.removeFromSuperview() }
                self.fatalViews = []
                self.hideSplash()
                self.showFatal("Foxy could not start safely.\n\nThe block that keeps this screen off the network could not be built. Close Foxy and open it again.")
                return
            }
            self.webView.configuration.userContentController.add(list)
            Launch.mark("rules and hash ready")
            self.pageIsReady()
        }
    }

    /// The page's hash is told and its content rules are on: it may be loaded, and is if the store was ready first.
    private func pageIsReady() {
        pageGate.ready()
    }

    /// The one way the page is loaded (review L2): never before the network block and the page's hash are in place
    /// (load), and never once the block could not be built. `prepare` runs just before the load, when it goes.
    private func loadPage(_ why: String, _ prepare: @escaping () -> Void) {
        let askedAt = Date()
        let asked = pageGate.ask { [weak self] in
            guard let self else { return }
            prepare()
            Self.pageLoads += 1
            Self.notePageLoad(self.webView.configuration.userContentController, n: Self.pageLoads, askedAt: askedAt)
            print("[foxy] loading", WebStore.indexURL.absoluteString, "(\(why))")
            self.webView.load(PageNavigation.request(WebStore.indexURL))
        }
        if asked == .waits { print("[foxy] the page waits for its hash and network block (\(why))") }
        if asked == .refused { print("[foxy] the page is not loaded (\(why)): the network block could not be built") }
    }

    /* (Build 32) Which load of the page this is in this run, and when it was asked for: a document-start script the page reads for the beta
     * reports, where a load after the first is `app.page.reload` (from the reload asked to home) rather than `app.launch.home`. Two numbers,
     * replaced at every load. */
    private static var pageLoads = 0
    static let pageLoadPrefix = "window.__foxyPageLoad="
    static func pageLoadScript(n: Int, askedAt: Date) -> String {
        pageLoadPrefix + "Object.freeze({n:\(n),at:\(Int64(askedAt.timeIntervalSince1970 * 1000))});"
    }
    private static func notePageLoad(_ ucc: WKUserContentController, n: Int, askedAt: Date) {
        let others = ucc.userScripts.filter { !$0.source.hasPrefix(pageLoadPrefix) }
        ucc.removeAllUserScripts()
        others.forEach { ucc.addUserScript($0) }
        ucc.addUserScript(WKUserScript(source: pageLoadScript(n: n, askedAt: askedAt), injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    /// The name the network block is kept under: the rules' SHA-256, so other rules are never taken for these.
    static let noNetworkRulesName = "foxy-no-network-" + SHA256.hash(data: Data(noNetworkRules.utf8)).prefix(8)
        .map { String(format: "%02x", $0) }.joined()

    /// The page, once its store has been checked (openStore).
    private func loadStaged() {
        loadPage("launch") { [weak self] in
            guard let self else { return }
            Launch.mark("page load")
            SeedVault.pageWillLoad()                  // nothing kept for the page before carries over
            self.bridge.storeShut = false             // a new page: the gate it meets is the one set up for it
        }
    }

    /// Before the page runs: the native store's launch (StoreLaunch).
    ///
    /// The file is opened off the main queue while WebKit's old stores are read from copies (WebStore.look), never
    /// through a page and never written. Then the launch decides: the page on the file, a wait for the unlock, or a
    /// stop screen (the previous version's store still holding money among them). The page is never started without
    /// the file.
    ///
    /// Not while the phone is locked: the file is unreadable then (its protection is completeUnlessOpen). It waits
    /// for the unlock.
    private func openStore() {
        // the network block could not be built: no store's launch, whose screens would cover that one (review L3)
        guard pageGate.storeScreensAllowed else { return }
        guard UIApplication.shared.isProtectedDataAvailable else {
            print("[foxy] store: the phone is locked; the page waits for it to be unlocked")
            guard unlockWait == nil else { return }
            unlockWait = NotificationCenter.default.addObserver(
                forName: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil, queue: .main
            ) { [weak self] _ in
                guard let self else { return }
                if let token = self.unlockWait { NotificationCenter.default.removeObserver(token) }
                self.unlockWait = nil
                self.openStore()
            }
            return
        }
        storeRun += 1
        let run = storeRun
        storeLaunch?.abandon()
        storeLaunch = nil
        storeStop = nil
        guard let folder = NativeStore.liveFolder(), let setup = WebStore.Setup.live() else {
            print("[foxy] store: THE PAGE IS NOT STARTED: no folder for the store")
            hideSplash()
            showFatal(StoreLaunch.stopWords("cannotOpen"))
            return
        }
        Self.wireStoreSeed()
        Self.wireLeftovers()
        let launch = StoreLaunch(folder: folder)
        launch.unlocked = { UIApplication.shared.isProtectedDataAvailable }
        launch.checking = { [weak self] on in
            guard let self, run == self.storeRun else { return }
            self.storeChecking(on)
        }
        // a seed read in the session that is not the file's: the page goes, the stop is shown (StoreStop)
        let stop = StoreStop(launch: launch, host: storeStopHost(launch))
        stop.wire(current: { [weak self] in run == self?.storeRun })
        storeStop = stop
        storeLaunch = launch
        launch.begin()
        DispatchQueue.global(qos: .userInitiated).async {
            let old = WebStore.look(setup)
            DispatchQueue.main.async { [weak self] in
                guard let self, run == self.storeRun else { return }
                print("[foxy] store: the previous version's stores: \(old.stores) looked at, \(old.withWallet) with something of the wallet, "
                      + "\(old.money.count) money-like key(s), \(old.unread.count) unread")
                launch.decide(old: old, evaluate: { [weak self] js in self?.webView.evaluateJavaScript(js) }) { [weak self] outcome in
                    guard let self, run == self.storeRun else { return }
                    switch outcome {
                    case .load:
                        self.bridge.storeLink = launch.link
                        launch.link?.onBroken = { [weak self] _ in self?.storeBroke() }
                        launch.preparePage(webView: self.webView, server: self.pageServer)
                        self.loadStaged()
                    case .wait:
                        // the file could not be read: back to the lock gate, a moment later
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
                            // this launch's retry only: one begun since is not abandoned for it (red team 2026-11-23)
                            guard let self, run == self.storeRun else { return }
                            self.openStore()
                        }
                    case .stop(let words):
                        self.bridge.storeLink = nil
                        print("[foxy] store: THE PAGE IS NOT STARTED:", words.prefix(80))
                        self.storeStop?.show(words)
                    }
                }
            }
        }
    }

    /// The seed's side of the store's launch, once: the seed's tag from its keychain note (StoreSeedTag), told of
    /// every seed item written or deleted, and the file following the seed (StoreSeedLink).
    private static var storeSeedWired = false
    private static func wireStoreSeed() {
        guard !storeSeedWired else { return }
        storeSeedWired = true
        // the seed deleted is ERASE: the files set aside go with the wallet
        StoreSeedTag.install(erased: { DispatchQueue.main.async { StoreLaunch.current?.erased() } })
        StoreSeedLink.against = { StoreSeedTag.against(fileTag: $0) }
        StoreSeedLink.known = { StoreSeedTag.current() }
        // (outside audit #2 OPEN-H5) and SOMETHING NEW's kept look, wraps and told hashes, made under the seed before
        StoreSeedTag.sink = { StoreSeedLink.sink?($0); SomethingNew.seedIs($0) }
        StoreSeedTag.fill = { StoreSeedLink.fill?($0) }
        StoreSeedTag.truth = { StoreSeedLink.truthTag }
        StoreLangLink.onChange = { FoxyLang.setOverride($0) }
        SeedVault.localize = { FoxyLang.t($0) }
    }

    /// How the launch asks a mint about what the previous version left (StoreLaunch, `LeftoverCheck`): over the route
    /// every native request takes (Route: Tor, or the open connection the person chose this session), only to an address
    /// Foxy sends to and a host already allowed, each question on a circuit of its own.
    private static var leftoversWired = false
    private static func wireLeftovers() {
        guard !leftoversWired else { return }
        leftoversWired = true
        StoreLaunch.leftoverReady = { Route.available }
        StoreLaunch.leftoverY = { HashToCurve.y(secret: $0) }
        StoreLaunch.leftoverSend = { request, done in
            guard let url = request.url else { done(nil, "no address"); return }
            // a host Foxy does not ask is "can't be asked", never a mint that failed (LeftoverCheck.refusedPrefix)
            if let problem = Route.urlProblem(url) { done(nil, LeftoverCheck.refusedPrefix + problem); return }
            guard HostApprovals.isApproved(url.host ?? "") else {
                done(nil, LeftoverCheck.refusedPrefix + LogRedaction.host(url.host) + " is not a host Foxy was allowed to ask")
                return
            }
            var r = request
            r.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData
            let task = Route.start(r, circuit: MintCircuit.label(nil)) { data, response, error in
                if let error { done(nil, "\(error.localizedDescription)"); return }
                guard let http = response as? HTTPURLResponse else { done(nil, "no answer"); return }
                done(LeftoverCheck.Answer(status: http.statusCode, body: data ?? Data()), nil)
            }
            if task == nil { done(nil, Route.refusal) }
        }
    }

    static let checkingWords = "Checking what the previous version of Foxy left on this phone.\n\nFoxy is asking your mint over Tor. This can take a minute."

    /// While the launch asks a mint about what the previous version left: the stop screen's look, with what is happening,
    /// until the answer opens the wallet or stops.
    private func storeChecking(_ on: Bool) {
        // never over the screen a failed network block left (review L3)
        guard pageGate.storeScreensAllowed else { return }
        storeCheckingNow = on
        fatalViews.forEach { $0.removeFromSuperview() }
        fatalViews = []
        guard on else { return }
        hideSplash()
        showFatal(Self.checkingWords)
    }

    /// The host's side of the store's stop screen (StoreStop decides): the screen, one read of the seed, the page
    /// gone, and the launch run again.
    private func storeStopHost(_ launch: StoreLaunch) -> StoreStop.Host {
        StoreStop.Host(
            show: { [weak self, weak launch] words, button, tapped in
                guard let self else { return }
                self.hideSplash()
                let leave = launch?.leaveConfirm ?? (title: "", message: "", confirm: "Leave it there")
                switch button {
                case "START EMPTY"?:
                    self.showFatal(words, button: ("START EMPTY", (title: "Start with an empty wallet?",
                        message: "The store that could not be used stays on this phone, set aside. Foxy then opens as on a new phone, and you restore your money with your words.",
                        confirm: "Start empty")), action: tapped)
                case StoreLaunch.leaveButton?:
                    self.showFatal(words, button: (StoreLaunch.leaveButton, (title: leave.title,
                        message: leave.message, confirm: leave.confirm)), action: tapped)
                case let title?:
                    self.showFatal(words, button: (title, nil), action: tapped)
                case nil:
                    self.showFatal(words)
                }
            },
            line: { [weak self] text in self?.showFatalLine(text) },
            readSeed: { answer in
                // the seed's side hears a seed found (StoreSeedTag.seen), as at any read of it
                FoxyBridge.seedQueue.async {
                    let read: StoreStop.Read
                    switch SeedEnvironment.live.savedSeed() {
                    case .found(let seed): StoreSeedTag.seen(seed); read = .found
                    case .absent: read = .absent
                    case .failed: read = .failed
                    }
                    DispatchQueue.main.async { answer(read) }
                }
            },
            noSeed: { StoreSeedTag.seenNone() },
            pageGone: { [weak self] in
                guard let self else { return }
                // the page is still up until the blank page replaces it: its gated actions are refused, never run ungated
                self.bridge.storeShut = true
                self.bridge.storeLink = nil
                self.bridge.pageGone()
                self.webView.stopLoading()
                self.webView.load(PageNavigation.request(WebStore.blankURL))
                print("[foxy] store: THE SESSION IS STOPPED")
            },
            again: { [weak self] in
                guard let self else { return }
                self.fatalViews.forEach { $0.removeFromSuperview() }
                self.fatalViews = []
                self.openStore()
            })
    }

    /// Times this app launch loaded the page again or opened the store again after the store broke (P2-M8).
    private var brokenAgain = 0
    /// When the store last broke: after `StoreLink.quietReset` of quiet the count starts again (P2-M8).
    private var brokenLast: Date?

    /// The store went down broken (StoreLink.afterBroken): the page loaded again from the file; a file SQLite calls
    /// damaged opened again, so the launch finds the damage and shows its stop instead of a page against the same
    /// connection; and after StoreLink.mostAgain of either, this launch stops and says so, never loading forever.
    private func storeBroke() {
        guard let launch = storeLaunch, let link = launch.link, bridge.storeLink === link else { return }
        let now = Date()
        brokenAgain = StoreLink.timesBefore(brokenAgain, last: brokenLast, now: now)
        brokenLast = now
        let next = StoreLink.afterBroken(damaged: link.brokenByDamage, times: brokenAgain)
        if next != .stop { brokenAgain += 1 }
        switch next {
        case .reload:
            reloadFromFile()
        case .reopen, .stop:
            // the page is still up until the blank page replaces it: its gated actions are refused, never run ungated
            bridge.storeShut = true
            bridge.storeLink = nil
            bridge.pageGone()
            webView.stopLoading()
            webView.load(PageNavigation.request(WebStore.blankURL))
            if next == .reopen {
                print("[foxy] store: the file is damaged; the store is opened again")
                openStore()
            } else {
                print("[foxy] store: THE SESSION IS STOPPED: the store broke again after \(brokenAgain) reloads")
                storeRun += 1
                storeLaunch?.abandon()
                storeLaunch = nil
                showFatal(StoreLaunch.stopWords("cannotOpen"))
            }
        }
    }

    /// The store went down broken. The page is loaded again from the file, which is where the wallet's
    /// own recovery starts: a kill at the last durable batch.
    private func reloadFromFile() {
        // only while this launch's store is the bridge's: a session already stopped loads no page
        guard let launch = storeLaunch, let link = launch.link, bridge.storeLink === link else { return }
        loadPage("from the file again") { [weak self] in
            guard let self, self.storeLaunch === launch, self.bridge.storeLink === link else { return }
            self.bridge.pageGone()
            SeedVault.pageWillLoad()
            launch.preparePage(webView: self.webView, server: self.pageServer)
        }
    }

    /// One more line under the stop screen's button (what the button could not do).
    private func showFatalLine(_ text: String) {
        let localized = FoxyLang.t(text)
        guard let above = fatalViews.last else { return }
        if let old = fatalViews.last as? UILabel, old.tag == 7 { old.text = localized; return }
        let line = UILabel()
        line.tag = 7
        line.text = localized
        line.numberOfLines = 0
        line.textAlignment = .center
        line.textColor = .white
        line.font = .systemFont(ofSize: 13)
        line.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(line)
        fatalViews.append(line)
        NSLayoutConstraint.activate([
            line.topAnchor.constraint(equalTo: above.bottomAnchor, constant: 18),
            line.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 28),
            line.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -28),
        ])
    }

    /// A message instead of the page. `button`: the stop screen's one button and, when it has one, the system's own
    /// confirmation before `action` runs (StoreLaunch.startEmpty), or none (CHECK: the approval is the confirmation).
    private func showFatal(_ text: String,
                           button: (title: String, ask: (title: String, message: String, confirm: String)?)? = nil,
                           action: (() -> Void)? = nil) {
        let localizedText = FoxyLang.t(text)
        let label = UILabel()
        label.text = localizedText
        label.numberOfLines = 0
        // numbered steps read down the left edge; every other stop is centred
        label.textAlignment = localizedText.contains("\n1. ") ? .natural : .center
        label.textColor = .white
        label.font = .systemFont(ofSize: 15)
        label.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(label)
        fatalViews.append(label)
        NSLayoutConstraint.activate([
            label.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            label.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 28),
            label.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -28),
        ])
        guard let button, let action else { return }
        var look = UIButton.Configuration.plain()
        look.attributedTitle = AttributedString(FoxyLang.t(button.title), attributes: AttributeContainer([.font: UIFont.systemFont(ofSize: 15, weight: .semibold)]))
        look.baseForegroundColor = .white
        look.contentInsets = NSDirectionalEdgeInsets(top: 10, leading: 22, bottom: 10, trailing: 22)
        look.background.strokeColor = .white
        look.background.strokeWidth = 1
        look.background.cornerRadius = 8
        let tap = UIButton(configuration: look)
        tap.translatesAutoresizingMaskIntoConstraints = false
        tap.addAction(UIAction { [weak self] _ in
            guard let ask = button.ask else { action(); return }
            let alert = UIAlertController(title: FoxyLang.t(ask.title), message: FoxyLang.t(ask.message), preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: FoxyLang.t("Cancel"), style: .cancel))
            alert.addAction(UIAlertAction(title: FoxyLang.t(ask.confirm), style: .destructive) { _ in action() })
            self?.present(alert, animated: true)
        }, for: .touchUpInside)
        view.addSubview(tap)
        fatalViews.append(tap)
        NSLayoutConstraint.activate([
            tap.topAnchor.constraint(equalTo: label.bottomAnchor, constant: 28),
            tap.centerXAnchor.constraint(equalTo: view.centerXAnchor),
        ])
    }

    /// `window.__foxyLaunch`: the facts the opening screen needs before the wallet loads (see where it is added).
    /// Frozen and fixed on the window (not writable, not configurable): a later page script cannot change what the
    /// opening screen and the Bluetooth question believe (whether this is a beta, whether iOS was asked).
    static func launchFacts(beta: Bool, betaSeen: Bool, bluetooth: CBManagerAuthorization) -> String {
        let said: String
        switch bluetooth {
        case .allowedAlways: said = "allowed"
        case .denied: said = "denied"
        case .restricted: said = "restricted"
        case .notDetermined: said = "notDetermined"
        @unknown default: said = "unknown"
        }
        return "Object.defineProperty(window, '__foxyLaunch', {value: Object.freeze({beta: \(beta), "
            + "betaSeen: \(beta && betaSeen), bluetooth: '\(said)'}), writable: false, configurable: false, enumerable: true});"
    }

    /// No WebRTC in any frame the script reaches, before any of the page's own script runs (keeper, 2026-11-26,
    /// FOXY-HIGH-26).
    ///
    /// The content rule list and the page policy stop every request the page could make — except WebRTC. A peer
    /// connection's STUN traffic is UDP that neither of them sees, and it goes straight out, not through Tor, so any
    /// hostile script in the page could learn the phone's IP address with it. The page never uses WebRTC, the camera or
    /// the microphone (the scanner is native); they are removed, not fenced.
    ///
    /// The removal is `noWebRTC`, a script at document start in every frame. It takes every built-in it calls before
    /// the page runs, as Android's does (FOXY-HIGH-26 there), and is carried into a child frame read through
    /// contentWindow or contentDocument. A camera or microphone request is refused as well (WKUIDelegate below).
    ///
    /// A frame's first window (FOXY-HIGH-26, B4-H16, Android's G-1): WebKit runs no document-start script there, and in
    /// this app a frame never leaves it (decidePolicyFor cancels every frame's navigation, the page policy says
    /// frame-src 'none'), so the script cannot reach it and a page could take a working RTCPeerConnection from
    /// `frames[n]`. The keeper's decision of 2026-12-02 (6a, A) closes it two ways:
    /// - WebKit's own switch, `peerConnectionEnabled` off (`switchOffWebRTC`): the setting is the page's, so every window
    ///   of every frame, the first included, has no RTCPeerConnection at all. It is not public WebKit; it is set by name
    ///   and checked, and a WebKit without it leaves the script's cover as it was (the keeper took the App Store review
    ///   risk on 2026-12-02).
    /// - No frames (`noFrames`): the page uses none (card pictures are images), so every frame element is refused or
    ///   taken out the moment it is added, and a frame's window cannot outlive the script that made it.
    /// WebRTCBlockTests proves both in a real WKWebView, frames cancelled as this app cancels them.
    static func blockWebRTC(_ config: WKWebViewConfiguration) {
        switchOffWebRTC(config.preferences)
        // first, so its null contentWindow is the one that stays (noWebRTC wraps a getter only where it still can)
        config.userContentController.addUserScript(WKUserScript(
            source: noFrames,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: false))
        config.userContentController.addUserScript(WKUserScript(
            source: noWebRTC,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: false))
    }

    /// WebKit's peerConnectionEnabled set off, by its name (WKPreferences' `_setPeerConnectionEnabled:`). True when the
    /// setting is there and now reads off. Set before the web view is made: a web view reads its preferences once.
    @discardableResult
    static func switchOffWebRTC(_ preferences: WKPreferences) -> Bool {
        let key = "peerConnectionEnabled"
        guard preferences.responds(to: NSSelectorFromString("_setPeerConnectionEnabled:")),
              preferences.responds(to: NSSelectorFromString("_peerConnectionEnabled")) else {
            print("[foxy] this WebKit has no peerConnectionEnabled; WebRTC is held off by the page scripts alone")
            return false
        }
        preferences.setValue(false, forKey: key)
        return (preferences.value(forKey: key) as? Bool) == false
    }

    /// No frames in the page (the keeper, 2026-12-02, 6a): Foxy's page makes none, and a frame's first window is the one
    /// place no document-start script reaches (blockWebRTC). In every frame it runs in, before the page's own script:
    /// - document.createElement and createElementNS refuse iframe, frame, object and embed (an error, nothing made);
    /// - no frame element EXISTS for the page to put anywhere (the second review of b30/security-fix, R1: a check bypassed
    ///   twice gets a design change). Every parser's answer has its frame elements taken out before it is returned, in the
    ///   page or detached, template contents included: the innerHTML and outerHTML setters (Element, ShadowRoot),
    ///   insertAdjacentHTML, DOMParser, createContextualFragment, a template's content, an XMLHttpRequest's
    ///   document, DOMImplementation's createDocument and createHTMLDocument, and every copy (cloneNode, importNode,
    ///   adoptNode, which also refuse a frame itself; a Range's cloneContents and extractContents). A new document shares
    ///   this window's prototypes, so its createElement refuses too. So select.add, options[i]=, the table setters and any
    ///   way of inserting not wrapped below have no frame to insert. scrub reaches into every shadow root the guard made,
    ///   closed ones included (a list kept here: querySelectorAll never looks inside one), and every open one whoever made
    ///   it; a clonable root is refused. A frame element is known by its local name after any prefix, lower-cased, and by
    ///   its prototype (the fourth review, G1); XSLTProcessor refuses (G2: a whole-document parse that makes declarative
    ///   shadow roots, closed ones too, out of scrub's sight);
    /// - a parse INTO a node in the page (innerHTML on an element or a shadow root, outerHTML, insertAdjacentHTML) is done
    ///   away from it, then moved in (the third review, F1): a frame the parser puts in the page fires its load event
    ///   inside the setter, before any scrub after it, and a page listener there could read its first window. The markup
    ///   is parsed into a new, unconnected element of the same name and document (the same parsing context and scripting
    ///   rules), where a frame gets no window; that copy is scrubbed; then its nodes are moved in. Scripts stay inert;
    /// - execCommand runs only 'copy', the one command the page uses (F2: insertHTML parsed into an editable inside a
    ///   shadow root, out of scrub's sight). What follows is the second layer;
    /// - any such element the parser adds (innerHTML and the rest) is taken out as soon as it is in the document or in a
    ///   shadow root made through attachShadow, which removes its window; a window read in the same moment it was added
    ///   is a window of a frame about to go, with no WebRTC (switchOffWebRTC) and nothing on screen to paste into;
    /// - a frame's own copy of the script takes the frame out from inside (its frameElement), wherever the frame is: in
    ///   a closed shadow root, one made by a frame's own attachShadow, or one the parser made (review b30/security M1);
    /// - the top window takes out every child frame it counts (`window.length`) whenever anything is added, a shadow root
    ///   is made, and when the page has loaded (WebKit does not count a frame in a shadow root there: the frame's own
    ///   copy of the script is what takes that one out);
    /// - a frame's attachShadow also tells the TOP window's watcher of the root it made: a frame's own watcher dies with
    ///   it, and a page that kept a gone frame's attachShadow could otherwise make a root no live watcher sees (M1 b);
    /// - document.write takes nothing but the language pack's script tag while the page loads (foxy-i18n.js, its one
    ///   user); writeln and document.open refuse: the parser they reach makes declarative shadow roots, closed ones
    ///   too, out of every watcher's sight (M1 a). setHTMLUnsafe, setHTML, Document.parseHTMLUnsafe and parseHTML are
    ///   gone for the same reason;
    /// - window.open answers null: `window.open('', name)` would hand back a named frame's window (M1 c; the page opens
    ///   no windows, and the native createWebViewWith refuses one as well);
    /// - no mutation event listener is taken: DOMNodeInserted runs the page's code in the moment a new frame's first
    ///   window exists and this script has not yet run there, and the page could take its untouched built-ins (an
    ///   attachShadow whose roots nothing watches, a createElement that makes frames);
    /// - every way of putting nodes in the page (appendChild and the rest, innerHTML, outerHTML, insertAdjacentHTML,
    ///   Range.insertNode, document.body, execCommand) takes out, before it returns, any frame it made that the window
    ///   counts: a frame that loads something (srcdoc, src=) stays on a first window no document-start script reaches,
    ///   and read through `frames[n]` in the next statement its untouched attachShadow made closed roots no watcher sees,
    ///   in which a frame refused by the page policy (which then asks for no navigation the app could refuse) stayed for
    ///   good (the fix's red team). customElements.define refuses (the page defines none): a custom element's callbacks
    ///   run inside those calls, after the frame is made and before they return;
    /// - contentWindow, contentDocument and getSVGDocument of every frame element answer null.
    /// Every built-in it calls is taken before the page runs and called through Reflect.apply, as noWebRTC does.
    static let noFrames = """
    (function () {
      var apply = Reflect.apply, defineProperty = Object.defineProperty, getDesc = Object.getOwnPropertyDescriptor;
      var freeze = Object.freeze, regexExec = RegExp.prototype.exec;
      var D = Document.prototype, E = Element.prototype, HD = window.HTMLDocument && HTMLDocument.prototype;
      var makeEl = D.createElement, makeElNS = D.createElementNS;
      var attach = E.attachShadow, qsaE = E.querySelectorAll, qsaR = window.ShadowRoot && ShadowRoot.prototype.querySelectorAll;
      var qsaD = D.querySelectorAll;
      var removeChild = Node.prototype.removeChild;
      var parentGet = getDesc(Node.prototype, 'parentNode').get;
      var localGet = getDesc(E, 'localName').get;
      var typeGet = getDesc(Node.prototype, 'nodeType').get;
      var shadowGet = (getDesc(E, 'shadowRoot') || {}).get;
      var readyGet = getDesc(D, 'readyState').get;
      var lower = String.prototype.toLowerCase, sliceStr = String.prototype.slice, lastIndexOf = String.prototype.lastIndexOf;
      var getProto = Object.getPrototypeOf;
      var addedGet = getDesc(MutationRecord.prototype, 'addedNodes').get;
      var lengthGet = getDesc(NodeList.prototype, 'length').get;
      var MO = MutationObserver, observe = MO.prototype.observe;
      var push = Array.prototype.push, ErrorC = Error, StringC = String, DOMExc = DOMException, TypeErrorC = TypeError;
      var addListener = EventTarget.prototype.addEventListener;
      var qsaF = window.DocumentFragment && DocumentFragment.prototype.querySelectorAll;
      // for a parse done away from the page, then moved in (the third review, F1), and for reaching into shadow roots
      var N0 = Node.prototype, DF0 = window.DocumentFragment && DocumentFragment.prototype;
      var rawAppend = N0.appendChild, rawInsertBefore = N0.insertBefore, rawReplaceChild = N0.replaceChild;
      var rawReplaceAllE = E.replaceChildren, rawReplaceAllF = DF0 && DF0.replaceChildren;
      var makeFrag = D.createDocumentFragment, containsN = N0.contains, rootOf = N0.getRootNode;
      var firstGet = getDesc(N0, 'firstChild').get, nextGet = getDesc(N0, 'nextSibling').get;
      var prevGet = getDesc(N0, 'previousSibling').get, ownerDocGet = getDesc(N0, 'ownerDocument').get;
      var connectedGet = (getDesc(N0, 'isConnected') || {}).get;
      var nsGet = getDesc(E, 'namespaceURI').get;
      var hostGet = window.ShadowRoot ? (getDesc(ShadowRoot.prototype, 'host') || {}).get : null;
      var CD0 = window.CharacterData && CharacterData.prototype;
      var dataGet = CD0 ? getDesc(CD0, 'data').get : null, appendData = CD0 ? CD0.appendData : null;
      var TP = window.HTMLTemplateElement && HTMLTemplateElement.prototype;
      var contentGet = TP ? (getDesc(TP, 'content') || {}).get : null;
      function winGetter(name) { var d = getDesc(window, name); return d && d.get ? d.get : null; }
      var countGet = winGetter('length'), ownerGet = winGetter('frameElement'), topGet = winGetter('top');
      var origWrite = (D.write || (HD && HD.write));
      var FRAMES = 'iframe,frame,object,embed';
      var isFrame = { __proto__: null, iframe: 1, frame: 1, object: 1, embed: 1 };
      var htmlNS = 'http://www.w3.org/1999/xhtml';
      // the one markup document.write may take: foxy-i18n.js's language pack, while the page loads
      var PACK = /^<script src="foxy-i18n-[A-Za-z]{2,3}(?:-[A-Za-z]{2,4})?\\.js"><\\/script>$/;
      var KEY = '__foxyNoFrames';
      // an own element, defined, not set: a page's setter for an index on Array.prototype would take a pushed one
      function put(list, v) {
        defineProperty(list, list.length, { __proto__: null, value: v, writable: true, enumerable: true, configurable: true });
      }
      function out(el) {
        try { var p = apply(parentGet, el, []); if (p) apply(removeChild, p, [el]); } catch (e) {}
      }
      // every child frame this window counts, by its frame element: in the document or in any shadow root, open or closed
      var NONE = [];
      function cull() {
        try {
          var n = apply(countGet, window, NONE);
          if (n === 0) return;
          for (var i = n - 1; i >= 0; i--) {
            var w = window[i], el = null;
            if (!w) continue;
            try { el = apply(ownerGet, w, []); } catch (e) {}
            if (el) out(el);
          }
        } catch (e) {}
      }
      function sweep(node, qsa) {
        try {
          if (apply(typeGet, node, []) === 1 && isFrame[apply(localGet, node, [])]) out(node);
          var found = apply(qsa, node, [FRAMES]), list = [], i, n = apply(lengthGet, found, []);
          for (i = 0; i < n; i++) put(list, found[i]);
          for (i = 0; i < list.length; i++) out(list[i]);
        } catch (e) {}
      }
      // what a parser made, before the page has it: every frame element in it taken out, in template contents too (at any
      // depth, by a list, not by recursion a deep nest could overflow), so none exists for the page to put anywhere
      // the prototypes WebKit gives a frame element, taken before the page runs: the one test that does not go by a name
      // (the fourth review, G1: a name read one way by a check and another way by createElementNS made a frame)
      var frameProtos = [], frameKinds = ['HTMLIFrameElement', 'HTMLFrameElement', 'HTMLObjectElement', 'HTMLEmbedElement'];
      for (var fk = 0; fk < frameKinds.length; fk++) { var fc = window[frameKinds[fk]]; if (fc && fc.prototype) put(frameProtos, fc.prototype); }
      function frameKind(node) {
        var pr = getProto(node);
        for (var i = 0; i < frameProtos.length; i++) if (pr === frameProtos[i]) return true;
        return false;
      }
      // a frame element, or one named like one: the local name after any prefix, lower-cased (an unknown element named
      // 'a:object' is taken out too; the page has none)
      function isFrameNode(node) {
        try {
          if (apply(typeGet, node, NONE) !== 1) return false;
          return isFrame[named(apply(localGet, node, NONE))] === 1 || frameKind(node);
        } catch (e) { return false; }
      }
      // every shadow root this window's attachShadow made, closed ones included, and those a frame's made (they report to
      // the top window): querySelectorAll never looks inside a shadow root, so scrub reaches each one through this list
      var madeRoots = [];
      // the root's host is `node` or inside it, across shadow boundaries (a host inside another root counts)
      function within(root, node) {
        try {
          var h = apply(hostGet, root, NONE);
          for (var hops = 0; h && hops < 10000; hops++) {
            if (h === node || apply(containsN, node, [h])) return true;
            var rn = apply(rootOf, h, NONE);
            if (!rn || rn === h || apply(typeGet, rn, NONE) !== 11) return false;
            h = apply(hostGet, rn, NONE);
          }
        } catch (e) {}
        return false;
      }
      // every element in `root` (and the root itself): a frame element is taken out, and its own subtree is still looked
      // at (the fourth review, G1: a frame at the root was taken out and its children were skipped); a template's content
      // and every open shadow root, whoever made it (G2: a declarative one a parser made is on no list here), are looked
      // into, by a list, not by recursion a deep nest could overflow. A node is judged by its local name (a prefix is not
      // part of it) and by its prototype, which no name can change; written out inline: this runs for every element
      var FP0 = frameProtos[0], FP1 = frameProtos[1], FP2 = frameProtos[2], FP3 = frameProtos[3];
      function look(el, todo) {
        var name = apply(localGet, el, NONE), pr = getProto(el);
        if (isFrame[name] === 1 || pr === FP0 || pr === FP1 || pr === FP2 || pr === FP3) out(el);
        else if (name === 'template' && contentGet) { try { put(todo, apply(contentGet, el, NONE)); } catch (e) {} }
        var sr = shadowGet ? apply(shadowGet, el, NONE) : null;
        if (sr) put(todo, sr);
      }
      function scrub(root) {
        if (root === null || (typeof root !== 'object' && typeof root !== 'function')) return;
        var todo = [root];
        if (hostGet) {
          for (var m = 0; m < madeRoots.length; m++) {
            if (madeRoots[m] !== root && within(madeRoots[m], root)) put(todo, madeRoots[m]);
          }
        }
        while (todo.length > 0) {
          var node = todo[todo.length - 1];
          todo.length = todo.length - 1;
          try {
            var t = apply(typeGet, node, NONE);
            if (t === 1) { if (isFrameNode(node)) out(node); look(node, todo); }
            var qsa = t === 1 ? qsaE : (t === 9 ? qsaD : (t === 11 ? qsaF : null));
            if (!qsa) continue;
            // querySelectorAll's list is static: taking a node out does not change it, so it is read as it is
            var found = apply(qsa, node, ['*']), n = apply(lengthGet, found, NONE);
            for (var i = 0; i < n; i++) { try { look(found[i], todo); } catch (e) {} }
          } catch (e) {}
        }
      }
      function seen(records) {
        for (var r = 0; r < records.length; r++) {
          var added = apply(addedGet, records[r], []), count = apply(lengthGet, added, []);
          for (var n = 0; n < count; n++) {
            var node = added[n];
            if (node && apply(typeGet, node, []) === 1) sweep(node, qsaE);
          }
        }
        cull();
      }
      var watcher = new MO(seen);
      function watch(root) {
        try { apply(observe, watcher, [root, { __proto__: null, childList: true, subtree: true }]); } catch (e) {}
        if (qsaR) sweep(root, qsaR);
        cull();
      }
      // open shadow roots the parser made, and every frame still counted: once the page has loaded
      function deep() {
        try {
          var all = apply(qsaD, document, ['*']), n = apply(lengthGet, all, []), roots = [], i;
          for (i = 0; i < n; i++) {
            var root = shadowGet ? apply(shadowGet, all[i], []) : null;
            if (root) put(roots, root);
          }
          for (i = 0; i < roots.length; i++) watch(roots[i]);
        } catch (e) {}
        scrub(document);
        cull();
      }
      function refused(name) {
        return new ErrorC('Foxy makes no frames (' + apply(sliceStr, StringC(name), [0, 40]) + ')');
      }
      function named(n) {
        var s = apply(lower, StringC(n), []);
        var colon = apply(lastIndexOf, s, [':']);
        return colon >= 0 ? apply(sliceStr, s, [colon + 1]) : s;
      }
      function lock(proto, name, value) {
        try { defineProperty(proto, name, { __proto__: null, value: value, writable: false, configurable: false, enumerable: false }); }
        catch (e) {}
      }
      // a frame: take it out from inside, wherever it was put, and use the top window's watcher, which outlives it
      // (a frame already taken out has no top: it is still a frame, and with no live watcher to tell, it makes no root)
      var top = null, topWatch = null;
      try { top = apply(topGet, window, []); } catch (e) {}
      var isTop = top === window;
      if (!isTop) {
        try { var me = apply(ownerGet, window, []); if (me) out(me); } catch (e) {}
        if (top) { try { var api = getDesc(top, KEY); topWatch = api && api.value && api.value.watch; } catch (e) {} }
      } else {
        lock(window, KEY, freeze({ __proto__: null, watch: function (root) { put(madeRoots, root); watch(root); } }));
      }
      // the name is made a string once, here, and that string is what WebKit is given: an object whose toString answers
      // 'div' first and 'iframe' after would otherwise pass the check and make a frame
      lock(D, 'createElement', function createElement(name, options) {
        if (arguments.length < 1) return apply(makeEl, this, arguments);
        var s = StringC(name);
        if (isFrame[named(s)] === 1) throw refused(s);
        var el = apply(makeEl, this, arguments.length < 2 ? [s] : [s, options]);
        if (frameKind(el)) throw refused(s);
        return el;
      });
      lock(D, 'createElementNS', function createElementNS(ns, name, options) {
        if (arguments.length < 2) return apply(makeElNS, this, arguments);
        var space = ns === null || ns === undefined ? ns : StringC(ns), s = StringC(name);
        // in every namespace, with any prefix (the fourth review, G1): only the HTML namespace makes a frame, and no page
        // of Foxy's names any element so
        if (isFrame[named(s)] === 1) throw refused(s);
        var el = apply(makeElNS, this, arguments.length < 3 ? [space, s] : [space, s, options]);
        if (frameKind(el)) throw refused(s);
        return el;
      });
      lock(E, 'attachShadow', function attachShadow(init) {
        if (!isTop && !topWatch) throw new ErrorC('Foxy makes no shadow root from a frame no live watcher sees');
        // each field read once, into a new dictionary: no clonable root (cloneNode would copy one no list here holds). A
        // function is a dictionary to WebIDL too (fn.mode, fn.clonable): read the same way (outside review of Build 31, M7)
        var args = arguments;
        if (init !== null && (typeof init === 'object' || typeof init === 'function')) {
          if (init.clonable) throw new ErrorC('Foxy makes no clonable shadow root');
          args = [{ __proto__: null, mode: init.mode, delegatesFocus: init.delegatesFocus, slotAssignment: init.slotAssignment,
                    serializable: init.serializable, clonable: false }];
        }
        var root = apply(attach, this, args);
        put(madeRoots, root);
        watch(root);
        if (topWatch) { try { topWatch(root); } catch (e) {} }
        return root;
      });
      var writeNot = function () { throw new ErrorC('Foxy writes no markup into the page'); };
      var writePack = function write(markup) {
        if (arguments.length === 1 && typeof markup === 'string' && this === document && origWrite
            && apply(readyGet, document, []) === 'loading' && apply(regexExec, PACK, [markup]) !== null) {
          return apply(origWrite, this, [markup]);
        }
        throw new ErrorC('Foxy writes no markup into the page');
      };
      var protos = HD ? [D, HD] : [D];
      for (var p = 0; p < protos.length; p++) {
        if (getDesc(protos[p], 'write')) lock(protos[p], 'write', writePack);
        if (getDesc(protos[p], 'writeln')) lock(protos[p], 'writeln', writeNot);
        if (getDesc(protos[p], 'open')) lock(protos[p], 'open', writeNot);
      }
      lock(window, 'open', function open() { return null; });
      // every way of putting nodes in the page: any frame the window counts is taken out before the call returns, so no
      // statement of the page's comes between a frame being made and its going (frames[n] would hand it the first window)
      function after(proto, name) {
        var d = proto && getDesc(proto, name);
        if (!d || typeof d.value !== 'function') return;
        var orig = d.value;
        lock(proto, name, function () { try { return apply(orig, this, arguments); } finally { cull(); } });
      }
      // A parse into a node in the page is done AWAY from the page, then moved in (the third review, F1): a frame the
      // parser adds to a connected node fires its load event inside the setter, before any scrub after it, and a page
      // listener there reads frames[n], a first window with untouched built-ins. So the markup is parsed into a new,
      // unconnected element of the same name (the same parsing context; the same document, so the same scripting rules),
      // where a frame element gets no window; that copy is scrubbed; and only then are its nodes moved in. Scripts the
      // parser made stay inert when moved, as with innerHTML. A node not in the page parses where it is, then is scrubbed:
      // no frame element there gets a window. `context` is the element the parse is for; `put(frag)` moves the nodes in.
      // a DOMString as WebKit converts one (a symbol is a TypeError); `nullEmpty`, innerHTML's and outerHTML's null as ''
      function text(v, nullEmpty) {
        if (nullEmpty && v === null) return '';
        if (typeof v === 'symbol') throw new TypeErrorC('Cannot convert a Symbol value to a string');
        return StringC(v);
      }
      function connected(node) {
        try { return connectedGet ? apply(connectedGet, node, NONE) === true : true; } catch (e) { return true; }
      }
      // The fresh element is made by its namespace and LOCAL name, never a rebuilt prefixed name (the fourth review, G1:
      // an unknown element named 'a:object' rebuilt as 'a:object' made createElementNS split it, prefix 'a', and answer a
      // real object element). The parse goes by the local name and namespace alone. A local name with a colon in it,
      // which createElementNS would split, is an unknown element: parsed as WebKit parses one, as a div (or, outside
      // HTML, any element with no meaning to the parser). A frame-like name refuses: no such element is in the page.
      // A template's parse lands in its content: what is moved in is taken from there (G3), as WebKit puts it in.
      function away(context, owner, markup, set) {
        var ns = htmlNS, name = 'body';
        if (context && apply(typeGet, context, NONE) === 1) {
          ns = apply(nsGet, context, NONE);
          name = apply(localGet, context, NONE);
          if (apply(lastIndexOf, name, [':']) >= 0) name = ns === htmlNS ? 'div' : 'x';
          else if (isFrame[named(name)] === 1) throw refused(name);
        }
        var fresh = apply(makeElNS, owner, [ns, name]);
        if (frameKind(fresh)) throw refused(name);
        apply(set, fresh, [markup]);
        scrub(fresh);
        var from = isHTMLTemplate(fresh) && contentGet ? apply(contentGet, fresh, NONE) : fresh;
        var frag = apply(makeFrag, owner, NONE), c;
        while ((c = apply(firstGet, from, NONE)) !== null) apply(rawAppend, frag, [c]);
        return frag;
      }
      // WebKit's outerHTML joins the text nodes either side of what it put in (mergeWithNextTextNode)
      function mergeNext(node) {
        try {
          if (!node || apply(typeGet, node, NONE) !== 3) return;
          var next = apply(nextGet, node, NONE);
          if (!next || apply(typeGet, next, NONE) !== 3) return;
          apply(appendData, node, [apply(dataGet, next, NONE)]);
          out(next);
        } catch (e) {}
      }
      function isHTMLTemplate(node) {
        try { return apply(localGet, node, NONE) === 'template' && apply(nsGet, node, NONE) === htmlNS; } catch (e) { return false; }
      }
      var innerSet = (getDesc(E, 'innerHTML') || (window.HTMLElement && getDesc(HTMLElement.prototype, 'innerHTML')) || {}).set;
      // parses: 'inner' (Element, ShadowRoot), 'outer'; null, a setter that takes a node and parses nothing
      function afterSet(proto, name, parses) {
        var d = proto && getDesc(proto, name);
        if (!d || !d.set) return;
        var set = d.set;
        try {
          defineProperty(proto, name, { __proto__: null, get: d.get, configurable: false, enumerable: !!d.enumerable,
            set: function (v) {
              var self = this, t = 0;
              try { t = apply(typeGet, self, NONE); } catch (e) { t = 0; }
              if (parses === null || (t !== 1 && t !== 11)) {
                try { apply(set, self, [v]); } finally { cull(); }
                return;
              }
              // the markup made a string FIRST, as WebKit makes it: a toString that puts a node in the page after it was
              // found away from it would otherwise have the parse done in the page
              var markup = text(v, true);
              if (parses === 'inner') {
                // a template's own content is in a document with no window: it parses there
                if (!connected(self) || (t === 1 && isHTMLTemplate(self))) {
                  try { apply(set, self, [markup]); } finally { scrub(self); cull(); }
                  return;
                }
                var context = t === 11 ? apply(hostGet, self, NONE) : self;
                try {
                  var frag = away(context, apply(ownerDocGet, self, NONE), markup, innerSet);
                  apply(t === 11 ? rawReplaceAllF : rawReplaceAllE, self, [frag]);
                } finally { cull(); }
                return;
              }
              // outer
              var parent = null;
              try { parent = apply(parentGet, self, NONE); } catch (e) {}
              if (parent === null || apply(typeGet, parent, NONE) === 9 || !connected(parent)) {
                try { apply(set, self, [markup]); } finally { if (parent) scrub(parent); cull(); }
                return;
              }
              // WebKit refuses a parent that is not an element (a shadow root, a fragment) before it parses: so does this
              if (apply(typeGet, parent, NONE) !== 1) throw new DOMExc('The parent is not an element', 'NoModificationAllowedError');
              try {
                var prev = apply(prevGet, self, NONE), next = apply(nextGet, self, NONE);
                var pfrag = away(parent, apply(ownerDocGet, self, NONE), markup, innerSet);
                apply(rawReplaceChild, parent, [pfrag, self]);
                mergeNext(prev);
                if (next) mergeNext(apply(prevGet, next, NONE));
              } finally { cull(); }
            } });
        } catch (e) {}
      }
      // a call whose answer a parser made (or a copy of nodes): the answer scrubbed before it is returned; `node`, the one
      // node it takes (importNode, adoptNode) or `this` (cloneNode), may not itself be a frame, which nothing could take out
      function parsed(proto, name, node) {
        var d = proto && getDesc(proto, name);
        if (!d || typeof d.value !== 'function') return;
        var orig = d.value;
        lock(proto, name, function () {
          if (node === 'this' ? isFrameNode(this) : (node === 'first' && isFrameNode(arguments[0]))) throw refused(name);
          var r = apply(orig, this, arguments);
          scrub(r);
          return r;
        });
      }
      function parsedGet(proto, name) {
        var d = proto && getDesc(proto, name);
        if (!d || !d.get) return;
        var get = d.get;
        try {
          defineProperty(proto, name, { __proto__: null, set: d.set, configurable: false, enumerable: !!d.enumerable,
            get: function () { var r = apply(get, this, NONE); if (r !== null && typeof r === 'object') scrub(r); return r; } });
        } catch (e) {}
      }
      var N = Node.prototype, CD = window.CharacterData && CharacterData.prototype, DT = window.DocumentType && DocumentType.prototype,
          DF = window.DocumentFragment && DocumentFragment.prototype, SR = window.ShadowRoot && ShadowRoot.prototype,
          RG = window.Range && Range.prototype, HE = window.HTMLElement && HTMLElement.prototype;
      var calls = [[N, 'appendChild'], [N, 'insertBefore'], [N, 'replaceChild'],
        [E, 'append'], [E, 'prepend'], [E, 'before'], [E, 'after'], [E, 'replaceWith'], [E, 'replaceChildren'],
        [E, 'insertAdjacentElement'], [E, 'moveBefore'],
        [CD, 'before'], [CD, 'after'], [CD, 'replaceWith'], [DT, 'before'], [DT, 'after'], [DT, 'replaceWith'],
        [D, 'append'], [D, 'prepend'], [D, 'replaceChildren'], [D, 'moveBefore'],
        [DF, 'append'], [DF, 'prepend'], [DF, 'replaceChildren'], [DF, 'moveBefore'],
        [RG, 'insertNode'], [RG, 'surroundContents'],
        // the review of b30/security-fix (R1): these put a node in a select or a table (options[i]= and select[i]= cannot
        // be wrapped; with no frame element to put, they have none to put)
        [window.HTMLSelectElement && HTMLSelectElement.prototype, 'add'],
        [window.HTMLOptionsCollection && HTMLOptionsCollection.prototype, 'add']];
      for (var ci = 0; ci < calls.length; ci++) after(calls[ci][0], calls[ci][1]);
      // execCommand: the page uses only 'copy' (the third review, F2). Every other command is refused (it answers false,
      // and does nothing): insertHTML parsed into an editable, in a shadow root too, and paste reads the clipboard.
      // PagePasteGuard, after this script, puts its own in front of this one (it must be able to) and refuses the same.
      function copyOnly(proto) {
        var d = proto && getDesc(proto, 'execCommand');
        if (!d || typeof d.value !== 'function') return;
        var orig = d.value;
        var only = function execCommand(command) {
          // made a string once, and that string is what runs: a name that reads 'copy' here and 'insertHTML' later cannot
          var c = StringC(command), args = [c];
          if (apply(lower, c, NONE) !== 'copy') return false;
          for (var i = 1; i < arguments.length; i++) put(args, arguments[i]);
          try { return apply(orig, this, args); } finally { cull(); }
        };
        try { defineProperty(proto, 'execCommand', { __proto__: null, value: only, writable: false, configurable: true, enumerable: !!d.enumerable }); }
        catch (e) {}
      }
      copyOnly(D);
      if (HD) copyOnly(HD);
      var TB = window.HTMLTableElement && HTMLTableElement.prototype;
      var sets = [[E, 'innerHTML', 'inner'], [E, 'outerHTML', 'outer'], [HE, 'innerHTML', 'inner'], [HE, 'outerHTML', 'outer'],
        [SR, 'innerHTML', 'inner'], [D, 'body', null], [HD, 'body', null], [TB, 'tHead', null], [TB, 'tFoot', null], [TB, 'caption', null]];
      for (var si = 0; si < sets.length; si++) afterSet(sets[si][0], sets[si][1], sets[si][2]);
      var insertHTML = E.insertAdjacentHTML;
      lock(E, 'insertAdjacentHTML', function insertAdjacentHTML(position, markup) {
        if (arguments.length < 2) return apply(insertHTML, this, arguments);
        var where = text(position, false), html = text(markup, false), into = null;
        var w = apply(lower, where, NONE);
        if (w === 'beforebegin' || w === 'afterend') { try { into = apply(parentGet, this, NONE); } catch (e) {} }
        var self = this;
        var inside = w === 'afterbegin' || w === 'beforeend', outside = w === 'beforebegin' || w === 'afterend';
        // a position WebKit refuses, a node with no parent to put it beside, or a node not in the page: as before, the
        // parse where it is (WebKit throws before parsing for the first two; nothing there gets a window for the third)
        var t = 0;
        try { t = apply(typeGet, self, NONE); } catch (e) { t = 0; }
        if (t !== 1 || !(inside || outside) || (outside && (into === null || apply(typeGet, into, NONE) === 9))
            || !connected(inside ? self : into)) {
          try { return apply(insertHTML, self, [where, html]); } finally { scrub(self); if (into) scrub(into); cull(); }
        }
        // in the page: parsed away from it, then moved in (F1); the context, as WebKit's: the node itself or its parent,
        // and the body for a parent that is not an element or for an html element
        var ctx = inside ? self : into;
        if (apply(typeGet, ctx, NONE) !== 1 || (apply(localGet, ctx, NONE) === 'html' && apply(nsGet, ctx, NONE) === htmlNS)) ctx = null;
        try {
          var frag = away(ctx, apply(ownerDocGet, self, NONE), html, innerSet);
          if (w === 'beforebegin') apply(rawInsertBefore, into, [frag, self]);
          else if (w === 'afterend') apply(rawInsertBefore, into, [frag, apply(nextGet, self, NONE)]);
          else if (w === 'afterbegin') apply(rawInsertBefore, self, [frag, apply(firstGet, self, NONE)]);
          else apply(rawAppend, self, [frag]);
        } finally { cull(); }
      });
      // every parser's answer, and every copy of nodes, has no frame element in it (the second review's design change: no
      // frame element exists, wherever a page would put it)
      var XP = window.XMLHttpRequest && XMLHttpRequest.prototype;
      var XS = window.XSLTProcessor && XSLTProcessor.prototype;
      var DI = window.DOMImplementation && DOMImplementation.prototype;
      var DP = window.DOMParser && DOMParser.prototype;
      var answers = [[DP, 'parseFromString', null], [RG, 'createContextualFragment', null],
        [DI, 'createDocument', null], [DI, 'createHTMLDocument', null],
        [D, 'importNode', 'first'], [D, 'adoptNode', 'first'], [N, 'cloneNode', 'this'],
        // copies a range makes (the third review, L2)
        [RG, 'cloneContents', null], [RG, 'extractContents', null]];
      for (var ai = 0; ai < answers.length; ai++) parsed(answers[ai][0], answers[ai][1], answers[ai][2]);
      // no XSLT (the fourth review, G2; the page uses none): transformToDocument is a whole-document parse that makes
      // declarative shadow roots, closed ones too, which nothing here could look into. The constructor and every method
      // refuse, so a processor had some other way does nothing either
      if (XS) {
        var noXSLT = function () { throw new ErrorC('Foxy runs no XSLT'); };
        var xsNames = ['importStylesheet', 'transformToFragment', 'transformToDocument'];
        for (var xi = 0; xi < xsNames.length; xi++) if (getDesc(XS, xsNames[xi])) lock(XS, xsNames[xi], noXSLT);
        var noProcessor = function XSLTProcessor() { throw new ErrorC('Foxy runs no XSLT'); };
        noProcessor.prototype = XS;
        lock(XS, 'constructor', noProcessor);
        lock(window, 'XSLTProcessor', noProcessor);
      }
      parsedGet(TP, 'content');
      parsedGet(XP, 'responseXML');
      parsedGet(XP, 'response');
      // no custom elements (the page defines none): their callbacks run inside the calls above, before cull
      if (window.CustomElementRegistry) {
        lock(CustomElementRegistry.prototype, 'define', function define() { throw new ErrorC('Foxy defines no custom elements'); });
      }
      // no mutation events: DOMNodeInserted runs the page's code in the moment a frame's first window exists and this
      // script has not yet run in it, so the page could take that window's untouched built-ins (the fix's red team)
      var MUTATION = { __proto__: null, DOMNodeInserted: 1, DOMNodeInsertedIntoDocument: 1, DOMNodeRemoved: 1,
        DOMNodeRemovedFromDocument: 1, DOMSubtreeModified: 1, DOMAttrModified: 1, DOMCharacterDataModified: 1 };
      lock(EventTarget.prototype, 'addEventListener', function addEventListener(type, listener, options) {
        var t = StringC(type);
        if (MUTATION[t] === 1) return;
        return apply(addListener, this, arguments.length < 2 ? [t] : [t, listener, options]);
      });
      var gone = function () { throw new ErrorC('Foxy parses no HTML with shadow roots'); };
      var parsers = [[E, 'setHTMLUnsafe'], [E, 'setHTML'], [Document, 'parseHTMLUnsafe'], [Document, 'parseHTML']];
      if (window.ShadowRoot) { apply(push, parsers, [[ShadowRoot.prototype, 'setHTMLUnsafe']]); apply(push, parsers, [[ShadowRoot.prototype, 'setHTML']]); }
      for (var q = 0; q < parsers.length; q++) if (parsers[q][0][parsers[q][1]]) lock(parsers[q][0], parsers[q][1], gone);
      var kinds = ['HTMLIFrameElement', 'HTMLFrameElement', 'HTMLObjectElement', 'HTMLEmbedElement'];
      var nothing = function () { return null; };
      for (var k = 0; k < kinds.length; k++) {
        var c = window[kinds[k]], proto = c && c.prototype;
        if (!proto) continue;
        var names = ['contentWindow', 'contentDocument'];
        for (var j = 0; j < names.length; j++) {
          var d = getDesc(proto, names[j]);
          if (d && d.configurable) {
            try { defineProperty(proto, names[j], { __proto__: null, get: nothing, configurable: false, enumerable: !!d.enumerable }); }
            catch (e) {}
          }
        }
        if (proto.getSVGDocument) lock(proto, 'getSVGDocument', nothing);
      }
      watch(document);
      sweep(document, qsaD);
      try {
        apply(addListener, document, ['DOMContentLoaded', deep, { __proto__: null, capture: true }]);
        apply(addListener, window, ['load', deep, { __proto__: null, capture: true }]);
        // a person's paste or drop into an editable field is the one parse no call of the page's makes. What the third
        // review saw (iOS 18.3 simulator): rich text from another origin is sanitized by WebKit, no frame made; text/html
        // the page itself wrote in a copy event keeps its frames in plain WebKit, and they load inside the paste; with
        // this script none was left and no load was seen, but it was not shown that this listener is the reason. Drop,
        // and a later WebKit, are not tested. So this cull is a belt only; the closing answer is native (no system Paste
        // in the web view, a decision waiting on the keeper)
        apply(addListener, window, ['input', cull, { __proto__: null, capture: true }]);
      } catch (e) {}
    }());
    """

    /// Takes a frame out of the page from inside it, for a frame whose navigation was just refused (decidePolicyFor; the
    /// review of b30/security, M1, and the fix's red team). A frame that loads something (srcdoc, src=, an object's data)
    /// stays on a first window that no document-start script reaches, so noFrames' copy never runs in it; and the page can
    /// read that window the moment the frame is added and use its untouched attachShadow to make a closed shadow root no
    /// watcher sees. Every such frame asks to navigate, so here it is taken out, wherever it is: by its own frameElement,
    /// run in the app's own script world (`.defaultClient`), where nothing the page changed on that window is seen.
    static func takeOutFrame(_ webView: WKWebView, _ frame: WKFrameInfo?) {
        guard let frame, !frame.isMainFrame else { return }
        webView.evaluateJavaScript(takeOutScript, in: frame, in: .defaultClient) { _ in }
    }

    static let takeOutScript =
        "(function () { try { var f = window.frameElement; if (f && f.parentNode) f.parentNode.removeChild(f); } catch (e) {} return 0; }())"

    /// Removes the page's WebRTC constructors and navigator.mediaDevices from this frame, locked so a later script
    /// cannot put them back, and from every child frame read through contentWindow or contentDocument.
    ///
    /// Every built-in the guard calls is taken here, before any page script runs, and called through Reflect.apply, so
    /// a page that replaces Array.prototype.forEach, WeakSet.prototype.has, Object.defineProperty or
    /// Function.prototype.call cannot turn it off. Descriptors have no prototype, so a page's Object.prototype.get or
    /// .value cannot spoil them. iOS runs document-start scripts in a plain about:blank frame itself, so unlike
    /// Android's this needs no load listener.
    static let noWebRTC = """
    (function () {
      var apply = Reflect.apply, defineProperty = Object.defineProperty, getDesc = Object.getOwnPropertyDescriptor;
      var has = WeakSet.prototype.has, add = WeakSet.prototype.add;
      var names = ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCIceCandidate',
        'RTCSessionDescription', 'RTCRtpSender', 'RTCRtpReceiver', 'RTCRtpTransceiver',
        'RTCIceTransport', 'RTCDtlsTransport', 'RTCSctpTransport', 'RTCCertificate',
        'RTCPeerConnectionIceEvent', 'RTCDataChannelEvent', 'RTCTrackEvent', 'MediaDevices'];
      var media = ['mediaDevices', 'getUserMedia', 'webkitGetUserMedia'];
      var frames = ['HTMLIFrameElement', 'HTMLFrameElement', 'HTMLObjectElement'];
      var gone = { __proto__: null, value: undefined, writable: false, configurable: false };
      var guarded = new WeakSet();
      function strip(w) {
        if (!w) return;
        try {
          // by document, not window: a frame that navigates keeps its window object and gets a new document
          var doc = w.document;
          if (!doc || apply(has, guarded, [doc])) return;
          apply(add, guarded, [doc]);
          var i;
          for (i = 0; i < names.length; i++) { try { defineProperty(w, names[i], gone); } catch (e) {} }
          var nav = w.navigator, np = w.Navigator && w.Navigator.prototype;
          for (i = 0; i < media.length; i++) {
            if (np) { try { defineProperty(np, media[i], gone); } catch (e) {} }
            if (nav) { try { defineProperty(nav, media[i], gone); } catch (e) {} }
          }
          for (i = 0; i < frames.length; i++) {
            var c = w[frames[i]], proto = c && c.prototype;
            if (!proto) continue;
            var win = getDesc(proto, 'contentWindow');
            if (win && win.get && win.configurable) {
              (function (get, en) {
                defineProperty(proto, 'contentWindow', { __proto__: null, configurable: false, enumerable: en,
                  get: function () { var x = apply(get, this, []); strip(x); return x; } });
              }(win.get, win.enumerable));
            }
            var d = getDesc(proto, 'contentDocument');
            if (d && d.get && d.configurable) {
              (function (get, en) {
                defineProperty(proto, 'contentDocument', { __proto__: null, configurable: false, enumerable: en,
                  get: function () { var x = apply(get, this, []); if (x) strip(x.defaultView); return x; } });
              }(d.get, d.enumerable));
            }
          }
        } catch (e) {}
      }
      strip(window);
    }());
    """

    #if DEBUG

    // MARK: - Driving Foxy from outside (Debug only)

    /// The host that is on screen, so a `foxy://` link can reach the page it shows.
    private static weak var live: WebHostController?

    /// The hash a link asked for, waiting for a page that can be told about it.
    /// A link that launches Foxy arrives long before the page has loaded.
    private static var pendingDeepLink: String?

    /// `foxy://receive?amt=50&unit=sat&rail=cashu` → the page's own
    /// `#foxy=receive&amt=50&unit=sat&rail=cashu` (`applyDeepLink`, 05-device-shell.js).
    ///
    /// Putting a simulator on a screen with an amount on it took a dozen taps and was the
    /// single biggest drag on testing; it is now one command:
    ///
    ///     xcrun simctl openurl booted "foxy://receive?amt=50&unit=sat&rail=cashu"
    ///
    /// DEBUG ONLY, and deliberately so: a URL that drives a wallet to a send screen with
    /// an amount filled in is an attack surface, and any app on the phone can open a
    /// registered scheme. The scheme is registered from a Debug-only Info.plist
    /// (project.yml), this code is compiled out of Release, and the page reads the
    /// parameters only where `window.FOXY_DEBUG` is set — which is injected inside
    /// `#if DEBUG` too. A Release Foxy has no scheme to be reached through, would run
    /// none of this, and would ignore the parameters if a hash reached it anyway.
    ///
    /// Nothing from the URL is interpolated into the page. The target is matched against
    /// the list below and each parameter against what it is allowed to be; the hash is
    /// rebuilt from what matched, so what goes to JavaScript is drawn from a fixed set
    /// (plus digits). Anything else is dropped without a word to the page.
    static func receiveDeepLink(_ url: URL) {
        guard url.scheme?.lowercased() == "foxy" else { return }
        // foxy://receive, foxy:///receive and foxy:receive all name the same screen
        let named = url.host ?? url.path.split(separator: "/").first.map(String.init) ?? ""
        let target = named.lowercased()
        guard ["home", "receive", "send", "token", "nfc", "split", "card"].contains(target) else {
            print("[deeplink] no such screen:", url.absoluteString.prefix(80))
            return
        }
        /* foxy://card is the card's address said by hand, for a simulator, which cannot be handed the real one: it
         * tells the page a card was tapped, the way the phone does when a card's banner is tapped (CardTapDelivery),
         * and the page decides what to do about it; on a first run it is kept as an arrival, as the real address is. It
         * takes no parameters, and not through the hash. */
        if target == "card" {
            print("[deeplink] a card tap")
            CardTapDelivery.shared.received(URL(string: CardAddress.scheme + "://" + CardAddress.host + CardAddress.path))
            return
        }
        var parts = ["foxy=" + target]
        for item in URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? [] {
            let value = (item.value ?? "").lowercased()
            switch item.name.lowercased() {
            case "amt":
                // digits, at most two decimal places. The page checks it again against
                // the unit the screen is in, and drops it if it does not fit.
                if value.range(of: "^[0-9]{1,9}([.][0-9]{1,2})?$", options: .regularExpression) != nil {
                    parts.append("amt=" + value)
                }
            case "unit":
                if ["sat", "sats", "usd"].contains(value) { parts.append("unit=" + value) }
            case "rail":
                if ["lightning", "cashu", "onchain", "on-chain"].contains(value) {
                    parts.append("rail=" + value)
                }
            default:
                print("[deeplink] ignored parameter:", item.name)
            }
        }
        pendingDeepLink = parts.joined(separator: "&")
        live?.flushDeepLink()
    }

    /// Hands the waiting link to the page, once there is a loaded page to hand it to.
    /// Called when the controller appears and again when the page finishes loading, so
    /// a link that launched Foxy lands as soon as there is something to land on.
    func flushDeepLink() {
        guard let hash = Self.pendingDeepLink, let webView, WebStore.isIndex(webView.url) else { return }
        Self.pendingDeepLink = nil
        print("[deeplink] #" + hash)
        /* applyDeepLink clears the hash once it has acted, so the same link twice in a
         * row is still a change and still fires hashchange. The page also re-reads the
         * hash for the first second and a half after it mounts, which covers a link that
         * arrives while it is still booting. */
        webView.evaluateJavaScript("location.hash = '\(hash)'")
    }

    /// With -FoxyNetBlockTest YES: try the network from the page and log what
    /// happened. Run once with the block and once with -FoxyNetBlockOff YES, and
    /// once with -FoxyWebProxyOff YES. -FoxyNetBlockHost names where the link,
    /// image, beacon and worker attempts go (default example.com), so a listener
    /// there can see whether any connection arrived: those loads may not report
    /// failure to the page.
    static func runNetBlockTest(_ webView: WKWebView) {
        let js = """
        const r = [];
        // WebRTC: only whether it exists, in this frame and a fresh blank one —
        // never a real peer connection, which would contact a STUN server
        r.push(typeof RTCPeerConnection === 'undefined' ? 'webrtc removed' : 'webrtc AVAILABLE');
        // a frame by createElement is refused (noFrames, the keeper 2026-12-02); by markup the parser makes one, read at once
        // as frames[n], in its first window, which no document-start script reaches: WebKit's own switch (switchOffWebRTC)
        // is what holds there. And the frame is gone a moment later.
        try { document.createElement('iframe'); r.push('frame MADE by createElement'); }
        catch (e) { r.push('createElement refuses a frame'); }
        try {
          const holder = document.createElement('div');
          document.body.appendChild(holder);
          holder.insertAdjacentHTML('beforeend', '<iframe></iframe>');
          const bw = frames[frames.length - 1];
          r.push(!bw ? 'blank frame has no window' :
            (typeof bw.RTCPeerConnection === 'undefined' ? 'webrtc removed in a blank frame' : 'webrtc AVAILABLE in a blank frame'));
          holder.insertAdjacentHTML('beforeend', '<iframe srcdoc="<p>x</p>"></iframe>');
          const w = frames[frames.length - 1];
          r.push(!w ? 'srcdoc frame has no window' :
            (typeof w.RTCPeerConnection === 'undefined' ? 'webrtc removed in a srcdoc frame' : 'webrtc AVAILABLE in a srcdoc frame'));
          r.push(typeof navigator.mediaDevices === 'undefined' ? 'camera removed' : 'camera AVAILABLE');
          await new Promise(function (ok) { setTimeout(ok, 300); });
          r.push(frames.length === 0 ? 'frames gone' : frames.length + ' frames LEFT');
          holder.remove();
        } catch (e) { r.push('frames by markup refused (' + e.message + ')'); }
        try { await fetch('https://example.com/?foxy-netblock', { mode: 'no-cors', cache: 'no-store' }); r.push('fetch SENT'); }
        catch (e) { r.push('fetch blocked (' + e.message + ')'); }
        await new Promise(function (ok) {
          let ws;
          try { ws = new WebSocket('wss://echo.websocket.org/'); }
          catch (e) { r.push('websocket blocked at construction (' + e.message + ')'); ok(); return; }
          const t = setTimeout(function () { r.push('websocket no answer in 8s'); ok(); }, 8000);
          ws.onopen = function () { clearTimeout(t); r.push('websocket OPENED'); ws.close(); ok(); };
          ws.onerror = function () { clearTimeout(t); r.push('websocket blocked'); ok(); };
        });
        // Connections the page may not hear about: preconnect, DNS prefetch,
        // prefetch, an image, a beacon and a worker's fetch. What reached the
        // network is seen at the listener, not here.
        for (const [tag, attrs] of [
          ['link', { rel: 'preconnect', href: 'https://' + host + '/foxy-preconnect' }],
          ['link', { rel: 'dns-prefetch', href: 'https://' + host + '/' }],
          ['link', { rel: 'prefetch', href: 'https://' + host + '/foxy-prefetch' }],
          ['img', { src: 'https://' + host + '/foxy-img.png' }],
        ]) {
          try { const e = document.createElement(tag); Object.assign(e, attrs); document.head.appendChild(e); r.push(tag + ' ' + (attrs.rel || 'src') + ' added'); }
          catch (e) { r.push(tag + ' refused (' + e.message + ')'); }
        }
        try { r.push('beacon ' + (navigator.sendBeacon('https://' + host + '/foxy-beacon', 'x') ? 'queued' : 'refused')); }
        catch (e) { r.push('beacon threw (' + e.message + ')'); }
        await new Promise(function (ok) {
          try {
            const src = "fetch('https://" + host + "/foxy-worker', { mode: 'no-cors' }).then(function () { postMessage('SENT'); }, function (e) { postMessage('blocked (' + e.message + ')'); })";
            const wk = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
            const t = setTimeout(function () { r.push('worker no answer in 6s'); ok(); }, 6000);
            wk.onmessage = function (m) { clearTimeout(t); r.push('worker fetch ' + m.data); ok(); };
            wk.onerror = function (e) { clearTimeout(t); r.push('worker refused (' + (e.message || 'error') + ')'); ok(); };
          } catch (e) { r.push('worker refused at construction (' + e.message + ')'); ok(); }
        });
        await new Promise(function (ok) { setTimeout(ok, 3000); });
        return r.join(' | ');
        """
        let host = UserDefaults.standard.string(forKey: "FoxyNetBlockHost") ?? "example.com"
        webView.callAsyncJavaScript(js, arguments: ["host": host], in: nil, in: .page) { result in
            switch result {
            case .success(let value): DebugLog.both("[netblock]", String(describing: value))
            case .failure(let error): DebugLog.both("[netblock]", "test threw: \(error)")
            }
        }
    }

    /// With -FoxySeedSelfTest YES: the wallet's own steps on the fake-money test
    /// mint, every output built from secrets the phone derives (counterReserve,
    /// restoreSecrets), over the app's own Tor. Connects to
    /// nofee.testnut.cashu.space without making it the saved mint, claims a
    /// 100-sat invoice the test mint pays itself, sends a 21-sat token and takes
    /// it back, then scans this wallet's own seed there with no words, since the
    /// page has none, and logs the phone's counters for the keysets that scan
    /// walked. Logs one [nativesecretstest] line.
    static func runSeedSelfTest(_ webView: WKWebView) {
        let js = """
        const out = [];
        const W = window.FoxyWallet;
        const MINT = 'https://nofee.testnut.cashu.space';
        const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
        // the launch connect first, so this does not race it
        for (let i = 0; i < 240 && !(W && W.mintHost && W.mintHost()); i++) await wait(1000);
        try {
          await W.connect(MINT, null, null, { remember: false });
          out.push('connected ' + W.mintHost());
          const inv = await W.invoice(100, 'seed self-test');
          const sats = await new Promise((ok, no) => {
            const t = setTimeout(() => no(new Error('not paid within 180s')), 180000);
            W.watch(inv.hash, (r) => { clearTimeout(t); ok(r.sats); }, { pollMs: 3000 });
          });
          out.push('claimed ' + sats);
          const tok = await W.sendToken(21);
          out.push('token ' + tok.sats);
          const back = await W.receiveToken(tok.token);
          out.push('took back ' + back.sats);
          // this wallet's own seed, with no words: the phone serves its secrets
          const rows = await W.scanSeed(null, [MINT]);
          const row = rows[0] || {};
          out.push('own seed scan ' + row.state + ' ' + row.sats + ' sat');
          // The phone's counters, where the page exposes them; keyset ids and
          // counters are not secret. The scan's keysets pick out the test mint's,
          // and without them every counter is logged.
          const snap = W.counterSnapshot ? await W.counterSnapshot() : null;
          if (snap) {
            const all = snap.counters && typeof snap.counters === 'object' ? snap.counters : snap;
            const ids = row.counters && typeof row.counters === 'object' ? Object.keys(row.counters) : Object.keys(all);
            out.push('counters ' + (ids.map((k) => k + ' ' + all[String(k).toLowerCase()]).join(', ') || 'none'));
          } else {
            out.push('counters skipped (the page has no counterSnapshot)');
          }
          out.push('balance here ' + (await W.balanceSats()) + ' sat');
          if (W._secretsHeld) out.push('secrets still held ' + W._secretsHeld());
          out.push('PASS');
        } catch (e) {
          out.push('FAIL ' + (e && e.message ? e.message : String(e)));
        }
        return out.join(' | ');
        """
        webView.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { result in
            switch result {
            case .success(let value): DebugLog.both("[nativesecretstest]", String(describing: value))
            case .failure(let error): DebugLog.both("[nativesecretstest]", "threw: \(error)")
            }
        }
    }

    /// With -FoxySeedScreenTest show, verify, enter, counters or wipe: the seed
    /// actions asked for from the page, through the bridge as the page asks, and
    /// each answer logged in one [seedscreentest] line. Secrets are logged only
    /// as counts. Checks first that the page's old word actions (seedRead,
    /// seedWrite, seedDelete) are unknown, and makes a seed if there is none.
    /// `counters` also sends seedMigrate words that are not a BIP-39 phrase, then
    /// a phrase that is: "bad request", then same or different, and the saved
    /// seed is never changed by it.
    static func runSeedScreenTest(_ webView: WKWebView, _ which: String) {
        let js = """
        const out = [];
        const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
        for (let i = 0; i < 60 && !(window.FoxyWallet && window.FoxyWallet._scanResult); i++) await wait(500);
        const W = window.FoxyWallet;
        if (!W) return 'FAIL no page';
        const ask = (action, extra) => new Promise((ok) => {
          const id = 'seedscreentest-' + Math.random().toString(36).slice(2);
          const prior = W._scanResult;
          W._scanResult = function (rid, text, error) {
            if (rid !== id) return prior.apply(this, arguments);
            W._scanResult = prior;
            let parsed = null;
            try { parsed = JSON.parse(text); } catch (e) {}
            let shown = error ? 'error "' + error + '"' : text;
            if (parsed && parsed.secrets) {
              shown = parsed.keysetId + ' start ' + parsed.start + ', ' + parsed.secrets.length + ' secrets, '
                + parsed.blindingFactors.length + ' blinding factors';
            }
            out.push(action + ': ' + shown);
            ok(error ? null : parsed);
          };
          window.webkit.messageHandlers.foxy.postMessage(Object.assign({ action: action, id: id }, extra || {}));
        });
        const K = '009a1f293253e41e';
        await ask('seedRead');
        await ask('seedWrite', { words: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about' });
        await ask('seedDelete');
        const status = await ask('seedStatus');
        if (status && status.exists === false) await ask('seedCreate');
        if (which === 'show') await ask('seedShow', { verify: false });
        if (which === 'verify') await ask('seedShow', { verify: true });
        if (which === 'enter') {
          const typed = await ask('seedEnter');
          if (typed && typed.candidate) {
            await ask('restoreSecrets', { keysetId: K, start: 0, count: 5, candidate: typed.candidate });
            await ask('restoreSecrets', { keysetId: K, start: 900, count: 5, candidate: typed.candidate });
            await ask('seedAdopt', { candidate: typed.candidate });
            await ask('seedCandidateForget', { candidate: typed.candidate });
          }
        }
        if (which === 'counters') {
          await ask('counterSnapshot');
          await ask('countersImport', { counters: { [K]: 7 } });
          await ask('counterReserve', { keysetId: K, count: 3 });
          await ask('counterReserve', { keysetId: K, count: 0 });
          await ask('counterReserveAt', { keysetId: K, start: 5, count: 1 });
          await ask('counterReserveAt', { keysetId: K, start: 20, count: 2 });
          await ask('counterAdvance', { keysetId: K, next: 2 });
          await ask('restoreSecrets', { keysetId: K, start: 300, count: 22 });
          await ask('restoreSecrets', { keysetId: K, start: 300, count: 23 });
          await ask('seedMigrate', { words: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon' });
          await ask('seedMigrate', { words: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about' });
        }
        if (which === 'wipe') await ask('seedWipe');
        await ask('counterSnapshot');
        return out.join(' | ');
        """
        webView.callAsyncJavaScript(js, arguments: ["which": which], in: nil, in: .page) { result in
            switch result {
            case .success(let value): DebugLog.both("[seedscreentest]", String(describing: value))
            case .failure(let error): DebugLog.both("[seedscreentest]", "threw: \(error)")
            }
        }
    }
    #endif

    /// Copy the web files out of the app bundle and into Caches, then load from
    /// there.
    ///
    /// WKWebView cannot be granted read access to the bundle directory — iOS
    /// refuses the sandbox extension, which shows up in the log as
    /// "Could not create a sandbox extension for …" and leaves sibling files
    /// like foxy-wallet.js failing to load, intermittently and confusingly.
    /// A directory the app owns has no such restriction.
    /// Library/Caches/web: where the page is staged, and the only place the
    /// navigation check lets the web view load from.
    /// The folder the page is served from: the app's own Web folder, read-only and sealed by the app's signature
    /// (PERF-APP-01). It used to be copied whole (15 MB) into Library/Caches/web on the main thread at every launch,
    /// a leftover of the file URLs before WebSchemeHandler; the handler serves the bundle's files where they are,
    /// and the page hash is taken of this folder, the one served.
    ///
    /// A Debug build with a local card picture is the one exception: that page is staged with the picture over
    /// Foxy's (stageLocalCardPicture), and served and hashed from there.
    static let webDirectory: URL? = {
        let fm = FileManager.default
        guard let bundled = Bundle.main.url(forResource: "Web", withExtension: nil),
              fm.fileExists(atPath: bundled.appendingPathComponent("index.html").path) else {
            print("[foxy] no Web folder with an index.html in the bundle")
            return nil
        }
        let staged = fm.urls(for: .cachesDirectory, in: .userDomainMask).first?
            .appendingPathComponent("web", isDirectory: true)
        #if DEBUG
        if let staged, let dir = stageLocalCardPicture(bundled: bundled, into: staged) { return dir }
        #endif
        // what an earlier version staged is not read again: gone, off the main thread
        if let staged, fm.fileExists(atPath: staged.path) {
            DispatchQueue.global(qos: .utility).async { try? FileManager.default.removeItem(at: staged) }
        }
        return bundled
    }()

    #if DEBUG
    /// A local build's own card picture, in place of Foxy's.
    ///
    /// The card screen and the tap sheets draw a card of Foxy's design from
    /// `img/card-fx1-portrait.jpg`, which is in the repository. A picture that
    /// is not the project's to publish can be tried on a phone without it ever
    /// being tracked: `Local/card-picture.jpg` (54 by 85.6, upright), in a
    /// project made with `Local/` among its sources (local-project.sh with
    /// LOCAL_PROJECT_SED set in local.env, the same switch as the rest of
    /// `Local/`), is copied into the app as `card-picture.jpg`, and this puts
    /// it over Foxy's in the staged page before its hash is taken. Debug only:
    /// a Release build has none of this code, and a Release build of a project
    /// with `Local/` in it is refused by that project's own build step. The
    /// page hash then covers the picture shown, so it differs from the
    /// tree's, as it should for a page that is not the reviewed one.
    private static func stageLocalCardPicture(bundled: URL, into dir: URL) -> URL? {
        guard let root = Bundle.main.resourceURL else { return nil }
        let picture = root.appendingPathComponent("card-picture.jpg")
        let fm = FileManager.default
        guard fm.fileExists(atPath: picture.path) else { return nil }
        do {
            // start clean so a rebuild never serves a stale mix of old and new
            try? fm.removeItem(at: dir)
            try fm.copyItem(at: bundled, to: dir)
            let target = dir.appendingPathComponent("img").appendingPathComponent("card-fx1-portrait.jpg")
            if fm.fileExists(atPath: target.path) { try fm.removeItem(at: target) }
            try fm.copyItem(at: picture, to: target)
            print("[foxy] LOCAL BUILD: the card picture is Local/card-picture.jpg")
            return dir
        } catch {
            print("[foxy] the local card picture could not be staged:", error)
            return nil
        }
    }
    #endif

    /// The one number that ties this phone to the reviewed sources.
    ///
    /// `tools/verify-shipped.sh` proves the three generated files regenerate
    /// byte for byte from their sources at a commit, and `tools/verify-vendor.py`
    /// pins every vendored byte — but neither says anything about the app a
    /// person installed. Between the commit and the phone sit a build machine,
    /// a signing step and a delivery, and a page swapped anywhere along that
    /// road looks exactly like the reviewed one from inside the app. This
    /// hashes the folder the page is served from (webDirectory), so the person can read the number off
    /// the menu drawer and compare it with `python3 tools/page-hash.py` at the
    /// commit they reviewed.
    ///
    /// THE RULE, WHICH tools/page-hash.py FOLLOWS TOO
    ///
    /// Every regular file under the served folder, at any depth, named by its
    /// path from that folder with a slash between the parts (`index.html`,
    /// `img/card-fx1.png`). One line per file, `"<sha256 of its bytes>␠␠<path>\n"`,
    /// sorted by path as bytes; a file whose name begins with a dot is left
    /// out, and so is everything inside a folder whose name does. The manifest
    /// hash is the SHA-256 of those lines joined. `tools/page-hash.py` is where
    /// that rule is written down in prose — the two implementations have to
    /// agree on exactly which files count and in which order or the numbers
    /// mean nothing.
    ///
    /// It goes into the folders because the handler serves them, and the web
    /// view loads what is in them: a rule that stopped at the top would leave
    /// those files under no number. It once did stop there, and read every name
    /// as a file, so the first folder in Web/ left the phone with no number at
    /// all.
    ///
    /// The name is hashed alongside the content, so a file added, removed or
    /// renamed changes the number even when no file's content changed — a
    /// digest over the contents alone would not notice an extra script dropped
    /// into the folder. The line format is the one `shasum -a 256` prints, so a
    /// third party can recompute the whole thing with shasum and nothing else.
    ///
    /// Returns an empty string if the served folder cannot be read, rather than
    /// a hash of nothing: a number that looks real but covers no files would be
    /// worse than none. The same for anything in it that is neither a regular
    /// file nor a folder — the web view would follow a link, and the number
    /// would not cover where it led.
    static func manifestHash(of dir: URL) -> String {
        let fm = FileManager.default
        // every path under the folder, folders included; links are listed and
        // not followed
        guard let paths = try? fm.subpathsOfDirectory(atPath: dir.path) else { return "" }
        var names: [String] = []
        for path in paths where !path.split(separator: "/").contains(where: { $0.hasPrefix(".") }) {
            // attributesOfItem describes a link itself, not what it points at
            guard let kind = (try? fm.attributesOfItem(atPath: dir.appendingPathComponent(path).path))?[.type]
                    as? FileAttributeType else { return "" }
            if kind == .typeDirectory { continue }
            guard kind == .typeRegular else { return "" }
            names.append(path)
        }
        var lines = ""
        for name in names.sorted(by: { $0.utf8.lexicographicallyPrecedes($1.utf8) }) {
            guard let bytes = try? Data(contentsOf: dir.appendingPathComponent(name)) else { return "" }
            let digest = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
            lines += "\(digest)  \(name)\n"
        }
        guard !lines.isEmpty else { return "" }
        return SHA256.hash(data: Data(lines.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    /// The hash of the page this run serves. Empty until load has taken it (off the main thread).
    private(set) static var pageHash = ""

    /// A digest in groups of sixteen, for the log. tools/page-hash.py prints
    /// the same shape under the plain digest.
    static func grouped(_ hex: String) -> String {
        stride(from: 0, to: hex.count, by: 16).map { i -> String in
            let a = hex.index(hex.startIndex, offsetBy: i)
            let b = hex.index(a, offsetBy: min(16, hex.count - i))
            return String(hex[a..<b])
        }.joined(separator: " ")
    }

    /// What the app switcher shows is not the wallet.
    ///
    /// iOS photographs the screen as an app leaves the foreground and keeps
    /// that picture — in the switcher, and on disk. Without a cover it could be
    /// a balance, an invoice, a token, or the twelve words. The splash goes
    /// over everything first. It also appears for a moment during Face ID or
    /// when Control Center is pulled down, which is the price of never being
    /// late for the snapshot.
    ///
    /// Over the window, not this controller's view: the scanner, the share
    /// sheet and the Tor alert are presented above this view, and were left
    /// out from under a cover laid on it. Put up again on entering the
    /// background, in case anything was presented between the two.
    private var cover: UIImageView?

    /// Focus lost, which is usually the way out. Not when it is iOS's "Allow
    /// Paste" alert, which Foxy's own paste asked for: the splash flashed over
    /// the receive screen for as long as the alert was up. The app
    /// switcher cannot be reached while that alert is showing, and leaving
    /// Foxy still puts the cover up on entering the background.
    /// A tap that was mid-payment when Foxy went away asks the receiver what it
    /// missed, a moment after the app is running again.
    @objc private func cameToFront() {
        // before the page hears it is back: requests may leave again
        parkRun += 1
        // and the seed kept for the putting-away before it is not there for this visit
        SeedVault.endLeaving()
        SomethingNew.putAwayWorking = false
        Route.openDoor()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
            self?.bridge.tapWoke()
        }
    }

    @objc private func resigningActive() {
        // never skipped over the seed's own screens, whatever a paste's window says (STR-L3)
        if FoxyBridge.pastePromptExpected, !Self.seedScreenUp(from: self) {
            print("[foxy] no app-switcher cover: the paste prompt has focus")
            return
        }
        /* Nor under the card sheet. iOS draws the "Ready to Scan" sheet over
         * Foxy and takes focus for it, and the cover went up behind it every
         * time, so the screen the person was on was hidden for the tap. */
        if CardReader.sessionOpen {
            print("[foxy] no app-switcher cover: the card sheet has focus")
            return
        }
        coverScreen()
    }

    /// Whether one of the seed's own screens (SeedScreenController: the words shown, or typed in) is up over `root`.
    static func seedScreenUp(from root: UIViewController) -> Bool {
        var at: UIViewController? = root.presentedViewController
        while let c = at {
            if c is SeedScreenController { return true }
            if let nav = c as? UINavigationController, nav.viewControllers.contains(where: { $0 is SeedScreenController }) { return true }
            at = c.presentedViewController
        }
        return false
    }

    @objc private func coverScreen() {
        let host: UIView = view.window ?? view
        if let image = cover {
            host.bringSubviewToFront(image)
            return
        }
        let image = UIImageView(image: UIImage(named: "FoxySplash"))
        image.contentMode = .scaleAspectFill
        image.clipsToBounds = true
        image.backgroundColor = Self.appBackground
        image.frame = host.bounds
        image.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        host.addSubview(image)
        cover = image
        syncCardTapCover()
        print("[foxy] app-switcher cover up")
    }

    private func removeCover() {
        guard let image = cover else { return }
        cover = nil
        syncCardTapCover()
        UIView.animate(withDuration: 0.2, animations: { image.alpha = 0 },
                       completion: { _ in image.removeFromSuperview() })
    }

    @objc private func captureChanged() {
        bridge.pushCapture(FoxyBridge.screenCaptured(self))
    }

    @objc private func screenshotTaken() {
        bridge.pushScreenshot()
    }

    @objc private func keyboardMoving(_ note: Notification) {
        guard let webView, let screen = webView.window?.screen else { return }
        var covered = 0
        if note.name != UIResponder.keyboardWillHideNotification,
           let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue {
            // iOS gives the frame in the screen's space
            covered = Self.keyboardCover(keyboard: webView.convert(end, from: screen.coordinateSpace), page: webView.bounds)
        }
        bridge.evaluate("window.__foxyKeyboard && window.__foxyKeyboard(\(covered))")
    }

    /// How many points of the page's foot a keyboard covers, both in the web view's own space: none for a keyboard
    /// off the screen, beside the page or floating clear of its foot (an iPad's), and never more than the page.
    static func keyboardCover(keyboard: CGRect, page: CGRect) -> Int {
        guard !keyboard.isNull, !keyboard.isEmpty, keyboard.intersects(page), keyboard.maxY >= page.maxY - 1 else { return 0 }
        let top = max(keyboard.minY, page.minY)
        return Int(max(0, page.maxY - top).rounded())
    }

    private var backgroundedAt: Date?
    /// The same moment on a clock that counts sleep and that setting the date cannot move (`TorReturn.secondsAway`).
    private var backgroundedMono: UInt64?
    /// Foxy has been active in this run before: a focus taken and given back
    /// (the card sheet, Face ID) is then no return from anywhere (`TorReturn.leftKnown`).
    private var everActive = false
    private let launchedAt = Date()
    /// Whether iOS launched this run in the background (for the Bluetooth accessory), by its own word as the view loaded
    /// (`applicationState`, viewDidLoad); nil before that, when `launchedAt` is the fallback (`TorReturn.leftKnown`).
    private var launchedInBackground: Bool?
    /// Which putting-away is under way; a return makes the one before it stale.
    private var parkRun = 0

    @objc private func appEnteredBackground() {
        backgroundedAt = Date()
        backgroundedMono = clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)
        // a card's address that comes with the return waits until the page has been told Foxy is back (CardTapDelivery)
        CardTapDelivery.shared.wentToBackground()
        coverScreen()
        /* Typed words and the unlock do not sit in memory while Foxy is away,
         * and the seed stays only for the work of being put away (the top-up
         * below): until that is over, twenty seconds at most (SeedVault.leaving). */
        SeedVault.putAway()
        // nor does a seed screen stay up, to be found over the PIN lock on return
        SeedScreens.closeAll()
        // a tap payment's clock that comes due on the return waits for the ask-again (TapPayer, review of b4/radio M1)
        TapPayer.appWentAway()
        // nor a share or export sheet, the scanner, an alert or the live camera (LOCK-H2)
        bridge.closeForBackground()
        // write any Ecash ID wraps read in the last half-second before Foxy is suspended or killed
        SomethingNew.flushWraps()
        // the store's log folded and this session's door kept for the next report, inside a task that ends when it is done
        if let launch = storeLaunch, launch.link != nil {
            var task = UIBackgroundTaskIdentifier.invalid
            let end = { if task != .invalid { UIApplication.shared.endBackgroundTask(task); task = .invalid } }
            task = UIApplication.shared.beginBackgroundTask(withName: "Foxy's store put away") { end() }
            launch.putAway { end() }
        }
        /* For the connection diary: what follows (Tor kept on the network or
         * taken off it, requests cut) only reads right after this. The return
         * is the page's own line ("[foxy] wake: Ns in the background"). */
        print("[foxy] app: in the background")
        // the reminder after fifteen days away starts counting again from here (Reminder.swift)
        Reminder.refresh()
        /* The connection diary, written here because this is where a force-quit
         * begins: the app switcher only reaches an app already backgrounded, so
         * somebody killing Foxy to escape a stuck screen is who this is for. */
        FieldLog.saveInBackground()
        // the screen sleeps again when Foxy is not the one being looked at
        FoxyBridge.letScreenSleep()

        /* The onion inbox goes with it. Tor is about to leave the network, and
         * the listener behind the address may not survive being suspended — so
         * an address that cannot be served would otherwise stay published,
         * pointing at nothing, while the request naming it sat on screen
         * looking fine. The page opens a fresh one when it comes back. */
        bridge.closeInboxForBackground()
        /* And the mints' quote sockets (instant pay, PERF-APP-06): a socket held while suspended is cut anyway, and its
         * watch polls on at its own pace; the page may open one again once Foxy is back (`watch`'s `pushStart`). */
        MintPushes.shared.endAll()
        // Tor off the network before iOS suspends Foxy (TorService.backgrounded).
        // The background task holds the moment Tor's answer takes.
        parkRun += 1
        let run = parkRun
        var task = UIBackgroundTaskIdentifier.invalid
        // (Build 34 audit H9) SOMETHING NEW's run waits while this still works (SomethingNewRules.start)
        SomethingNew.putAwayWorking = true
        SomethingNew.putAways += 1
        let finish = { [weak self] in
            // the seed kept for this putting-away goes with it, whichever way it ends (iOS calling time included)
            if let self, run == self.parkRun { SeedVault.endLeaving(); SomethingNew.putAwayWorking = false }
            guard task != .invalid else { return }
            UIApplication.shared.endBackgroundTask(task)
            task = .invalid
        }
        task = UIApplication.shared.beginBackgroundTask(withName: "Tor off the network") { finish() }
        /* Not under a payment, not under the top-up that follows one, and not
         * under anything else that is with a mint.
         *
         * A swap, melt or mint that is with the mint right now is waited for,
         * and so is the small-change top-up the page starts when it is put
         * away (`_tidying`, tidyChangeLater): somebody who is paid and pockets
         * the phone would otherwise come back to a wallet with no change to
         * give. Twenty seconds at most — iOS allows about thirty — and half a
         * second after the last of it, for the page to write down what came
         * back.
         *
         * Then whatever else is out, three seconds at most, and from there
         * nothing new leaves (Route's door): a request cut while Tor was still
         * building its circuit costs Tor's trust in an entry relay, and the
         * next invoice pays for it. The rule is Route.leaving.
         *
         * If Foxy is brought back meanwhile, Tor stays where it is and the
         * door opens (appBecameActive). `parkRun` is which putting-away this
         * is: one that was overtaken by a return, and then by another
         * putting-away, must not park Tor under the second one's payment. */
        let began = Date()
        var said = false, saidRest = false
        var restSince: Date?
        func stillAway() -> Bool {
            run == self.parkRun && UIApplication.shared.applicationState == .background
        }
        func park() {
            guard stillAway() else {
                if run == self.parkRun { Route.openDoor() }
                finish()
                return
            }
            bridge.torBackgrounded { finish() }
        }
        /* The work is over, and Tor stays where it is for as long as iOS
         * allows (Route.holding): somebody back within that finds the circuit
         * they left, and no connection screen. Asked twice a second, because
         * what iOS allows is only known by asking it. The door is shut again
         * each time, since it shuts for a few seconds at a time: only the
         * connection is kept, and nothing new leaves while Foxy is away. A
         * return ends it at the next look, through `park`'s own guard. */
        var saidHold = false
        func hold() {
            guard stillAway() else { park(); return }
            /* (Build 34 audit H9) SOMETHING NEW's run has the door open and parks Tor itself as it ends: neither is done
             * under it here; looked at again in half a second */
            if SomethingNew.isRunning { DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { hold() }; return }
            let remaining = UIApplication.shared.backgroundTimeRemaining
            guard Route.holding(waited: Date().timeIntervalSince(began), remaining: remaining) else {
                park()
                return
            }
            if !saidHold {
                saidHold = true
                print("[foxy] tor: kept on the network while Foxy is away, "
                      + (remaining < 3600 ? "\(Int(remaining))s left of what iOS allows" : "iOS names no limit")
                      + "; nothing new leaves")
            }
            Route.shutDoor()
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { hold() }
        }
        func waitForRequests() {
            guard stillAway() else { finish(); return }
            webView.evaluateJavaScript("!!(window.FoxyWallet && window.FoxyWallet._tidying)") { [weak self] answer, _ in
                guard let self, run == self.parkRun else { finish(); return }
                let money = self.bridge.moneyInFlight.count
                let tidying = (answer as? Bool) == true
                let out = Route.out
                // the three seconds are for a stretch with no money moving, and start again after one that had
                if money > 0 || tidying { restSince = nil } else if out > 0, restSince == nil { restSince = Date() }
                let step = Route.leaving(money: money, tidying: tidying, out: out,
                                         waited: Date().timeIntervalSince(began),
                                         onTheRest: restSince.map { Date().timeIntervalSince($0) } ?? 0)
                guard case .leave(let after) = step else {
                    if (money > 0 || tidying) && !said {
                        said = true
                        print("[foxy] tor: staying on the network for \(money) money request(s) and the change top-up, 20s at most")
                    } else if money == 0 && !tidying && !saidRest {
                        saidRest = true
                        print("[foxy] tor: staying on the network for \(out) request(s) still out, 3s at most")
                    }
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { waitForRequests() }
                    return
                }
                if money > 0 || tidying {
                    print("[foxy] tor: still busy with the mint after 20s; leaving the network anyway")
                } else if out > 0 {
                    print("[foxy] tor: \(out) request(s) still out; leaving the network anyway")
                }
                // the work of being put away is over, and the seed kept for it goes now
                SeedVault.endLeaving()
                SomethingNew.putAwayWorking = false
                // nothing new from here; what the page starts now is told it was not sent
                Route.shutDoor()
                DispatchQueue.main.asyncAfter(deadline: .now() + after) { hold() }
            }
        }
        // a moment for the page to hear it has been put away and start its top-up
        webView.evaluateJavaScript("window.FoxyWallet && window.FoxyWallet._putAway && window.FoxyWallet._putAway(true)")
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { waitForRequests() }
    }

    @objc private func appBecameActive() {
        // in front: the pending reminder is replaced by one fifteen days out (Reminder.swift)
        Reminder.refresh()
        // in front: remove any delivered SOMETHING NEW alert and re-read iOS's notification permission
        SomethingNew.clearDelivered()
        SomethingNew.syncPermission()
        /* Whether Foxy actually went away, or only lost focus for a moment.
         *
         * A screenshot, Control Center, Face ID and a system alert all resign
         * active without backgrounding, and the cover goes up for every one of
         * them (resigningActive, before iOS takes its snapshot). Nothing
         * follows them: the page's wake path ignores an absence under a second
         * and never covers itself, so the backstop below was the only thing
         * taking the cover down — four seconds of splash after every
         * screenshot, and no launch screen behind it ("I
         * see the splash image for three or four seconds, and then the home
         * screen"). Nothing was reconnecting, so there was nothing to wait
         * for. */
        /* the launch's store check waiting for the unlock (openStore): a suspended app can miss the unlock's notice, and the page
         * would never load; the check starts here too once the phone's files can be read */
        if let token = unlockWait, UIApplication.shared.isProtectedDataAvailable {
            NotificationCenter.default.removeObserver(token)
            unlockWait = nil
            print("[foxy] web store: back in front and unlocked; the check waiting for the unlock starts")
            openStore()
        }
        // back: a putting-away still waiting stops here, and requests may leave again
        parkRun += 1
        // and the seed kept for it is dropped: a visit reads its own, through Face ID
        SeedVault.endLeaving()
        SomethingNew.putAwayWorking = false
        Route.openDoor()
        let wentAway = backgroundedAt != nil
        // on a clock that counts sleep and that setting the date cannot move; a wall clock gone backwards is a long trip (LOCK-C1)
        let monoNow = clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)
        let away = backgroundedAt.map {
            TorReturn.secondsAway(monoLeft: backgroundedMono ?? monoNow, monoNow: monoNow,
                                  wallLeft: $0.timeIntervalSince1970, wallNow: Date().timeIntervalSince1970)
        } ?? 0
        /* Whether the time away is known: put away (a time), or in front before in this run (a focus given back, no time
         * away at all); unknown only the first time in front of a run that began long ago, which is a launch in the
         * background for the Bluetooth accessory, suspended since (TorReturn.leftKnown). */
        var leftKnown = TorReturn.leftKnown(wentAway: wentAway, firstFront: !everActive,
                                            sinceLaunch: Date().timeIntervalSince(launchedAt))
        // iOS's own word on how the run began, where it was had (viewDidLoad): the time since launch is only the fallback
        if !wentAway && !everActive, let background = launchedInBackground { leftKnown = !background }
        everActive = true
        if Self.coverOffAtOnce(wentAway: wentAway, away: away) {
            removeCover()
        } else {
            /* The cover stays until the page has the screen again.
             *
             * Taking it off here showed whatever the page was last drawing —
             * the home screen — for the moment before the launch screen came
             * back up, which read as a flash on every return. The page says when it is covering itself
             * (FoxyBridge.pageCovered); this is the backstop for a page that
             * says nothing, so a return can never strand the cover on screen. Only for this return: a trip away since put up a
             * cover of its own, which this backstop leaves where it is (red team 2026-11-23, `removeCover` 4 s timer). */
            let run = parkRun
            DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in
                guard let self, run == self.parkRun else { return }
                self.removeCover()
            }
        }
        reloadIfUnlocked()
        // a paste alert that was up has been answered; leaving now is leaving
        FoxyBridge.pastePromptUntil = min(FoxyBridge.pastePromptUntil, Date().addingTimeInterval(2))
        backgroundedAt = nil
        backgroundedMono = nil
        pushUptime()
        // Tor first: a set-up marks it not ready before the page hears of the return
        bridge.torResumed(away: away, leftKnown: leftKnown)
        // any real trip to the background locks, however short; a focus taken and given back is 0 (LOCK-C1)
        webView?.evaluateJavaScript("window.FoxyWallet && window.FoxyWallet._resumed(\(TorReturn.pageAway(wentAway: wentAway, away: away)))")
        /* After the page has been told of the return, and in that order on its side too: it raises its lock on hearing
         * it, and a card tapped on the way back must find the lock up. A card's address that was waiting for this goes
         * now. */
        CardTapDelivery.shared.cameBack()
    }

    /// Whether the cover over a return comes off now, with no word from the page.
    ///
    /// The page says when it has the screen (FoxyBridge.pageCovered), and the
    /// cover waits for that, four seconds at most. A focus taken and given back
    /// (Face ID, Control Center, the card's sheet) is no trip at all, and the
    /// cover comes off at once. A real trip to the background, however short,
    /// is told to the page as one second at least (`TorReturn.pageAway`), and
    /// the page locks: the cover waits for the lock, as it does for any trip.
    /// It came off at once for a trip under a second once, over a wallet the
    /// page had been told nothing of and left open (LOCK-C1).
    static func coverOffAtOnce(wentAway: Bool, away: Int) -> Bool {
        !wentAway
    }

    /// Seconds since the phone started, which moving the clock does not change.
    /// The page counts the PIN wait with it (22-screen-lock.js), with the
    /// page's own monotonic clock between one of these and the next.
    private func pushUptime() {
        let s = ProcessInfo.processInfo.systemUptime
        webView?.evaluateJavaScript("window.__foxyUptime = { s: \(s), p: performance.now() }")
    }

    /// The one failure that looks like a blank screen otherwise.
    private func showMissingBundle() {
        let label = UILabel()
        label.text = "Could not find the web files.\n\nCheck the app bundle has its Web folder (project.yml), with index.html in it."
        label.numberOfLines = 0
        label.textAlignment = .center
        label.textColor = .white
        label.font = .systemFont(ofSize: 15)
        label.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(label)
        NSLayoutConstraint.activate([
            label.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            label.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 28),
            label.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -28),
        ])
    }

    override var prefersStatusBarHidden: Bool { false }
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    /// Remove a seed left behind by a previous installation.
    ///
    /// Keychain items outlive app deletion. Without this, deleting Foxy and
    /// installing it again produced a wallet that already held a seed — with
    /// no proofs, no history and no onboarding, because the app believed it
    /// was set up. Confirmed on device.
    ///
    /// The signal is a file in the app's own container, not the web view's
    /// storage. WebKit can evict a web view's data when the device is short of
    /// space, and reading that as a reinstall would destroy the seed of a
    /// wallet still in use — which is the loss the keychain was adopted to
    /// prevent. This file is removed only when the app itself is, and an
    /// update leaves it alone.
    ///
    /// Runs before the web view exists, so nothing in JavaScript can see a
    /// seed that is on its way out.
    ///
    /// The marker goes into backups, like the installation it describes. It
    /// used to be excluded, and that turned a restore into a reinstall: a
    /// this-device-only keychain item comes back when a phone is restored
    /// from its own encrypted backup, the excluded marker did not, and the
    /// restored seed was deleted here — with the proofs, which are excluded
    /// from backups, already gone. The seed was the one thing left that could
    /// bring them back. A reinstall still removes the marker with the app, and
    /// a backup restored to a different phone brings the marker but not the
    /// seed, so neither case keeps a seed it should not.
    #if DEBUG
    /// XCTest launched this app to run FoxyTests in it.
    static var hostingUnitTests: Bool {
        ProcessInfo.processInfo.environment.keys.contains { $0.hasPrefix("XCTest") }
    }
    #endif

    @discardableResult
    static func forgetSeedIfReinstalled() -> InstallCheck? {
        guard let support = FileManager.default.urls(for: .applicationSupportDirectory,
                                                     in: .userDomainMask).first else { return nil }
        let check = forgetSeedIfReinstalled(disk: LiveInstallDisk(), support: support) { forgetPreviousInstallation(support: support) }
        // a sweep the keychain would not list at the first launch is tried again (`SeedStore.sweepPendingName`)
        if check == .marked { SeedStore.retrySweepIfPending(in: support) }
        return check
    }

    /// What the marker check did, for the log and for FoxyTests.
    enum InstallCheck: Equatable {
        /// The marker was there: an ordinary launch, or an update.
        case marked
        /// No marker: it was written, read back, and only then was the old seed removed.
        case firstLaunch
        /// No marker, and none could be written: nothing was removed, and the next launch looks again.
        case markerNotWritten(String)
    }

    /// The file operations the marker needs, so FoxyTests can stand in a disk that fails.
    protocol InstallDisk {
        func fileExists(atPath path: String) -> Bool
        func createDirectory(at url: URL) throws
        func write(_ data: Data, to url: URL, options: Data.WritingOptions) throws
    }

    struct LiveInstallDisk: InstallDisk {
        func fileExists(atPath path: String) -> Bool { FileManager.default.fileExists(atPath: path) }
        func createDirectory(at url: URL) throws {
            try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        }
        func write(_ data: Data, to url: URL, options: Data.WritingOptions) throws {
            try data.write(to: url, options: options)
        }
    }

    /* The marker is written first, and read back, before anything is removed.
     *
     * It used to be the other way round: the seed went, and then the marker was
     * written with every error swallowed and "install marker written" printed
     * whatever happened. A first write that failed - a full phone is the real
     * case - left no marker, so the next launch took a wallet already in use for
     * a reinstall and deleted its seed before the page had loaded, with nobody
     * asked. Now a marker that cannot be written, or is not there when it is
     * looked for again, means nothing is removed at all: the keychain is left
     * as it is and the next launch looks again. A reinstall whose marker could
     * not be written keeps the old seed for one more launch; a wallet in use
     * never loses its seed to a disk that was full.
     *
     * The marker holds no secret, so it is readable from the first unlock after
     * a restart (completeUntilFirstUserAuthentication) rather than only while
     * the phone is unlocked. */
    @discardableResult
    static func forgetSeedIfReinstalled(disk: InstallDisk, support: URL, forget: () -> Void) -> InstallCheck {
        let marker = support.appendingPathComponent("foxy.install")

        if disk.fileExists(atPath: marker.path) {
            includeInBackups(marker)                // markers written before this were excluded
            return .marked                          // an ordinary launch, or an update
        }

        // in backups: it says nothing, and a restored backup must look like the
        // installation it came from
        do {
            try disk.createDirectory(at: support)
            try disk.write(Data("1".utf8), to: marker, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        } catch {
            print("[foxy] install marker could not be written (\(error)); nothing from a previous installation was removed, and the next launch looks again")
            return .markerNotWritten("\(error)")
        }
        guard disk.fileExists(atPath: marker.path) else {
            print("[foxy] install marker was written but is not there; nothing from a previous installation was removed, and the next launch looks again")
            return .markerNotWritten("not there after writing")
        }
        print("[foxy] install marker written and read back")
        forget()
        return .firstLaunch
    }

    /* No marker, and now one is on disk: this installation has never run
     * before, and whatever the keychain holds came from one that was deleted.
     * Both seed items go — the one behind Face ID too, which this used to miss
     * once the seed moved there, so a reinstall offered the old words — and the
     * hosts that installation approved, and its Orbot key. Deleting reads
     * nothing, so it asks for no Face ID. */
    private static func forgetPreviousInstallation(support: URL) {
        let firstRan = Date()
        /* Named first, so each is logged: both seed items, the note that a seed was behind the passcode (which a new wallet
         * must not inherit), the hosts, the Orbot key and the card stores. Then every other item of the app's service in
         * one sweep: a till's Nostr keys, the store's seed note (P2-M5, STR-M7, POS-M6). A card's secret stays, so pieces locked under
         * one from before a reset are still taken back (the keeper, 2026-11-23). */
        let seeds = [SeedStore.protectedKey, SeedStore.mnemonicKey]
        let named = seeds + [SeedStore.heldKey, HostApprovals.storeKey, HostApprovals.carriedKey, OrbotLink.tokenKey, CardMoves.key,
                             CardLifts.key, CardsSetUp.key, CardPegs.key, StoreSeedTag.noteKey]
        let gone = SeedStore.forgetInstallation(named: named)
        if !gone.swept { SeedStore.noteSweepPending(in: support, since: firstRan) }
        if gone.named.contains(where: { seeds.contains($0) }) { print("[foxy] a seed from a previous installation was removed") }
        for key in gone.named where !seeds.contains(key) && key != SeedStore.heldKey {
            print("[foxy] \(key) from a previous installation was removed")
        }

        /* And nothing stands in front of a new wallet until its user puts it
         * there. The seed used to start behind Face ID, so a first receive put
         * "allow Face ID?" up over the invoice — and over a tap, where the
         * payer gave up while the receiver was being asked. The SECURE FOXY
         * card asks once money has arrived, and MENU changes it at any time.
         * Only here, on an installation that
         * has never run: one that already keeps its seed behind Face ID is
         * left exactly as it is. */
        SeedVault.protection = .none
        print("[foxy] seed: a new wallet starts with nothing in front of it; SECURE FOXY asks later")
    }

    private static func includeInBackups(_ url: URL) {
        var u = url
        guard (try? u.resourceValues(forKeys: [.isExcludedFromBackupKey]))?.isExcludedFromBackup == true else { return }
        var values = URLResourceValues()
        values.isExcludedFromBackup = false
        do {
            try u.setResourceValues(values)
            print("[foxy] install marker now included in backups")
        } catch {
            print("[foxy] could not include the install marker in backups:", error)
        }
    }

    /// Keep the web view's storage on this device, and unreadable while locked.
    ///
    /// WKWebView keeps localStorage under Library/WebKit. Both attributes are
    /// applied to the directory and to everything already inside it, since the
    /// store exists before this runs on every launch after the first.
    ///
    /// Except WebKit's `salt` files, which are kept until the first unlock
    /// after a restart (the protection most of the app's files have) rather
    /// than unreadable whenever the phone is locked. WebKit names each origin's
    /// store folder with a hash salted by that file, and a salt it cannot read
    /// it deletes and makes again: every store is then looked for under a new
    /// name and found empty, while the old one sits beside it. That is how a
    /// wallet came up empty after an install, if WebKit started with the phone
    /// locked (WebStore checks for it whatever the cause). The salt is not the
    /// wallet's and says nothing of it; it only scrambles folder names.
    static func protectWebStore() {
        let lib = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)
        guard let root = lib.first?.appendingPathComponent("WebKit") else { return }

        func apply(_ url: URL) {
            var u = url
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            do { try u.setResourceValues(values) }
            catch { print("[foxy] could not exclude from backup:", url.lastPathComponent, error) }

            let protection: FileProtectionType = url.lastPathComponent == "salt"
                ? .completeUntilFirstUserAuthentication : .completeUnlessOpen
            do {
                try FileManager.default.setAttributes(
                    [.protectionKey: protection],
                    ofItemAtPath: url.path)
            } catch {
                print("[foxy] could not set file protection:", url.lastPathComponent, error)
            }
        }

        if !FileManager.default.fileExists(atPath: root.path) {
            try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        }
        /* The folder itself here, before WebKit writes into it: a file made in it takes the folder's protection, and
         * nothing under a folder excluded from backups is backed up. What is already in it is gone over off the main
         * thread (PERF-APP-01): the walk grows with WebKit's caches and ran in viewDidLoad. */
        apply(root)
        DispatchQueue.global(qos: .utility).async {
            if let walk = FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil) {
                for case let child as URL in walk { apply(child) }
            }
            print("[foxy] web store excluded from backups, protection completeUnlessOpen (WebKit's salt: until first unlock)")
        }
    }
}

/// The page never asks for the camera or the microphone: the scanner is native. A request is refused without a prompt,
/// from any frame, a frame's first window that the script misses included (blockWebRTC's known gap).
extension WebHostController: WKUIDelegate {
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(.deny)
    }

    /// No new window, for any frame (the keeper's decision 6a, review b30/security M1 c): the page opens none, and its
    /// window.open answers null (noFrames). A request that reaches here anyway, a link or form with a target included, is
    /// refused, so no web view is ever made that a script could keep.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        print("[foxy] the page asked for a new window; refused")
        return nil
    }
}

extension WebHostController: WKNavigationDelegate {
    /// The page's process died — memory pressure, most often. The page is gone
    /// with it, so a fresh one is loaded, and the seed kept for its secrets and
    /// any typed words go too. Without this the screen was left blank.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        print("[foxy] the page's process ended; loading it again")
        SeedVault.forgetUnlock()
        bridge.pageGone()
        CardTapDelivery.shared.pageGone()
        SeedVault.pageWillLoad()
        reloadAfterDeath()
    }

    /// The page's reload after its process died, waiting for the unlock (`reloadWait`): on the return to the front, the
    /// page again, never a whole new launch beside the live store.
    private func reloadIfUnlocked() {
        guard let token = reloadWait, UIApplication.shared.isProtectedDataAvailable else { return }
        NotificationCenter.default.removeObserver(token)
        reloadWait = nil
        reloadAfterDeath()
    }

    /// The page again after its process died: a new `gen` and `.store.js` armed, only once the phone is unlocked, so
    /// the file can be read.
    private func reloadAfterDeath() {
        // a session stopped with its page still up: the stop screen's button loads what comes next, never the page
        guard !bridge.storeShut else {
            print("[foxy] store: the session is stopped; the page is not loaded again")
            return
        }
        if !UIApplication.shared.isProtectedDataAvailable {
            print("[foxy] store: the page waits for the phone to be unlocked before it is loaded again")
            guard reloadWait == nil else { return }
            reloadWait = NotificationCenter.default.addObserver(
                forName: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil, queue: .main
            ) { [weak self] _ in
                guard let self else { return }
                if let token = self.reloadWait { NotificationCenter.default.removeObserver(token) }
                self.reloadWait = nil
                self.reloadAfterDeath()
            }
            return
        }
        loadPage("after its process died") { [weak self] in
            guard let self else { return }
            self.storeLaunch?.preparePage(webView: self.webView, server: self.pageServer)
        }
    }


    /// didFinish fires when loading is done, which is a moment before the first
    /// paint. The short delay covers that gap; without it the splash lifts onto
    /// a blank page for a frame or two.
    /// What this web view is allowed to load: its own staged file, and
    /// nothing else.
    ///
    /// Nothing in the app navigates. If anything ever did — a bug, a crafted
    /// link, one future line of code — the page it landed on would inherit
    /// the entire native bridge: camera, clipboard, share, notifications,
    /// native network calls. Ten lines close that off permanently.
    ///
    /// And only native loads a page into the main frame (PageNavigation): a
    /// reload or a refresh the page starts itself is refused, so every page
    /// starts after `pageGone`, `SeedVault.pageWillLoad` and `preparePage`,
    /// never with the page before's state or without its store.
    func webView(_ webView: WKWebView,
                 decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.cancel)
            return
        }
        // No frame loads anything, the app's own files included, and no new window opens (the keeper, 2026-12-02, 6a:
        // the page uses no frames; noFrames takes them out, and the page policy says frame-src 'none')
        guard PageNavigation.framesAllowed(targetIsMainFrame: navigationAction.targetFrame?.isMainFrame) else {
            print("[foxy] a frame's navigation was refused:", url.absoluteString.prefix(120))
            decisionHandler(.cancel)
            Self.takeOutFrame(webView, navigationAction.targetFrame)
            return
        }
        if navigationAction.targetFrame?.isMainFrame == true,
           !PageNavigation.allows(navigationAction.request, current: webView.url, type: navigationAction.navigationType) {
            print("[foxy] a navigation the page started was refused:", url.absoluteString.prefix(120))
            decisionHandler(.cancel)
            return
        }
        // The staged copy under Library/Caches/web, at foxy-app://wallet, and
        // nothing above it; and the blank page a stopped session is left on
        // (WebSchemeHandler.allowsNavigation). A prefix of the real directory,
        // both sides standardized and with symlinks resolved: a substring test
        // also let through any path that merely contained "/Caches/web/", and
        // "web/../" climbed out of it. A file URL is not the page any more.
        if let dir = Self.webDirectory, WebSchemeHandler.allowsNavigation(to: url, root: dir, stopped: bridge.storeShut) {
            decisionHandler(.allow)
            return
        }
        print("[foxy] navigation refused:", url.absoluteString.prefix(120))
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // the blank page a stopped session is left on: nothing of the page's
        if WebStore.isBlank(webView.url) { return }
        Launch.markOnce("page finished loading")
        // WebKit sets the scroll view's zoom range from the page as it loads: held at 1 again
        webView.scrollView.minimumZoomScale = 1
        webView.scrollView.maximumZoomScale = 1
        webView.scrollView.setZoomScale(1, animated: false)
        webView.scrollView.pinchGestureRecognizer?.isEnabled = false
        #if DEBUG
        if UserDefaults.standard.bool(forKey: "FoxyNetBlockTest") {
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) { Self.runNetBlockTest(webView) }
        }
        if UserDefaults.standard.bool(forKey: "FoxySeedSelfTest") {
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) { Self.runSeedSelfTest(webView) }
        }
        if let which = UserDefaults.standard.string(forKey: "FoxySeedScreenTest") {
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) { Self.runSeedScreenTest(webView, which) }
        }
        // a foxy:// link that launched Foxy has been waiting for this
        flushDeepLink()
        #endif
        // a card's address that launched Foxy has been waiting for this too, and for the page to boot after it
        CardTapDelivery.shared.pageLoaded()
        pushUptime()
        /* The splash is not lifted here at all.
         *
         * The page has only *loaded* at this point: it still has to unpack
         * itself, boot React and reach the gate. A timer here lifted the
         * splash onto whatever it had drawn by then, and on a slow boot that
         * was the bare home screen for a moment before the launch screen
         * appeared. The page says when it has the screen
         * covered (FoxyBridge.pageCovered); the only backstop is the eight
         * seconds (twenty on a first install) armed in load(), for a page that
         * never says anything. */
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        hideSplash()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        hideSplash()
    }
}

struct WebHost: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> WebHostController { WebHostController() }
    func updateUIViewController(_ controller: WebHostController, context: Context) {}
}

struct ContentView: View {
    var body: some View {
        /* The one address that opens Foxy from outside, in every build: a card held to the phone raises
         * https://getfoxy.io/card, and iOS hands it over when the person taps the banner. SwiftUI passes a universal
         * link to the app as a URL (onOpenURL), and a browsing-web user activity is the other way a link has reached
         * an app, so both are taken, and both end in CardTapDelivery.received, which keeps the card's address, drops
         * anything else without a word, and tells the page only that a card was tapped (on a first run, that a card
         * opened Foxy, for the end of the set-up: `Arrival`). A launch from the banner is
         * delivered the same way once the view is up: the scene's connection options are SwiftUI's to read, and this
         * app is scene-based (WindowGroup, and the scene manifest generated by project.yml), so UIKit does not call
         * the app delegate's application(_:continue:restorationHandler:) and nothing is added there. */
        WebHost()
            .ignoresSafeArea()
            // black behind the page, so a frame before it paints is never the system's white in Light Mode
            .background(Color.black.ignoresSafeArea())
            .onOpenURL { url in
                #if DEBUG
                /* foxy://receive?amt=50&unit=sat — a testing affordance, and the whole of it is here in Debug: Release
                 * registers no such scheme (project.yml) and has no handler for one either. See
                 * WebHostController.receiveDeepLink. */
                WebHostController.receiveDeepLink(url)
                #endif
                CardTapDelivery.shared.received(url)
            }
            .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                CardTapDelivery.shared.received(activity.webpageURL)
            }
    }

}
