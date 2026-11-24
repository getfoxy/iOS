import XCTest
import UIKit
import WebKit
@testable import Foxy

/// NAME CARD's field of the phone's own (Foxy/Bridge/NameFieldHost.swift), as a view: where it sits, how it is drawn, what it
/// hands the page, RETURN, and its going. Where it may go is NameFieldRulesTests; the page's half is tests/name-keyboard.js.
final class NameFieldHostTests: XCTestCase {
    private let box = CGRect(x: 30, y: 196, width: 330, height: 66)
    private let fieldRect = CGRect(x: 49.5, y: 217, width: 291, height: 24)
    private func look(text: String = "", placeholder: String = "My card") -> NameFieldRules.Look {
        NameFieldRules.Look(text: text, placeholder: placeholder, label: "", fontSize: 18, weight: 700, kern: -0.18,
                            color: .init(r: 240 / 255, g: 240 / 255, b: 237 / 255, a: 1), caret: .init(r: 1, g: 242 / 255, b: 4 / 255, a: 1),
                            placeholderColor: nil, background: .init(r: 22 / 255, g: 22 / 255, b: 22 / 255, a: 1),
                            paddingLeft: 0, paddingRight: 0, centred: false, capitals: "words")
    }

    func testItSitsOverThePagesFieldDrawnAsThePageDrawsIt() {
        let host = NameFieldHost(max: 24, mayFocus: { true }, onText: { _ in }, onDone: {})
        host.lay(box: box, fieldRect: fieldRect, look: look(text: "Gym"), fresh: true)
        XCTAssertEqual(host.frame, box, "the host covers the page's box")
        XCTAssertEqual(host.field.frame, CGRect(x: 19.5, y: 21, width: 291, height: 24), "the text where the page's text is")
        XCTAssertEqual(host.backgroundColor, .clear, "the page's border and corners show through")
        XCTAssertEqual(host.field.text, "Gym")
        XCTAssertEqual(host.field.font, UIFont.systemFont(ofSize: 18, weight: .bold))
        XCTAssertEqual(host.field.attributedPlaceholder?.string, "My card")
        XCTAssertEqual(host.field.returnKeyType, .done)
        XCTAssertEqual(host.field.autocapitalizationType, .words)
        XCTAssertEqual(host.field.autocorrectionType, .no)
        XCTAssertEqual(host.field.keyboardAppearance, .dark, "a dark box, a dark keyboard, as the page's")
        // laid again (moved), what is being typed stays
        host.field.text = "Gymnasium"
        host.lay(box: box.offsetBy(dx: 0, dy: -40), fieldRect: fieldRect.offsetBy(dx: 0, dy: -40), look: look(text: "Gym"), fresh: false)
        XCTAssertEqual(host.field.text, "Gymnasium")
        XCTAssertEqual(host.frame.minY, 156)
    }

    func testWhatIsTypedGoesToThePageCutAsThePageCutsIt() {
        var sent: [String] = []
        var done = 0
        let host = NameFieldHost(max: 24, mayFocus: { true }, onText: { sent.append($0) }, onDone: { done += 1 })
        host.lay(box: box, fieldRect: fieldRect, look: look(), fresh: true)
        host.field.text = "Lunch"
        host.field.sendActions(for: .editingChanged)
        host.field.text = "A name much longer than twenty-four letters"
        host.field.sendActions(for: .editingChanged)
        XCTAssertEqual(sent, ["Lunch", "A name much longer than "])
        XCTAssertEqual(host.field.text, "A name much longer than ", "the field holds what the page holds")
        host.field.text = "Gym\ncard"
        host.field.sendActions(for: .editingChanged)
        XCTAssertFalse((sent.last ?? "\n").contains("\n"), "one line (a single-line field makes a line break a space)")
        XCTAssertFalse(host.textFieldShouldReturn(host.field), "RETURN does not take the keyboard down by itself")
        XCTAssertEqual(done, 1, "RETURN is the screen's NEXT")
    }

    /// Review 2026-11-23 (1): a seed screen is a page sheet, and a field under it took the keyboard from the words' own field and
    /// handed what was typed to the page. Under any native screen it neither takes the focus nor keeps it.
    func testItNeverHoldsTheKeyboardUnderANativeScreen() throws {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        let root = UIViewController()
        window.rootViewController = root
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        var screenUp = false
        let host = NameFieldHost(max: 24, mayFocus: { !screenUp }, onText: { _ in }, onDone: {})
        root.view.addSubview(host)
        host.lay(box: box, fieldRect: fieldRect, look: look(), fresh: true)
        XCTAssertTrue(host.focus())
        screenUp = true
        XCTAssertFalse(host.focus(), "not taken under a native screen")
        XCTAssertFalse(host.field.isFirstResponder, "and given up")
        NotificationCenter.default.post(name: UIApplication.didBecomeActiveNotification, object: nil)
        XCTAssertFalse(host.field.isFirstResponder, "nor taken back as Foxy has the focus again (Face ID, Control Center, the card's sheet)")
        host.close()

        // what a native screen is: anything presented over the page, a seed screen, an alert
        XCTAssertFalse(NameFieldGuard.nativeScreenUp(root))
        let sheet = UIViewController()
        sheet.modalPresentationStyle = .pageSheet
        let shown = expectation(description: "sheet up")
        root.present(sheet, animated: false) { shown.fulfill() }
        wait(for: [shown], timeout: 5)
        XCTAssertTrue(NameFieldGuard.nativeScreenUp(root), "a page sheet over the page is a native screen")
        root.dismiss(animated: false)
    }

