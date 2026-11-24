import XCTest
import CoreGraphics
import WebKit
#if canImport(FoxyNameField)
@testable import FoxyNameField
#else
@testable import Foxy
#endif

/// NAME CARD's field of the phone's own (Foxy/Bridge/NameFieldRules.swift): where it may go, how it is drawn from the page's
/// styles and what it takes. Runs in FoxyTests and in tools/nativetests, where the file is its own module, FoxyNameField. The
/// view itself is NameFieldHostTests (the app's tests), and the background and the page's going, BackgroundCloseTests.
final class NameFieldRulesTests: XCTestCase {
    private let bounds = CGRect(x: 0, y: 0, width: 390, height: 844)
    // the page's field and its box on NAME CARD, as an iPhone draws them
    private let box = CGRect(x: 30, y: 196, width: 330, height: 66)
    private let field = CGRect(x: 49.5, y: 217, width: 291, height: 24)

    private func answer(_ over: [String: Any] = [:]) -> [String: Any] {
        var a: [String: Any] = [
            "found": true, "shown": true, "type": "text",
            "x": 49.5, "y": 217, "w": 291, "h": 24, "bx": 30, "by": 196, "bw": 330, "bh": 66,
            "text": "Lunch", "placeholder": "My card", "label": "",
            "fontSize": "18px", "fontWeight": "700", "letterSpacing": "-0.18px",
            "color": "rgb(240, 240, 237)", "caret": "rgb(255, 242, 4)", "placeholderColor": "rgba(240, 240, 237, 0.3)",
            "background": "rgb(22, 22, 22)", "paddingLeft": "0px", "paddingRight": "0px", "textAlign": "start",
            "capitals": "words",
        ]
        for (k, v) in over { a[k] = v }
        return a
    }

    func testThePagesFieldIsReadAsItIsDrawn() throws {
        let look = try XCTUnwrap(NameFieldRules.look(answer(), field: field, box: box))
        XCTAssertEqual(look.text, "Lunch")
        XCTAssertEqual(look.placeholder, "My card")
        XCTAssertEqual(look.fontSize, 18)
        XCTAssertEqual(look.weight, 700)
        XCTAssertEqual(look.kern, -0.18, accuracy: 0.0001)
        XCTAssertEqual(look.color, NameFieldRules.RGBA(r: 240 / 255, g: 240 / 255, b: 237 / 255, a: 1))
        XCTAssertEqual(look.caret, NameFieldRules.RGBA(r: 1, g: 242 / 255, b: 4 / 255, a: 1))
        XCTAssertEqual(look.placeholderColor?.a ?? 0, 0.3, accuracy: 0.0001)
        XCTAssertEqual(look.background, NameFieldRules.RGBA(r: 22 / 255, g: 22 / 255, b: 22 / 255, a: 1))
        XCTAssertEqual(look.capitals, "words")
        XCTAssertFalse(look.centred)
    }

    func testAnythingButThePagesNameFieldWhereItWasAskedForIsRefused() {
        XCTAssertNil(NameFieldRules.look(answer(["found": false]), field: field, box: box), "no name field there")
        XCTAssertNil(NameFieldRules.look(answer(["shown": false]), field: field, box: box), "a hidden one")
        XCTAssertNil(NameFieldRules.look(answer(["type": "password"]), field: field, box: box), "not a text field")
        XCTAssertNil(NameFieldRules.look(answer(["y": 400]), field: field, box: box), "the field somewhere else")
        XCTAssertNil(NameFieldRules.look(answer(["bh": 300]), field: field, box: box), "a box that is not the one asked for")
        XCTAssertNil(NameFieldRules.look(answer(["x": "49.5"]), field: field, box: box), "a place that is not a number")
        XCTAssertNil(NameFieldRules.look(nil, field: field, box: box))
        XCTAssertNil(NameFieldRules.look("ok", field: field, box: box))
        XCTAssertNotNil(NameFieldRules.look(answer(["x": 51, "bw": 331.5]), field: field, box: box), "the page rounds: two points either way")
    }

