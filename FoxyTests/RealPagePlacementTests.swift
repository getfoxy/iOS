import XCTest
import WebKit
@testable import Foxy

/// REVIEW-b4-paste F4: the checks that decide where the paste control and NAME CARD's field may go (PasteAffordance.script,
/// NameFieldRules.script) accept the app's own PASTE buttons and NAME CARD's field, as the app draws them, in WebKit: the
/// screens as the real template renders them (tests/snapshots/render, written by tests/render-snapshots.js from build/markup.html
/// and the app's own render), under the page's own style sheets (build/markup.html's, which tools/pack-index.py puts in
/// Web/index.html), in the dark and the light theme, and in the accents whose light end is closest to the white of the send
/// screen's PASTE. Each page is measured as the app measures it, and asked as the phone asks.
final class RealPagePlacementTests: XCTestCase {
    private var window: UIWindow?

    override func tearDown() {
        window?.isHidden = true
        window = nil
        super.tearDown()
    }

    private func file(_ path: String) throws -> String {
        try String(contentsOf: repoRoot().appendingPathComponent(path), encoding: .utf8)
    }

    /// The page's own style sheets, as the template carries them.
    private func styles() throws -> String {
        let markup = try file("build/markup.html")
        let re = try NSRegularExpression(pattern: "<style[^>]*>([\\s\\S]*?)</style>")
        let ns = markup as NSString
        return re.matches(in: markup, range: NSRange(location: 0, length: ns.length))
            .map { ns.substring(with: $0.range(at: 1)) }.joined(separator: "\n")
    }

