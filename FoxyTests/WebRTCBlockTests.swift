import XCTest
import WebKit
@testable import Foxy

/// No WebRTC in any frame of the page (keeper 2026-11-26, FOXY-HIGH-26; REVIEW-b32-ios-native R1), in a real WKWebView
/// set up as the app sets its own (`WebHostController.blockWebRTC`): RTCPeerConnection is undefined in the main frame,
/// in a fresh about:blank frame, and in the first window of a srcdoc or src= frame read at once as `frames[n]`, which no
/// document-start script reaches; so no constructor can be taken from a child frame. A control web view without the
/// block shows the probe would see WebRTC if it were there.
final class WebRTCBlockTests: XCTestCase {
    private final class Waiter: NSObject, WKNavigationDelegate {
        var finished: (() -> Void)?
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finished?() }
    }

    private var waiters: [Waiter] = []

    /// The app's page policy for frames, as the page carries it.
    private static let csp = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self'; frame-src 'none'\">"

    private func page(_ setUp: (WKWebViewConfiguration) -> Void, head: String = "") -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        setUp(config)
        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 300, height: 300), configuration: config)
        let waiter = Waiter()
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

    func testWebKitsOwnSwitchesAreThereAndOff() {
        let config = WKWebViewConfiguration()
        XCTAssertFalse(WebHostController.webKitSwitchesAreOff(config.preferences), "WebKit has WebRTC on by default")
        WebHostController.blockWebRTC(config)
        XCTAssertTrue(WebHostController.webKitSwitchesAreOff(config.preferences),
                      "this WebKit no longer answers peerConnectionEnabled/mediaDevicesEnabled: only the script is left")
        XCTAssertTrue(config.userContentController.userScripts.contains {
            $0.source == WebHostController.noWebRTC && $0.injectionTime == .atDocumentStart && !$0.isForMainFrameOnly
        })
    }

    /// Without the block, the same probe sees WebRTC in every frame — so the test below is not passing on an engine that
    /// has none.
    func testTheProbeSeesWebRTCWhenItIsThere() {
        let got = js(page { _ in }, everyFrame)
        XCTAssertEqual(got["main"] as? String, "function")
        XCTAssertEqual(got["srcdoc"] as? String, "function")
        XCTAssertEqual(got["src"] as? String, "function")
        XCTAssertTrue((got["steal"] as? String ?? "").hasPrefix("made"), "\(got)")
    }

    func testNoFrameHasWebRTC() {
        for head in ["", Self.csp] {
            let got = js(page({ WebHostController.blockWebRTC($0) }, head: head), everyFrame)
            let say = head.isEmpty ? "no page policy" : "the app's frame-src 'none'"
            for key in ["main", "mainWebkit", "mainChannel", "mainMedia",
                        "blank", "blankWebkit", "blankMedia",
                        "srcdoc", "srcdocWebkit", "srcdocMedia",
                        "src", "srcWebkit", "srcMedia"] {
                XCTAssertEqual(got[key] as? String, "undefined", "\(key) with \(say): \(got)")
            }
            XCTAssertEqual(got["steal"] as? String, "none", "a constructor was taken from a child frame with \(say)")
            XCTAssertEqual(got["later"] as? String, "undefined,undefined,undefined", say)
            XCTAssertEqual(got["viaContentWindow"] as? String, "undefined,undefined,undefined", say)
        }
    }

    /// The script alone, for a WebKit without the switches: what it can reach, it holds, against a page that has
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