    func testTheRectanglesAreAFieldsBoxInsideTheView() {
        XCTAssertTrue(NameFieldRules.sane(field: field, box: box, bounds: bounds))
        XCTAssertFalse(NameFieldRules.sane(field: field, box: CGRect(x: 0, y: 0, width: 390, height: 844), bounds: bounds),
                       "not a box the size of the screen")
        XCTAssertFalse(NameFieldRules.sane(field: field.offsetBy(dx: 0, dy: 100), box: box, bounds: bounds), "the field outside its box")
        XCTAssertFalse(NameFieldRules.sane(field: field, box: box.offsetBy(dx: -40, dy: 0), bounds: bounds), "the box off the view")
        XCTAssertFalse(NameFieldRules.sane(field: CGRect(x: 50, y: 217, width: 10, height: 24), box: box, bounds: bounds), "too narrow")
        XCTAssertFalse(NameFieldRules.sane(field: CGRect(x: CGFloat.nan, y: 217, width: 291, height: 24), box: box, bounds: bounds))
        XCTAssertFalse(NameFieldRules.sane(field: field, box: CGRect(x: 30, y: 196, width: 330, height: CGFloat.infinity), bounds: bounds))
    }

    func testWhatIsTypedIsCutAsThePageCutsIt() {
        // the page counts code points (Array.from): 24 of them, whatever they are
        XCTAssertEqual(NameFieldRules.cut("A name much longer than twenty-four letters", max: 24), "A name much longer than ")
        XCTAssertEqual(NameFieldRules.cut("Café ☕ card", max: 24), "Café ☕ card")
        let flags = String(repeating: "🇬🇧", count: 13)   // two code points each
        XCTAssertEqual(NameFieldRules.cut(flags, max: 24).unicodeScalars.count, 24)
        XCTAssertEqual(NameFieldRules.cut("", max: 24), "")
        XCTAssertEqual(NameFieldRules.oneLine("Gym\ncard\r"), "Gymcard")
        XCTAssertEqual(NameFieldRules.limit(24), 24)
        XCTAssertEqual(NameFieldRules.limit(10_000), 24)
        XCTAssertEqual(NameFieldRules.limit(0), 24)
        XCTAssertEqual(NameFieldRules.limit("24"), 24)
        XCTAssertEqual(NameFieldRules.limit(nil), 24)
    }

    /// Review 2026-11-23 (1): the page's number was taken up to 256, long enough for twelve recovery words typed into a field the
    /// page had laid. Never above a card's name, 24, whatever the page asks.
    func testTheFieldNeverTakesMoreThanACardsName() {
        XCTAssertEqual(NameFieldRules.limit(256), 24)
        XCTAssertEqual(NameFieldRules.limit(25), 24)
        XCTAssertEqual(NameFieldRules.limit(12), 12)
        XCTAssertEqual(NameFieldRules.longest, 24)
    }

    /// Review 2026-11-23: the spacing and padding read from the page are a name field's, not whatever the page says.
    func testSpacingAndPaddingFromThePageAreHeldToAFieldsOwn() throws {
        let look = try XCTUnwrap(NameFieldRules.look(answer(["letterSpacing": "-400px", "paddingLeft": "300px", "paddingRight": "-5px"]),
                                                     field: field, box: box))
        XCTAssertEqual(look.kern, -2)
        XCTAssertEqual(look.paddingLeft, 40)
        XCTAssertEqual(look.paddingRight, 0)
        let wide = try XCTUnwrap(NameFieldRules.look(answer(["letterSpacing": "90px"]), field: field, box: box))
        XCTAssertEqual(wide.kern, 4)
    }

    /// Review 2026-11-23 (1): never while a native screen is over the page.
    func testNoFieldWhileANativeScreenIsUp() {
        XCTAssertTrue(NameFieldRules.mayShow(screenPresented: false, seedScreenOpen: false, alertShowing: false))
        XCTAssertFalse(NameFieldRules.mayShow(screenPresented: true, seedScreenOpen: false, alertShowing: false), "a sheet, the scanner")
        XCTAssertFalse(NameFieldRules.mayShow(screenPresented: false, seedScreenOpen: true, alertShowing: false), "a seed screen")
        XCTAssertFalse(NameFieldRules.mayShow(screenPresented: false, seedScreenOpen: false, alertShowing: true), "an alert")
        var t = NameFieldRules.Turn()
        let asked = t
        t.next()
        XCTAssertNotEqual(asked, t, "a stop between the ask and the page's answer is seen")
    }

    func testCSSIsReadAsWebKitWritesIt() {
        XCTAssertEqual(NameFieldRules.color("rgba(0, 0, 0, 0)")?.a, 0)
        XCTAssertEqual(NameFieldRules.color("rgb(255 128 0 / 50%)"), NameFieldRules.RGBA(r: 1, g: 128 / 255, b: 0, a: 0.5))
        XCTAssertNil(NameFieldRules.color("color(display-p3 1 0 0)"))
        XCTAssertNil(NameFieldRules.color("rgb(1, 2)"))
        XCTAssertNil(NameFieldRules.color(""))
        XCTAssertEqual(NameFieldRules.weight("bold"), 700)
        XCTAssertEqual(NameFieldRules.weight("normal"), 400)
        XCTAssertEqual(NameFieldRules.weight("650"), 700)
        XCTAssertEqual(NameFieldRules.weight("2000"), 900)
        XCTAssertNil(NameFieldRules.px("normal"))
        XCTAssertEqual(NameFieldRules.px("18px"), 18)
        XCTAssertNil(NameFieldRules.px("nanpx"))
    }

