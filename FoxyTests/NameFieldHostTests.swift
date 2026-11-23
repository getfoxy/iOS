import XCTest
import UIKit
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

    /// Review 2026-11-23 (4): a paste goes through SeedPasteboard.forPage, as the paste control's does.
    func testAPastedSeedPhraseNeverReachesThePage() {
        var sent: [String] = []
        let host = NameFieldHost(max: 24, mayFocus: { true }, onText: { sent.append($0) }, onDone: {})
        host.lay(box: box, fieldRect: fieldRect, look: look(), fresh: true)
        let kept = UIPasteboard.general.string
        UIPasteboard.general.string = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
        host.field.paste(nil)
        XCTAssertEqual(host.field.text ?? "", "")
        XCTAssertTrue(sent.allSatisfy { $0.isEmpty })
        UIPasteboard.general.string = kept ?? ""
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