    /// One screen of the app, in `theme`, with `accent` (its four values), on a phone-sized web view, its fade-ins landed.
    private func screen(_ snapshot: String, theme: String, accent: [String]? = nil) throws -> WKWebView {
        var body = try file("tests/snapshots/render/" + snapshot)
        body = body.replacingOccurrences(of: "data-foxy-theme=\"dark\"", with: "data-foxy-theme=\"\(theme)\"")
            .replacingOccurrences(of: "data-foxy-theme=\"light\"", with: "data-foxy-theme=\"\(theme)\"")
        if let accent {
            body = body.replacingOccurrences(of: "--acc-set: #E8622A; --acc-lt-set: #F79A3C; --acc-dk-set: #C24A1B; --acc-rgb-set: 232,98,42;",
                                             with: "--acc-set: \(accent[0]); --acc-lt-set: \(accent[1]); --acc-dk-set: \(accent[2]); --acc-rgb-set: \(accent[3]);")
        }
        let html = """
        <!doctype html><html><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
        <style>\(try styles())</style></head><body style="margin:0">\(body)<i id="foxy-real-page-up"></i></body></html>
        """
        let frame = CGRect(x: 0, y: 0, width: 390, height: 844)
        let web = WKWebView(frame: frame)
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        let window = scene.map { UIWindow(windowScene: $0) } ?? UIWindow(frame: frame)
        window.frame = frame
        window.addSubview(web)
        window.isHidden = false
        self.window = window
        web.loadHTMLString(html, baseURL: nil)
        let ready = expectation(description: "the page is up")
        func poll() {
            web.evaluateJavaScript("document.readyState === 'complete' && !!document.getElementById('foxy-real-page-up')") { state, _ in
                if (state as? Bool) == true { ready.fulfill() } else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.05, execute: poll) }
            }
        }
        poll()
        wait(for: [ready], timeout: 20)
        // the screens' own fade-ins and slides (foxyIn .22 s, foxyPushIn .26 s) landed, as the app waits for them
        let landed = expectation(description: "landed")
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { landed.fulfill() }
        wait(for: [landed], timeout: 5)
        return web
    }

    private func run(_ js: String, in web: WKWebView, world: WKContentWorld = .page) -> Any? {
        var out: Any?
        let done = expectation(description: "ran")
        web.evaluateJavaScript(js, in: nil, in: world) {
            if case .success(let v) = $0 { out = v }
            done.fulfill()
        }
        wait(for: [done], timeout: 10)
        return out
    }

    /// The page's PASTE where the app measures it (startPasteButton: its box, rounded), and the phone's answer for it.
    private func pasteAnswer(_ web: WKWebView) -> (rect: CGRect, accepted: Bool, answer: Any?) {
        let n = (run("""
            (function () { var e = document.querySelector('[data-foxy-paste="1"]'); if (!e) return [];
              var r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; })()
            """, in: web) as? [NSNumber] ?? []).map { CGFloat($0.doubleValue) }
        guard n.count == 4 else { return (.null, false, nil) }
        let rect = CGRect(x: n[0], y: n[1], width: n[2], height: n[3])
        let answer = run(PasteAffordance.script(for: rect), in: web, world: .defaultClient)
        return (rect, PasteAffordance.accepts(answer, rect: rect), answer)
    }

    private let accents: [(String, [String])] = [
        ("FOXY", ["#E8622A", "#F79A3C", "#C24A1B", "232,98,42"]),
        ("GREEN", ["#3AB54A", "#5CD46C", "#2C9A3B", "58,181,74"]),
        ("GOLD", ["#D19A0E", "#EDBB3C", "#A87A0A", "209,154,14"]),
    ]

    func testTheAppsOwnPasteButtonsAreAccepted() throws {
        for theme in ["dark", "light"] {
            for (snapshot, what) in [("041-home-a-balance-and-a-chart.html", "home"), ("013-screen-home.html", "home, first render"),
                                     ("643-screen-bankask.html", "bank account"),
                                     ("652-bank-account-river-an-invoice-to-paste-river-kept.html", "bank account, River")] {
                let web = try screen(snapshot, theme: theme)
                let got = pasteAnswer(web)
                XCTAssertFalse(got.rect.isNull, "\(what) (\(theme)): no PASTE on the page")
                XCTAssertTrue(got.accepted, "\(what) (\(theme)) at \(got.rect): \(PasteAffordance.why(got.answer)) \(String(describing: got.answer))")
            }
            for (name, accent) in accents {
                let web = try screen("023-screen-sendhow.html", theme: theme, accent: accent)
                let got = pasteAnswer(web)
                XCTAssertFalse(got.rect.isNull, "send (\(theme), \(name)): no PASTE on the page")
                XCTAssertTrue(got.accepted, "send (\(theme), \(name)) at \(got.rect): \(PasteAffordance.why(got.answer)) \(String(describing: got.answer))")
            }
        }
    }

    func testNameCardsFieldIsAccepted() throws {
        for theme in ["dark", "light"] {
            for snapshot in ["578-screen-fcname.html", "580-fcname-name-card-with-a-name-typed.html"] {
                let web = try screen(snapshot, theme: theme)
                let n = (run("""
                    (function () { var e = document.querySelector('[data-foxy-name="1"]'), b = e && e.closest('[data-foxy-name-box="1"]');
                      if (!b) return []; var r = e.getBoundingClientRect(), q = b.getBoundingClientRect();
                      return [r.left, r.top, r.width, r.height, q.left, q.top, q.width, q.height].map(Math.round); })()
                    """, in: web) as? [NSNumber] ?? []).map { CGFloat($0.doubleValue) }
                guard n.count == 8 else { XCTFail("\(snapshot) (\(theme)): no NAME CARD field"); continue }
                let field = CGRect(x: n[0], y: n[1], width: n[2], height: n[3]), box = CGRect(x: n[4], y: n[5], width: n[6], height: n[7])
                let answer = run(NameFieldRules.script(field: field, box: box), in: web, world: .defaultClient)
                XCTAssertNotNil(NameFieldRules.look(answer, field: field, box: box), "\(snapshot) (\(theme)): \(String(describing: answer))")
            }
        }
    }
}