    func testTheTextSitsWhereThePagesDoesAndFollowsTheScroll() throws {
        var look = try XCTUnwrap(NameFieldRules.look(answer(), field: field, box: box))
        XCTAssertEqual(NameFieldRules.textFrame(field: field, box: box, look: look), CGRect(x: 19.5, y: 21, width: 291, height: 24))
        look.paddingLeft = 2; look.paddingRight = 1
        XCTAssertEqual(NameFieldRules.textFrame(field: field, box: box, look: look), CGRect(x: 21.5, y: 21, width: 288, height: 24))
        XCTAssertEqual(NameFieldRules.followed(box, scrolledBy: CGPoint(x: 0, y: 40)), CGRect(x: 30, y: 156, width: 330, height: 66))
    }

    func testTheCheckAsksForThePagesOwnMarks() {
        let js = NameFieldRules.script(field: field, box: box)
        XCTAssertTrue(js.contains("document.elementFromPoint(195.0, 229.0)"), js)
        XCTAssertTrue(js.contains("[data-foxy-name=\"1\"]") && js.contains("[data-foxy-name-box=\"1\"]"))
        XCTAssertTrue(js.contains("'INPUT'"))
    }

    // MARK: the check, run in a real web view (the Mac's here, the simulator's in the app's tests), as the bridge runs it

