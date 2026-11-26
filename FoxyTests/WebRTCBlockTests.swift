import XCTest
import WebKit
@testable import Foxy

/// No WebRTC in the page (FOXY-HIGH-26), in a real WKWebView set up as the app sets its own
/// (`WebHostController.blockWebRTC`: the script only, the keeper's choice for build 3, 2026-11-26). What the script
/// guarantees is asserted: RTCPeerConnection and navigator.mediaDevices are undefined in the main frame, in a fresh
/// about:blank frame, in any frame read through contentWindow, and against a page that has shadowed the built-ins the
/// script calls. What it cannot reach is kept as a KNOWN GAP, strict expected failures (so each is noticed the day it
/// closes): the first window of a srcdoc or src= frame, read as `frames[n]`, which in the app keeps WebRTC for the
/// frame's whole life because the app cancels the frame's navigation, and the working constructor taken from it
/// (REVIEW-b32-ios-native R1). A control web view without the script shows the probe sees WebRTC and the camera when
/// they are there.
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

    func testTheScriptIsAddedAsTheAppAddsIt() {
        let config = WKWebViewConfiguration()
        WebHostController.blockWebRTC(config)
        XCTAssertTrue(config.userContentController.userScripts.contains {
            $0.source == WebHostController.noWebRTC && $0.injectionTime == .atDocumentStart && !$0.isForMainFrameOnly
        })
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
    }

    /// The entry of `later` for child frame `i` (0 blank, 1 srcdoc, 2 src=), read again 1.5 s after it was added.
    private static func later(_ got: [String: Any], _ i: Int) -> String? {
        let parts = (got["later"] as? String)?.split(separator: ",").map(String.init) ?? []
        return i < parts.count ? parts[i] : nil
    }

    /// With frame navigations allowed, and cancelled as the app cancels them.
    func testWhatTheScriptCovers() {
        for appFrames in [false, true] {
            for head in ["", Self.csp] {
                let got = js(page({ WebHostController.blockWebRTC($0) }, head: head, appFrames: appFrames), everyFrame)
                let say = (head.isEmpty ? "no page policy" : "the app's frame-src 'none'")
                    + (appFrames ? ", frames cancelled as the app cancels them" : ", frames allowed")
                for key in ["main", "mainWebkit", "mainChannel", "mainMedia", "blank", "blankWebkit", "blankMedia"] {
                    XCTAssertEqual(got[key] as? String, "undefined", "\(key) with \(say): \(got)")
                }
                XCTAssertEqual(got["viaContentWindow"] as? String, "undefined,undefined,undefined", "\(say): \(got)")
                XCTAssertEqual(Self.later(got, 0), "undefined", "blank frame 1.5 s later, \(say): \(got)")
            }
        }
    }

    /// KNOWN GAP, FOXY-HIGH-26 (REVIEW-b32-ios-native R1), left open by the keeper for build 3 (script only, App Store
    /// review risk of WebKit's peerConnectionEnabled switch). With child frame navigations cancelled as the app cancels
    /// them, a srcdoc or src= frame never leaves its first window, and that window keeps WebRTC for the frame's whole
    /// life: at once, and still 1.5 s later. A constructor taken from it works. Each is its own strict expected failure,
    /// so WebKit closing any one of them fails this test, and the gap's words in THREAT-MODEL.md are looked at again.
    func testKnownGapAFramesFirstWindow() {
        for head in ["", Self.csp] {
            let got = js(page({ WebHostController.blockWebRTC($0) }, head: head, appFrames: true), everyFrame)
            let say = (head.isEmpty ? "no page policy" : "the app's frame-src 'none'") + ", frames cancelled as the app cancels them"
            XCTExpectFailure("FOXY-HIGH-26 KNOWN GAP: a srcdoc frame's first window keeps WebRTC, at once and later (\(say))",
                             strict: true) {
                XCTAssertEqual(got["srcdoc"] as? String, "undefined", "srcdoc frame at once, \(say): \(got)")
                XCTAssertEqual(Self.later(got, 1), "undefined", "srcdoc frame 1.5 s later, \(say): \(got)")
            }
            XCTExpectFailure("FOXY-HIGH-26 KNOWN GAP: a src= frame's first window keeps WebRTC, at once and later (\(say))",
                             strict: true) {
                XCTAssertEqual(got["src"] as? String, "undefined", "src= frame at once, \(say): \(got)")
                XCTAssertEqual(Self.later(got, 2), "undefined", "src= frame 1.5 s later, \(say): \(got)")
            }
            XCTExpectFailure("FOXY-HIGH-26 KNOWN GAP: a constructor taken from a frame's first window works (\(say))",
                             strict: true) {
                XCTAssertEqual(got["steal"] as? String, "none", "a constructor was taken from a child frame, \(say): \(got)")
            }
            for key in ["srcdocWebkit", "srcdocMedia", "srcWebkit", "srcMedia"] {
                print("[FOXY-HIGH-26 gap] \(key) with \(say): \(got[key] ?? "nil")")
            }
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
