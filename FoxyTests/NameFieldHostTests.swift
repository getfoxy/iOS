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
        let host = NameFieldHost(max: 24, onText: { _ in }, onDone: {})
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
        let host = NameFieldHost(max: 24, onText: { sent.append($0) }, onDone: { done += 1 })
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

    func testItTakesTheFocusAndGoesWithItsKeyboard() throws {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        let root = UIViewController()
        window.rootViewController = root
        window.makeKeyAndVisible()
        let host = NameFieldHost(max: 24, onText: { _ in }, onDone: {})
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