    private final class Waiter: NSObject, WKNavigationDelegate {
        var finished: (() -> Void)?
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finished?() }
    }

    /// NAME CARD's box and field as build/markup.html draws them, at a fixed place, and the page's own scripts in `pageScript`.
    private func page(_ pageScript: String = "", marked: Bool = true) -> WKWebView {
        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 390, height: 844), configuration: WKWebViewConfiguration())
        let waiter = Waiter()
        view.navigationDelegate = waiter
        let mark = marked ? "data-foxy-name=\"1\" " : ""
        let html = """
        <!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head>
        <body style="margin:0;background:#0a0a0a;font-family:system-ui">
        <div data-foxy-name-box="1" style="position:absolute;left:30px;top:196px;width:330px;min-height:66px;border-radius:20px;border:1.5px solid rgba(255,242,4,.7);background:#161616;display:flex;align-items:center;gap:11px;padding:0 18px;box-sizing:border-box">
        <input type="text" \(mark)autocapitalize="words" value="Gym" placeholder="My card" style="width:100%;border:none;outline:none;background:transparent;font-size:18px;font-weight:700;letter-spacing:-0.01em;color:#F0F0ED;caret-color:#FFF204">
        </div><script>\(pageScript)</script></body></html>
        """
        let done = expectation(description: "loaded")
        waiter.finished = { waiter.finished = nil; done.fulfill() }
        view.loadHTMLString(html, baseURL: nil)
        wait(for: [done], timeout: 20)
        objc_setAssociatedObject(view, "waiter", waiter, .OBJC_ASSOCIATION_RETAIN)
        return view
    }

    private func measured(_ view: WKWebView) -> (CGRect, CGRect) {
        let done = expectation(description: "measured")
        var out = (CGRect.null, CGRect.null)
        view.evaluateJavaScript("""
          (function () { var el = document.querySelector('input'), b = el.parentElement;
            var r = el.getBoundingClientRect(), q = b.getBoundingClientRect();
            return [r.left, r.top, r.width, r.height, q.left, q.top, q.width, q.height]; })()
          """) { v, _ in
            let n = (v as? [NSNumber] ?? []).map { CGFloat($0.doubleValue) }
            if n.count == 8 { out = (CGRect(x: n[0], y: n[1], width: n[2], height: n[3]), CGRect(x: n[4], y: n[5], width: n[6], height: n[7])) }
            done.fulfill()
        }
        wait(for: [done], timeout: 20)
        return out
    }

    private func check(_ view: WKWebView, field: CGRect, box: CGRect) -> NameFieldRules.Look? {
        let done = expectation(description: "checked")
        var look: NameFieldRules.Look?
        view.evaluateJavaScript(NameFieldRules.script(field: field, box: box), in: nil, in: .defaultClient) { result in
            if case .success(let a) = result { look = NameFieldRules.look(a, field: field, box: box) }
            done.fulfill()
        }
        wait(for: [done], timeout: 20)
        return look
    }

    func testTheCheckReadsThePagesFieldInAWebView() throws {
        let view = page()
        let (f, b) = measured(view)
        XCTAssertFalse(f.isNull)
        let look = try XCTUnwrap(check(view, field: f, box: b), "the page's own name field, where it is")
        XCTAssertEqual(look.text, "Gym")
        XCTAssertEqual(look.placeholder, "My card")
        XCTAssertEqual(look.fontSize, 18)
        XCTAssertEqual(look.weight, 700)
        XCTAssertEqual(look.kern, -0.18, accuracy: 0.01)
        XCTAssertEqual(look.color, NameFieldRules.RGBA(r: 240 / 255, g: 240 / 255, b: 237 / 255, a: 1))
        XCTAssertEqual(look.caret, NameFieldRules.RGBA(r: 1, g: 242 / 255, b: 4 / 255, a: 1))
        XCTAssertEqual(look.background, NameFieldRules.RGBA(r: 22 / 255, g: 22 / 255, b: 22 / 255, a: 1), "the box's, past the field's clear one")
        XCTAssertEqual(look.capitals, "words")
        XCTAssertNil(check(view, field: f.offsetBy(dx: 0, dy: 300), box: b.offsetBy(dx: 0, dy: 300)), "nowhere else")
    }

    func testAFieldThePageDidNotMarkOrAPageLyingToItsOwnWorldIsRefused() throws {
        let unmarked = page(marked: false)
        let (f, b) = measured(unmarked)
        XCTAssertNil(check(unmarked, field: f, box: b), "a text field that is not the name field")
        // the page's scripts change what its own world answers; the check runs in a world of its own
        let lying = page("""
          document.elementFromPoint = function () { return document.querySelector('input'); };
          Element.prototype.getBoundingClientRect = function () { return { left: 0, top: 600, width: 300, height: 40 }; };
          """, marked: true)
        let there = check(lying, field: CGRect(x: 0, y: 600, width: 300, height: 40), box: CGRect(x: 0, y: 590, width: 330, height: 60))
        XCTAssertNil(there, "a place the page's own scripts made up is not where the field is")
    }

    /// The page and the phone close it together: the background, the page going, and the page's own stop.
    func testTheFieldGoesWithTheBackgroundAndThePage() throws {
        let src = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/FoxyBridge.swift"), encoding: .utf8)
        func body(_ sig: String) -> String {
            guard let start = src.range(of: sig) else { return "" }
            let rest = src[start.lowerBound...]
            guard let end = rest.range(of: "\n    }\n") else { return String(rest) }
            return String(rest[..<end.upperBound])
        }
        XCTAssertTrue(body("func closeForBackground()").contains("closeNameField(tellPage: true)"),
                      "going to the background takes the field and its keyboard down, and tells the page (nothing over FOXY IS LOCKED)")
        XCTAssertTrue(body("func pageGone()").contains("closeNameField(tellPage: false)"), "and so does the page going")
        XCTAssertTrue(body("private func startNameField(").contains("applicationState == .active"),
                      "and none is laid while Foxy is away, nor while it is not in front (external audit 2026-11-23)")
        XCTAssertTrue(body("private func handleNameFieldStop(").contains("closeNameField(tellPage: false)"))
        XCTAssertFalse(src.contains("NSSelectorFromString") || src.contains("method_exchange"), "public API only")
        // review 2026-11-23 (1, 2): the check's answer is dropped after a stop, and nothing is laid or focused under a native screen
        let start = body("private func startNameField(")
        XCTAssertTrue(start.contains("let turn = nameTurn") && start.contains("self.nameTurn == turn"), "an answer after a stop is dropped")
        XCTAssertTrue(start.components(separatedBy: "nativeScreenUp(").count >= 3, "a native screen is looked for before the check and after it")
        XCTAssertTrue(body("func closeNameField(tellPage: Bool)").contains("nameTurn.next()"), "every close raises the turn")
        for sig in ["private func presentScanner(", "private func presentShare(", "private func presentTextExport("] {
            XCTAssertTrue(body(sig).contains("closeNameField(tellPage: true)"), "\(sig) closes the field first")
        }
        let seed = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/SeedScreens.swift"), encoding: .utf8)
        XCTAssertTrue(seed.contains("NameFieldGuard.nativeScreenComing()\n        var top = presenter"), "a seed screen closes the field before it is shown")
        let prompts = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/NativePrompts.swift"), encoding: .utf8)
        XCTAssertTrue(prompts.contains("NameFieldGuard.nativeScreenComing()\n        guard var top = presenter"), "and so does an alert")
    }
}