    /// Review 2026-11-23 (1): a native screen on its way up takes the field down first, and the page is told.
    func testANativeScreenComingClosesTheField() {
        var closed = 0
        NameFieldGuard.close = { closed += 1 }
        NameFieldGuard.nativeScreenComing()
        XCTAssertEqual(closed, 1)
        NameFieldGuard.close = nil
        NameFieldGuard.nativeScreenComing()
        XCTAssertEqual(closed, 1, "nothing laid, nothing to close")
    }

    /// Review 2026-11-23 (1): never more than a card's name, whatever the page asked for.
    func testTheFieldTakesNoMoreThanACardsNameWhateverItWasAsked() {
        var sent: [String] = []
        let host = NameFieldHost(max: 256, mayFocus: { true }, onText: { sent.append($0) }, onDone: {})
        host.lay(box: box, fieldRect: fieldRect, look: look(), fresh: true)
        host.field.text = "abandon abandon abandon abandon abandon"
        host.field.sendActions(for: .editingChanged)
        XCTAssertEqual(sent.last?.unicodeScalars.count, 24)
    }

    /// Review 2026-11-23 (4): a paste goes through SeedPasteboard.forPage, as PASTE's clipboard read does.
    func testAPastedSeedPhraseNeverReachesThePage() {
        var sent: [String] = []
        let host = NameFieldHost(max: 24, mayFocus: { true }, onText: { sent.append($0) }, onDone: {})
        host.lay(box: box, fieldRect: fieldRect, look: look(), fresh: true)
        // the test's own text through the field's paste, not the system pasteboard: reading that brings up iOS's "Allow Paste",
        // which nobody answers on the simulator, and the whole suite waited on it
        host.field.pasted = { "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about" }
        host.field.paste(nil)
        XCTAssertEqual(host.field.text ?? "", "")
        XCTAssertTrue(sent.allSatisfy { $0.isEmpty })
        // and a name pasted the same way is taken, so the refusal above is the seed check's, not a paste that never reads
        host.field.pasted = { "Gym" }
        host.field.paste(nil)
        XCTAssertEqual(host.field.text, "Gym")
    }

