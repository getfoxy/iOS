import XCTest
import WebKit
@testable import Foxy

/// Build 34, the keeper's rule of 2026-12-11: home's SECURING YOUR CONNECTION… and MONEY FOUND (build/app/26zd-home-connecting.js)
/// are truly centred in the space between the round top buttons and the mint card. In WebKit, as the phone draws them: the
/// views tests/render-snapshots.js records for them ("home connecting: …", one balance and two, connecting and MONEY FOUND),
/// under the page's own style sheets (build/markup.html), on small and large phones and the iPhone Duo's screens. For each:
/// the gap from the buttons' foot to the block's top and from the block's foot to the card's top differ by no more than 4 px,
/// and the block overlaps neither. Where the card already reaches the buttons (no line's room: 18 px) the block is not drawn.
final class HomeConnectingPlacementTests: XCTestCase {
    private var window: UIWindow?

    override func tearDown() {
        window?.isHidden = true
        window = nil
        super.tearDown()
    }

    private func file(_ path: String) throws -> String {
        try String(contentsOf: repoRoot().appendingPathComponent(path), encoding: .utf8)
    }

    private func styles() throws -> String {
        let markup = try file("build/markup.html")
        let re = try NSRegularExpression(pattern: "<style[^>]*>([\\s\\S]*?)</style>")
        let ns = markup as NSString
        return re.matches(in: markup, range: NSRange(location: 0, length: ns.length))
            .map { ns.substring(with: $0.range(at: 1)) }.joined(separator: "\n")
    }

    /// The views' files, by their labels in tests/snapshots/render/index.json (a number can move when views are added).
    private func views() throws -> [(String, String)] {
        let data = try Data(contentsOf: repoRoot().appendingPathComponent("tests/snapshots/render/index.json"))
        let index = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: [String: Any]])
        return index.compactMap { label, entry in
            guard label.hasPrefix("home connecting: "), let f = entry["file"] as? String else { return nil }
            return (label, f)
        }.sorted { $0.0 < $1.0 }
    }

    private func page(_ snapshot: String, size: CGSize) throws -> WKWebView {
        let body = try file("tests/snapshots/render/" + snapshot)
        let html = """
        <!doctype html><html><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
        <style>\(try styles())</style></head><body style="margin:0">\(body)<i id="foxy-hc-up"></i></body></html>
        """
        let frame = CGRect(origin: .zero, size: size)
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
            web.evaluateJavaScript("document.readyState === 'complete' && !!document.getElementById('foxy-hc-up')") { state, _ in
                if (state as? Bool) == true { ready.fulfill() } else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.05, execute: poll) }
            }
        }
        poll()
        wait(for: [ready], timeout: 20)
        // the area's fade-in (.3 s) and the screen's pop-in landed
        let landed = expectation(description: "landed")
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { landed.fulfill() }
        wait(for: [landed], timeout: 5)
        return web
    }

    private func measure(_ web: WKWebView) -> [Double] {
        var out: [Double] = []
        let done = expectation(description: "measured")
        web.evaluateJavaScript("""
            (function () {
              var b = document.querySelector('[data-cashu-id-button]'), c = document.querySelector('[data-home-card]'),
                  k = document.querySelector('[data-home-conn-block]');
              if (!b || !c || !k) return [];
              var br = b.getBoundingClientRect(), cr = c.getBoundingClientRect(), kr = k.getBoundingClientRect();
              var shown = getComputedStyle(k).display !== 'none' && kr.height > 0 ? 1 : 0;
              return [br.bottom, kr.top, kr.bottom, cr.top, shown];
            })()
            """) { v, _ in
            out = (v as? [NSNumber] ?? []).map { $0.doubleValue }
            done.fulfill()
        }
        wait(for: [done], timeout: 10)
        return out
    }

    func testTheBlockIsCentredBetweenTheButtonsAndTheCard() throws {
        let found = try views()
        XCTAssertEqual(found.count, 5, "the five home connecting views (render-snapshots.js)")
        // iPhone SE, 14/15, 15 Pro Max; the iPhone Duo's front screen, its open screen and its half screen (the prototype)
        let sizes = [CGSize(width: 375, height: 667), CGSize(width: 390, height: 844), CGSize(width: 430, height: 932),
                     CGSize(width: 420, height: 494), CGSize(width: 640, height: 840), CGSize(width: 840, height: 640)]
        var drawn = 0
        for (label, snapshot) in found {
            for size in sizes {
                let m = measure(try page(snapshot, size: size))
                let at = "\(label) at \(Int(size.width))x\(Int(size.height))"
                guard m.count == 5 else { XCTFail("\(at): no buttons, card or block"); continue }
                let (buttons, top, bottom, card, shown) = (m[0], m[1], m[2], m[3], m[4] == 1)
                if !shown {
                    XCTAssertLessThan(card - buttons, 18, "\(at): the block is not drawn though there are \(card - buttons) px for it")
                    continue
                }
                drawn += 1
                let above = top - buttons, below = card - bottom
                XCTAssertGreaterThanOrEqual(above, -0.5, "\(at): the block overlaps the round buttons by \(-above) px")
                XCTAssertGreaterThanOrEqual(below, -0.5, "\(at): the block overlaps the mint card by \(-below) px")
                XCTAssertLessThanOrEqual(abs(above - below), 4, "\(at): not centred: \(above) px above, \(below) px below")
            }
        }
        // most of them have the room: a check that measured nothing would pass
        XCTAssertGreaterThan(drawn, 20)
    }
}
