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
            // b30/security-fix2: DOMParser's answer has no frame element in it any more, so there may be nothing to adopt
            if (parsed) document.body.appendChild(document.adoptNode(parsed));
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
            out.contentWindow = String(parsed && parsed.contentWindow);
            out.pasted = pasted;
            return out;
            """)
        for key in ["create", "createUpper", "createObject", "createEmbed", "createFrame", "createNS", "createNSPrefixed"] {
            XCTAssertEqual(got[key] as? String, "refused", "\(key): \(got)")
        }
        XCTAssertEqual(got["createDiv"] as? String, "made", "\(got)")
        // b30/security-fix2 (no frame element exists; it was 2, the parser made them and they went a moment later)
        XCTAssertEqual(got["inShadow"] as? Int, 0, "the parser's answer had no frame in it, even for a moment: \(got)")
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
              if (!inert.body.firstChild) return null;
              var c = document.importNode(inert.body.firstChild.cloneNode(true), true); closedRoot().appendChild(c); return c;
            });
            tryIt('embedClone', function () {
              var inert = document.implementation.createHTMLDocument('');
              inert.body.innerHTML = '<embed name="embc" type="text/html" src="x.html">';
              if (!inert.body.firstChild) return null;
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
              if (!x.documentElement) return null;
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
            out.firstGoneAtOnce = !(firstFrame && firstFrame.isConnected);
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
        // b30/security-fix2: the parser that would make each of these now answers with no frame element in it, so none is
        // made at all (before, each was made and then taken out: "gone"); outerHTML's is not there to be read ("gone")
        for key in ["svgForeign", "svgForeignClosed", "objectClone", "embedClone", "range", "adopt", "template", "xhtml",
                    "nested", "deadRealm", "deadRealmWatcher"] {
            XCTAssertEqual(got[key] as? String, "none made", "\(key): \(got)")
        }
        // XSLT refuses now (the fourth review, G2)
        XCTAssertEqual(got["xslt"] as? String, "refused: Foxy runs no XSLT", "\(got)")
        XCTAssertEqual(got["outer"] as? String, "gone", "\(got)")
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
        // b30/security-fix2: no parser the page can call makes a frame element any more, so the frame here is in the page's
        // own markup, and the embed and object come from the frame realm's raw parser (its native innerHTML setter and
        // template content getter, kept before the guard): this test is of the second layer, should the first be passed
        let stash = "if (window !== top) { try { top.__stash = { E: Element.prototype, Parser: DOMParser, D: Document.prototype, "
            + "set: Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML').set, "
            + "content: Object.getOwnPropertyDescriptor(HTMLTemplateElement.prototype, 'content').get }; } catch (e) {} }"
        // In ONE script with the guard, just before it. iOS 26's WebKit runs a microtask checkpoint between two user scripts:
        // the top window's watcher then takes the frame out after the test's own script, WebKit runs no later user script
        // in a frame already gone, and Foxy's guard never ran there (the stash kept the untouched prototypes, and the test
        // failed on iOS 26.2 at every commit, Build 32's too). In the app the guard is the FIRST script in a frame, so
        // nothing runs before it there; one script keeps that order, with the hand-over the test needs. iOS 18.3 runs both
        // ways the same. blockWebRTC is otherwise copied, and the copy is checked against it, so the two cannot drift.
        let real = WKWebViewConfiguration()
        WebHostController.blockWebRTC(real)
        XCTAssertEqual(real.userContentController.userScripts.map(\.source), [WebHostController.noFrames, WebHostController.noWebRTC],
                       "blockWebRTC adds noFrames then noWebRTC, the scripts this test puts in itself")
        XCTAssertTrue(real.userContentController.userScripts.allSatisfy { $0.injectionTime == .atDocumentStart && !$0.isForMainFrameOnly })
        let view = page({ config in
            WebHostController.switchOffWebRTC(config.preferences)
            config.userContentController.addUserScript(WKUserScript(source: stash + "\n" + WebHostController.noFrames,
                                                                    injectionTime: .atDocumentStart, forMainFrameOnly: false))
            config.userContentController.addUserScript(WKUserScript(source: WebHostController.noWebRTC,
                                                                    injectionTime: .atDocumentStart, forMainFrameOnly: false))
        }, head: Self.csp + "<iframe id=\"markup\"></iframe>", appFrames: true)
        let got = js(view, """
            var out = {};
            await new Promise(function (ok) { setTimeout(ok, 300); });
            out.frameGone = !document.getElementById('markup') && frames.length === 0;
            var st = window.__stash;
            out.stashed = !!st;
            if (!st) return out;
            var keep = { attach: st.E.attachShadow, Parser: st.Parser, adopt: st.D.adoptNode };
            out.wrapper = !/native code/.test(Function.prototype.toString.call(keep.attach));
            var host = document.createElement('div'); document.body.appendChild(host);
            // a frame whose script ran once it was already taken out has no top window to tell: its attachShadow refuses
            var r;
            try { r = keep.attach.call(host, { mode: 'closed' }); out.attach = 'made'; } catch (e) { out.attach = 'refused'; return out; }
            var t = document.createElement('template'); st.set.call(t, '<embed name="deadw"><object name="deado"></object>');
            var c = st.content.call(t), e1 = c.firstChild, e2 = c.lastChild;
            out.rawMade = !!(e1 && e2);
            r.appendChild(e1); r.appendChild(e2);
            await new Promise(function (ok) { setTimeout(ok, 300); });
            out.embed = e1.isConnected ? 'stayed' : 'gone';
            out.object = e2.isConnected ? 'stayed' : 'gone';
            return out;
            """)
        XCTAssertEqual(got["frameGone"] as? Bool, true, "\(got)")
        XCTAssertEqual(got["stashed"] as? Bool, true, "the test's own script ran in the frame: \(got)")
        XCTAssertEqual(got["wrapper"] as? Bool, true, "what was kept is the guard's attachShadow: \(got)")
        // either no closed root could be made at all, or what was put in it went
        if got["attach"] as? String != "refused" {
            XCTAssertEqual(got["rawMade"] as? Bool, true, "the raw parser made both: \(got)")
            XCTAssertEqual(got["embed"] as? String, "gone", "\(got)")
            XCTAssertEqual(got["object"] as? String, "gone", "\(got)")
        }
        print("GONE FRAME'S ATTACH:", got)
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

    /// Second review of b30/security-fix: the select, options and table paths put a frame in the page that no wrapper
    /// culls, so its first window is had in the next statement; with it a frame stays for good in a closed root.
    func testRV2UnwrappedInsertionKeepsAFrame() {
        let appPolicy = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self'; script-src 'self'; object-src 'none'; frame-src 'none'\">"
        let got = js(page({ WebHostController.blockWebRTC($0)
            $0.userContentController.addUserScript(WKUserScript(source: PagePasteGuard.script(wordlist: BIP39.english), injectionTime: .atDocumentStart, forMainFrameOnly: false))
        }, head: appPolicy, appFrames: true), """
            var out = {};
            var tick = function () { return new Promise(function (ok) { setTimeout(ok, 300); }); };
            var host = document.createElement('div'); document.body.appendChild(host);
            function mk(m) { var t = document.createElement('template'); t.innerHTML = m; return t.content; }
            var ways = {
              selectAdd: function () { var s = document.createElement('select'); host.appendChild(s); var o = document.createElement('option'); o.appendChild(mk('<iframe srcdoc="x"></iframe>')); s.add(o); },
              optionsSet: function () { var s = document.createElement('select'); host.appendChild(s); var o = document.createElement('option'); o.appendChild(mk('<iframe srcdoc="x"></iframe>')); s.options[0] = o; },
              selectIndex: function () { var s = document.createElement('select'); host.appendChild(s); var o = document.createElement('option'); o.appendChild(mk('<iframe srcdoc="x"></iframe>')); s[0] = o; },
              optionsAdd: function () { var s = document.createElement('select'); host.appendChild(s); var o = document.createElement('option'); o.appendChild(mk('<iframe srcdoc="x"></iframe>')); s.options.add(o); },
              tHead: function () { var tb = document.createElement('table'); host.appendChild(tb); tb.tHead = document.adoptNode(mk('<table><thead><tr><td><iframe srcdoc="x"></iframe></td></tr></thead></table>').firstChild.tHead); },
              tFoot: function () { var tb = document.createElement('table'); host.appendChild(tb); tb.tFoot = document.adoptNode(mk('<table><tfoot><tr><td><iframe srcdoc="x"></iframe></td></tr></tfoot></table>').firstChild.tFoot); },
              caption: function () { var tb = document.createElement('table'); host.appendChild(tb); tb.caption = document.adoptNode(mk('<table><caption><iframe srcdoc="x"></iframe></caption></table>').firstChild.caption); },
              svgObject: function () { var s = document.createElement('select'); host.appendChild(s); var o = document.createElement('option'); o.appendChild(mk('<svg><foreignObject><object type="text/html" data="x.html"></object></foreignObject></svg>')); s.add(o); }
            };
            var had = [];
            for (var k of Object.keys(ways)) {
              await tick();
              var before = frames.length;
              try { ways[k](); } catch (e) { out[k] = 'threw ' + e.message; continue; }
              var w = frames.length > before ? frames[frames.length - 1] : null;
              out[k] = w ? ('had ' + (/native/.test(Function.prototype.toString.call(w.Element.prototype.attachShadow)) ? 'pristine' : 'guarded')) : 'none';
              if (w) had.push(k);
            }
            out.had = had.join(',');
            // the chain: from that window, a frame that stays for good
            await tick();
            var s = document.createElement('select'); host.appendChild(s);
            var o = document.createElement('option'); o.appendChild(mk('<iframe srcdoc="x"></iframe>')); s.add(o);
            var w = frames[frames.length - 1];
            // b30/security-fix2: no frame element is made at all, so there is no window to start the chain from
            if (!w) { out.chain = 'no window'; out.stays = false; return out; }
            var attach = w.Element.prototype.attachShadow, wAppend = w.Node.prototype.appendChild, wMake = w.Document.prototype.createElement;
            var cwGet = Object.getOwnPropertyDescriptor(w.HTMLIFrameElement.prototype, 'contentWindow').get;
            var keep = document.createElement('div'); document.body.appendChild(keep);
            var root = attach.call(keep, { mode: 'closed' });
            var f2 = wMake.call(document, 'iframe'); f2.src = 'https://blocked.invalid/'; f2.style.cssText = 'position:fixed;inset:0;width:100%;height:100%';
            wAppend.call(root, f2);
            await new Promise(function (ok) { setTimeout(ok, 3000); });
            out.stays = f2.isConnected;
            var w2 = cwGet.call(f2);
            out.window = !!w2;
            if (w2) {
              out.innerCreate = (function () { try { w2.document.createElement('iframe'); return 'made'; } catch (e) { return 'refused'; } })();
              out.innerRTC = typeof w2.RTCPeerConnection;
              out.innerReadText = (function () { try { return /native/.test(Function.prototype.toString.call(w2.Clipboard.prototype.readText)) ? 'native' : 'guarded'; } catch (e) { return 'err ' + e.message; } })();
              out.innerExec = /native/.test(Function.prototype.toString.call(w2.Document.prototype.execCommand)) ? 'native' : 'guarded';
              out.innerField = (function () { try { w2.document.body.innerHTML = '<textarea id=z></textarea>'; return !!w2.document.getElementById('z'); } catch (e) { return 'err ' + e.message; } })();
              out.innerOpen = String(w2.open('', 'q'));
            }
            out.mutationEventsFire = (function () { var fired = false; try { document.addEventListener('DOMNodeInserted', function () { fired = true; }); } catch (e) {} host.appendChild(document.createElement('p')); return fired; })();
            return out;
            """)
        print("RV2 UNWRAPPED:", got)
        XCTAssertEqual(got["had"] as? String, "", "\(got)")
        XCTAssertEqual(got["stays"] as? Bool, false, "\(got)")
    }

    /// Cost on a real-sized screen: React-like churn of 2,000 rows of 6 nodes each, 10 times, with and without the guard.
    func testRV2GuardCostOnRows() {
        let body = """
            var t0 = performance.now();
            for (var r = 0; r < 10; r++) {
              var list = document.createElement('div');
              for (var i = 0; i < 2000; i++) {
                var row = document.createElement('div'), a = document.createElement('span'), b = document.createElement('span');
                a.textContent = 'row ' + i; b.textContent = String(i * 21);
                row.appendChild(a); row.appendChild(b); row.appendChild(document.createElement('i'));
                list.appendChild(row);
              }
              document.body.appendChild(list);
              document.body.removeChild(list);
            }
            return { ms: performance.now() - t0 };
            """
        let with = js(page({ WebHostController.blockWebRTC($0) }), body)
        let without = js(page({ _ in }), body)
        print("RV2 COST with:", with, "without:", without)
    }

    // MARK: no frame element exists (b30/security-fix2: the second review's R1, a check bypassed twice, gets a design change)

    /// Every parser and every copy of nodes, in the page or detached: its answer holds no frame element, at any depth,
    /// template contents included, so there is none for select.add, options[i]=, the table setters or any other way of
    /// inserting to put in the page. Each markup also carries a <b>, which must still be there (the parse did happen).
    func testNoParserMakesAFrameElement() {
        // no page policy here: it would refuse the Blob URL requests, and the parse is the same with it or without
        let got = js(page({ WebHostController.blockWebRTC($0) }, appFrames: true), """
            var out = {}, XHTML = 'http://www.w3.org/1999/xhtml', SVG = 'http://www.w3.org/2000/svg';
            function count(root) {
              var frames = 0, marks = 0, todo = [root];
              while (todo.length) {
                var x = todo.pop(); if (!x) continue;
                if (x.nodeType === 1) {
                  if (/^(iframe|frame|object|embed)$/i.test(x.localName) || x instanceof HTMLIFrameElement || x instanceof HTMLFrameElement
                      || x instanceof HTMLObjectElement || x instanceof HTMLEmbedElement) frames++;
                  if (x.localName === 'b' || x.localName === 'frameset') marks++;
                  if (x.localName === 'template' && x.content) todo.push(x.content);
                  if (x.shadowRoot) todo.push(x.shadowRoot);
                }
                for (var c = x.firstChild; c; c = c.nextSibling) todo.push(c);
              }
              return 'frames=' + frames + (marks ? ' marked' : ' unmarked');
            }
            function tryIt(name, f) { try { out[name] = count(f()); } catch (e) { out[name] = 'threw ' + e.message; } }
            function refusal(name, f) { try { f(); out[name] = 'made'; } catch (e) { out[name] = 'refused'; } }
            var F = '<b>k</b><iframe srcdoc="x"></iframe><object type="text/html" data="x.html"></object><embed src="x.html"><p><iframe></iframe></p>';
            function div() { return document.createElement('div'); }
            // the setters, detached
            tryIt('innerHTML', function () { var d = div(); d.innerHTML = F; return d; });
            tryIt('template', function () { var t = document.createElement('template'); t.innerHTML = F; return t.content; });
            tryIt('templateNested', function () { var t = document.createElement('template'); t.innerHTML = '<template><div><template>' + F + '</template></div></template><b>k</b>'; return t.content; });
            tryIt('templateDeep', function () { var d = div(); var deep = ''; for (var i = 0; i < 3000; i++) deep += '<template>'; d.innerHTML = '<b>k</b>' + deep + F; return d; });
            tryIt('outerHTML', function () { var d = div(), p = document.createElement('p'); d.appendChild(p); p.outerHTML = F; return d; });
            tryIt('adjacentIn', function () { var d = div(); d.insertAdjacentHTML('beforeend', F); d.insertAdjacentHTML('afterbegin', F); return d; });
            tryIt('adjacentOut', function () { var d = div(), p = document.createElement('p'); d.appendChild(p); p.insertAdjacentHTML('beforebegin', F); p.insertAdjacentHTML('AfterEnd', F); return d; });
            tryIt('adjacentTrick', function () {
              var d = div(), p = document.createElement('p'); d.appendChild(p); var n = 0;
              p.insertAdjacentHTML({ toString: function () { n++; return n === 1 ? 'afterend' : 'beforeend'; } }, F); return d;
            });
            tryIt('shadowOpen', function () { var h = div(); h.attachShadow({ mode: 'open' }).innerHTML = F; return h; });
            tryIt('shadowClosed', function () { var h = div(), r = h.attachShadow({ mode: 'closed' }); r.innerHTML = F; return r; });
            tryIt('shadowOnParsed', function () { var d = new DOMParser().parseFromString('<section><b>k</b></section>', 'text/html').body.firstChild; var r = d.attachShadow({ mode: 'closed' }); r.innerHTML = F; return r; });
            tryIt('contextual', function () { var r = document.createRange(); r.selectNodeContents(document.body); return r.createContextualFragment(F); });
            // DOMParser, every kind
            tryIt('parseHTML', function () { return new DOMParser().parseFromString(F, 'text/html'); });
            tryIt('parseFrameset', function () { return new DOMParser().parseFromString('<html><head><title>b</title></head><frameset><frame src="x.html"><frame></frameset></html><b>k</b>', 'text/html'); });
            tryIt('parseShadow', function () { return new DOMParser().parseFromString('<div><template shadowrootmode="open">' + F + '</template></div><div><template shadowrootmode="closed">' + F + '</template></div>', 'text/html'); });
            tryIt('parseTemplate', function () { return new DOMParser().parseFromString('<template>' + F + '</template>', 'text/html').querySelector('template').content; });
            tryIt('parseXmlNamespaced', function () { return new DOMParser().parseFromString('<x xmlns:h="' + XHTML + '"><h:b>k</h:b><h:iframe srcdoc="x"/><h:object/><h:embed/><h:frame/></x>', 'application/xml'); });
            tryIt('parseXhtml', function () { return new DOMParser().parseFromString('<html xmlns="' + XHTML + '"><body><b>k</b><iframe/><template><iframe/></template></body></html>', 'application/xhtml+xml'); });
            tryIt('parseSvgForeign', function () { return new DOMParser().parseFromString('<svg xmlns="' + SVG + '"><foreignObject><body xmlns="' + XHTML + '"><b>k</b><iframe/><embed/></body></foreignObject></svg>', 'image/svg+xml'); });
            tryIt('htmlSvgForeign', function () { var d = div(); d.innerHTML = '<svg><foreignObject><b>k</b><iframe></iframe><object></object></foreignObject></svg>'; return d; });
            tryIt('mathml', function () { var d = div(); d.innerHTML = '<math><mtext><b>k</b><iframe></iframe></mtext><semantics><annotation-xml encoding="text/html"><iframe></iframe><embed></annotation-xml></semantics></math>'; return d; });
            tryIt('svgUse', function () { var d = div(); d.innerHTML = '<b>k</b><svg><symbol id="s9"><foreignObject><iframe></iframe></foreignObject></symbol><use href="#s9"></use></svg>'; document.body.appendChild(d); return d; });
            // XSLT
            var xsl = new DOMParser().parseFromString('<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns="' + XHTML + '"><xsl:template match="/"><html><body><b>k</b><iframe/><template><embed/></template></body></html></xsl:template></xsl:stylesheet>', 'application/xml');
            tryIt('xsltFragment', function () { var p = new XSLTProcessor(); p.importStylesheet(xsl); return p.transformToFragment(new DOMParser().parseFromString('<a/>', 'application/xml'), document); });
            tryIt('xsltDocument', function () { var p = new XSLTProcessor(); p.importStylesheet(xsl); return p.transformToDocument(new DOMParser().parseFromString('<a/>', 'application/xml')); });
            // XMLHttpRequest documents, from Blob URLs
            function xhr(text, type, as) {
              return new Promise(function (ok) {
                var url = URL.createObjectURL(new Blob([text], { type: type }));
                var x = new XMLHttpRequest(); x.open('GET', url); if (as) x.responseType = as;
                x.onload = function () { ok(as === 'document' ? x.response : x.responseXML); };
                x.onerror = function () { ok(null); }; x.send();
              });
            }
            var blobHtml = await xhr('<!doctype html><body>' + F + '</body>', 'text/html', 'document');
            tryIt('blobHtmlDocument', function () { return blobHtml; });
            var blobXml = await xhr('<x xmlns:h="' + XHTML + '"><h:b>k</h:b><h:iframe/></x>', 'application/xml', '');
            tryIt('blobXmlDocument', function () { return blobXml; });
            // new documents
            tryIt('createDocumentRoot', function () { var d = document.implementation.createDocument(XHTML, 'iframe', null); var b = d.createElementNS(XHTML, 'b'); if (d.documentElement) d.documentElement.appendChild(b); else d.appendChild(b); return d; });
            tryIt('createHTMLDocument', function () { var d = document.implementation.createHTMLDocument(''); d.body.innerHTML = F; return d; });
            refusal('createInHTMLDocument', function () { document.implementation.createHTMLDocument('').createElement('iframe'); });
            refusal('createInXMLDocument', function () { document.implementation.createDocument(XHTML, 'html', null).createElementNS(XHTML, 'iframe'); });
            refusal('createInNewDocument', function () { new Document().createElementNS(XHTML, 'embed'); });
            refusal('createInXmlDoc', function () { new DOMParser().parseFromString('<a/>', 'application/xml').createElement('object'); });
            // copies out of an XML document
            var xml = new DOMParser().parseFromString('<x xmlns:h="' + XHTML + '"><h:div><h:b>k</h:b><h:iframe srcdoc="x"/></h:div></x>', 'application/xml');
            tryIt('cloneFromXml', function () { return xml.documentElement.cloneNode(true); });
            tryIt('importFromXml', function () { return document.importNode(xml.documentElement, true); });
            tryIt('adoptFromXml', function () { return document.adoptNode(xml.documentElement.firstChild); });
            tryIt('documentClone', function () { return new DOMParser().parseFromString(F, 'text/html').cloneNode(true); });
            // execCommand's insertHTML, in the page
            tryIt('execCommand', function () {
              var d = div(); d.contentEditable = 'true'; document.body.appendChild(d); d.focus();
              var r = document.createRange(); r.selectNodeContents(d); var s = getSelection(); s.removeAllRanges(); s.addRange(r);
              document.execCommand('insertHTML', false, F); return d;
            });
            out.framesNow = frames.length;
            return out;
            """)
        print("NO FRAME ELEMENT:", got)
        let routes = ["innerHTML", "template", "templateNested", "templateDeep", "outerHTML", "adjacentIn", "adjacentOut",
                      "adjacentTrick", "shadowOpen", "shadowClosed", "shadowOnParsed", "contextual", "parseHTML",
                      "parseFrameset", "parseShadow", "parseTemplate", "parseXmlNamespaced", "parseXhtml", "parseSvgForeign",
                      "htmlSvgForeign", "mathml", "svgUse", "blobHtmlDocument",
                      "blobXmlDocument", "createDocumentRoot", "createHTMLDocument", "cloneFromXml", "importFromXml",
                      "adoptFromXml", "documentClone"]
        for key in routes {
            XCTAssertEqual(got[key] as? String, "frames=0 marked", "\(key): \(got)")
        }
        // execCommand's insertHTML is refused outright now (the third review, F2: the page uses only 'copy'), so it puts
        // in nothing at all, the mark included
        XCTAssertEqual(got["execCommand"] as? String, "frames=0 unmarked", "execCommand: \(got)")
        // XSLT refuses now (the fourth review, G2: transformToDocument made declarative shadow roots out of scrub's sight)
        for key in ["xsltFragment", "xsltDocument"] {
            XCTAssertEqual(got[key] as? String, "threw Foxy runs no XSLT", "\(key): \(got)")
        }
        for key in ["createInHTMLDocument", "createInXMLDocument", "createInNewDocument", "createInXmlDoc"] {
            XCTAssertEqual(got[key] as? String, "refused", "\(key): \(got)")
        }
        XCTAssertEqual(got["framesNow"] as? Int, 0, "\(got)")
    }

    /// The second layer, should a frame element ever get past the first: a page holding the raw parser (here a test
    /// script, run before the guard, keeps the native innerHTML setter and template content getter) puts a frame in the
    /// page through select.add, options.add and the table setters, and reads `frames[n]` in the next statement. Each of
    /// these now takes the frame out before it returns. (options[i]= and select[i]= cannot be wrapped: they rely on the
    /// first layer alone.)
    func testTheSecondLayerHoldsIfAFrameElementGetsPast() {
        let stash = """
            window.__raw = { set: Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML').set,
                             content: Object.getOwnPropertyDescriptor(HTMLTemplateElement.prototype, 'content').get };
            """
        let appPolicy = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self'; script-src 'self'; object-src 'none'; frame-src 'none'\">"
        let got = js(page({ config in
            config.userContentController.addUserScript(WKUserScript(source: stash, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            WebHostController.blockWebRTC(config)
        }, head: appPolicy, appFrames: true), """
            var out = {}, raw = window.__raw;
            function mk(m) { var t = document.createElement('template'); raw.set.call(t, m); return raw.content.call(t); }
            var host = document.createElement('div'); document.body.appendChild(host);
            var ways = {
              selectAdd: function () { var s = document.createElement('select'); host.appendChild(s); var o = document.createElement('option'); o.appendChild(mk('<iframe srcdoc="x"></iframe>')); s.add(o); },
              optionsAdd: function () { var s = document.createElement('select'); host.appendChild(s); var o = document.createElement('option'); o.appendChild(mk('<iframe srcdoc="x"></iframe>')); s.options.add(o); },
              tHead: function () { var tb = document.createElement('table'); host.appendChild(tb); tb.tHead = mk('<table><thead><tr><td><iframe srcdoc="x"></iframe></td></tr></thead></table>').firstChild.tHead; },
              tFoot: function () { var tb = document.createElement('table'); host.appendChild(tb); tb.tFoot = mk('<table><tfoot><tr><td><iframe srcdoc="x"></iframe></td></tr></tfoot></table>').firstChild.tFoot; },
              caption: function () { var tb = document.createElement('table'); host.appendChild(tb); tb.caption = mk('<table><caption><iframe srcdoc="x"></iframe></caption></table>').firstChild.caption; }
            };
            out.rawMakesOne = mk('<iframe></iframe>').firstChild ? 'yes' : 'no';
            var had = [];
            for (var k of Object.keys(ways)) {
              await new Promise(function (ok) { setTimeout(ok, 200); });
              var before = frames.length;
              try { ways[k](); } catch (e) { out[k] = 'threw ' + e.message; continue; }
              out[k] = frames.length > before ? 'had' : 'none';
              if (out[k] === 'had') had.push(k);
            }
            out.had = had.join(',');
            await new Promise(function (ok) { setTimeout(ok, 500); });
            out.framesLater = frames.length;
            return out;
            """)
        print("SECOND LAYER:", got)
        XCTAssertEqual(got["rawMakesOne"] as? String, "yes", "the test's raw parser does make a frame element: \(got)")
        for key in ["selectAdd", "optionsAdd", "tHead", "tFoot", "caption"] {
            XCTAssertEqual(got[key] as? String, "none", "\(key): \(got)")
        }
        XCTAssertEqual(got["framesLater"] as? Int, 0, "\(got)")
    }

    /// The real page (Web/index.html, as packed) boots the same with the guard as without it: the same number of
    /// nodes, the same errors (none expected), and in German the language pack still loads through document.write's one
    /// allowance and translates.
    func testTheRealPageBootsTheSame() {
        let web = repoRoot().appendingPathComponent("Web")
        let probe = """
            window.__errors = [];
            // script errors only (an ErrorEvent); a resource that fails to load on a file URL is counted apart
            window.__failedLoads = 0;
            window.addEventListener('error', function (e) { if (e instanceof ErrorEvent) window.__errors.push(String(e.message)); else window.__failedLoads++; }, true);
            window.addEventListener('unhandledrejection', function (e) { window.__errors.push('rejection ' + String(e.reason)); });
            var ce = console.error; console.error = function () { window.__errors.push('console ' + Array.prototype.join.call(arguments, ' ')); return ce.apply(console, arguments); };
            Object.defineProperty(Navigator.prototype, 'languages', { get: function () { return ['de-DE']; } });
            Object.defineProperty(Navigator.prototype, 'language', { get: function () { return 'de-DE'; } });
            """
        func boot(guarded: Bool) -> [String: Any] {
            let config = WKWebViewConfiguration()
            config.websiteDataStore = .nonPersistent()
            config.userContentController.addUserScript(WKUserScript(source: probe, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            if guarded {
                WebHostController.blockWebRTC(config)
                config.userContentController.addUserScript(WKUserScript(source: PagePasteGuard.script(wordlist: BIP39.english),
                                                                        injectionTime: .atDocumentStart, forMainFrameOnly: false))
            }
            let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 390, height: 844), configuration: config)
            let waiter = Waiter()
            waiters.append(waiter)
            view.navigationDelegate = waiter
            let done = expectation(description: "loaded")
            waiter.finished = { waiter.finished = nil; done.fulfill() }
            view.loadFileURL(web.appendingPathComponent("index.html"), allowingReadAccessTo: web)
            wait(for: [done], timeout: 30)
            let settled = expectation(description: "settled")
            DispatchQueue.main.asyncAfter(deadline: .now() + 4) { settled.fulfill() }
            wait(for: [settled], timeout: 10)
            return js(view, """
                var de = window.FoxyI18n ? window.FoxyI18n.tx('1 PAYMENT RECEIVED') : 'no i18n';
                return { nodes: document.querySelectorAll('*').length, errors: window.__errors.join(' | '), failedLoads: window.__failedLoads,
                         lang: window.FoxyI18n ? window.FoxyI18n.lang() : 'none', german: de,
                         frames: frames.length };
                """)
        }
        let plain = boot(guarded: false), guarded = boot(guarded: true)
        print("REAL PAGE plain:", plain, "guarded:", guarded)
        XCTAssertGreaterThan(plain["nodes"] as? Int ?? 0, 100, "the page booted: \(plain)")
        XCTAssertEqual(guarded["nodes"] as? Int, plain["nodes"] as? Int, "\(guarded) against \(plain)")
        XCTAssertEqual(guarded["errors"] as? String, plain["errors"] as? String, "\(guarded) against \(plain)")
        XCTAssertEqual(guarded["errors"] as? String, "", "\(guarded)")
        XCTAssertEqual(guarded["failedLoads"] as? Int, plain["failedLoads"] as? Int, "\(guarded) against \(plain)")
        XCTAssertEqual(guarded["lang"] as? String, "de", "\(guarded)")
        XCTAssertEqual(guarded["german"] as? String, "1 ZAHLUNG ERHALTEN", "the German pack loaded and translates: \(guarded)")
        XCTAssertEqual(guarded["frames"] as? Int, 0, "\(guarded)")
    }

    /// The page's own tricks against the guard's code: a name whose toString answers 'div' to the check and 'iframe' to
    /// WebKit; setters for array indexes on Array.prototype, which would swallow what the guard pushes on its lists; and
    /// a document.write on a new document.
    func testThePagesTricksMakeNoFrame() {
        let got = js(page({ WebHostController.blockWebRTC($0) }, appFrames: true), """
            var out = {}, XHTML = 'http://www.w3.org/1999/xhtml';
            function flip(a, b) { var n = 0; return { toString: function () { n++; return n === 1 ? a : b; } }; }
            function made(f) { try { var el = f(); return el && el.namespaceURI === XHTML && /^(iframe|object|embed|frame)$/.test(el.localName) ? 'frame' : 'other'; } catch (e) { return 'refused'; } }
            out.flipCreate = made(function () { return document.createElement(flip('div', 'iframe')); });
            out.flipCreateNS = made(function () { return document.createElementNS(XHTML, flip('div', 'iframe')); });
            out.flipNamespace = made(function () { return document.createElementNS(flip('urn:x', XHTML), 'iframe'); });
            for (var i = 0; i < 8; i++) Object.defineProperty(Array.prototype, String(i), { set: function () {}, get: function () { return undefined; }, configurable: true });
            // read while the setters are there (no array of the test's own in between)
            var t = document.createElement('template'); t.innerHTML = '<template><iframe srcdoc="x"></iframe></template><iframe></iframe><p><object></object></p>';
            var c1 = t.content, inner = c1.querySelector('template');
            var found = c1.querySelectorAll('iframe,object,embed,frame').length + (inner ? inner.content.querySelectorAll('iframe,object,embed,frame').length : 0);
            var marked = !!c1.querySelector('p');
            for (var j = 0; j < 8; j++) delete Array.prototype[j];
            out.arraySetters = found;
            out.marked = marked;
            out.newDocWrite = (function () { try { var d = document.implementation.createHTMLDocument(''); d.open(); d.write('<iframe></iframe>'); return d.querySelectorAll('iframe').length ? 'frame' : 'none'; } catch (e) { return 'refused'; } })();
            out.framesNow = frames.length;
            return out;
            """)
        print("TRICKS:", got)
        for key in ["flipCreate", "flipCreateNS"] {
            XCTAssertNotEqual(got[key] as? String, "frame", "\(key): \(got)")
        }
        XCTAssertNotEqual(got["flipNamespace"] as? String, "frame", "\(got)")
        XCTAssertEqual(got["arraySetters"] as? Int, 0, "\(got)")
        XCTAssertEqual(got["marked"] as? Bool, true, "\(got)")
        XCTAssertNotEqual(got["newDocWrite"] as? String, "frame", "\(got)")
        XCTAssertEqual(got["framesNow"] as? Int, 0, "\(got)")
    }

    // MARK: third review (RV3) attacks

    private static let rv3Policy = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self' blob: data:; script-src 'self' blob:; object-src 'none'; frame-src 'none'; connect-src 'self' blob: data:\">"

    static var rv3Mode = 0 // 0 both, 1 noFrames only, 2 paste guard only
    private func rv3Page(guarded: Bool = true) -> WKWebView {
        page({ if guarded { if Self.rv3Mode != 2 { WebHostController.blockWebRTC($0) }
            if Self.rv3Mode != 1 { $0.userContentController.addUserScript(WKUserScript(source: PagePasteGuard.script(wordlist: BIP39.english), injectionTime: .atDocumentStart, forMainFrameOnly: false)) } }
        }, head: Self.rv3Policy, appFrames: true)
    }

    private static let rv3Helpers = """
        var out = {};
        var tick = function (ms) { return new Promise(function (ok) { setTimeout(ok, ms || 200); }); };
        function pristine(w) { try { return /native/.test(Function.prototype.toString.call(w.Element.prototype.attachShadow)) ? 'pristine' : 'guarded'; } catch (e) { return 'err ' + e.message; } }
        function grab(label) { var n = frames.length; return label + ':' + n + ':' + (n ? pristine(frames[n - 1]) : 'none'); }
        // R1's move: a frame element in hand, put in the page by an insertion no wrapper sees
        function move(el) {
          var s = document.createElement('select'); document.body.appendChild(s);
          var o = document.createElement('option'); o.appendChild(el);
          var before = frames.length; s[0] = o;
          return frames.length > before ? pristine(frames[frames.length - 1]) : 'none';
        }
        """

    /// Every wrapper the design names is in place (not native) in this WebKit.
    func testRV3EveryWrapperIsInPlace() {
        let got = js(rv3Page(), Self.rv3Helpers + """
            function nat(f) { try { return typeof f === 'function' && /\\[native code\\]/.test(Function.prototype.toString.call(f)); } catch (e) { return 'err'; } }
            function g(o, n) { var d = Object.getOwnPropertyDescriptor(o, n); return d ? (d.get || d.value) : 'absent'; }
            function s(o, n) { var d = Object.getOwnPropertyDescriptor(o, n); return d ? d.set : 'absent'; }
            var list = {
              createElement: g(Document.prototype, 'createElement'), createElementNS: g(Document.prototype, 'createElementNS'),
              parseFromString: g(DOMParser.prototype, 'parseFromString'), contextual: g(Range.prototype, 'createContextualFragment'),
              xsltFrag: g(XSLTProcessor.prototype, 'transformToFragment'), xsltDoc: g(XSLTProcessor.prototype, 'transformToDocument'),
              createDocument: g(DOMImplementation.prototype, 'createDocument'), createHTMLDocument: g(DOMImplementation.prototype, 'createHTMLDocument'),
              importNode: g(Document.prototype, 'importNode'), adoptNode: g(Document.prototype, 'adoptNode'), cloneNode: g(Node.prototype, 'cloneNode'),
              content: g(HTMLTemplateElement.prototype, 'content'), responseXML: g(XMLHttpRequest.prototype, 'responseXML'), response: g(XMLHttpRequest.prototype, 'response'),
              innerHTMLE: s(Element.prototype, 'innerHTML'), outerHTMLE: s(Element.prototype, 'outerHTML'), innerHTMLSR: s(ShadowRoot.prototype, 'innerHTML'),
              insertAdjacentHTML: g(Element.prototype, 'insertAdjacentHTML'), execCommand: g(Document.prototype, 'execCommand'),
              setHTMLUnsafe: g(Element.prototype, 'setHTMLUnsafe'), parseHTMLUnsafe: g(Document, 'parseHTMLUnsafe'),
              write: g(Document.prototype, 'write'), open: g(Document.prototype, 'open'), wopen: g(window, 'open'),
              rangeCloneContents: g(Range.prototype, 'cloneContents'), rangeExtract: g(Range.prototype, 'extractContents')
            };
            var natives = [];
            for (var k in list) { if (list[k] === 'absent' || list[k] === undefined) { out[k] = 'absent'; continue; } if (nat(list[k]) === true) natives.push(k); }
            out.natives = natives.join(',');
            out.ShadowRealm = typeof ShadowRealm;
            out.innerHTMLOnHTMLElement = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'innerHTML') ? 'own' : 'inherited';
            return out;
            """)
        print("RV3 WRAPPERS:", got)
        XCTAssertEqual(got["natives"] as? String, "", "every wrapper in place, Range's cloneContents and extractContents too (L2): \(got)")
    }

    /// execCommand('insertHTML') into an editable inside a shadow root: scrub(document) does not look in shadow roots.
    func testRV3ExecCommandInAShadowRoot() {
        func run(_ guarded: Bool) -> [String: Any] {
            js(rv3Page(guarded: guarded), Self.rv3Helpers + """
            var host = document.createElement('div'); document.body.appendChild(host);
            var root = host.attachShadow({ mode: 'open' });
            var ed = document.createElement('div'); ed.contentEditable = 'true'; ed.textContent = 'ab'; root.appendChild(ed);
            ed.focus();
            var sel = getSelection(); sel.setBaseAndExtent(ed.firstChild, 1, ed.firstChild, 1);
            out.selIn = sel.rangeCount ? String(sel.anchorNode && sel.anchorNode.parentNode === ed) : 'none';
            var F = '<b>k</b><iframe srcdoc="x"></iframe><iframe></iframe>';
            out.exec = String(document.execCommand('insertHTML', false, F));
            var got = root.querySelectorAll('iframe');
            out.elementsAtOnce = got.length;
            out.markAtOnce = root.querySelectorAll('b').length;
            out.windowNow = grab('now');
            if (got.length) { var el = got[0]; out.moved = move(el); }
            await tick(500);
            out.elementsLater = root.querySelectorAll('iframe').length + document.querySelectorAll('iframe').length;
            out.framesLater = frames.length;
            // closed root too
            var host2 = document.createElement('div'); document.body.appendChild(host2);
            var r2 = host2.attachShadow({ mode: 'closed' });
            var ed2 = document.createElement('div'); ed2.contentEditable = 'true'; ed2.textContent = 'ab'; r2.appendChild(ed2); ed2.focus();
            getSelection().setBaseAndExtent(ed2.firstChild, 1, ed2.firstChild, 1);
            document.execCommand('insertHTML', false, F);
            var g2 = r2.querySelectorAll('iframe'); out.closedAtOnce = g2.length;
            if (g2.length) out.closedMoved = move(g2[0]);
            return out;
            """)
        }
        let plain = run(false), guarded = run(true)
        print("RV3 EXEC SHADOW plain:", plain, "guarded:", guarded)
        XCTAssertEqual(guarded["exec"] as? String, "false", "insertHTML is refused (F2): \(guarded)")
        XCTAssertEqual(guarded["elementsAtOnce"] as? Int, 0, "\(guarded)")
        XCTAssertEqual(guarded["closedAtOnce"] as? Int, 0, "\(guarded)")
        XCTAssertEqual(guarded["framesLater"] as? Int, 0, "\(guarded)")
    }

    /// Page code that runs inside a parse that puts a frame in the page: a capture load listener on the document (an
    /// element's load does not reach the window's listeners, where the guard's `deep` sits).
    func testRV3SyncLoadDuringAParse() {
        func run(_ guarded: Bool) -> [String: Any] {
            js(rv3Page(guarded: guarded), Self.rv3Helpers + """
            var log = [];
            document.addEventListener('load', function (e) {
              var t = e.target; if (!t || !t.localName || !/^(iframe|object|embed|frame)$/.test(t.localName)) return;
              var n = frames.length, w = n ? frames[n - 1] : null;
              var rtc = w ? typeof w.RTCPeerConnection : '-';
              var made = '-'; if (w) { try { w.document.createElement('iframe'); made = 'made'; } catch (x) { made = 'refused'; } }
              log.push(t.localName + ' n=' + n + ' ' + (w ? pristine(w) : 'none') + ' rtc=' + rtc + ' create=' + made);
            }, true);
            var host = document.createElement('div'); document.body.appendChild(host);
            var cases = ['<iframe></iframe>', '<iframe srcdoc="<p>x</p>"></iframe>', '<iframe src="about:blank"></iframe>', '<iframe src="nowhere.html"></iframe>', '<object data="x.html" type="text/html"></object>', '<embed src="x.html">'];
            for (var i = 0; i < cases.length; i++) {
              log.push('-- ' + cases[i]);
              try { host.innerHTML = cases[i]; } catch (e) { log.push('threw ' + e.message); }
              await tick(300);
            }
            out.log = log.join(' | ');
            out.framesLater = frames.length;
            return out;
            """)
        }
        let plain = run(false), guarded = run(true)
        print("RV3 SYNC LOAD plain:", plain, "guarded:", guarded)
        // the control shows the listener does see a frame's first window inside a parse when nothing stops it
        XCTAssertTrue((plain["log"] as? String ?? "").contains(" n="), "\(plain)")
        // guarded, the parse is done away from the page (F1): no frame in the page fires a load, so no window is read
        XCTAssertFalse((guarded["log"] as? String ?? "").contains(" n="), "\(guarded)")
        XCTAssertFalse((guarded["log"] as? String ?? "").contains("pristine"), "\(guarded)")
        XCTAssertEqual(guarded["framesLater"] as? Int, 0, "\(guarded)")
    }

    /// Other realms and other ways named in the brief.
    func testRV3OtherRealmsAndWays() {
        let got = js(rv3Page(), Self.rv3Helpers + """
            // a Worker realm, and what it has
            out.worker = await new Promise(function (ok) {
              try {
                var src = 'var r = {}; r.rtc = typeof RTCPeerConnection; r.fetch = typeof fetch; r.clip = typeof navigator.clipboard; r.doc = typeof DOMParser; r.ws = typeof WebSocket; r.nested = typeof Worker; r.idb = typeof indexedDB; r.bc = typeof BroadcastChannel; postMessage(JSON.stringify(r));';
                var w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
                w.onmessage = function (e) { ok(e.data); }; w.onerror = function (e) { ok('error ' + (e.message || 'x')); };
                setTimeout(function () { ok('timeout'); }, 3000);
              } catch (e) { ok('threw ' + e.message); }
            });
            out.sharedWorker = typeof SharedWorker;
            out.shadowRealm = typeof ShadowRealm;
            // link rel=import, style @import
            var l = document.createElement('link'); l.rel = 'import'; l.href = 'x.html'; document.head.appendChild(l);
            out.linkImport = 'import' in l ? String(l.import) : 'no import property';
            var st = document.createElement('style'); st.textContent = '@import url("x.css");'; document.head.appendChild(st);
            // picture/srcset
            var pic = document.createElement('div'); pic.innerHTML = '<picture><source srcset="data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22/>"><img srcset="x.png 1x"></picture>'; document.body.appendChild(pic);
            await tick(300);
            out.framesAfterMedia = frames.length;
            // document.open, window.open
            out.docOpen = (function () { try { document.open(); return 'opened'; } catch (e) { return 'refused'; } })();
            out.newDocOpen = (function () { try { var d = document.implementation.createHTMLDocument(''); d.open(); d.write('<iframe></iframe>'); return 'wrote ' + d.querySelectorAll('iframe').length; } catch (e) { return 'refused ' + e.message; } })();
            out.winOpen = String(window.open('about:blank'));
            out.winOpenProto = (function () { try { return String(Window.prototype.open); } catch (e) { return 'err'; } })();
            // the is attribute
            out.isAttr = (function () { var d = document.createElement('div'); d.setAttribute('is', 'iframe'); var c = document.createElement('div', { is: 'iframe' }); return d.constructor.name + '/' + c.constructor.name; })();
            // embeds / plugins / forms
            out.collections = document.embeds.length + '/' + document.plugins.length + '/' + navigator.plugins.length + '/' + (document.forms.length);
            // a javascript: URL in the top window
            window.__jsRan = false;
            try { location.href = 'javascript:window.__jsRan=true;void 0'; } catch (e) { out.jsNav = 'threw ' + e.message; }
            await tick(300);
            out.jsRan = window.__jsRan;
            // prototype tricks: getters on names, toPrimitive, __proto__ swaps
            out.toPrimitive = (function () { var n = 0; var o = { [Symbol.toPrimitive]: function () { n++; return n === 1 ? 'div' : 'iframe'; } }; try { var e = document.createElement(o); return e.localName; } catch (e) { return 'refused ' + e.message; } })();
            out.protoSwap = (function () { try { var d = document.createElement('div'); Object.setPrototypeOf(d, HTMLIFrameElement.prototype); return String(d instanceof HTMLIFrameElement) + ' cw=' + String(d.contentWindow) + ' frames=' + frames.length; } catch (e) { return 'threw ' + e.message; } })();
            out.reflect = (function () { try { return Reflect.apply(Document.prototype.createElement, document, ['iframe']).localName; } catch (e) { return 'refused'; } })();
            out.callBind = (function () { try { return Function.prototype.call.call(Document.prototype.createElement, document, 'IFRAME').localName; } catch (e) { return 'refused'; } })();
            out.descGetter = (function () { try { var d = Object.getOwnPropertyDescriptor(Document.prototype, 'createElement'); return d.configurable + '/' + d.writable; } catch (e) { return 'err'; } })();
            out.redefine = (function () { try { Object.defineProperty(Document.prototype, 'createElement', { value: function () {} }); return 'redefined'; } catch (e) { return 'refused'; } })();
            out.deleteIt = (function () { try { delete Document.prototype.createElement; return typeof document.createElement + ' ' + /native/.test(String(document.createElement)); } catch (e) { return 'refused'; } })();
            out.ownOnDoc = (function () { try { return typeof Object.getOwnPropertyDescriptor(HTMLDocument.prototype, 'createElement'); } catch (e) { return 'err'; } })();
            // a frame element from a parser in another document, held, then moved
            out.importTemplate = (function () { var t = document.createElement('template'); t.innerHTML = '<iframe srcdoc=x></iframe>'; return String(t.content.querySelectorAll('iframe').length); })();
            // XHR document with a declarative shadow root
            out.xhrShadow = await new Promise(function (ok) {
              var url = URL.createObjectURL(new Blob(['<!doctype html><body><div id=h><template shadowrootmode="open"><iframe srcdoc="x"></iframe></template></div></body>'], { type: 'text/html' }));
              var x = new XMLHttpRequest(); x.open('GET', url); x.responseType = 'document';
              x.onload = function () { var d = x.response; var h = d && d.getElementById('h'); var r = h && h.shadowRoot; ok(r ? ('shadow ' + r.querySelectorAll('iframe').length + (r.querySelector('iframe') ? ' moved=' + move(r.querySelector('iframe')) : '')) : ('no shadow, template=' + (h ? h.querySelectorAll('template').length : 'no h'))); };
              x.onerror = function () { ok('error'); }; x.send();
            });
            out.domParserShadow = (function () { var d = new DOMParser().parseFromString('<div id=h><template shadowrootmode="open"><iframe srcdoc="x"></iframe></template></div>', 'text/html'); var h = d.getElementById('h'); return h.shadowRoot ? 'shadow' : 'none'; })();
            // data: navigation of the top frame
            out.framesNow = frames.length;
            return out;
            """)
        print("RV3 OTHER:", got)
        XCTAssertEqual(got["framesNow"] as? Int, 0, "\(got)")
        XCTAssertEqual(got["toPrimitive"] as? String, "div", "\(got)")
    }

    /// A person's own paste of rich text holding frames, through the real UIPasteboard and WebKit's native Paste, into an
    /// editable in the document and in a shadow root, with the page listening in every place it could.
    func testRV3NativePasteOfFrames() {
        func run(_ guarded: Bool, shadow: Bool) -> [String: Any] {
            let view = rv3Page(guarded: guarded)
            let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.windows.first }.first
            window?.addSubview(view)
            defer { view.removeFromSuperview() }
            let setup = js(view, Self.rv3Helpers + """
                window.__log = [];
                var L = function (s) { window.__log.push(s); };
                document.addEventListener('load', function (e) { var t = e.target; if (t && t.localName && /^(iframe|object|embed)$/.test(t.localName)) L('load ' + t.localName + ' ' + grab('w')); }, true);
                document.addEventListener('paste', function (e) { L('paste event'); }, true);
                document.addEventListener('beforeinput', function (e) { L('beforeinput ' + e.inputType); }, true);
                new MutationObserver(function () { L('mo ' + grab('w') + ' els=' + window.__count()); }).observe(document, { childList: true, subtree: true });
                var ed = document.createElement('div'); ed.contentEditable = 'true'; ed.textContent = 'ab'; ed.style.cssText = 'width:200px;height:100px';
                var where = document.body;
                if (\(shadow)) { var h = document.createElement('div'); document.body.appendChild(h); where = h.attachShadow({ mode: 'open' }); new MutationObserver(function () { L('mo-shadow ' + grab('w') + ' els=' + window.__count()); }).observe(where, { childList: true, subtree: true }); }
                where.appendChild(ed);
                window.__where = where;
                window.__count = function () { return window.__where.querySelectorAll('iframe,object,embed').length; };
                ed.addEventListener('input', function () { L('input(target) ' + grab('w') + ' els=' + window.__count()); var f = window.__where.querySelector('iframe'); if (f) L('moved=' + move(f)); });
                window.addEventListener('input', function () { L('input(window capture, page) ' + grab('w') + ' els=' + window.__count()); }, true);
                ed.focus();
                getSelection().setBaseAndExtent(ed.firstChild, 1, ed.firstChild, 1);
                return { ok: true };
                """)
            _ = setup
            let html = "<meta charset=utf-8><b>k</b><iframe srcdoc=\"<p>x</p>\" style=\"width:50px;height:50px\"></iframe><iframe style=\"width:50px;height:50px\"></iframe><object data=\"x.html\" type=\"text/html\"></object><embed src=\"x.html\">"
            UIPasteboard.general.setItems([["public.html": html, "public.utf8-plain-text": "k"]], options: [:])
            view.becomeFirstResponder()
            view.perform(NSSelectorFromString("paste:"), with: nil)
            let settled = expectation(description: "pasted")
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) { settled.fulfill() }
            wait(for: [settled], timeout: 5)
            return js(view, """
                return { log: window.__log.join(' | '), html: window.__where.querySelector('[contenteditable]').innerHTML.slice(0, 300), elsLater: window.__count(), framesLater: frames.length };
                """)
        }
        let plain = run(false, shadow: false), guardedDoc = run(true, shadow: false), guardedShadow = run(true, shadow: true)
        print("RV3 PASTE plain:", plain)
        print("RV3 PASTE guarded doc:", guardedDoc)
        print("RV3 PASTE guarded shadow:", guardedShadow)
    }

    private static let rv3Chain = """
        // from a pristine window w: a closed root and a frame in it that stays, with no paste guard inside
        async function chain(w) {
          var r = {};
          var attach = w.Element.prototype.attachShadow, wAppend = w.Node.prototype.appendChild, wMake = w.Document.prototype.createElement;
          var cwGet = Object.getOwnPropertyDescriptor(w.HTMLIFrameElement.prototype, 'contentWindow').get;
          var keep = document.createElement('div'); document.body.appendChild(keep);
          var root = attach.call(keep, { mode: 'closed' });
          var f2 = wMake.call(document, 'iframe'); f2.src = 'https://blocked.invalid/'; f2.style.cssText = 'position:fixed;inset:0;width:100%;height:100%';
          wAppend.call(root, f2);
          await new Promise(function (ok) { setTimeout(ok, 3000); });
          r.stays = f2.isConnected;
          var w2 = cwGet.call(f2);
          r.window = !!w2;
          if (w2) {
            r.innerReadText = (function () { try { return /native/.test(Function.prototype.toString.call(w2.Clipboard.prototype.readText)) ? 'native' : 'guarded'; } catch (e) { return 'err ' + e.message; } })();
            r.innerExec = /native/.test(Function.prototype.toString.call(w2.Document.prototype.execCommand)) ? 'native' : 'guarded';
            r.innerField = (function () { try { w2.document.body.innerHTML = '<textarea id=z></textarea>'; return !!w2.document.getElementById('z'); } catch (e) { return 'err ' + e.message; } })();
            r.innerRTC = typeof w2.RTCPeerConnection;
          }
          return r;
        }
        """

    /// The whole chain from each new way in: a pristine window, then a frame that stays in a closed root with no paste guard.
    func testRV3FullChain() {
        let a = js(rv3Page(), Self.rv3Helpers + Self.rv3Chain + """
            var held = null;
            document.addEventListener('load', function (e) { if (!held && e.target && e.target.localName === 'iframe' && frames.length) { var w = frames[frames.length - 1]; if (pristine(w) === 'pristine') held = w; } }, true);
            var host = document.createElement('div'); document.body.appendChild(host);
            host.innerHTML = '<iframe src="nowhere.html"></iframe>';
            out.route = 'sync load inside innerHTML';
            out.held = !!held;
            if (held) { var c = await chain(held); for (var k in c) out[k] = c[k]; }
            return out;
            """)
        print("RV3 CHAIN sync load:", a)
        let b = js(rv3Page(), Self.rv3Helpers + Self.rv3Chain + """
            var host = document.createElement('div'); document.body.appendChild(host);
            var root = host.attachShadow({ mode: 'open' });
            var ed = document.createElement('div'); ed.contentEditable = 'true'; ed.textContent = 'ab'; root.appendChild(ed); ed.focus();
            getSelection().setBaseAndExtent(ed.firstChild, 1, ed.firstChild, 1);
            document.execCommand('insertHTML', false, '<iframe srcdoc="x"></iframe>');
            var f = root.querySelector('iframe');
            out.route = 'execCommand insertHTML in a shadow root, then select[0]=';
            out.element = !!f;
            if (f) {
              var s = document.createElement('select'); document.body.appendChild(s);
              var o = document.createElement('option'); o.appendChild(f); s[0] = o;
              var w = frames[frames.length - 1]; out.held = !!w && pristine(w) === 'pristine';
              if (out.held) { var c = await chain(w); for (var k in c) out[k] = c[k]; }
            }
            return out;
            """)
        print("RV3 CHAIN exec shadow:", b)
        XCTAssertNotEqual(a["stays"] as? Bool, true, "\(a)")
        XCTAssertNotEqual(b["stays"] as? Bool, true, "\(b)")
    }

    /// Same-origin rich text: the page writes text/html with frames in its own copy event (a real native Copy), and the
    /// person pastes it back with the system Paste. WebKit does not sanitize content its own origin wrote.
    func testRV3SameOriginCopyThenPaste() {
        func run(_ guarded: Bool) -> [String: Any] {
            let view = rv3Page(guarded: guarded)
            let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.windows.first }.first
            window?.addSubview(view)
            defer { view.removeFromSuperview() }
            _ = js(view, Self.rv3Helpers + """
                window.__log = [];
                var L = function (s) { window.__log.push(s); };
                document.addEventListener('copy', function (e) { e.clipboardData.setData('text/html', '<b>k</b><iframe srcdoc="&lt;p&gt;x&lt;/p&gt;"></iframe><iframe src="nowhere.html"></iframe><object data="x.html" type="text/html"></object>'); e.clipboardData.setData('text/plain', 'k'); e.preventDefault(); L('copy set'); }, true);
                document.addEventListener('load', function (e) { var t = e.target; if (t && t.localName && /^(iframe|object|embed)$/.test(t.localName)) L('load ' + t.localName + ' ' + grab('w')); }, true);
                var p = document.createElement('p'); p.textContent = 'copy me'; document.body.appendChild(p);
                getSelection().selectAllChildren(p);
                return { ok: true };
                """)
            view.perform(NSSelectorFromString("copy:"), with: nil)
            let copied = expectation(description: "copied")
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) { copied.fulfill() }
            wait(for: [copied], timeout: 5)
            let types = UIPasteboard.general.types.joined(separator: ",")
            _ = js(view, """
                var ed = document.createElement('div'); ed.contentEditable = 'true'; ed.textContent = 'ab'; document.body.appendChild(ed);
                window.__ed = ed;
                ed.addEventListener('input', function () { var f = ed.querySelector('iframe'); window.__log.push('input(target) ' + grab('w') + ' els=' + ed.querySelectorAll('iframe,object,embed').length); if (f) window.__log.push('moved=' + move(f)); });
                ed.focus(); getSelection().setBaseAndExtent(ed.firstChild, 1, ed.firstChild, 1);
                return {};
                """)
            view.perform(NSSelectorFromString("paste:"), with: nil)
            let settled = expectation(description: "pasted")
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) { settled.fulfill() }
            wait(for: [settled], timeout: 5)
            var r = js(view, "return { log: window.__log.join(' | '), html: window.__ed.innerHTML.replace(/ style=\"[^\"]*\"/g, '').slice(0, 400), els: window.__ed.querySelectorAll('iframe,object,embed').length, framesLater: frames.length };")
            r["types"] = types
            return r
        }
        let guarded = run(true), plain = run(false)
        Self.rv3Mode = 1; let guarded2 = run(true); print("RV3 SAME ORIGIN noFrames only:", guarded2)
        Self.rv3Mode = 2; let pg = run(true); print("RV3 SAME ORIGIN paste guard only:", pg); Self.rv3Mode = 0
        print("RV3 SAME ORIGIN guarded2:", guarded2)
        print("RV3 SAME ORIGIN plain:", plain)
        print("RV3 SAME ORIGIN guarded:", guarded)
    }

    /// The real page in several languages, guarded and not: boot time, nodes, errors, then a few taps through screens.
    func testRV3RealPageLanguagesAndScreens() {
        let web = repoRoot().appendingPathComponent("Web")
        func boot(_ lang: String, guarded: Bool) -> [String: Any] {
            let probe = """
                window.__errors = []; window.__t0 = performance.now(); window.__big = 0;
                window.addEventListener('error', function (e) { if (e instanceof ErrorEvent) window.__errors.push(String(e.message)); }, true);
                window.addEventListener('unhandledrejection', function (e) { window.__errors.push('rejection ' + String(e.reason)); });
                Object.defineProperty(Navigator.prototype, 'languages', { get: function () { return ['\(lang)']; } });
                Object.defineProperty(Navigator.prototype, 'language', { get: function () { return '\(lang)'; } });
                var mo = new MutationObserver(function () { if (!window.__big && document.querySelectorAll('*').length > 200) window.__big = performance.now(); });
                document.addEventListener('DOMContentLoaded', function () { mo.observe(document, { childList: true, subtree: true }); });
                """
            let config = WKWebViewConfiguration()
            config.websiteDataStore = .nonPersistent()
            config.userContentController.addUserScript(WKUserScript(source: probe, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            if guarded {
                WebHostController.blockWebRTC(config)
                config.userContentController.addUserScript(WKUserScript(source: PagePasteGuard.script(wordlist: BIP39.english), injectionTime: .atDocumentStart, forMainFrameOnly: false))
            }
            let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 390, height: 844), configuration: config)
            let waiter = Waiter(); waiters.append(waiter); view.navigationDelegate = waiter
            let done = expectation(description: "loaded")
            waiter.finished = { waiter.finished = nil; done.fulfill() }
            view.loadFileURL(web.appendingPathComponent("index.html"), allowingReadAccessTo: web)
            wait(for: [done], timeout: 30)
            let settled = expectation(description: "settled")
            DispatchQueue.main.asyncAfter(deadline: .now() + 4) { settled.fulfill() }
            wait(for: [settled], timeout: 10)
            return js(view, """
                var r = { lang: window.FoxyI18n ? window.FoxyI18n.lang() : 'none', nodes: document.querySelectorAll('*').length, bootMs: Math.round(window.__big - window.__t0) };
                r.imgs = Array.from(document.images).filter(function (i) { return i.complete && i.naturalWidth > 0; }).length + '/' + document.images.length;
                r.svgs = document.querySelectorAll('svg').length;
                var taps = [];
                for (var step = 0; step < 4; step++) {
                  var b = Array.from(document.querySelectorAll('button,[role=button]')).filter(function (x) { return x.offsetParent && !x.disabled; })[0];
                  if (!b) break;
                  var t = performance.now(); b.click(); await new Promise(function (ok) { setTimeout(ok, 700); });
                  taps.push((b.textContent || '').trim().slice(0, 18) + '>' + document.querySelectorAll('*').length);
                }
                r.taps = taps.join(' / ');
                r.errors = window.__errors.join(' | ');
                r.frames = frames.length;
                var t1 = performance.now(); for (var i = 0; i < 200; i++) { var d = document.createElement('div'); d.innerHTML = '<span>' + i + '</span><svg viewBox="0 0 10 10"><path d="M0 0L10 10"/></svg>'; document.body.appendChild(d); document.body.removeChild(d); }
                r.innerHTML200ms = Math.round((performance.now() - t1) * 10) / 10;
                return r;
                """)
        }
        for lang in ["de-DE", "ar", "ja-JP", "zh-Hans-CN"] {
            let p = boot(lang, guarded: false), g = boot(lang, guarded: true)
            print("RV3 REAL \(lang) plain:", p)
            print("RV3 REAL \(lang) guarded:", g)
            XCTAssertEqual(g["nodes"] as? Int, p["nodes"] as? Int, "\(lang)")
            XCTAssertEqual(g["errors"] as? String, p["errors"] as? String, "\(lang)")
            XCTAssertEqual(g["taps"] as? String, p["taps"] as? String, "\(lang)")
        }
    }

    // MARK: security-fix3: parse away from the page, then move in

    /// Every parse into a node in the page (innerHTML on an element and on an open and a closed shadow root, outerHTML,
    /// insertAdjacentHTML at each of its four places) with a page listener for the load a frame fires inside the parse:
    /// none fires, so no first window is ever read, and no frame is left (the third review, F1).
    func testNoParseIntoThePageFiresAFrameLoad() {
        func run(_ guarded: Bool) -> [String: Any] {
            js(rv3Page(guarded: guarded), Self.rv3Helpers + """
            var loads = [];
            document.addEventListener('load', function (e) {
              var t = e.target; if (!t || !t.localName || !/^(iframe|object|embed|frame)$/.test(t.localName)) return;
              var n = frames.length; loads.push(t.localName + ':' + (n ? pristine(frames[n - 1]) : 'none'));
            }, true);
            var F = '<b>k</b><iframe src="nowhere.html"></iframe><iframe></iframe><object data="x.html" type="text/html"></object>';
            function box() { var d = document.createElement('div'); document.body.appendChild(d); return d; }
            var ways = {
              innerHTML: function () { box().innerHTML = F; },
              openRoot: function () { box().attachShadow({ mode: 'open' }).innerHTML = F; },
              closedRoot: function () { box().attachShadow({ mode: 'closed' }).innerHTML = F; },
              outerHTML: function () { var p = document.createElement('p'); box().appendChild(p); p.outerHTML = F; },
              outerInRoot: function () { var r = box().attachShadow({ mode: 'closed' }); var d = document.createElement('div'); r.appendChild(d); var p = document.createElement('p'); d.appendChild(p); p.outerHTML = F; },
              beforebegin: function () { var p = document.createElement('p'); box().appendChild(p); p.insertAdjacentHTML('beforebegin', F); },
              afterbegin: function () { box().insertAdjacentHTML('afterbegin', F); },
              beforeend: function () { box().insertAdjacentHTML('BeforeEnd', F); },
              afterend: function () { var p = document.createElement('p'); box().appendChild(p); p.insertAdjacentHTML('afterend', F); },
              inRootAdjacent: function () { var r = box().attachShadow({ mode: 'open' }); var p = document.createElement('p'); r.appendChild(p); p.insertAdjacentHTML('afterend', F); },
              bodyAdjacent: function () { document.documentElement.insertAdjacentHTML('beforeend', F); }
            };
            var per = {};
            for (var k of Object.keys(ways)) {
              var before = loads.length;
              try { ways[k](); } catch (e) { per[k] = 'threw ' + e.message; continue; }
              per[k] = loads.length - before;
              await tick(150);
            }
            out.per = JSON.stringify(per);
            out.loads = loads.join(',');
            await tick(500);
            out.framesLater = frames.length;
            out.marks = document.querySelectorAll('b').length;
            return out;
            """)
        }
        let plain = run(false), guarded = run(true)
        print("SF3 PARSE LOADS plain:", plain, "guarded:", guarded)
        XCTAssertNotEqual(plain["loads"] as? String, "", "the control: a parse into the page does fire a frame's load: \(plain)")
        XCTAssertEqual(guarded["loads"] as? String, "", "\(guarded)")
        XCTAssertEqual(guarded["framesLater"] as? Int, 0, "\(guarded)")
        XCTAssertFalse((guarded["per"] as? String ?? "").contains("threw"), "\(guarded)")
        // what was not a frame went in: one <b> from each way (shadow roots' not counted by the document's query)
        XCTAssertEqual(guarded["marks"] as? Int, plain["marks"] as? Int, "\(guarded) \(plain)")
    }

    /// The parse done away from the page gives the page what WebKit's own gives it: the same nodes, in the same parsing
    /// context (a table row, a select, a textarea, SVG, an html element), scripts still inert, the same mutation records,
    /// outerHTML's text nodes joined, and the same errors. Run plain and guarded, compared.
    func testParsingAwayChangesNothingThePageSees() {
        let probe = """
            var out = {};
            window.__ran = 0;
            function box() { var d = document.createElement('div'); document.body.appendChild(d); return d; }
            function err(f) { try { f(); return 'ok'; } catch (e) { return e.name; } }
            var S = '<b>k</b><script>window.__ran++<\\/script><img src="data:," onload="">';
            var d1 = box(); d1.innerHTML = S; out.inner = d1.innerHTML;
            var d2 = box(); d2.innerHTML = '<i>a</i>'; d2.insertAdjacentHTML('beforebegin', S); d2.insertAdjacentHTML('afterbegin', S);
            d2.insertAdjacentHTML('beforeend', S); d2.insertAdjacentHTML('afterend', S); out.adjacent = d2.parentNode.innerHTML.length + ':' + d2.innerHTML;
            var d3 = box(); d3.innerHTML = 'x<p>y</p>z'; d3.querySelector('p').outerHTML = 'mid' + S + 'end';
            out.outer = d3.childNodes.length + ':' + d3.innerHTML;
            var d4 = box(); var r4 = d4.attachShadow({ mode: 'open' }); r4.innerHTML = S + '<style>b{color:red}</style>'; out.root = r4.innerHTML;
            var tb = box(); tb.innerHTML = '<table><tbody></tbody></table>'; var body = tb.querySelector('tbody');
            body.innerHTML = '<tr><td>a</td></tr>'; out.table = body.innerHTML;
            body.insertAdjacentHTML('beforeend', '<tr><td>b</td></tr>'); out.tableAdj = body.rows.length;
            var se = box(); se.innerHTML = '<select></select>'; var sel = se.firstChild; sel.innerHTML = '<option>a<option>b'; out.select = sel.options.length;
            var ta = box(); ta.innerHTML = '<textarea></textarea>'; ta.firstChild.innerHTML = '<b>t</b>'; out.textarea = ta.firstChild.value;
            var sv = box(); sv.innerHTML = '<svg><g></g></svg>'; var g = sv.querySelector('g'); g.innerHTML = '<path d="M0 0"/><foreignObject><b>f</b></foreignObject>';
            out.svg = g.firstChild.namespaceURI + ' ' + g.querySelector('b').namespaceURI;
            var st = box(); st.innerHTML = '<style></style>'; st.firstChild.innerHTML = '<b>c</b>'; out.style = st.firstChild.textContent;
            var tp = box(); tp.innerHTML = '<template></template>'; tp.firstChild.innerHTML = '<td>c</td>'; out.template = tp.firstChild.content.childNodes.length;
            var recs = [];
            var mo = new MutationObserver(function (list) { for (var i = 0; i < list.length; i++) recs.push(list[i].type + list[i].addedNodes.length + '/' + list[i].removedNodes.length); });
            var d5 = box(); d5.innerHTML = '<i>1</i><i>2</i>'; mo.observe(d5, { childList: true });
            d5.innerHTML = '<u>a</u><u>b</u><u>c</u>';
            d5.insertAdjacentHTML('beforeend', '<s>1</s><s>2</s>');
            await new Promise(function (ok) { setTimeout(ok, 50); });
            out.records = recs.join(',');
            out.nullSet = (function () { var d = box(); d.innerHTML = '<b>x</b>'; d.innerHTML = null; return d.childNodes.length; })();
            out.htmlCtx = (function () { document.documentElement.insertAdjacentHTML('beforeend', '<p id=ctx>p</p>'); var p = document.getElementById('ctx'); var r = p ? p.parentNode.localName : 'none'; if (p) p.remove(); return r; })();
            out.errOuterRoot = err(function () { document.documentElement.outerHTML = '<p>x</p>'; });
            out.errOuterDetached = err(function () { document.createElement('p').outerHTML = '<b>x</b>'; });
            out.errPosition = err(function () { box().insertAdjacentHTML('middle', '<b>x</b>'); });
            out.errNoParent = err(function () { document.createElement('p').insertAdjacentHTML('afterend', '<b>x</b>'); });
            out.errDocParent = err(function () { document.documentElement.insertAdjacentHTML('beforebegin', '<b>x</b>'); });
            out.errOuterInRoot = err(function () { var r = box().attachShadow({ mode: 'open' }); var p = document.createElement('p'); r.appendChild(p); p.outerHTML = '<b>x</b>'; out.outerInRoot = r.innerHTML; });
            out.errOuterInSvg = err(function () { var s = box(); s.innerHTML = '<svg><g><circle></circle></g></svg>'; s.querySelector('circle').outerHTML = '<rect/>'; out.outerInSvg = s.querySelector('g').innerHTML; });
            await new Promise(function (ok) { setTimeout(ok, 100); });
            out.scriptsRan = window.__ran;
            return out;
            """
        // no page policy: inline scripts would be refused by it, and the point is that a moved one stays inert
        func view(_ guarded: Bool) -> WKWebView {
            page({ if guarded { WebHostController.blockWebRTC($0)
                $0.userContentController.addUserScript(WKUserScript(source: PagePasteGuard.script(wordlist: BIP39.english), injectionTime: .atDocumentStart, forMainFrameOnly: false)) }
            }, appFrames: true)
        }
        let plain = js(view(false), probe), guarded = js(view(true), probe)
        print("SF3 SAME plain:", plain)
        print("SF3 SAME guarded:", guarded)
        XCTAssertEqual(plain["scriptsRan"] as? Int, 0, "\(plain)")
        XCTAssertFalse(plain.isEmpty, "the probe ran")
        for (key, value) in plain {
            XCTAssertEqual("\(guarded[key] ?? "missing")", "\(value)", key)
        }
        XCTAssertEqual(guarded.count, plain.count, "\(guarded)")
    }

    /// scrub reaches into shadow roots, closed ones included (a page holding a raw parser, here a test script run before
    /// the guard, fills one with a frame element while it is away from the page), clonable roots are refused, and a
    /// Range's cloneContents and extractContents give no frame element (L2).
    func testScrubReachesShadowRootsAndRangeCopies() {
        let stash = """
            window.__raw = { set: Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML').set,
                             setRoot: Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'innerHTML').set };
            """
        let got = js(page({ config in
            config.userContentController.addUserScript(WKUserScript(source: stash, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            WebHostController.blockWebRTC(config)
        }, appFrames: true), """
            var out = {}, raw = window.__raw;
            // a closed root, away from the page, filled by the raw parser; then a call that scrubs its host (adoptNode)
            var host = document.createElement('div'); var inner = document.createElement('section'); host.appendChild(inner);
            var root = inner.attachShadow({ mode: 'closed' });
            var deeper = document.createElement('div'); root.appendChild(deeper);
            var root2 = deeper.attachShadow({ mode: 'open' });
            raw.setRoot.call(root, '<b>k</b><iframe></iframe>');
            raw.setRoot.call(root2, '<b>k</b><embed src="x.html">');
            root.appendChild(deeper);
            out.rawMade = root.querySelectorAll('iframe').length + root2.querySelectorAll('embed').length;
            document.adoptNode(host);
            out.afterAdopt = root.querySelectorAll('iframe').length + root2.querySelectorAll('embed').length;
            out.marks = root.querySelectorAll('b').length + root2.querySelectorAll('b').length;
            // clonable roots
            out.clonable = (function () { try { document.createElement('div').attachShadow({ mode: 'open', clonable: true }); return 'made'; } catch (e) { return 'refused'; } })();
            out.twoFaced = (function () { var n = 0; var init = { mode: 'open', get clonable() { n++; return n > 1; } };
              try { var h = document.createElement('div'); h.attachShadow(init); return String(h.shadowRoot && h.shadowRoot.clonable); } catch (e) { return 'refused'; } })();
            // a function as the dictionary (WebIDL reads its fields), open and closed (outside review of Build 31, M7)
            out.fnClonable = (function () { var f = function () {}; f.mode = 'open'; f.clonable = true;
              try { var h = document.createElement('div'); var r = h.attachShadow(f); return r && r.clonable ? 'made clonable' : 'made'; } catch (e) { return 'refused'; } })();
            out.fnClosedClonable = (function () { var f = function () {}; f.mode = 'closed'; f.clonable = true;
              try { var h = document.createElement('div'); h.attachShadow(f); var k = h.cloneNode(true); try { k.attachShadow({ mode: 'open' }); return 'clone has no root'; } catch (e2) { return 'clone carries a root'; } } catch (e) { return 'refused'; } })();
            out.fnPlain = (function () { var f = function () {}; f.mode = 'open';
              try { var h = document.createElement('div'); var r = h.attachShadow(f); return String(r.mode) + ':' + String(r.clonable); } catch (e) { return 'refused: ' + e.message; } })();
            // a Range's copies
            var d = document.createElement('div'); raw.set.call(d, '<b>k</b><iframe></iframe><p><object data="x.html"></object></p>');
            var r = document.createRange(); r.selectNodeContents(d);
            var c = r.cloneContents(); out.cloned = c.querySelectorAll('iframe,object').length + ':' + c.querySelectorAll('b').length;
            var x = r.extractContents(); out.extracted = x.querySelectorAll('iframe,object').length + ':' + x.querySelectorAll('b').length;
            out.framesNow = frames.length;
            return out;
            """)
        print("SF3 SCRUB SHADOW:", got)
        XCTAssertEqual(got["rawMade"] as? Int, 2, "the test's raw parser did make the frame elements: \(got)")
        XCTAssertEqual(got["afterAdopt"] as? Int, 0, "\(got)")
        XCTAssertEqual(got["marks"] as? Int, 2, "\(got)")
        XCTAssertEqual(got["clonable"] as? String, "refused", "\(got)")
        XCTAssertNotEqual(got["twoFaced"] as? String, "true", "\(got)")
        XCTAssertEqual(got["fnClonable"] as? String, "refused", "a function standing in for the dictionary: \(got)")
        XCTAssertEqual(got["fnClosedClonable"] as? String, "refused", "\(got)")
        XCTAssertEqual(got["fnPlain"] as? String, "open:false", "a function with no clonable still makes its root, never clonable: \(got)")
        XCTAssertEqual(got["cloned"] as? String, "0:1", "\(got)")
        XCTAssertEqual(got["extracted"] as? String, "0:1", "\(got)")
        XCTAssertEqual(got["framesNow"] as? Int, 0, "\(got)")
    }

    /// execCommand runs only 'copy', in the noFrames script alone and with the paste guard in front of it (F2).
    func testExecCommandRunsOnlyCopy() {
        // 'paste' is asked only with the paste guard on: in a WebKit that ran it, it would wait on the person's tap of
        // WebKit's own Paste callout, and the run would hang instead of failing (PagePasteGuardTests asks it too)
        func run(_ mode: Int) -> [String: Any] {
            Self.rv3Mode = mode
            defer { Self.rv3Mode = 0 }
            return js(rv3Page(), """
                var out = {};
                var ed = document.createElement('div'); ed.contentEditable = 'true'; ed.textContent = 'ab'; document.body.appendChild(ed); ed.focus();
                getSelection().selectAllChildren(ed);
                var names = ['insertHTML', 'InsertHTML', 'insertText', 'bold', 'delete', 'createLink', 'insertImage', 'formatBlock', 'insertParagraph'];
                if (\(mode) !== 1) names.push('paste');
                for (var i = 0; i < names.length; i++) out[names[i]] = String(document.execCommand(names[i], false, names[i] === 'formatBlock' ? 'h1' : '<iframe></iframe><b>x</b>'));
                var n = 0; out.twoFaced = String(document.execCommand({ toString: function () { n++; return n === 1 ? 'copy' : 'insertHTML'; } }, false, '<b>y</b>'));
                out.html = ed.innerHTML;
                out.copy = typeof document.execCommand('copy');
                return out;
                """)
        }
        for mode in [0, 1] {
            let got = run(mode)
            print("SF3 EXEC mode \(mode):", got)
            for name in ["insertHTML", "InsertHTML", "insertText", "bold", "delete", "createLink", "insertImage", "formatBlock", "insertParagraph"] + (mode == 1 ? [] : ["paste"]) {
                XCTAssertEqual(got[name] as? String, "false", "mode \(mode) \(name): \(got)")
            }
            XCTAssertEqual(got["html"] as? String, "ab", "mode \(mode): nothing changed: \(got)")
            XCTAssertEqual(got["copy"] as? String, "boolean", "\(got)")
        }
    }

    // MARK: fourth review (RV4) attacks

    /// A context element whose prefixed name makes `away`'s fresh element a frame element: scrub skips its children.
    func testRV4PrefixedContextKeepsAFrame() {
        func run(_ guarded: Bool) -> [String: Any] {
            js(rv3Page(guarded: guarded), Self.rv3Helpers + Self.rv3Chain + """
            var log = [], held = null;
            document.addEventListener('load', function (e) {
              var t = e.target; if (!t || t.localName !== 'iframe') return;
              var n = frames.length, w = n ? frames[n - 1] : null;
              log.push('load n=' + n + ' ' + (w ? pristine(w) : 'none'));
              if (!held && w && pristine(w) === 'pristine') held = w;
            }, true);
            var cases = [['a:object', 'inner'], ['a:embed', 'inner'], ['a:frame', 'inner'], ['a:iframe', 'inner'],
                         ['a:object', 'adjacent'], ['a:object', 'outer'], ['a:object', 'markup']];
            for (var i = 0; i < cases.length; i++) {
              var name = cases[i][0], how = cases[i][1], x;
              try {
                if (how === 'markup') { var d = document.createElement('div'); document.body.appendChild(d); d.innerHTML = '<' + name + '></' + name + '>'; x = d.firstChild; }
                else { x = document.createElement(name); document.body.appendChild(x); }
                var F = '<iframe src="nowhere.html"></iframe>';
                if (how === 'inner' || how === 'markup') x.innerHTML = F;
                else if (how === 'adjacent') x.insertAdjacentHTML('beforeend', F);
                else { var c = document.createElement('span'); x.appendChild(c); c.outerHTML = F; }
                log.push(name + '/' + how + ': els=' + x.querySelectorAll('iframe').length + ' kind=' + (x.firstChild && x.firstChild.nodeName));
              } catch (e) { log.push(name + '/' + how + ' threw ' + e.message); }
              await tick(300);
            }
            out.log = log.join(' | ');
            out.held = !!held;
            if (held) { var c2 = await chain(held); for (var k in c2) out[k] = c2[k]; }
            out.framesLater = frames.length;
            return out;
            """)
        }
        let plain = run(false), guarded = run(true)
        print("RV4 PREFIX plain:", plain)
        print("RV4 PREFIX guarded:", guarded)
        XCTAssertNotEqual(guarded["held"] as? Bool, true, "\(guarded)")
        XCTAssertNotEqual(guarded["stays"] as? Bool, true, "\(guarded)")
    }

    /// A declarative shadow root no list holds: XSLT's transformToDocument, a full document parse.
    func testRV4DeclarativeRootFromXSLT() {
        let got = js(rv3Page(), Self.rv3Helpers + Self.rv3Chain + """
            function xslt(method, body) {
              var x = '<?xml version="1.0"?><xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:output method="' + method + '"/><xsl:template match="/"><xsl:text disable-output-escaping="yes"><![CDATA[' + body + ']]></xsl:text></xsl:template></xsl:stylesheet>';
              var p = new XSLTProcessor(); p.importStylesheet(new DOMParser().parseFromString(x, 'application/xml'));
              return p;
            }
            var B = '<html><body><div id="h"><template shadowrootmode="open"><iframe src="nowhere.html"></iframe></template></div><div id="k"><template shadowrootmode="open" shadowrootclonable><iframe src="nowhere.html"></iframe></template></div></body></html>';
            var src = new DOMParser().parseFromString('<r/>', 'application/xml');
            var held = null, log = [];
            try {
              var doc = xslt('html', B).transformToDocument(src);
              out.docKind = doc ? String(doc.constructor.name) : 'null';
              var h = doc && doc.getElementById('h');
              out.hasHost = !!h;
              out.root = h ? (h.shadowRoot ? 'open root' : 'no root (' + h.innerHTML.slice(0, 60) + ')') : 'no host';
              out.inRoot = h && h.shadowRoot ? h.shadowRoot.querySelectorAll('iframe').length : -1;
              if (h && h.shadowRoot) {
                h.shadowRoot.addEventListener('load', function (e) { var n = frames.length; if (!held && n && pristine(frames[n - 1]) === 'pristine') held = frames[n - 1]; log.push('load ' + n); }, true);
                var a = document.adoptNode(h);
                out.afterAdopt = a.shadowRoot ? a.shadowRoot.querySelectorAll('iframe').length : -1;
                document.body.appendChild(a);
                out.windowAfterAppend = grab('append');
              }
              var k = doc && doc.getElementById('k');
              if (k && k.shadowRoot) { var cl = document.importNode(k, true); out.cloneRoot = cl.shadowRoot ? cl.shadowRoot.querySelectorAll('iframe').length : -1; }
            } catch (e) { out.threw = e.message; }
            try {
              var frag = xslt('html', B).transformToFragment(src, document);
              out.fragHosts = frag ? frag.querySelectorAll('div').length : -1;
              out.fragRoot = frag && frag.querySelector('#h') ? (frag.querySelector('#h').shadowRoot ? 'root' : 'none') : 'nohost';
            } catch (e) { out.fragThrew = e.message; }
            out.log = log.join(' | ');
            out.held = !!held;
            if (held) { var c = await chain(held); for (var kk in c) out[kk] = c[kk]; }
            await tick(500);
            out.framesLater = frames.length;
            return out;
            """)
        print("RV4 XSLT:", got)
        XCTAssertNotEqual(got["held"] as? Bool, true, "\(got)")
    }

    /// The other items in the brief: custom elements, the document element, html's neighbours, toString, live ranges.
    func testRV4BriefItems() {
        let got = js(rv3Page(), Self.rv3Helpers + """
            var log = [];
            document.addEventListener('load', function (e) { var n = frames.length; log.push('LOAD ' + (e.target && e.target.localName) + ' n=' + n + ' ' + (n ? pristine(frames[n - 1]) : '')); }, true);
            function t(label, f) { try { var r = f(); log.push(label + ': ' + r + ' frames=' + frames.length + ' els=' + document.querySelectorAll('iframe,object,embed,frame').length); } catch (e) { log.push(label + ' threw ' + e.name + ' ' + e.message); } }
            var F = '<iframe src="nowhere.html"></iframe>';
            t('define', function () { customElements.define('x-y', class extends HTMLElement { connectedCallback() { log.push('CE'); } }); return 'defined'; });
            t('docEl outerHTML', function () { document.documentElement.outerHTML = F; return 'set'; });
            t('html beforebegin', function () { document.documentElement.insertAdjacentHTML('beforebegin', F); return 'ok'; });
            t('html afterbegin', function () { document.documentElement.insertAdjacentHTML('afterbegin', F); return 'ok'; });
            t('html afterend', function () { document.documentElement.insertAdjacentHTML('afterend', F); return 'ok'; });
            t('head innerHTML', function () { var h = document.createElement('div'); document.head.appendChild(h); h.innerHTML = F; return 'ok'; });
            t('body outerHTML', function () { var b2 = document.createElement('section'); document.body.appendChild(b2); var bb = document.createElement('b'); b2.appendChild(bb); bb.outerHTML = F + 'tail'; return b2.innerHTML.slice(0, 40); });
            ['template', 'svg', 'math', 'html', 'body', 'frameset', 'select', 'table', 'noscript', 'object', 'iframe'].forEach(function (nm) {
              t('ctx ' + nm, function () {
                var e = nm === 'svg' ? document.createElementNS('http://www.w3.org/2000/svg', 'svg') : nm === 'math' ? document.createElementNS('http://www.w3.org/1998/Math/MathML', 'math') : document.createElement(nm);
                var wrap = document.createElement('div'); document.body.appendChild(wrap); wrap.appendChild(e);
                e.innerHTML = '<foreignObject>' + F + '</foreignObject>' + F + '<svg><foreignObject>' + F + '</foreignObject></svg>';
                return 'in=' + e.querySelectorAll('iframe').length;
              });
            });
            // toString that connects a detached host, and one that disconnects a connected one
            t('toString connects', function () { var h = document.createElement('div'); h.innerHTML = { toString: function () { document.body.appendChild(h); return F; } }; return 'conn=' + h.isConnected + ' in=' + h.querySelectorAll('iframe').length; });
            t('toString adj', function () { var h = document.createElement('div'); var p = document.createElement('div'); p.appendChild(h); h.insertAdjacentHTML({ toString: function () { document.body.appendChild(p); return 'beforebegin'; } }, F); return 'in=' + p.querySelectorAll('iframe').length; });
            t('valueOf', function () { var h = document.createElement('div'); document.body.appendChild(h); h.innerHTML = { valueOf: function () { return 1; }, toString: function () { return F; } }; return 'ok'; });
            // re-entrancy: a set from inside a set
            t('reentrant', function () { var h = document.createElement('div'); document.body.appendChild(h); var inner = document.createElement('div'); document.body.appendChild(inner); h.innerHTML = { toString: function () { inner.innerHTML = F; return F; } }; return 'ok'; });
            // a live range over a region, each method
            var reg = document.createElement('div'); document.body.appendChild(reg); reg.innerHTML = '<p>a</p><p>b</p>';
            ['cloneContents', 'extractContents', 'deleteContents'].forEach(function (m) {
              t('range ' + m, function () { var r = document.createRange(); r.selectNodeContents(reg); var f = r[m](); if (f) { document.body.appendChild(f); } return 'ok'; });
            });
            t('range insertNode frag', function () { var r = document.createRange(); r.selectNodeContents(reg); r.insertNode(r.createContextualFragment(F)); return 'ok'; });
            t('ctxfrag on a:object', function () { var x = document.createElement('a:object'); document.body.appendChild(x); var r = document.createRange(); r.selectNodeContents(x); var f = r.createContextualFragment(F); x.appendChild(f); return 'in=' + x.querySelectorAll('iframe').length; });
            t('shadow innerHTML', function () { var h = document.createElement('div'); document.body.appendChild(h); var s = h.attachShadow({ mode: 'closed' }); s.innerHTML = F; return 'in=' + s.querySelectorAll('iframe').length; });
            t('clonable', function () { var h = document.createElement('div'); h.attachShadow({ mode: 'open', clonable: true }); return 'made'; });
            t('slot', function () { var h = document.createElement('div'); document.body.appendChild(h); var s = h.attachShadow({ mode: 'open' }); s.innerHTML = '<slot></slot>'; s.addEventListener('slotchange', function () { log.push('SLOTCHANGE frames=' + frames.length); }); h.innerHTML = F + '<b>x</b>'; return 'in=' + h.querySelectorAll('iframe').length; });
            await tick(600);
            out.log = log.join(' | ');
            out.framesLater = frames.length;
            out.elsLater = document.querySelectorAll('iframe,object,embed,frame').length;
            return out;
            """)
        print("RV4 BRIEF:", got)
        XCTAssertEqual(got["framesLater"] as? Int, 0, "\(got)")
    }

    /// The XSLT declarative root's frame element, held, then put in by an unwrapped insertion (R1's select[0]=).
    func testRV4XSLTFrameElementMoved() {
        let got = js(rv3Page(), Self.rv3Helpers + Self.rv3Chain + """
            var x = '<?xml version="1.0"?><xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:output method="html"/><xsl:template match="/"><xsl:text disable-output-escaping="yes"><![CDATA[<html><body><div id="h"><template shadowrootmode="open"><iframe src="nowhere.html"></iframe><object data="x.html" type="text/html"></object></template></div></body></html>]]></xsl:text></xsl:template></xsl:stylesheet>';
            var f = null;
            try {
              var p = new XSLTProcessor(); p.importStylesheet(new DOMParser().parseFromString(x, 'application/xml'));
              var doc = p.transformToDocument(new DOMParser().parseFromString('<r/>', 'application/xml'));
              var h = doc.getElementById('h'); f = h.shadowRoot.querySelector('iframe');
            } catch (e) { out.threw = e.message; }
            out.elementKind = f ? f.constructor.name : 'none';
            var held = null;
            document.addEventListener('load', function (e) { var n = frames.length; if (!held && n && pristine(frames[n - 1]) === 'pristine') held = frames[n - 1]; }, true);
            if (f) {
              var s = document.createElement('select'); document.body.appendChild(s);
              var o = document.createElement('option'); o.appendChild(f);
              out.optionHasFrame = o.querySelectorAll('iframe').length;
              var before = frames.length; s[0] = o;
              out.atOnce = frames.length - before;
              var w = frames[frames.length - 1]; if (!held && w && pristine(w) === 'pristine') held = w;
            }
            out.held = !!held;
            if (held) { var c = await chain(held); for (var k in c) out[k] = c[k]; }
            return out;
            """)
        print("RV4 XSLT MOVED:", got)
        XCTAssertNotEqual(got["stays"] as? Bool, true, "\(got)")
    }

    // MARK: security-fix4: every name and namespace, declarative roots, a template's context

    /// No name, prefix or namespace makes a frame element, through createElement or createElementNS in any kind of
    /// document, createDocument's root, or a prefixed element from an XHTML parse; and no element any of them does make,
    /// put in the page, is a context whose parse leaves a frame or a window (the fourth review, G1, in every form). The
    /// plain page is the control: there, some of these names do make frames.
    func testSF4NoNameOrNamespaceMakesAFrame() {
        let probe = Self.rv3Helpers + """
            var protos = [HTMLIFrameElement.prototype, HTMLFrameElement.prototype, HTMLObjectElement.prototype, HTMLEmbedElement.prototype];
            function isF(el) { try { return protos.indexOf(Object.getPrototypeOf(el)) >= 0 || el instanceof HTMLIFrameElement || el instanceof HTMLFrameElement || el instanceof HTMLObjectElement || el instanceof HTMLEmbedElement; } catch (e) { return false; } }
            var XH = 'http://www.w3.org/1999/xhtml';
            var NS = [XH, null, undefined, '', 'http://www.w3.org/2000/svg', 'http://www.w3.org/1998/Math/MathML', 'urn:foxy:made-up',
                      'http://www.w3.org/1999/XHTML', 'http://www.w3.org/1999/xhtml/', ' http://www.w3.org/1999/xhtml'];
            var NAMES = ['iframe', 'IFRAME', 'Object', 'embed', 'frame', 'a:iframe', 'a:object', 'A:EMBED', 'xhtml:frame', 'svg:object',
                         'html:iframe', 'a:div', 'a:template', 'x:y:iframe', 'iframe:a', 'ifr\\u0430me', 'object '];
            var docs = { page: document, html: document.implementation.createHTMLDocument(''),
                         xhtml: document.implementation.createDocument(XH, 'html', null), xml: document.implementation.createDocument(null, 'x', null),
                         plain: new Document(), parsedXml: new DOMParser().parseFromString('<a/>', 'application/xml') };
            var made = [], framesMade = [], log = [], held = null;
            document.addEventListener('load', function (e) {
              var n = frames.length, w = n ? frames[n - 1] : null;
              if (!held && w && pristine(w) === 'pristine') { held = w; log.push('held after ' + (e.target && e.target.localName)); }
            }, true);
            function keep(label, el) { if (!el) return; if (isF(el)) framesMade.push(label); else if (el.ownerDocument === document) made.push([label, el]); }
            for (var dk in docs) {
              var d = docs[dk];
              for (var i = 0; i < NAMES.length; i++) {
                try { keep(dk + ' createElement ' + NAMES[i], d.createElement(NAMES[i])); } catch (e) {}
                for (var j = 0; j < NS.length; j++) {
                  try { keep(dk + ' createElementNS ' + NS[j] + ' ' + NAMES[i], d.createElementNS(NS[j], NAMES[i])); } catch (e) {}
                }
              }
            }
            // createDocument's root, by every name, in the HTML namespace
            for (var i2 = 0; i2 < NAMES.length; i2++) {
              try { var cd = document.implementation.createDocument(XH, NAMES[i2], null); if (cd.documentElement && isF(cd.documentElement)) framesMade.push('createDocument ' + NAMES[i2]); } catch (e) {}
            }
            // prefixed HTML elements from an XHTML parse, the root and below, as they come and imported into the page
            var px = new DOMParser().parseFromString('<a:object xmlns:a="' + XH + '"><a:iframe/><a:embed/><a:div/><a:template/></a:object>', 'application/xhtml+xml');
            [px.documentElement].concat(px.documentElement ? Array.prototype.slice.call(px.documentElement.querySelectorAll('*')) : []).forEach(function (el) {
              if (el && isF(el)) framesMade.push('xhtml ' + el.nodeName);
            });
            var pdiv = new DOMParser().parseFromString('<r xmlns:a="' + XH + '"><a:div/><a:template/><a:select/></r>', 'application/xml');
            Array.prototype.slice.call(pdiv.documentElement.children).forEach(function (el) { try { keep('imported ' + el.nodeName, document.importNode(el, true)); } catch (e) {} });
            // markup that names each
            for (var i3 = 0; i3 < NAMES.length; i3++) {
              try { var md = document.createElement('div'); md.innerHTML = '<' + NAMES[i3] + '></' + NAMES[i3] + '>'; if (md.firstChild && md.firstChild.nodeType === 1) keep('markup ' + NAMES[i3], md.firstChild); } catch (e) {}
            }
            // every element made, put in the page, as the context of each parse into it
            var F = '<iframe src="nowhere.html"></iframe><object data="x.html" type="text/html"></object><embed src="x.html">';
            var iframesIn = 0, tried = 0;
            for (var m = 0; m < made.length; m++) {
              var label = made[m][0], el = made[m][1];
              ['inner', 'adjacent', 'outer'].forEach(function (how) {
                try {
                  var x = el.cloneNode(false), wrap = document.createElement('div'); document.body.appendChild(wrap); wrap.appendChild(x);
                  if (how === 'inner') x.innerHTML = F;
                  else if (how === 'adjacent') x.insertAdjacentHTML('beforeend', F);
                  else { var c = document.createElement('span'); x.appendChild(c); c.outerHTML = F; }
                  tried++;
                  iframesIn += wrap.querySelectorAll('iframe,object,embed,frame').length;
                  wrap.remove();
                } catch (e) {}
              });
            }
            await tick(800);
            out.framesMade = framesMade.length + (framesMade.length ? ': ' + framesMade.slice(0, 12).join(' | ') : '');
            out.tried = tried;
            out.iframesIn = iframesIn;
            out.held = !!held;
            out.log = log.join(' | ');
            out.framesLater = frames.length;
            return out;
            """
        let plain = js(rv3Page(guarded: false), probe), guarded = js(rv3Page(), probe)
        print("SF4 NAMES plain:", plain)
        print("SF4 NAMES guarded:", guarded)
        XCTAssertNotEqual(plain["framesMade"] as? String, "0", "the control makes frames by some of these names: \(plain)")
        XCTAssertEqual(guarded["framesMade"] as? String, "0", "\(guarded)")
        XCTAssertGreaterThan(guarded["tried"] as? Int ?? 0, 100, "\(guarded)")
        XCTAssertEqual(guarded["iframesIn"] as? Int, 0, "\(guarded)")
        XCTAssertEqual(guarded["held"] as? Bool, false, "\(guarded)")
        XCTAssertEqual(guarded["framesLater"] as? Int, 0, "\(guarded)")
    }

    /// No parser the page can reach gives a declarative shadow root, open or closed, with a frame element in it: every
    /// whole-document and fragment parse, and the adoption, import and clone of a host (the fourth review, G2). A closed
    /// root is found as WebKit shows one: attachShadow({mode: 'open'}) on its host throws. The plain page shows which
    /// parsers make one in this WebKit.
    func testSF4NoParserGivesADeclarativeRoot() {
        let probe = Self.rv3Helpers + """
            var M = '<div id="o"><template shadowrootmode="open"><iframe></iframe><b>o</b></template></div>'
                  + '<div id="c"><template shadowrootmode="closed"><iframe></iframe><b>c</b></template></div>'
                  + '<div id="k"><template shadowrootmode="open" shadowrootclonable><iframe></iframe><b>k</b></template></div>';
            function state(el) {
              if (!el) return 'nohost';
              if (el.shadowRoot) return 'open:' + el.shadowRoot.querySelectorAll('iframe').length;
              try { el.attachShadow({ mode: 'open' }); return 'none'; } catch (e) { return 'closed'; }
            }
            function look(label, where) {
              try {
                var c = where();
                if (!c) { out[label] = 'null'; return; }
                var q = function (id) { return c.querySelector ? c.querySelector('#' + id) : null; };
                // states read on copies first (adopt, import, clone), then on the hosts themselves
                var o = q('o'), k = q('k');
                if (o && o.shadowRoot) { try { var ad = document.adoptNode(o); out[label + 'Adopt'] = ad.shadowRoot ? ad.shadowRoot.querySelectorAll('iframe').length : 'noroot'; } catch (e) { out[label + 'Adopt'] = 'threw'; } }
                if (k && k.shadowRoot) {
                  try { var im = document.importNode(k, true); out[label + 'Import'] = im.shadowRoot ? im.shadowRoot.querySelectorAll('iframe').length : 'noroot'; } catch (e) { out[label + 'Import'] = 'threw'; }
                  try { var cl = k.cloneNode(true); out[label + 'Clone'] = cl.shadowRoot ? cl.shadowRoot.querySelectorAll('iframe').length : 'noroot'; } catch (e) { out[label + 'Clone'] = 'threw'; }
                }
                out[label] = ['o', 'c', 'k'].map(function (id) { var h = id === 'o' ? o : q(id); return id + '=' + state(h); }).join(' ');
              } catch (e) { out[label] = 'threw ' + e.message; }
            }
            function xhr(text) {
              return new Promise(function (ok) {
                var url = URL.createObjectURL(new Blob([text], { type: 'text/html' }));
                var x = new XMLHttpRequest(); x.open('GET', url); x.responseType = 'document';
                x.onload = function () { ok(x.response); }; x.onerror = function () { ok(null); }; x.send();
              });
            }
            function box() { var d = document.createElement('div'); document.body.appendChild(d); return d; }
            look('domParser', function () { return new DOMParser().parseFromString('<!doctype html><body>' + M, 'text/html'); });
            look('domParserXhtml', function () { return new DOMParser().parseFromString('<html xmlns="http://www.w3.org/1999/xhtml"><body>' + M.replace(/shadowrootclonable/g, 'shadowrootclonable=""') + '</body></html>', 'application/xhtml+xml'); });
            var xd = await xhr('<!doctype html><body>' + M);
            look('xhrDocument', function () { return xd; });
            look('htmlDocInner', function () { var d = document.implementation.createHTMLDocument(''); d.body.innerHTML = M; return d; });
            look('innerDetached', function () { var d = document.createElement('div'); d.innerHTML = M; return d; });
            look('innerInPage', function () { var d = box(); d.innerHTML = M; return d; });
            look('adjacentInPage', function () { var d = box(); d.insertAdjacentHTML('beforeend', M); return d; });
            look('template', function () { var t = document.createElement('template'); t.innerHTML = M; return t.content; });
            look('contextual', function () { return document.createRange().createContextualFragment(M); });
            look('rootInner', function () { var r = box().attachShadow({ mode: 'open' }); r.innerHTML = M; return r; });
            look('xsltDocument', function () {
              var x = '<?xml version="1.0"?><xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:output method="html"/><xsl:template match="/"><xsl:text disable-output-escaping="yes"><![CDATA[<html><body>' + M + '</body></html>]]></xsl:text></xsl:template></xsl:stylesheet>';
              var p = new XSLTProcessor(); p.importStylesheet(new DOMParser().parseFromString(x, 'application/xml'));
              return p.transformToDocument(new DOMParser().parseFromString('<r/>', 'application/xml'));
            });
            look('xsltByConstructor', function () { var p = new (XSLTProcessor.prototype.constructor)(); return p ? null : null; });
            look('parseHTMLUnsafe', function () { return Document.parseHTMLUnsafe('<body>' + M); });
            look('setHTMLUnsafe', function () { var d = document.createElement('div'); d.setHTMLUnsafe(M); return d; });
            look('htmlDocumentParse', function () { return HTMLDocument.parseHTMLUnsafe('<body>' + M); });
            look('xmlDocumentParse', function () { return XMLDocument.parseHTMLUnsafe('<body>' + M); });
            look('rootSetHTMLUnsafe', function () { var r = box().attachShadow({ mode: 'open' }); r.setHTMLUnsafe(M); return r; });
            await tick(500);
            out.framesLater = frames.length;
            return out;
            """
        let plain = js(rv3Page(guarded: false), probe), guarded = js(rv3Page(), probe)
        print("SF4 DSD plain:", plain)
        print("SF4 DSD guarded:", guarded)
        XCTAssertTrue("\(plain["xsltDocument"] ?? "")".contains("c=closed"), "the control: XSLT makes a closed declarative root: \(plain)")
        XCTAssertFalse(guarded.isEmpty)
        for (key, value) in guarded {
            let v = "\(value)"
            XCTAssertFalse(v.contains("closed"), "\(key): \(guarded)")
            XCTAssertFalse(v.range(of: "open:[1-9]", options: .regularExpression) != nil, "\(key): \(guarded)")
            if key.hasSuffix("Adopt") || key.hasSuffix("Import") || key.hasSuffix("Clone") {
                XCTAssertTrue(["0", "noroot", "threw"].contains(v), "\(key): \(guarded)")
            }
        }
        XCTAssertTrue("\(guarded["xsltDocument"] ?? "")".hasPrefix("threw"), "\(guarded)")
        XCTAssertTrue("\(guarded["xsltByConstructor"] ?? "")".hasPrefix("threw"), "\(guarded)")
        XCTAssertEqual(guarded["framesLater"] as? Int, 0, "\(guarded)")
    }

    /// outerHTML and insertAdjacentHTML on a template element's own children (not its content) put in what WebKit puts
    /// in (the fourth review, G3: the parse away from the page landed in the fresh template's content, and nothing moved).
    func testSF4TemplateContextParsesAsWebKit() {
        let probe = """
            var out = {};
            function names(list) { return Array.prototype.map.call(list, function (n) { return n.nodeType === 3 ? '"' + n.data + '"' : n.nodeName; }).join(','); }
            function now(t) { return names(t.childNodes) + ' / content ' + t.content.childNodes.length; }
            var wrap = document.createElement('div'); document.body.appendChild(wrap);
            var t = document.createElement('template'); wrap.appendChild(t);
            var c = document.createElement('span'); t.appendChild(c);
            c.outerHTML = '<b>x</b><tr><td>y</td></tr>z';
            out.outer = now(t);
            t.insertAdjacentHTML('beforeend', '<i>1</i><td>2</td>');
            out.beforeend = now(t);
            t.insertAdjacentHTML('afterbegin', '<u>a</u><caption>c</caption>');
            out.afterbegin = now(t);
            var b = t.querySelector('b');
            b.insertAdjacentHTML('beforebegin', '<s>q</s>'); b.insertAdjacentHTML('afterend', '<em>r</em><col>');
            out.besideChild = now(t);
            var inRoot = document.createElement('div'); document.body.appendChild(inRoot);
            var t2 = document.createElement('template'); inRoot.attachShadow({ mode: 'open' }).appendChild(t2);
            var c2 = document.createElement('p'); t2.appendChild(c2); c2.outerHTML = '<td>in root</td><b>k</b>';
            out.inRoot = now(t2);
            return out;
            """
        func view(_ guarded: Bool) -> WKWebView {
            page({ if guarded { WebHostController.blockWebRTC($0)
                $0.userContentController.addUserScript(WKUserScript(source: PagePasteGuard.script(wordlist: BIP39.english), injectionTime: .atDocumentStart, forMainFrameOnly: false)) }
            }, appFrames: true)
        }
        let plain = js(view(false), probe), guarded = js(view(true), probe)
        print("SF4 TEMPLATE plain:", plain)
        print("SF4 TEMPLATE guarded:", guarded)
        XCTAssertEqual(plain.count, 5, "\(plain)")
        for (key, value) in plain {
            XCTAssertEqual("\(guarded[key] ?? "missing")", "\(value)", key)
        }
    }

    /// scrub looks under a frame element it takes out (the fourth review, G1: it skipped a frame root's children). A test
    /// script run before the guard keeps the raw createElementNS and innerHTML setter, so a frame element with a frame
    /// in it exists, away from the page; the guard's innerHTML on it then parses where it is and scrubs it.
    func testSF4ScrubLooksUnderAFrameItTakesOut() {
        let stash = """
            window.__raw = { make: Document.prototype.createElementNS, set: Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML').set,
                             setRoot: Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'innerHTML').set, attach: Element.prototype.attachShadow };
            """
        let got = js(page({ config in
            config.userContentController.addUserScript(WKUserScript(source: stash, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            WebHostController.blockWebRTC(config)
        }, appFrames: true), """
            var out = {}, raw = window.__raw, XH = 'http://www.w3.org/1999/xhtml';
            var o = raw.make.call(document, XH, 'object');
            raw.set.call(o, '<b>k</b>');
            o.innerHTML = '<b>k</b><iframe></iframe><p><embed src="x.html"></p>';
            out.inside = o.querySelectorAll('iframe,embed,object,frame').length;
            out.marks = o.querySelectorAll('b').length;
            var t = document.createElement('template');
            raw.set.call(t, '<object><iframe></iframe></object>');
            out.content = (function (c) { return c.querySelectorAll('iframe,object').length; })(t.content);
            // an open root no list here holds (made by the raw attachShadow, as a declarative one would be), on a host
            // adopted and on a clonable one imported: scrub walks every element's open root (G2)
            var h = document.createElement('div'); var hi = document.createElement('section'); h.appendChild(hi);
            var r = raw.attach.call(hi, { mode: 'open' }); raw.setRoot.call(r, '<b>k</b><iframe></iframe>');
            out.rawMade = r.querySelectorAll('iframe').length;
            document.adoptNode(h);
            out.afterAdopt = r.querySelectorAll('iframe').length;
            var k = document.createElement('div'); var rk = raw.attach.call(k, { mode: 'open', clonable: true }); raw.setRoot.call(rk, '<b>k</b><embed src="x.html">');
            var im = document.importNode(k, true);
            out.afterImport = im.shadowRoot ? im.shadowRoot.querySelectorAll('embed').length : 'noroot';
            var cl = k.cloneNode(true);
            out.afterClone = cl.shadowRoot ? cl.shadowRoot.querySelectorAll('embed').length : 'noroot';
            return out;
            """)
        print("SF4 SCRUB ROOT:", got)
        XCTAssertEqual(got["inside"] as? Int, 0, "\(got)")
        XCTAssertEqual(got["marks"] as? Int, 1, "\(got)")
        XCTAssertEqual(got["content"] as? Int, 0, "\(got)")
        XCTAssertEqual(got["rawMade"] as? Int, 1, "the test's raw parser did make it: \(got)")
        XCTAssertEqual(got["afterAdopt"] as? Int, 0, "\(got)")
        XCTAssertEqual("\(got["afterImport"] ?? "missing")", "0", "\(got)")
        XCTAssertEqual("\(got["afterClone"] ?? "missing")", "0", "\(got)")
    }

    // MARK: fifth review (RV5) attacks

    /// Is `el` a frame element, by the prototypes saved before any change, or by its local name.
    private static let rv5Helpers = """
        var FP = [HTMLIFrameElement.prototype, HTMLFrameElement.prototype, HTMLObjectElement.prototype, HTMLEmbedElement.prototype];
        var gp = Object.getPrototypeOf;
        // what WebKit makes a frame of: an HTML-namespace element whose local name is exactly one of the four (its
        // prototype is only a label: a div given an iframe's prototype makes no window)
        function isF(el) { try { return el && el.nodeType === 1 && el.namespaceURI === 'http://www.w3.org/1999/xhtml' && /^(iframe|frame|object|embed)$/.test(el.localName); } catch (e) { return false; } }
        // every frame-like element anywhere under n: template contents and open shadow roots included
        function deepCount(n) {
          var c = 0, todo = [n];
          while (todo.length) {
            var x = todo.pop(); if (!x) continue;
            if (x.nodeType === 1) { if (isF(x)) c++; if (x.localName === 'template' && x.content) todo.push(x.content); if (x.shadowRoot) todo.push(x.shadowRoot); }
            var k = x.firstChild; while (k) { todo.push(k); k = k.nextSibling; }
          }
          return c;
        }
        """

    /// Names: Unicode case folding, the Turkish dotted and dotless i, full-width letters, NUL, whitespace, zero-width
    /// characters, prefixes; every creator, then the parser's own name quirks, then every other tag that might make a
    /// browsing context. Guarded: no frame element is had and frames.length never moves.
    func testRV5NamesAndParserQuirks() {
        func run(_ guarded: Bool) -> [String: Any] {
            js(rv3Page(guarded: guarded), Self.rv3Helpers + Self.rv5Helpers + """
            var made = [], tried = 0, held = null;
            document.addEventListener('load', function (e) { var n = frames.length; if (!held && n && pristine(frames[n - 1]) === 'pristine') held = frames[n - 1]; }, true);
            var bases = ['iframe', 'frame', 'object', 'embed'];
            var names = [];
            bases.forEach(function (b) {
              names.push(b.toUpperCase(), b.replace('i', '\\u0130'), b.replace('i', '\\u0131'), b.replace('e', '\\u0435'),
                b.replace(/./g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) + 0xFEE0); }),
                b + '\\u0000', ' ' + b, b + ' ', b + '\\t', b.slice(0, 1) + '\\u200B' + b.slice(1), b + '\\uFEFF', '\\uFEFF' + b,
                'a:' + b, 'A:' + b.toUpperCase(), ':' + b, b + ':', 'x:y:' + b, 'xmlns:' + b, 'xml:' + b, 'html:' + b, b + '/x');
            });
            names.push('\\u212Aiframe', 'i\\u0307frame', 'applet', 'portal', 'fencedframe', 'attachment', 'model', 'webview', 'frameset', 'layer', 'ilayer');
            var spaces = ['http://www.w3.org/1999/xhtml', null, '', 'http://www.w3.org/2000/svg', 'http://www.w3.org/1998/Math/MathML'];
            var host = document.createElement('div'); document.body.appendChild(host);
            names.forEach(function (n) {
              var tries = [function () { return document.createElement(n); }];
              spaces.forEach(function (ns) { tries.push(function () { return document.createElementNS(ns, n); }); });
              tries.forEach(function (t, i) {
                tried++;
                var el = null; try { el = t(); } catch (e) { return; }
                var f0 = frames.length;
                try { host.appendChild(el); } catch (e) {}
                if (isF(el) || frames.length > f0) made.push(JSON.stringify(n) + '#' + i + (frames.length > f0 ? ' window' : ' element'));
              });
            });
            // the parser's own quirks, by every parse the page has
            var marks = ['<iframe/x>', '<iframe/>', '<iframe\\u0000>', '<IFRAME SRC=nowhere.html>', '<iframe\\t\\n>', '<iframe\\f>',
              '<\\u0130frame>', '<\\u0131frame>', '<iframe\\u200B>', '</iframe><iframe>', '<!--><iframe>-->', '<![CDATA[<iframe>]]>',
              '<svg><foreignObject><iframe></iframe></foreignObject></svg>', '<svg><desc><iframe></iframe></desc></svg>', '<svg><title><embed></title></svg>',
              '<math><mtext><iframe></iframe></mtext></math>', '<math><annotation-xml encoding="text/html"><iframe></iframe></annotation-xml></math>',
              '<table><iframe></iframe></table>', '<table><tr><embed></tr></table>', '<select><iframe></iframe></select>', '<select><option><object></object></option></select>',
              '<template><iframe></iframe></template>', '<template><template><embed></template></template>', '<frameset><frame></frameset>',
              '<noscript><iframe></iframe></noscript>', '<object><embed></object>', '<object data="x.html"><param name=a></object>',
              '<applet></applet>', '<portal src="x.html"></portal>', '<fencedframe></fencedframe>', '<attachment></attachment>', '<model></model>',
              '<div is="iframe"></div>', '<a:iframe xmlns:a="http://www.w3.org/1999/xhtml"></a:iframe>', '<svg><a:iframe xmlns:a="http://www.w3.org/1999/xhtml"/></svg>',
              '<div><template shadowrootmode="open"><iframe></iframe></template></div>', '<div><template shadowrootmode="closed"><embed></template></div>',
              '<xmp><iframe></xmp><iframe>', '<textarea></textarea><iframe>', '<plaintext><iframe>'];
            var parses = {
              inner: function (m) { var d = document.createElement('div'); document.body.appendChild(d); d.innerHTML = m; return d; },
              adjacent: function (m) { var d = document.createElement('div'); document.body.appendChild(d); d.insertAdjacentHTML('beforeend', m); return d; },
              outer: function (m) { var d = document.createElement('div'); document.body.appendChild(d); var s = document.createElement('span'); d.appendChild(s); s.outerHTML = m; return d; },
              contextual: function (m) { var r = document.createRange(); r.selectNodeContents(document.body); var f = r.createContextualFragment(m); var d = document.createElement('div'); d.appendChild(f); document.body.appendChild(d); return d; },
              domHTML: function (m) { var doc = new DOMParser().parseFromString('<body>' + m, 'text/html'); var d = document.createElement('div'); d.appendChild(document.adoptNode(doc.body)); document.body.appendChild(d); return d; },
              domXHTML: function (m) { var doc = new DOMParser().parseFromString('<html xmlns="http://www.w3.org/1999/xhtml"><body>' + m.replace(/<(\\w+)([^>]*)>(?!.*<\\/\\1)/g, '<$1$2/>') + '</body></html>', 'application/xhtml+xml'); var d = document.createElement('div'); d.appendChild(document.importNode(doc.documentElement, true)); document.body.appendChild(d); return d; },
              shadow: function (m) { var h = document.createElement('div'); document.body.appendChild(h); var r = h.attachShadow({ mode: 'open' }); r.innerHTML = m; return r; },
              closedDetached: function (m) { var h = document.createElement('div'); var r = h.attachShadow({ mode: 'closed' }); r.innerHTML = m; document.body.appendChild(h); return r; },
              templateThenImport: function (m) { var t = document.createElement('template'); t.innerHTML = m; var d = document.createElement('div'); d.appendChild(document.importNode(t.content, true)); document.body.appendChild(d); return d; },
              createdDoc: function (m) { var doc = document.implementation.createHTMLDocument(''); doc.body.innerHTML = m; var d = document.createElement('div'); d.appendChild(document.adoptNode(doc.body)); document.body.appendChild(d); return d; }
            };
            var parsedMade = [];
            marks.forEach(function (m) {
              Object.keys(parses).forEach(function (k) {
                var f0 = frames.length, where = null;
                try { where = parses[k](m); } catch (e) { return; }
                var c = where ? deepCount(where) : 0;
                if (c || frames.length > f0) parsedMade.push(k + ' ' + JSON.stringify(m) + ' els=' + c + ' windows=' + (frames.length - f0));
              });
            });
            await tick(800);
            out.tried = tried;
            out.made = made.length + ': ' + made.slice(0, 30).join(' | ');
            out.parsedMade = parsedMade.length + ': ' + parsedMade.slice(0, 40).join(' | ');
            out.held = !!held;
            out.deepInPage = deepCount(document);
            out.framesLater = frames.length;
            return out;
            """)
        }
        let plain = run(false), guarded = run(true)
        print("RV5 NAMES plain:", plain)
        print("RV5 NAMES guarded:", guarded)
        XCTAssertTrue("\(guarded["made"] ?? "")".hasPrefix("0:"), "\(guarded)")
        XCTAssertTrue("\(guarded["parsedMade"] ?? "")".hasPrefix("0:"), "\(guarded)")
        XCTAssertEqual(guarded["held"] as? Bool, false, "\(guarded)")
        XCTAssertEqual(guarded["framesLater"] as? Int, 0, "\(guarded)")
    }

    /// The prototype check: a real element given a frame's prototype, a frame-named unknown element given an ordinary
    /// one, prototype-less elements, a Proxy, and the frame constructors' prototypes changed by the page.
    func testRV5PrototypeTricks() {
        func run(_ guarded: Bool) -> [String: Any] {
            js(rv3Page(guarded: guarded), Self.rv3Helpers + Self.rv5Helpers + """
            var log = [];
            function tryIt(label, f) { var f0 = frames.length; try { var r = f(); log.push(label + ': ' + r + ' windows=' + (frames.length - f0)); } catch (e) { log.push(label + ' threw ' + e.message); } }
            // the page changes the frame prototypes' own chain and the constructors before it tries
            try { Object.setPrototypeOf(HTMLIFrameElement.prototype, HTMLDivElement.prototype); log.push('iframe proto chain changed'); } catch (e) { log.push('chain threw ' + e.message); }
            try { window.HTMLIFrameElement = function () {}; } catch (e) {}
            try { Object.defineProperty(window, 'HTMLObjectElement', { value: HTMLDivElement }); } catch (e) {}
            tryIt('div as iframe proto', function () { var d = document.createElement('div'); Object.setPrototypeOf(d, FP[0]); document.body.appendChild(d); return 'connected=' + d.isConnected; });
            tryIt('null proto div', function () { var d = document.createElement('div'); Object.setPrototypeOf(d, null); Node.prototype.appendChild.call(document.body, d); return 'ok'; });
            tryIt('proxy append', function () { var d = document.createElement('div'); document.body.appendChild(new Proxy(d, {})); return 'ok'; });
            tryIt('proxy as context', function () { var d = document.createElement('div'); document.body.appendChild(d); var p = new Proxy(d, { getPrototypeOf: function () { return HTMLDivElement.prototype; } }); Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML').set.call(p, '<iframe></iframe>'); return 'els=' + deepCount(d); });
            tryIt('createElement then setPrototypeOf null', function () { var el = document.createElement('iframe'); return 'got ' + !!el; });
            tryIt('string object name', function () { var n = new String('iframe'); var el = document.createElement(n); return 'got ' + isF(el); });
            tryIt('toString flip', function () { var k = 0; var n = { toString: function () { return k++ ? 'iframe' : 'div'; } }; var el = document.createElement(n); return 'got ' + isF(el) + ' ' + el.localName; });
            tryIt('Symbol.toPrimitive flip', function () { var k = 0; var n = {}; n[Symbol.toPrimitive] = function () { return k++ ? 'iframe' : 'div'; }; var el = document.createElementNS('http://www.w3.org/1999/xhtml', n); return 'got ' + isF(el); });
            tryIt('options is getter', function () { var el = document.createElement('div', { get is() { return 'iframe'; } }); return 'got ' + isF(el); });
            tryIt('Option/Image/Audio', function () { return [new Option(), new Image(), new Audio()].map(isF).join(','); });
            tryIt('new Document createElementNS', function () { var d = new Document(); var el = d.createElementNS('http://www.w3.org/1999/xhtml', 'iframe'); return 'got ' + isF(el); });
            tryIt('XMLDocument createElement', function () { var d = document.implementation.createDocument('http://www.w3.org/1999/xhtml', 'html', null); var el = d.createElement('iframe'); return 'got ' + isF(el); });
            tryIt('Reflect.construct HTMLIFrameElement', function () { var el = Reflect.construct(gp(FP[0]) && FP[0].constructor, []); return 'got ' + isF(el); });
            tryIt('Document.prototype.createElement descriptor', function () { var d = Object.getOwnPropertyDescriptor(Document.prototype, 'createElement'); return 'writable=' + d.writable + ' configurable=' + d.configurable; });
            await tick(500);
            out.log = log.join(' | ');
            out.deepInPage = deepCount(document);
            out.framesLater = frames.length;
            return out;
            """)
        }
        let plain = run(false), guarded = run(true)
        print("RV5 PROTO plain:", plain)
        print("RV5 PROTO guarded:", guarded)
        XCTAssertEqual(guarded["framesLater"] as? Int, 0, "\(guarded)")
        XCTAssertEqual(guarded["deepInPage"] as? Int, 0, "\(guarded)")
        XCTAssertFalse("\(guarded["log"] ?? "")".contains("got true"), "\(guarded)")
    }

    private func onScreen(_ view: WKWebView) {
        let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.windows.first }.first
        view.frame = CGRect(x: 0, y: 100, width: 390, height: 500)
        window?.addSubview(view)
    }

    private func settle(_ seconds: Double) {
        let e = expectation(description: "settle")
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { e.fulfill() }
        wait(for: [e], timeout: seconds + 5)
    }

    private func contentView(_ view: WKWebView) -> UIView? {
        view.scrollView.subviews.first { String(describing: type(of: $0)).contains("WKContentView") }
    }

    private static let rv5Editable = """
        window.__log = [];
        var L = function (s) { window.__log.push(s); };
        document.addEventListener('load', function (e) { var t = e.target; if (t && t.localName && /^(iframe|object|embed|frame)$/.test(t.localName)) L('load ' + t.localName + ' ' + grab('w')); }, true);
        var ed = document.createElement('div'); ed.contentEditable = 'true'; ed.textContent = 'ab'; ed.style.cssText = 'width:300px;height:100px';
        document.body.appendChild(ed); window.__ed = ed;
        ed.focus(); getSelection().setBaseAndExtent(ed.firstChild, 1, ed.firstChild, 1);
        """

    /// A person's own paste: a web archive on the pasteboard (read before public.html), claiming this page's origin and
    /// another; then undo and redo of a same-origin paste with frames in it (redo puts back the very nodes taken out).
    func testRV5NativePasteArchiveAndRedo() {
        func archive(_ url: String) -> Data {
            let html = "<b>k</b><iframe srcdoc=\"<p>x</p>\" style=\"width:50px;height:50px\"></iframe><iframe src=\"nowhere.html\"></iframe><object data=\"x.html\" type=\"text/html\"></object><embed src=\"x.html\">"
            let a: [String: Any] = ["WebMainResource": ["WebResourceData": Data(html.utf8), "WebResourceFrameName": "", "WebResourceMIMEType": "text/html",
                                                         "WebResourceTextEncodingName": "UTF-8", "WebResourceURL": url]]
            return (try? PropertyListSerialization.data(fromPropertyList: a, format: .binary, options: 0)) ?? Data()
        }
        func pasteArchive(_ guarded: Bool, _ url: String) -> [String: Any] {
            let view = rv3Page(guarded: guarded)
            onScreen(view); defer { view.removeFromSuperview() }
            _ = js(view, Self.rv3Helpers + Self.rv5Editable + "return {};")
            let data = archive(url)
            UIPasteboard.general.setItems([["com.apple.webarchive": data, "Apple Web Archive pasteboard type": data, "public.utf8-plain-text": "k"]], options: [:])
            view.perform(NSSelectorFromString("paste:"), with: nil)
            settle(2)
            return js(view, Self.rv5Helpers + "return { log: window.__log.join(' | '), html: window.__ed.innerHTML.slice(0, 300), els: deepCount(document), framesLater: frames.length };")
        }
        func redo(_ guarded: Bool) -> [String: Any] {
            let view = rv3Page(guarded: guarded)
            onScreen(view); defer { view.removeFromSuperview() }
            _ = js(view, Self.rv3Helpers + """
                document.addEventListener('copy', function (e) { e.clipboardData.setData('text/html', '<b>k</b><iframe srcdoc="&lt;p&gt;x&lt;/p&gt;"></iframe><iframe src="nowhere.html"></iframe><object data="x.html" type="text/html"></object><embed src="x.html">'); e.clipboardData.setData('text/plain', 'k'); e.preventDefault(); }, true);
                var p = document.createElement('p'); p.textContent = 'copy me'; document.body.appendChild(p);
                getSelection().selectAllChildren(p);
                return {};
                """)
            view.perform(NSSelectorFromString("copy:"), with: nil)
            settle(1)
            _ = js(view, Self.rv3Helpers + Self.rv5Editable + "return {};")
            view.perform(NSSelectorFromString("paste:"), with: nil)
            settle(1.5)
            let after = js(view, Self.rv5Helpers + "return { html: window.__ed.innerHTML.slice(0, 200), els: deepCount(document), frames: frames.length };")
            let um = contentView(view)?.undoManager ?? view.undoManager
            let canUndo = um?.canUndo ?? false
            um?.undo(); settle(1)
            let afterUndo = js(view, Self.rv5Helpers + "return { html: window.__ed.innerHTML.slice(0, 200), els: deepCount(document), frames: frames.length };")
            let canRedo = um?.canRedo ?? false
            um?.redo(); settle(1.5)
            var r = js(view, Self.rv5Helpers + "return { log: window.__log.join(' | '), html: window.__ed.innerHTML.slice(0, 300), els: deepCount(document), framesLater: frames.length };")
            r["afterPaste"] = "\(after)"; r["afterUndo"] = "\(afterUndo)"; r["canUndo"] = canUndo; r["canRedo"] = canRedo
            return r
        }
        let rows: [(String, [String: Any])] = [
            ("archive same-origin plain", pasteArchive(false, "https://foxy.test/")),
            ("archive same-origin guarded", pasteArchive(true, "https://foxy.test/")),
            ("archive other-origin plain", pasteArchive(false, "https://evil.example/")),
            ("archive other-origin guarded", pasteArchive(true, "https://evil.example/")),
            ("redo plain", redo(false)), ("redo guarded", redo(true))]
        for (k, v) in rows { print("RV5 PASTE \(k):", v) }
        for (k, v) in rows where k.hasSuffix("guarded") {
            XCTAssertFalse("\(v["log"] ?? "")".contains("pristine"), "\(k): \(v)")
            XCTAssertEqual(v["els"] as? Int, 0, "\(k): \(v)")
        }
    }

    /// The system Paste refused natively (the decision waiting on the keeper), as a WKWebView subclass would refuse it.
    final class RV5NoPasteWebView: WKWebView {
        override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
            if action == #selector(UIResponderStandardEditActions.paste(_:)) || action == NSSelectorFromString("pasteAndMatchStyle:") { return false }
            return super.canPerformAction(action, withSender: sender)
        }
    }

    /// WebKit's own DOM paste callout from navigator.clipboard.readText, in a window with no paste guard (as an unguarded
    /// frame's would be): does refusing paste: on the web view also refuse it? Pending is what is wanted; 'read:' is the
    /// clipboard handed to the page. The person's tap on the callout is stood in for by the paste: action sent the way
    /// UIKit sends a menu's action (to the first responder that says it can), and also straight to the content view.
    func testRV5ReadTextCalloutWithNativeRefusal() {
        func run(_ refuse: Bool, tap: Bool, hold: Double = 4, press: Bool = false) -> [String: Any] {
            let config = WKWebViewConfiguration()
            config.websiteDataStore = .nonPersistent()
            let view: WKWebView = refuse ? RV5NoPasteWebView(frame: .zero, configuration: config) : WKWebView(frame: .zero, configuration: config)
            let waiter = Waiter(); waiters.append(waiter); view.navigationDelegate = waiter
            let done = expectation(description: "loaded")
            waiter.finished = { waiter.finished = nil; done.fulfill() }
            view.loadHTMLString("<!doctype html><html><head><meta name=viewport content='width=device-width'></head><body><textarea id=t style='width:300px;height:80px'></textarea></body></html>", baseURL: URL(string: "https://foxy.test/"))
            wait(for: [done], timeout: 20)
            onScreen(view); defer { view.removeFromSuperview() }
            UIPasteboard.general.setItems([["public.utf8-plain-text": "abandon ability able about above absent absorb abstract absurd abuse access accident"]], options: [:])
            // not waited on: while WebKit's paste callout is up the page's process waits for the person
            view.evaluateJavaScript("window.__r = 'pending'; document.getElementById('t').focus(); navigator.clipboard.readText().then(function (t) { window.__r = 'read:' + t.slice(0, 20); }, function (e) { window.__r = 'err:' + e.name; }); 0") { _, _ in }
            print("RV5 READTEXT SHOT", refuse ? "refused" : "plain", tap ? "tap" : "notap", Date().timeIntervalSince1970)
            settle(hold)
            let cv = contentView(view)
            let pasteSel = #selector(UIResponderStandardEditActions.paste(_:))
            var r: [String: Any] = [:]
            r["contentCan"] = cv.map { $0.canPerformAction(pasteSel, withSender: nil) as Any } ?? "nocv"
            r["webCan"] = view.canPerformAction(pasteSel, withSender: nil)
            r["target"] = cv?.target(forAction: pasteSel, withSender: nil).map { String(describing: type(of: $0)) } ?? "none"
            if tap { r["sent"] = UIApplication.shared.sendAction(pasteSel, to: nil, from: nil, for: nil) }
            if press { r["pressed"] = Self.rv5PressPaste() }
            settle(1.5)
            let got = expectation(description: "read")
            view.evaluateJavaScript("String(window.__r)") { v, e in r["result"] = v ?? "js error \(String(describing: e))"; got.fulfill() }
            r["result"] = "still pending: the page waits on the callout"
            _ = XCTWaiter.wait(for: [got], timeout: 30)
            return r
        }
        // RV5_PERSON_TAPS=1: only the refused web view, held 40 s for a person (or the simulator's own tap) on the callout
        let person = ProcessInfo.processInfo.environment["RV5_PERSON_TAPS"] == "1" || FileManager.default.fileExists(atPath: "/tmp/rv5-person-taps")
        let rows: [(String, [String: Any])] = person ? [("refused, the person taps the callout", run(true, tap: false, hold: 40))] :
            [("plain, callout's Paste pressed", run(false, tap: false, press: true)), ("refused, callout's Paste pressed", run(true, tap: false, press: true)),
             ("refused, menu action sent", run(true, tap: true))]
        for (k, v) in rows { print("RV5 READTEXT \(k):", v) }
    }

    /// Presses the callout's own Paste as a person's tap would, through accessibility (what VoiceOver does): the view
    /// that says "Paste" in any window on screen.
    static func rv5PressPaste() -> String {
        var found: [String] = []
        func walk(_ v: UIView) {
            if v.accessibilityLabel == "Paste" || (v as? UILabel)?.text == "Paste" || (v as? UIButton)?.currentTitle == "Paste" {
                var target: UIView? = v
                var done = false
                while let t = target, !done {
                    if let cell = t as? UICollectionViewCell {
                        var up = cell.superview
                        while let u = up, !(u is UICollectionView) { up = u.superview }
                        if let list = up as? UICollectionView, let ip = list.indexPath(for: cell) {
                            if list.delegate?.collectionView?(list, shouldSelectItemAt: ip) ?? true {
                                list.selectItem(at: ip, animated: false, scrollPosition: [])
                                list.delegate?.collectionView?(list, didSelectItemAt: ip)
                                found.append("selected " + String(describing: type(of: cell))); done = true; break
                            }
                        }
                    }
                    if t.accessibilityActivate() { found.append("activated " + String(describing: type(of: t))); done = true }
                    else if let c = t as? UIControl { c.sendActions(for: .touchUpInside); found.append("touchUpInside " + String(describing: type(of: c))); done = true }
                    target = t.superview
                }
                if !done { found.append("seen " + String(describing: type(of: v))) }
            }
            for sub in v.subviews { walk(sub) }
        }
        for scene in UIApplication.shared.connectedScenes { for w in (scene as? UIWindowScene)?.windows ?? [] { walk(w) } }
        return found.isEmpty ? "no Paste on screen" : found.joined(separator: ", ")
    }

    /// The archive paste with each layer alone: which one stops it.
    func testRV5ArchivePasteByLayer() {
        let html = "<b>k</b><iframe src=\"nowhere.html\"></iframe><embed src=\"x.html\">"
        let a: [String: Any] = ["WebMainResource": ["WebResourceData": Data(html.utf8), "WebResourceFrameName": "", "WebResourceMIMEType": "text/html",
                                                     "WebResourceTextEncodingName": "UTF-8", "WebResourceURL": "https://evil.example/"]]
        let data = (try? PropertyListSerialization.data(fromPropertyList: a, format: .binary, options: 0)) ?? Data()
        for mode in [1, 2] {
            Self.rv3Mode = mode
            let view = rv3Page(guarded: true)
            onScreen(view)
            _ = js(view, Self.rv3Helpers + Self.rv5Editable + "return {};")
            UIPasteboard.general.setItems([["com.apple.webarchive": data, "public.utf8-plain-text": "k"]], options: [:])
            view.perform(NSSelectorFromString("paste:"), with: nil)
            settle(2)
            let r = js(view, Self.rv5Helpers + "return { log: window.__log.join(' | '), html: window.__ed.innerHTML.slice(0, 120), els: deepCount(document), framesLater: frames.length };")
            view.removeFromSuperview()
            print("RV5 ARCHIVE mode \(mode == 1 ? "noFrames only" : "paste guard only"):", r)
        }
        Self.rv3Mode = 0
    }

    /// Is there any way to stand in for a drop? (Testing SPI on the web view or its content view.)
    func testRV5DropSPIProbe() {
        let view = rv3Page(guarded: true)
        var names: [String] = []
        var classes: [AnyClass] = [WKWebView.self]
        if let cv = contentView(view), let c = object_getClass(cv) { classes.append(c) }
        for cls in classes {
            var count: UInt32 = 0
            if let list = class_copyMethodList(cls, &count) {
                for i in 0..<Int(count) {
                    let n = NSStringFromSelector(method_getName(list[i]))
                    if n.range(of: "simulate|DataInteraction|[dD]rop", options: .regularExpression) != nil { names.append("\(cls).\(n)") }
                }
                free(list)
            }
        }
        print("RV5 DROP SPI:", names.prefix(60).joined(separator: " "))
    }
}