    /// External audit 2026-11-23: nothing reaches the field but what is typed or pasted through the seed check, and nothing in
    /// it is handed to another part of iOS from its edit menu.
    func testNothingReachesTheFieldButTypingAndNothingLeavesByItsMenu() throws {
        let field = NameTextField()
        if #available(iOS 17.0, *) { XCTAssertEqual(field.inlinePredictionType, .no, "no inline prediction") }
        if #available(iOS 18.0, *) { XCTAssertEqual(field.writingToolsBehavior, UIWritingToolsBehavior.none, "no Writing Tools") }
        XCTAssertNotEqual(field.textDragInteraction?.isEnabled, true, "no drag out")
        let drops = try XCTUnwrap(field.textDropDelegate, "a drop is asked about")
        XCTAssertTrue(drops === field)
        for name in ["_define:", "_lookup:", "_translate:", "_share:"] {
            XCTAssertFalse(field.canPerformAction(NSSelectorFromString(name), withSender: nil), name)
        }
        // the edit menu iOS 16 and later build: Look Up, Translate and Share gone at any depth, the rest kept
        let copy = UICommand(title: "Copy", action: #selector(UIResponderStandardEditActions.copy(_:)))
        let share = UICommand(title: "Share", action: NSSelectorFromString("_share:"))
        let menus: [UIMenuElement] = [
            UIMenu(options: .displayInline, children: [copy]),
            UIMenu(title: "", identifier: .lookup, options: .displayInline, children: [UICommand(title: "Look Up", action: NSSelectorFromString("_define:"))]),
            UIMenu(title: "", identifier: .share, options: .displayInline, children: [share]),
            UIMenu(title: "", identifier: .learn, options: .displayInline, children: [UICommand(title: "Translate", action: NSSelectorFromString("_translate:"))]),
            UIMenu(options: .displayInline, children: [UIMenu(options: .displayInline, children: [share, copy])]),
        ]
        let kept = NameTextField.withoutSending(menus)
        func actions(_ e: [UIMenuElement]) -> [String] {
            e.flatMap { ($0 as? UIMenu).map { actions($0.children) } ?? [($0 as? UICommand).map { NSStringFromSelector($0.action) } ?? "?"] }
        }
        XCTAssertEqual(actions(kept), ["copy:", "copy:"])
    }

    /// External audit 2026-11-23: RETURN with a word still being made (marked text) sends it before NEXT; it was left off.
    func testReturnSendsAWordStillBeingMade() throws {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        let root = UIViewController()
        window.rootViewController = root
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        var sent: [String] = []
        var sentAtDone: String?
        let host = NameFieldHost(max: 24, mayFocus: { true }, onText: { sent.append($0) }, onDone: { sentAtDone = sent.last })
        root.view.addSubview(host)
        host.lay(box: box, fieldRect: fieldRect, look: look(), fresh: true)
        XCTAssertTrue(host.focus())
        host.field.insertText("Gym")
        host.field.setMarkedText("かど", selectedRange: NSRange(location: 2, length: 0))
        XCTAssertNotNil(host.field.markedTextRange, "a word being made")
        XCTAssertFalse(host.textFieldShouldReturn(host.field))
        XCTAssertNil(host.field.markedTextRange)
        XCTAssertEqual(sentAtDone, "Gymかど", "what was being made is sent before NEXT")
        host.close()
    }

    /// B3-H12 (external audit 2026-11-23): the field is laid only over a name field a person can see. Its own opacity was all
    /// that was read, so one inside a wrapper at opacity 0 passed. Run in a real web view.
    func testTheFieldIsLaidOnlyOverANameFieldThatCanBeSeen() throws {
        let frame = CGRect(x: 0, y: 0, width: 390, height: 844)
        let web = WKWebView(frame: frame)
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        let window = scene.map { UIWindow(windowScene: $0) } ?? UIWindow(frame: frame)
        window.frame = frame
        window.addSubview(web)
        window.isHidden = false
        defer { window.isHidden = true }
        // NAME CARD's box and field as build/markup.html draws them, at (30, 196); the same inside a wrapper at opacity 0 at (30, 400)
        let card = { (top: Int) in """
            <div data-foxy-name-box="1" style="position:absolute;left:30px;top:\(top)px;width:330px;height:66px;border-radius:20px;\
            border:1.5px solid rgba(255,242,4,.7);background:#161616;display:flex;align-items:center;padding:0 18px;box-sizing:border-box">\
            <input type="text" data-foxy-name="1" placeholder="My card" style="width:100%;border:none;outline:none;background:transparent;\
            font-size:18px;font-weight:700;color:#fff;caret-color:#FFF204"></div>
            """ }
        web.loadHTMLString("""
            <!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head>
            <body style="margin:0;background:#111214">\(card(196))<div style="opacity:0">\(card(400))</div><i id="up"></i></body></html>
            """, baseURL: nil)
        let ready = expectation(description: "the page is up")
        func poll() {
            web.evaluateJavaScript("document.readyState === 'complete' && !!document.getElementById('up')") { state, _ in
                if (state as? Bool) == true { ready.fulfill() } else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.05, execute: poll) }
            }
        }
        poll()
        wait(for: [ready], timeout: 10)
        func measured(_ top: CGFloat) -> (field: CGRect, box: CGRect) {
            var out: (CGRect, CGRect) = (.null, .null)
            let done = expectation(description: "measured")
            web.evaluateJavaScript("""
                (function () { var e = document.querySelectorAll('[data-foxy-name="1"]')[\(top < 300 ? 0 : 1)], b = e.parentElement;
                  var r = e.getBoundingClientRect(), q = b.getBoundingClientRect(); return [r.left, r.top, r.width, r.height, q.left, q.top, q.width, q.height]; })()
                """) { v, _ in
                let n = (v as? [NSNumber] ?? []).map { CGFloat($0.doubleValue) }
                if n.count == 8 { out = (CGRect(x: n[0], y: n[1], width: n[2], height: n[3]), CGRect(x: n[4], y: n[5], width: n[6], height: n[7])) }
                done.fulfill()
            }
            wait(for: [done], timeout: 10)
            return out
        }
        func look(_ m: (field: CGRect, box: CGRect)) -> NameFieldRules.Look? {
            var answer: Any?
            let done = expectation(description: "checked")
            web.evaluateJavaScript(NameFieldRules.script(field: m.field, box: m.box), in: nil, in: .defaultClient) {
                if case .success(let a) = $0 { answer = a }
                done.fulfill()
            }
            wait(for: [done], timeout: 10)
            return NameFieldRules.look(answer, field: m.field, box: m.box)
        }
        let shown = measured(196), hidden = measured(400)
        XCTAssertFalse(shown.field.isNull)
        XCTAssertNotNil(look(shown), "NAME CARD's own field is taken")
        XCTAssertNil(look(hidden), "one inside a wrapper at opacity 0 is not")
    }

    func testItTakesTheFocusAndGoesWithItsKeyboard() throws {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        let root = UIViewController()
        window.rootViewController = root
        window.makeKeyAndVisible()
        let host = NameFieldHost(max: 24, mayFocus: { true }, onText: { _ in }, onDone: {})
        root.view.addSubview(host)
        host.lay(box: box, fieldRect: fieldRect, look: look(), fresh: true)
        XCTAssertTrue(host.focus(), "the field takes the focus with no touch")
        XCTAssertTrue(host.field.isFirstResponder)
        host.close()
        XCTAssertNil(host.superview, "gone")
        XCTAssertFalse(host.field.isFirstResponder, "and the keyboard with it")
        window.isHidden = true
    }
}
