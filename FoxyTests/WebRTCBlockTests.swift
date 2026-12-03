import XCTest
import WebKit
@testable import Foxy

/// No WebRTC and no frames in the page (FOXY-HIGH-26, B4-H16; the keeper's decision of 2026-12-02, 6a), in a real
/// WKWebView set up as the app sets its own (`WebHostController.blockWebRTC`: WebKit's peerConnectionEnabled off, then
/// the two document-start scripts, noFrames and noWebRTC). What is asserted: RTCPeerConnection and navigator.mediaDevices
/// are undefined in the main frame and in the first window of a blank, srcdoc or src= frame read as `frames[n]` the
/// instant the parser adds it (the window no document-start script reaches; before 2026-12-02 a strict expected failure
/// here), with frame navigations cancelled as the app cancels them; no constructor can be taken from one; every frame is
/// gone a moment later, in the document and in a shadow root; createElement refuses a frame; and the scripts hold
/// against a page that has shadowed the built-ins they call. A control web view with none of it shows the probe sees
/// WebRTC and the camera when they are there.
final class WebRTCBlockTests: XCTestCase {
    private final class Waiter: NSObject, WKNavigationDelegate {
        var finished: (() -> Void)?
        /// As the app's own decidePolicyFor treats this page's frames: the main frame loads, and every child frame's
        /// navigation is cancelled (the app allows only its staged .html, which none of the probe's frames is), so a
        /// child frame stays on its first window, and the frame is then taken out from inside (`takeOutFrame`, b30/security
        /// M1). Off, every navigation is allowed.
        var cancelsFrames = false
        /// Off for the control page that has none of the app's guards.
        var takesOut = true
        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            let allow = !cancelsFrames || navigationAction.targetFrame?.isMainFrame == true
            decisionHandler(allow ? .allow : .cancel)
            if !allow && takesOut { WebHostController.takeOutFrame(webView, navigationAction.targetFrame) }
        }
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finished?() }
    }

    private var waiters: [Waiter] = []

    /// The app's page policy for frames, as the page carries it.
    private static let csp = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self'; frame-src 'none'\">"

    /// `appFrames`: child frame navigations are cancelled as the app cancels them (Waiter.cancelsFrames), and the frame
    /// taken out as the app takes it out (`takeOut`, off only for the control page with none of the app's guards).
    private func page(_ setUp: (WKWebViewConfiguration) -> Void, head: String = "", appFrames: Bool = false,
                      takeOut: Bool = true) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        setUp(config)
        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 300, height: 300), configuration: config)
        let waiter = Waiter()
        waiter.cancelsFrames = appFrames
        waiter.takesOut = takeOut
        waiters.append(waiter)
        view.navigationDelegate = waiter
        let done = expectation(description: "loaded")
        waiter.finished = { waiter.finished = nil; done.fulfill() }
        view.loadHTMLString("<!doctype html><html><head>\(head)</head><body>x</body></html>", baseURL: URL(string: "https://foxy.test/"))
        wait(for: [done], timeout: 20)
        return view
    }

    private func js(_ view: WKWebView, _ body: String) -> [String: Any] {
        let done = expectation(description: "script")
        var out: [String: Any] = [:]
        view.callAsyncJavaScript(body, arguments: [:], in: nil, in: .page) { result in
            if case .success(let v) = result { out = v as? [String: Any] ?? [:] } else { XCTFail("\(result)") }
            done.fulfill()
        }
        wait(for: [done], timeout: 20)
        return out
    }

    /// Every frame the page can make, each read the instant it is added, as the review's probe read them, then again
    /// once they have had time to load. `steal` is the constructor taken from the first child that has one, used.
    private let everyFrame = """
        var out = { main: typeof RTCPeerConnection, mainMedia: typeof navigator.mediaDevices,
                    mainWebkit: typeof webkitRTCPeerConnection, mainChannel: typeof RTCDataChannel };
        var kinds = { blank: null, srcdoc: '<p>x</p>', src: 'nowhere-404.html' };
        var made = [], stolen = null;
        Object.keys(kinds).forEach(function (k) {
          var f = document.createElement('iframe');
          if (k === 'srcdoc') f.srcdoc = kinds[k];
          if (k === 'src') f.src = kinds[k];
          document.body.appendChild(f);
          var w = frames[frames.length - 1];
          out[k] = typeof w.RTCPeerConnection;
          out[k + 'Webkit'] = typeof w.webkitRTCPeerConnection;
          out[k + 'Media'] = typeof (w.navigator && w.navigator.mediaDevices);
          stolen = stolen || w.RTCPeerConnection || w.webkitRTCPeerConnection || null;
          made.push(f);
        });
        out.steal = 'none';
        if (stolen) {
          try { var pc = new stolen({ iceServers: [] }); out.steal = 'made ' + String(pc); pc.close(); }
          catch (e) { out.steal = 'refused ' + e.message; }
        }
        await new Promise(function (ok) { setTimeout(ok, 1500); });
        out.later = made.map(function (f, i) {
          try { var w = frames[i]; return typeof (w && w.RTCPeerConnection); } catch (e) { return 'unreadable'; }
        }).join(',');
        out.viaContentWindow = made.map(function (f) {
          try { return typeof (f.contentWindow && f.contentWindow.RTCPeerConnection); } catch (e) { return 'unreadable'; }
        }).join(',');
        return out;
        """

    /// The same frames made the way a page must make them now that createElement refuses a frame: by markup, which the
    /// parser turns into an element at once. Each is read through `frames[n]` the instant it is added, in the same
    /// moment, before any script of the guard's can run; then again 1.5 s later, when it should be gone.
    private let everyFrameByMarkup = """
        var out = { main: typeof RTCPeerConnection, mainMedia: typeof navigator.mediaDevices,
                    mainWebkit: typeof webkitRTCPeerConnection, mainChannel: typeof RTCDataChannel };
        var kinds = { blank: '<iframe></iframe>', srcdoc: '<iframe srcdoc="<p>x</p>"></iframe>',
                      src: '<iframe src="nowhere-404.html"></iframe>' };
        var holder = document.createElement('div'), stolen = null;
        document.body.appendChild(holder);
        Object.keys(kinds).forEach(function (k) {
          holder.insertAdjacentHTML('beforeend', kinds[k]);
          var w = frames[frames.length - 1];
          out[k] = typeof (w && w.RTCPeerConnection);
          out[k + 'Webkit'] = typeof (w && w.webkitRTCPeerConnection);
          out[k + 'Channel'] = typeof (w && w.RTCDataChannel);
          stolen = stolen || (w && (w.RTCPeerConnection || w.webkitRTCPeerConnection)) || null;
        });
        out.steal = 'none';
        if (stolen) {
          try { var pc = new stolen({ iceServers: [] }); out.steal = 'made ' + String(pc); pc.close(); }
          catch (e) { out.steal = 'refused ' + e.message; }
        }
        out.framesAtOnce = frames.length;
        await new Promise(function (ok) { setTimeout(ok, 1500); });
        out.framesLater = frames.length;
        out.elementsLater = document.querySelectorAll('iframe,frame,object,embed').length;
        return out;
        """

    func testTheBlockIsAddedAsTheAppAddsIt() {
        let config = WKWebViewConfiguration()
        WebHostController.blockWebRTC(config)
        let scripts = config.userContentController.userScripts
        XCTAssertEqual(scripts.map(\.source), [WebHostController.noFrames, WebHostController.noWebRTC],
                       "the frame guard first, so its null contentWindow is the one that stays")
        XCTAssertTrue(scripts.allSatisfy { $0.injectionTime == .atDocumentStart && !$0.isForMainFrameOnly })
        XCTAssertEqual(config.preferences.value(forKey: "peerConnectionEnabled") as? Bool, false,
                       "WebKit's own switch is off (the keeper, 2026-12-02, 6a)")
    }

    /// Without the block, the same probe sees WebRTC in every frame, and the camera in the main frame — so the tests
    /// below are not passing on an engine that has neither.
    func testTheProbeSeesWebRTCWhenItIsThere() {
        let got = js(page { _ in }, everyFrame)
        XCTAssertEqual(got["main"] as? String, "function")
        XCTAssertEqual(got["mainMedia"] as? String, "object", "navigator.mediaDevices without the block: \(got)")
        XCTAssertEqual(got["srcdoc"] as? String, "function")
        XCTAssertEqual(got["src"] as? String, "function")
        XCTAssertTrue((got["steal"] as? String ?? "").hasPrefix("made"), "\(got)")
        let marked = js(page({ _ in }, appFrames: true, takeOut: false), everyFrameByMarkup)
        XCTAssertEqual(marked["srcdoc"] as? String, "function", "the markup probe sees a srcdoc frame's first window: \(marked)")
        XCTAssertEqual(marked["framesLater"] as? Int, 3, "and without the block the frames stay: \(marked)")
    }

    /// B4-H16 / G-1, closed (it was a strict expected failure until 2026-12-02): with the block and child frame navigations
    /// cancelled as the app cancels them, a blank, srcdoc or src= frame's first window, read the instant the parser adds
    /// it, has no WebRTC; no constructor can be taken from it; and a moment later the frame is gone.
    func testAFramesFirstWindowHasNoWebRTCAndTheFrameGoes() {
        for appFrames in [true, false] {
          for head in ["", Self.csp] {
            let got = js(page({ WebHostController.blockWebRTC($0) }, head: head, appFrames: appFrames), everyFrameByMarkup)
            let say = (head.isEmpty ? "no page policy" : "the app's frame-src 'none'")
                + (appFrames ? ", frames cancelled as the app cancels them" : ", frames allowed")
            for key in ["main", "mainWebkit", "mainChannel", "mainMedia", "blank", "blankWebkit", "blankChannel",
                        "srcdoc", "srcdocWebkit", "srcdocChannel", "src", "srcWebkit", "srcChannel"] {
                XCTAssertEqual(got[key] as? String, "undefined", "\(key) with \(say): \(got)")
            }
            XCTAssertEqual(got["steal"] as? String, "none", "a constructor was taken from a frame's first window, \(say): \(got)")
            XCTAssertEqual(got["framesLater"] as? Int, 0, "frames left 1.5 s later, \(say): \(got)")
            XCTAssertEqual(got["elementsLater"] as? Int, 0, "frame elements left 1.5 s later, \(say): \(got)")
          }
        }
    }

    /// WebKit's switch alone, with neither script: the first window of a srcdoc frame has no RTCPeerConnection. So the
    /// native setting is what closes the window no script reaches, not the frame guard's timing.
    func testWebKitsSwitchAloneReachesAFramesFirstWindow() {
        let view = page({ XCTAssertTrue(WebHostController.switchOffWebRTC($0.preferences)) }, appFrames: true)
        let got = js(view, everyFrameByMarkup)
        for key in ["main", "mainWebkit", "mainChannel", "srcdoc", "srcdocWebkit", "src", "blank"] {
            XCTAssertEqual(got[key] as? String, "undefined", "\(key), the switch alone: \(got)")
        }
        XCTAssertEqual(got["steal"] as? String, "none", "\(got)")
    }

    /// Every way the guard knows of making a frame: createElement and createElementNS refuse; markup in the document, in an
    /// open or closed shadow root and in a fragment put in later is taken out; setHTMLUnsafe and parseHTMLUnsafe are
    /// gone; a frame's paste listener, added the instant it is made, is on a frame that is gone before anyone could paste.
    func testNoFrameStays() {
        let got = js(page({ WebHostController.blockWebRTC($0) }, appFrames: true), """
            var out = {};
            function tryIt(name, f) { try { f(); out[name] = 'made'; } catch (e) { out[name] = 'refused'; } }
            tryIt('create', function () { document.createElement('iframe'); });
            tryIt('createUpper', function () { document.createElement('IFRAME'); });
            tryIt('createObject', function () { document.createElement('object'); });
            tryIt('createEmbed', function () { document.createElement('embed'); });
            tryIt('createFrame', function () { document.createElement('frame'); });
            tryIt('createNS', function () { document.createElementNS('http://www.w3.org/1999/xhtml', 'iframe'); });
            tryIt('createNSPrefixed', function () { document.createElementNS('http://www.w3.org/1999/xhtml', 'h:iframe'); });
            tryIt('createDiv', function () { document.createElement('div'); });
            var open = document.createElement('div'), closed = document.createElement('div');
            document.body.appendChild(open); document.body.appendChild(closed);
            open.attachShadow({ mode: 'open' }).innerHTML = '<iframe srcdoc="x"></iframe>';
            var root = closed.attachShadow({ mode: 'closed' });
            root.innerHTML = '<p><iframe srcdoc="y"></iframe></p>';
            var frag = document.createRange().createContextualFragment('<div><iframe srcdoc="z"></iframe></div>');
            document.body.appendChild(frag);
            var parsed = new DOMParser().parseFromString('<iframe srcdoc="w"></iframe>', 'text/html').body.firstChild;
            document.body.appendChild(document.adoptNode(parsed));
            document.body.insertAdjacentHTML('beforeend', '<iframe srcdoc="<textarea></textarea>"></iframe>');
            var w = frames[frames.length - 1], pasted = 'never';
            if (w) w.document.addEventListener('paste', function () { pasted = 'heard'; });
            out.inShadow = root.querySelectorAll('iframe').length + open.shadowRoot.querySelectorAll('iframe').length;
            tryIt('setHTMLUnsafe', function () { document.createElement('div').setHTMLUnsafe('<p></p>'); });
            tryIt('parseHTMLUnsafe', function () { Document.parseHTMLUnsafe('<p></p>'); });
            await new Promise(function (ok) { setTimeout(ok, 300); });
            out.framesLater = frames.length;
            out.inDocument = document.querySelectorAll('iframe').length;
            out.inShadowLater = root.querySelectorAll('iframe').length + open.shadowRoot.querySelectorAll('iframe').length;
            out.contentWindow = String(parsed.contentWindow);
            out.pasted = pasted;
            return out;
            """)
        for key in ["create", "createUpper", "createObject", "createEmbed", "createFrame", "createNS", "createNSPrefixed"] {
            XCTAssertEqual(got[key] as? String, "refused", "\(key): \(got)")
        }
        XCTAssertEqual(got["createDiv"] as? String, "made", "\(got)")
        XCTAssertEqual(got["inShadow"] as? Int, 2, "the parser did make them: \(got)")
        XCTAssertEqual(got["framesLater"] as? Int, 0, "\(got)")
        XCTAssertEqual(got["inDocument"] as? Int, 0, "\(got)")
        XCTAssertEqual(got["inShadowLater"] as? Int, 0, "\(got)")
        XCTAssertEqual(got["contentWindow"] as? String, "null", "\(got)")
        XCTAssertEqual(got["pasted"] as? String, "never", "\(got)")
        // only where this WebKit has them
        for key in ["setHTMLUnsafe", "parseHTMLUnsafe"] {
            XCTAssertNotEqual(got[key] as? String, "made", "\(key): \(got)")
        }
    }

    /// What the script reaches, it holds, against a page that has
    /// shadowed the built-ins it calls, and nothing puts the constructors back.
    func testTheScriptAloneHoldsAgainstShadowedBuiltIns() {
        let view = page { config in
            config.userContentController.addUserScript(WKUserScript(source: WebHostController.noWebRTC,
                                                                    injectionTime: .atDocumentStart, forMainFrameOnly: false))
        }
        let got = js(view, """
            var out = { main: typeof RTCPeerConnection, media: typeof navigator.mediaDevices };
            try { window.RTCPeerConnection = function () {}; } catch (e) {}
            try { Object.defineProperty(window, 'RTCPeerConnection', { value: function () {} }); } catch (e) {}
            try { delete window.RTCPeerConnection; } catch (e) {}
            try { Object.defineProperty(Navigator.prototype, 'mediaDevices', { get: function () { return {}; } }); } catch (e) {}
            out.putBack = typeof RTCPeerConnection;
            out.mediaBack = typeof navigator.mediaDevices;
            WeakSet.prototype.has = function () { return true; };
            WeakSet.prototype.add = function () {};
            Array.prototype.forEach = function () {};
            Function.prototype.call = function () {};
            Function.prototype.apply = function () {};
            Reflect.apply = function () {};
            Object.defineProperty = function () {};
            var f = document.createElement('iframe');
            document.body.appendChild(f);
            out.blank = typeof f.contentWindow.RTCPeerConnection;
            var g = document.createElement('iframe');
            g.srcdoc = '<p>x</p>';
            document.body.appendChild(g);
            out.srcdocByContentWindow = typeof g.contentWindow.RTCPeerConnection;
            out.srcdocMedia = typeof g.contentDocument.defaultView.navigator.mediaDevices;
            return out;
            """)
        for key in ["main", "media", "putBack", "mediaBack", "blank", "srcdocByContentWindow", "srcdocMedia"] {
            XCTAssertEqual(got[key] as? String, "undefined", "\(key): \(got)")
        }
    }

    // MARK: the review's attacks on b30/security (M1: a frame could still stay), now fixed

    func testRVRealmGrabClosedShadowFrameStays() {
        let view = page({ WebHostController.blockWebRTC($0) }, head: Self.csp, appFrames: true)
        let got = js(view, """
            var out = {};
            var holder = document.createElement('div'); document.body.appendChild(holder);
            holder.insertAdjacentHTML('beforeend', '<iframe></iframe>');
            var w = frames[frames.length - 1];
            out.gotWindow = !!w;
            // b30/security-fix: the frame now takes itself out as it is added, so there may be no realm to grab at all
            if (!w) return out;
            var att = w.Element.prototype.attachShadow;
            var cwGet = w.Object.getOwnPropertyDescriptor(w.HTMLIFrameElement.prototype, 'contentWindow').get;
            var wCreate = w.Document.prototype.createElement;
            await new Promise(function (ok) { setTimeout(ok, 500); });
            out.outerGone = frames.length === 0;
            var host = document.createElement('div'); document.body.appendChild(host);
            try {
              var root = att.call(host, { mode: 'closed' });
              out.attach = 'ok';
              root.innerHTML = '<iframe name="rvgrab"></iframe>';
              try { var el2 = wCreate.call(document, 'iframe'); out.createViaRealm = 'made'; } catch (e) { out.createViaRealm = 'refused'; }
              var inner = root.querySelector('iframe');
              await new Promise(function (ok) { setTimeout(ok, 1000); });
              out.innerConnected = inner.isConnected;
              out.inShadow = root.querySelectorAll('iframe').length;
              out.framesLen = frames.length;
              var iw = cwGet.call(inner);
              out.innerWin = iw ? 'window' : 'null';
              out.innerRTC = iw ? typeof iw.RTCPeerConnection : 'n/a';
              out.innerMedia = iw ? typeof (iw.navigator && iw.navigator.mediaDevices) : 'n/a';
              out.innerCreate = 'n/a';
              if (iw) { try { iw.document.createElement('iframe'); out.innerCreate = 'made'; } catch (e) { out.innerCreate = 'refused'; } }
              out.innerFetch = iw ? typeof iw.fetch : 'n/a';
              try { var x = window.open('', 'rvgrab'); out.openWin = x ? 'window' : 'null';
                if (x) { out.xRTC = typeof x.RTCPeerConnection; try { x.document.createElement('iframe'); out.xCreate = 'made'; } catch (e) { out.xCreate = 'refused'; } }
              } catch (e) { out.openWin = 'threw ' + e; }
            } catch (e) { out.err = String(e); }
            return out;
            """)
        print("RVATTACK realm-grab:", got)
        XCTAssertNotEqual(got["innerConnected"] as? Bool, true, "a frame stays in a closed shadow root made with a frame realm's attachShadow: \(got)")
    }

    func testRVDocumentWriteDeclarativeShadowDuringParse() {
        let head = "<script>document.write('<div id=dsd><template shadowrootmode=\"open\"><iframe name=rvdsd></iframe></template></div>')</script>"
        let view = page({ WebHostController.blockWebRTC($0) }, head: head, appFrames: true)
        let got = js(view, """
            var out = {};
            await new Promise(function (ok) { setTimeout(ok, 800); });
            out.framesLen = frames.length;
            var w = frames[0];
            out.rtc = w ? typeof w.RTCPeerConnection : 'n/a';
            out.create = 'n/a';
            if (w) { try { w.document.createElement('iframe'); out.create = 'made'; } catch (e) { out.create = 'refused'; } }
            var h = document.getElementById('dsd');
            out.dsdHost = !!h;
            out.dsdRoot = !!(h && h.shadowRoot);
            out.dsdFrames = h && h.shadowRoot ? h.shadowRoot.querySelectorAll('iframe').length : -1;
            out.dsdTemplate = h ? h.querySelectorAll('template').length : -1;
            try { var x = window.open('', 'rvdsd'); out.openWin = x ? 'window' : 'null';
              if (x) { out.xRTC = typeof x.RTCPeerConnection; out.xMedia = typeof (x.navigator && x.navigator.mediaDevices);
                try { x.document.createElement('iframe'); out.xCreate = 'made'; } catch (e) { out.xCreate = 'refused'; }
                try { x.document.body.innerHTML = '<textarea id=t></textarea>'; out.xBody = 'written'; x.document.addEventListener('paste', function(){}); } catch (e) { out.xBody = 'err ' + e; }
                out.xFn = typeof x.Function; out.xSame = (x.Function === Function); }
            } catch (e) { out.openWin = 'threw ' + e; }
            return out;
            """)
        print("RVATTACK docwrite-dsd:", got)
        XCTAssertNotEqual(got["dsdFrames"] as? Int, 1, "a frame stays via document.write + declarative shadow root: \(got)")
    }

    func testRVDocumentOpenWriteAfterLoad() {
        let view = page({ WebHostController.blockWebRTC($0) }, appFrames: true)
        let got = js(view, """
            var out = {};
            // b30/security-fix: document.open and write now refuse; the attack is tried all the same
            try {
              document.open();
              document.write('<!doctype html><body><div><template shadowrootmode="closed"><iframe></iframe></template></div><frameset><frame></frameset><iframe></iframe></body>');
              document.close();
              out.opened = 'yes';
            } catch (e) { out.opened = 'refused'; }
            await new Promise(function (ok) { setTimeout(ok, 800); });
            out.framesLen = frames.length;
            var w = frames[0];
            out.create = 'n/a';
            if (w) { try { w.document.createElement('iframe'); out.create = 'made'; } catch (e) { out.create = 'refused'; } }
            out.mainCreate = (function () { try { document.createElement('iframe'); return 'made'; } catch (e) { return 'refused'; } })();
            return out;
            """)
        print("RVATTACK docopen:", got)
        XCTAssertEqual(got["framesLen"] as? Int, 0, "\(got)")
    }

    func testRVWorkerAndWindowOpen() {
        let view = page({ WebHostController.blockWebRTC($0) }, appFrames: true)
        let got = js(view, """
            var out = {};
            try { var w = window.open('about:blank'); out.open = w ? 'window' : 'null'; } catch (e) { out.open = 'threw'; }
            var src = 'postMessage([typeof RTCPeerConnection, typeof webkitRTCPeerConnection, typeof RTCDataChannel].join(","))';
            var url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
            out.worker = await new Promise(function (ok) {
              try { var wk = new Worker(url); wk.onmessage = function (e) { ok(e.data); }; wk.onerror = function (e) { ok('error ' + e.message); }; }
              catch (e) { ok('threw ' + e.message); }
              setTimeout(function () { ok('timeout'); }, 3000);
            });
            return out;
            """)
        print("RVATTACK worker/open:", got)
    }

    // MARK: more ways to keep a frame (b30/security-fix)

    /// The parser a script could reach again: document.write takes only the language pack's script tag, and only while the
    /// page loads (foxy-i18n.js, its one user); writeln and document.open refuse; window.open answers null.
    func testThePageParserCannotBeReachedAgain() {
        let head = """
            <script>
            var early = {};
            try { document.write('<script src="foxy-i18n-es.js"><\\/script>'); early.pack = 'written'; } catch (e) { early.pack = 'refused'; }
            try { document.write('<script src="foxy-i18n-pt-BR.js"><\\/script>'); early.packRegion = 'written'; } catch (e) { early.packRegion = 'refused'; }
            try { document.write('<p>x</p>'); early.other = 'written'; } catch (e) { early.other = 'refused'; }
            try { document.write('<script src="foxy-i18n-es.js"><\\/script><iframe></iframe>'); early.packAndMore = 'written'; } catch (e) { early.packAndMore = 'refused'; }
            try { document.write('<script src="https://x.test/foxy-i18n-es.js"><\\/script>'); early.elsewhere = 'written'; } catch (e) { early.elsewhere = 'refused'; }
            try { document.write('<script src="foxy-i18n-', 'es.js"><\\/script>'); early.inParts = 'written'; } catch (e) { early.inParts = 'refused'; }
            try { document.writeln('<p>x</p>'); early.writeln = 'written'; } catch (e) { early.writeln = 'refused'; }
            </script>
            """
        // with the paste guard after it, as the app adds them: the guard's execCommand goes in front of this one's
        let got = js(page({ config in
            WebHostController.blockWebRTC(config)
            config.userContentController.addUserScript(WKUserScript(source: PagePasteGuard.script(wordlist: BIP39.english),
                                                                    injectionTime: .atDocumentStart, forMainFrameOnly: false))
        }, head: head, appFrames: true), """
            var out = early;
            out.pasteCommand = String(document.execCommand('paste'));
            out.execLocked = !Object.getOwnPropertyDescriptor(Document.prototype, 'execCommand').configurable;
            function tryIt(name, f) { try { var r = f(); out[name] = r === null ? 'null' : 'made'; } catch (e) { out[name] = 'refused'; } }
            tryIt('afterLoad', function () { document.write('<script src="foxy-i18n-es.js"><\\/script>'); });
            tryIt('open', function () { document.open(); });
            tryIt('openWindow', function () { return document.open('about:blank', 'x', ''); });
            tryIt('windowOpen', function () { return window.open('', 'anything'); });
            tryIt('windowOpenBlank', function () { return window.open('about:blank'); });
            tryIt('protoWrite', function () { Document.prototype.write.call(document, '<p>x</p>'); });
            var putBack = 'kept';
            try { Object.defineProperty(Document.prototype, 'write', { value: function () {} }); putBack = 'replaced'; } catch (e) {}
            try { delete Document.prototype.write; } catch (e) {}
            try { Object.defineProperty(window, 'open', { value: function () { return window; } }); putBack = 'replaced'; } catch (e) {}
            out.putBack = putBack;
            out.body = document.body ? document.body.textContent.indexOf('x') >= 0 : false;
            return out;
            """)
        XCTAssertEqual(got["pack"] as? String, "written", "the language pack's tag, while the page loads: \(got)")
        XCTAssertEqual(got["packRegion"] as? String, "written", "\(got)")
        for key in ["other", "packAndMore", "elsewhere", "inParts", "writeln", "afterLoad", "open", "protoWrite"] {
            XCTAssertEqual(got[key] as? String, "refused", "\(key): \(got)")
        }
        for key in ["openWindow", "windowOpen", "windowOpenBlank"] {
            XCTAssertNotEqual(got[key] as? String, "made", "\(key): \(got)")
        }
        XCTAssertEqual(got["putBack"] as? String, "kept", "\(got)")
        XCTAssertEqual(got["pasteCommand"] as? String, "false", "execCommand('paste') still does nothing: \(got)")
        XCTAssertEqual(got["execLocked"] as? Bool, true, "the paste guard's execCommand took its place: \(got)")
        XCTAssertEqual(got["body"] as? Bool, true, "the page is still there: \(got)")
            // the one user of document.write, foxy-i18n.js, writes exactly the tag the rule takes, for every pack it has
        let i18n = (try? String(contentsOf: repoRoot().appendingPathComponent("Web/foxy-i18n.js"), encoding: .utf8)) ?? ""
        XCTAssertTrue(i18n.contains(#"document.write('<script src="' + file + '"><\/script>');"#), "foxy-i18n.js's write changed")
        let packs = i18n.components(separatedBy: "'").filter { $0.hasPrefix("foxy-i18n-") && $0.hasSuffix(".js") }
        XCTAssertGreaterThan(packs.count, 30)
        for name in packs {
            XCTAssertNotNil(name.range(of: #"^foxy-i18n-[A-Za-z]{2,3}(-[A-Za-z]{2,4})?\.js$"#, options: .regularExpression), name)
        }
        XCTAssertTrue(WebHostController.noFrames.contains(#"var PACK = /^<script src="foxy-i18n-[A-Za-z]{2,3}(?:-[A-Za-z]{2,4})?\.js"><\/script>$/;"#),
                      "the rule these names are checked against")
    }

    /// What the guard costs the page (speed is serious): DOM insertions and innerHTML with and without it, in the same
    /// WebKit. Printed for the report; held only to a bound far above what was measured, so load on the Mac cannot fail it.
    func testWhatTheGuardCosts() {
        let probe = """
            var d = document.createElement('div'); document.body.appendChild(d);
            var t0 = performance.now();
            for (var i = 0; i < 20000; i++) { var p = document.createElement('p'); d.appendChild(p); d.removeChild(p); }
            var t1 = performance.now();
            for (var j = 0; j < 2000; j++) d.innerHTML = '<ul><li>a</li><li>b</li><li><span>c</span></li></ul>';
            var t2 = performance.now();
            return { append: t1 - t0, inner: t2 - t1 };
            """
        var plain: [String: Any] = [:], guarded: [String: Any] = [:]
        for _ in 0..<2 {
            plain = js(page({ _ in }), probe)
            guarded = js(page({ WebHostController.blockWebRTC($0) }), probe)
        }
        print("GUARD COST ms: plain", plain, "guarded", guarded)
        XCTAssertLessThan(guarded["append"] as? Double ?? 1e9, 5000, "\(guarded)")
        XCTAssertLessThan(guarded["inner"] as? Double ?? 1e9, 5000, "\(guarded)")
    }

    /// A frame in a closed declarative shadow root that is in the page's markup itself (no script wrote it): the frame's
    /// own copy of the script takes it out.
    func testAFrameInTheMarkupsOwnClosedShadowRootGoes() {
        let head = "<div id=dsd><template shadowrootmode=\"closed\"><iframe name=markup></iframe><p><object name=obj data=\"x.html\" type=\"text/html\"></object></p></template></div>"
        let got = js(page({ WebHostController.blockWebRTC($0) }, head: head, appFrames: true), """
            await new Promise(function (ok) { setTimeout(ok, 500); });
            var out = {};
            var h = document.getElementById('dsd');
            out.host = !!h;
            out.open = window.open('', 'markup') ? 'window' : 'null';
            out.framesLen = frames.length;
            return out;
            """)
        XCTAssertEqual(got["host"] as? Bool, true, "\(got)")
        XCTAssertEqual(got["open"] as? String, "null", "\(got)")
        XCTAssertEqual(got["framesLen"] as? Int, 0, "\(got)")
    }

    /// Every other way to keep a frame the fix's own red team tried, each element kept and checked a moment later:
    /// XSLT, SVG foreignObject, object and embed by clone from an inert document, Range.createContextualFragment and
    /// DOMParser plus adoptNode into a closed shadow root, a template's content imported, XHTML parsed, outerHTML, a
    /// customized built-in, a frame nested in a srcdoc frame's closed root, and a gone frame's attachShadow and
    /// DOMParser kept and used later.
    func testNoOtherWayKeepsAFrame() {
        let got = js(page({ WebHostController.blockWebRTC($0) }, head: Self.csp, appFrames: true), """
            var out = {}, kept = {}, roots = {};
            function closedRoot() { var host = document.createElement('div'); document.body.appendChild(host); return host.attachShadow({ mode: 'closed' }); }
            function first(root, sel) { return root.querySelector ? root.querySelector(sel) : null; }
            function tryIt(name, f) { try { kept[name] = f(); if (!kept[name]) out[name] = 'none made'; } catch (e) { out[name] = 'refused: ' + e.message; } }
            // each element taken before it goes into the page, so 'gone' means made and then taken out
            function into(root, holder, sel) { var el = holder.querySelector(sel); root.appendChild(holder); return el; }
            // XSLT
            tryIt('xslt', function () {
              var xsl = new DOMParser().parseFromString('<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns="http://www.w3.org/1999/xhtml"><xsl:template match="/"><div><iframe name="xslt"></iframe></div></xsl:template></xsl:stylesheet>', 'application/xml');
              var p = new XSLTProcessor(); p.importStylesheet(xsl);
              var frag = p.transformToFragment(new DOMParser().parseFromString('<a/>', 'application/xml'), document);
              return frag ? into(closedRoot(), frag, 'iframe') : null;
            });
            // SVG foreignObject, in the document and in a closed root
            tryIt('svgForeign', function () {
              var d = document.createElement('div');
              d.innerHTML = '<svg><foreignObject width="10" height="10"><iframe name="svgf"></iframe></foreignObject></svg>';
              return into(document.body, d, 'iframe');
            });
            tryIt('svgForeignClosed', function () {
              var d = document.createElement('div');
              d.innerHTML = '<svg><foreignObject><embed name="svge" type="text/html" src="x.html"></foreignObject></svg>';
              return into(closedRoot(), d, 'embed');
            });
            // object and embed by clone from an inert document
            tryIt('objectClone', function () {
              var inert = new DOMParser().parseFromString('<object name="objc" type="text/html" data="x.html"></object>', 'text/html');
              var c = document.importNode(inert.body.firstChild.cloneNode(true), true); closedRoot().appendChild(c); return c;
            });
            tryIt('embedClone', function () {
              var inert = document.implementation.createHTMLDocument('');
              inert.body.innerHTML = '<embed name="embc" type="text/html" src="x.html">';
              var c = inert.body.firstChild.cloneNode(true); closedRoot().appendChild(c); return c;
            });
            // Range.createContextualFragment into a closed root
            tryIt('range', function () {
              var range = document.createRange(); range.selectNodeContents(document.body);
              return into(closedRoot(), range.createContextualFragment('<div><iframe name="range"></iframe></div>'), 'iframe');
            });
            // DOMParser plus adoptNode into a closed root; a declarative shadow root in what DOMParser parsed
            tryIt('adopt', function () {
              var d = new DOMParser().parseFromString('<div><template shadowrootmode="closed"><iframe name="dsdp"></iframe></template><iframe name="adopt"></iframe></div>', 'text/html');
              var div = document.adoptNode(d.body.firstChild); var el = div.querySelector('iframe[name=adopt]');
              closedRoot().appendChild(div); return el;
            });
            // a template's content imported
            tryIt('template', function () {
              var t = document.createElement('template'); t.innerHTML = '<iframe name="tmpl"></iframe>';
              return into(closedRoot(), document.importNode(t.content, true), 'iframe');
            });
            // XHTML parsed
            tryIt('xhtml', function () {
              var x = new DOMParser().parseFromString('<iframe xmlns="http://www.w3.org/1999/xhtml" name="xhtml"/>', 'application/xhtml+xml');
              var el = document.importNode(x.documentElement, true); closedRoot().appendChild(el); return el;
            });
            // outerHTML, inside a closed root
            tryIt('outer', function () {
              var r = closedRoot(), box = document.createElement('div'); r.appendChild(box);
              var p = document.createElement('p'); box.appendChild(p); p.outerHTML = '<iframe name="outer"></iframe>';
              return box.querySelector('iframe') || 'gone at once';
            });
            // a customized built-in (WebKit refuses them; tried in case one day it does not)
            tryIt('customized', function () {
              customElements.define('x-frame', class extends HTMLIFrameElement {}, { extends: 'iframe' });
              var el = new (customElements.get('x-frame'))(); closedRoot().appendChild(el); return el;
            });
            // a frame nested in a srcdoc frame's closed root, made from inside it, if its window can be had at all
            var realms = [];
            out.mutationHeard = 0;
            document.addEventListener('DOMNodeInserted', function () { out.mutationHeard += 1; var w = frames[frames.length - 1]; if (w) realms.push(w); }, true);
            window.addEventListener('DOMSubtreeModified', function () { out.mutationHeard += 1; }, true);
            tryIt('nested', function () {
              var d = document.createElement('div'); d.innerHTML = '<iframe name="outerf" srcdoc="<p>x</p>"></iframe>';
              var el = into(document.body, d, 'iframe');
              var w = frames[frames.length - 1] || realms[realms.length - 1];
              out.nestedRealm = w ? 'had' : 'none';
              if (!w) return el;
              var host = w.document.createElement('div'); w.document.body.appendChild(host);
              var r = host.attachShadow({ mode: 'closed' }); var inner = w.document.createElement('div');
              inner.innerHTML = '<iframe name="nested"></iframe>'; var f = inner.querySelector('iframe'); r.appendChild(inner); return f;
            });
            // a gone frame's attachShadow, DOMParser and adoptNode, kept and used once the frame is gone
            var keep = {};
            var holder = document.createElement('div'); holder.innerHTML = '<iframe></iframe>';
            var firstFrame = holder.firstChild;
            document.body.appendChild(holder);
            var gw = frames[frames.length - 1] || realms[realms.length - 1];
            out.deadRealmHad = gw ? 'had' : 'none';
            if (gw) {
              out.diagLen = frames.length;
              try { gw.document.createElement('iframe'); out.diagCreate = 'made'; } catch (e) { out.diagCreate = 'refused'; }
              try { out.diagFE = String(gw.frameElement && gw.frameElement.outerHTML); } catch (e) { out.diagFE = 'err'; }
              out.diagSelf = gw === window; out.diagHref = String(gw.location.href);
            }
            out.firstGoneAtOnce = !firstFrame.isConnected;
            if (gw) { keep.attach = gw.Element.prototype.attachShadow; keep.Parser = gw.DOMParser; keep.adopt = gw.Document.prototype.adoptNode; }
            await new Promise(function (ok) { setTimeout(ok, 300); });
            tryIt('deadRealm', function () {
              if (!keep.attach) return firstFrame;
              var host = document.createElement('div'); document.body.appendChild(host);
              var r = keep.attach.call(host, { mode: 'closed' });
              var d = new keep.Parser().parseFromString('<iframe name="dead"></iframe>', 'text/html');
              var el = keep.adopt.call(document, d.body.firstChild); r.appendChild(el); return el;
            });
            // an embed with nothing to show makes no frame, so no copy of the script runs in it: only the TOP window's watcher,
            // which the gone frame's attachShadow now tells, can take it out of that closed root (M1 b)
            tryIt('deadRealmWatcher', function () {
              if (!keep.attach) return null;
              var host = document.createElement('div'); document.body.appendChild(host);
              var r = keep.attach.call(host, { mode: 'closed' });
              var d = new keep.Parser().parseFromString('<embed name="deadw">', 'text/html');
              var el = keep.adopt.call(document, d.body.firstChild); r.appendChild(el); return el;
            });
            await new Promise(function (ok) { setTimeout(ok, 800); });
            Object.keys(kept).forEach(function (k) {
              var el = kept[k];
              out[k] = el === 'gone at once' ? 'gone' : (el ? (el.isConnected ? 'stayed' : 'gone') : (out[k] || 'none made'));
            });
            out.framesLen = frames.length;
            out.named = ['xslt', 'svgf', 'range', 'dsdp', 'adopt', 'tmpl', 'xhtml', 'outer', 'outerf', 'nested', 'dead'].filter(function (n) {
              return window.open('', n) !== null;
            }).join(',');
            return out;
            """)
        print("FIX ATTACKS:", got)
        let cases = ["xslt", "svgForeign", "svgForeignClosed", "objectClone", "embedClone", "range", "adopt", "template",
                     "xhtml", "outer", "customized", "nested", "deadRealm", "deadRealmWatcher"]
        for key in cases {
            XCTAssertNotEqual(got[key] as? String, "stayed", "\(key): \(got)")
            XCTAssertNotNil(got[key], "\(key) was tried: \(got)")
        }
        // the ones every WebKit can make, made and gone (the test is not passing on a frame never made)
        for key in ["xslt", "svgForeign", "svgForeignClosed", "objectClone", "embedClone", "range", "adopt", "template", "xhtml",
                    "outer", "nested", "deadRealm"] {
            XCTAssertEqual(got[key] as? String, "gone", "\(key): \(got)")
        }
        XCTAssertEqual(got["framesLen"] as? Int, 0, "\(got)")
        XCTAssertEqual(got["named"] as? String, "", "\(got)")
        // no frame's first window, with its untouched built-ins, can be had through a mutation event
        XCTAssertEqual(got["deadRealmHad"] as? String, "none", "\(got)")
        XCTAssertEqual(got["nestedRealm"] as? String, "none", "\(got)")
        XCTAssertEqual(got["mutationHeard"] as? Int, 0, "\(got)")
    }

    /// M1 b, by itself: a frame's attachShadow kept after the frame is gone (here handed over by a test script that runs
    /// after the guard in the frame, as the review's page took it) still has a LIVE watcher, the top window's, so what is
    /// put in a closed root it made is taken out. An embed with nothing to show makes no frame, so no copy of the script in
    /// a frame can be what takes it out.
    func testAGoneFramesAttachShadowStillHasALiveWatcher() {
        // before the guard (a frame's scripts after it never run: the guard has already taken the frame out), it keeps the
        // frame's prototypes, whose attachShadow the guard then replaces with its own
        let stash = "if (window !== top) { try { top.__stash = { E: Element.prototype, Parser: DOMParser, D: Document.prototype }; } catch (e) {} }"
        let view = page({ config in
            config.userContentController.addUserScript(WKUserScript(source: stash, injectionTime: .atDocumentStart, forMainFrameOnly: false))
            WebHostController.blockWebRTC(config)
        }, head: Self.csp, appFrames: true)
        let got = js(view, """
            var out = {};
            var d = document.createElement('div'); d.innerHTML = '<iframe></iframe>'; var f = d.firstChild;
            document.body.appendChild(d);
            await new Promise(function (ok) { setTimeout(ok, 300); });
            out.frameGone = !f.isConnected;
            var st = window.__stash;
            out.stashed = !!st;
            if (!st) return out;
            var keep = { attach: st.E.attachShadow, Parser: st.Parser, adopt: st.D.adoptNode };
            out.wrapper = !/native code/.test(Function.prototype.toString.call(keep.attach));
            var host = document.createElement('div'); document.body.appendChild(host);
            var r = keep.attach.call(host, { mode: 'closed' });
            var p = new keep.Parser().parseFromString('<embed name="deadw"><object name="deado"></object>', 'text/html');
            var e1 = keep.adopt.call(document, p.body.firstChild), e2 = keep.adopt.call(document, p.body.lastChild);
            r.appendChild(e1); r.appendChild(e2);
            await new Promise(function (ok) { setTimeout(ok, 300); });
            out.embed = e1.isConnected ? 'stayed' : 'gone';
            out.object = e2.isConnected ? 'stayed' : 'gone';
            return out;
            """)
        XCTAssertEqual(got["frameGone"] as? Bool, true, "\(got)")
        XCTAssertEqual(got["stashed"] as? Bool, true, "the test's own script ran in the frame: \(got)")
        XCTAssertEqual(got["wrapper"] as? Bool, true, "what was kept is the guard's attachShadow: \(got)")
        XCTAssertEqual(got["embed"] as? String, "gone", "\(got)")
        XCTAssertEqual(got["object"] as? String, "gone", "\(got)")
    }

    /// The native side (M1 c): a request for a new window, which a link or form with a target makes too, is refused by the
    /// app's own WKUIDelegate. A page with none of the scripts, so window.open reaches it.
    func testTheAppRefusesANewWindow() {
        let host = WebHostController()
        XCTAssertTrue(host.responds(to: #selector(WKUIDelegate.webView(_:createWebViewWith:for:windowFeatures:))),
                      "the app answers createWebViewWith itself, not by WebKit's default")
        let view = page { _ in }
        view.uiDelegate = host
        let got = js(view, """
            var out = {};
            out.blank = window.open('about:blank') ? 'window' : 'null';
            out.named = window.open('', 'newone') ? 'window' : 'null';
            return out;
            """)
        XCTAssertEqual(got["blank"] as? String, "null", "\(got)")
        XCTAssertEqual(got["named"] as? String, "null", "\(got)")
        withExtendedLifetime(host) {}
    }

    /// A frame that loads something (srcdoc, src=) has a first window no document-start script ever reaches, and read in the
    /// next statement (`frames[n]`) its untouched attachShadow made a closed root no watcher sees, in which a frame the page
    /// policy refused stayed for good (the fix's red team). Now every way of putting nodes in the page takes such a frame out
    /// before it returns, so no first window can be had, by any of them, with the app's page policy or none.
    func testNoFramesFirstWindowCanBeHad() {
        let appPolicy = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self'; script-src 'self'; object-src 'none'; frame-src 'none'\">"
        for head in [appPolicy, ""] {
            let got = js(page({ WebHostController.blockWebRTC($0) }, head: head, appFrames: true), """
                var out = {};
                function box() { var d = document.createElement('div'); document.body.appendChild(d); return d; }
                function frag(h) { var t = document.createElement('template'); t.innerHTML = h; return t.content; }
                var ways = {
                  appendChild: function (h) { var d = document.createElement('div'); d.innerHTML = h; document.body.appendChild(d); },
                  insertBefore: function (h) { document.body.insertBefore(frag(h), document.body.firstChild); },
                  replaceChild: function (h) { var d = box(), p = document.createElement('p'); d.appendChild(p); d.replaceChild(frag(h), p); },
                  innerHTML: function (h) { box().innerHTML = h; },
                  outerHTML: function (h) { var d = box(), p = document.createElement('p'); d.appendChild(p); p.outerHTML = h; },
                  insertAdjacentHTML: function (h) { box().insertAdjacentHTML('beforeend', h); },
                  insertAdjacentElement: function (h) { box().insertAdjacentElement('afterbegin', frag(h).firstChild); },
                  append: function (h) { box().append(frag(h)); },
                  prepend: function (h) { box().prepend(frag(h)); },
                  before: function (h) { var d = box(), p = document.createElement('p'); d.appendChild(p); p.before(frag(h)); },
                  after: function (h) { var d = box(), p = document.createElement('p'); d.appendChild(p); p.after(frag(h)); },
                  replaceWith: function (h) { var d = box(), p = document.createElement('p'); d.appendChild(p); p.replaceWith(frag(h)); },
                  replaceChildren: function (h) { box().replaceChildren(frag(h)); },
                  textAfter: function (h) { var d = box(), t = document.createTextNode('x'); d.appendChild(t); t.after(frag(h)); },
                  range: function (h) { var d = box(); var r = document.createRange(); r.selectNodeContents(d); r.insertNode(frag(h)); },
                  surround: function (h) { var d = box(); d.textContent = 'x'; var r = document.createRange(); r.selectNodeContents(d); var f = frag(h).firstChild; r.surroundContents(f); },
                  moveBefore: function (h) { var d = box(), src = document.createElement('div'); src.appendChild(frag(h)); document.body.appendChild(src); },
                  execCommand: function (h) {
                    var d = box(); d.contentEditable = 'true'; d.focus();
                    var r = document.createRange(); r.selectNodeContents(d); var s = getSelection(); s.removeAllRanges(); s.addRange(r);
                    document.execCommand('insertHTML', false, h);
                  },
                  body: function (h) { var b = document.createElement('body'); b.innerHTML = '<p>new body</p>' + h; document.body = b; }
                };
                var markup = { srcdoc: '<iframe srcdoc="<p>x</p>"></iframe>', src: '<iframe src="nowhere-404.html"></iframe>',
                               object: '<object type="text/html" data="x.html"></object>' };
                Object.keys(ways).forEach(function (way) {
                  Object.keys(markup).forEach(function (m) {
                    var key = way + '-' + m;
                    try {
                      ways[way](markup[m]);
                      var w = frames[frames.length - 1];
                      out[key] = w ? 'had' : 'none';
                    } catch (e) { out[key] = 'threw ' + e.message; }
                  });
                });
                out.had = Object.keys(out).filter(function (k) { return out[k] === 'had'; }).join(',');
                out.defined = (function () { try { customElements.define('x-y', class extends HTMLElement {}); return 'yes'; } catch (e) { return 'refused'; } })();
                await new Promise(function (ok) { setTimeout(ok, 300); });
                out.framesLater = frames.length;
                out.newBody = document.body.textContent.indexOf('new body') >= 0;
                return out;
                """)
            print("FIRST WINDOW (\(head.prefix(60))):", got)
            XCTAssertEqual(got["had"] as? String, "", "a first window was had with \(head.isEmpty ? "no page policy" : "the app's page policy"): \(got)")
            XCTAssertEqual(got["defined"] as? String, "refused", "\(got)")
            XCTAssertEqual(got["framesLater"] as? Int, 0, "\(got)")
            XCTAssertEqual(got["newBody"] as? Bool, true, "the page went on working: \(got)")
        }
    }

    /// The app's own refusal of a frame's navigation takes the frame out from inside (`takeOutFrame`, in the app's script
    /// world), wherever it is: here a srcdoc frame and a page-policy-free src= frame in a closed shadow root, in a page with
    /// none of the scripts, so nothing else could take them out.
    func testRefusingAFramesNavigationTakesItOut() {
        let got = js(page({ _ in }, appFrames: true), """
            var out = {}, kept = [];
            ['<iframe srcdoc="<p>x</p>"></iframe>', '<iframe src="nowhere-404.html"></iframe>', '<object type="text/html" data="x.html"></object>'].forEach(function (h) {
              var host = document.createElement('div'); document.body.appendChild(host);
              var r = host.attachShadow({ mode: 'closed' }), d = document.createElement('div'); d.innerHTML = h;
              kept.push(d.firstChild); r.appendChild(d);
            });
            // the page's own tampering with frameElement on the frame's window changes nothing in the app's script world
            await new Promise(function (ok) { setTimeout(ok, 1500); });
            out.left = kept.filter(function (el) { return el.isConnected; }).length;
            return out;
            """)
        XCTAssertEqual(got["left"] as? Int, 0, "\(got)")
    }
}
