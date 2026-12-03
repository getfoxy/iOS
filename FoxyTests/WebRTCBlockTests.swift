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
        /// child frame stays on its first window. Off, every navigation is allowed.
        var cancelsFrames = false
        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            decisionHandler(!cancelsFrames || navigationAction.targetFrame?.isMainFrame == true ? .allow : .cancel)
        }
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finished?() }
    }

    private var waiters: [Waiter] = []

    /// The app's page policy for frames, as the page carries it.
    private static let csp = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self'; frame-src 'none'\">"

    /// `appFrames`: child frame navigations are cancelled as the app cancels them (Waiter.cancelsFrames).
    private func page(_ setUp: (WKWebViewConfiguration) -> Void, head: String = "", appFrames: Bool = false) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        setUp(config)
        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 300, height: 300), configuration: config)
        let waiter = Waiter()
        waiter.cancelsFrames = appFrames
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
        let marked = js(page({ _ in }, appFrames: true), everyFrameByMarkup)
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
}
